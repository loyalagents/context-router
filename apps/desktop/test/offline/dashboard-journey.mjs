// A continuous dashboard journey and one independent early-revoke exercise.
// No assistant, model, client configuration or real user profile.
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { PassThrough } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { stage } from "../../src/profiles/build.mjs";

function run(scenario) {
  const { root, digest } = stage({ dashboard: true });
  console.log("Offline stage", scenario, root, digest);
  const child = spawnSync(
    root + "/node",
    ["--no-global-search-paths", import.meta.filename, digest, scenario],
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
}

if (process.argv.length === 2) {
  run("full");
  run("early");
} else {
  const scenario = process.argv[3];
  assert.ok(scenario === "full" || scenario === "early");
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
    await wait("DISPLAYED pending 0");
    const panel = page.getByRole("region", { name: "Temporary sharing" });
    const request = await panel.getAttribute("data-request");
    assert.ok(request);
    const input = page.getByLabel("Connection code");
    if (scenario === "full") {
      const wrong = (code[0] === "0" ? "1" : "0") + code.slice(1);
      await input.fill(wrong);
      await button("Review preference").click();
      const retry =
        "That code didn’t match. Check the eight characters and try again.";
      await visible(retry);
      // Let a real status refresh finish before correcting the typo.
      const updates = Number(await panel.getAttribute("data-updates"));
      await page.waitForFunction(
        (n) =>
          Number(
            document.querySelector("[data-relay-stage]")?.dataset.updates,
          ) > n,
        updates,
      );
      await visible(retry);
      assert.ok((await panel.getAttribute("data-request")) === request);
      assert.equal(await panel.getAttribute("data-relay-stage"), "pending");
      await visible("No access");
      assert.equal(await panel.locator("[data-event], blockquote").count(), 0);
      assert.equal(await button("Allow one demo read").count(), 0);
      assert.ok(!messages.some((line) => line.includes(wrong)));
    }
    await input.fill(code);
    await button("Review preference").click();
    await visible(trialPreference);
    assert.ok((await panel.getAttribute("data-request")) === request);
    assert.equal(await panel.getByRole("alert").count(), 0);
    await page.getByText(/Anthropic/).waitFor();
    // Exercise the real DOM click, HTTP handler and transport shutdown as
    // soon as approval renders. The unit test fixes exact heartbeat ordering.
    let disconnected;
    if (scenario === "early") {
      disconnected = new Promise((resolve) => {
        owner.onclose = resolve;
      });
      await page.evaluate(() => {
        const observer = new MutationObserver(() => {
          const revoke = document.querySelector("[data-revoke]:enabled");
          if (revoke) {
            observer.disconnect();
            revoke.click();
          }
        });
        observer.observe(document.body, {
          childList: true,
          attributes: true,
          subtree: true,
        });
      });
    }
    await button("Allow one demo read").click();
    if (scenario === "early") {
      await wait("EARLY REVOKE VERIFIED");
      await disconnected;
      assert.ok(!fs.existsSync(root + "/endpoint"));
      await visible("Access revoked");
      await visible("No access");
      const events = await panel
        .locator("[data-event]")
        .evaluateAll((rows) =>
          rows.map((r) => ({
            event: r.dataset.event,
            id: r.dataset.permission,
          })),
        );
      assert.deepEqual(
        events.map((e) => e.event),
        ["revoked", "approved"],
      );
      assert.ok(events.every((e) => e.id === request));
      control.write("x\n");
      assert.equal(await session.closed, false);
      assert.ok(messages.includes("CLOSED 1 1 STOP"));
      assert.ok(
        !messages.some(
          (line) => line.includes("COMPLETE") || line.startsWith("ARMED 2"),
        ),
      );
    } else {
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
      assert.ok(ids[0] === request);
    }
    assert.ok(
      !messages.some((s) =>
        [code, trialPreference, request, "project 73"].some((value) =>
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
