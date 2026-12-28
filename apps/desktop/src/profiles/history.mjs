import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";

function check(ok) {
  if (!ok) throw Error("Profile store unavailable");
}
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
          s.size < 1024 * 1024),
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
    fs.writeFileSync(fd, JSON.stringify(value));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  sync(path.dirname(file));
}

function verifyHistory(events) {
  check(Array.isArray(events) && events.length <= 4096);
  const seen = new Map();
  for (const { type, permission, at, ...extra } of events) {
    check(
      !Object.keys(extra).length &&
        uuid(permission) &&
        Number.isSafeInteger(at) &&
        at >= 0,
    );
    if (type === "approved") {
      check(!seen.has(permission));
      seen.set(permission, "approved");
    } else if (type === "work-revoked" || type === "preference-revoked") {
      check(seen.get(permission) === "revoked");
    } else {
      check(seen.get(permission) === "approved");
      if (
        ["closed", "expired", "disconnected", "switched", "revoked"].includes(
          type,
        )
      )
        seen.set(permission, type);
      else check(["scope", "read"].includes(type));
    }
  }
}
// A crash or partial write retains the root for inspection. Never infer a
// previous session's authority from Activity, or automatically remove a lock.
export function openProfiles(root, mode, catalog) {
  check(
    ["create", "open"].includes(mode) &&
      root === path.resolve(root) &&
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
    check(
      [label, preference, work].every(
        (s) => typeof s === "string" && s.length > 0 && s.length <= 300,
      ),
    );
    const key = label.normalize("NFKC").trim().toLowerCase();
    check(key.length && !labels.has(key));
    labels.add(key);
    ids.add(id);
    return Object.freeze({ id, label, preference, work });
  });
  const version = createHash("sha256")
    .update(JSON.stringify(profiles))
    .digest("hex");
  const initial = mode === "create";
  privatePath(path.dirname(root), true);
  const mkdir = (dir) => fs.mkdirSync(dir, { mode: 0o700 });
  if (initial) mkdir(root);
  const owner = privatePath(root, true);
  const file = path.join(root, "registry.json"),
    lock = path.join(root, "running");
  if (initial) create(file, { instance: randomUUID(), owner, version });
  const registry = read(file);
  check(
    uuid(registry.instance) &&
      equal(registry, { instance: registry.instance, owner, version }),
  );
  const generation = randomUUID();
  create(lock, { generation });
  const lockId = privatePath(lock);
  let closed = false;
  function owned() {
    check(
      !closed &&
        equal(owner, privatePath(root, true)) &&
        equal(read(file), registry) &&
        equal(lockId, privatePath(lock)) &&
        equal(read(lock), { generation }),
    );
  }
  const slots = new Map();
  for (const sample of profiles) {
    const dir = path.join(root, sample.id),
      log = path.join(dir, "activity.json");
    if (initial) mkdir(dir);
    const identity = privatePath(dir, true);
    const binding = { instance: registry.instance, id: sample.id, identity };
    if (initial) create(log, { binding, events: [] });
    const record = read(log);
    check(equal(record, { binding, events: record.events }));
    verifyHistory(record.events);
    slots.set(sample.id, { dir, log, record, sample, pin: privatePath(log) });
  }
  sync(root);
  function slot(id) {
    owned();
    const s = slots.get(id);
    check(
      s &&
        equal(privatePath(s.dir, true), s.record.binding.identity) &&
        equal(privatePath(s.log), s.pin) &&
        equal(read(s.log), s.record),
    );
    return s;
  }
  return {
    profiles: profiles.map(({ id, label }) => ({ id, label })),
    check(id) {
      slot(id);
    },
    sample(id) {
      return slot(id).sample;
    },
    history(id) {
      return structuredClone(slot(id).record.events);
    },
    append(id, event) {
      const s = slot(id),
        next = {
          binding: s.record.binding,
          events: [...s.record.events, event],
        };
      verifyHistory(next.events);
      const tmp = path.join(s.dir, "next.json");
      create(tmp, next);
      slot(id);
      fs.renameSync(tmp, s.log);
      sync(s.dir);
      s.pin = privatePath(s.log);
      s.record = next;
      slot(id);
    },
    close() {
      for (const id of ids) slot(id);
      closed = true;
      fs.unlinkSync(lock);
      sync(root);
    },
  };
}
