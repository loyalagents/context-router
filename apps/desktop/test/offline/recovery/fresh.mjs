// Own both deployments for one batch. run.mjs also accepts caller-managed
// deployments, which are never eligible for this teardown.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { trackTestRun } from "../../test-retention.mjs";

const sha = (file) =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const read = (file) => JSON.parse(fs.readFileSync(file));

export function runScenarios(work, retention, scenarios, launch) {
  const trials = new Map();
  const keep = process.env.CR_KEEP_TEST_ARTIFACTS === "1";
  function verify() {
    for (const [dir, { scenario, resultHash }] of trials) {
      assert.equal(fs.realpathSync.native(dir), dir);
      assert.equal(sha(dir + "/result.json"), resultHash);
      const { evidence, results } = read(dir + "/result.json");
      assert.equal(results.length, scenario === "loss" ? 3 : 2);
      assert.equal(evidence.source, sha(dir + "/inputs.json"));
      assert.equal(read(dir + "/inputs.json").scenario, scenario);
      assert.equal(evidence.sealed, sha(dir + "/sealed.json"));
      assert.equal(evidence.manifest, sha(dir + "/package-manifest.json"));
      const records = fs.readdirSync(dir);
      assert.ok(!records.includes("retention-failure.json"));
      if (keep) assert.ok(!records.includes("retention-started.json"));
      else
        assert.deepEqual(read(dir + "/retention-started.json"), {
          version: 1,
          status: "started",
          targets: ["HCP Recovery Test.app"],
        });
      assert.deepEqual(read(dir + "/retention.json"), {
        version: 1,
        status: keep ? "kept" : "compact",
        removed: keep ? [] : ["HCP Recovery Test.app"],
      });
    }
  }
  assert.ok(scenarios.length);
  for (const scenario of scenarios) {
    const before = new Set(fs.readdirSync(work));
    launch(scenario);
    const added = fs.readdirSync(work).filter((name) => !before.has(name));
    assert.equal(added.length, 1);
    assert.match(added[0], /^rehearsal-[A-Za-z0-9]{6}$/);
    const dir = path.join(work, added[0]);
    assert.equal(fs.realpathSync.native(dir), dir);
    trials.set(dir, { scenario, resultHash: sha(dir + "/result.json") });
    verify();
  }
  assert.equal(trials.size, scenarios.length);
  retention.finish([], verify);
}

if (import.meta.main) {
  const scenarios = process.argv.slice(2);
  assert.equal(process.platform, "darwin");
  assert.ok(scenarios.length && new Set(scenarios).size === scenarios.length);
  assert.ok(scenarios.every((s) => ["review", "loss", "desktop"].includes(s)));
  process.umask(0o077);
  const work = execFileSync(
    "/usr/bin/mktemp",
    ["-d", "/private/tmp/cr-c8d-work.XXXXXXXX"],
    {
      encoding: "utf8",
    },
  ).trim();
  assert.match(work, /^\/private\/tmp\/cr-c8d-work\.[A-Za-z0-9]{8}$/);
  const retention = trackTestRun(work, "staging");
  console.log("Private recovery staging", work);
  const cwd = path.resolve(import.meta.dirname, "../../../../..");
  for (const pkg of ["web", "desktop"]) {
    execFileSync(
      "pnpm",
      [
        "--offline",
        "--filter",
        pkg,
        "deploy",
        "--prod",
        "--ignore-scripts",
        path.join(work, pkg),
      ],
      { cwd, stdio: "inherit" },
    );
    retention.pin(pkg + "/node_modules");
  }
  runScenarios(work, retention, scenarios, (scenario) => {
    execFileSync(
      process.execPath,
      [path.join(import.meta.dirname, "run.mjs"), work, scenario],
      {
        cwd,
        stdio: "inherit",
      },
    );
  });
}
