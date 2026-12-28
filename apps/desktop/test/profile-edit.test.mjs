import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProfileAccess } from "../src/profiles/access.mjs";
import { openProfiles } from "../src/profiles/history.mjs";
import { samples } from "../src/profiles/samples.mjs";

function fixture(t) {
  const home = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "cr-edits-")),
  );
  const root = path.join(home, "profiles");
  t.after(() => fs.rmSync(home, { force: true, recursive: true }));
  const open = (mode = "open") =>
    new ProfileAccess(openProfiles(root, mode, samples), () => ({
      wall: 200,
      elapsed: 100,
    }));
  return { root, app: open("create"), open };
}
const edit = (
  app,
  preference,
  policy = "shareable",
  revision = app.view().revision,
) => app.manage({ action: "save", revision, preference, policy });
const manage = (app, action) =>
  app.manage({ action, revision: app.view().revision });
const peer = (app) => app.join(() => {});
function allow(app, a) {
  const code = a.call("connect").text;
  assert.ok(code);
  assert.ok(
    app.manage({ action: "allow", code, revision: app.view().revision }),
  );
}
test("approval cannot follow a changed record, an ABA edit or a deleted and recreated row", (t) => {
  const { app, open } = fixture(t),
    a = peer(app),
    original = samples[0].preference;
  const code = a.call("connect").text,
    stale = app.view().revision;
  assert.ok(edit(app, "Use numbered examples."));
  assert.equal(app.manage({ action: "allow", code, revision: stale }), false);
  assert.equal(
    edit(app, "An accidental overwrite.", "shareable", stale),
    false,
  );
  assert.equal(a.call("preference").error, "locked");
  allow(app, a);
  assert.equal(a.call("preference").text, "Use numbered examples.");
  assert.ok(edit(app, original));
  assert.ok(edit(app, "Use numbered examples."));
  assert.deepEqual(a.call("preference"), { error: "changed" });
  const b = peer(app);
  allow(app, b);
  assert.ok(manage(app, "delete"));
  assert.equal(app.view().preference, null);
  assert.equal(peer(app).call("connect").error, "locked");
  assert.ok(edit(app, original));
  assert.equal(b.call("preference").error, "deleted");
  assert.deepEqual(b.call("connect"), { error: "deleted" });
  assert.equal(app.view().pendingUntil, null);
  assert.deepEqual(
    app.view().history.map((e) => e.type),
    [
      "approved",
      "read",
      "changed",
      "preference-changed",
      "approved",
      "deleted",
      "preference-deleted",
    ],
  );
  assert.ok(
    !JSON.stringify(app.view().history).includes("Use numbered examples."),
  );
  app.close();
  const reopened = open();
  assert.equal(reopened.view().state, "locked");
  assert.equal(reopened.view().preference, original);
  reopened.close();
});
test("edits persist per profile with isolated policy, work stays blocked and access never persists", (t) => {
  const { app, open } = fixture(t),
    a = peer(app);
  allow(app, a);
  for (const bad of [
    "",
    "   ",
    "x".repeat(301),
    "abc\u202Edef",
    "a\u0000b",
    "\ud800",
  ])
    assert.equal(edit(app, bad), false);
  assert.equal(edit(app, "Test.", "wrong"), false);
  assert.equal(a.call("preference").text, samples[0].preference);
  assert.ok(edit(app, "Fictional example.", "sensitive"));
  assert.equal(a.call("preference").error, "changed");
  assert.equal(peer(app).call("connect").error, "locked");
  assert.ok(
    app.manage({
      action: "select",
      id: "rowan",
      revision: app.view().revision,
    }),
  );
  assert.equal(app.view().preference, samples[1].preference);
  assert.deepEqual(app.view().history, []);
  assert.ok(edit(app, "Use a list.", "blocked"));
  assert.equal(peer(app).call("connect").error, "locked");
  app.close();
  const next = open();
  assert.equal(next.view().policy, "sensitive");
  assert.equal(next.view().preference, "Fictional example.");
  assert.equal(peer(next).call("connect").error, "locked");
  assert.ok(
    next.manage({
      action: "select",
      id: "rowan",
      revision: next.view().revision,
    }),
  );
  assert.equal(next.view().policy, "blocked");
  assert.ok(edit(next, "Use a list."));
  const b = peer(next);
  allow(next, b);
  assert.deepEqual(b.call("work"), { error: "scope" });
  assert.deepEqual(b.call("preference"), { text: "Use a list." });
  assert.ok(manage(next, "delete"));
  next.close();
  const last = open();
  assert.ok(
    last.manage({
      action: "select",
      id: "rowan",
      revision: last.view().revision,
    }),
  );
  assert.equal(last.view().preference, null);
  last.close();
});
for (const [problem, sql] of [
  [
    "archived definition",
    "UPDATE preference_definitions SET archived_at=1 WHERE slug='response.format'",
  ],
  [
    "wrong definition scope",
    "UPDATE preference_definitions SET scope='LOCATION' WHERE slug='response.format'",
  ],
  [
    "wrong client",
    "UPDATE permission_grants SET client_key='other' WHERE target='response.format'",
  ],
  [
    "wrong target",
    "UPDATE permission_grants SET target='*' WHERE target='response.format'",
  ],
  [
    "wrong action",
    "UPDATE permission_grants SET action='WRITE' WHERE target='response.format'",
  ],
  [
    "work allowed",
    "UPDATE permission_grants SET effect='ALLOW' WHERE target='work.project'",
  ],
  ["sequence gap", "DELETE FROM demo_activity WHERE seq=2"],
  ["read after ending", "UPDATE demo_activity SET type='read' WHERE seq=4"],
  [
    "two active permissions",
    "UPDATE demo_activity SET type='approved',permission='00000000-0000-0000-0000-000000000001' WHERE seq=2",
  ],
])
  test(
    "refuse damaged store without reseeding or rewriting: " + problem,
    (t) => {
      const { app, open, root } = fixture(t);
      const a = peer(app);
      allow(app, a);
      assert.equal(a.call("preference").text, samples[0].preference);
      assert.ok(manage(app, "revoke"));
      assert.equal(a.call("preference").error, "revoked");
      app.close();
      const db = new DatabaseSync(path.join(root, "marina", "profile.sqlite"));
      assert.equal(db.prepare(sql).run().changes, 1);
      db.close();
      function contents() {
        return fs
          .readdirSync(root, { recursive: true })
          .sort()
          .map((name) => {
            const file = path.join(root, name);
            return [
              name,
              fs.statSync(file).isFile() ? fs.readFileSync(file) : null,
            ];
          });
      }
      const before = contents();
      assert.ok(!fs.existsSync(path.join(root, "running")));
      assert.throws(() => open(), /^Error: Profile store unavailable$/);
      assert.deepEqual(contents(), before);
    },
  );

test("a failed Activity write rolls back an edit and the old permission stays ended", (t) => {
  const { root, app, open } = fixture(t);
  app.close();
  const store = openProfiles(root, "open", samples);
  const controller = new ProfileAccess(store, () => ({
    wall: 250,
    elapsed: 100,
  }));
  const client = peer(controller);
  allow(controller, client);
  const save = store.save.bind(store);
  store.save = (id, version, value, policy, change) =>
    save(id, version, value, policy, { ...change, at: -1 });
  assert.throws(() => edit(controller, "Must not commit."));
  assert.equal(client.call("preference").error, "locked");
  controller.close();
  const verify = open();
  assert.deepEqual(
    verify.view().history.map((e) => e.type),
    ["approved", "interrupted"],
  );
  assert.equal(verify.view().preference, samples[0].preference);
  assert.equal(verify.view().state, "locked");
  verify.close();
});
test("policy-only changes invalidate consent and are checked against the stored preview", (t) => {
  const { app } = fixture(t);
  const before = app.view();
  assert.deepEqual(before.preview, {
    shareable: true,
    blocked: false,
    sensitive: false,
  });
  const original = peer(app);
  allow(app, original);
  assert.ok(edit(app, before.preference, "blocked"));
  assert.equal(original.call("preference").error, "changed");
  assert.equal(app.view().allowed, false);
  assert.ok(edit(app, before.preference));
  assert.equal(original.call("preference").error, "changed");
  const fresh = peer(app);
  allow(app, fresh);
  assert.equal(fresh.call("preference").text, before.preference);
  app.close();
});
