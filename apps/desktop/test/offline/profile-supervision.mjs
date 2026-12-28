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
  run("early");
  run("supervised");
  run("unconfirmed");
  run("failures");
} else await journey(process.cwd(), process.argv[2], process.argv[3]);

function run(suite) {
  const { root, digest } = stage();
  console.log("Private offline artifact", root, digest);
  execFileSync(
    root + "/node",
    ["--no-global-search-paths", import.meta.filename, digest, suite],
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
}

async function journey(root, digest, suite) {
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
  if (suite === "failures") {
    // Use ordinary sessions so the four-step script cannot be what blocks a
    // read while dispatch is stalled. Never use this root for supervision.
    for (const fault of [
      "rejected",
      "unanswered",
      "missing commit",
      "switch",
      "replacement",
    ]) {
      const session = await open(fault === "rejected" ? "create" : "open");
      const p = session.page;
      p.setDefaultTimeout(4500);
      const client = await discover();
      try {
        const pair = await call(client, "request_demo_access");
        await p.fill("#code", pair.content[0].text);
        await p.click("#allow");
        await p.getByText("Access granted", { exact: true }).waitFor();
        const other = fault === "replacement" ? await discover() : null;
        await p.evaluate((fault) => {
          const submit = window.profileAction;
          window.profileAction = async (key, input) => {
            if (input.action !== "revoke") return submit(key, input);
            if (fault === "switch" || fault === "replacement") {
              return new Promise((resolve) => {
                window.lateRevoke = async () => {
                  const ok = await submit(key, input);
                  resolve(ok);
                  return ok;
                };
              });
            }
            if (fault === "rejected") throw Error("Fixture rejected");
            if (fault === "unanswered") return new Promise(() => {});
            return true;
          };
        }, fault);
        await p.click("#revoke");
        if (fault === "switch" || other) {
          if (other) {
            await client.close();
            const next = await call(other, "request_demo_access");
            assert.ok(!next.isError);
            await p.getByText("Approval requested", { exact: true }).waitFor();
          } else {
            await p.selectOption("#profile", "rowan");
            await p.getByText("Rowan’s demo", { exact: true }).waitFor();
          }
          assert.equal(await p.evaluate(() => window.lateRevoke()), false);
          assert.match(
            await p.innerText("#feedback"),
            /Marina.*previous permission/,
          );
          assert.ok(await p.isHidden("#revoked"));
          if (other) {
            assert.equal(await p.innerText("#status"), "Approval requested");
            await other.close();
          } else assert.equal(await p.innerText("#accessMode"), "No access");
          continue;
        }
        await p.getByText(/Revocation not confirmed/).waitFor();
        assert.ok(await p.isHidden("#revoked"));
        assert.match(await p.innerText("#status"), /Revoking/);
        if (fault === "unanswered") {
          // The warning appears after multiple responsive heartbeats.
          await assert.rejects(read(client), /connection closed/i);
          await p
            .getByText("Access ended", { exact: true })
            .or(p.getByText("Awaiting request", { exact: true }))
            .waitFor();
          assert.equal(await p.innerText("#accessMode"), "No access");
          assert.match(
            await p.innerText("#lastClose"),
            /could not complete a request/,
          );
        } else {
          assert.equal(await session.closed, false);
        }
      } finally {
        await session.stop();
        await client.close();
        clear();
      }
    }
    const db = new DatabaseSync(root + "/profiles/marina/profile.sqlite", {
      readOnly: true,
    });
    try {
      assert.deepEqual(
        db
          .prepare("SELECT type FROM demo_activity ORDER BY seq")
          .all()
          .map((r) => r.type),
        [
          "approved",
          "closed",
          "approved",
          "disconnected",
          "approved",
          "closed",
          "approved",
          "switched",
          "approved",
          "disconnected",
        ],
      );
      assert.equal(
        db.prepare("SELECT reason FROM demo_activity WHERE seq=4").get().reason,
        "unavailable",
      );
    } finally {
      db.close();
    }
    console.log(
      "Rejected, unanswered and falsely acknowledged revocations failed closed without a read or false confirmation.",
    );
    return;
  }
  assert.ok(["early", "supervised", "unconfirmed"].includes(suite));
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
  const scenarios =
    suite === "supervised"
      ? ["unverified", "automatic", "owner closed", "complete"]
      : [suite];
  for (const scenario of scenarios) {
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
          // Commit Allow but hold its browser response while the permission
          // is active. Revoke must bypass the still-busy action handler.
          await p.evaluate(() => {
            const submit = window.profileAction;
            window.revokeAttempts = 0;
            window.profileAction = async (key, input) => {
              if (input.action === "allow") {
                const ok = await submit(key, input);
                return new Promise((resolve) => {
                  window.releaseAllow = () => resolve(ok);
                });
              }
              if (input.action === "revoke") {
                window.revokeAttempts++;
                await new Promise((resolve) => {
                  window.dispatchRevoke = resolve;
                });
                const ok = await submit(key, input);
                return new Promise((resolve) => {
                  window.releaseRevoke = () => resolve(ok);
                });
              }
              return submit(key, input);
            };
          });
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
          if (scenario === "early") {
            // No work call arrived. Revoke with a step armed and the earlier
            // approval response still pending in the browser.
            const disconnected = new Set();
            for (const client of [second, third])
              client.onclose = () => disconnected.add(client);
            await p.click("#revoke");
            await p.waitForFunction(() => !!window.dispatchRevoke);
            await p.evaluate(() => window.dispatchRevoke());
            await wait("EARLY REVOKE VERIFIED");
            assert.equal(await p.innerText("#status"), "Access revoked");
            assert.equal(await p.innerText("#accessMode"), "No access");
            assert.equal(await p.innerText("#duration"), "Ended");
            assert.match(
              await p.innerText("#earlyEnd"),
              /before the work check/,
            );
            assert.ok(await p.isVisible("#earlyEnd"));
            assert.ok(await p.isHidden("#reconnect"));
            assert.equal(await p.innerText("#lastClose"), "");
            assert.deepEqual(
              await p.locator("#activity li span").allTextContents(),
              ["Access revoked", "Preference read allowed", "Access approved"],
            );
            assert.ok(
              await p.evaluate(() => {
                const notice = document.querySelector("#earlyEnd");
                notice.hidden = true;
                const refused = window.reviewStatus() === null;
                notice.hidden = false;
                window.releaseRevoke();
                window.releaseAllow();
                const review = window.reviewStatus;
                window.reviewStatus = () => {
                  const response = review();
                  window.refreshed = !!response;
                  return response;
                };
                return refused && !!review();
              }),
            );
            assert.ok(!fs.existsSync(root + "/endpoint"));
            assert.ok(fs.existsSync(root + "/profiles/running"));
            for (let n = 0; n < 100 && disconnected.size < 2; n++)
              await delay(20);
            assert.equal(disconnected.size, 2);
            await assert.rejects(call(second, "check_demo_work"));
            await assert.rejects(read(third));
            await p.waitForFunction(() => window.refreshed);
            assert.equal(await p.innerText("#status"), "Access revoked");
            assert.equal(await p.innerText("#feedback"), "");
            control.write("x\n");
            assert.equal(await session.closed, false);
            assert.deepEqual(log.slice(-5), [
              "REQUEST 2",
              "REPLY 2 OK",
              "ARMED 3",
              "EARLY REVOKE VERIFIED",
              "CLOSED 2 2 STOP",
            ]);
            console.log(
              "Early revoke kept the confirmation visible and stopped both relays.",
            );
            continue;
          }
          const work = await call(second, "check_demo_work");
          assert.ok(
            work.isError &&
              work.content[0].text ===
                "Work context is outside the approved scope.",
          );
          await p.getByText("Work context denied", { exact: true }).waitFor();
          if (scenario === "unconfirmed") {
            await wait("REPLY 3 DENIED");
            control.write("4\n");
            assert.equal(await session.closed, false);
            assert.deepEqual(log.slice(-3), [
              "REPLY 3 DENIED",
              "REVOCATION UNCONFIRMED",
              "CLOSED 3 3 STOP",
            ]);
            assert.ok(
              !log.includes("ARMED 4") && !log.includes("REVOCATION CONFIRMED"),
            );
            console.log(
              "Premature step 4 stopped with revocation unconfirmed.",
            );
            continue;
          }
          await p.click("#revoke");
          assert.equal(await p.innerText("#status"), "Revoking…");
          await p.press("#revoke", "Enter");
          assert.equal(await p.evaluate(() => window.revokeAttempts), 1);
          await delay(450);
          assert.equal(await p.locator("#activity li").count(), 3);
          assert.ok(!log.includes("REVOCATION CONFIRMED"));
          await p.evaluate(() => window.dispatchRevoke());
          await p
            .locator("#status")
            .getByText("Access revoked", { exact: true })
            .waitFor();
          await wait("REVOCATION CONFIRMED");
          assert.ok(await p.isHidden("#earlyEnd"));
          assert.equal(await p.innerText("#accessMode"), "No access");
          assert.equal(await p.locator("#activity li").count(), 4);
          assert.ok(!log.includes("ARMED 4"));
          // A matching revision alone cannot stand in for the visible
          // decision. Probe the screen validator without yielding a frame.
          assert.ok(
            await p.evaluate(() => {
              for (const selector of [
                "#status",
                "#accessMode",
                "#duration",
                "#revoked",
                "#activity li:first-child",
                "#activity li:first-child span",
                "#activity li:first-child small",
              ]) {
                const element = document.querySelector(selector);
                element.hidden = true;
                const refused = window.reviewStatus() === null;
                element.hidden = false;
                if (!refused) return false;
              }
              const label = document.querySelector("#activity li small"),
                prior = label.textContent;
              label.textContent = "Permission mismatch";
              const refused = window.reviewStatus() === null;
              label.textContent = prior;
              return refused && !!window.reviewStatus();
            }),
          );
          await p.evaluate(() => {
            window.releaseRevoke();
            window.releaseAllow();
          });
          await delay(450);
          assert.equal(await p.innerText("#status"), "Access revoked");
          assert.equal(await p.innerText("#feedback"), "");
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
      assert.equal(
        log.filter((line) => line === "REVOCATION CONFIRMED").length,
        complete ? 1 : 0,
      );
      assert.ok(
        log.every((x) =>
          /^(READY|VERIFIED|DISCOVERED 3|DISCOVERY CLOSED|REVOCATION CONFIRMED|ARMED [1-4]|REQUEST [1-4]|REPLY ([12] OK|[34] DENIED)|CLOSED (4 4 COMPLETE|1 1 STOP|0 0 STOP))$/.test(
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
    assert.ok(await reopened.page.isHidden("#earlyEnd"));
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
          ? suite === "early"
            ? ["approved", "read", "revoked"]
            : suite === "unconfirmed"
              ? ["approved", "read", "scope", "closed"]
              : ["approved", "read", "scope", "revoked", "preference-revoked"]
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
