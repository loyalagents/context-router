import { hash } from "node:crypto";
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

function fileRow(rowPath, info, content) {
  return { path: rowPath, type: "file", mode: normalizedMode(info), size: info.size, sha256: sha256(content) };
}

async function linkRow(rootReal, absolute, rowPath, info, io, stopped) {
  const target = await io.readlink(absolute);
  if (stopped()) return;
  const directory = path.dirname(absolute);
  const lexicalTarget = path.resolve(directory, target);
  if (path.isAbsolute(target) || !pathIsWithin(rootReal, lexicalTarget)) {
    throw new Error(`stage symlink escapes the stage: ${rowPath}`);
  }
  let resolved;
  try {
    resolved = await io.realpath(absolute);
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`dangling stage symlink: ${rowPath}`);
    if (error.code === "ELOOP") throw new Error(`ambiguous stage symlink cycle: ${rowPath}`);
    throw error;
  }
  if (stopped()) return;
  if (!pathIsWithin(rootReal, resolved)) throw new Error(`stage symlink escapes the stage: ${rowPath}`);
  return { path: rowPath, type: "symlink", mode: normalizedMode(info),
    target: normalizedRelative(directory, lexicalTarget) };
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

// Rechecks already run in workers with synchronous I/O. Process regular files
// directly without yielding through an async generator at every directory level.
export async function scanStageEntries(root, rootEntries, includeRoot, io, stores = [], profile) {
  validateListing(root, io.realpath(root), rootEntries);
  const shared = new Map(stores.map(store => [storeParts(store.payload).join("/"), store]));
  const rows = [];
  async function visit(directory, prefix, entries) {
    for (const name of entries) {
      const absolute = path.join(directory, name);
      const rowPath = prefix + name;
      const info = io.lstat(absolute);
      if (info.isFile()) {
        const start = profile && performance.now();
        const content = io.readFile(absolute);
        const read = profile && performance.now();
        const row = fileRow(rowPath, info, content);
        if (profile) {
          profile.readMs += read - start;
          profile.hashMs += performance.now() - read;
        }
        rows.push(row);
      } else if (info.isDirectory()) {
        rows.push({ path: rowPath, type: "directory", mode: normalizedMode(info) });
        // Keep the store directory row here. All scanners share its children.
        if (shared.has(rowPath)) continue;
        await visit(absolute, rowPath + "/", io.readdir(absolute).sort());
      } else if (info.isSymbolicLink()) {
        rows.push(await linkRow(root, absolute, rowPath, info, io, () => false));
      } else {
        throw new Error(`unsupported staged entry type: ${rowPath}`);
      }
    }
  }
  const info = io.lstat(root);
  if (!info.isDirectory()) throw new Error("stage root must be a directory");
  if (includeRoot) rows.push({ path: ".", type: "directory", mode: normalizedMode(info) });
  for (const store of stores) checkedStore(root, store, io);
  await visit(root, "", rootEntries);
  // Each scanner advances to the next listing as soon as all entries have
  // been claimed. There is no barrier between the two dependency trees.
  for (const [prefix, store] of shared) {
    const directory = checkedStore(root, store, io);
    await visit(directory, prefix + "/", claimStoreEntries(store.entries, store.cursor));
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
      rows.push(fileRow(rowPath, info, content));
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

function scanInWorker(root, name, stores, times) {
  const worker = startWorker({ operation: "scan", root, name, stores, times });
  // The worker timestamps just before postMessage. Delivery includes time
  // queued while this coordinator is still walking its own partition.
  if (times) worker.once("message", () => {
    times[name][transfer] = performance.now() - times[name][transfer];
  });
  return waitForWorkerResult(worker, "stage inventory", rows =>
    Array.isArray(rows) && rows.length > 0 && rows[0]?.path === name);
}

// The coordinator owns the root, manifest and all undelegated entries.
// Only verification can delegate web to a fourth scanner sharing the same
// fresh store cursors. Sort globally: backend.txt can sort
// between backend and backend/a. No results are reused across checks.
async function parallelStageRows(root, scan, scanRemaining, times, parallelism = 3) {
  const stage = await fs.realpath(root);
  const names = (await fs.readdir(stage)).sort();
  const delegated = names.filter(name => name === "backend" || name === "local-ui");
  const stores = [];
  if (scanRemaining) for (const payload of delegated) {
    const store = await stageStoreQueue(stage, payload);
    if (store) stores.push(store);
  }
  if (parallelism >= 4 && stores.length && delegated.length === 2 && names.includes("web")) delegated.push("web");
  const rootEntries = names.filter(name => !delegated.includes(name));
  // A synchronous Worker constructor failure must still drain its siblings.
  const results = await Promise.allSettled([
    ...delegated.map(async name => scan(stage, name, stores, times)),
    Promise.resolve().then(() => scanRemaining
      ? scanRemaining(stage, rootEntries, stores)
      : walkTree(stage, { includeRoot: true, rootEntries })),
  ]);
  const failure = results.find(result => result.status === "rejected");
  if (failure) throw failure.reason;
  const rows = results.flatMap(result => result.value);
  const start = times && performance.now();
  rows.sort(compareRows);
  if (times) times.final[0] = performance.now() - start;
  return rows;
}

export async function parallelStageDigest(root, scan = scanInWorker, scanRemaining, times, parallelism) {
  const rows = await parallelStageRows(root, scan, scanRemaining, times, parallelism);
  const start = times && performance.now();
  const digest = sha256(JSON.stringify(rows));
  if (times) times.final[1] = performance.now() - start;
  return digest;
}

export const verifyFields = ["readMs", "hashMs", "sortMs", "transferMs", "finalDigestMs"];
const scanners = { backend: "stageBackendMs", "local-ui": "stageLocalUiMs", web: "stageWebMs", root: "stageRootMs" };
const [scan, read, hashFile, transfer] = [0, 1, 2, 3];

export function recordScan(times, name, elapsed, profile) {
  const slots = times[name ?? "root"];
  slots[scan] = elapsed;
  slots[read] = profile.readMs;
  slots[hashFile] = profile.hashMs;
  if (name) slots[transfer] = performance.now();
}

export async function verifyTreeInWorker(root, recordWorker, parallelism = availableParallelism()) {
  // One shared block per scanner. Timings are separate from the validated
  // result and read only after all workers exit.
  const buffer = n => new Float64Array(new SharedArrayBuffer(n * Float64Array.BYTES_PER_ELEMENT));
  const times = recordWorker && { backend: buffer(4), "local-ui": buffer(4), web: buffer(4), root: buffer(4), final: buffer(2) };
  const digest = await stageDigestResult(startWorker({ operation: "verify", root, times, parallelism }));
  if (times) {
    for (const [name, key] of Object.entries(scanners)) recordWorkerTime(recordWorker, key, times[name][scan]);
    const sum = slot => Object.keys(scanners).reduce((total, name) => total + times[name][slot], 0);
    const values = [sum(read), sum(hashFile), times.final[0], sum(transfer), times.final[1]];
    verifyFields.forEach((key, index) => recordWorkerTime(recordWorker, key, values[index]));
  }
  return digest;
}

export function stageDigestResult(worker) {
  return waitForDigest(worker, "stage");
}
