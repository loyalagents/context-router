import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import path from "node:path";
import { parentPort, workerData as root } from "node:worker_threads";

// Preserve the gate's sorted depth-first file/link inventory. Synchronous reads
// in one worker avoid a thread-pool round trip for each small dependency file.
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const entries = [];
function visit(directory, relative = "") {
  for (const name of readdirSync(directory).sort()) {
    const absolute = path.join(directory, name);
    const childRelative = path.join(relative, name);
    const child = lstatSync(absolute);
    if (child.isDirectory()) visit(absolute, childRelative);
    else if (child.isFile()) entries.push([childRelative, hash(readFileSync(absolute))]);
    else if (child.isSymbolicLink()) entries.push([childRelative, `link:${readlinkSync(absolute)}`]);
  }
}

// A root that became a link while the worker started must not be traversed.
if (!lstatSync(root).isDirectory()) throw new Error("caller directory changed before hashing");
visit(root);
parentPort.postMessage(hash(JSON.stringify(entries)));
