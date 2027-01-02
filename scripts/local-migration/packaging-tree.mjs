import { createHash, hash } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import { claimStoreEntries } from "./store-entries.mjs";
import { isDigest, recordWorkerTime, waitForDigest, waitForWorkerResult } from "./digest-worker.mjs";

export function sha256(value) {
  return hash("sha256", value, "hex");
}

export function pathIsWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

export function normalizedRelative(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative ? relative.split(path.sep).join("/") : ".";
}

function normalizedMode(info) {
  return info.mode & 0o777;
}

function compareRows(left, right) {
  return left.path < right.path ? -1 : left.path > right.path ? 1 : 0;
}

function validateListing(root, rootReal, rootEntries) {
  if (rootEntries && rootReal !== root) throw new Error("stage root changed during verification");
  if (rootEntries?.some(name => !name || name === "." || name === ".." || path.basename(name) !== name)) {
    throw new Error("invalid stage root entry");
  }
}

function fileRow(rowPath, info, digest) {
  return { path: rowPath, type: "file", mode: normalizedMode(info), size: info.size, sha256: digest };
}

function linkTarget(root, absolute, rowPath, target) {
  const directory = path.dirname(absolute);
  const lexicalTarget = path.resolve(directory, target);
  if (path.isAbsolute(target) || !pathIsWithin(root, lexicalTarget)) {
    throw new Error(`stage symlink escapes the stage: ${rowPath}`);
  }
  return normalizedRelative(directory, lexicalTarget);
}

function linkError(error, rowPath) {
  if (error.code === "ENOENT") return new Error(`dangling stage symlink: ${rowPath}`);
  if (error.code === "ELOOP") return new Error(`ambiguous stage symlink cycle: ${rowPath}`);
  return error;
}

function checkedLink(root, rowPath, resolved, target) {
  if (!pathIsWithin(root, resolved)) throw new Error(`stage symlink escapes the stage: ${rowPath}`);
  return target;
}

function workerLink(root, absolute, rowPath, io) {
  const target = linkTarget(root, absolute, rowPath, io.readlink(absolute));
  let resolved;
  try { resolved = io.realpath(absolute); }
  catch (error) { throw linkError(error, rowPath); }
  return checkedLink(root, rowPath, resolved, target);
}

async function linkRow(root, absolute, rowPath, info, io, stopped) {
  const literal = await io.readlink(absolute);
  if (stopped()) return;
  const target = linkTarget(root, absolute, rowPath, literal);
  let resolved;
  try { resolved = await io.realpath(absolute); }
  catch (error) { throw linkError(error, rowPath); }
  if (stopped()) return;
  return { path: rowPath, type: "symlink", mode: normalizedMode(info),
    target: checkedLink(root, rowPath, resolved, target) };
}

const storeParts = payload => [payload, "node_modules", ".pnpm"];

async function stageStoreQueue(stage, payload) {
  const ancestors = [];
  let directory = stage;
  for (const part of storeParts(payload)) {
    directory = path.join(directory, part);
    const info = await fs.lstat(directory).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    // Keep symlinks, unusual layouts and small fixtures on the full normal walk.
    if (!info?.isDirectory()) return;
    ancestors.push({ dev: info.dev, ino: info.ino });
  }
  // Fresh for every recheck. Worker data copies the listing but shares the cursor.
  const entries = (await fs.readdir(directory)).sort();
  if (entries.length < 7) return;
  const cursor = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
  return { payload, ancestors, entries, cursor };
}

function checkedStore(root, store, io) {
  let directory = root;
  for (const [i, part] of storeParts(store.payload).entries()) {
    directory = path.join(directory, part);
    const info = io.lstat(directory);
    const expected = store.ancestors[i];
    if (!info.isDirectory() || info.dev !== expected.dev || info.ino !== expected.ino) {
      throw new Error("stage store changed during verification");
    }
  }
  return directory;
}

const smallLimit = 64 * 1024;
const mediumLimit = 4 * 1024 * 1024;
export const readSizeFields = ["small", "medium", "large"].flatMap(tier =>
  [tier + "Files", tier + "Bytes", tier + "ReadMs"]);

// Only a verification worker uses this reader. Hash the returned view
// synchronously before the next call overwrites this worker's scratch bytes.
export function createVerificationReader(io, totals, streamed = io) {
  // Views describe lengths, never file identities. The same scratch bytes
  // are overwritten and checked through EOF before each synchronous hash.
  const views = new Array(4097);
  const small = Buffer.alloc(smallLimit + 1);
  let medium, chunk;
  const flags = io.constants.O_RDONLY | io.constants.O_NOFOLLOW | io.constants.O_NONBLOCK;
  function read(file, size) {
    if (!Number.isSafeInteger(size) || size < 0 || size > mediumLimit) throw new Error("invalid staged file size");
    const scratch = size <= smallLimit ? small : (medium ??= Buffer.alloc(mediumLimit + 1));
    // Four adjacent clock boundaries cover open, the whole read loop and
    // close. Streamed files still time individual reads around hash updates.
    const start = totals && performance.now();
    const fd = io.openSync(file, flags);
    let opened, readEnd, reads = 0;
    try {
      if (totals) opened = performance.now();
      // Accept short reads, but require EOF exactly at the size we observed.
      // The extra byte catches growth, even for an originally empty file.
      let offset = 0;
      while (offset <= size) {
        const count = io.readSync(fd, scratch, offset, size + 1 - offset);
        reads++;
        if (count === 0) break;
        offset += count;
      }
      if (offset !== size) throw new Error("staged file size changed");
      if (totals) readEnd = performance.now();
    } finally {
      io.closeSync(fd);
    }
    if (totals) {
      totals.closeMs += performance.now() - readEnd;
      totals.openMs += opened - start;
      totals.readSyncMs += readEnd - opened;
      totals.bufferedClockCalls += 4;
      totals.avoidedClockCalls += 2 * reads;
    }
    if (size >= views.length) return scratch.subarray(0, size);
    if (views[size]) {
      if (totals) totals.reusedViews++;
      return views[size];
    }
    views[size] = scratch.subarray(0, size);
    return views[size];
  }

  function hashLarge(file, size, timed = false) {
    if (!Number.isSafeInteger(size) || size <= mediumLimit) throw new Error("invalid staged file size");
    chunk ??= Buffer.alloc(1024 * 1024);
    let start = timed && performance.now();
    const hasher = createHash("sha256");
    let hashMs = timed ? performance.now() - start : 0;
    const fd = streamed.openSync(file, flags);
    try {
      let remaining = size;
      while (remaining > 0) {
        const count = streamed.readSync(fd, chunk, 0, Math.min(remaining, chunk.length));
        if (count === 0) throw new Error("staged file size changed");
        if (timed) start = performance.now();
        hasher.update(count === chunk.length ? chunk : chunk.subarray(0, count));
        if (timed) hashMs += performance.now() - start;
        remaining -= count;
      }
      if (streamed.readSync(fd, chunk, 0, 1) !== 0) throw new Error("staged file size changed");
    } finally {
      streamed.closeSync(fd);
    }
    if (timed) start = performance.now();
    const digest = hasher.digest("hex");
    if (timed) hashMs += performance.now() - start;
    return { digest, hashMs };
  }
  return { read, hashLarge };
}

// A realpath-checked stage and readdir supply normalized POSIX parents and
// single names. Keep the general join for other inputs, including injected I/O.
function canonicalParent(directory) {
  return path.sep === "/" && directory.startsWith("/") && !directory.endsWith("/") &&
    path.normalize(directory) === directory;
}

export function verificationChildren(directory, canonical = canonicalParent(directory)) {
  if (!canonical) return name => path.join(directory, name);
  const prefix = directory + "/";
  return name => name && name !== "." && name !== ".." && !name.includes("/")
    ? prefix + name : path.join(directory, name);
}

// Rechecks already run in workers with synchronous I/O. Process regular files
// directly without yielding through an async generator at every directory level.
export async function scanStageEntries(root, rootEntries, includeRoot, io, stores = [], profile, compact = false) {
  validateListing(root, io.realpath(root), rootEntries);
  const shared = new Map(stores.map(store => [storeParts(store.payload).join("/"), store]));
  const rows = [];
  // The realpath-checked root and single-component directory entries preserve
  // normalization at every level. The independent reference walk stays async.
  const canonical = io.verification && canonicalParent(root);
  function visit(directory, prefix, entries) {
    const childPath = canonical && verificationChildren(directory, canonical);
    for (const name of entries) {
      const absolute = childPath ? childPath(name) : path.join(directory, name);
      const rowPath = prefix + name;
      const info = io.lstat(absolute);
      if (info.isFile()) {
        const start = profile && performance.now();
        let digest, elapsed;
        if (io.verification && info.size > mediumLimit) {
          const large = io.verification.hashLarge(absolute, info.size, !!profile);
          digest = large.digest;
          if (profile) elapsed = performance.now() - start - large.hashMs;
        } else {
          const content = io.verification ? io.verification.read(absolute, info.size) : io.readFile(absolute);
          if (profile) elapsed = performance.now() - start;
          digest = sha256(content);
        }
        if (compact) rows.push(rowPath, normalizedMode(info), info.size, digest);
        else rows.push(fileRow(rowPath, info, digest));
        if (profile) {
          profile.readMs += elapsed;
          profile.hashMs += performance.now() - start - elapsed;
          if (profile.sizes) {
            const bucket = info.size <= smallLimit ? 0 : info.size <= mediumLimit ? 3 : 6;
            profile.sizes[bucket]++;
            profile.sizes[bucket + 1] += info.size;
            profile.sizes[bucket + 2] += elapsed;
          }
        }
      } else if (info.isDirectory()) {
        if (compact) rows.push(rowPath, normalizedMode(info), null);
        else rows.push({ path: rowPath, type: "directory", mode: normalizedMode(info) });
        // Keep the store directory row here. All scanners share its children.
        if (shared.has(rowPath)) continue;
        visit(absolute, rowPath + "/", io.readdir(absolute).sort());
      } else if (info.isSymbolicLink()) {
        const target = workerLink(root, absolute, rowPath, io);
        if (compact) rows.push(rowPath, normalizedMode(info), target);
        else rows.push({ path: rowPath, type: "symlink", mode: normalizedMode(info), target });
      } else {
        throw new Error(`unsupported staged entry type: ${rowPath}`);
      }
    }
  }
  const info = io.lstat(root);
  if (!info.isDirectory()) throw new Error("stage root must be a directory");
  if (includeRoot) {
    if (compact) rows.push(".", normalizedMode(info), null);
    else rows.push({ path: ".", type: "directory", mode: normalizedMode(info) });
  }
  for (const store of stores) checkedStore(root, store, io);
  visit(root, "", rootEntries);
  // Each scanner advances to the next listing as soon as all entries have
  // been claimed. There is no barrier between the two dependency trees.
  for (const [prefix, store] of shared) {
    const directory = checkedStore(root, store, io);
    visit(directory, prefix + "/", claimStoreEntries(store.entries, store.cursor));
  }
  for (const store of stores) checkedStore(root, store, io);
  return rows;
}

// A seal inventory excludes the root row. Both passes list the tree afresh,
// including a new store queue, with the permission changes strictly between.
export function scanSealInventory(root, io) {
  return parallelStageRows(root, scanInWorker, (stage, entries, stores) =>
    scanStageEntries(stage, entries, false, io, stores));
}

export async function walkTree(root, { includeRoot = false, io = fs, rootEntries } = {}) {
  const { realpath, lstat, readdir, readFile } = io;
  const rootReal = await realpath(root);
  validateListing(root, rootReal, rootEntries);
  const rows = [];
  let stopped = false;
  async function* visit(absolute, relative) {
    if (stopped) return;
    const info = await lstat(absolute);
    if (stopped) return;
    const rowPath = relative || ".";
    if (!relative && !info.isDirectory()) throw new Error("stage root must be a directory");
    if (info.isDirectory()) {
      if (relative || includeRoot) {
        rows.push({ path: rowPath, type: "directory", mode: normalizedMode(info) });
      }
      // Parallel scans share one root listing. Keep absolute and relative link
      // checks anchored to the entire stage, even across different payloads.
      const names = !relative && rootEntries ? rootEntries : (await readdir(absolute)).sort();
      for (const name of names) {
        if (stopped) return;
        yield* visit(path.join(absolute, name), relative ? `${relative}/${name}` : name);
      }
      return;
    }
    if (info.isFile()) {
      yield { absolute, rowPath, info };
      return;
    }
    if (info.isSymbolicLink()) {
      const link = await linkRow(rootReal, absolute, rowPath, info, io, () => stopped);
      if (link) rows.push(link);
      return;
    }
    throw new Error(`unsupported staged entry type: ${rowPath}`);
  }
  const iterator = visit(rootReal, "");
  // Prefetch only the next file's metadata. Content reads and hashes stay serial,
  // and a later metadata error cannot overtake an earlier DFS content error.
  const next = () => iterator.next().then(
    (result) => ({ result }),
    (error) => ({ failed: true, error }),
  );
  let pending;
  let failed = false;
  let failure;
  try {
    pending = next();
    while (true) {
      const entry = await pending;
      pending = null;
      if (entry.failed) throw entry.error;
      if (entry.result.done) break;
      const { absolute, rowPath, info } = entry.result.value;
      pending = next();
      const content = await readFile(absolute);
      rows.push(fileRow(rowPath, info, sha256(content)));
    }
  } catch (error) {
    failed = true;
    failure = error;
  } finally {
    // Finish in-flight metadata before callers remove or reseal the tree.
    // Unexpected iterator cleanup failures must not mask the primary error.
    stopped = true;
    try { await pending; }
    catch (error) { if (!failed) { failed = true; failure = error; } }
    try { await iterator.return(); }
    catch (error) { if (!failed) { failed = true; failure = error; } }
  }
  if (failed) throw failure;
  return rows.sort(compareRows);
}

// Reference digest for the seal. Rechecks must match these exact sorted bytes.
export async function stageTreeDigest(root, io) {
  const rows = await walkTree(root, { includeRoot: true, io });
  return sha256(JSON.stringify(rows));
}

function startWorker(workerData) {
  return new Worker(new URL("./packaging-tree-worker.mjs", import.meta.url), {
    workerData, env: {}, execArgv: [],
  });
}

// Overlap module startup only. Each worker is used once and receives the
// current plan from verifyPlan, including newly allocated store cursors.
export function verificationBatch(create = startWorker) {
  const idle = [];
  function warm() {
    if (idle.length) throw new Error("previous verification batch still pending");
    const count = availableParallelism() >= 4 ? 4 : 3;
    for (let i = 0; i < count; i++) {
      const worker = create({ operation: "prestart" });
      let failure, stopping = false, exited = false;
      const fail = error => { failure ??= error; };
      const unexpected = () => fail(new Error("unexpected idle verification result"));
      worker.on("error", fail);
      worker.on("messageerror", unexpected);
      worker.on("message", unexpected);
      const closed = new Promise(resolve => worker.once("exit", () => {
        exited = true;
        if (!stopping) fail(new Error("idle verification worker exited"));
        resolve();
      }));
      idle.push({
        take(data) {
          if (failure) throw failure;
          worker.postMessage(data);
          // From here waitForWorkerResult owns all errors, messages and exit.
          worker.off("message", unexpected);
          worker.off("messageerror", unexpected);
          worker.off("error", fail);
          stopping = true;
          return worker;
        },
        async close() {
          stopping = true;
          if (!exited) await worker.terminate();
          await closed;
          if (failure) throw failure;
        },
      });
    }
  }
  function take(data) {
    if (!idle.length) return create(data);
    const worker = idle[0].take(data);
    idle.shift();
    return worker;
  }
  async function close() {
    const results = await Promise.allSettled(idle.splice(0).map(entry => entry.close()));
    const failure = results.find(result => result.status === "rejected");
    if (failure) throw failure.reason;
  }
  return { warm, take, close };
}

export async function assertNoSharedRegularFiles(root, referenceRoots, { signal, recordWorker } = {}) {
  signal?.throwIfAborted();
  const start = performance.now();
  const worker = startWorker({ operation: "audit", root, referenceRoots });
  await waitForWorkerResult(worker, "hardlink audit", result => result === "checked", signal);
  recordWorkerTime(recordWorker, "auditMs", performance.now() - start);
}

export function copyPayloadInWorker(root, target, kind = "tree") {
  const worker = startWorker({ operation: "copy", root, target, kind });
  return waitForWorkerResult(worker, "payload copy", value => value === "copied");
}

export function prepareRemovalInWorker(root, { dev, ino }) {
  const worker = startWorker({ operation: "prepare-removal", root, dev, ino });
  return waitForWorkerResult(worker, "directory preparation", value => value === "prepared");
}

export const sealFields = Object.freeze(["validateMs", "permissionsMs", "inventoryMs", "manifestMs", "digestMs"]);

export async function sealInWorker(root, metadata, recordWorker) {
  const times = recordWorker && new Float64Array(new SharedArrayBuffer(sealFields.length * Float64Array.BYTES_PER_ELEMENT));
  const worker = startWorker({ operation: "seal", root, metadata, times });
  const sealed = await waitForWorkerResult(worker, "stage seal", value =>
    Array.isArray(value?.manifest?.inventory) && isDigest(value.manifestSha256) && isDigest(value.stageTreeSha256));
  if (times) sealFields.forEach((key, index) => recordWorkerTime(recordWorker, key, times[index]));
  return sealed;
}

function scanInWorker(root, name, stores) {
  const worker = startWorker({ operation: "scan", root, name, stores });
  return waitForWorkerResult(worker, "stage inventory", rows =>
    Array.isArray(rows) && rows.length > 0 && rows[0]?.path === name);
}

// The coordinator owns the root, manifest and all undelegated entries.
// Only verification can delegate web to a fourth scanner sharing the same
// fresh store cursors. Sort globally: backend.txt can sort
// between backend and backend/a. No results are reused across checks.
async function stagePlan(root, shareStores, parallelism = 3) {
  const stage = await fs.realpath(root);
  const names = (await fs.readdir(stage)).sort();
  const delegated = names.filter(name => name === "backend" || name === "local-ui");
  const stores = [];
  if (shareStores) for (const payload of delegated) {
    const store = await stageStoreQueue(stage, payload);
    if (store) stores.push(store);
  }
  if (parallelism >= 4 && stores.length && delegated.length === 2 && names.includes("web")) delegated.push("web");
  const rootEntries = names.filter(name => !delegated.includes(name));
  return { stage, stores, delegated, rootEntries };
}

async function parallelStageRows(root, scan, scanRemaining, times, parallelism) {
  const { stage, stores, delegated, rootEntries } = await stagePlan(root, scanRemaining, parallelism);
  // A synchronous Worker constructor failure must still drain its siblings.
  const results = await Promise.allSettled([
    ...delegated.map(async name => scan(stage, name, stores, times)),
    Promise.resolve().then(() => scanRemaining
      ? scanRemaining(stage, rootEntries, stores)
      : walkTree(stage, { includeRoot: true, rootEntries })),
  ]);
  const failure = results.find(result => result.status === "rejected");
  if (failure) throw failure.reason;
  return sortRows(results.flatMap(result => result.value), times);
}

function sortRows(rows, times) {
  const start = times && performance.now();
  rows.sort(compareRows);
  if (times) times.final[0] = performance.now() - start;
  return rows;
}

export async function parallelStageDigest(root, scan = scanInWorker, scanRemaining, times, parallelism) {
  const rows = await parallelStageRows(root, scan, scanRemaining, times, parallelism);
  return digestRows(rows, times);
}

function digestRows(rows, times) {
  const start = times && performance.now();
  const digest = sha256(JSON.stringify(rows));
  if (times) times.final[1] = performance.now() - start;
  return digest;
}

export const verifyFields = ["readMs", "hashMs", "sortMs", "transferMs", "finalDigestMs"];
export const fileIoFields = ["lstatMs", "openMs", "readSyncMs", "closeMs"];
const costCounters = ["bufferedClockCalls", "avoidedClockCalls", "reusedViews"];
export const overheadFields = [...costCounters, "estimatedClockUs"];
const scannerIoFields = [...fileIoFields, ...costCounters];
export const transportFields = ["startupMs", "encodeMs", "handoffMs", "decodeMs", "messageBytes"];
const scanners = { backend: "stageBackendMs", "local-ui": "stageLocalUiMs", web: "stageWebMs", root: "stageRootMs" };
const [scan, read, hashFile, transfer, startup, encode, bytes] = [0, 1, 2, 3, 4, 5, 6];
const sizeOffset = bytes + 1;
const ioOffset = sizeOffset + readSizeFields.length;

export function recordStartup(times, name, launched) {
  if (times) times[name ?? "root"][startup] = performance.now() - launched;
}

export function recordScan(times, name, elapsed, profile) {
  const slots = times[name ?? "root"];
  slots[scan] = elapsed;
  slots[read] = profile.readMs;
  slots[hashFile] = profile.hashMs;
  slots.set(profile.sizes, sizeOffset);
  scannerIoFields.forEach((field, i) => { slots[ioOffset + i] = profile.io[field]; });
}

// Only the private worker transport omits repeated keys. Each record is
// path, mode, then null (directory), link target, or file size and SHA-256.
// Keep the scanner's order, including work claimed from another store.
export function encodeInventory(rows) {
  const fields = [];
  for (const row of rows) {
    switch (row.type) {
      case "directory": fields.push(row.path, row.mode, null); break;
      case "symlink": fields.push(row.path, row.mode, row.target); break;
      case "file": fields.push(row.path, row.mode, row.size, row.sha256); break;
      default: throw new Error("unknown stage inventory entry");
    }
  }
  return encodeFields(fields);
}

export function encodeFields(fields, times, name) {
  const start = performance.now();
  const data = new TextEncoder().encode(JSON.stringify(fields));
  if (times) {
    times[name][encode] = performance.now() - start;
    times[name][bytes] = data.byteLength;
    times[name][transfer] = performance.now();
  }
  return data;
}

// Avoid a regular expression per file in the coordinator's hot loop.
const hex = new Uint8Array(128);
for (const digit of "0123456789abcdef") hex[digit.charCodeAt(0)] = 1;
function validFileHash(value) {
  if (typeof value !== "string" || value.length !== 64) return false;
  for (let i = 0; i < 64; i++) if (!hex[value.charCodeAt(i)]) return false;
  return true;
}

// Recover the original canonical keys and field order before sorting.
// Never hash the compact representation or reuse an earlier inventory.
function appendInventory(rows, fields, name) {
  if (!Array.isArray(fields) || fields[0] !== name) throw new Error("invalid stage inventory");
  for (let i = 0; i < fields.length;) {
    const path = fields[i++], mode = fields[i++], value = fields[i++];
    if (typeof path !== "string" || !path || !Number.isInteger(mode) || mode < 0 || mode > 0o777)
      throw new Error("invalid stage inventory metadata");
    if (value === null) rows.push({ path, type: "directory", mode });
    else if (typeof value === "string" && value) rows.push({ path, type: "symlink", mode, target: value });
    else {
      const digest = fields[i++];
      if (!Number.isSafeInteger(value) || value < 0 || !validFileHash(digest))
        throw new Error("invalid stage inventory file");
      rows.push({ path, type: "file", mode, size: value, sha256: digest });
    }
  }
}

export function digestInventory(rows, delegated, packets, times) {
  if (!Array.isArray(packets) || packets.length !== delegated.length) throw new Error("missing stage inventory");
  const start = performance.now();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (const [index, name] of delegated.entries()) {
    appendInventory(rows, JSON.parse(decoder.decode(packets[index])), name);
  }
  if (times) times.final[3] = performance.now() - start;
  return digestRows(sortRows(rows, times), times);
}

// Launch all scanners alongside the coordinator instead of nesting another
// wave of worker startup inside each recheck. Never reuse listings or results.
async function verifyPlan({ stage, delegated, stores, rootEntries }, times, createWorker) {
  const launch = data => createWorker({ ...data, root: stage, stores, times, launched: performance.now() });
  const coordinator = launch({ operation: "verify", delegated, rootEntries });
  const digest = stageDigestResult(coordinator);
  async function deliver() {
    const results = await Promise.allSettled(delegated.map(async name => {
      const worker = launch({ operation: "verify-scan", name });
      if (times) worker.once("message", () => {
        times[name][transfer] = performance.now() - times[name][transfer];
      });
      return waitForWorkerResult(worker, "stage inventory", value => value instanceof Uint8Array && value.byteLength > 0);
    }));
    const failure = results.find(result => result.status === "rejected");
    const packets = failure ? [] : results.map(result => result.value);
    try {
      if (times) times.final[2] = performance.now();
      coordinator.postMessage(packets, packets.map(packet => packet.buffer));
    } catch (error) {
      await coordinator.terminate();
      throw error;
    }
    if (failure) throw failure.reason;
  }
  const [delivery, result] = await Promise.allSettled([deliver(), digest]);
  if (delivery.status === "rejected") throw delivery.reason;
  if (result.status === "rejected") throw result.reason;
  return result.value;
}

// Estimate just the buffered reader's clock cost. Use the fastest calibration
// batch to limit scheduling noise. Never adjust observed times or the verdict.
function estimateClockUs(calls) {
  let best = Infinity;
  for (let batch = 0; batch < 3; batch++) {
    const start = performance.now();
    for (let i = 1; i < 1024; i++) performance.now();
    best = Math.min(best, performance.now() - start);
  }
  return best * 1000 * calls / 1024;
}

export async function verifyTreeInWorker(root, recordWorker, parallelism = availableParallelism(), createWorker = startWorker) {
  // One shared block per scanner. Timings are separate from the validated
  // result and read only after all workers exit.
  const buffer = n => new Float64Array(new SharedArrayBuffer(n * Float64Array.BYTES_PER_ELEMENT));
  const scanner = () => buffer(ioOffset + scannerIoFields.length);
  const times = recordWorker && { backend: scanner(), "local-ui": scanner(), web: scanner(), root: scanner(), final: buffer(4) };
  const digest = await verifyPlan(await stagePlan(root, true, parallelism), times, createWorker);
  if (times) {
    for (const [name, key] of Object.entries(scanners)) recordWorkerTime(recordWorker, key, times[name][scan]);
    const sum = slot => Object.keys(scanners).reduce((total, name) => total + times[name][slot], 0);
    const values = [sum(read), sum(hashFile), times.final[0], sum(transfer), times.final[1]];
    verifyFields.forEach((key, index) => recordWorkerTime(recordWorker, key, values[index]));
    readSizeFields.forEach((key, index) => recordWorkerTime(recordWorker, key, sum(sizeOffset + index)));
    scannerIoFields.forEach((key, index) => recordWorkerTime(recordWorker, key, sum(ioOffset + index)));
    const clocks = sum(ioOffset + scannerIoFields.indexOf("bufferedClockCalls"));
    recordWorkerTime(recordWorker, "estimatedClockUs", estimateClockUs(clocks));
    const transport = [sum(startup), sum(encode), times.final[2], times.final[3], sum(bytes)];
    transportFields.forEach((key, index) => recordWorkerTime(recordWorker, key, transport[index]));
  }
  return digest;
}

export function stageDigestResult(worker) {
  return waitForDigest(worker, "stage");
}
