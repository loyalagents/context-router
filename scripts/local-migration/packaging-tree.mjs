import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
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

export async function walkTree(root, { includeRoot = false, io = fs } = {}) {
  const { realpath, lstat, readdir, readlink, readFile } = io;
  const rootReal = await realpath(root);
  const rows = [];
  let stopped = false;
  async function* visit(absolute, relative) {
    if (stopped) return;
    const info = await lstat(absolute);
    if (stopped) return;
    const rowPath = relative || ".";
    if (info.isDirectory()) {
      if (relative || includeRoot) {
        rows.push({ path: rowPath, type: "directory", mode: normalizedMode(info) });
      }
      for (const name of (await readdir(absolute)).sort()) {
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
  return rows.sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  );
}

// The seal and every recheck use the same traversal, byte hashes and ordering.
export async function stageTreeDigest(root, io) {
  const rows = await walkTree(root, { includeRoot: true, io });
  return sha256(JSON.stringify(rows));
}

export function verifyTreeInWorker(root) {
  return stageDigestResult(new Worker(new URL("./packaging-tree-worker.mjs", import.meta.url), {
    workerData: root, env: {}, execArgv: [],
  }));
}

// No caller cleanup or next lifecycle phase until the worker has exited.
export function stageDigestResult(worker) {
  return new Promise((resolve, reject) => {
    let digest, failure;
    worker.on("message", (value) => {
      if (digest !== undefined || typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) {
        failure = new Error("invalid stage digest");
      }
      digest = value;
    });
    worker.once("error", (error) => { failure = error; });
    worker.once("exit", (code) => {
      if (failure) reject(failure);
      else if (code !== 0 || !digest) reject(new Error("worker failed to produce a stage digest"));
      else resolve(digest);
    });
  });
}
