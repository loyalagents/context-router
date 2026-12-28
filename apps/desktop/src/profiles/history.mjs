import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";

import {
  check,
  validText,
  openMemory,
  snapshot,
  saveMemory,
} from "./memory.mjs";

const uuid = (x) =>
  typeof x === "string" &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x);
function privatePath(file, dir = false) {
  const s = fs.lstatSync(file);
  check(
    file === fs.realpathSync(file) &&
      s.uid === process.getuid() &&
      (dir
        ? s.isDirectory() && (s.mode & 0o7777) === 0o700
        : s.isFile() &&
          (s.mode & 0o7777) === 0o600 &&
          s.nlink === 1 &&
          s.size < 8 * 1024 * 1024),
  );
  return [s.dev, s.ino];
}
function read(file) {
  const identity = privatePath(file);
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const s = fs.fstatSync(fd);
    check(equal([s.dev, s.ino], identity));
    const text = fs.readFileSync(fd, "utf8");
    const value = JSON.parse(text);
    check(JSON.stringify(value) === text);
    return value;
  } finally {
    fs.closeSync(fd);
  }
}
function sync(dir) {
  const fd = fs.openSync(
    dir,
    fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW,
  );
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
function create(file, value) {
  const fd = fs.openSync(file, "wx", 0o600);
  try {
    if (value !== null) fs.writeFileSync(fd, JSON.stringify(value));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  sync(path.dirname(file));
}

export const capacity = 4096;
export const closeReasons = [
  "transport",
  "frame",
  "duplicate",
  "limit",
  "order",
  "unavailable",
  "idle",
  "shutdown",
];
const endings = [
  "closed",
  "expired",
  "disconnected",
  "switched",
  "revoked",
  "changed",
  "deleted",
  "interrupted",
  "capacity",
];
const ending = (type) => endings.includes(type);
const held = new Set();
function verifyEvent(state, { permission, type, at, reason = null }) {
  check(uuid(permission) && Number.isSafeInteger(at) && at >= 0);
  check(
    reason === null ||
      (type === "disconnected" && closeReasons.includes(reason)),
  );
  if (type === "approved") {
    check(!state.active && !state.seen.has(permission));
    state.active = permission;
    state.seen.set(permission, type);
  } else if (ending(type)) {
    check(state.active === permission);
    state.active = null;
    state.seen.set(permission, type);
  } else if (type === "read" || type === "scope") {
    check(state.active === permission);
  } else {
    const prior = state.seen.get(permission);
    check(
      ["revoked", "changed", "deleted"].includes(prior) &&
        (type === "preference-" + prior || type === "work-" + prior),
    );
  }
}
function history(db) {
  const events = db
    .prepare("SELECT * FROM demo_activity ORDER BY seq LIMIT ?")
    .all(capacity + 1);
  check(events.length <= capacity);
  const state = { active: null, seen: new Map(), events: [] };
  for (const { seq, ...event } of events) {
    check(seq === state.events.length + 1);
    verifyEvent(state, event);
    state.events.push(event);
  }
  return state;
}
function record(s, event) {
  const n = s.state.events.length;
  check(n < capacity && (ending(event.type) || n < capacity - 1));
  verifyEvent(s.state, event);
  const { type, permission, at, reason = null } = event;
  s.db
    .prepare("INSERT INTO demo_activity VALUES (?,?,?,?,?)")
    .run(n + 1, permission, type, at, reason);
  s.state.events.push({ type, permission, at, reason });
}
function stopped(pid) {
  check(Number.isSafeInteger(pid) && pid > 0);
  try {
    process.kill(pid, 0);
  } catch (e) {
    if (e.code === "ESRCH") return;
    throw e;
  }
  throw Error("Profile owner still present");
}
function socketId(file) {
  const s = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!s) return null;
  check(s.isSocket() && s.uid === process.getuid() && s.nlink === 1);
  return [s.dev, s.ino];
}
// A rollback journal may exist after abrupt loss. Only SQLite may recover it.
// Reject super-journal references before SQLite can follow any other paths.
function inspectJournal(file) {
  privatePath(file);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const n = fs.fstatSync(fd).size;
    if (!n) return;
    check(n >= 8);
    const magic = Buffer.from("d9d505f920a163d7", "hex"),
      start = Buffer.alloc(8),
      end = Buffer.alloc(8);
    check(
      fs.readSync(fd, start, 0, 8, 0) === 8 &&
        fs.readSync(fd, end, 0, 8, n - 8) === 8,
    );
    check(
      (start.equals(magic) || start.equals(Buffer.alloc(8))) &&
        !end.equals(magic),
    );
  } finally {
    fs.closeSync(fd);
  }
}
function files(dir, opening) {
  for (const name of fs.readdirSync(dir)) {
    if (name === "profile.sqlite") continue;
    check(name === "profile.sqlite-journal");
    const file = path.join(dir, name);
    if (opening) inspectJournal(file);
    else privatePath(file);
  }
}

export function openProfiles(root, mode, catalog) {
  const initial = mode === "create",
    recovery = mode === "recover";
  check(
    (initial || recovery || mode === "open") &&
      root === path.resolve(root) &&
      !held.has(root) &&
      catalog.length > 0,
  );
  const ids = new Set(),
    labels = new Set();
  const profiles = catalog.map(({ id, label, preference, work }) => {
    check(
      typeof id === "string" &&
        /^[a-z][a-z0-9-]{0,31}$/.test(id) &&
        id !== "running" &&
        !ids.has(id),
    );
    check([label, preference, work].every(validText));
    const key = label.normalize("NFKC").toLowerCase();
    check(!labels.has(key));
    ids.add(id);
    labels.add(key);
    return Object.freeze({ id, label, preference, work });
  });
  const version = createHash("sha256")
    .update(JSON.stringify(profiles))
    .digest("hex");
  const home = path.dirname(root),
    endpoint = path.join(home, "endpoint");
  privatePath(home, true);
  const mkdir = (dir) => fs.mkdirSync(dir, { mode: 0o700 });
  if (initial) mkdir(root);
  const owner = privatePath(root, true),
    file = path.join(root, "registry.json"),
    lock = path.join(root, "running");
  const slots = new Map();
  const marker = { pid: process.pid, generation: randomUUID(), endpoint: null };
  let lockId,
    closed = false;
  const release = () => {
    if (closed) return;
    closed = true;
    for (const s of slots.values()) s.db.close();
    held.delete(root);
  };
  held.add(root);
  try {
    if (initial)
      create(file, { schema: 2, instance: randomUUID(), owner, version });
    const registry = read(file);
    check(
      uuid(registry.instance) &&
        equal(registry, {
          schema: 2,
          instance: registry.instance,
          owner,
          version,
        }),
    );
    const registryId = privatePath(file);
    marker.instance = registry.instance;
    function base() {
      check(
        !closed &&
          equal(owner, privatePath(root, true)) &&
          equal(registryId, privatePath(file)) &&
          equal(read(file), registry),
      );
    }
    function owned() {
      base();
      check(equal(lockId, privatePath(lock)) && equal(read(lock), marker));
    }
    const names = fs.readdirSync(root);
    check(
      names.every(
        (n) => ids.has(n) || n === "registry.json" || n === "running",
      ),
    );
    check(names.includes("running") === recovery);
    const prior = recovery ? read(lock) : null;
    const priorId = recovery ? privatePath(lock) : null;
    if (recovery) {
      // A crash before bind or after close may leave no socket to compare.
      // Validate the entire marker even then, before SQLite can recover a journal.
      check(
        prior &&
          uuid(prior.generation) &&
          equal(prior, {
            pid: prior.pid,
            generation: prior.generation,
            endpoint: prior.endpoint,
            instance: registry.instance,
          }),
      );
      const identity = prior.endpoint;
      check(
        identity === null ||
          (Array.isArray(identity) &&
            identity.length === 2 &&
            identity.every(Number.isSafeInteger) &&
            identity[0] >= 0 &&
            identity[1] > 0),
      );
      stopped(prior.pid);
    }
    function pinned(s) {
      check(
        equal(privatePath(s.dir, true), s.identity) &&
          equal(privatePath(s.file), s.pin),
      );
      files(s.dir, false);
    }
    // Acquire in registry order. Never raw-open a live SQLite file: closing
    // even an unrelated descriptor can drop this process's POSIX locks.
    for (const sample of profiles) {
      const dir = path.join(root, sample.id),
        data = path.join(dir, "profile.sqlite");
      if (initial) {
        mkdir(dir);
        create(data, null);
      }
      const identity = privatePath(dir, true),
        pin = privatePath(data);
      files(dir, true);
      const binding = JSON.stringify({
        instance: registry.instance,
        id: sample.id,
        identity,
        pin,
      });
      const db = openMemory(data, initial, sample, binding);
      const s = { dir, identity, pin, db, file: data, sample };
      slots.set(sample.id, s);
      pinned(s);
      s.state = history(db);
      check(recovery || !s.state.active);
      snapshot(db, sample);
      if (initial) sync(dir);
    }
    base();
    const sock = socketId(endpoint);
    if (recovery) {
      stopped(prior.pid);
      check(equal(priorId, privatePath(lock)) && equal(read(lock), prior));
      for (const s of slots.values()) pinned(s);
      if (sock) {
        check(equal(sock, prior.endpoint));
        // Preserve a stale socket only when it belongs to this exact dead owner.
        const retired = path.join(home, "retired-" + randomUUID());
        fs.renameSync(endpoint, retired);
        check(equal(sock, socketId(retired)));
      }
      for (const s of slots.values())
        if (s.state.active)
          record(s, {
            type: "interrupted",
            at: Date.now(),
            permission: s.state.active,
          });
    } else check(!sock);
    function replace() {
      const tmp = path.join(root, ".next-" + randomUUID());
      create(tmp, marker);
      fs.renameSync(tmp, lock);
      lockId = privatePath(lock);
      sync(root);
      owned();
    }
    if (recovery) replace();
    else {
      create(lock, marker);
      lockId = privatePath(lock);
      sync(root);
      owned();
    }
    function slot(id) {
      owned();
      const s = slots.get(id);
      check(s);
      pinned(s);
      return s;
    }
    return {
      profiles: profiles.map(({ id, label }) => ({ id, label })),
      bindEndpoint() {
        owned();
        const identity = socketId(endpoint);
        check(identity && !marker.endpoint);
        marker.endpoint = identity;
        replace();
      },
      check: (slotId) => {
        slot(slotId);
      },
      sample(id) {
        const s = slot(id);
        return snapshot(s.db, s.sample);
      },
      save(id, version, preference, policy, change) {
        const s = slot(id);
        check((change?.permission ?? null) === s.state.active);
        const value = saveMemory(
          s.db,
          s.sample,
          version,
          preference,
          policy,
          () => {
            if (change) record(s, change);
            slot(id);
          },
        );
        slot(id);
        return value;
      },
      remaining(id) {
        return capacity - slot(id).state.events.length;
      },
      history(id) {
        return structuredClone(slot(id).state.events);
      },
      // Read through the existing owner. A second SQLite connection would
      // conflict with the exclusive lock held for the whole session.
      verifyHistory(id, expected) {
        const s = slot(id);
        check(!s.db.isTransaction && equal(history(s.db).events, expected));
        slot(id);
      },
      append(id, event) {
        const s = slot(id);
        record(s, event);
        slot(id);
      },
      close() {
        if (closed) return;
        try {
          for (const id of ids) {
            const s = slot(id);
            // A failed SQLite commit may have rolled back the last event.
            // Only committed state decides which permission needs an ending.
            s.state = history(s.db);
            if (s.state.active)
              record(s, {
                type: "interrupted",
                permission: s.state.active,
                at: Date.now(),
              });
            // Read back the committed sequence before releasing the marker.
            check(equal(history(s.db).events, s.state.events));
          }
          owned();
          check(!socketId(endpoint));
          fs.unlinkSync(lock);
          sync(root);
        } finally {
          release();
        }
      },
      abandon: release,
    };
  } catch (error) {
    release();
    throw error;
  }
}
