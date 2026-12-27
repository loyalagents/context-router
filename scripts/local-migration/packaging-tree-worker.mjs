import * as fs from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { stageTreeDigest } from "./packaging-tree.mjs";

// Avoid thread-pool round trips for each small file without blocking the
// smoke runner's event loop. Only the finished digest crosses the boundary.
parentPort.postMessage(await stageTreeDigest(workerData, {
  realpath: fs.realpathSync.native,
  lstat: fs.lstatSync,
  readdir: fs.readdirSync,
  readlink: fs.readlinkSync,
  readFile: fs.readFileSync,
}));
