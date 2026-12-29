// One continuous dashboard journey through the staged Apple Silicon pair.
// No assistant, model, client configuration or real user profile.
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { PassThrough } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { stage } from "../../src/profiles/build.mjs";

if (process.argv.length === 2) {
  const { root, digest } = stage({ dashboard: true });
  console.log("Offline stage", root, digest);
  const child = spawnSync(
    root + "/node",
    ["--no-global-search-paths", import.meta.filename, digest],
    {
      cwd: root,
      timeout: 90000,
      killSignal: "SIGKILL",
      stdio: "inherit",
      env: { HOME: root, TMPDIR: root, PATH: "/usr/bin:/bin", LANG: "C" },
    },
  );
  assert.equal(child.status, 0);
  assert.ok(!fs.existsSync(root + "/endpoint"));
} else {
  process.exitCode = 1; // Next installs exception handlers. Require explicit success.
  const root = process.cwd();
  assert.equal(process.execPath, root + "/node");
  const require = createRequire(
    new URL("../../../backend/package.json", import.meta.url),
  );
  require("../web/test/deny-egress.cjs");
  const { startDashboard } = await import(root + "/dashboard.mjs");
  const { trialPreference } = await import(root + "/supervision.mjs");
  const control = new PassThrough(),
    messages = [],
    clients = [];
  const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
  const {
    StdioClientTransport,
  } = require("@modelcontextprotocol/sdk/client/stdio.js");
  const tools = [
    "request_demo_access",
    "read_demo_preference",
    "check_demo_work",
  ];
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
    const list = (await client.listTools()).tools;
    assert.deepEqual(
      list.map((t) => t.name),
      tools,
    );
    assert.ok(
      list.every(
        (t) =>
          !Object.keys(t.inputSchema.properties).length &&
          t.inputSchema.additionalProperties === false,
      ),
    );
    return client;
  }
  async function wait(line) {
    for (let n = 0; n < 400; n++) {
      if (messages.includes(line)) return;
      assert.ok(
        !messages.some((s) => s.startsWith("CLOSED")),
        "Stopped before " + line,
      );
      await delay(40);
    }
    assert.fail("Missing " + line);
  }
  const session = await startDashboard(process.argv[2], {
    headless: true,
    control,
    report(text) {
      messages.push(text);
      console.log(text);
    },
  });
  const { page } = session;
  try {
    const button = (name) => page.getByRole("button", { name, exact: true });
    const visible = (text) => page.getByText(text, { exact: true }).waitFor();
    await button("Save Preference").click();
    await wait("READY");
    await visible("No access");
    assert.equal(await button("Review removal").count(), 0);
    const owner = await discover();
    const other = await discover();
    assert.equal(messages.filter((s) => s === "DISCOVERED 3").length, 2);
    await other.close();
    await wait("DISCOVERY CLOSED");
    async function call(step, name) {
      control.write(step + "\n");
      await wait("ARMED " + step);
      const result = await owner.callTool({ name, arguments: {} }, undefined, {
        timeout: 4000,
      });
      assert.equal(result.isError, step > 2);
      assert.equal(result.content.length, 1);
      assert.equal(result.content[0].type, "text");
      return result.content[0].text;
    }
    const code = await call(1, tools[0]);
    assert.ok(/^[A-F0-9]{8}$/.test(code));
    await page.getByLabel("Connection code").fill(code);
    await button("Review preference").click();
    await visible(trialPreference);
    await page.getByText(/Anthropic/).waitFor();
    await button("Allow one demo read").click();
    await wait("DISPLAYED active 1");
    assert.equal(await call(2, tools[1]), trialPreference);
    await wait("DISPLAYED active 2");
    await visible("Read admitted");
    assert.equal(
      await call(3, tools[2]),
      "Work context is outside the approved scope.",
    );
    await wait("DISPLAYED active 3");
    await visible("Work context denied");
    await visible("Access active");
    await button("Revoke access").click();
    await wait("REVOCATION CONFIRMED");
    await visible("Access revoked");
    await visible("No access");
    const denied = await call(4, tools[1]);
    assert.match(denied, /^Access was revoked in Context Router\./);
    assert.doesNotMatch(denied, /Beacon|project 73/);
    await wait("DISPLAYED idle 5");
    await visible("Preference denied after revocation");
    await visible("No access");
    const ids = await page
      .locator("[data-event]")
      .evaluateAll((list) => list.map((e) => e.dataset.permission));
    assert.equal(ids.length, 5);
    assert.equal(new Set(ids).size, 1);
    assert.ok(ids[0]);
    control.write("x\n");
    assert.equal(await session.closed, true);
    assert.ok(messages.includes("CLOSED 4 4 COMPLETE REOPEN VERIFIED"));
    assert.ok(
      !messages.some((s) =>
        [code, trialPreference, ids[0], "project 73"].some((value) =>
          s.includes(value),
        ),
      ),
    );
  } finally {
    await session.stop(true);
    await Promise.allSettled(clients.map((c) => c.close()));
  }
  process.exitCode = 0;
}
