import * as fs from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { cloneDirectoryIsolated } from "./gate-runner.mjs";
import { claimStoreEntries } from "./store-entries.mjs";

// Each worker owns disjoint top-level package names. One synchronous file
// copy at a time keeps all four workers within the original copy bound.
const { source, target, allowedSourceRoot, entries, cursor } = workerData;
const io = {
  mkdir: fs.mkdirSync, readdir: fs.readdirSync, lstat: fs.lstatSync,
  readlink: fs.readlinkSync, symlink: fs.symlinkSync, copyFile: fs.copyFileSync,
};
const counts = { files: 0, bytes: 0 };
await cloneDirectoryIsolated(source, target, allowedSourceRoot, { io, counts }, claimStoreEntries(entries, cursor));
parentPort.postMessage(counts);
