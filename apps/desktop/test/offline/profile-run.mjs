// Test drivers only. Each invocation owns exactly one new profile staging tree.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { stage } from "../../src/profiles/build.mjs";
import { trackTestRun } from "../test-retention.mjs";

export function assertProfileStopped(root) {
  assert.ok(!fs.readdirSync(root).includes("endpoint"));
  const profiles = path.join(root, "profiles");
  assert.equal(fs.realpathSync.native(profiles), profiles);
  assert.ok(fs.lstatSync(path.join(profiles, "registry.json")).isFile());
  const names = fs.readdirSync(profiles);
  assert.ok(!names.some((n) => n === "running" || n.startsWith(".next-")));
}

// A deliberately failed request or incomplete supervision can resolve closed
// to false. Verify resource release separately, even for these negative cases.
export async function checkSession(session, clients, expected, exercise) {
  const errors = [];
  try {
    await exercise();
  } catch (error) {
    errors.push(error);
  }
  try {
    assert.equal(await session.stop(), expected, "Unexpected profile shutdown");
    assert.equal(session.page.isClosed(), true);
    assert.equal(session.page.context().browser().isConnected(), false);
  } catch (error) {
    errors.push(error);
  }
  const results = await Promise.allSettled(
    Array.from(clients, async (client) => client.close()),
  );
  clients.clear();
  for (const result of results)
    if (result.status === "rejected") errors.push(result.reason);
  if (errors.length === 1) throw errors[0];
  if (errors.length)
    throw new AggregateError(errors, "Multiple profile test failures", {
      cause: errors[0],
    });
}

export function assertProfileExit(child, digest) {
  if (child.error) throw child.error;
  assert.equal(child.status, 0);
  // A normal exit alone cannot distinguish an early exit from the last assertion.
  assert.equal(child.output[3].toString(), digest);
}

export function runProfile(driver, suite) {
  const { root, digest } = stage();
  console.log("Private offline artifact", root, digest);
  const retention = trackTestRun(root, "profile");
  retention.pin("node");
  retention.pin("node_modules");
  const child = spawnSync(
    path.join(root, "node"),
    ["--no-global-search-paths", driver, root, digest, suite],
    {
      cwd: root,
      env: {
        PATH: "/usr/bin:/bin",
        LANG: "C",
        HOME: root,
        TMPDIR: root,
        DO_NOT_TRACK: "1",
      },
      timeout: 90000,
      stdio: ["inherit", "inherit", "inherit", "pipe"],
    },
  );
  assertProfileExit(child, digest);
  const receipt = path.join(root, "receipt.json");
  const bytes = fs.readFileSync(receipt);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), digest);
  const runtime = Object.entries(JSON.parse(bytes).files)
    .filter(([name]) => name === "node" || name.startsWith("node_modules/"))
    .map(([path, sha256]) => ({ path, kind: "file", sha256 }));
  const result = path.join(root, "result.json");
  const saved =
    JSON.stringify({ suite, status: "passed", receiptSha256: digest }) + "\n";
  fs.writeFileSync(result, saved, { flag: "wx", mode: 0o600, flush: true });
  retention.finish(runtime, () => {
    assertProfileStopped(root);
    assert.ok(bytes.equals(fs.readFileSync(receipt)));
    assert.equal(fs.readFileSync(result, "utf8"), saved);
  });
}
