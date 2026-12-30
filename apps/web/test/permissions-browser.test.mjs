import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { browserFixture as createFixture } from "./browser-fixture.mjs";
import { demoClientsFixture, openDemo } from "./demo-browser-fixture.mjs";
// Only plain manual fixtures can claim the next isolated store.
const browserFixture = (t, options) => createFixture(t, { nextManual: "prepared", ...options });
const clients = (f) => JSON.parse(f.cli("local-mcp.js", "list").stdout).result;
async function open(f, id = f.initialClient.id) {
  f.page.setDefaultTimeout(10000);
  await f.page.goto(f.ready.origin + "/dashboard/permissions");
  await f.page.getByLabel("Unlock token").fill(f.bootstrap);
  await f.page.getByRole("button", { name: "Unlock local dashboard" }).click();
  await f.page
    .getByRole("button", { name: "Edit permissions " + id, exact: true })
    .click();
  const panel = f.page.getByRole("region", {
    name: "Edit permissions",
    exact: true,
  });
  await panel.getByLabel("Maximum value access").waitFor();
  return panel;
}
async function preview(panel) {
  await panel.getByRole("button", { name: "Preview resulting access" }).click();
  await panel
    .getByRole("region", { name: "Resulting access preview" })
    .waitFor();
}
async function save(panel) {
  await preview(panel);
  await panel
    .getByRole("button", { name: "Save permissions", exact: true })
    .click();
  await panel.getByText("Permissions saved", { exact: true }).waitFor();
}
function rules(f, id) {
  const c = f.database.connect();
  try {
    return c.all(
      "SELECT * FROM permission_grants WHERE client_key=? ORDER BY target,action",
      [`local:${id}`],
    );
  } finally {
    c.close();
  }
}

test(
  "permissions editor searches scope, preserves custom arrays, shows widening and saves once with credentials intact",
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t),
      client = f.initialClient;
    f.cli(
      "local-mcp.js",
      "permissions",
      "--id",
      client.id,
      "--capabilities",
      "preferences:read,preferences:suggest",
      "--targets",
      "custom-legacy.*,profile.*",
    );
    let mutations = 0;
    f.page.on("request", (req) => {
      if (req.url().endsWith("/api/local/mcp/save")) mutations++;
    });
    const panel = await open(f, client.id);
    if (process.env.PERMISSIONS_CARDS_SCREENSHOT)
      await f.page
        .locator("ul")
        .filter({
          has: f.page.getByRole("button", {
            name: "Rename " + client.id,
            exact: true,
          }),
        })
        .screenshot({ path: process.env.PERMISSIONS_CARDS_SCREENSHOT });
    assert.equal(
      await panel.getByLabel("Maximum value access").inputValue(),
      "Suggest changes",
    );
    await panel.getByLabel("Allow definition management (DEFINE)").check();
    await panel.getByLabel("Search categories or fields").fill("first_name");
    await panel
      .getByRole("button", { name: /Allow target profile.first_name/ })
      .first()
      .waitFor();
    await preview(panel);
    await panel.getByText("Access widening", { exact: true }).waitFor();
    if (process.env.PERMISSIONS_SCREENSHOT)
      await panel.screenshot({ path: process.env.PERMISSIONS_SCREENSHOT });
    await panel
      .getByRole("button", { name: "Save permissions", exact: true })
      .click();
    await panel.getByText("Permissions saved", { exact: true }).waitFor();
    assert.equal(mutations, 1);
    const after = clients(f)[0];
    assert.deepEqual(after.policy.capabilities, [
      "preferences:read",
      "preferences:suggest",
      "preferences:define",
    ]);
    assert.deepEqual(after.policy.targets, ["custom-legacy.*", "profile.*"]);
    assert.equal(after.id, client.id);
    assert.equal(after.generation, 1);
    for (const level of ["Blocked", "Read", "Suggest changes", "Write"]) {
      await panel.getByLabel("Maximum value access").selectOption(level);
      await save(panel);
      assert.equal(
        await panel
          .getByLabel("Allow definition management (DEFINE)")
          .isChecked(),
        true,
      );
    }
    assert.equal(mutations, 5);
  },
);

test(
  "parent Blocked preset writes three denies while preserving descendant READ and DEFINE exceptions",
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t),
      client = f.initialClient;
    f.cli(
      "local-mcp.js",
      "permissions",
      "--id",
      client.id,
      "--capabilities",
      "preferences:write,preferences:define",
      "--targets",
      "*",
    );
    for (const [target, action, effect] of [
      ["work.*", "READ", "ALLOW"],
      ["work.*", "SUGGEST", "DENY"],
      ["work.*", "WRITE", "DENY"],
      ["work.special", "READ", "ALLOW"],
      ["work.*", "DEFINE", "ALLOW"],
    ])
      f.cli(
        "local-mcp.js",
        "grant",
        "--id",
        client.id,
        "--target",
        target,
        "--action",
        action,
        "--effect",
        effect,
      );
    const before = rules(f, client.id),
      panel = await open(f, client.id);
    await panel.getByLabel("Default target", { exact: true }).fill("work.*");
    await panel.getByLabel("Scope value default").selectOption("Blocked");
    await panel.getByRole("button", { name: "Add scope change" }).click();
    await save(panel);
    const after = rules(f, client.id);
    for (const action of ["READ", "SUGGEST", "WRITE"])
      assert.equal(
        after.find((r) => r.target === "work.*" && r.action === action).effect,
        "DENY",
      );
    for (const row of before.filter(
      (r) => r.target === "work.special" || r.action === "DEFINE",
    ))
      assert.deepEqual(
        after.find((r) => r.id === row.id),
        row,
      );
  },
);

for (const mode of ["committed-lost", "unforwarded", "malformed"])
  test(
    `permissions ${mode} outcome remains uncertain beside reconciliation and never retries`,
    { timeout: 60000 },
    async (t) => {
      const f = await browserFixture(t),
        client = f.initialClient,
        panel = await open(f, client.id);
      let saves = 0,
        reads = 0;
      await panel.getByLabel("Maximum value access").selectOption("Write");
      await f.page.route("**/api/local/mcp/save", async (route) => {
        saves++;
        if (mode !== "unforwarded") await route.fetch();
        if (mode === "malformed")
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: "{}",
          });
        else await route.abort("failed");
      });
      const isInspection = (req) =>
        req.url() === f.ready.origin + "/api/local/mcp/inspect" &&
        req.method() === "POST" &&
        req.postDataJSON().id === client.id;
      f.page.on("request", (req) => {
        if (isInspection(req)) reads++;
      });
      async function clickAndWaitForInspection(name) {
        const [response] = await Promise.all([
          f.page.waitForResponse((res) => isInspection(res.request())),
          panel.getByRole("button", { name, exact: true }).click(),
        ]);
        assert.equal(response.status(), 200);
        assert.equal(await response.finished(), null);
      }
      await preview(panel);
      // Finish the automatic read so it cannot satisfy the manual read's wait.
      await clickAndWaitForInspection("Save permissions");
      await panel.getByText("Save not confirmed", { exact: true }).waitFor();
      await clickAndWaitForInspection("Read current permissions");
      assert.equal(saves, 1);
      assert.ok(reads >= 2);
      await panel.getByText("Save not confirmed", { exact: true }).waitFor();
      assert.deepEqual(
        clients(f)[0].policy.capabilities,
        mode === "unforwarded" ? ["preferences:read"] : ["preferences:write"],
      );
    },
  );

test(
  "draft edits invalidate in-flight previews; CLI conflict preserves draft and requires new inspection",
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t),
      client = f.initialClient,
      panel = await open(f, client.id);
    let release, entered, settled;
    const waiting = new Promise((r) => (entered = r)),
      finished = new Promise((r) => (settled = r));
    await f.page.route("**/api/local/mcp/preview", async (route) => {
      const response = await route.fetch();
      entered();
      await new Promise((r) => (release = r));
      await route.fulfill({ response });
      settled();
    });
    await panel
      .getByRole("button", { name: "Preview resulting access" })
      .click();
    await waiting;
    await panel.getByLabel("Maximum value access").selectOption("Write");
    release();
    await finished;
    await f.page.unroute("**/api/local/mcp/preview");
    await panel
      .getByRole("button", { name: "Preview resulting access" })
      .waitFor();
    assert.equal(
      await panel
        .getByRole("button", { name: "Save permissions", exact: true })
        .isEnabled(),
      false,
    );
    await preview(panel);
    f.cli(
      "local-mcp.js",
      "permissions",
      "--id",
      client.id,
      "--capabilities",
      "preferences:suggest",
      "--targets",
      "profile.*,work.*",
      "--allow-sensitive",
    );
    await panel
      .getByRole("button", { name: "Save permissions", exact: true })
      .click();
    await panel.getByText("Permissions conflict", { exact: true }).waitFor();
    assert.equal(
      await panel.getByLabel("Maximum value access").inputValue(),
      "Write",
    );
    await panel
      .getByRole("button", { name: "Read current permissions" })
      .click();
    await panel.getByRole("button", {name:"Keep draft Maximum value access",exact:true}).click();
    await save(panel);
    assert.deepEqual(clients(f)[0].policy.capabilities, ["preferences:write"]);
    assert.deepEqual(clients(f)[0].policy.targets,["profile.*","work.*"]);
    assert.equal(clients(f)[0].policy.allowSensitive,true);
  },
);

for (const mode of ["lock", "navigation"])
  test(
    `permissions ${mode} discards draft and late preview`,
    { timeout: 60000 },
    async (t) => {
      const f = await browserFixture(t),
        panel = await open(f);
      let release, entered;
      const waiting = new Promise((r) => (entered = r));
      await f.page.route("**/api/local/mcp/preview", async (route) => {
        const response = await route.fetch();
        entered();
        await new Promise((r) => (release = r));
        try {
          await route.fulfill({ response });
        } catch {}
      });
      await panel
        .getByLabel("Search categories or fields")
        .fill("private-draft-canary");
      await panel
        .getByRole("button", { name: "Preview resulting access" })
        .click();
      await waiting;
      if (mode === "lock")
        await f.page.getByRole("button", { name: "Lock dashboard" }).click();
      else await f.page.goto(f.ready.origin + "/dashboard");
      release();
      assert.equal(
        await f.page
          .getByRole("region", { name: "Edit permissions", exact: true })
          .count(),
        0,
      );
      assert.equal(
        (await f.page.textContent("body")).includes("private-draft-canary"),
        false,
      );
    },
  );

test(
  "confirmed Save with failed reconciliation shows saved acknowledgement and explicitly stale authority",
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t),
      panel = await open(f);
    await panel.getByLabel("Maximum value access").selectOption("Write");
    await panel
      .getByRole("button", { name: "Preview resulting access" })
      .click();
    await panel
      .getByRole("button", { name: "Save permissions", exact: true })
      .waitFor({ state: "visible" });
    await f.page.route("**/api/local/mcp/inspect", (route) =>
      route.abort("failed"),
    );
    await panel
      .getByRole("button", { name: "Save permissions", exact: true })
      .click();
    await panel.getByText("Permissions saved", { exact: true }).waitFor();
    await panel.getByText(/Current permissions could not be read/).waitFor();
    assert.equal(
      await panel.getByText("Current saved authority", { exact: true }).count(),
      0,
    );
    await panel
      .getByText("Last read authority (stale)", { exact: true })
      .waitFor();
    assert.equal(
      (await panel.textContent()).includes("Current authority is shown below"),
      false,
    );
  },
);
test(
  "malformed acknowledged policy is uncertain and cannot crash or confirm the editor",
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t, { nextReadable: true }),
      client = f.initialClient,
      panel = await open(f);
    await f.page.route("**/api/local/mcp/save", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          changed: true,
          revision: "a".repeat(64),
          client: {
            ...client,
            policy: { capabilities: null, targets: [], allowSensitive: false },
          },
        }),
      }),
    );
    await panel
      .getByRole("button", { name: "Preview resulting access" })
      .click();
    await panel
      .getByRole("button", { name: "Save permissions", exact: true })
      .click();
    await panel.getByText("Save not confirmed", { exact: true }).waitFor();
    assert.equal(
      await panel.getByText("Permissions saved", { exact: true }).count(),
      0,
    );
  },
);

test(
  "demo permission Save changes only selected client and preserves peer, personal store and receipt",
  { timeout: 60000 },
  async (t) => {
    const personal = await browserFixture(t),
      f = await browserFixture(t, { demo: true, demoSample: "readable-work" });
    const personalBefore = clients(personal),
      before = clients(f),
      receipt = fs.readFileSync(path.join(f.root, "demo/generation.json"));
    const id = JSON.parse(receipt).clients.agentB,
      panel = await open(f, id);
    await panel.getByLabel("Maximum value access").selectOption("Write");
    await preview(panel);
    // Acknowledgement precedes independent reconciliation. Wait for both read
    // handlers before starting the separate CLI process used for isolation checks.
    const inspected = f.page.waitForResponse((response) =>
      response.url().endsWith("/api/local/mcp/inspect"),
    );
    const listed = f.page.waitForResponse((response) =>
      response.url().endsWith("/api/local/mcp/list"),
    );
    await panel.getByRole("button", { name: "Save permissions", exact: true }).click();
    await panel.getByText("Permissions saved", { exact: true }).waitFor();
    for (const response of await Promise.all([inspected, listed])) {
      assert.equal(response.status(), 200);
      assert.equal(await response.finished(), null);
    }
    const after = clients(f);
    assert.deepEqual(
      after.filter((c) => c.id !== id),
      before.filter((c) => c.id !== id),
    );
    assert.deepEqual(clients(personal), personalBefore);
    assert.deepEqual(
      fs.readFileSync(path.join(f.root, "demo/generation.json")),
      receipt,
    );
    assert.deepEqual(after.find((c) => c.id === id).policy.capabilities, [
      "preferences:write",
    ]);
  },
);
test(
  "permissions focus invalidation preserves draft, keyboard Cancel restores focus and mobile fits",
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t);
    await f.page.setViewportSize({ width: 390, height: 844 });
    const client = f.initialClient,
      panel = await open(f, client.id);
    await panel.getByLabel("Maximum value access").selectOption("Write");
    await preview(panel);
    await f.page.evaluate(() => window.dispatchEvent(new Event("focus")));
    assert.equal(
      await panel.getByLabel("Maximum value access").inputValue(),
      "Write",
    );
    assert.equal(
      await panel
        .getByRole("button", { name: "Save permissions", exact: true })
        .isEnabled(),
      false,
    );
    await panel
      .getByRole("button", { name: "Read current permissions" })
      .click();
    await preview(panel);
    assert.ok(
      await f.page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await panel.getByRole("button", { name: "Cancel", exact: true }).focus();
    await f.page.keyboard.press("Enter");
    await f.page.waitForFunction(
      (id) =>
        document.activeElement?.getAttribute("aria-label") ===
        "Edit permissions " + id,
      client.id,
    );
  },
);
test(
  "permissions uncertain Save keeps its outcome across failed read, retry and late authoritative reconciliation",
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t),
      client = f.initialClient,
      panel = await open(f, client.id);
    let saves = 0,
      reads = 0;
    await panel.getByLabel("Maximum value access").selectOption("Write");
    let release, entered;
    const waiting = new Promise((r) => (entered = r));
    await f.page.route("**/api/local/mcp/save", async (route) => {
      saves++;
      await route.fetch();
      await route.abort("failed");
    });
    await f.page.route("**/api/local/mcp/inspect", async (route) => {
      reads++;
      if (reads === 1) return route.abort("failed");
      const response = await route.fetch();
      entered();
      await new Promise((r) => (release = r));
      await route.fulfill({ response });
    });
    await preview(panel);
    await panel
      .getByRole("button", { name: "Save permissions", exact: true })
      .click();
    await panel.getByText(/Current permissions could not be read/).waitFor();
    await panel.getByText("Save not confirmed", { exact: true }).waitFor();
    await panel
      .getByRole("button", { name: "Read current permissions" })
      .click();
    await waiting;
    await panel.getByLabel("Maximum value access").selectOption("Read");
    release();
    await panel.getByText("Current saved authority", { exact: true }).waitFor();
    assert.equal(
      await panel.getByLabel("Maximum value access").inputValue(),
      "Read",
    );
    await panel.getByText("Save not confirmed", { exact: true }).waitFor();
    assert.equal(saves, 1);
    assert.equal(reads, 2);
    assert.deepEqual(clients(f)[0].policy.capabilities, ["preferences:write"]);
  },
);
for (const demo of [false, true]) test(
  `permissions expiry discards private editor state (demo=${demo})`,
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t);
    // Presentation metadata selects the drawer; this fixture stays isolated.
    if (demo) await f.page.route("**/api/local/capabilities", async route => {
      const response = await route.fetch(), body = await response.json();
      body.runtime = {mode:"demo", launcher:"native", generation:"c".repeat(32), storeId:"b".repeat(32)};
      await route.fulfill({response, json:body});
    });
    const panel = await open(f), maximum = panel.getByLabel("Maximum value access");
    await maximum.selectOption(await maximum.inputValue() === "Blocked" ? "Read" : "Blocked");
    if (demo) {assert.equal(await f.page.locator("dialog:modal").count(), 1);await panel.getByText("Advanced: categories, fields and rules",{exact:true}).click();}
    await panel
      .getByLabel("Search categories or fields")
      .fill("secret-editor-draft");
    await f.page.route("**/api/local/session", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: "{}",
      }),
    );
    await f.page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await f.page.getByLabel("Unlock token").waitFor();
    assert.equal(await f.page.locator("dialog:modal").count(), 0);
    assert.equal(await f.page.evaluate(() => document.body.style.overflow), "");
    assert.equal(
      await f.page
        .getByRole("region", { name: "Edit permissions", exact: true })
        .count(),
      0,
    );
    assert.equal(
      (await f.page.textContent("body")).includes("secret-editor-draft"),
      false,
    );
  },
);

test(
  "new browser session with demo presentation clears personal draft and ignores its late preview",
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t);
    let demo = false;
    // Only native presentation metadata is injected. This proves browser session
    // replacement cleanup; installed demo-smoke proves actual store switching.
    await f.page.route("**/api/local/capabilities", async (route) => {
      const response = await route.fetch(),
        body = await response.json();
      body.runtime = {
        mode: demo ? "demo" : "personal",
        launcher: "native",
        generation: (demo ? "d" : "c").repeat(32),
        storeId: (demo ? "b" : "a").repeat(32),
      };
      await route.fulfill({ response, json: body });
    });
    const panel = await open(f);
    await panel.getByLabel("Maximum value access").selectOption("Write");
    await panel
      .getByLabel("Search categories or fields")
      .fill("personal-private-draft");
    let release, entered, done;
    const waiting = new Promise((resolve) => (entered = resolve)),
      finished = new Promise((resolve) => (done = resolve));
    await f.page.route("**/api/local/mcp/preview", async (route) => {
      const response = await route.fetch();
      entered();
      await new Promise((resolve) => (release = resolve));
      try {
        await route.fulfill({ response });
      } catch {
      } finally {
        done();
      }
    });
    await panel
      .getByRole("button", { name: "Preview resulting access" })
      .click();
    await waiting;
    await f.page.getByRole("button", { name: "Lock dashboard" }).click();
    demo = true;
    f.child.stdin.write("unlock\n");
    let fresh;
    for (let count = 0; count < 100 && !fresh; count++) {
      fresh = f
        .stdout()
        .split("\n")
        .filter((line) =>
          line.startsWith('{"type":"context-router.local-ui.unlock"'),
        )
        .at(-1);
      if (!fresh) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(fresh, "fresh session unlock was exported");
    await f.page
      .getByLabel("Unlock token")
      .fill(fs.readFileSync(JSON.parse(fresh).unlockFile, "utf8").trim());
    await f.page
      .getByRole("button", { name: "Unlock local dashboard" })
      .click();
    await f.page.getByRole("complementary", { name: "Demo mode" }).waitFor();
    release();
    await finished;
    assert.equal(
      await f.page
        .getByRole("region", { name: "Edit permissions", exact: true })
        .count(),
      0,
    );
    assert.equal(
      (await f.page.textContent("body")).includes("personal-private-draft"),
      false,
    );
    await f.page
      .getByRole("button", {
        name: "Edit permissions " + f.initialClient.id,
        exact: true,
      })
      .click();
    const replacement = f.page.getByRole("region", {
      name: "Edit permissions",
      exact: true,
    });
    assert.equal(
      await replacement.getByLabel("Maximum value access").inputValue(),
      "Read",
    );
    await replacement.getByText("Advanced: categories, fields and rules",{exact:true}).click();
    assert.equal(
      await replacement.getByLabel("Search categories or fields").inputValue(),
      "",
    );
    assert.equal(
      await replacement
        .getByRole("region", { name: "Resulting access preview" })
        .count(),
      0,
    );
  },
);

for (const mode of ["confirmed", "committed-lost"])
  test(
    `permissions ${mode} settlement broadcasts to another window without focus or losing its draft and outcome`,
    { timeout: 60000 },
    async (t) => {
      const f = await browserFixture(t),
        client = f.initialClient,
        first = await open(f, client.id);
      const second = await f.context.newPage();
      second.setDefaultTimeout(5000);
      const token = await f.page.evaluate(() =>
        sessionStorage.getItem("context-router.browser-session.v1"),
      );
      await second.addInitScript(
        (token) =>
          sessionStorage.setItem("context-router.browser-session.v1", token),
        token,
      );
      await second.goto(f.ready.origin + "/dashboard/permissions");
      await second
        .getByRole("button", {
          name: "Edit permissions " + client.id,
          exact: true,
        })
        .click();
      const editor = second.getByRole("region", {
        name: "Edit permissions",
        exact: true,
      });
      await editor.getByLabel("Maximum value access").waitFor();
      await second.route("**/api/local/mcp/save", (route) =>
        route.abort("failed"),
      );
      await preview(editor);
      await editor
        .getByRole("button", { name: "Save permissions", exact: true })
        .click();
      await editor.getByText("Save not confirmed", { exact: true }).waitFor();
      await editor
        .getByText("Current saved authority", { exact: true })
        .waitFor();
      await second.unroute("**/api/local/mcp/save");
      await editor
        .getByLabel("Maximum value access")
        .selectOption("Suggest changes");
      await preview(editor);
      assert.equal(
        await editor
          .getByRole("button", { name: "Save permissions", exact: true })
          .isEnabled(),
        true,
      );
      await second.evaluate(() => {
        window.permissionsFocusEvents = 0;
        window.addEventListener("focus", () => window.permissionsFocusEvents++);
      });
      let saves = 0;
      await f.page.route("**/api/local/mcp/save", async (route) => {
        saves++;
        if (mode === "committed-lost") {
          await route.fetch();
          await route.abort("failed");
        } else await route.continue();
      });
      await first
        .getByRole("button", { name: "Read current permissions" })
        .click();
      await first
        .getByText("Current saved authority", { exact: true })
        .waitFor();
      await first.getByLabel("Maximum value access").selectOption("Write");
      await first.getByLabel("Allow sensitive data").check();
      await first.getByText(/Advanced rules and custom targets/).click();
      await first.getByLabel("Custom maximum target").fill("work.*");
      await first.getByRole("button",{name:"Add custom target",exact:true}).click();
      await preview(first);
      await first
        .getByRole("button", { name: "Save permissions", exact: true })
        .click();
      await first
        .getByText(
          mode === "confirmed" ? "Permissions saved" : "Save not confirmed",
          { exact: true },
        )
        .waitFor();
      const card = second
        .getByRole("listitem")
        .filter({
          has: second.getByRole("button", {
            name: "Rename " + client.id,
            exact: true,
          }),
        });
      await card
        .locator("strong")
        .filter({ hasText: /^Write$/ })
        .waitFor();
      assert.equal(
        await editor.getByLabel("Maximum value access").inputValue(),
        "Suggest changes",
      );
      assert.equal(
        await editor
          .getByRole("button", { name: "Save permissions", exact: true })
          .isEnabled(),
        false,
      );
      await editor.getByText("Save not confirmed", { exact: true }).waitFor();
      assert.equal(
        await second.evaluate(() => window.permissionsFocusEvents),
        0,
      );
      assert.equal(saves, 1);
      await editor.getByRole("button",{name:"Read current permissions"}).click();
      await editor.getByRole("button",{name:"Use current Maximum value access",exact:true}).click();
      assert.equal(await editor.getByLabel("Maximum value access").inputValue(),"Write");
      assert.equal(await editor.getByLabel("Allow sensitive data").isChecked(),true);
      await editor.getByRole("button",{name:"Remove maximum target work.*",exact:true}).waitFor();
      await editor.getByText("Save not confirmed",{exact:true}).waitFor();
      await preview(editor);
      assert.equal(saves,1,"reconciliation never replays a mutation");
    },
  );


test(
  "focus refresh rebases untouched scope and sensitivity while preserving deliberate target edits",
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t),
      client = f.initialClient;
    f.cli(
      "local-mcp.js",
      "permissions",
      "--id",
      client.id,
      "--capabilities",
      "preferences:read",
      "--targets",
      "profile.*,old.*",
    );
    const panel = await open(f, client.id);
    await panel.getByLabel("Maximum value access").selectOption("Write");
    await panel
      .getByRole("button", { name: "Remove maximum target old.*", exact: true })
      .click();
    await panel.getByText(/Advanced rules and custom targets/).click();
    await panel.getByLabel("Custom maximum target").fill("draft.*");
    await panel
      .getByRole("button", { name: "Add custom target", exact: true })
      .click();
    f.cli(
      "local-mcp.js",
      "permissions",
      "--id",
      client.id,
      "--capabilities",
      "preferences:read,preferences:define",
      "--targets",
      "profile.*,old.*,work.*",
      "--allow-sensitive",
    );
    await f.page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await panel
      .getByRole("button", { name: "Read current permissions" })
      .click();
    await panel
      .getByRole("button", {
        name: "Remove maximum target work.*",
        exact: true,
      })
      .waitFor();
    assert.equal(
      await panel.getByLabel("Allow sensitive data").isChecked(),
      true,
    );
    assert.equal(
      await panel
        .getByLabel("Allow definition management (DEFINE)")
        .isChecked(),
      true,
    );
    assert.equal(
      await panel
        .getByRole("button", {
          name: "Remove maximum target old.*",
          exact: true,
        })
        .count(),
      0,
    );
    await save(panel);
    assert.deepEqual(clients(f)[0].policy, {
      capabilities: ["preferences:write", "preferences:define"],
      targets: ["profile.*", "work.*", "draft.*"],
      allowSensitive: true,
    });
  },
);

test(
  "same grant key conflict requires an explicit choice before preview and preserves unrelated current rules",
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t),
      client = f.initialClient;
    f.cli(
      "local-mcp.js",
      "permissions",
      "--id",
      client.id,
      "--capabilities",
      "preferences:write",
      "--targets",
      "profile.*",
    );
    const panel = await open(f, client.id);
    await panel.getByText(/Advanced rules and custom targets/).click();
    await panel.getByLabel("Advanced target").fill("profile.first_name");
    await panel.getByLabel("Advanced effect").selectOption("ALLOW");
    await panel
      .getByRole("button", { name: "Add rule change", exact: true })
      .click();
    f.cli(
      "local-mcp.js",
      "grant",
      "--id",
      client.id,
      "--target",
      "profile.first_name",
      "--action",
      "READ",
      "--effect",
      "DENY",
    );
    f.cli(
      "local-mcp.js",
      "grant",
      "--id",
      client.id,
      "--target",
      "profile.last_name",
      "--action",
      "READ",
      "--effect",
      "DENY",
    );
    await panel
      .getByRole("button", { name: "Read current permissions" })
      .click();
    await panel
      .getByRole("button", {
        name: "Keep draft Rule profile.first_name READ",
        exact: true,
      })
      .waitFor();
    assert.equal(
      await panel
        .getByRole("button", { name: "Preview resulting access" })
        .isEnabled(),
      false,
    );
    await panel
      .getByRole("button", { name: "Read current permissions" })
      .click();
    await panel
      .getByRole("button", {
        name: "Keep draft Rule profile.first_name READ",
        exact: true,
      })
      .click();
    await save(panel);
    assert.deepEqual(
      rules(f, client.id).map((row) => [row.target, row.effect]),
      [
        ["profile.first_name", "ALLOW"],
        ["profile.last_name", "DENY"],
      ],
    );
  },
);

test(
  "long field identifiers and labels are clearly shortened and cannot become truncated rule selectors",
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t),
      c = f.database.connect();
    c.run(
      `INSERT INTO preference_definitions(id,namespace,slug,display_name,description,value_type,scope,is_sensitive,created_at,updated_at) VALUES('long-display','GLOBAL',?,?,'','STRING','GLOBAL',0,1,1)`,
      ["synthetic." + "x".repeat(120), "Readable ".repeat(100)],
    );
    c.close();
    const panel = await open(f);
    await panel.getByLabel("Search categories or fields").fill("Readable");
    const item = panel
      .getByRole("listitem")
      .filter({ hasText: "identifier shortened" });
    await item.waitFor();
    assert.ok((await item.innerText()).includes("label shortened"));
    assert.equal(
      await item
        .getByRole("button", { name: /^Exact field unavailable: synthetic\./ })
        .isEnabled(),
      false,
    );
    assert.equal(
      await item
        .getByRole("button", { name: "Use for default", exact: true })
        .isEnabled(),
      false,
    );
    await panel.getByLabel("Search categories or fields").fill("synthetic.*");
    await panel
      .getByRole("button", { name: /Allow target synthetic\.\*/ })
      .click();
    await save(panel);
    assert.deepEqual(clients(f)[0].policy.targets, ["synthetic.*"]);
  },
);

test('personal inline access remains available during rename and closing scrolls its trigger into view', {timeout:60000},async t=>{
 const f=await browserFixture(t),id=f.initialClient.id,panel=await open(f,id);
 await panel.getByRole('button',{name:'Cancel',exact:true}).click();
 await f.page.getByRole('button',{name:'Rename '+id,exact:true}).click();
 const trigger=f.page.getByRole('button',{name:'Edit permissions '+id,exact:true});assert.equal(await trigger.isDisabled(),false);await trigger.click();
 await panel.getByLabel('Maximum value access').waitFor();assert.equal(await f.page.locator('dialog').count(),0);
 await panel.getByRole('button',{name:'Cancel',exact:true}).click();
 assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
 assert.ok(await trigger.evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;}));
});

test("temporary sharing from a dashboard edit through a simulated MCP connection", { timeout: 60000 }, async t => {
  const f = await browserFixture(t, { sharing: true });
  const { page } = f;
  page.setDefaultTimeout(10000);
  const call = async params => {
    const reply = new Promise(resolve => f.child.once("message", resolve));
    f.child.send(params);
    return reply;
  };
  await page.goto(f.ready.origin + "/dashboard/schema");
  await page.getByLabel("Unlock token").fill(f.bootstrap);
  await page.getByRole("button", { name: "Unlock local dashboard" }).click();
  await page.getByRole("button", { name: "+ Add Definition", exact: true }).click();
  await page.getByLabel("Slug", { exact: true }).fill("response.format");
  await page.getByLabel("Description", { exact: true }).fill("Synthetic response format");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByText("response.format", { exact: true }).waitFor();
  await page.goto(f.ready.origin + "/dashboard/preferences");
  await page.getByLabel("Slug", { exact: true }).fill("response.format");
  await page.getByLabel("Value", { exact: true }).fill("Begin with Beacon 27");
  await page.getByRole("button", { name: "Save Preference", exact: true }).click();
  await page.getByText('"Begin with Beacon 27"', { exact: true }).waitFor();
  await f.graphql('mutation { createPreferenceDefinition(input:{slug:"work.project",description:"Unshared field",valueType:STRING,scope:GLOBAL}) { id } }');
  await f.graphql('mutation { setPreference(input:{slug:"work.project",value:"Never shown"}) { id } }');
  // Only advance browser polling. The service and peer keep their real clocks.
  await page.clock.install();
  await page.goto(f.ready.origin + "/dashboard/permissions");
  async function pollStatus() {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith("/api/local/mcp/temporary") &&
        r.request().method() === "POST" && r.request().postDataJSON().action === "status"),
      page.clock.runFor(2050),
    ]);
    assert.equal(response.status(), 200);
    await response.finished();
  }
  const panel = page.getByRole("region", { name: "Temporary sharing" });
  const button = name => panel.getByRole("button", { name, exact: true });
  await panel.getByText("No access", { exact: true }).waitFor();
  assert.deepEqual(clients(f), []);
  assert.deepEqual((await call("list")).tools.map(t => t.name), ["request_access", "read_preference"]);
  const read = () => call({ name: "read_preference" });
  async function review(value) {
    const code = (await call({ name: "request_access" })).content[0].text;
    assert.match(code, /^[A-F0-9]{8}$/);
    await pollStatus();
    await panel.getByLabel("Connection code").fill(code);
    await button("Review preference").click();
    await panel.getByText(value, { exact: true }).waitFor();
    assert.equal((await read()).isError, true);
  }
  await review("Begin with Beacon 27");
  await button("Allow for 15 minutes").click();
  await button("Revoke access").waitFor();
  assert.equal((await read()).content[0].text, "Begin with Beacon 27");
  const denied = await call({ name: "read_preference", arguments: { field: "work.project" } });
  assert.equal(denied.isError, true);
  assert.doesNotMatch(JSON.stringify(denied), /Beacon|Never shown/);
  await pollStatus();
  await panel.getByText("Read admitted", { exact: true }).waitFor();
  await panel.getByText("Request denied", { exact: true }).first().waitFor();
  await button("Revoke access").click();
  await panel.getByText("Access revoked", { exact: true }).waitFor();
  assert.equal((await read()).isError, true);
  await panel.getByText("No access", { exact: true }).waitFor();
  await f.graphql('mutation { setPreference(input:{slug:"response.format",value:"Finish with Beacon 28"}) { id } }');
  await review("Finish with Beacon 28");
  await button("Allow for 15 minutes").click();
  await button("Revoke access").waitFor();
  assert.equal((await read()).content[0].text, "Finish with Beacon 28");
  await f.graphql('mutation { setPreference(input:{slug:"response.format",value:"Replaced"}) { id } }');
  assert.equal((await read()).isError, true);
  await pollStatus();
  await panel.getByText("Saved data changed", { exact: true }).waitFor();
  assert.doesNotMatch(await panel.innerText(), /Beacon|Never shown/);
  assert.deepEqual(clients(f), []);
  await review("Replaced");
  await button("Allow for 15 minutes").click();
  await button("Revoke access").waitFor();
  await button("Review removal").click();
  await panel.getByText("Replaced", { exact: true }).waitFor();
  await button("Remove from this fixture").click();
  await panel.getByText("Preference removed locally", { exact: true }).waitFor();
  await panel.getByText("No access", { exact: true }).waitFor();
  assert.doesNotMatch(await panel.innerText(), /Beacon|Replaced|Never shown/);
  assert.equal((await read()).isError, true);
  assert.equal((await call({ name: "request_access" })).isError, true);
  await assert.rejects(f.graphql('mutation { setPreference(input:{slug:"response.format",value:"Replaced"}) { id } }'),
    error => error.code === "ERR_ASSERTION" && Array.isArray(error.actual) &&
      error.actual[0]?.message === "This response format was removed. Start a fresh synthetic fixture to save it again.");
  await page.goto(f.ready.origin + "/dashboard/preferences");
  await page.getByLabel("Slug", { exact: true }).fill("response.format");
  await page.getByLabel("Value", { exact: true }).fill("Replaced");
  await page.getByRole("button", { name: "Save Preference", exact: true }).click();
  await page.getByText("This response format was removed. Start a fresh synthetic fixture to save it again.", { exact: true }).waitFor();
  const remaining = await f.graphql('query { activePreferences { value } }');
  assert.deepEqual(remaining.activePreferences, [{value:"Never shown"}]);
});

test('demo session permission change links to Activity without requests, survives reload, and interleaves a real denied request', {timeout:60000},async t=>{
 const f=await demoClientsFixture(t,{nextManual:'prepared'});await openDemo(f);
 const id=f.b;
 // Use the dashboard to create a searchable record without putting a request
 // in the reader's timeline before the permission change.
 await f.graphql('mutation { createPreferenceDefinition(input:{slug:"travel.demo001.destination",description:"Synthetic destination",valueType:STRING,scope:GLOBAL,isSensitive:false}) { id } }');
 await f.graphql('mutation { setPreference(input:{slug:"travel.demo001.destination",value:"Lisbon"}) { id } }');
 const {connect}=await import('../../backend/scripts/demo/mcp-import.mjs');
 const peer=await connect(Number(new URL(f.ready.mcpOrigin).port),f.readerToken);
 t.after(()=>peer.close());
 await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Connections',exact:true}).click();
 await f.page.getByRole('button',{name:'Edit permissions '+id,exact:true}).click();const editor=f.page.getByRole('region',{name:'Edit permissions',exact:true});
 await editor.getByLabel('Maximum value access').selectOption('Blocked');await editor.getByRole('button',{name:'Preview resulting access',exact:true}).click();await editor.getByRole('region',{name:'Resulting access preview'}).waitFor();
 await editor.getByRole('button',{name:'Save permissions',exact:true}).click();const link=editor.getByRole('link',{name:'View change in Activity',exact:true});await link.waitFor();const href=await link.getAttribute('href');assert.match(href,new RegExp('#mcp-client='+id+'&change=[a-f0-9]{32}$'));
 await link.click();const panel=f.page.getByRole('tabpanel',{name:'Assistant access',exact:true});const row=panel.locator('[data-permission-change]');await row.waitFor();assert.equal(await row.count(),1);assert.equal(await row.getAttribute('open'),'');assert.match(await row.innerText(),/to Blocked \(was Read\)/);
 assert.equal(await panel.locator('.demo-history-row').count(),0,'permission changes appear even before any assistant request');
 await f.page.reload();await row.waitFor();assert.equal(await row.count(),1);
 const denied=await peer.callTool({name:'searchPreferences',arguments:{query:'travel.demo001.'}});assert.equal(denied.isError,true);
 await panel.getByRole('button',{name:'Refresh activity',exact:true}).click();await panel.locator('.demo-history-meta').filter({hasText:'Denied'}).waitFor();
 const deniedRow=panel.locator('.demo-history-row').filter({hasText:'Denied'});
 assert.equal(await deniedRow.locator('[title="local:'+id+'"]').count(),1);
 assert.match(await deniedRow.innerText(),/attempted to search context/);
 assert.equal(await row.count(),1);const order=await panel.locator('[data-permission-change], .demo-history-row').evaluateAll(nodes=>nodes.map(n=>n.hasAttribute('data-permission-change')?'change':'request'));assert.deepEqual(order,['request','change']);
 await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Activity',exact:true}).click();await f.page.waitForFunction(()=>location.hash==='');await f.page.goBack();await row.waitFor();assert.equal(new URL(f.page.url()).hash,href.slice(href.indexOf('#')));
 if(process.env.ACTIVITY_DEMO_SCREENSHOT)await f.page.screenshot({path:process.env.ACTIVITY_DEMO_SCREENSHOT,fullPage:true});
 await f.page.getByText('History maintenance',{exact:true}).click();f.page.once('dialog',dialog=>dialog.accept());await f.page.getByRole('button',{name:'Clear session permission changes',exact:true}).click();await f.page.getByText('Session permission changes cleared. New changes may appear.',{exact:true}).waitFor();
 await row.waitFor({state:'hidden'});await panel.getByText('This permission change is no longer available in this app session.',{exact:true}).waitFor();assert.equal(await panel.locator('.demo-history-meta').filter({hasText:'Denied'}).count(),1);
});

test('demo session permission rows respect client and request filters and remain after a lost Save response', {timeout:60000},async t=>{
 const f=await demoClientsFixture(t,{nextManual:'none'});await openDemo(f);
 const id=f.b;
 await f.page.route('**/api/local/mcp/save',async route=>{await route.fetch();await route.abort();});
 await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Connections',exact:true}).click();await f.page.getByRole('button',{name:'Edit permissions '+id,exact:true}).click();const editor=f.page.getByRole('region',{name:'Edit permissions',exact:true});
 await editor.getByLabel('Maximum value access').selectOption('Blocked');await editor.getByRole('button',{name:'Preview resulting access',exact:true}).click();await editor.getByRole('region',{name:'Resulting access preview'}).waitFor();await editor.getByRole('button',{name:'Save permissions',exact:true}).click();await editor.getByText('Save not confirmed',{exact:true}).waitFor();assert.equal(await editor.getByRole('link',{name:'View change in Activity',exact:true}).count(),0);
 await f.page.goto(f.ready.origin+'/dashboard/history#mcp-client='+id);const panel=f.page.getByRole('tabpanel',{name:'Assistant access',exact:true});const row=panel.locator('[data-permission-change]');await row.waitFor();
 await panel.getByText('Filter activity',{exact:true}).click();await panel.getByLabel('Operation',{exact:true}).fill('searchPreferences');await panel.getByRole('button',{name:'Apply',exact:true}).click();await row.waitFor({state:'hidden'});await panel.getByText('Permission changes are hidden while request-specific filters are active.',{exact:true}).waitFor();
 await f.page.goto(f.ready.origin+'/dashboard/history#mcp-client='+f.a);await panel.getByText('No assistant activity matches these filters.',{exact:true}).waitFor();assert.equal(await row.count(),0);
 await f.page.goto(f.ready.origin+'/dashboard/history#mcp-client='+id);await row.waitFor();assert.equal(await row.count(),1);
});
