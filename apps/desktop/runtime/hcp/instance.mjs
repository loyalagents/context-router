// Outside the provider's strict directory inventory. No stale-owner recovery.
import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
function check(ok) {
  if (!ok) throw new Error("Unverified HCP instance");
}
const pin = (s) => [s.uid, s.dev, s.ino, s.mode];
const privateDir = (file) => {
  const s = fs.lstatSync(file);
  check(
    s.isDirectory() &&
      s.uid === process.getuid() &&
      (s.mode & 0o7777) === 0o700 &&
      file === fs.realpathSync(file),
  );
  return pin(s);
};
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
function write(file, data) {
  const fd = fs.openSync(file, "wx", 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(data));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  sync(path.dirname(file));
}
function read(file) {
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const s = fs.fstatSync(fd);
    check(
      s.isFile() &&
        s.uid === process.getuid() &&
        s.nlink === 1 &&
        (s.mode & 0o7777) === 0o600 &&
        s.size <= 4096,
    );
    return JSON.parse(fs.readFileSync(fd, "utf8"));
  } finally {
    fs.closeSync(fd);
  }
}
function valid(seal) {
  check(
    [seal.inventory, seal.identity].every(
      (x) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x),
    ),
  );
}
export function openInstance(root, mode, binding) {
  check(
    typeof binding?.offline === "boolean" &&
      /^[0-9a-f]{64}$/.test(binding.packageId),
  );
  check(["create", "open"].includes(mode) && root === path.resolve(root));
  if (mode === "create") {
    const parent = path.dirname(root);
    if (parent !== "/private/tmp") privateDir(parent);
    fs.mkdirSync(root, { mode: 0o700 });
    sync(parent);
  }
  const owner = privateDir(root),
    sandbox = path.join(root, "provider"),
    record = path.join(root, "instance.json"),
    active = path.join(root, "running");
  const generation = randomUUID();
  let seal,
    done = false;
  if (mode === "open") {
    const saved = read(record);
    check(
      saved.root === root &&
        saved.version === 2 &&
        isDeepStrictEqual(binding, saved.binding) &&
        isDeepStrictEqual(saved.owner, owner) &&
        isDeepStrictEqual(saved.provider, privateDir(sandbox)),
    );
    valid(saved.seal);
    seal = saved.seal;
  }
  write(active, { generation });
  const activePin = pin(fs.lstatSync(active));
  if (mode === "create") {
    fs.mkdirSync(sandbox, { mode: 0o700 });
    sync(root);
  }
  const provider = privateDir(sandbox);
  function assertOwned() {
    check(
      !done &&
        isDeepStrictEqual(owner, privateDir(root)) &&
        isDeepStrictEqual(provider, privateDir(sandbox)) &&
        read(active).generation === generation &&
        isDeepStrictEqual(activePin, pin(fs.lstatSync(active))),
    );
  }
  return {
    sandbox,
    seal,
    generation,
    assertOwned,
    publish(value) {
      assertOwned();
      check(!seal);
      valid(value);
      write(record, {
        root,
        version: 2,
        binding,
        owner,
        provider,
        seal: value,
      });
      seal = value;
    },
    finish() {
      assertOwned();
      check(seal);
      done = true;
      fs.unlinkSync(active);
      sync(root);
    },
  };
}
export class MissingPrerequisite extends Error {}
// Only a missing path component is recoverable. Never convert a changed
// digest, substituted link, permission error or an incomplete scan to absence.
function requireInstalledFile(file) {
  check(path.isAbsolute(file) && file === path.resolve(file));
  let current = "/";
  for (const part of file.slice(1).split("/")) {
    current = path.join(current, part);
    const entry = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!entry) throw new MissingPrerequisite();
    check(current === file ? entry.isFile() : entry.isDirectory());
  }
}
export function prerequisites(browser) {
  const openssl = "/opt/homebrew/Cellar/openssl@3/3.6.0/bin/openssl";
  requireInstalledFile(openssl);
  check(
    fs.realpathSync(openssl) === openssl &&
      createHash("sha256").update(fs.readFileSync(openssl)).digest("hex") ===
        "8c0bc1f74e9c6fb6667190b61fd84db2f1e7156d837b18d14aa6a2485cbfad72",
  );
  requireInstalledFile(browser);
  const root = path.resolve(browser, "../../.."),
    h = createHash("sha256");
  check(
    browser === fs.realpathSync(browser) &&
      browser.endsWith(
        "/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
      ),
  );
  for (const name of fs.readdirSync(root, { recursive: true }).sort()) {
    const f = path.join(root, name),
      s = fs.lstatSync(f);
    h.update(JSON.stringify([name, s.mode, s.size]));
    if (s.isFile()) h.update(fs.readFileSync(f));
    else if (s.isSymbolicLink()) h.update(fs.readlinkSync(f));
  }
  check(
    h.digest("hex") ===
      "81db1bac5465a43773ee697f834f9f2029dd609444bfaef29be56cfe0f43b957",
  );
  return openssl;
}
