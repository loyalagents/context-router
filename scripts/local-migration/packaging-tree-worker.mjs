import * as fs from "node:fs";
import path from "node:path";
import { parentPort, workerData as initial } from "node:worker_threads";
import { createVerificationReader, digestInventory, encodeFields, normalizedRelative, readSizeFields, recordScan, recordStartup,
  scanSealInventory, scanStageEntries, sealFields } from "./packaging-tree.mjs";

// Avoid thread-pool round trips for each small file without blocking the
// smoke runner's event loop. The coordinator returns only a digest on rechecks.
const io = {
  realpath: fs.realpathSync.native,
  lstat: fs.lstatSync,
  readdir: fs.readdirSync,
  readlink: fs.readlinkSync,
  readFile: fs.readFileSync,
  chmod: fs.chmodSync,
};

// Use lstat throughout. An internal hardlink is fine unless its inode also
// appears in a mutable reference root. Never traverse a directory symlink.
function auditHardlinks(root, referenceRoots) {
  const stage = io.realpath(root);
  const suspicious = new Map();
  function visit(directory, staged) {
    for (const name of io.readdir(directory)) {
      const file = path.join(directory, name);
      const info = io.lstat(file);
      if (info.isDirectory()) visit(file, staged);
      else if (info.isFile()) {
        const key = `${info.dev}:${info.ino}`;
        if (staged) {
          if (info.nlink > 1) suspicious.set(key, normalizedRelative(stage, file));
        } else if (suspicious.has(key)) {
          throw new Error(`staged regular file ${suspicious.get(key)} is a hardlink to mutable source/store content`);
        }
      }
    }
  }
  visit(stage, true);
  if (!suspicious.size) return;
  for (const reference of referenceRoots) {
    let directory;
    try { directory = io.realpath(reference); }
    catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    visit(directory, false);
  }
}

function copyPayload(source, target, kind) {
  const options = { recursive: true, dereference: false, verbatimSymlinks: true };
  if (kind === "deployment") {
    // Even an empty directory or dangling link must not become a merge target.
    if (fs.lstatSync(target, { throwIfNoEntry: false })) {
      throw new Error("local UI deployment destination already exists");
    }
    options.force = false;
    options.errorOnExist = true;
  } else if (kind === "next") {
    options.filter = file => !["cache", "standalone"].includes(path.relative(source, file).split(path.sep)[0]);
  } else if (kind !== "tree") {
    throw new Error("unknown payload type");
  }
  fs.cpSync(source, target, options);
}

// Unlink needs writable parents on POSIX. Never chmod a file inode (it
// might be hardlinked outside the tree) or descend through a symbolic link.
function prepareRemoval(directory, identity) {
  const info = fs.lstatSync(directory);
  if (!info.isDirectory() || (identity && (info.dev !== identity.dev || info.ino !== identity.ino))) {
    throw new Error("cleanup directory changed identity");
  }
  if ((info.mode & 0o777) !== 0o700) fs.chmodSync(directory, 0o700);
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) prepareRemoval(path.join(directory, entry.name));
  }
}

// A prestarted worker has no stage path or plan until the next recheck.
const workerData = initial.operation !== "prestart" ? initial : await new Promise((resolve, reject) => {
  parentPort.once("messageerror", reject);
  parentPort.once("message", resolve);
});
const { operation, root, metadata, name, times } = workerData;
if (initial.operation === "prestart" && operation !== "verify" && operation !== "verify-scan") {
  throw new Error("invalid stage verification operation");
}
// Instrument lstat for every entry. Only streamed files interleave reads
// with hashing and need per-call timing instead of adjacent boundaries.
function timedStreamIo(totals) {
  // Keep each hot call site monomorphic, without rest arrays or dynamic keys.
  io.lstat = file => {
    const start = performance.now();
    const info = fs.lstatSync(file);
    totals.lstatMs += performance.now() - start;
    return info;
  };
  return {
    openSync(file, flags) {
      const start = performance.now();
      const fd = fs.openSync(file, flags);
      totals.openMs += performance.now() - start;
      return fd;
    },
    readSync(fd, buffer, offset, length) {
      const start = performance.now();
      const count = fs.readSync(fd, buffer, offset, length);
      totals.readSyncMs += performance.now() - start;
      return count;
    },
    closeSync(fd) {
      const start = performance.now();
      fs.closeSync(fd);
      totals.closeMs += performance.now() - start;
    },
  };
}

async function scan(stage, entries, stores) {
  const profile = times && {
    readMs: 0, hashMs: 0, sizes: new Float64Array(readSizeFields.length),
    io: { lstatMs: 0, openMs: 0, readSyncMs: 0, closeMs: 0, bufferedClockCalls: 0, avoidedClockCalls: 0, reusedViews: 0 },
  };
  if (operation === "verify" || operation === "verify-scan") {
    io.verification = createVerificationReader(fs, profile?.io, profile ? timedStreamIo(profile.io) : fs);
    recordStartup(times, name, workerData.launched);
  }
  const start = performance.now();
  const rows = await scanStageEntries(stage, entries, operation === "verify", io, stores, profile, operation === "verify-scan");
  if (times) recordScan(times, name, performance.now() - start, profile);
  return rows;
}

switch (operation) {
  case "audit":
    auditHardlinks(root, workerData.referenceRoots);
    parentPort.postMessage("checked");
    break;
  case "copy":
    copyPayload(root, workerData.target, workerData.kind);
    parentPort.postMessage("copied");
    break;
  case "prepare-removal":
    prepareRemoval(root, workerData);
    parentPort.postMessage("prepared");
    break;
  case "seal": {
    const { sealStage } = await import("./packaging-seal.mjs");
    parentPort.postMessage(await sealStage(root, metadata, io, stage => scanSealInventory(stage, io),
      (key, ms) => { if (times) times[sealFields.indexOf(key)] = ms; }));
    break;
  }
  case "verify": {
    const delivery = new Promise((resolve, reject) => {
      parentPort.once("messageerror", reject);
      parentPort.once("message", packets => {
        if (times) times.final[2] = performance.now() - times.final[2];
        resolve(packets);
      });
    });
    const [rows, packets] = await Promise.all([scan(root, workerData.rootEntries, workerData.stores), delivery]);
    parentPort.postMessage(digestInventory(rows, workerData.delegated, packets, times));
    break;
  }
  case "verify-scan": {
    const packet = encodeFields(await scan(root, [name], workerData.stores), times, name);
    parentPort.postMessage(packet, [packet.buffer]);
    break;
  }
  case "scan":
    parentPort.postMessage(await scan(root, [name], workerData.stores));
    break;
  default:
    throw new Error("unknown packaging worker operation");
}
