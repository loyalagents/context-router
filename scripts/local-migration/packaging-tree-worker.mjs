import * as fs from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { sealStage } from "./packaging-seal.mjs";
import { parallelStageDigest, walkTree } from "./packaging-tree.mjs";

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

const { operation, root, metadata, name } = workerData;
switch (operation) {
  case "seal":
    parentPort.postMessage(await sealStage(root, metadata, io));
    break;
  case "verify":
    parentPort.postMessage(await parallelStageDigest(root, undefined, io));
    break;
  case "scan":
    parentPort.postMessage(await walkTree(root, { rootEntries: [name], io }));
    break;
  default:
    throw new Error("unknown packaging worker operation");
}
