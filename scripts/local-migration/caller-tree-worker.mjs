import { hash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import path from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { claimStoreEntries } from "./store-entries.mjs";

const split = typeof workerData !== "string";
const root = split ? workerData.root : workerData;
const directories = [root];
if (split) for (const part of workerData.parts) directories.push(path.join(directories.at(-1), part));
const store = directories.at(-1);
let offset;

// The reference format is sorted depth-first, not a global path sort.
function visit(absolute, relative, rows) {
  const info = lstatSync(absolute);
  if (!relative && !info.isDirectory()) throw new Error("caller directory changed before hashing");
  if (info.isDirectory()) {
    if (split && absolute === store) {
      offset = rows.length;
      return;
    }
    for (const name of readdirSync(absolute).sort()) {
      visit(path.join(absolute, name), path.join(relative, name), rows);
    }
  } else if (info.isFile()) {
    rows.push([relative, hash("sha256", readFileSync(absolute), "hex")]);
  } else if (info.isSymbolicLink()) {
    rows.push([relative, "link:" + readlinkSync(absolute)]);
  }
}

function checkAncestors() {
  for (const [i, directory] of directories.entries()) {
    const info = lstatSync(directory);
    const expected = workerData.ancestors[i];
    if (!info.isDirectory() || info.dev !== expected.dev || info.ino !== expected.ino) {
      throw new Error("source store changed during hashing");
    }
  }
}

const rows = [];
if (!split) {
  visit(root, "", rows);
  parentPort.postMessage(hash("sha256", JSON.stringify(rows), "hex"));
} else {
  const { slot, entries, cursor } = workerData;
  checkAncestors();
  if (slot === 0) visit(root, "", rows);
  checkAncestors();
  const groups = [];
  for (const name of claimStoreEntries(entries, cursor)) {
    const group = [];
    visit(path.join(store, name), path.join(...workerData.parts, name), group);
    groups.push([name, group]);
  }
  checkAncestors();
  parentPort.postMessage({ rows, offset, groups });
}
