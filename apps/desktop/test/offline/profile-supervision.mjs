// Actual staged controller and local relay pair. Only SDK fixtures connect.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { PassThrough } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { stage } from "../../src/profiles/build.mjs";

if (process.argv.length === 2) {
  const { root, digest } = stage();
  console.log("Private offline artifact", root, digest);
  execFileSync(
    root + "/node",
    ["--no-global-search-paths", import.meta.filename, digest],
    {
      cwd: root,
      env: {
        HOME: root,
        TMPDIR: root,
        PATH: "/usr/bin:/bin",
        LANG: "C",
        DO_NOT_TRACK: "1",
      },
      stdio: "inherit",
      timeout: 90000,
    },
  );
} else await journey(process.cwd(), process.argv[2]);

async function journey(root, digest) {
  assert.equal(process.execPath, root + "/node");
  const { start } = await import(root + "/main.mjs");
  const { trialPreference } = await import(root + "/supervision.mjs");
  const require = createRequire(
    path.resolve(import.meta.dirname, "../../../backend/package.json"),
  );
  const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
  const {
    StdioClientTransport,
  } = require("@modelcontextprotocol/sdk/client/stdio.js");
  const clients = [];
  const open = (mode, extra) =>
    start(mode, digest, { headless: true, ...extra });
  const clear = () => {
    assert.ok(!fs.existsSync(root + "/endpoint"));
    assert.ok(!fs.existsSync(root + "/profiles/running"));
  };
  async function discover() {
    const client = new Client(
      { name: "offline", version: "1" },
      { capabilities: {} },
    );
    clients.push(client);
    await client.connect(
      new StdioClientTransport({
        command: "/usr/bin/env",
        args: ["-i", root + "/relay"],
        cwd: root,
        stderr: "pipe",
      }),
    );
    assert.deepEqual(
      (await client.listTools()).tools.map((t) => t.name),
      ["request_demo_access", "read_demo_preference", "check_demo_work"],
    );
    return client;
  }
  const call = (client, name) =>
    client.callTool({ name, arguments: {} }, undefined, { timeout: 4000 });
  const read = (client) => call(client, "read_demo_preference");
  async function checkEmpty() {
    clear();
    await assert.rejects(open("supervise"));
    clear();
  }
  const original = await open("create");
  assert.ok(await original.stop());
  await checkEmpty();
  const edit = await open("open");
  try {
    const p = edit.page;
    p.setDefaultTimeout(5000);
    await p.click("#edit");
    await p.fill("#draft", trialPreference);
    // The new value can render while the success acknowledgement is still in flight.
    await p.evaluate(() => {
      const submit = window.profileAction;
      window.profileAction = async (...args) => {
        const ok = await submit(...args);
        return new Promise((resolve) => {
          window.acknowledge = () => resolve(ok);
        });
      };
    });
    await p.click("#save");
    await p.getByText(trialPreference, { exact: true }).waitFor();
    assert.equal(await p.innerText("#saveState"), "Saving…");
    await p.evaluate(() => window.acknowledge());
    await p.getByText("Saved", { exact: true }).waitFor();
    assert.ok(await p.isHidden("#editor"));
  } finally {
    assert.ok(await edit.stop());
  }
  clear();
  console.log(
    "Unsaved preflight refused. Saved confirmation needed both the refresh and the acknowledgement.",
  );
  for (const scenario of [
    "unverified",
    "automatic",
    "owner closed",
    "complete",
  ]) {
    const log = [],
      control = new PassThrough();
    const session = await open("supervise", {
      control,
      report: (line) => log.push(line),
    });
    const p = session.page;
    p.setDefaultTimeout(4500);
    const wait = async (event) => {
      for (let n = 0; n < 100 && !log.includes(event); n++) await delay(20);
      assert.ok(log.includes(event), event);
    };
    async function arm(n) {
      control.write(n + "\n");
      await wait("ARMED " + n);
    }
    try {
      assert.deepEqual(log, ["READY"]);
      assert.equal(await p.textContent("#preference"), trialPreference);
      assert.ok(
        (await p.isDisabled("#profile")) && (await p.isHidden("#edit")),
      );
      assert.equal(await p.innerText("#status"), "Awaiting request");
      assert.match(
        await p.innerText("#profileHint"),
        /one preference read.*12 minutes/,
      );
      const first = await discover();
      if (scenario === "unverified") {
        const wrong = net.createConnection(root + "/endpoint");
        wrong.on("error", () => {});
        await once(wrong, "close").catch(() => {});
      } else {
        const second = await discover();
        await first.listTools();
        assert.deepEqual(log, [
          "READY",
          "VERIFIED",
          "DISCOVERED 3",
          "VERIFIED",
          "DISCOVERED 3",
        ]);
        assert.equal(await p.locator("#activity li").count(), 0);
        if (scenario === "automatic") await assert.rejects(read(second));
        else if (scenario === "owner closed") {
          await arm(1);
          await call(second, "request_demo_access");
          await wait("REPLY 1 OK");
          await second.close();
        } else {
          await arm(1);
          const pair = await call(second, "request_demo_access");
          assert.ok(/^[A-F0-9]{8}$/.test(pair.content[0].text));
          await p.getByText("Approval requested", { exact: true }).waitFor();
          assert.equal(await p.innerText("#duration"), "Up to 12 minutes");
          assert.match(await p.innerText("#connection"), /other chats/);
          assert.match(await p.innerText("#connection"), /only one read/);
          await p.fill("#code", pair.content[0].text);
          await p.click("#allow");
          await p.getByText("Access granted", { exact: true }).waitFor();
          await first.close();
          await wait("DISCOVERY CLOSED");
          const third = await discover();
          await third.listTools();
          await arm(2);
          assert.ok((await read(second)).content[0].text === trialPreference);
          await p
            .getByText("Preference read allowed", { exact: true })
            .waitFor();
          await arm(3);
          const work = await call(second, "check_demo_work");
          assert.ok(
            work.isError &&
              work.content[0].text ===
                "Work context is outside the approved scope.",
          );
          await p.getByText("Work context denied", { exact: true }).waitFor();
          await p.click("#revoke");
          await p
            .locator("#status")
            .getByText("Access revoked", { exact: true })
            .waitFor();
          await arm(4);
          const denial = await read(second);
          assert.ok(
            denial.isError &&
              denial.content[0].text.startsWith("Access was revoked"),
          );
          await p
            .getByText("Preference denied after revocation", { exact: true })
            .waitFor();
          control.write("x\n");
        }
      }
      const complete = scenario === "complete";
      assert.equal(await session.closed, complete);
      assert.equal(
        log.at(-1),
        complete
          ? "CLOSED 4 4 COMPLETE"
          : scenario === "owner closed"
            ? "CLOSED 1 1 STOP"
            : "CLOSED 0 0 STOP",
      );
      assert.equal(
        log.filter((x) => x === "DISCOVERED 3").length,
        complete ? 3 : scenario === "unverified" ? 1 : 2,
      );
      assert.ok(
        log.every((x) =>
          /^(READY|VERIFIED|DISCOVERED 3|DISCOVERY CLOSED|ARMED [1-4]|REQUEST [1-4]|REPLY ([12] OK|[34] DENIED)|CLOSED (4 4 COMPLETE|1 1 STOP|0 0 STOP))$/.test(
            x,
          ),
        ),
      );
      console.log("Verified", scenario, log.at(-1));
    } finally {
      await session.stop();
      await Promise.all(clients.splice(0).map((c) => c.close()));
      clear();
    }
  }
  await checkEmpty();
  const reopened = await open("open");
  try {
    assert.equal(await reopened.page.innerText("#status"), "Awaiting request");
    assert.equal(await reopened.page.innerText("#accessMode"), "No access");
    assert.equal(
      await reopened.page.textContent("#preference"),
      trialPreference,
    );
  } finally {
    assert.ok(await reopened.stop());
  }
  clear();
  for (const id of ["marina", "rowan"]) {
    const db = new DatabaseSync(root + "/profiles/" + id + "/profile.sqlite", {
      readOnly: true,
    });
    try {
      const rows = db
        .prepare("SELECT type,permission FROM demo_activity ORDER BY seq")
        .all();
      assert.deepEqual(
        rows.map((x) => x.type),
        id === "marina"
          ? ["approved", "read", "scope", "revoked", "preference-revoked"]
          : [],
      );
      assert.ok(rows.every((x) => x.permission === rows[0].permission));
    } finally {
      db.close();
    }
  }
  console.log(
    "Reused history refused. Locked on ordinary reopen, exact edited preference, one permission, isolated histories.",
  );
}
