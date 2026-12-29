// Test-only. The parent retains the original pins across child death. Never
// discover a profile from a backup, adopt an existing directory or mint a
// replacement owner for an orphaned database.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import {
  SQLITE_SCHEMA,
  SQLITE_MCP_SCHEMA,
  SQLITE_MCP_EXPECTED_SCHEMA,
  SYNTHETIC_REMOVAL_EXPECTED_SCHEMA,
  normalizeSchemaSql,
} from '../../../dist/infrastructure/storage/sqlite/sqlite-schema.js';
import {
  privateRoot,
  assertRoot,
  admitFile,
  assertDatabase,
  regular,
  pin,
  samePin,
  syncDirectory,
} from '../../../dist/infrastructure/storage/sqlite/sqlite-files.js';

export function requireProof(ok) {
  if (!ok) throw Error('Synthetic recovery refused');
}
const profileTable = `CREATE TABLE recovery_profile (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), profile TEXT NOT NULL, operation TEXT
) STRICT`;
const leaseTable = `CREATE TABLE recovery_owner (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), binding TEXT NOT NULL, pid INTEGER,
  phase TEXT NOT NULL CHECK(phase IN ('original','pending','removed')),
  operation TEXT, seal TEXT,
  CHECK((phase='original')=(operation IS NULL)),
  CHECK(seal IS NULL OR phase='removed')
) STRICT`;
const dataId = 0x43523444,
  ownerId = 0x4352344c;
const database = 'database.sqlite',
  lease = 'lease.sqlite';
const one = (db, sql, ...args) => db.prepare(sql).get(...args);

// mode=rw also prevents a missing file from being created on restart.
function driver(file, readOnly = false, handles) {
  const db = new DatabaseSync(pathToFileURL(file).href + (readOnly ? '?mode=ro' : '?mode=rw'), {
    readOnly,
    timeout: 0,
    allowExtension: false,
  });
  // Configuration can fail and its cleanup can itself strand the handle.
  handles?.push(db);
  try {
    db.exec(
      'PRAGMA fullfsync=ON; PRAGMA trusted_schema=OFF; PRAGMA synchronous=EXTRA; PRAGMA temp_store=MEMORY',
    );
    requireProof(
      one(db, 'PRAGMA synchronous').synchronous === 3 &&
        one(db, 'PRAGMA fullfsync').fullfsync === 1 &&
        one(db, 'PRAGMA journal_mode').journal_mode === 'delete',
    );
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function initialize(dir, name, id, build) {
  const file = path.join(dir.path, name);
  fs.writeFileSync(file, '', { flag: 'wx', mode: 0o600 });
  const db = driver(file);
  try {
    db.exec(`BEGIN EXCLUSIVE; PRAGMA application_id=${id}; PRAGMA user_version=2`);
    build(db);
    db.exec('COMMIT');
  } finally {
    db.close();
  }
  syncDirectory(dir);
  return admitFile(dir, name);
}

function seed(db, p, value) {
  db.exec(SQLITE_SCHEMA + SQLITE_MCP_SCHEMA + profileTable);
  db.prepare('INSERT INTO local_metadata VALUES(1,?)').run(p.target);
  db.prepare('INSERT INTO recovery_profile VALUES(1,?,NULL)').run(p.profile);
  db.prepare("INSERT INTO users VALUES(?,'synthetic@example.test',1,1)").run(p.principal);
  for (const [id, slug, text] of [
    ['selected', 'response.format', value],
    ['neighbor', 'work.project', 'Ferry'],
  ]) {
    db.prepare(
      `INSERT INTO preference_definitions
      (id,namespace,slug,description,value_type,scope,owner_user_id,created_at,updated_at)
      VALUES (?, ?, ?, 'Fixture','STRING','GLOBAL',?,1,1)`,
    ).run(id, 'USER:' + p.principal, slug, p.principal);
    db.prepare(
      `INSERT INTO user_preferences
      (id,user_id,context_key,definition_id,value,last_actor_type,last_origin,created_at,updated_at)
      VALUES (?,?,'GLOBAL',?,?,'USER','GRAPHQL',1,1)`,
    ).run(id, p.principal, id, JSON.stringify(text));
    db.prepare(
      `INSERT INTO preference_audit_events
      (id,user_id,subject_slug,occurred_at,target_type,target_id,event_type,actor_type,origin,
       correlation_id,before_state,after_state,metadata)
      VALUES (?,?,?,1,'PREFERENCE',?,'PREFERENCE_SET','USER','GRAPHQL','fixture',?,?,?)`,
    ).run(id, p.principal, slug, id, ...Array(3).fill(JSON.stringify({ value: text })));
  }
}

const identityText = (p) => JSON.stringify([p.profile, p.target, p.principal]);
export function createProfile(name) {
  requireProof(name === 'Marina' || name === 'Rowan');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cr-4c-')));
  const base = privateRoot(root);
  const dir = (child) => privateRoot(path.join(root, child), true);
  const data = dir('data'),
    identity = dir('identity'),
    owner = dir('owner');
  const p = {
    root,
    profile: randomUUID(),
    principal: randomUUID(),
    target: randomBytes(32).toString('base64url'),
    data,
    identity,
    owner,
  };
  // Deliberately no human bearer or regular identity.json.
  const file = path.join(identity.path, 'fixture.json');
  fs.writeFileSync(file, identityText(p), { flag: 'wx', mode: 0o600, flush: true });
  p.identityPin = pin(regular(file));
  syncDirectory(identity);
  p.dataPin = initialize(data, database, dataId, (db) =>
    seed(db, p, name === 'Marina' ? 'Beacon 27' : 'Harbor 14'),
  );
  const binding = JSON.stringify(p);
  const leasePin = initialize(owner, lease, ownerId, (db) => {
    db.exec(leaseTable);
    db.prepare("INSERT INTO recovery_owner VALUES(1,?,NULL,'original',NULL,NULL)").run(binding);
  });
  syncDirectory(base);
  return { root, binding, leasePin };
}

function layout(db, id, expected) {
  const actual = db
    .prepare('SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL')
    .all()
    .map((row) => normalizeSchemaSql(row.sql))
    .sort();
  requireProof(
    one(db, 'PRAGMA application_id').application_id === id &&
      one(db, 'PRAGMA user_version').user_version === 2 &&
      JSON.stringify(actual) === JSON.stringify(expected.map(normalizeSchemaSql).sort()) &&
      one(db, 'PRAGMA integrity_check').integrity_check === 'ok' &&
      !one(db, 'PRAGMA foreign_key_check'),
  );
}

function pairing(p) {
  assertRoot(p.identity);
  const file = path.join(p.identity.path, 'fixture.json');
  requireProof(
    fs.readdirSync(p.identity.path).join() === 'fixture.json' &&
      samePin(regular(file), p.identityPin) &&
      fs.readFileSync(file, 'utf8') === identityText(p),
  );
  assertDatabase(p.data, p.dataPin);
}

// A pending intent can only be completed by the exact committed operation.
// Activity alone, a table name, or an absent preference proves nothing.
export function validate(db, p, state) {
  const removed = state.phase !== 'original';
  layout(db, dataId, [
    profileTable,
    ...(removed ? SYNTHETIC_REMOVAL_EXPECTED_SCHEMA : SQLITE_MCP_EXPECTED_SCHEMA),
  ]);
  const marker = one(db, 'SELECT * FROM recovery_profile');
  const neighbor = JSON.stringify({ value: 'Ferry' });
  requireProof(
    one(
      db,
      `SELECT 1 FROM preference_audit_events WHERE id='neighbor' AND user_id=?
      AND subject_slug='work.project' AND target_type='PREFERENCE' AND target_id='neighbor'
      AND event_type='PREFERENCE_SET' AND before_state=? AND after_state=? AND metadata=?`,
      p.principal,
      neighbor,
      neighbor,
      neighbor,
    ),
  );
  requireProof(
    marker?.profile === p.profile &&
      marker.operation === state.operation &&
      one(db, 'SELECT target_id FROM local_metadata')?.target_id === p.target &&
      one(db, 'SELECT count(*) n FROM users').n === 1 &&
      one(db, 'SELECT user_id FROM users').user_id === p.principal &&
      !one(db, 'SELECT 1 FROM local_mcp_clients') &&
      !one(db, 'SELECT 1 FROM permission_grants') &&
      !one(db, 'SELECT 1 FROM external_identities') &&
      one(db, 'SELECT count(*) n FROM user_preferences').n === (removed ? 1 : 2) &&
      one(
        db,
        `SELECT 1 FROM user_preferences p JOIN preference_definitions d ON p.definition_id=d.id
      WHERE p.user_id=? AND p.id='neighbor' AND d.slug='work.project' AND p.value='"Ferry"'`,
        p.principal,
      ),
  );
  if (!removed) return;
  requireProof(
    one(
      db,
      `SELECT 1 FROM synthetic_removals r JOIN preference_audit_events a ON a.id=r.audit_id
    WHERE r.principal=? AND r.definition='selected' AND r.preference='selected'
      AND a.user_id=r.principal AND a.target_id=r.preference AND a.target_type='PREFERENCE'
      AND a.subject_slug='response.format' AND a.event_type='PREFERENCE_DELETED'
      AND a.actor_type='USER' AND a.origin='WORKFLOW'`,
      p.principal,
    ) &&
      one(db, "SELECT count(*) n FROM preference_audit_events WHERE target_id='selected'").n === 2 &&
      one(
        db,
        `SELECT 1 FROM preference_audit_events WHERE id='selected' AND user_id=?
      AND event_type='PREFERENCE_SET' AND target_id='selected'`,
        p.principal,
      ) &&
      !one(
        db,
        `SELECT 1 FROM preference_audit_events WHERE target_id='selected'
      AND (before_state IS NOT NULL OR after_state IS NOT NULL OR metadata IS NOT NULL)`,
      ),
  );
}

function source(p, state, open) {
  pairing(p);
  admitFile(p.data);
  const db = open(path.join(p.data.path, database));
  try {
    db.exec('PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE');
    validate(db, p, state);
    db.exec('COMMIT');
    syncDirectory(p.data);
    pairing(p);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function reaped(pid) {
  if (pid === null) return;
  requireProof(Number.isSafeInteger(pid) && pid > 0);
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error.code === 'ESRCH') return;
  }
  requireProof(false);
}

// One retained SQLite EXCLUSIVE lock spans commits on both databases. The
// claimant clears its PID only after all source handles have actually closed.
export function owned({ binding, leasePin }, writable, work) {
  const p = JSON.parse(binding);
  requireProof(
    p.owner.path === path.join(p.root, 'owner') &&
      p.identity.path === path.join(p.root, 'identity') &&
      p.data.path === path.join(p.root, 'data'),
  );
  admitFile(p.owner, lease);
  const check = () => {
    assertDatabase(p.owner, leasePin, lease);
    pairing(p);
  };
  check();
  const db = driver(path.join(p.owner.path, lease));
  try {
    db.exec('PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE');
    layout(db, ownerId, [leaseTable]);
    const row = one(db, 'SELECT * FROM recovery_owner');
    requireProof(row?.binding === binding);
    reaped(row.pid);
    const update = (sql, ...args) => {
      check();
      requireProof(
        db.prepare('UPDATE recovery_owner SET ' + sql + ' WHERE singleton=1').run(...args).changes === 1,
      );
      if (db.isTransaction) db.exec('COMMIT');
      syncDirectory(p.owner);
      check();
    };
    update(writable ? 'pid=?,seal=NULL' : 'pid=?', process.pid);
    const state = () => {
      check();
      return one(db, 'SELECT phase,operation,seal FROM recovery_owner');
    };
    const handles = [];
    const open = (file, readOnly) => driver(file, readOnly, handles);
    try {
      return work({
        p,
        check,
        state,
        update,
        source() {
          requireProof(writable);
          return source(p, state(), open);
        },
        inspectCopy(file) {
          const copy = open(file, true);
          try {
            validate(copy, p, state());
          } finally {
            copy.close();
          }
        },
      });
    } finally {
      // A throwing close may strand a native handle. Preserve the PID
      // fence until a different process can prove this owner has exited.
      requireProof(handles.every((handle) => !handle.isOpen));
      update('pid=NULL');
    }
  } finally {
    db.close();
  }
}
