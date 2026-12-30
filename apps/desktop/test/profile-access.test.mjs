import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProfileAccess } from "../src/profiles/access.mjs";
import { openProfiles } from "../src/profiles/history.mjs";
import { samples } from "../src/profiles/samples.mjs";

const third = {
  id: "another",
  label: "Another",
  preference: "Another public sample.",
  work: "Another blocked item.",
};
function fixture(t, catalog = samples) {
  const parent = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "cr-profile-")),
  );
  fs.chmodSync(parent, 0o700);
  const root = path.join(parent, "profiles");
  const clock = { wall: Date.now(), elapsed: 0 };
  const open = (mode = "open") =>
    new ProfileAccess(openProfiles(root, mode, catalog), () => ({ ...clock }));
  const app = open("create");
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  return { root, clock, app, open };
}
function approve(app, peer) {
  const code = peer.call("connect").text;
  assert.match(code, /^[A-F0-9]{8}$/);
  app.manage({ action: "allow", revision: app.view().revision, code });
}
function select(app, id) {
  app.manage({ action: "select", id, revision: app.view().revision });
}
const events = (app) => app.view().history.map((x) => x.type);
test("each profile has its own samples and history, including a third registry entry", (t) => {
  const { app, open } = fixture(t, [...samples, third]);
  assert.equal(app.view().profiles.length, 3);
  for (const sample of [...samples, third]) {
    if (app.view().id !== sample.id) select(app, sample.id);
    assert.deepEqual(events(app), []);
    const a = app.join(() => {});
    assert.equal(a.call("preference").error, "locked");
    approve(app, a);
    assert.deepEqual(a.call("preference"), { text: sample.preference });
    const denied = a.call("work");
    assert.equal(denied.error, "scope");
    assert.ok(!JSON.stringify(denied).includes(sample.work));
    assert.deepEqual(events(app), ["approved", "read", "scope"]);
    assert.equal(new Set(app.view().history.map((x) => x.permission)).size, 1);
  }
  app.close();
  const again = open();
  for (const sample of [...samples, third]) {
    if (again.view().id !== sample.id) select(again, sample.id);
    assert.equal(again.view().state, "locked");
    assert.equal(again.join(() => {}).call("preference").error, "locked");
    assert.deepEqual(events(again), [
      "approved",
      "read",
      "scope",
      sample === third ? "closed" : "switched",
    ]);
  }
  again.close();
});
test("switch and return retire pending approvals, active peers and stale UI, with no rebind", (t) => {
  const { app } = fixture(t);
  let ended = 0;
  const a = app.join(() => ended++);
  const code = a.call("connect").text;
  const stale = { action: "allow", revision: app.view().revision, code };
  select(app, samples[1].id);
  select(app, samples[0].id);
  assert.equal(ended, 1);
  assert.equal(app.manage(stale), false);
  assert.equal(a.call("preference").error, "locked");
  const b = app.join(() => ended++);
  approve(app, b);
  const rev = app.view().revision;
  select(app, samples[1].id);
  assert.equal(ended, 2);
  assert.equal(b.call("preference").error, "locked");
  assert.deepEqual(events(app), []);
  const c = app.join(() => {});
  approve(app, c);
  assert.equal(app.manage({ action: "revoke", revision: rev }), false);
  assert.equal(c.call("preference").text, samples[1].preference);
  assert.equal(
    app.manage({
      action: "select",
      revision: app.view().revision,
      id: "personal",
    }),
    false,
  );
  app.close();
});
test("pending request is not a permission, wrong codes and concurrent peers never inherit it", (t) => {
  const { app } = fixture(t);
  const a = app.join(() => {}),
    b = app.join(() => {});
  const code = a.call("connect").text;
  assert.equal(b.call("connect").error, "locked");
  assert.equal(a.call("preference").error, "locked");
  assert.equal(
    app.manage({ action: "allow", code: "bad", revision: app.view().revision }),
    false,
  );
  assert.equal(app.view().state, "locked");
  assert.ok(!JSON.stringify(app.view()).includes(code));
  approve(app, b);
  assert.equal(a.call("preference").error, "locked");
  a.detach();
  assert.equal(b.call("preference").text, samples[0].preference);
  b.detach();
  assert.equal(app.view().state, "locked");
  assert.deepEqual(events(app), ["approved", "read", "disconnected"]);
  app.close();
});
test("revoked remains deny-only on same connection and reason is durable before expiry", (t) => {
  const { app, open } = fixture(t);
  const a = app.join(() => {});
  approve(app, a);
  assert.equal(a.call("preference").text, samples[0].preference);
  app.manage({ action: "revoke", revision: app.view().revision });
  assert.deepEqual(a.call("work"), { error: "revoked" });
  assert.deepEqual(a.call("preference"), { error: "revoked" });
  assert.deepEqual(a.call("connect"), { error: "revoked" });
  assert.equal(app.view().pendingUntil, null);
  assert.equal(app.join(() => {}).call("preference").error, "locked");
  app.close();
  const verify = open();
  assert.deepEqual(events(verify), [
    "approved",
    "read",
    "revoked",
    "work-revoked",
    "preference-revoked",
  ]);
  assert.equal(new Set(verify.view().history.map((x) => x.permission)).size, 1);
  verify.close();
});
test("decline and stale requests, elapsed and wall time including rollback fail closed", (t) => {
  const { app, clock } = fixture(t);
  const a = app.join(() => {});
  a.call("connect");
  assert.ok(app.manage({ action: "decline", revision: app.view().revision }));
  const code = a.call("connect").text;
  const revision = app.view().revision;
  clock.elapsed += 61_000;
  assert.equal(app.manage({ action: "allow", revision, code }), false);
  for (const [k, amount] of [
    ["wall", 900000],
    ["elapsed", 900000],
    ["wall", -1],
  ]) {
    const peer = app.join(() => {});
    approve(app, peer);
    clock[k] += amount;
    assert.equal(peer.call("preference").error, "expired");
    assert.deepEqual(peer.call("connect"), { error: "expired" });
    assert.equal(app.view().state, "locked");
  }
  app.close();
});
test("clock crosses deadline during audit, no value released", (t) => {
  const { app, root } = fixture(t);
  app.close();
  const store = openProfiles(root, "open", samples);
  let now = 0;
  const append = store.append.bind(store);
  store.append = (id, event) => {
    append(id, event);
    if (event.type === "read") now = 900000;
  };
  const active = new ProfileAccess(store, () => ({ wall: now, elapsed: now }));
  const a = active.join(() => {});
  approve(active, a);
  assert.equal(a.call("preference").error, "expired");
  assert.deepEqual(events(active), ["approved", "read", "expired"]);
  active.close();
});
test("ownership change, damaged or swapped history fail closed, no automatic adoption", (t) => {
  const { app, root, open } = fixture(t);
  assert.throws(() => open());
  const a = app.join(() => {});
  approve(app, a);
  const x = path.join(root, samples[0].id, "profile.sqlite");
  assert.ok(
    !JSON.stringify(app.view().history).includes(samples[0].preference),
  );
  fs.chmodSync(x, 0o644);
  assert.throws(() => a.call("preference"));
  assert.equal(a.call("preference").error, "locked");
  fs.chmodSync(x, 0o600);
  assert.throws(() => open());
  app.close();
});
test("cleanly closed fixture refuses swapped or missing files and duplicate ids", (t) => {
  const { app, root, open } = fixture(t);
  app.close();
  const [a, b] = samples.map((s) => path.join(root, s.id, "profile.sqlite"));
  assert.throws(() => openProfiles(root, "open", [samples[0], samples[0]]));
  fs.writeFileSync(a, fs.readFileSync(b));
  assert.throws(() => open());
});
test("a missing profile log is never recreated on reopen", (t) => {
  const { app, root, open } = fixture(t);
  app.close();
  const missing = path.join(root, samples[1].id, "profile.sqlite");
  fs.unlinkSync(missing);
  assert.throws(() => open());
  assert.equal(fs.existsSync(missing), false);
});

test("registry rejects ambiguous labels, unsafe or reserved slots before creating data", (t) => {
  const { app, root } = fixture(t);
  app.close();
  for (const item of [
    { ...third, id: "../escape" },
    { ...third, id: "running" },
    { ...third, label: "  " + samples[0].label.toUpperCase() },
  ]) {
    const dest = path.join(path.dirname(root), "extra");
    assert.throws(() => openProfiles(dest, "create", [...samples, item]));
    assert.equal(fs.existsSync(dest), false);
  }
});

test("a supervisor veto at the approval timestamp leaves no durable permission", (t) => {
  const { app, open, clock } = fixture(t);
  const peer = app.join(() => {});
  const code = peer.call("connect").text;
  const input = { action: "allow", revision: app.view().revision, code };
  assert.throws(
    () =>
      app.manage(input, (now) => {
        assert.deepEqual(now, clock);
        throw Error("approval expired");
      }),
    /approval expired/,
  );
  app.close();
  const reopened = open();
  assert.deepEqual(events(reopened), []);
  assert.equal(reopened.view().state, "locked");
  reopened.close();
});
