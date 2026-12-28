import { randomBytes } from "node:crypto";
import { chmod, lstat, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { sha256, stageTreeDigest, walkTree } from "./packaging-tree.mjs";
import { recordWorkerTime } from "./digest-worker.mjs";

async function sealPayloadDirectory(directory, io) {
  const entries = await io.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const candidate = path.join(directory, entry.name);
    const info = await io.lstat(candidate);
    if (info.isDirectory()) {
      await sealPayloadDirectory(candidate, io);
      await io.chmod(candidate, 0o555);
    } else if (info.isFile()) {
      await io.chmod(candidate, 0o444);
    } else if (!info.isSymbolicLink()) {
      throw new Error(`unsupported staged entry type: ${candidate}`);
    }
  }
}

async function atomicWriteReadonlyJson(filePath, value) {
  const temporary = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.tmp-${process.pid}-${randomBytes(8).toString("hex")}`,
  );
  let handle;
  try {
    handle = await open(temporary, "wx", 0o600);
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, "utf8");
    await handle.sync();
    await handle.close();
    handle = null;
    await chmod(temporary, 0o444);
    await rename(temporary, filePath);
  } finally {
    await handle?.close().catch(() => {});
    await rm(temporary, { force: true }).catch(() => {});
  }
}

export async function sealStage(stage, metadata, io, inventoryScan = root => walkTree(root, { io }), record) {
  let start = performance.now();
  function finished(phase) {
    const end = performance.now();
    recordWorkerTime(record, phase, end - start);
    start = end;
  }
  const manifestPath = path.join(stage, "manifest.json");
  const existingManifest = await lstat(manifestPath).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (existingManifest) throw new Error("stage manifest already exists");
  const payloads = ["backend", "web"];
  const localUi = await lstat(path.join(stage, "local-ui")).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (localUi || metadata.localUiEntrypoint) payloads.push("local-ui");
  for (const required of payloads) {
    const info = await lstat(path.join(stage, required)).catch(() => null);
    if (!info?.isDirectory() || info.isSymbolicLink()) {
      throw new Error(`staged ${required} payload must be a real directory`);
    }
  }

  // Validate the complete unsealed payload before changing its modes.
  await inventoryScan(stage);
  finished("validateMs");
  for (const required of payloads) {
    const directory = path.join(stage, required);
    await sealPayloadDirectory(directory, io);
    await chmod(directory, 0o555);
  }
  finished("permissionsMs");
  const inventory = (await inventoryScan(stage)).filter(
    ({ path: entry }) => entry !== "manifest.json",
  );
  finished("inventoryMs");
  const manifest = {
    ...metadata,
    inventoryExcludes: ["manifest.json"],
    inventory,
  };
  await atomicWriteReadonlyJson(manifestPath, manifest);
  await chmod(stage, 0o555);

  const manifestContent = await readFile(manifestPath);
  const manifestSha256 = sha256(manifestContent);
  finished("manifestMs");
  const stageTreeSha256 = await stageTreeDigest(stage, io);
  finished("digestMs");
  return {
    manifest,
    manifestSha256,
    stageTreeSha256,
  };
}
