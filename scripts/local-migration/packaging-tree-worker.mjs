import * as fs from "node:fs";
import path from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { sealStage } from "./packaging-seal.mjs";
import { parallelStageDigest, scanStageEntries } from "./packaging-tree.mjs";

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

const { operation, root, metadata, name } = workerData;
switch (operation) {
  case "copy":
    copyPayload(root, workerData.target, workerData.kind);
    parentPort.postMessage("copied");
    break;
  case "prepare-removal":
    prepareRemoval(root, workerData);
    parentPort.postMessage("prepared");
    break;
  case "seal":
    parentPort.postMessage(await sealStage(root, metadata, io));
    break;
  case "verify":
    parentPort.postMessage(await parallelStageDigest(root, undefined,
      (stage, entries) => scanStageEntries(stage, entries, true, io)));
    break;
  case "scan":
    parentPort.postMessage(await scanStageEntries(root, [name], false, io));
    break;
  default:
    throw new Error("unknown packaging worker operation");
}
