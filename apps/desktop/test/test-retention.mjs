// Test-only. Callers pin fresh copies before launch and finish only after all
// assertions, normal child exits and evidence publication. No directory sweep.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const targets = new Map([
  ["profile", ["node", "node_modules"]],
  ["recovery", ["HCP Recovery Test.app"]],
  ["installed", ["previous.app", "Context Router.app"]],
  ["staging", ["web/node_modules", "desktop/node_modules"]],
]);

function requireSafe(ok) {
  if (!ok)
    throw Error(
      "Test artifact verification failed. Retain the run for inspection.",
    );
}

function identity(file, directory) {
  const s = fs.lstatSync(file);
  requireSafe(
    fs.realpathSync.native(file) === file &&
      s.uid === process.getuid() &&
      !(s.mode & 0o022) &&
      (directory ? s.isDirectory() : s.isFile() && s.nlink === 1),
  );
  return [s.dev, s.ino, s.mode].join("/");
}

function stamp(s) {
  return [s.dev, s.ino, s.mode, s.size, s.nlink, s.mtimeNs, s.ctimeNs].join(
    "/",
  );
}

// Walk the actual tree, never a path derived from a receipt. Verify the full
// set before unlinking any file. Unexpected children block recursive removal.
function inspect(base, relative, expected, device, entries, profile) {
  const file = path.join(base, relative);
  const s = fs.lstatSync(file, { bigint: true });
  requireSafe(s.uid === BigInt(process.getuid()) && s.dev === device);
  if (s.isDirectory()) {
    requireSafe(!(s.mode & 0o022n));
    const names = fs.readdirSync(file).sort();
    requireSafe(names.length > 0);
    for (const name of names) {
      inspect(
        base,
        path.join(relative, name),
        expected,
        device,
        entries,
        profile,
      );
    }
  } else if (!expected) {
    // Only newly deployed dependency staging can contain workspace hardlinks.
    // Snapshot the exact names and metadata before any scenario starts.
    if (s.isSymbolicLink()) {
      requireSafe(
        !path.isAbsolute(fs.readlinkSync(file)) &&
          fs.realpathSync.native(file).startsWith(base + path.sep),
      );
    } else requireSafe(s.isFile() && !(s.mode & 0o022n));
  } else {
    const record = expected.get(relative);
    requireSafe(record && s.nlink === 1n);
    if (s.isSymbolicLink()) {
      const target = fs.readlinkSync(file);
      requireSafe(
        !profile &&
          record.kind === "symlink" &&
          target === record.target &&
          !path.isAbsolute(target) &&
          fs.realpathSync(file).startsWith(base + path.sep),
      );
    } else {
      requireSafe(s.isFile() && !(s.mode & 0o022n) && record.kind === "file");
      requireSafe(record.size === undefined || record.size === Number(s.size));
      requireSafe(
        record.executable === undefined ||
          record.executable === !!(s.mode & 0o111n),
      );
      const fd = fs.openSync(
        file,
        fs.constants.O_RDONLY |
          fs.constants.O_NOFOLLOW |
          fs.constants.O_NONBLOCK,
      );
      try {
        requireSafe(stamp(fs.fstatSync(fd, { bigint: true })) === stamp(s));
        const hash = createHash("sha256");
        const buffer = Buffer.allocUnsafe(
          Math.min(1024 * 1024, Number(s.size)),
        );
        for (let left = Number(s.size); left > 0; ) {
          const count = fs.readSync(
            fd,
            buffer,
            0,
            Math.min(left, buffer.length),
          );
          requireSafe(count > 0);
          hash.update(buffer.subarray(0, count));
          left -= count;
        }
        requireSafe(hash.digest("hex") === record.sha256);
      } finally {
        fs.closeSync(fd);
      }
    }
    expected.delete(relative);
  }
  entries.push({
    file,
    directory: s.isDirectory(),
    id: stamp(s),
    inode: s.ino,
  });
}

export function trackTestRun(root, kind) {
  const allowed = targets.get(kind);
  const rootId = identity(root, true);
  const device = fs.lstatSync(root, { bigint: true }).dev;
  const keep = process.env.CR_KEEP_TEST_ARTIFACTS;
  requireSafe(allowed && (fs.lstatSync(root).mode & 0o777) === 0o700);
  requireSafe(keep === undefined || keep === "1");
  const pins = new Map();
  const parents = new Map();
  const deployed = [];
  const at = (name) => path.join(root, name);
  const checkRoot = () => requireSafe(identity(root, true) === rootId);
  function checkPins() {
    checkRoot();
    for (const name of allowed) {
      if (kind === "staging") {
        requireSafe(
          identity(path.dirname(at(name)), true) === parents.get(name),
        );
      }
      requireSafe(identity(at(name), name !== "node") === pins.get(name));
    }
  }
  function record(name, status, details) {
    checkRoot();
    fs.writeFileSync(
      at(name),
      JSON.stringify({ version: 1, status, ...details }) + "\n",
      {
        flag: "wx",
        mode: 0o600,
        flush: true,
      },
    );
    // Flush the new directory entry too. If this fails for the start record
    // we must stop before the first unlink.
    const directory = fs.openSync(
      root,
      fs.constants.O_RDONLY |
        fs.constants.O_DIRECTORY |
        fs.constants.O_NOFOLLOW,
    );
    try {
      fs.fsyncSync(directory);
    } finally {
      fs.closeSync(directory);
    }
  }
  let finished = false;
  return {
    pin(name, finalName = name) {
      checkRoot();
      requireSafe(
        !finished && allowed.includes(finalName) && !pins.has(finalName),
      );
      requireSafe(
        name === finalName ||
          (kind === "installed" &&
            name === "Context Router.app" &&
            finalName === "previous.app"),
      );
      pins.set(finalName, identity(at(name), name !== "node"));
      if (kind === "staging") {
        parents.set(name, identity(path.dirname(at(name)), true));
        inspect(at(name), "", null, device, deployed, false);
      }
    },
    finish(files, checkStopped) {
      requireSafe(!finished);
      finished = true;
      const removed = [];
      try {
        checkPins();
        checkStopped();
        for (const name of [
          "retention-started.json",
          "retention.json",
          "retention-failure.json",
        ]) {
          requireSafe(!fs.lstatSync(at(name), { throwIfNoEntry: false }));
        }
        if (keep) return record("retention.json", "kept", { removed });
        const entries = [];
        const expected = () => {
          const map = new Map(files.map((f) => [f.path, f]));
          requireSafe(map.size === files.length);
          return map;
        };
        if (kind === "staging") {
          for (const name of allowed)
            inspect(at(name), "", null, device, entries, false);
          requireSafe(entries.length === deployed.length);
          const seen = new Set();
          for (const [i, entry] of entries.entries()) {
            requireSafe(
              entry.file === deployed[i].file && entry.id === deployed[i].id,
            );
            requireSafe(!seen.has(entry.inode));
            seen.add(entry.inode);
          }
        } else if (kind === "profile") {
          const map = expected();
          for (const name of allowed)
            inspect(root, name, map, device, entries, true);
          requireSafe(map.size === 0);
        } else {
          for (const name of allowed) {
            const map = expected();
            inspect(at(name), "", map, device, entries, false);
            requireSafe(map.size === 0);
          }
        }
        checkStopped();
        checkPins();
        record("retention-started.json", "started", { targets: allowed });
        // The sync can take time. Recheck the whole set before any removal.
        checkStopped();
        checkPins();
        for (const { file, id } of entries) {
          requireSafe(stamp(fs.lstatSync(file, { bigint: true })) === id);
        }
        // Postorder, with no recursive delete or force. A new unverified file
        // cannot be swept into a directory removal.
        for (const { file, directory, id, inode } of entries) {
          const parent = path.dirname(file);
          requireSafe(fs.realpathSync.native(parent) === parent);
          const s = fs.lstatSync(file, { bigint: true });
          requireSafe(
            directory
              ? s.isDirectory() && s.dev === device && s.ino === inode
              : stamp(s) === id,
          );
          if (directory) fs.rmdirSync(file);
          else fs.unlinkSync(file);
          const name = path.relative(root, file);
          if (pins.has(name)) removed.push(name);
        }
        record("retention.json", "compact", { removed });
      } catch (error) {
        try {
          record("retention-failure.json", "incomplete", { removed });
        } catch (recordError) {
          throw new AggregateError(
            [error, recordError],
            "Test retention failed and the failure record could not be saved",
            { cause: error },
          );
        }
        throw error;
      }
    },
  };
}
