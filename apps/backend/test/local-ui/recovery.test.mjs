import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqliteDatabase } from '../../dist/infrastructure/storage/sqlite/sqlite-database.js';
import { SqliteBackup } from '../../dist/infrastructure/storage/sqlite/sqlite-backup.js';
import { seal, verify } from './recovery/snapshot.mjs';
import { createProfile, session } from './recovery/profile.mjs';

const human = { key: 'reviewer', current: () => true };
function fixture(t, name = 'Marina') {
  const profile = createProfile(name);
  t.after(() => fs.rmSync(profile.root, { recursive: true, force: true }));
  return profile;
}
const data = (p) => path.join(p.root, 'data', 'database.sqlite');
const control = (p) => path.join(p.root, 'owner', 'lease.sqlite');
function ordinaryRefused(p, databaseRoot = path.dirname(data(p))) {
  for (const syntheticRemoval of [undefined, true]) {
    const paths = { databaseRoot, identityRoot: path.join(p.root, 'identity'), syntheticRemoval };
    assert.throws(() => SqliteDatabase.open(paths));
    assert.throws(() => SqliteDatabase.bootstrap(paths));
  }
}
function child(p, boundary) {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('./recovery/interrupt.mjs', import.meta.url)), boundary],
    { env: {}, input: JSON.stringify(p), timeout: 10000, encoding: 'utf8' },
  );
  assert.ifError(result.error);
  assert.equal(result.stdout, boundary, result.stderr);
  assert.equal(result.signal, boundary === 'busy' ? null : 'SIGKILL');
  if (boundary === 'busy') assert.equal(result.status, 0);
}
function remove(app) {
  const review = app.review(human);
  assert.equal(review.value, 'Beacon 27');
  app.confirm(human, review.id);
}
function removed(p) {
  session(p, (app) => {
    const status = app.status(human);
    assert.equal(status.removed, true);
    assert.equal(status.stage, 'idle');
    assert.equal(status.activity.filter((a) => a.event === 'removed').length, 1);
    assert.equal(app.request(), null);
    assert.throws(() => app.review(human));
  });
}

test('recovery layout excludes ordinary and 4B access from birth, isolates profiles and retires delayed reads', (t) => {
  const marina = fixture(t),
    rowan = fixture(t, 'Rowan');
  ordinaryRefused(marina);
  session(marina, (app) => {
    child(marina, 'busy');
    assert.throws(() => session(marina, () => {}));
    const code = app.request();
    app.approve(human, code);
    const send = app.prepareRead();
    const review = app.review(human);
    assert.throws(() => app.confirm({ ...human, key: 'other' }, review.id));
    assert.throws(() => app.confirm(human, 'wrong'));
    assert.equal(app.status(human).stage, 'active');
    app.confirm(human, review.id);
    assert.equal(
      send(() => assert.fail('queued value escaped')),
      false,
    );
    assert.throws(() => app.confirm(human, review.id));
  });
  ordinaryRefused(marina);
  removed(marina);
  session(rowan, (app) => assert.equal(app.review(human).value, 'Harbor 14'));
  assert.equal(fs.readFileSync(control(marina)).includes('Beacon 27'), false);
});

for (const [point, outcome] of [
  ['before-intent', 'original'],
  ['pending', 'locked'],
  ['before-commit', 'locked'],
  ['committed', 'removed'],
  ['finalized', 'removed'],
]) {
  test('SIGKILL and reap at ' + point + ' leaves ' + outcome + ' without replay', (t) => {
    const p = fixture(t);
    child(p, point);
    if (outcome === 'locked') {
      for (let i = 0; i < 2; i++) assert.throws(() => session(p, () => assert.fail('admitted')), /refused/);
      const db = new DatabaseSync(data(p), { readOnly: true });
      try {
        assert.equal(db.prepare('SELECT operation FROM recovery_profile').get().operation, null);
        assert.equal(db.prepare('SELECT count(*) n FROM user_preferences').get().n, 2);
      } finally {
        db.close();
      }
    } else if (outcome === 'original') {
      session(p, (app) => {
        assert.equal(app.status(human).stage, 'idle');
        assert.equal(app.review(human).value, 'Beacon 27');
      });
    } else {
      removed(p);
      removed(p);
    }
  });
}

for (const stop of ['pending', 'before-commit'])
  test('expiry at ' + stop + ' quarantines an unchanged database', (t) => {
    const p = fixture(t);
    let now = 10;
    assert.throws(() =>
      session(p, remove, {
        fault: (point) => {
          if (point === stop) now += 60000;
        },
        clock: () => now,
      }),
    );
    assert.throws(() => session(p, () => assert.fail('admitted')), /refused/);
  });

test('teardown retires the old peer, reviewed approval and queued callback', (t) => {
  const p = fixture(t);
  const pending = session(p, (app) => {
    app.approve(human, app.request());
    const send = app.prepareRead();
    const review = app.review(human);
    return { app, send, review };
  });
  session(p, (app) => {
    assert.equal(app.status(human).stage, 'idle');
    assert.equal(
      pending.send(() => assert.fail('stale callback')),
      false,
    );
    assert.throws(() => pending.app.request());
    assert.throws(() => app.confirm(human, pending.review.id));
    remove(app);
  });
  removed(p);
});

test('unacknowledged commit fences the current owner until a new verified session', (t) => {
  const p = fixture(t);
  session(
    p,
    (app) => {
      assert.throws(() => remove(app));
      assert.throws(() => app.request());
      assert.throws(() => app.status(human));
    },
    {
      fault: (point) => {
        if (point === 'committed') throw Error('sync failure');
      },
    },
  );
  removed(p);
});

for (const damage of [
  'owner loss',
  'identity swap',
  'source replacement',
  'older bytes',
  'guard',
  'history',
  'neighbor history',
  'receipt',
  'redaction',
  'grant',
]) {
  test('closed profile refuses ' + damage + ' before admission', (t) => {
    const p = fixture(t);
    const old = fs.readFileSync(data(p));
    session(p, remove);
    if (damage === 'owner loss') fs.renameSync(control(p), control(p) + '.prior');
    else if (damage === 'identity swap') {
      const other = fixture(t, 'Rowan');
      const identity = (p) => path.join(p.root, 'identity', 'fixture.json');
      fs.copyFileSync(identity(other), identity(p));
    } else if (damage === 'source replacement') {
      fs.renameSync(data(p), data(p) + '.prior');
      fs.copyFileSync(data(p) + '.prior', data(p));
      fs.renameSync(data(p) + '.prior', path.join(p.root, 'prior'));
    } else if (damage === 'older bytes') fs.writeFileSync(data(p), old);
    else {
      const db = new DatabaseSync(data(p));
      try {
        db.exec(
          {
            guard: 'DROP TRIGGER block_removed_INSERT',
            history: "DELETE FROM preference_audit_events WHERE event_type='PREFERENCE_DELETED'",
            'neighbor history': "DELETE FROM preference_audit_events WHERE target_id='neighbor'",
            receipt: "UPDATE recovery_profile SET operation='different'",
            redaction: "UPDATE preference_audit_events SET metadata='{}' WHERE id='selected'",
            grant:
              "INSERT INTO permission_grants SELECT 'g',user_id,'caller','all','READ','ALLOW',1,1 FROM users",
          }[damage],
        );
      } finally {
        db.close();
      }
    }
    let entered = false;
    assert.throws(() =>
      session(p, () => {
        entered = true;
      }),
    );
    assert.equal(entered, false);
  });
}

test('only the latest sealed post-removal copy can be verified into an inert fresh destination', async (t) => {
  const p = fixture(t);
  const before = path.join(p.root, 'before');
  fs.mkdirSync(before, { mode: 0o700 });
  fs.copyFileSync(data(p), path.join(before, 'database.sqlite'));
  assert.throws(() => seal(p));
  session(p, remove);
  const a = seal(p);
  assert.throws(() => verify(p, 'before'));
  ordinaryRefused(p, before);
  const b = seal(p);
  assert.throws(() => verify(p, a));
  assert.throws(() => verify(p, '../' + b));
  const other = fixture(t, 'Rowan');
  session(other, (app) => app.confirm(human, app.review(human).id));
  assert.throws(() => verify(other, b));
  const proof = verify(p, b);
  assert.deepEqual(proof, { verified: true });
  const stages = fs.readdirSync(p.root).filter((name) => name.startsWith('stage-'));
  assert.equal(stages.length, 1);
  for (const name of [b, ...stages]) {
    const dir = path.join(p.root, name);
    assert.deepEqual(fs.readdirSync(dir), ['database.sqlite']);
    ordinaryRefused(p, dir);
    const destination = path.join(p.root, 'restored');
    await assert.rejects(new SqliteBackup().restore(dir, destination), /restore failed/);
    assert.equal(fs.existsSync(destination), false);
    const db = new DatabaseSync(path.join(dir, 'database.sqlite'), { readOnly: true });
    try {
      assert.equal(db.prepare('SELECT count(*) n FROM local_mcp_clients').get().n, 0);
      assert.equal(db.prepare('SELECT count(*) n FROM permission_grants').get().n, 0);
      assert.deepEqual(
        db
          .prepare('SELECT value FROM user_preferences')
          .all()
          .map((r) => r.value),
        ['"Ferry"'],
      );
    } finally {
      db.close();
    }
  }
  assert.throws(() => verify(p, stages[0]));
  session(p, () => assert.throws(() => verify(p, b)));
  assert.throws(() => verify(p, b));
});

for (const damage of [
  'pre-removal bytes',
  'sibling profile',
  'sidecar',
  'link',
  'source',
  'stage',
  'credential',
]) {
  test('refuses a snapshot with ' + damage + ' before issuing proof', (t) => {
    const p = fixture(t);
    const original = fs.readFileSync(data(p));
    session(p, remove);
    const snapshot = seal(p);
    const file = path.join(p.root, snapshot, 'database.sqlite');
    if (damage === 'source') fs.writeFileSync(data(p), original);
    if (damage === 'pre-removal bytes') fs.writeFileSync(file, original);
    if (damage === 'sibling profile') {
      const other = fixture(t);
      session(other, remove);
      fs.copyFileSync(data(other), file);
    }
    if (damage === 'sidecar') fs.writeFileSync(file + '-journal', '', { mode: 0o600 });
    if (damage === 'link') fs.linkSync(file, path.join(p.root, 'alias'));
    if (damage === 'credential') {
      const db = new DatabaseSync(data(p));
      try {
        db.exec(`INSERT INTO local_mcp_clients SELECT printf('%022d',1),user_id,'fixture',
          printf('%064d',1),1,0,'{}',1,1 FROM users`);
      } finally {
        db.close();
      }
      assert.throws(() => seal(p));
    }
    let staged = false;
    assert.throws(() =>
      verify(p, snapshot, (stage) => {
        staged = true;
        if (damage === 'stage') fs.writeFileSync(path.join(stage, 'database.sqlite'), original);
      }),
    );
    assert.equal(staged, damage === 'stage');
  });
}

for (const phase of ['configuration', 'teardown']) {
  test('an uncertain native close during ' + phase + ' retains the process claim', (t) => {
    const p = fixture(t);
    session(p, remove);
    const close = DatabaseSync.prototype.close;
    let stranded,
      interrupted = false;
    const exec = DatabaseSync.prototype.exec;
    const configure = t.mock.method(DatabaseSync.prototype, 'exec', function (sql) {
      if (
        phase === 'configuration' &&
        sql.includes('PRAGMA fullfsync') &&
        this.prepare('PRAGMA database_list').get().file === data(p)
      ) {
        interrupted = true;
        throw Error('interrupted setup');
      }
      return exec.call(this, sql);
    });
    const fail = t.mock.method(DatabaseSync.prototype, 'close', function () {
      if (!stranded && this.prepare('PRAGMA database_list').get().file === data(p)) {
        stranded = this;
        throw Error('interrupted close');
      }
      return close.call(this);
    });
    try {
      assert.throws(() => seal(p));
      fail.mock.restore();
      configure.mock.restore();
      assert.equal(interrupted, phase === 'configuration');
      assert.ok(stranded?.isOpen);
      assert.throws(() => session(p, () => {}), /refused/);
    } finally {
      if (stranded?.isOpen) close.call(stranded);
    }
  });
}

for (const point of ['before-publication', 'published']) {
  test('snapshot eligibility survives interruption at ' + point + ' only if published', (t) => {
    const p = fixture(t);
    session(p, remove);
    const previous = seal(p);
    child(p, point);
    assert.throws(() => verify(p, previous));
    const [latest] = fs.readdirSync(p.root).filter((n) => n.startsWith('snapshot-') && n !== previous);
    assert.ok(latest);
    if (point === 'published') assert.deepEqual(verify(p, latest), { verified: true });
    else assert.throws(() => verify(p, latest));
  });
}
