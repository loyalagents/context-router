// Mac-only. A fresh installed pair, a private management page and a real SDK
// host. No Desktop setup, inherited MCP config, model, or credential path.
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { spawnSync, fork } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { stage } from "../../src/profiles/build.mjs";
import { trackTestRun } from "../test-retention.mjs";

if (process.argv.length === 2) {
  const { root, digest } = stage();
  console.log("Private offline artifact", root, digest);
  const retention = trackTestRun(root, "profile");
  retention.pin("node");
  retention.pin("node_modules");
  const child = spawnSync(
    path.join(root, "node"),
    ["--no-global-search-paths", import.meta.filename, root, digest],
    {
      cwd: root,
      env: {
        PATH: "/usr/bin:/bin",
        LANG: "C",
        HOME: root,
        TMPDIR: root,
        DO_NOT_TRACK: "1",
      },
      timeout: 90000,
      stdio: ["inherit", "inherit", "inherit", "pipe"],
    },
  );
  if (child.error) throw child.error;
  assert.equal(child.status, 0);
  // A normal exit alone cannot distinguish an early exit from the last assertion.
  assert.equal(child.output[3].toString(), digest);
  const receipt = fs.readFileSync(path.join(root, "receipt.json"));
  assert.equal(createHash("sha256").update(receipt).digest("hex"), digest);
  const runtime = Object.entries(JSON.parse(receipt).files)
    .filter(([name]) => name === "node" || name.startsWith("node_modules/"))
    .map(([path, sha256]) => ({ path, kind: "file", sha256 }));
  fs.writeFileSync(
    path.join(root, "result.json"),
    JSON.stringify({ status: "passed", receiptSha256: digest }) + "\n",
    { flag: "wx", mode: 0o600, flush: true },
  );
  retention.finish(runtime, () => {
    assert.ok(!fs.readdirSync(root).includes("endpoint"));
    const names = fs.readdirSync(path.join(root, "profiles"));
    assert.ok(names.includes("registry.json"));
    assert.ok(!names.some((n) => n === "running" || n.startsWith(".next-")));
  });
} else if (process.argv[2] === "host") await runHost(process.argv[3]);
else await journey(process.argv[2], process.argv[3]);

// Run the simulated assistant separately from the application. It uses the
// local installation path and tool traffic. No browser handle crosses IPC.
async function runHost(root) {
  assert.equal(process.cwd(), root);
  const req = createRequire(
    path.resolve(import.meta.dirname, "../../../backend/package.json"),
  );
  const { Client } = req("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = req(
    "@modelcontextprotocol/sdk/client/stdio.js",
  );
  const host = new Client(
    { name: "synthetic-client", version: "1.0" },
    { capabilities: {} },
  );
  let transportClosed = false;
  host.onclose = () => {
    transportClosed = true;
  };
  process.once("disconnect", () => host.close());
  const transport = new StdioClientTransport({
    command: "/usr/bin/env",
    args: ["-i", path.join(root, "relay")],
    cwd: root,
    stderr: "pipe",
  });
  await host.connect(transport);
  process.send(await host.listTools());
  process.on("message", async (name) => {
    try {
      const result = await host.callTool({ name, arguments: {} }, undefined, {
        timeout: 3000,
      });
      process.send(result);
    } catch {
      // Only an SDK close event proves disconnection. Never count a protocol
      // error or a timeout on an otherwise open channel as a closed peer.
      process.send(
        transportClosed ? { disconnected: true } : { callFailed: true },
      );
    }
  });
}

async function journey(root, digest) {
  assert.equal(root, process.cwd());
  assert.equal(process.execPath, path.join(root, "node"));
  const load = (name) => import(pathToFileURL(path.join(root, name)));
  const { start } = await load("main.mjs");
  const { samples } = await load("samples.mjs");
  const { parseRequestJson } = await load("request.cjs");
  assert.throws(
    () => parseRequestJson('{"method":"ping","me\\u0074hod":"tools/call"}'),
    (error) => error.kind === "duplicate",
  );
  const hostClients = new Set();
  async function connect() {
    const child = fork(import.meta.filename, ["host", root], {
      cwd: root,
      env: { PATH: "/usr/bin:/bin", LANG: "C", HOME: root, TMPDIR: root },
      timeout: 65000,
    });
    const ended = new Promise((resolve) => child.once("exit", resolve));
    function receive() {
      return new Promise((resolve, reject) => {
        const fail = () => reject(Error("SDK host exited"));
        child.once("exit", fail);
        child.once("message", (message) => {
          child.off("exit", fail);
          if (message.callFailed)
            reject(Error("SDK tool failure without transport close"));
          else if (message.disconnected) reject(Error("Disconnected"));
          else resolve(message);
        });
      });
    }
    const host = {
      callTool({ name }) {
        const result = receive();
        child.send(name);
        return result;
      },
      async close() {
        if (child.connected) child.disconnect();
        assert.equal(await ended, 0);
      },
    };
    hostClients.add(host);
    const { tools } = await receive();
    assert.deepEqual(
      tools.map((t) => t.name),
      ["request_demo_access", "read_demo_preference", "check_demo_work"],
    );
    for (const p of samples) {
      assert.ok(!JSON.stringify(tools).includes(p.preference));
      assert.ok(!JSON.stringify(tools).includes(p.work));
    }
    return host;
  }
  const request = (client, name) =>
    client.callTool({ name, arguments: {} }, undefined, { timeout: 3000 });
  const read = (client) => request(client, "read_demo_preference");
  const pair = (client) => request(client, "request_demo_access");
  const text = (r) => r.content[0].text;
  const denied = (r, reason) => {
    assert.equal(r.isError, true);
    assert.match(text(r), reason);
    assert.deepEqual(r, {
      isError: true,
      content: [
        {
          type: "text",
          text: [
            "No permission for this connection.",
            "Work context is outside the approved scope.",
            ...[
              "Access was revoked in Context Router.",
              "The preference or its policy changed.",
              "The temporary permission expired.",
            ].map(
              (prefix) =>
                prefix +
                " This connection cannot request access again. Stop here. Sharing requires a new connection and fresh approval in Context Router.",
            ),
          ].find((message) => reason.test(message)),
        },
      ],
    });
    for (const p of samples)
      assert.ok(
        !JSON.stringify(r).includes(p.work) &&
          !JSON.stringify(r).includes(p.preference),
      );
  };
  await assert.rejects(start("create", "0".repeat(64), { headless: true }));
  assert.equal(fs.existsSync(path.join(root, "profiles")), false);
  const session = await start("create", digest, { headless: true });
  let page = session.page;
  const wait = (txt) =>
    page.getByText(txt, { exact: true }).first().waitFor({ timeout: 4000 });
  const allowButton = () =>
    page.getByRole("button", { name: "Allow preference reads", exact: true });
  async function checkConsent(sample, { revoked = false, idle = false } = {}) {
    const panel = page.locator("#permission");
    const copy = (await panel.innerText()).replace(/\s+/g, " ");
    assert.match(copy, /Intended app Claude Desktop/i);
    for (const expected of [
      sample.label + "’s preference",
      revoked || idle ? "No access" : "Read only",
      "Work context and edits Blocked",
      revoked
        ? "Access duration Ended"
        : idle
          ? "Access duration None"
          : "Access duration Up to 15 minutes",
      "only the local relay",
      "can’t verify the app, account or chat",
      "Chat, Cowork and Code",
      "other chats",
      "repeated reads",
      "the pairing code and tool results",
      "off this Mac",
      "Anthropic",
      "stored",
      "can’t erase",
    ]) {
      assert.ok(copy.includes(expected), expected);
    }
    assert.doesNotMatch(
      copy,
      /offline rehearsal|simulated assistant|local test client/i,
    );
    const activity = await page.locator("#activity").innerText();
    assert.doesNotMatch(activity, /Claude/);
    if (activity) assert.match(activity, /Permission [0-9a-f]{8}/);
  }
  async function checkWidth(selector) {
    assert.ok(await page.locator(selector).isVisible());
    assert.ok(
      await page.locator(selector).evaluate((button) => {
        const rect = button.getBoundingClientRect();
        return (
          document.documentElement.scrollWidth <= innerWidth &&
          rect.left >= 0 &&
          rect.right <= innerWidth &&
          button.scrollWidth <= button.clientWidth
        );
      }),
    );
  }
  async function checkNoAccess(status, duration) {
    await page
      .getByRole("status")
      .filter({ hasText: status })
      .waitFor({ timeout: 4000 });
    assert.equal(await page.innerText("#status"), status);
    assert.equal(await page.getAttribute("#status", "data-state"), "locked");
    assert.equal(await page.innerText("#accessMode"), "No access");
    assert.equal(await page.innerText("#duration"), duration);
    assert.ok(await page.isHidden("#allow"));
    assert.ok(await page.isHidden("#revoke"));
    await checkWidth("#status");
  }
  async function checkReconnect() {
    await checkWidth("#reconnect");
    const message = (await page.innerText("#reconnect")).replace(/\s+/g, " ");
    assert.match(message, /later approved demo/);
    assert.match(message, /new connection/);
    assert.match(message, /new chat can reuse the old connection/);
  }
  async function checkLocked() {
    await checkNoAccess("Awaiting request", "None");
    assert.ok(await page.locator("#locked").isVisible());
    assert.match(await page.innerText("#locked"), /new connection/);
    assert.ok(await page.isHidden("#reconnect"));
    assert.ok(!(await page.locator("#revoked").isVisible()));
  }
  async function checkRevoked() {
    await checkReconnect();
    const badge = page.getByRole("status");
    assert.equal(await badge.innerText(), "Access revoked");
    assert.equal(await badge.getAttribute("data-state"), "locked");
    assert.ok(await page.locator("#revoked").isVisible());
    assert.ok(!(await page.locator("#locked").isVisible()));
    const limits = await page.locator("#limits").innerText();
    assert.match(limits, /No access/);
    assert.match(limits, /Ended/);
    assert.doesNotMatch(limits, /Read only|15 minutes/);
    assert.match(
      await page.locator("#revoked").innerText(),
      /New reads are blocked/,
    );
    assert.ok(!(await page.locator("#revoke").isVisible()));
    await checkWidth("#status");
  }
  async function revoke() {
    await page.getByRole("button", { name: "Revoke access" }).click();
    await page
      .locator("#activity")
      .getByText("Access revoked", { exact: true })
      .waitFor({ timeout: 4000 });
    await checkRevoked();
  }
  async function switchTo(sample) {
    await page.selectOption("#profile", sample.id);
    await wait(sample.label + "’s demo");
    await checkLocked();
    assert.equal(
      await page.locator("#preference").textContent(),
      sample.preference,
    );
  }
  async function allow(client, sample = samples[0]) {
    const result = await pair(client);
    assert.match(text(result), /^[A-F0-9]{8}$/);
    await wait("Approval requested");
    assert.ok(!(await page.locator("#revoked").isVisible()));
    await checkConsent(sample);
    await wait("Only enter a code you requested in Claude Desktop.");
    assert.match(await page.locator("#timer").innerText(), /^\d+s left$/);
    assert.equal(await page.inputValue("#code"), "");
    await page.fill("#code", text(result));
    await page.press("#code", "Enter");
    denied(await read(client), /No permission/);
    assert.ok(await allowButton().isVisible());
    if (sample === samples[0]) {
      await allowButton().focus();
      await page.keyboard.press("Enter");
    } else await allowButton().click();
    await wait("Access granted");
    assert.equal(await page.inputValue("#code"), "");
    await checkConsent(sample);
    await checkWidth("#revoke");
    assert.match(await page.locator("#until").innerText(), /disconnect/);
  }
  const capture = async (name) =>
    page.screenshot({ path: path.join(root, name + ".png"), fullPage: true });
  let revokedPermission;
  try {
    page.setDefaultTimeout(4500);
    await checkLocked();
    await checkConsent(samples[0], { idle: true });
    const footer = (await page.locator("footer").innerText()).replace(
      /\s+/g,
      " ",
    );
    assert.match(footer, /Activity starts with approval\./);
    assert.match(footer, /An allowed read does not confirm delivery\./);
    await wait("request_demo_access");
    await capture("locked");
    // A rule can block a profile before it has ever granted access.
    for (const policy of ["blocked", "shareable"]) {
      await page.click("#edit");
      await page.selectOption("#policy", policy);
      await page.click("#save");
      await page.locator("#editor").waitFor({ state: "hidden" });
      if (policy === "blocked") {
        await checkNoAccess("Sharing blocked", "None");
        assert.ok(await page.isHidden("#locked"));
        assert.ok(await page.isHidden("#reconnect"));
        assert.doesNotMatch(await page.innerText("#permission"), /Ended/);
      } else await checkLocked();
      assert.equal(await page.locator("#activity li").count(), 0);
    }
    const a = await connect(),
      other = await connect();
    denied(await read(a), /No permission/);
    const code = text(await pair(a));
    await wait("Approval requested");
    await checkConsent(samples[0]);
    await checkWidth("#allow");
    assert.ok(
      await allowButton().evaluate(
        (el) => el.getBoundingClientRect().bottom <= innerHeight,
      ),
    );
    await capture("pending");
    await page.setViewportSize({ width: 390, height: 780 });
    await checkWidth("#allow");
    await checkWidth("#decline");
    await checkWidth("footer");
    await capture("pending-narrow");
    await page.fill("#code", code.slice(0, 7));
    await allowButton().click();
    assert.ok(await page.locator("#code:invalid").isVisible());
    denied(await read(a), /No permission/);
    denied(await pair(other), /No permission/);
    await page.getByRole("button", { name: "Decline" }).click();
    await checkLocked();
    denied(await read(a), /No permission/);
    await page.setViewportSize({ width: 1080, height: 790 });
    const newCode = text(await pair(a));
    assert.notEqual(newCode, code);
    await wait("Approval requested");
    assert.equal(await page.inputValue("#code"), "");
    await page.fill("#code", code);
    await allowButton().click();
    await checkLocked();
    await page
      .getByRole("alert")
      .getByText(/no longer valid/)
      .waitFor({ timeout: 3000 });
    denied(await read(a), /No permission/);
    // Decline, stale code and locked reads all precede the first approval.
    assert.ok(await page.locator("#empty").isVisible());
    assert.equal(await page.locator("#activity li").count(), 0);
    await allow(a);
    denied(await read(other), /No permission/);
    assert.equal(text(await read(a)), samples[0].preference);
    denied(await request(a, "check_demo_work"), /outside the approved scope/);
    await wait("Work context denied");
    assert.equal(await page.getByRole("status").innerText(), "Access granted");
    await capture("approved");
    await revoke();
    await capture("revoked-immediate");
    denied(await pair(a), /revoked/);
    denied(await request(a, "check_demo_work"), /revoked/);
    await wait("Work denied after revocation");
    denied(await read(a), /revoked/);
    await wait("Preference denied after revocation");
    await checkConsent(samples[0], { revoked: true });
    await checkRevoked();
    const displayed = await page
      .locator("#activity li small")
      .evaluateAll((rows) =>
        rows.map((row) => ({ id: row.title, label: row.textContent })),
      );
    assert.equal(displayed.length, 6);
    revokedPermission = displayed[0].id;
    assert.ok(
      displayed.every(
        (row) =>
          row.id === revokedPermission &&
          row.label === "Permission " + revokedPermission.slice(0, 8),
      ),
    );
    await capture("revoked");
    console.log(
      "Consent: explicit approval, invalid code refusal, connection and sharing notices, keyboard and narrow controls verified.",
    );
    console.log(
      "First profile: explicit consent, peer separation, read, scope denial and revoked denial observed.",
    );
    // An older revocation in Activity must never label a new disconnect.
    const departing = await connect();
    await allow(departing);
    await departing.close();
    hostClients.delete(departing);
    await wait("Connection closed");
    await checkLocked();
    assert.match(
      await page.innerText("#lastClose"),
      /The connection closed or lost contact/,
    );
    assert.match(
      await page.innerText("#activity"),
      /The connection closed or lost contact/,
    );
    const switching = await connect();
    await allow(switching);
    assert.match(
      await page.innerText("#lastClose"),
      /Current access remains active/,
    );
    await switchTo(samples[1]);
    await assert.rejects(read(switching), /Disconnected/);
    await wait("No activity in this profile yet.");
    const b = await connect();
    denied(await read(b), /No permission/);
    await page.setViewportSize({ width: 390, height: 780 });
    await allow(b, samples[1]);
    await capture("active-narrow");
    await page.setViewportSize({ width: 1080, height: 790 });
    assert.equal(text(await read(b)), samples[1].preference);
    denied(await request(b, "check_demo_work"), /outside the approved scope/);
    await wait("Work context denied");
    await capture("second");
    await switchTo(samples[0]);
    await assert.rejects(read(b), /Disconnected/);
    const returned = await connect();
    denied(await read(returned), /No permission/);
    await wait("Access ended on profile switch");
    await allow(returned);
    await page.close();
    assert.equal(await session.closed, true);
    await assert.rejects(read(returned), /Disconnected/);
    console.log(
      "Second profile: distinct result, isolated Activity and both switch directions verified.",
    );
  } finally {
    await session.stop();
    await Promise.all([...hostClients].map((c) => c.close()));
    hostClients.clear();
  }
  const next = await start("open", digest, { headless: true });
  page = next.page;
  try {
    page.setDefaultTimeout(4500);
    await checkLocked();
    await wait("Access ended on shutdown");
    denied(await read(await connect()), /No permission/);
    await switchTo(samples[1]);
    await wait("Access ended on profile switch");
    assert.equal(await page.locator("#activity li").count(), 4);
    await page.setViewportSize({ width: 390, height: 780 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await capture("narrow");
    const mobile = await connect();
    await allow(mobile, samples[1]);
    await revoke();
    denied(await read(mobile), /revoked/);
    await wait("Preference denied after revocation");
    await checkRevoked();
    await checkConsent(samples[1], { revoked: true });
    await capture("revoked-narrow");
    await switchTo(samples[0]);
    await assert.rejects(read(mobile), /Disconnected/);
    await switchTo(samples[1]);
    await wait("Preference denied after revocation");
    await checkLocked();
    await checkConsent(samples[1], { idle: true });
    await page.setViewportSize({ width: 1080, height: 790 });
    const last = await connect();
    await allow(last, samples[1]);
    // Hold the management renderer in an unresponsive state, leaving the
    // browser and MCP connection running. No permission may outlive its UI.
    await page.evaluate(() => {
      window.reviewStatus = () => new Promise(() => {});
    });
    await new Promise((resolve) => setTimeout(resolve, 3300));
    await assert.rejects(read(last), /Disconnected/);
    assert.equal(await next.closed, false);
  } finally {
    await next.stop();
    await Promise.all([...hostClients].map((c) => c.close()));
  }
  const history = (s) => {
    const db = new DatabaseSync(
      path.join(root, "profiles", s.id, "profile.sqlite"),
      { readOnly: true },
    );
    try {
      return db.prepare("SELECT * FROM demo_activity ORDER BY seq").all();
    } finally {
      db.close();
    }
  };
  const first = history(samples[0]),
    second = history(samples[1]);
  assert.deepEqual(
    first.map((e) => e.type),
    [
      "approved",
      "read",
      "scope",
      "revoked",
      "work-revoked",
      "preference-revoked",
      "approved",
      "disconnected",
      "approved",
      "switched",
      "approved",
      "closed",
    ],
  );
  assert.deepEqual(
    second.map((e) => e.type),
    [
      "approved",
      "read",
      "scope",
      "switched",
      "approved",
      "revoked",
      "preference-revoked",
      "approved",
      "closed",
    ],
  );
  assert.equal(second[4].permission, second[6].permission);
  assert.equal(first[0].permission, first[5].permission);
  assert.equal(first[0].permission, revokedPermission);
  assert.ok(first[5].at - first[0].at < 900000);
  assert.ok(
    second.every((e) => first.every((a) => a.permission !== e.permission)),
  );
  for (const p of samples)
    assert.ok(!JSON.stringify([first, second]).includes(p.preference));
  assert.ok(!fs.existsSync(path.join(root, "endpoint")));
  console.log(
    "Reopened locked. Exact revoked permission matched. Stalled management screen retired access. No listener remains.",
  );
  hostClients.clear();
  const edited = {
    ...samples[0],
    preference: "Give two steps for the <fictional> lighthouse & stop.",
  };
  async function checkEditEnded(blocked = false) {
    await page.locator("#editor").waitFor({ state: "hidden" });
    await checkNoAccess(blocked ? "Sharing blocked" : "Access ended", "Ended");
    if (blocked) assert.ok(await page.isHidden("#reconnect"));
    else await checkReconnect();
    assert.equal(
      await page.locator("#endedTitle").innerText(),
      "Access ended after an edit",
    );
    assert.equal(await page.locator("#accessMode").innerText(), "No access");
    assert.ok(await page.locator("#ended").isVisible());
    assert.ok(!(await page.locator("#locked").isVisible()));
    assert.ok(!(await allowButton().isVisible()));
  }
  async function delayAction(button) {
    await page.evaluate(() => {
      const submit = window.profileAction;
      window.profileAction = (...args) =>
        new Promise((resolve) => {
          window.profileAction = submit;
          window.sendDelayedAction = async () => {
            delete window.sendDelayedAction;
            const ok = await submit(...args);
            resolve(ok);
            return ok;
          };
        });
    });
    await page.click(button);
  }
  async function delayAcknowledgement() {
    await page.evaluate(() => {
      const submit = window.profileAction;
      window.profileAction = async (...args) => {
        window.profileAction = submit;
        const ok = await submit(...args);
        return new Promise((resolve) => {
          window.releaseAck = () => {
            delete window.releaseAck;
            resolve(ok);
          };
        });
      };
    });
  }
  const editor = await start("open", digest, { headless: true });
  page = editor.page;
  try {
    page.setDefaultTimeout(4500);
    await checkLocked();
    // A rejected draft must never look saved, even if the preview changes.
    const saveStatus = () => page.innerText("#saveState");
    await page.setViewportSize({ width: 390, height: 780 });
    await page.click("#edit");
    await page.selectOption("#policy", "blocked");
    assert.equal(await saveStatus(), "Unsaved changes");
    for (const value of ["  ", "two\nlines", "a".repeat(301)]) {
      await page.fill("#draft", value);
      await page.click("#save");
      const error = await page.innerText("#draftError");
      assert.ok(error);
      assert.equal(await page.getAttribute("#draft", "aria-invalid"), "true");
      await page.selectOption("#policy", "sensitive");
      assert.equal(await page.innerText("#draftError"), error);
      assert.equal(await page.inputValue("#draft"), value);
      assert.equal(
        await page.textContent("#preference"),
        samples[0].preference,
      );
      assert.equal(await saveStatus(), "Unsaved changes");
      await checkWidth("#save");
    }
    await page.fill("#draft", edited.preference);
    assert.equal(await page.innerText("#draftError"), "");
    await page.click("#cancelEdit");
    assert.equal(await saveStatus(), "");
    await page.setViewportSize({ width: 1080, height: 790 });
    const original = await connect();
    // Pause one real Save at the renderer boundary until an MCP pairing
    // request invalidates it. Neither the poll nor the refusal may erase it.
    await page.click("#edit");
    await page.fill("#draft", edited.preference);
    await page.selectOption("#policy", "blocked");
    assert.equal(
      await page.innerText("#preview"),
      "This rule blocks all preference reads.",
    );
    await delayAction("#save");
    assert.equal(await saveStatus(), "Saving…");
    assert.match(text(await pair(original)), /^[A-F0-9]{8}$/);
    await wait("Approval requested");
    assert.equal(await page.evaluate(() => window.sendDelayedAction()), false);
    async function checkDraft() {
      assert.equal(await saveStatus(), "Unsaved changes");
      assert.equal(await page.inputValue("#draft"), edited.preference);
      assert.equal(await page.inputValue("#policy"), "blocked");
      assert.ok(await page.isVisible("#editor"));
      assert.ok(await page.isDisabled("#save"));
      assert.ok(await page.isDisabled("#profile"));
      assert.ok(await page.isVisible("#reviewEdit"));
      assert.equal(
        await page.textContent("#preference"),
        samples[0].preference,
      );
    }
    await checkDraft();
    assert.ok(await allowButton().isDisabled());
    denied(await read(original), /No permission/);
    await page.click("#reviewEdit");
    assert.ok(await page.isEnabled("#save"));
    assert.ok(await allowButton().isDisabled());
    // The refreshed decision can beat the Decline acknowledgement.
    await delayAcknowledgement();
    await page.click("#decline");
    await checkLocked();
    await checkDraft();
    await page.evaluate(() => window.releaseAck());
    await checkDraft();
    await page.click("#cancelEdit");
    assert.ok(await page.isEnabled("#profile"));
    await allow(original);
    await page.click("#edit");
    await page.fill("#draft", edited.preference);
    assert.equal(
      await page.innerText("#preview"),
      "A new approval allows only this preference to be read.",
    );
    assert.equal(text(await read(original)), samples[0].preference);
    await page.click("#save");
    await wait(edited.preference);
    await checkEditEnded();
    assert.equal(await saveStatus(), "Saved");
    await wait("Access ended after an edit");
    denied(await read(original), /changed/);
    denied(await pair(original), /changed/);
    await wait("Preference denied after an edit");
    await checkEditEnded();
    await capture("edited");
    const again = await connect();
    await allow(again, edited);
    assert.equal(text(await read(again)), edited.preference);
    await page.setViewportSize({ width: 390, height: 780 });
    await page.click("#edit");
    await page.selectOption("#policy", "sensitive");
    assert.equal(
      await page.innerText("#preview"),
      "Sensitive preferences cannot be shared in this demo.",
    );
    await checkWidth("#save");
    await checkWidth("#draft");
    await capture("editor-narrow");
    await page.click("#save");
    await wait("Sensitive preferences cannot be shared in this demo.");
    await checkEditEnded(true);
    assert.equal(await saveStatus(), "Saved");
    denied(await read(again), /changed/);
    const blocked = await connect();
    denied(await pair(blocked), /No permission/);
    await page.click("#delete");
    await page.click("#cancelDelete");
    assert.equal(
      await page.locator("#preference").textContent(),
      edited.preference,
    );
    await page.click("#delete");
    await page.click("#confirmDelete");
    await wait("No response preference saved.");
    await checkNoAccess("Preference unavailable", "None");
    assert.equal(await saveStatus(), "");
    assert.ok(await page.isHidden("#reconnect"));
    assert.ok(await page.isHidden("#locked"));
    await page.click("#edit");
    await page.fill("#draft", edited.preference);
    await page.selectOption("#policy", "shareable");
    await page.click("#save");
    await wait(edited.preference);
    denied(await read(again), /changed/);
    // No edit on a departing profile, whichever half of a switch finishes first.
    const switching = async () => {
      for (const id of ["#profile", "#edit", "#delete"])
        assert.ok(await page.isDisabled(id), id);
    };
    await delayAcknowledgement();
    await switchTo(samples[1]);
    await switching();
    await page.evaluate(() => window.releaseAck());
    const departing = await connect();
    assert.match(text(await pair(departing)), /^[A-F0-9]{8}$/);
    await wait("Approval requested");
    await page.evaluate(() => {
      const submit = window.profileAction;
      window.profileAction = async (...args) => {
        window.profileAction = submit;
        window.completeSwitch = () => submit(...args);
        return true;
      };
    });
    await page.selectOption("#profile", edited.id);
    await switching();
    // A last click on the old request can settle after the new view renders.
    await delayAction("#decline");
    assert.equal(await page.evaluate(() => window.completeSwitch()), true);
    await wait(edited.label + "’s demo");
    await checkLocked();
    assert.equal(await page.evaluate(() => window.sendDelayedAction()), false);
    assert.equal(await page.textContent("#preference"), edited.preference);
    assert.ok(await page.isEnabled("#profile"));
    assert.ok(await page.isEnabled("#edit"));
    assert.equal(await saveStatus(), "");
  } finally {
    const clean = await editor.stop();
    await Promise.all([...hostClients].map((c) => c.close()));
    hostClients.clear();
    assert.equal(clean, true, "Editor shutdown was not confirmed");
  }
  const confirm = await start("open", digest, { headless: true });
  page = confirm.page;
  try {
    page.setDefaultTimeout(4500);
    await checkLocked();
    await wait(edited.preference);
    const expiring = await connect();
    denied(await read(expiring), /No permission/);
    await allow(expiring, edited);
    await delayAction("#revoke");
    // Advance only the isolated controller process's wall clock. Exercise
    // its real expiry, relay denial, rendered state and durable Activity.
    const now = Date.now;
    const clock = mock.method(Date, "now", () => now() + 900000);
    try {
      // Allow the pending revocation fence to clear on the expired revision.
      // A read during that fence is covered separately in profile-supervision.
      await checkNoAccess("Access expired", "Ended");
      denied(await read(expiring), /expired/);
      denied(await pair(expiring), /expired/);
      assert.equal(
        await page.evaluate(() => window.sendDelayedAction()),
        false,
      );
      assert.match(await page.innerText("#feedback"), /status changed/);
      assert.doesNotMatch(
        await page.innerText("#permission"),
        /request a new code/i,
      );
      await checkNoAccess("Access expired", "Ended");
      await checkReconnect();
      assert.ok(await page.isHidden("#locked"));
      await capture("expired");
    } finally {
      clock.mock.restore();
    }
    await switchTo(samples[1]);
    assert.equal(await page.locator("#activity li").count(), second.length);
    await switchTo(edited);
    await wait("Access expired");
  } finally {
    const clean = await confirm.stop();
    await Promise.all([...hostClients].map((c) => c.close()));
    assert.equal(clean, true, "Reopened profile shutdown was not confirmed");
  }
  assert.deepEqual(history(samples[1]), second);
  const after = history(samples[0]);
  assert.deepEqual(
    after.slice(first.length).map((e) => e.type),
    [
      "approved",
      "read",
      "changed",
      "preference-changed",
      "approved",
      "read",
      "changed",
      "preference-changed",
      "preference-changed",
      "approved",
      "expired",
    ],
  );
  assert.ok(!JSON.stringify(after).includes(edited.preference));
  const changes = after.slice(first.length);
  assert.equal(
    new Set([changes[0], changes[4], changes[9]].map((e) => e.permission)).size,
    3,
  );
  for (const group of [
    changes.slice(0, 4),
    changes.slice(4, 9),
    changes.slice(9),
  ])
    assert.ok(group.every((event) => event.permission === group[0].permission));
  assert.ok(!fs.existsSync(path.join(root, "endpoint")));
  assert.ok(!fs.existsSync(path.join(root, "profiles", "running")));
  console.log(
    "Edited, blocked, deleted and recreated one example. Fresh consent, expired and ended peer denials, isolation, narrow editor and locked reopen verified.",
  );
  fs.writeSync(3, digest);
}
