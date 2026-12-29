import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import {
  assertRoot,
  privateRoot,
  regular,
  pin,
  samePin,
  syncDirectory,
} from '../../../dist/infrastructure/storage/sqlite/sqlite-files.js';
import { owned, requireProof } from './store.mjs';

const database = 'database.sqlite';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

// The source must be closed, including all native owners. Never open a raw
// descriptor on a live SQLite file (closing it can break POSIX locks).
function readClosed(root, expected) {
  function check() {
    assertRoot(root);
    requireProof(fs.readdirSync(root.path).join() === database && samePin(regular(file), expected));
  }
  const file = path.join(root.path, database);
  check();
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(fd);
    requireProof(samePin(before, expected) && before.size > 100 && before.size <= 8 * 1024 * 1024);
    const bytes = fs.readFileSync(fd);
    check();
    requireProof(bytes.length === before.size && fs.fstatSync(fd).ctimeMs === before.ctimeMs);
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}

function copy(p, kind, bytes) {
  const name = kind + '-' + randomUUID();
  const parent = privateRoot(p.root);
  const dir = path.join(p.root, name);
  fs.mkdirSync(dir, { mode: 0o700 });
  syncDirectory(parent);
  const root = privateRoot(dir);
  const file = path.join(dir, database);
  fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600, flush: true });
  syncDirectory(root);
  return { name, root, filePin: pin(regular(file)), digest: digest(bytes) };
}

function checkedBytes({ p, inspectCopy }, snapshot) {
  requireProof(
    /^snapshot-[a-f0-9-]{36}$|^stage-[a-f0-9-]{36}$/.test(snapshot.name) &&
      snapshot.root.path === path.join(p.root, snapshot.name),
  );
  const read = () => {
    const bytes = readClosed(snapshot.root, snapshot.filePin);
    requireProof(digest(bytes) === snapshot.digest);
    return bytes;
  };
  read();
  inspectCopy(path.join(snapshot.root.path, database));
  return read();
}

export function seal(profile, fault = () => {}) {
  return owned(profile, true, (owner) => {
    const { p, state, update } = owner;
    const current = state();
    requireProof(current.phase === 'removed');
    owner.source().close();
    const snapshot = copy(p, 'snapshot', readClosed(p.data, p.dataPin));
    checkedBytes(owner, snapshot);
    fault('before-publication');
    requireProof(
      digest(readClosed(p.data, p.dataPin)) === snapshot.digest &&
        digest(readClosed(snapshot.root, snapshot.filePin)) === snapshot.digest,
    );
    update('seal=?', JSON.stringify(snapshot));
    fault('published');
    return snapshot.name;
  });
}

export function verify(profile, name, afterCopy = () => {}) {
  return owned(profile, false, (owner) => {
    const { p, state } = owner;
    const current = state();
    requireProof(current.phase === 'removed' && current.seal);
    const snapshot = JSON.parse(current.seal);
    requireProof(snapshot.name === name && name.startsWith('snapshot-'));
    function eligible() {
      requireProof(
        state().seal === current.seal && digest(readClosed(p.data, p.dataPin)) === snapshot.digest,
      );
      return checkedBytes(owner, snapshot);
    }
    const stage = copy(p, 'stage', eligible());
    afterCopy(stage.root.path);
    requireProof(stage.digest === snapshot.digest);
    checkedBytes(owner, stage);
    eligible();
    return { verified: true };
  });
}
