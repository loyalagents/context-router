import { hash } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { isDigest, waitForDigest, waitForWorkerResult } from "./digest-worker.mjs";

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

export async function walkTree(root, { includeRoot = false, io = fs, rootEntries } = {}) {
  const { realpath, lstat, readdir, readlink, readFile } = io;
  const rootReal = await realpath(root);
  if (rootEntries && rootReal !== root) throw new Error("stage root changed during verification");
  if (rootEntries?.some(name => !name || name === "." || name === ".." || path.basename(name) !== name)) {
    throw new Error("invalid stage root entry");
  }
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
      const target = await readlink(absolute);
      if (stopped) return;
      if (path.isAbsolute(target)) {
        throw new Error(`stage symlink escapes the stage: ${rowPath}`);
      }
      const lexicalTarget = path.resolve(path.dirname(absolute), target);
      if (!pathIsWithin(rootReal, lexicalTarget)) {
        throw new Error(`stage symlink escapes the stage: ${rowPath}`);
      }
      let resolved;
      try {
        resolved = await realpath(absolute);
      } catch (error) {
        if (error.code === "ENOENT") {
          throw new Error(`dangling stage symlink: ${rowPath}`);
        }
        if (error.code === "ELOOP") {
          throw new Error(`ambiguous stage symlink cycle: ${rowPath}`);
        }
        throw error;
      }
      if (stopped) return;
      if (!pathIsWithin(rootReal, resolved)) {
        throw new Error(`stage symlink escapes the stage: ${rowPath}`);
      }
      rows.push({
        path: rowPath,
        type: "symlink",
        mode: normalizedMode(info),
        target: normalizedRelative(path.dirname(absolute), lexicalTarget),
      });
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
      rows.push({
        path: rowPath,
        type: "file",
        mode: normalizedMode(info),
        size: info.size,
        sha256: sha256(content),
      });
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

// The seal and every recheck use the same traversal, byte hashes and ordering.
export async function stageTreeDigest(root, io) {
  const rows = await walkTree(root, { includeRoot: true, io });
  return sha256(JSON.stringify(rows));
}

function startWorker(workerData) {
  return new Worker(new URL("./packaging-tree-worker.mjs", import.meta.url), {
    workerData, env: {}, execArgv: [],
  });
}

export function copyPayloadInWorker(root, target, kind = "tree") {
  const worker = startWorker({ operation: "copy", root, target, kind });
  return waitForWorkerResult(worker, "payload copy", value => value === "copied");
}

export function prepareRemovalInWorker(root, { dev, ino }) {
  const worker = startWorker({ operation: "prepare-removal", root, dev, ino });
  return waitForWorkerResult(worker, "directory preparation", value => value === "prepared");
}

export function sealInWorker(root, metadata) {
  const worker = startWorker({ operation: "seal", root, metadata });
  return waitForWorkerResult(worker, "stage seal", value =>
    Array.isArray(value?.manifest?.inventory) && isDigest(value.manifestSha256) && isDigest(value.stageTreeSha256));
}

function scanInWorker(root, name) {
  const worker = startWorker({ operation: "scan", root, name });
  return waitForWorkerResult(worker, "stage inventory", rows =>
    Array.isArray(rows) && rows.length > 0 && rows[0]?.path === name);
}

// Two payload workers plus the coordinator, which walks web, manifest.json,
// the root itself and every other entry. Sort globally: backend.txt can sort
// between backend and backend/a. No results are reused across checks.
export async function parallelStageDigest(root, scan = scanInWorker, io = fs) {
  const stage = await io.realpath(root);
  const names = (await io.readdir(stage)).sort();
  const delegated = names.filter(name => name === "backend" || name === "local-ui");
  const rootEntries = names.filter(name => !delegated.includes(name));
  // A synchronous Worker constructor failure must still drain its siblings.
  const results = await Promise.allSettled([
    ...delegated.map(async name => scan(stage, name)),
    walkTree(stage, { includeRoot: true, rootEntries, io }),
  ]);
  const failure = results.find(result => result.status === "rejected");
  if (failure) throw failure.reason;
  const rows = results.flatMap(result => result.value).sort(compareRows);
  return sha256(JSON.stringify(rows));
}

export function verifyTreeInWorker(root) {
  return stageDigestResult(startWorker({ operation: "verify", root }));
}

export function stageDigestResult(worker) {
  return waitForDigest(worker, "stage");
}
