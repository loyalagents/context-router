import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { capacity, openProfiles } from "../src/profiles/history.mjs";
import { ProfileAccess } from "../src/profiles/access.mjs";
import { samples } from "../src/profiles/samples.mjs";

function setup(t) {
  const home = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "cr-owner-")),
  );
  const root = path.join(home, "profiles");
  const file = path.join(root, "marina", "profile.sqlite");
  const open = (mode = "open") => openProfiles(root, mode, samples);
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const child = (script) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
 import { openProfiles } from "./history.mjs";
 import { ProfileAccess } from "./access.mjs";
 import { samples } from "./samples.mjs";
 import net from "node:net";
 import assert from "node:assert/strict";
 import { DatabaseSync } from "node:sqlite";
 const root=process.argv[1],file=root+"/marina/profile.sqlite";
 const open=mode=>openProfiles(root,mode,samples);
 ${script}`,
        root,
      ],
      {
        cwd: path.join(import.meta.dirname, "../src/profiles"),
        env: {},
        timeout: 10000,
        encoding: "utf8",
      },
    );
  return { home, root, file, open, child };
}
const clock = () => ({ wall: Date.now(), elapsed: 1 });
function grant(app) {
  const peer = app.join(() => {});
  const code = peer.call("connect").text;
  assert.ok(code);
  assert.equal(
    app.manage({ action: "allow", code, revision: app.revision }),
    true,
  );
  return peer;
}
test("live owner refuses competing writers and recovery, including from a second process", (t) => {
  const { open, child } = setup(t);
  const store = open("create");
  const app = new ProfileAccess(store, clock);
  const peer = grant(app);
  const result = child(`
 assert.throws(()=>open("open"));
 assert.throws(()=>open("recover"));
 const db=new DatabaseSync(file,{timeout:0});
 assert.throws(()=>db.exec("BEGIN IMMEDIATE"),error=>error.errcode===5);
 db.close();`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(peer.call("preference").text, samples[0].preference);
  app.close();
});
test("clock failure ends access, records interruption and allows clean locked reopen", (t) => {
  const { open } = setup(t);
  let fail = false;
  const app = new ProfileAccess(open("create"), () => {
    if (fail) throw Error("clock");
    return clock();
  });
  const peer = grant(app);
  fail = true;
  assert.throws(() => peer.call("preference"));
  assert.deepEqual(peer.call("preference"), { error: "locked" });
  app.close();
  const again = new ProfileAccess(open(), clock);
  assert.deepEqual(
    again.view().history.map((e) => e.type),
    ["approved", "interrupted"],
  );
  assert.equal(again.view().state, "locked");
  again.close();
});
test("forced exit with a live socket requires explicit recovery, preserving history but never access", (t) => {
  const { open, child, home } = setup(t);
  const result = child(`
 const store=open("create"),app=new ProfileAccess(store,()=>({wall:20,elapsed:1}));
 const server=net.createServer();
 process.chdir(root+"/..");
 server.listen("endpoint",()=>{
 store.bindEndpoint();
 const a=app.join(()=>{});
 const code=a.call("connect").text;
 assert.ok(app.manage({action:"allow",code,revision:app.revision}));
 assert.equal(a.call("preference").text,samples[0].preference);
 process.kill(process.pid,"SIGKILL");
 });`);
  assert.equal(result.signal, "SIGKILL", result.stderr);
  assert.throws(() => open());
  const recovered = new ProfileAccess(open("recover"), clock);
  assert.equal(recovered.view().state, "locked");
  assert.deepEqual(
    recovered.view().history.map((e) => e.type),
    ["approved", "read", "interrupted"],
  );
  assert.deepEqual(recovered.join(() => {}).call("preference"), {
    error: "locked",
  });
  assert.ok(fs.readdirSync(home).some((n) => n.startsWith("retired-")));
  recovered.close();
  assert.throws(() => open("recover"));
  const final = open();
  assert.deepEqual(
    final.history("marina").map((e) => e.type),
    ["approved", "read", "interrupted"],
  );
  final.close();
});
// Observe only the isolated child's own connection. The real controller,
// save transaction and SQLite journal run without a production fault switch.
const editingChild = `
 import { mock } from "node:test";
 const spy = mock.method(DatabaseSync.prototype, "exec");
 const store=open("create");
 const db=spy.mock.calls.find(call=>call.this.location()===file).this;
 spy.mock.restore();
 const app=new ProfileAccess(store,()=>({wall:20,elapsed:1}));
 const peer=app.join(()=>{});
 const code=peer.call("connect").text;
 assert.ok(app.manage({action:"allow",code,revision:app.revision}));
 assert.equal(peer.call("preference").text,samples[0].preference);
 const edit=()=>app.manage({action:"save",policy:"sensitive",
     preference:"A fictional interrupted edit.",revision:app.revision});
`;
for (const fault of ["interrupted save", "Activity INSERT rejected"]) {
  test("atomic edit with " + fault, (t) => {
    const { child, open, file, root } = setup(t);
    const crash = fault === "interrupted save";
    const result = child(
      editingChild +
        (crash
          ? `
      // Spill dirty pages before the COMMIT boundary. Confirm both changes
      // are visible in this transaction before killing only this child.
      db.exec("PRAGMA cache_size=1; PRAGMA cache_spill=1");
      const exec=db.exec;
      mock.method(db, "exec", function(sql) {
        if (sql==="COMMIT") {
          assert.ok(db.isTransaction);
          assert.equal(db.prepare("SELECT type FROM demo_activity WHERE seq=3").get().type,"changed");
          assert.equal(db.prepare("SELECT generation FROM demo_profile").get().generation,2);
          process.kill(process.pid,"SIGKILL");
        }
        return exec.call(this,sql);
      });
      edit();
      assert.fail("Expected interruption before commit");
    `
          : `
      db.exec("CREATE TEMP TRIGGER reject_ending BEFORE INSERT ON main.demo_activity WHEN NEW.type='changed' BEGIN SELECT RAISE(ABORT, 'ending rejected'); END;");
      assert.throws(edit, {code:"ERR_SQLITE_ERROR",message:"ending rejected"});
      assert.equal(peer.call("preference").error,"locked");
      assert.equal(db.isTransaction,false);
      assert.equal(db.prepare("SELECT count(*) AS n FROM demo_activity").get().n,2);
      app.close();
    `),
    );
    if (crash) {
      assert.equal(result.signal, "SIGKILL", result.stderr);
      // A kill with only cached writes would not test hot-journal recovery.
      const journal = fs.readFileSync(file + "-journal");
      assert.ok(journal.length > 512);
      assert.equal(journal.subarray(0, 8).toString("hex"), "d9d505f920a163d7");
      assert.ok(
        fs.readFileSync(file).includes("A fictional interrupted edit."),
      );
      assert.throws(() => open(), /Profile store unavailable/);
    } else assert.equal(result.status, 0, result.stderr);
    const sibling = path.join(root, "rowan", "profile.sqlite");
    const bytes = fs.readFileSync(sibling);
    for (const mode of [crash ? "recover" : "open", "open"]) {
      const app = new ProfileAccess(open(mode), clock);
      const view = app.view();
      assert.equal(view.state, "locked");
      assert.equal(view.preference, samples[0].preference);
      assert.equal(view.policy, "shareable");
      assert.equal(view.allowed, true);
      assert.deepEqual(
        view.history.map((e) => e.type),
        ["approved", "read", "interrupted"],
      );
      assert.equal(new Set(view.history.map((e) => e.permission)).size, 1);
      assert.deepEqual(app.join(() => {}).call("preference"), {
        error: "locked",
      });
      app.close();
      assert.ok(fs.readFileSync(sibling).equals(bytes));
      const db = new DatabaseSync(file, { readOnly: true });
      assert.equal(
        db.prepare("SELECT generation FROM demo_profile").get().generation,
        1,
      );
      db.close();
    }
  });
}
test("recovery without a socket refuses damaged markers before changing Activity", (t) => {
  const { open, child, root, file } = setup(t);
  const result = child(`
 const app=new ProfileAccess(open("create"),()=>({wall:20,elapsed:1}));
 const peer=app.join(()=>{});
 const code=peer.call("connect").text;
 assert.ok(app.manage({action:"allow",code,revision:app.revision}));
 process.exit(0);`);
  assert.equal(result.status, 0, result.stderr);
  const lock = path.join(root, "running");
  const prior = JSON.parse(fs.readFileSync(lock));
  const bytes = fs.readFileSync(file);
  assert.equal(prior.endpoint, null);
  for (const patch of [
    { endpoint: undefined },
    { endpoint: {} },
    { endpoint: [1] },
    { endpoint: [1, 2, 3] },
    { endpoint: ["1", 2] },
    { endpoint: [1, -1] },
    { endpoint: [1, 1.5] },
    { extra: true },
  ]) {
    const damaged = JSON.stringify({ ...prior, ...patch });
    fs.writeFileSync(lock, damaged);
    assert.throws(() => open("recover"));
    assert.equal(fs.readFileSync(lock, "utf8"), damaged);
    assert.ok(fs.readFileSync(file).equals(bytes));
  }
  fs.writeFileSync(lock, JSON.stringify(prior));
  const recovered = open("recover");
  assert.deepEqual(
    recovered.history("marina").map((e) => e.type),
    ["approved", "interrupted"],
  );
  recovered.close();
});
test("stale markers never authorize replacing an unrelated endpoint", (t) => {
  const { child, open, home } = setup(t);
  assert.equal(child('open("create");process.exit(0)').status, 0);
  const file = path.join(home, "endpoint");
  fs.writeFileSync(file, "unexpected", { mode: 0o600 });
  assert.throws(() => open("recover"));
  assert.equal(fs.readFileSync(file, "utf8"), "unexpected");
});
test("reject unexpected SQLite sidecars and linked journals before opening", (t) => {
  const { open, file, home } = setup(t);
  open("create").close();
  const outside = path.join(home, "untouched");
  fs.writeFileSync(outside, "untouched");
  for (const suffix of ["-wal", "-journal"]) {
    fs.symlinkSync(outside, file + suffix);
    assert.throws(() => open());
    fs.unlinkSync(file + suffix);
  }
  fs.writeFileSync(file + "-journal", Buffer.from("d9d505f920a163d7", "hex"), {
    mode: 0o600,
  });
  assert.throws(() => open());
  assert.equal(fs.readFileSync(outside, "utf8"), "untouched");
});
for (const end of ["revoke", "capacity", "pending"])
  test(
    "reserve a durable ending with an older revoked peer at capacity: " + end,
    (t) => {
      const { open, file } = setup(t);
      open("create").close();
      const db = new DatabaseSync(file);
      db.prepare(
        `WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<?)
 INSERT INTO demo_activity(seq,permission,type,at)
 SELECT i,'00000000-0000-0000-0000-000000000001',CASE WHEN i=1 THEN 'approved' WHEN i=? THEN 'closed' ELSE 'read' END, i FROM seq`,
      ).run(capacity - 6, capacity - 6);
      db.close();
      const app = new ProfileAccess(open(), clock);
      const old = grant(app);
      assert.ok(app.manage({ action: "revoke", revision: app.revision }));
      if (end === "pending") {
        assert.equal(old.call("preference").error, "revoked");
        const waiting = app.join(() => {});
        const code = waiting.call("connect").text;
        assert.ok(code);
        const pending = app.view();
        assert.equal(pending.state, "pending");
        assert.equal(pending.full, false);
        assert.equal(old.call("work").error, "revoked");
        const blocked = app.view();
        assert.equal(blocked.full, true);
        assert.equal(blocked.state, "locked");
        assert.equal(blocked.pendingUntil, null);
        assert.notEqual(blocked.revision, pending.revision);
        for (const revision of [pending.revision, blocked.revision])
          assert.equal(app.manage({ action: "allow", code, revision }), false);
        assert.deepEqual(waiting.call("connect"), { error: "locked" });
        assert.deepEqual(waiting.call("preference"), { error: "locked" });
        app.close();
        return;
      }
      const current = grant(app);
      assert.equal(current.call("preference").text, samples[0].preference);
      for (let n = 0; n < 4; n++)
        assert.equal(old.call("preference").error, "revoked");
      if (end === "revoke")
        assert.ok(app.manage({ action: end, revision: app.revision }));
      else assert.deepEqual(current.call("preference"), { error: "capacity" });
      assert.deepEqual(app.join(() => {}).call("connect"), { error: "locked" });
      assert.equal(app.view().full, true);
      assert.equal(app.view().state, "locked");
      app.close();
      const reopened = open(),
        history = reopened.history("marina");
      assert.equal(history.length, capacity);
      assert.equal(
        history.at(-1).type,
        end === "revoke" ? "revoked" : "capacity",
      );
      assert.equal(history.at(-1).permission, history.at(-4).permission);
      assert.notEqual(history.at(-1).permission, history.at(-2).permission);
      reopened.close();
    },
  );

test("the owner verifies all committed revocation events on the expected profile", (t) => {
  const { open } = setup(t);
  const store = open("create");
  const app = new ProfileAccess(store, clock);
  try {
    const peer = grant(app);
    assert.ok(peer.call("preference").text);
    assert.equal(peer.call("work").error, "scope");
    assert.equal(
      app.manage({ action: "revoke", revision: app.revision }),
      true,
    );
    const rows = app.view().history;
    store.verifyHistory("marina", rows);
    assert.throws(() => store.verifyHistory("rowan", rows));
    assert.throws(() => store.verifyHistory("marina", rows.slice(0, 3)));
    assert.throws(() =>
      store.verifyHistory(
        "marina",
        rows.with(3, { ...rows[3], type: "closed" }),
      ),
    );
    assert.throws(() =>
      store.verifyHistory(
        "marina",
        rows.with(3, {
          ...rows[3],
          permission: rows[3].permission.slice(0, 8),
        }),
      ),
    );
    assert.equal(peer.call("preference").error, "revoked");
    assert.throws(() => store.verifyHistory("marina", rows));
    store.verifyHistory("marina", app.view().history);
  } finally {
    app.close();
  }
});
