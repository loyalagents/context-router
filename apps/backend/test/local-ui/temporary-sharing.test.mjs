import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { SqliteDatabase } = require('../../dist/infrastructure/storage/sqlite/sqlite-database.js');
const { SqliteBackup } = require('../../dist/infrastructure/storage/sqlite/sqlite-backup.js');
const { TemporarySharing } = require('../../dist/local-ui/temporary-sharing.js');

const human = { key: 'session', current: () => true };
const status = app => app.manage({ action: 'status' }, human);
function approve(app, peer) {
  const code = peer.request();
  assert.match(code, /^[A-F0-9]{8}$/);
  const view = app.manage({ action: 'review', code }, human);
  assert.equal(view.stage, 'review');
  assert.equal(view.value, 'Beacon 27');
  const active = app.manage({ action: 'approve', id: view.id }, human);
  assert.equal(active.stage, 'active');
  assert.ok(!('value' in active));
  return active.id;
}
function read(peer) {
  let value;
  peer.prepareRead()(v => { value = v; });
  return value;
}
function fixture(t, removal = false) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cr-share-')));
  fs.chmodSync(root, 0o700);
  const paths = { databaseRoot: path.join(root, 'data'), identityRoot: path.join(root, 'identity') };
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [path.resolve('dist/local-identity.js'), 'initialize'], {
    env: { LOCAL_DATABASE_ROOT: paths.databaseRoot, LOCAL_IDENTITY_STATE_ROOT: paths.identityRoot },
    timeout: 10000,
  });
  assert.equal(result.status, 0);
  const user = JSON.parse(fs.readFileSync(path.join(paths.identityRoot, 'identity.json'))).principalId;
  if (removal) {
    const { SqliteMcpCredentials } = require('../../dist/infrastructure/storage/sqlite/sqlite-mcp-credentials.js');
    new SqliteMcpCredentials(SqliteDatabase.open(paths), user).upgrade();
    paths.syntheticRemoval = true;
  }
  const db = SqliteDatabase.open(paths);
  const writer = db.connect();
  t.after(() => writer.close());
  for (const id of ['mine', 'other']) {
    writer.run(`INSERT INTO preference_definitions
      (id,namespace,slug,description,value_type,scope,owner_user_id,created_at,updated_at)
      VALUES (?,?,'response.format','Fixture','STRING','GLOBAL',?,1,1)`,
      [id, id === 'mine' ? 'USER:' + user : 'GLOBAL', id === 'mine' ? user : null]);
    writer.run(`INSERT INTO user_preferences
      (id,user_id,context_key,definition_id,value,last_actor_type,last_origin,created_at,updated_at)
      VALUES (?,?,'GLOBAL',?,?,'USER','GRAPHQL',1,1)`,
      [id, user, id, JSON.stringify(id === 'mine' ? 'Beacon 27' : 'Blocked neighbor')]);
  }
  let now = Date.now();
  const app = new TemporarySharing(db, user, () => now);
  t.after(() => app.close());
  return { root, db, writer, user, app, peer: app.connect(), advance: ms => { now += ms; } };
}

for (const history of ['deleted and re-saved', 'archived and recreated', 'unresolved']) {
  test('logical removal refuses ' + history + ' preference history without changing it', t => {
    const { app, peer, writer, user } = fixture(t, true);
    const archived = history === 'archived and recreated';
    if (archived) {
      writer.run(`INSERT INTO preference_definitions
        (id,namespace,slug,description,value_type,scope,owner_user_id,created_at,updated_at,archived_at)
        VALUES ('prior',?,'response.format','Old','STRING','GLOBAL',?,1,1,2)`, ['USER:' + user,user]);
      writer.run(`INSERT INTO user_preferences
        (id,user_id,context_key,definition_id,value,last_actor_type,last_origin,created_at,updated_at)
        VALUES ('prior',?,'GLOBAL','prior','"Beacon 27"','USER','GRAPHQL',1,1)`, [user]);
    }
    const snapshot = history === 'unresolved' ? null : JSON.stringify({
      id:'prior', userId:user, definitionId:archived ? 'prior' : 'mine', slug:'response.format',
      contextKey:'GLOBAL', locationId:null, value:'Beacon 27',
    });
    for (const event of archived ? ['PREFERENCE_SET'] : ['PREFERENCE_SET','PREFERENCE_DELETED']) {
      writer.run(`INSERT INTO preference_audit_events
        (id,user_id,subject_slug,occurred_at,target_type,target_id,event_type,actor_type,origin,correlation_id,before_state,after_state)
        VALUES (?,?,'response.format',1,'PREFERENCE','prior',?,'USER','GRAPHQL','fixture',?,?)`,
        [event,user,event,event === 'PREFERENCE_SET' ? null : snapshot,event === 'PREFERENCE_SET' ? snapshot : null]);
    }
    approve(app, peer);
    const state = () => [writer.all('SELECT * FROM user_preferences'),writer.all('SELECT * FROM preference_audit_events')];
    const before = state();
    assert.throws(() => app.manage({action:'reviewRemoval'}, human), /Refresh the request/);
    assert.equal(status(app).removed, false);
    assert.equal(read(peer), 'Beacon 27');
    assert.deepEqual(state(), before);
  });
}

function addLocation(writer, user) {
  writer.run(`INSERT INTO locations (location_id,user_id,type,label,address,created_at,updated_at)
    VALUES ('harbor',?,'OTHER','Harbor','Synthetic',1,1)`, [user]);
}

function saveAtLocation(writer, user, definition) {
  writer.run(`INSERT INTO user_preferences
    (id,user_id,definition_id,location_id,context_key,value,last_actor_type,last_origin,created_at,updated_at)
    VALUES (?,?,?,'harbor','LOCATION:harbor','"Beacon 27"','USER','GRAPHQL',1,1)`,
    ['local-' + definition, user, definition]);
}

test('logical removal refuses location rows even without audit and rechecks a pending review', t => {
  const { app, writer, user } = fixture(t, true);
  addLocation(writer, user);
  const review = () => app.manage({action:'reviewRemoval'}, human);
  const pending = review().removal;
  saveAtLocation(writer, user, 'mine');
  assert.throws(() => app.manage({action:'confirmRemoval',id:pending.id}, human));
  for (const state of ['ACTIVE','SUGGESTED','REJECTED']) {
    writer.run("UPDATE user_preferences SET status=? WHERE id='local-mine'", [state]);
    assert.throws(review, /Refresh the request/);
  }
  assert.equal(status(app).removed, false);
  assert.equal(writer.get("SELECT count(*) AS n FROM user_preferences WHERE definition_id='mine'").n, 2);
  assert.deepEqual(writer.all('SELECT * FROM preference_audit_events'), []);
});

test('logical removal protects personal locations and aliases after reopen while preserving separate fields', t => {
  const { app, writer, user, db } = fixture(t, true);
  addLocation(writer, user);
  saveAtLocation(writer, user, 'other');
  writer.run(`INSERT INTO preference_definitions
    (id,namespace,slug,description,value_type,scope,owner_user_id,created_at,updated_at)
    VALUES ('work',?,'work.project','Unrelated','STRING','LOCATION',?,1,1)`, ['USER:' + user,user]);
  saveAtLocation(writer, user, 'work');
  const {removal} = app.manage({action:'reviewRemoval'}, human);
  app.manage({action:'confirmRemoval',id:removal.id}, human);
  app.close();
  writer.close();
  const c = SqliteDatabase.open(db.paths).connect();
  try {
    c.exec("UPDATE preference_definitions SET slug='renamed',scope='LOCATION' WHERE id='mine'");
    const blocked = { name:'StorageUnavailableError', message:'This response format was removed. Start a fresh synthetic fixture to save it again.' };
    assert.throws(() => saveAtLocation(c, user, 'mine'), blocked);
    assert.throws(() => c.exec("UPDATE user_preferences SET definition_id='mine' WHERE id='local-work'"), blocked);
    assert.throws(() => c.exec("UPDATE preference_definitions SET slug='response.format' WHERE id='work'"), blocked);
    assert.equal(c.get("SELECT slug FROM preference_definitions WHERE id='work'").slug, 'work.project');
    for (const id of ['local-other','local-work']) {
      assert.equal(c.get('SELECT value FROM user_preferences WHERE id=?', [id]).value, '"Beacon 27"');
      assert.equal(c.run('UPDATE user_preferences SET value=? WHERE id=?', ['"independent"',id]).changes, 1);
    }
  } finally { c.close(); }
});

test('logical removal refuses the previous global-only trigger layout on reopen', t => {
  const { app, db, writer } = fixture(t, true);
  const { removal } = app.manage({action:'reviewRemoval'}, human);
  app.manage({action:'confirmRemoval', id:removal.id}, human);
  app.close();
  // Recreate the three old triggers from f5094371 in this disposable database.
  for (const action of ['INSERT','UPDATE']) {
    writer.exec(`DROP TRIGGER block_removed_${action};
      CREATE TRIGGER block_removed_${action} BEFORE ${action} ON user_preferences
      WHEN EXISTS (SELECT 1 FROM synthetic_removals r WHERE NEW.id=r.preference OR
        (NEW.user_id=r.principal AND NEW.context_key='GLOBAL' AND
          (NEW.definition_id=r.definition OR EXISTS (SELECT 1 FROM preference_definitions d
             WHERE d.id=NEW.definition_id AND d.slug='response.format'))))
      BEGIN SELECT RAISE(ABORT,'removed'); END`);
  }
  writer.exec(`DROP TRIGGER block_removed_alias;
    CREATE TRIGGER block_removed_alias BEFORE UPDATE ON preference_definitions
    WHEN NEW.slug='response.format' AND NEW.archived_at IS NULL AND
      NEW.namespace='USER:' || NEW.owner_user_id AND EXISTS (
        SELECT 1 FROM synthetic_removals r JOIN user_preferences p ON p.user_id=r.principal
        WHERE NEW.owner_user_id=r.principal AND p.definition_id=OLD.id AND p.context_key='GLOBAL')
    BEGIN SELECT RAISE(ABORT,'removed'); END`);
  writer.close();
  assert.throws(() => SqliteDatabase.open(db.paths), {name:'StorageUnavailableError'});
});

test('logical removal withholds queued reads, redacts exact snapshots and blocks stale saves after reopen', t => {
  const { app, peer, user, writer, db } = fixture(t, true);
  writer.run(`INSERT INTO preference_audit_events
    (id,user_id,subject_slug,occurred_at,target_type,target_id,event_type,actor_type,origin,correlation_id,before_state,after_state,metadata)
    SELECT id,user_id,'response.format',1,'PREFERENCE',id,'PREFERENCE_SET','USER','GRAPHQL','fixture',value,value,value FROM user_preferences`);
  approve(app, peer);
  const release = peer.prepareRead();
  const review = app.manage({ action:'reviewRemoval' }, human).removal;
  assert.equal(review.value, 'Beacon 27');
  const confirm = { action:'confirmRemoval', id:review.id };
  const result = app.manage(confirm, human);
  assert.equal(result.stage, 'idle');
  assert.doesNotMatch(JSON.stringify(result), /Beacon/);
  assert.equal(release(assert.fail), false);
  assert.equal(peer.request(), null);
  assert.throws(() => app.manage(confirm, human));
  assert.equal(writer.get("SELECT count(*) AS n FROM user_preferences WHERE id='mine'").n, 0);
  assert.equal(writer.get("SELECT value FROM user_preferences WHERE id='other'").value, '"Blocked neighbor"');
  const audit = writer.all('SELECT * FROM preference_audit_events');
  assert.equal(audit.length, 3);
  const deletion = audit.find(e => e.event_type === 'PREFERENCE_DELETED');
  assert.equal(deletion.user_id, user);
  assert.equal(deletion.target_id, 'mine');
  assert.equal(deletion.actor_type, 'USER');
  assert.equal(deletion.before_state, null);
  assert.equal(deletion.after_state, null);
  assert.equal(writer.get("SELECT count(*) AS n FROM mcp_access_events WHERE operation_name='temporary.removed'").n, 0);
  assert.doesNotMatch(JSON.stringify(audit), /Beacon/);
  assert.match(JSON.stringify(audit), /Blocked neighbor/);
  app.close();
  writer.close();
  assert.throws(() => SqliteDatabase.open({...db.paths, syntheticRemoval: false}));
  const reopened = SqliteDatabase.open(db.paths);
  const fresh = new TemporarySharing(reopened, user);
  t.after(() => fresh.close());
  const next = fresh.connect();
  const view = status(fresh);
  assert.equal(view.stage, 'idle');
  assert.equal(view.removed, true);
  assert.ok(view.activity.some(e => e.event === 'removed' && e.id === deletion.correlation_id));
  assert.equal(next.request(), null);
  assert.equal(read(next), undefined);
  const c = reopened.connect();
  try {
    assert.deepEqual(c.all('SELECT * FROM preference_audit_events'), audit);
    const save = id => c.run(`INSERT INTO user_preferences
      (id,user_id,context_key,definition_id,value,last_actor_type,last_origin,created_at,updated_at)
      VALUES ('fresh',?,'GLOBAL',?,'"Beacon 27"','USER','GRAPHQL',1,1)`, [user,id]);
    assert.throws(() => save('mine'), {name:'StorageUnavailableError',
      message:'This response format was removed. Start a fresh synthetic fixture to save it again.'});
    c.exec("UPDATE preference_definitions SET slug='renamed' WHERE id='mine'");
    assert.throws(() => save('mine'), {name:'StorageUnavailableError'});
    // A slug lookup could now resolve to the existing system definition.
    assert.throws(() => c.run("UPDATE user_preferences SET value=? WHERE id='other'", ['"Beacon 27"']),
      {name:'StorageUnavailableError', message:'This response format was removed. Start a fresh synthetic fixture to save it again.'});
    assert.equal(c.get("SELECT value FROM user_preferences WHERE id='other'").value, '"Blocked neighbor"');
    assert.deepEqual(c.all('SELECT * FROM preference_audit_events'), audit);
    c.run(`INSERT INTO preference_definitions
      (id,namespace,slug,description,value_type,scope,owner_user_id,created_at,updated_at)
      VALUES ('new',?,'response.format','Fixture','STRING','GLOBAL',?,1,1)`, ['USER:' + user,user]);
    assert.throws(() => save('new'), {name:'StorageUnavailableError'});
  } finally { c.close(); }
});

test('idle removal attributes a person without fabricating a tool call', t => {
  const { app, user, writer } = fixture(t, true);
  const {removal} = app.manage({action:'reviewRemoval'}, human);
  const view = app.manage({action:'confirmRemoval',id:removal.id}, human);
  assert.deepEqual(writer.all('SELECT * FROM mcp_access_events'), []);
  assert.equal(view.activity[0].event, 'removed');
  const audit = writer.get("SELECT * FROM preference_audit_events WHERE event_type='PREFERENCE_DELETED'");
  assert.equal(audit.correlation_id, view.activity[0].id);
  assert.equal(audit.user_id, user);
  assert.equal(audit.target_id, 'mine');
});

test('logical removal rejects stale, cross-session, expired and failed confirmations', t => {
  const { app, peer, writer, advance } = fixture(t, true);
  const review = () => ({action:'confirmRemoval', id:app.manage({action:'reviewRemoval'}, human).removal.id});
  const cancelled = review();
  assert.throws(() => app.manage({...cancelled, action:['confirmRemoval']}, human));
  app.manage({...cancelled, action:'cancelRemoval'}, human);
  assert.throws(() => app.manage(cancelled, human));
  const changed = review();
  writer.exec(`UPDATE user_preferences SET value='"changed"' WHERE id='mine';
    UPDATE user_preferences SET value='"Beacon 27"' WHERE id='mine'`);
  assert.throws(() => app.manage(changed, human));
  const wrong = review();
  assert.throws(() => app.manage(wrong, {...human,key:'other'}));
  const expired = review();
  advance(60_000);
  assert.throws(() => app.manage(expired, human));
  writer.exec("CREATE TRIGGER failed BEFORE INSERT ON preference_audit_events WHEN NEW.event_type='PREFERENCE_DELETED' BEGIN SELECT RAISE(ABORT,'fixture'); END");
  approve(app, peer);
  const fresh = review();
  assert.throws(() => app.manage(fresh, human));
  assert.equal(read(peer), undefined);
  assert.equal(writer.get("SELECT value FROM user_preferences WHERE id='mine'").value, '"Beacon 27"');
  assert.throws(() => app.manage(fresh, human));
  assert.equal(writer.get("SELECT count(*) AS n FROM sqlite_schema WHERE name='synthetic_removals'").n, 0);
  writer.exec('DROP TRIGGER failed');
  const code = peer.request();
  const decision = app.manage({action:'review',code},human);
  app.manage(review(), human);
  assert.throws(() => app.manage({action:'approve',id:decision.id},human));
  assert.equal(read(peer), undefined);
});

test('one peer and one exact field, admission and revocation before delayed handoff', t => {
  const { app, peer, writer } = fixture(t);
  const other = app.connect();
  assert.equal(read(peer), undefined);
  const id = approve(app, peer);
  assert.equal(other.request(), null);
  assert.equal(read(other), undefined);
  assert.equal(read(peer), 'Beacon 27');
  const release = peer.prepareRead();
  app.manage({ action: 'revoke', id }, human);
  assert.equal(read(peer), undefined);
  const next = approve(app, peer);
  assert.notEqual(next, id);
  release(assert.fail);
  assert.throws(() => app.manage({ action: 'revoke', id }, human));
  const single = peer.prepareRead();
  single(v => assert.equal(v, 'Beacon 27'));
  single(assert.fail);
  const events = writer.all('SELECT * FROM mcp_access_events');
  assert.ok(events.some(e => e.operation_name === 'temporary.admitted' && e.correlation_id === id));
  assert.ok(events.some(e => e.operation_name === 'temporary.revoked' && e.correlation_id === id));
  assert.ok(events.some(e => e.operation_name === 'temporary.denied' && e.correlation_id === id));
  assert.doesNotMatch(JSON.stringify(events), /Beacon|neighbor|response\.format|session/);
  peer.close();
  assert.equal(status(app).stage, 'idle');
  assert.equal(peer.request(), null);
  assert.equal(read(peer), undefined);
});

test('changes outside the private handle retire every stage, including exact edit and undo', t => {
  const { app, peer, writer } = fixture(t);
  const undo = () => writer.exec(`UPDATE user_preferences SET value='"New"' WHERE id='mine';
    UPDATE user_preferences SET value='"Beacon 27"' WHERE id='mine'`);
  const code = peer.request();
  undo();
  assert.throws(() => app.manage({ action: 'review', code }, human));
  const view = app.manage({ action: 'review', code: peer.request() }, human);
  undo();
  assert.throws(() => app.manage({ action: 'approve', id: view.id }, human));
  approve(app, peer);
  const release = peer.prepareRead();
  undo();
  release(assert.fail);
  assert.equal(read(peer), undefined);
  approve(app, peer);
  writer.exec("UPDATE preference_definitions SET is_sensitive=1 WHERE id='mine'");
  assert.equal(read(peer), undefined);
  assert.equal(peer.request(), null);
  writer.exec("UPDATE preference_definitions SET is_sensitive=0 WHERE id='mine'");
  writer.exec("UPDATE user_preferences SET last_actor_type='MCP_CLIENT',last_origin='MCP' WHERE id='mine'");
  assert.equal(peer.request(), null);
  writer.exec("UPDATE user_preferences SET last_actor_type='USER',last_origin='GRAPHQL',status='SUGGESTED' WHERE id='mine'");
  assert.equal(peer.request(), null);
});

test('code, session, time limits and interrupted delivery fail closed', t => {
  const { app, peer, advance } = fixture(t);
  const code = peer.request();
  assert.throws(() => app.manage({ action: 'review', code, extra: true }, human));
  assert.throws(() => app.manage({ action: 'review', code: code === 'FFFFFFFF' ? '00000000' : 'FFFFFFFF' }, human));
  advance(60_000);
  assert.throws(() => app.manage({ action: 'review', code }, human));
  const view = app.manage({ action: 'review', code: peer.request() }, human);
  assert.throws(() => app.manage({ action: 'approve', id: view.id }, { ...human, key: 'another' }));
  let current = true;
  app.manage({ action: 'approve', id: view.id }, { ...human, current: () => current });
  current = false;
  assert.equal(read(peer), undefined);
  approve(app, peer);
  const expired = peer.prepareRead();
  advance(900_000);
  expired(assert.fail);
  assert.equal(read(peer), undefined);
  approve(app, peer);
  const send = peer.prepareRead();
  assert.throws(() => send(() => { throw new Error('interrupted'); }));
  send(assert.fail);
  assert.equal(status(app).stage, 'idle');
});

test('no data on admission failure and revocation still works with a locked writer', t => {
  const { writer, app, peer } = fixture(t);
  const id = approve(app, peer);
  writer.exec('BEGIN IMMEDIATE');
  try {
    assert.throws(() => app.manage({ action: 'revoke', id }, human));
  } finally { writer.exec('ROLLBACK'); }
  assert.equal(read(peer), undefined);
  approve(app, peer);
  writer.exec('BEGIN IMMEDIATE');
  try { assert.equal(read(peer), undefined); } finally { writer.exec('ROLLBACK'); }
  assert.equal(read(peer), undefined);
});

test('existing history survives reopen and matching-pair restore without usable permission', async t => {
  const { db, writer, root, app, user, peer } = fixture(t);
  const id = approve(app, peer);
  const release = peer.prepareRead();
  writer.close();
  app.close();
  release(assert.fail);
  const bundle = path.join(root, 'bundle');
  const backup = new SqliteBackup();
  await backup.create(db, bundle);
  const restored = await backup.restore(bundle, path.join(root, 'restored'));
  for (const database of [SqliteDatabase.open(db.paths), restored]) {
    const reopened = new TemporarySharing(database, user);
    try {
      assert.equal(status(reopened).stage, 'idle');
      assert.ok(status(reopened).activity.some(e => e.id === id && e.event === 'approved'));
      assert.equal(read(reopened.connect()), undefined);
      assert.throws(() => reopened.manage({ action: 'approve', id }, human));
    } finally { reopened.close(); }
  }
});

test('SDK response boundary cannot outlive approval, reroute a read or expose ordinary MCP', async t => {
  const { app, peer } = fixture(t);
  const { syntheticPeer } = require('./synthetic-peer.cjs');
  const id = approve(app, peer);
  let delay = false;
  const client = await syntheticPeer(peer, () => {
    if (delay) app.manage({ action: 'revoke', id }, human);
  });
  t.after(() => client.close());
  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), ['request_access', 'read_preference']);
  for (const call of [
    { name: 'read_preference', arguments: { field: 'work.project' } },
    { name: 'preferences_search' }, { name: 'preferences_mutate' },
  ]) {
    const response = await client.callTool(call);
    assert.equal(response.isError, true);
    assert.doesNotMatch(JSON.stringify(response), /Beacon|neighbor/);
  }
  assert.equal(status(app).activity.filter(e => e.event === 'denied' && e.id === id).length, 3);
  const read = () => client.callTool({ name: 'read_preference' });
  assert.equal((await read()).content[0].text, 'Beacon 27');
  delay = true;
  const blocked = await read();
  assert.equal(blocked.isError, true);
  assert.doesNotMatch(JSON.stringify(blocked), /Beacon|neighbor/);
  assert.equal(status(app).activity[0].event, 'withheld');
  delay = false;
  approve(app, peer);
  await client.close();
  assert.equal(status(app).stage, 'idle');
});

test('an Activity insert that cannot commit admits nothing and requires reapproval', t => {
  const { app, peer, writer } = fixture(t);
  approve(app, peer);
  // DELETE journal mode permits BEGIN IMMEDIATE and INSERT while another
  // reader holds a snapshot, but not the final upgrade to an exclusive lock.
  writer.exec('BEGIN');
  try {
    writer.get('SELECT count(*) FROM mcp_access_events');
    assert.equal(read(peer), undefined);
  } finally { writer.exec('ROLLBACK'); }
  const view = status(app);
  assert.equal(view.stage, 'idle');
  assert.equal(view.historyGap, true);
  assert.equal(view.activity.some(event => event.event === 'admitted'), false);
  assert.equal(read(peer), undefined);
  approve(app, peer);
  assert.equal(read(peer), 'Beacon 27');
});

const sample = 'Give two numbered steps and finish with a lighthouse example labeled Beacon 27.';
function supervised(t, now = Date.now) {
  const { db, user, writer } = fixture(t);
  const control = { deadline: () => Date.now() + 600_000, checkApproval() {}, revoked() {} };
  const app = new TemporarySharing(db, user, now, control);
  t.after(() => app.close());
  const save = text => writer.run("UPDATE user_preferences SET value=? WHERE id='mine'", [JSON.stringify(text)]);
  const peer = app.connect();
  function review() {
    save(sample);
    const code = peer.request();
    assert.match(code, /^[0-9A-F]{8}$/);
    const v = app.manage({ action: 'review', code }, human);
    assert.equal(v.value, sample);
    return v.id;
  }
  const allow = () => app.manage({ action: 'approve', id: review() }, human);
  return { app, peer, control, save, review, allow, writer };
}

test('supervised dashboard exposes only the reviewed fixture, with two distinct attributable denials', t => {
  const { app, peer, control, allow, save } = supervised(t);
  for (const value of ['Beacon 27', sample + ' ', 'private example']) {
    save(value);
    assert.equal(peer.request(), null);
  }
  const { id, expires } = allow();
  assert.ok(expires <= control.deadline());
  assert.equal(app.connect().checkWork(), false);
  const release = peer.prepareRead();
  assert.equal(release(value => assert.equal(value, sample)), true);
  assert.equal(release(assert.fail), false);
  assert.equal(peer.checkWork(), true);
  control.revoked = () => assert.equal(app.inspectRelay().stage, 'idle');
  app.manage({ action: 'revoke', id }, human);
  assert.equal(peer.checkWork(), false);
  assert.equal(read(peer), undefined);
  const view = app.inspectRelay();
  assert.deepEqual(view.activity.map(e => e.event).reverse(),
    ['approved', 'admitted', 'scope', 'revoked', 'preference-revoked']);
  assert.ok(view.activity.every(e => e.id === id));
  assert.ok(!JSON.stringify(view.activity).includes('Beacon'));
});

for (const loss of ['revoke', 'change', 'timeout', 'disconnect']) {
  test('supervised handoff refuses ' + loss + ' after admission', t => {
    const { app, peer, control, allow, save } = supervised(t);
    const { id } = allow();
    const release = peer.prepareRead();
    if (loss === 'change') save('other');
    if (loss === 'revoke') app.manage({ action: 'revoke', id }, human);
    if (loss === 'timeout') control.deadline = () => 0;
    if (loss === 'disconnect') peer.close();
    assert.equal(release(assert.fail), false);
    assert.equal(status(app).stage, 'idle');
    assert.equal(status(app).activity[0].event, 'withheld');
  });
}

test('a rejected supervisor check cannot commit approval and a storage failure is never revocation', t => {
  const { app, peer, control, review, writer } = supervised(t);
  const id = review();
  control.checkApproval = () => { throw Error('owner lost'); };
  assert.throws(() => app.manage({ action: 'approve', id }, human));
  writer.exec("CREATE TRIGGER no_record BEFORE INSERT ON mcp_access_events BEGIN SELECT RAISE(ABORT, 'offline'); END");
  assert.equal(peer.prepareRead()(assert.fail), false);
  assert.equal(app.inspectRelay().historyGap, true);
  assert.deepEqual(status(app).activity, []);
  assert.equal(peer.request(), null);
});

test('the supervised allowance and pairing cannot be reused even without the operator monitor', t => {
  const { app, peer, allow } = supervised(t);
  const { id } = allow();
  assert.equal(read(peer), sample);
  assert.equal(read(peer), undefined);
  assert.equal(status(app).activity[0].event, 'denied');
  app.manage({ action: 'revoke', id }, human);
  assert.equal(app.connect().request(), null);
});

test('supervised pairing lets the person correct a typo without renewing or granting access', t => {
  let now = Date.now();
  const { app, peer, save } = supervised(t, () => now);
  save(sample);
  const code = peer.request();
  const pending = status(app);
  const wrong = (code[0] === '0' ? '1' : '0') + code.slice(1);
  now += 30_000;
  assert.throws(() => app.manage({ action: 'review', code: 'INVALID!' }, human));
  assert.throws(() => app.manage({ action: 'review', code: wrong, extra: true }, human));
  const refusal = app.manage({ action: 'review', code: wrong }, human);
  assert.deepEqual(refusal, { ...pending, codeMismatch: true });
  assert.equal(refusal.stage, 'pending');
  assert.ok(!('code' in refusal) && !('value' in refusal) && !('field' in refusal));
  assert.deepEqual(refusal.activity, []);
  assert.deepEqual(status(app), pending);
  assert.throws(() => app.manage({ action: 'approve', id: pending.id }, human));
  const reviewed = app.manage({ action: 'review', code }, human);
  assert.equal(reviewed.stage, 'review');
  assert.equal(reviewed.id, pending.id);
  assert.equal(reviewed.expires, pending.expires);
  assert.equal(reviewed.value, sample);
  assert.ok(!reviewed.codeMismatch);
  assert.deepEqual(reviewed.activity, []);
});

test('supervised pairing refuses a corrected code after the original deadline', t => {
  let now = Date.now();
  const { app, peer, save } = supervised(t, () => now);
  save(sample);
  const code = peer.request();
  now += 59_000;
  const wrong = code === '00000000' ? 'FFFFFFFF' : '00000000';
  assert.equal(app.manage({ action: 'review', code: wrong }, human).codeMismatch, true);
  now += 1_000;
  assert.throws(() => app.manage({ action: 'review', code }, human));
  assert.throws(() => app.manage({ action: 'review', code: wrong }, human));
  assert.equal(status(app).stage, 'idle');
  assert.deepEqual(status(app).activity.map(e => e.event), ['expired']);
  assert.equal(peer.request(), null);
});

test('a failed revoke commit stops reads without claiming a recorded revocation', t => {
  const { app, peer, control, allow, writer } = supervised(t);
  const { id } = allow();
  let notified = false;
  control.revoked = () => { notified = true; };
  // In DELETE journal mode this reader allows the INSERT but prevents
  // the exclusive lock needed by COMMIT. Release it before the next read.
  writer.exec('BEGIN');
  try {
    writer.get('SELECT count(*) FROM mcp_access_events');
    assert.throws(() => app.manage({ action: 'revoke', id }, human),
      { name: 'StorageConflictError', kind: 'serialization' });
  } finally { writer.exec('ROLLBACK'); }
  assert.equal(notified, false);
  assert.equal(read(peer), undefined);
  const view = app.inspectRelay();
  assert.equal(view.stage, 'idle');
  assert.equal(view.historyGap, true);
  assert.deepEqual(view.activity.map(e => e.event), ['denied', 'approved']);
  assert.ok(view.activity.every(e => e.id === id));
  assert.equal(app.connect().request(), null);
});
