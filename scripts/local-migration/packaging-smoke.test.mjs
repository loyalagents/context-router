import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { createServer, request as httpRequest } from "node:http";
import fsPromises, {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { sealStage } from "./packaging-seal.mjs";
import * as packagingProgress from "./packaging-progress.mjs";

import {
  assertCallerIntegrity,
  captureCallerIntegrity,
  combineFailures,
  createResourceLifecycleJournal,
  isProcessLive,
} from "./gate-runner.mjs";

import {
  BACKEND_DEPLOY_ARGV_PREFIX,
  PACKAGING_CHILD_COMMAND_IDS,
  PACKAGED_SMOKE_TERMINATION_GRACE_MS,
  assertCompletedLifecycle,
  assertNoCanaryLeak,
  assertNoSharedRegularFiles,
  assertApprovedPackagingChildCommand,
  assertPackageResolutionWithinRoot,
  assertPackagingDiagnosticsOwnership,
  assertPackagingPrivateRootOwnership,
  buildBackendDeployArgv,
  buildPackagingOutputs, deployPackagingOutputs, generatePackagingInputs,
  buildLocalUiDeployArgv,
  copyLocalUiDeployment,
  removeOwnedTree,
  approvedPackagingChildArgv,
  buildPackagedRuntimeEnvironment,
  classifyNegativeProbe,
  collectDarwinListenerEvidence,
  collectListenerIsolationEvidence,
  createPackagingPrivateRoot, allocatePackagingScratch, removePackagingRoots,
  createPackagingExecutionRoot,
  createSanitizedPackagingError,
  createStableLoopbackProxy,
  createWebAttemptLifecycleHooks,
  deriveStandaloneLayout,
  diagnosticContents,
  directCallerIntegrityPaths,
  enumerateNonLoopbackProbeTargets,
  finalizePackagingSmokeEvidence,
  formatNetworkProbeHost,
  parseBackendReadinessLine,
  parseDarwinLsofListenerRows,
  preparePackagingDiagnosticsDirectory,
  requireTcpConnection,
  runStartupSignalProbe,
  sanitizeDiagnostics,
  sealAndDescribeStage,
  startManagedChild,
  startWebWithAddressRetry,
  stopManagedChild,
  verifyGateWorkspaceOwnership,
  verifySealedStage,
  verifyStageContents,
  waitWithTimeout,
  withPrivateFileCreationMask,
} from "./packaging-smoke.mjs";

const repositoryRoot = path.resolve(import.meta.dirname, "../..");

const timingNames = packagingProgress.PACKAGING_MILESTONES.filter((name) => name !== "failed");
const timingLine = (name, elapsedMs) => `packaging-smoke: milestone=${name} elapsedMs=${elapsedMs}\n`;
const completeTimingLog = () => timingNames.map((name, index) => timingLine(name, index)).join("");

test("probe phases exclude nested work and project only bounded, known names and durations", () => {
  let now = 0;
  const lines = [];
  const begin = packagingProgress.createPackagingProbeTimer({ now: () => now, write: line => lines.push(line) });
  const server = begin("local-ui-server-1");
  now = 12;
  server.execution();
  now = 20;
  const browser = begin("local-ui-browser-1");
  now = 25;
  browser.execution();
  now = 42;
  browser.shutdown();
  now = 46;
  browser.finish();
  now = 52;
  server.shutdown();
  now = 63;
  server.verification();
  now = 96;
  server.finish();
  server.finish();
  assert.equal(begin("local-ui-server-1"), undefined);
  assert.equal(begin("local-ui-server-1\nsecret"), undefined);
  assert.equal(lines.length, 2);
  const parse = (log, truncated) => packagingProgress.parsePackagingTimings(Buffer.from(log), { truncated });
  assert.deepEqual(parse(lines.join("")).probeTimings, {
    "local-ui-browser-1": { startupMs: 5, executionMs: 17, shutdownMs: 4, verificationMs: 0 },
    "local-ui-server-1": { startupMs: 12, executionMs: 14, shutdownMs: 11, verificationMs: 33 },
  });
  for (const invalid of [lines[0].trim(), lines[0].repeat(2), lines[0].replace("=5", "=-5"),
    lines[0].replace("=5", "=999999999999999999999"), lines[0].replace("browser", "unknown")]) {
    const timing = parse(completeTimingLog() + invalid);
    assert.equal(timing.probeTimings, undefined);
    assert.equal(timing.availability, "complete");
  }
  assert.equal(parse(lines[0], true).probeTimings, undefined);
});

test("probe details project once per generation and never forward untrusted fields", () => {
  const lines = [];
  const begin = packagingProgress.createPackagingProbeTimer({ write: line => lines.push(line) });
  const parse = (log, truncated) => packagingProgress.parsePackagingTimings(Buffer.from(log), { truncated });
  const ui = { nextPrepareMs: 50, backendLoadMs: 22, storeWaitMs: 0, backendInitMs: 1 };
  const browser = { launchMs: 75, cdpMs: 24, waitMs: 0 };
  const server = begin("local-ui-server-1");
  for (const bad of [null, browser, { ...ui, token: "private" }, { ...ui, nextPrepareMs: -1 },
    { ...ui, backendInitMs: "1" }, { ...ui, storeWaitMs: Number.MAX_SAFE_INTEGER + 1 }]) server.detail(bad);
  server.detail(ui);
  server.detail(ui);
  const client = begin("local-ui-browser-1");
  client.detail(browser);
  client.finish();
  server.finish();
  const other = begin("local-mcp-server-1");
  other.detail(ui);
  other.finish();
  assert.equal(lines.length, 5);
  assert.deepEqual(parse(lines.join("")).probeDetails, { "local-ui-server-1": ui, "local-ui-browser-1": browser });
  for (const invalid of [lines[0].trim(), lines[0].repeat(2), lines[0].replace("=50", "=-1"),
    lines[0].replace("server", "secret"), lines[0].replace("=50", "=private")]) {
    const result = parse(completeTimingLog() + invalid);
    assert.equal(result.probeDetails, undefined);
    assert.equal(result.availability, "complete");
  }
  assert.equal(parse(lines[0], true).probeDetails, undefined);
  const broken = packagingProgress.createPackagingProbeTimer({ write() { throw new Error("closed"); } });
  assert.doesNotThrow(() => broken("local-ui-server-2").detail(ui));
});

test("optional probe clocks and sinks cannot interrupt verification or report bogus elapsed times", () => {
  for (const now of [() => { throw new Error("clock"); }, () => NaN, (() => { let n = 10; return () => n--; })()]) {
    const lines = [];
    const probe = packagingProgress.createPackagingProbeTimer({ now, write: line => lines.push(line) })("local-model-admin-1");
    probe?.execution();
    probe?.finish();
    assert.deepEqual(lines, []);
  }
  const probe = packagingProgress.createPackagingProbeTimer({ write() { throw new Error("closed"); } })("local-identity-before");
  probe.verification();
  assert.doesNotThrow(() => probe.finish());
});

test("Linux write diagnostics keep numeric deltas only and preserve failures and return values", async () => {
  const { measureWrites } = await import("./build-diagnostics.mjs");
  const lines = [];
  const samples = [
    { total: 40, idle: 10, cpu: 5000, logical: 1, storage: 4096, now: 100, private: "secret" },
    { total: 140, idle: 30, cpu: 95000, logical: 501, storage: 12288, now: 160 },
  ];
  const measured = await measureWrites("deploy", async () => 42, () => samples.shift(), line => lines.push(line));
  assert.equal(measured, 42);
  const parse = text => packagingProgress.parsePackagingTimings(Buffer.from(text)).writes;
  assert.equal(lines.length, 1);
  assert.deepEqual(parse(lines[0]), { deploy: { wallMs: 60, busyPermille: 800, processCpuMs: 90,
    logicalBytes: 500, storageBytes: 8192 } });
  assert.doesNotMatch(lines[0], /secret/);
  for (const malformed of [lines[0].repeat(2), lines[0].trimEnd(), lines[0].replace("800", "1001"),
    lines[0].replace("deploy", "secret"), lines[0].replace("500", "-1")]) assert.equal(parse(malformed), undefined);
  const fail = () => { throw new Error("diagnostic failure"); };
  const original = new Error("clone failed");
  await assert.rejects(measureWrites("clone", async () => { throw original; }, fail), e => e === original);
  assert.equal(await measureWrites("remove", async () => 42, fail, fail), 42);
});

test("CPU diagnostics aggregate stage samples and never expose host details or affect outcomes", async () => {
  const { createCpuMonitor } = await import("./build-diagnostics.mjs");
  const samples = [
    [0, 0, 0], [800, 200, 12], [1000, 300, 20], [1200, 400, 20020],
    [2000, 400, 90000], [2200, 400, 120000],
  ];
  const monitor = createCpuMonitor(() => {
    const [total, idle, cpu] = samples.shift();
    return { total, idle, cpu, private: "secret" };
  });
  const lines = [];
  monitor.begin("build")();
  monitor.begin("verify")();
  monitor.begin("verify")();
  monitor.report(line => lines.push(line));
  const parsed = packagingProgress.parsePackagingTimings(Buffer.from(lines.join("")));
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0], /secret/);
  assert.ok(parsed.cpu.availableCpus > 0);
  assert.equal(parsed.cpu.buildBusyPermille, 750);
  assert.equal(parsed.cpu.verifyBusyPermille, 750);
  assert.equal(parsed.cpu.verifyCpuMs, 50);
  monitor.report(() => { throw new Error("pipe"); });
  const broken = createCpuMonitor(() => { throw new Error("unavailable"); });
  broken.begin("verify")();
  broken.report(line => lines.push(line));
  assert.equal(lines.length, 1);
  for (const invalid of [lines[0].replace("750", "1001"), lines[0].repeat(2), lines[0].trimEnd()]) {
    assert.equal(packagingProgress.parsePackagingTimings(Buffer.from(invalid)).cpu, undefined);
  }
});

test("PSI windows omit idle gaps, keep throttle independent and reject unsafe records", async () => {
  const { createCpuMonitor } = await import("./build-diagnostics.mjs");
  function render(pressures) {
    let total = 0, text = "";
    const monitor = createCpuMonitor(() => ({
      total: ++total, idle: 0, cpu: total, pressure: pressures.shift(),
      throttle: { group: "/private", counters: [total, total, total] },
    }));
    for (const phase of ["build", "verify", "verify"]) monitor.begin(phase)();
    monitor.report(line => { text += line; });
    return text;
  }
  const parse = text => packagingProgress.parsePackagingTimings(Buffer.from(text));
  const samples = [100, 5100, 20500, 23100, 40000, 42600];
  const report = render([...samples]);
  assert.deepEqual(parse(report).pressure, { buildPressureMs: 5, verifyPressureMs: 5 });
  const row = report.split("\n").find(line => line.startsWith("packaging-smoke: pressure ")) + "\n";
  assert.doesNotMatch(report, /private/);
  for (const corrupt of [row + row, row.trimEnd(), row.replace("=5", "=-1"), row.replace("=5", "=private")]) {
    assert.equal(parse(corrupt).pressure, undefined);
  }
  for (const last of [undefined, 39999, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    const failed = parse(render([...samples.slice(0, -1), last]));
    assert.equal(failed.pressure, undefined);
    assert.equal(failed.throttle.verifyPeriods, 2);
  }
});

test("cgroup v2 throttling measures build and repeated verify windows without exposing membership", async () => {
  const { createCpuMonitor, readCpuThrottle } = await import("./build-diagnostics.mjs");
  const sample = (periods, throttled, usec, group = "/private/secret") => readCpuThrottle(file => {
    if (file === "/proc/self/cgroup") return "0::" + group + "\n";
    assert.equal(file, "/sys/fs/cgroup/private/secret/cpu.stat");
    return `usage_usec 10\nnr_periods ${periods}\nnr_throttled ${throttled}\nthrottled_usec ${usec}\n`;
  });
  const render = values => {
    const lines = [];
    let total = 0;
    const monitor = createCpuMonitor(() => ({ total: ++total, idle: 0, cpu: total, throttle: values.shift() }));
    monitor.begin('build')();
    monitor.begin('verify')();
    monitor.begin('verify')();
    monitor.report(line => lines.push(line));
    return lines.join("");
  };
  const good = [sample(1, 0, 5), sample(10, 2, 3005), sample(20, 4, 5000), sample(30, 5, 6000),
    sample(40, 6, 7000), sample(42, 7, 9550)];
  const parse = text => packagingProgress.parsePackagingTimings(Buffer.from(text));
  const text = render([...good]);
  assert.doesNotMatch(text, /private|secret/);
  assert.deepEqual(parse(text).throttle, { buildPeriods: 9, buildThrottled: 2, buildThrottledUs: 3000,
    verifyPeriods: 12, verifyThrottled: 2, verifyThrottledUs: 3550 });
  for (const invalid of [text + text, text.trimEnd(), text.replace("=3000", "=-1"), text.replace("=3000", "=NaN")]) {
    assert.equal(parse(invalid).throttle, undefined);
  }
  for (const last of [undefined, sample(1, 0, 1), { ...good[5], group: "/other" }, sample(42, 7, "bad")]) {
    const parsed = parse(render([...good.slice(0, -1), last]));
    assert.equal(parsed.throttle, undefined);
    assert.equal(parsed.cpu.verifyBusyPermille, 1000);
  }
  for (const membership of ['1:cpu:/legacy', '0::/../../host', '0::/x\n0::/y']) {
    const calls = [];
    assert.equal(readCpuThrottle(file => { calls.push(file); return membership; }), undefined);
    assert.deepEqual(calls, ['/proc/self/cgroup']);
  }
  assert.equal(readCpuThrottle(() => { throw new Error('unavailable'); }), undefined);
});

test("Next trace build diagnostics select only bounded phase numbers from the current build", async () => {
  const { reportNextBuild } = await import("./build-diagnostics.mjs");
  await temporaryDirectory("build-trace-", async root => {
    const file = path.join(root, "trace");
    const records = [];
    const report = () => reportNextBuild(root, line => records.push(line));
    const span = (name, ms, start) => ({ name, traceId: "private", parentId: 1,
      timestamp: start * 1000, duration: ms * 1000, tags: { canary: "secret" } });
    const head = { ...span("next-build", 20, 1), id: 1, parentId: undefined };
    const rows = [span("worker-main-server", 3, 2), span("worker-main-edge-server", 1, 5),
      span("worker-main-client", 2, 6), span("verify-and-lint", 1, 8),
      span("verify-typescript-setup", 3, 8), span("static-generation", 2, 12),
      span("write-standalone-directory", 1, 19), head];
    const trace = JSON.stringify([{ ...head, traceId: "old" }]) + "\n" + JSON.stringify(rows) + "\n";
    await writeFile(file, trace);
    await report();
    assert.equal(records.length, 1);
    assert.doesNotMatch(records[0], /secret|private|canary|traceId/);
    const parse = text => packagingProgress.parsePackagingTimings(Buffer.from(text));
    assert.deepEqual(parse(records[0]).nextBuild, { nextMs: 20, serverMs: 3, edgeMs: 1, clientMs: 2,
      lintMs: 1, typesMs: 3, staticMs: 2, postStaticMs: 5, standaloneMs: 1 });
    const collection = span("ci-trace-collection", 12, 6), wait = span("ci-trace-wait", 4, 14);
    for (const extra of [[collection, wait], [collection, wait, wait], [collection],
      [collection, { ...wait, duration: -1 }], [collection, { ...wait, traceId: "other" }]]) {
      await writeFile(file, JSON.stringify([...rows, ...extra]));
      const out = [];
      await reportNextBuild(root, line => out.push(line));
      assert.equal(out.length, 1);
      const expected = extra.length === 2 && extra[1] === wait
        ? { ...parse(records[0]).nextBuild, traceCollectionMs: 12, traceWaitMs: 4 } : parse(records[0]).nextBuild;
      assert.deepEqual(parse(out[0]).nextBuild, expected);
    }
    // Workers reuse span IDs. Require unique names inside the right worker
    // window and project only the known numbers, never arbitrary tags.
    const compilers = ["server", "edge-server", "client"].flatMap((name, index) => {
      const start = [2, 5, 6][index];
      return ["webpack-compilation", "webpack-close"].map((phase, i) => ({
        ...span(phase, i ? 0.2 : [2, 0.7, 1.5][index], i ? [4, 5.8, 7.5][index] : start),
        id: 20 + i, parentId: 17, tags: { name, path: "private" },
      }));
    });
    const plugin = { ...span("node-file-trace-plugin", 1, 2), tags: { traceEntryCount: "28" } };
    const shutdown = span("ci-trace-shutdown", 1, 17);
    const details = async (extra, tag = "frontend-build: next") => {
      const out = [];
      await writeFile(file, JSON.stringify([...rows, collection, wait, ...extra]));
      await reportNextBuild(root, line => out.push(line.trim()), tag);
      assert.equal(out[0], tag + records[0].trim().slice("packaging-smoke: next".length) + " traceCollectionMs=12 traceWaitMs=4");
      return out.slice(1);
    };
    const webpack = "webpack serverCompileMs=2 serverCloseMs=0 edgeCompileMs=1 edgeCloseMs=0 clientCompileMs=2 clientCloseMs=0";
    const tracing = "file-trace pluginMs=1 collectMs=0 assetsMs=0 entries=28";
    const worker = "trace-worker traceWorkMs=11 shutdownMs=1";
    const hits = { statHits: "23", readlinkHits: "47", packageHits: "0" };
    const cache = "trace-cache statHits=23 readlinkHits=47 packageHits=0";
    const files = [span("collect-traced-files", 0.2, 3), span("create-trace-assets", 0.2, 3.5)];
    for (const tag of ["frontend-build: next", "packaging-smoke: next", "restart-next:"]) {
      assert.deepEqual(await details([...compilers, { ...compilers[0], traceId: "old" },
        { ...compilers[1], timestamp: 9000 }, plugin, ...files, shutdown], tag),
      [webpack, tracing, worker].map(line => tag.replace("next", line.split(" ")[0]) + line.slice(line.indexOf(" "))));
      Object.assign(collection.tags, hits);
      assert.deepEqual(await details([shutdown], tag),
        [worker, cache].map(line => tag.replace("next", line.split(" ")[0]) + line.slice(line.indexOf(" "))));
      for (const value of ["private", "1234567890", "-1", 23, undefined]) {
        collection.tags.statHits = value;
        assert.deepEqual(await details([shutdown], tag), [tag.replace("next", "trace-worker") + " traceWorkMs=11 shutdownMs=1"]);
      }
      collection.tags = { canary: "secret" };
    }
    const line = "packaging-smoke: " + cache + "\n";
    assert.deepEqual(parse(line).traceCache, { statHits: 23, readlinkHits: 47, packageHits: 0 });
    for (const bad of [line + line, line.trimEnd(), line.replace("=23", "=-1"), line.replace("=0", "=private")])
      assert.equal(parse(bad).traceCache, undefined);
    for (const invalid of [[...compilers, compilers[0]], compilers.slice(1),
      [...compilers.slice(1), { ...compilers[0], tags: { name: "bogus" } }],
      [plugin, ...files, plugin], [{ ...plugin, tags: { traceEntryCount: "28 private" } }, ...files],
      [shutdown, shutdown], [{ ...shutdown, timestamp: 18000 }]]) {
      assert.deepEqual(await details(invalid), []);
    }
    for (const bad of [records[0].repeat(2), records[0].replace("=20", "=-1"), records[0].trimEnd()]) {
      assert.equal(parse(bad).nextBuild, undefined);
    }
    await reportNextBuild(root, () => { throw new Error("pipe"); });
    for (const bad of ["", "secret", JSON.stringify([head]), JSON.stringify([...rows, rows[0]]),
      trace.replace('"duration":3000', '"duration":-1'), trace + " ".repeat(8 * 1024 * 1024)]) {
      await writeFile(file, bad);
      await report();
    }
    await writeFile(file, trace);
    await rename(file, file + ".old");
    await symlink("trace.old", file);
    await report();
    await rm(file);
    await report();
    assert.equal(records.length, 1);
  });
});

test("filesystem diagnostic reports only bounded counts and rates without changing old timing records", async () => {
  let clock = 0;
  const lines = [];
  const timer = packagingProgress.createPackagingOperationTimer({ now: () => clock, write: line => lines.push(line) });
  await timer.measure("dependency-clone", () => { clock += 100; });
  await timer.measure("stage-verify", () => { clock += 30; });
  await timer.measure("stage-verify", () => { clock += 50; });
  await timer.measure("private-root-removal", () => { clock += 12; });
  timer.finish({ workers: 4, files: 8, bytes: 1024, root: "secret" }, [
    { type: "directory" }, { type: "file", path: "private", size: 33 }, { type: "symlink", target: "canary" },
  ]);
  const row = lines.pop();
  const log = completeTimingLog() + lines.join("");
  const parse = extra => packagingProgress.parsePackagingTimings(Buffer.from(log + extra));
  assert.doesNotMatch(row, /private|secret|canary/);
  assert.deepEqual(parse(row), { ...parse(""), filesystem: {
    cloneWorkers: 4, cloneFiles: 8, cloneBytes: 1024, cloneFilesPerSecond: 80,
    stageFiles: 1, stageBytes: 33, stageFilesPerSecond: 25, removalMs: 12,
  } });
  for (const extra of [row + row, row.trimEnd(), row.replace("=8 ", "=-8 "),
    row.replace("=8 ", "=9007199254740992 "), row.replace("=8 ", "=canary ")]) {
    assert.deepEqual(parse(extra), parse(""));
  }
});

test("filesystem diagnostic write failures cannot fail successful operations", async () => {
  let attempted = false;
  const timer = packagingProgress.createPackagingOperationTimer({ write(line) {
    if (line.includes("filesystem ")) { attempted = true; throw new Error("closed pipe"); }
  } });
  assert.equal(await timer.measure("private-root-removal", () => 42), 42);
  timer.finish(undefined, []);
  assert.equal(attempted, true);
});

test("packaging timing projection preserves a complete sequence across command chunk tags", () => {
  const expected = timingNames.map((milestone, elapsedMs) => ({ milestone, elapsedMs }));
  const log = completeTimingLog();
  for (const chunks of [[log], [...log], [log.slice(0, 23), log.slice(23)]]) {
    const input = Buffer.from(chunks.map((chunk) => `[stdout] ${chunk}`).join(""));
    assert.deepEqual(packagingProgress.parsePackagingTimings(input), {
      schemaVersion: 1, availability: "complete", milestones: expected,
    });
  }
  const lateFailure = packagingProgress.parsePackagingTimings(Buffer.from(log + timingLine("failed", 20)));
  assert.equal(lateFailure.availability, "complete");
  assert.deepEqual(lateFailure.milestones.at(-1), { milestone: "failed", elapsedMs: 20 });
});

test("packaging timing projection never repairs tainted or partial sequences into completeness", () => {
  const log = completeTimingLog();
  for (const inserted of [
    timingLine("context-prepared", 0), timingLine("private-canary", 0),
    timingLine("build-complete", -1), timingLine("build-complete", "NaN"),
    timingLine("build-complete", "1.5"), timingLine("build-complete", Number.MAX_SAFE_INTEGER + 1),
    "packaging-smoke: milestone=private-canary\n",
    "private-canary " + timingLine("context-prepared", 0),
  ]) {
    const result = packagingProgress.parsePackagingTimings(Buffer.from(inserted + log));
    assert.equal(result.availability, "partial");
    assert.equal(result.reason, "invalid-sequence");
    assert.equal(JSON.stringify(result).includes("private-canary"), false);
    assert.ok(result.milestones.length <= 16);
  }
  for (const input of [
    log.replace(timingLine("build-complete", 1), ""),
    log.replace(timingLine("build-complete", 1), timingLine("build-complete", 100)),
    log.replace(timingLine("context-prepared", 0), timingLine("build-complete", 0) + timingLine("context-prepared", 1)),
    timingLine("failed", 0) + log,
    log.slice(0, -1),
  ]) {
    assert.equal(packagingProgress.parsePackagingTimings(Buffer.from(input)).availability, "partial");
  }
  const failed = packagingProgress.parsePackagingTimings(Buffer.from(
    timingLine("context-prepared", 0) + timingLine("failed", 1) +
    timingLine("cleanup-started", 2) + timingLine("cleanup-complete", 3) + timingLine("finalization-complete", 4),
  ));
  assert.equal(failed.availability, "partial");
  assert.equal(failed.reason, "failed-before-finalization");
  assert.equal(failed.milestones.length, 5);
});

test("packaging timing projection distinguishes failure before finalization from missing milestones", () => {
  const names = timingNames.flatMap((name) => name === "runtime-verified" ? [name, "failed"] : [name]);
  const milestones = names.map((milestone, elapsedMs) => ({ milestone, elapsedMs }));
  const log = milestones.map(({ milestone, elapsedMs }) => timingLine(milestone, elapsedMs)).join("");
  const parse = (input, options) => packagingProgress.parsePackagingTimings(Buffer.from(input), options);
  assert.deepEqual(parse(log), {
    schemaVersion: 1, availability: "partial", milestones, reason: "failed-before-finalization",
  });
  assert.equal(parse(completeTimingLog().replace(timingLine("build-complete", 1), "")).reason,
    "incomplete-sequence");
  assert.equal(parse(log + "packaging-smoke: milestone=unknown elapsedMs=16\n").reason, "invalid-sequence");
  assert.equal(parse(log, { truncated: true }).reason, "truncated");
});

test("packaging timing projection bounds bytes and excludes unrelated output and secrets", () => {
  const parse = packagingProgress.parsePackagingTimings;
  assert.deepEqual(parse(Buffer.from("[stderr] Bearer private-canary\n")), {
    schemaVersion: 1, availability: "unavailable", reason: "no-milestones", milestones: [],
  });
  assert.equal(parse(Buffer.from("private-canary\n" + completeTimingLog())).availability, "complete");
  for (const input of [
    Buffer.from(completeTimingLog() + "x".repeat(16_384)),
    Buffer.from("x".repeat(16_384) + completeTimingLog()),
  ]) {
    const result = parse(input);
    assert.equal(result.availability, "partial");
    assert.equal(result.reason, "truncated");
    assert.ok(Buffer.byteLength(JSON.stringify(result)) < 4096);
  }
  assert.equal(parse(Buffer.from(completeTimingLog()), { truncated: true }).availability, "partial");
});

const operationLine = (name, count = 0, elapsedMs = 0) =>
  `packaging-smoke: operation=${name} count=${count} elapsedMs=${elapsedMs}\n`;
const operationLog = () => packagingProgress.PACKAGING_OPERATIONS
  .map((name) => operationLine(name)).join("") + "packaging-smoke: operations=complete\n";

test("packaging operation timings preserve legacy milestones and require every fixed row", () => {
  const parse = (log, options) => packagingProgress.parsePackagingTimings(Buffer.from(log), options);
  const legacy = parse(completeTimingLog());
  assert.equal(Object.hasOwn(legacy, "operationTimings"), false);
  const log = operationLog();
  const expected = {
    schemaVersion: 1, availability: "complete",
    operations: packagingProgress.PACKAGING_OPERATIONS.map((operation) => ({ operation, count: 0, elapsedMs: 0 })),
  };
  for (const chunks of [[log], [...log], [log.slice(0, 17), log.slice(17)]]) {
    const result = parse(completeTimingLog() + chunks.map((chunk) => `[stdout] ${chunk}`).join(""));
    const { operationTimings, ...milestones } = result;
    assert.deepEqual(milestones, legacy);
    assert.deepEqual(operationTimings, expected);
  }
  const first = operationLine(packagingProgress.PACKAGING_OPERATIONS[0]);
  for (const changed of [log.replace(first, ""), log.replace("operations=complete\n", ""), log.slice(0, -1)]) {
    assert.equal(parse(completeTimingLog() + changed).operationTimings.availability, "partial");
  }
  assert.equal(parse(completeTimingLog() + log, { truncated: true }).operationTimings.reason, "truncated");
  assert.equal(parse(log.replace("operations=complete", "operations=partial")).operationTimings.reason, "collection-failed");
});

test("packaging operation timings reject malformed detail without tainting legacy milestone evidence", () => {
  const names = packagingProgress.PACKAGING_OPERATIONS;
  const log = operationLog();
  const first = operationLine(names[0]);
  const invalidRows = [
    operationLine("private-canary"), operationLine("milestone"), operationLine(names[0], -1), operationLine(names[0], "NaN"),
    operationLine(names[0], 1.5), operationLine(names[0], Number.MAX_SAFE_INTEGER + 1),
    operationLine(names[0], 1, -1), operationLine(names[0], 1, "Infinity"),
    operationLine(names[0], 1, 1.5), operationLine(names[0], 1, Number.MAX_SAFE_INTEGER + 1),
    operationLine(names[0], 0, 1), `private-canary ${first}`, first.trimEnd() + " private-canary\n",
  ];
  for (const detail of [
    ...invalidRows.map((row) => log.replace(first, row)),
    first + log, log.replace(first, "") + first,
    "packaging-smoke: operations=complete\n" + log,
    log + "packaging-smoke: operations=complete\n",
    log.replace("operations=complete", "operations=private-canary"),
  ]) {
    const result = packagingProgress.parsePackagingTimings(Buffer.from(completeTimingLog() + detail));
    assert.equal(result.availability, "complete");
    assert.equal(result.operationTimings.availability, "partial");
    assert.equal(result.operationTimings.reason, "invalid-sequence");
    assert.equal(JSON.stringify(result).includes("private-canary"), false);
    assert.ok(result.operationTimings.operations.length <= 20);
  }
  const truncated = packagingProgress.parsePackagingTimings(Buffer.from(log + "x".repeat(16_384)));
  assert.equal(truncated.operationTimings.reason, "truncated");
  assert.ok(Buffer.byteLength(JSON.stringify(truncated)) < 4096);
  const unfinished = packagingProgress.parsePackagingTimings(Buffer.from(completeTimingLog() + "packaging-smoke: operation=milestone"));
  assert.equal(unfinished.availability, "complete");
  assert.equal(unfinished.operationTimings.reason, "truncated");
});

for (const terminated of [true, false]) {
  test(`malformed milestone prefixes retain legacy failure despite operation text (terminated: ${terminated})`, () => {
    const malformed = "packaging-smoke: milestone=failed elapsedMs=15 packaging-smoke: operation=bad";
    const result = packagingProgress.parsePackagingTimings(Buffer.from(
      completeTimingLog() + malformed + (terminated ? "\n" : ""),
    ));
    assert.equal(result.availability, "partial");
    assert.equal(result.reason, terminated ? "invalid-sequence" : "truncated");
    assert.deepEqual(result.milestones,
      packagingProgress.parsePackagingTimings(Buffer.from(completeTimingLog())).milestones);
    assert.equal(result.operationTimings.availability, "partial");
  });
}

test("packaging operation timer counts settled attempts and preserves values and exact thrown objects", async () => {
  const lines = [];
  let clock = 0;
  const timer = packagingProgress.createPackagingOperationTimer({ now: () => clock, write: (line) => lines.push(line) });
  const value = {};
  let called = 0;
  assert.equal(await timer.measure("stage-verify", () => { called++; clock += 4; return value; }), value);
  for (const failure of [new Error("private-canary"), { private: "private-canary" }, undefined]) {
    for (const asynchronous of [false, true]) {
      let rejected = false;
      try {
        await timer.measure("stage-verify", () => {
          called++; clock += 3;
          if (asynchronous) return Promise.reject(failure);
          throw failure;
        });
      } catch (error) { rejected = true; assert.equal(error, failure); }
      assert.equal(rejected, true);
    }
  }
  timer.finish();
  timer.finish();
  assert.equal(called, 7);
  assert.equal(lines.length, packagingProgress.PACKAGING_OPERATIONS.length + 1);
  const parsed = packagingProgress.parsePackagingTimings(Buffer.from(lines.join(""))).operationTimings;
  assert.equal(parsed.availability, "complete");
  assert.deepEqual(parsed.operations.find((item) => item.operation === "stage-verify"),
    { operation: "stage-verify", count: 7, elapsedMs: 22 });
  assert.equal(lines.join("").includes("private-canary"), false);
});

test("packaging operation timer finishes pending work as bounded immutable partial evidence", async () => {
  const lines = [];
  const pending = Promise.withResolvers();
  const value = {};
  let clock = 0;
  let calls = 0;
  const timer = packagingProgress.createPackagingOperationTimer({ now: () => clock, write: (line) => lines.push(line) });
  const measured = timer.measure("stage-verify", () => { calls++; return pending.promise; });
  try {
    timer.finish();
    const emitted = [...lines];
    assert.equal(calls, 1);
    assert.equal(lines.length, packagingProgress.PACKAGING_OPERATIONS.length + 1);
    assert.ok(Buffer.byteLength(lines.join("")) < packagingProgress.PACKAGING_TIMING_MAX_BYTES);
    assert.deepEqual(packagingProgress.parsePackagingTimings(Buffer.from(lines.join(""))).operationTimings, {
      schemaVersion: 1, availability: "partial", reason: "collection-failed",
      operations: packagingProgress.PACKAGING_OPERATIONS.map((operation) => ({ operation, count: 0, elapsedMs: 0 })),
    });
    timer.finish();
    assert.deepEqual(lines, emitted);
    clock = 7;
    pending.resolve(value);
    assert.equal(await measured, value);
    assert.equal(calls, 1);
    assert.deepEqual(lines, emitted);
    timer.finish();
    assert.deepEqual(lines, emitted);
  } finally {
    pending.resolve(value);
    await measured;
  }
});

test("packaging operation timer permanently latches clock, overflow, label and writer failures", async () => {
  for (const clockValues of [
    [new Error("private-canary"), 0, 1, 2, 3], [0, 1, new Error("private-canary"), 2, 3],
    [0, 1, NaN, 2, 3], [0, 1, Infinity, 2, 3], [0, 2, 1, 3, 4],
    [0, 1, Number.MAX_SAFE_INTEGER + 1, 2, 3],
  ]) {
    const lines = [];
    const timer = packagingProgress.createPackagingOperationTimer({
      now: () => {
        const value = clockValues.shift() ?? 10;
        if (value instanceof Error) throw value;
        return value;
      },
      write: (line) => lines.push(line),
    });
    assert.equal(await timer.measure("stage-verify", () => "ok"), "ok");
    assert.equal(await timer.measure("stage-verify", () => "still-ok"), "still-ok");
    timer.finish();
    const result = packagingProgress.parsePackagingTimings(Buffer.from(lines.join(""))).operationTimings;
    assert.equal(result.availability, "partial");
    assert.equal(lines.join("").includes("private-canary"), false);
  }
  for (const failure of ["label", "writer"]) {
    const lines = [];
    let writes = 0;
    const timer = packagingProgress.createPackagingOperationTimer({
      now: () => 0,
      write: (line) => { if (failure === "writer" && writes++ === 1) throw new Error("private-canary"); lines.push(line); },
    });
    assert.equal(await timer.measure(failure === "label" ? "private-canary" : "stage-verify", () => 7), 7);
    timer.finish();
    const result = packagingProgress.parsePackagingTimings(Buffer.from(lines.join(""))).operationTimings;
    assert.equal(result.availability, "partial");
    assert.equal(lines.join("").includes("private-canary"), false);
  }
  const lines = [];
  let clock = 0;
  const overflowing = packagingProgress.createPackagingOperationTimer({ now: () => clock, write: (line) => lines.push(line) });
  // Nested spans can overflow a cumulative duration even when each clock value fits.
  await overflowing.measure("stage-verify", () => overflowing.measure("stage-verify", () => { clock = Number.MAX_SAFE_INTEGER; }));
  overflowing.finish();
  assert.equal(packagingProgress.parsePackagingTimings(Buffer.from(lines.join(""))).operationTimings.reason, "collection-failed");
});

test("packaging operation timer does not race cancellation or cleanup ahead of settlement", async () => {
  const controller = new AbortController();
  const reason = new Error("cancelled");
  const events = [];
  let settle;
  const timer = packagingProgress.createPackagingOperationTimer({ now: () => 0, write: () => {} });
  const measured = timer.measure("stage-verify", () => new Promise((resolve, reject) => {
    settle = () => { events.push("settled"); reject(controller.signal.reason); };
  }));
  const cleanup = measured.catch((error) => { assert.equal(error, reason); events.push("cleanup"); });
  controller.abort(reason);
  await Promise.resolve();
  assert.deepEqual(events, []);
  settle();
  await cleanup;
  assert.deepEqual(events, ["settled", "cleanup"]);
  timer.finish();
});

async function temporaryDirectory(prefix, operation) {
  const directory = await mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await operation(directory);
  } finally {
    async function makeWritable(candidate) {
      const info = await lstat(candidate).catch(() => null);
      if (!info || info.isSymbolicLink()) return;
      if (info.isDirectory()) {
        await chmod(candidate, 0o700).catch(() => {});
        for (const name of await readdir(candidate).catch(() => [])) {
          await makeWritable(path.join(candidate, name));
        }
      } else if (info.isFile()) {
        await chmod(candidate, 0o600).catch(() => {});
      }
    }
    await makeWritable(directory);
    await rm(directory, { recursive: true, force: true });
  }
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return `http://127.0.0.1:${address.port}`;
}

async function close(server) {
  if (!server.listening) return;
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}

test("packaging prebuild uses only its share of the active web budget", async () => {
  await temporaryDirectory("packaging-budget-", async root => {
    let now = 0;
    const generate = ms => generatePackagingInputs(root, {}, undefined, async () => {},
      async (_env, _stop, budget) => {
        assert.equal(budget, 600_000);
        now += ms;
      }, () => now);
    assert.equal(await generate(2300.25), 597699);
    await assert.rejects(generate(600_000), /web build deadline/);
    const { scripts } = JSON.parse(await readFile(path.join(repositoryRoot, "apps/web/package.json"), "utf8"));
    assert.equal(scripts.prebuild, "node ../../scripts/check-toolchain.mjs && pnpm run codegen");
    assert.equal(scripts.build, "node ../../scripts/local-migration/build-next.mjs");
    for (const hook of ["preprebuild", "postprebuild", "postbuild"]) assert.equal(scripts[hook], undefined);
    assert.throws(() => assertApprovedPackagingChildCommand("web-build",
      ["pnpm", "--filter", "web", "build"]), /allowlist/);
  });
});

for (const failure of ["copy", "deploy", "abort", null]) {
  test(`standalone copy and both deployments overlap and drain on ${failure ?? 'success'}`, async () => {
    await temporaryDirectory("packaging-overlap-", async root => {
      const controller = new AbortController();
      const ready = Promise.withResolvers();
      const stopped = [];
      let count = 0;
      const task = async (name, signal) => {
        if (++count === 3) ready.resolve();
        await waitWithTimeout(ready.promise, 2000, "missing staging peer");
        if (name === failure) throw new Error("staging failure");
        if (failure === "abort") controller.abort(new Error("staging failure"));
        if (failure && !signal.aborted) await waitWithTimeout(new Promise(resolve =>
          signal.addEventListener("abort", resolve, { once: true })), 2000, "staging peer not stopped");
        await new Promise(resolve => setImmediate(resolve));
        stopped.push(name);
      };
      const work = deployPackagingOutputs(root, {}, controller.signal,
        (_, stop) => task("deploy", stop), (_, stop) => task("ui", stop), stop => task("copy", stop));
      if (failure) await assert.rejects(work, /staging failure/);
      else await work;
      assert.deepEqual(stopped.sort(), ["copy", "deploy", "ui"].filter(name => name !== failure));
    });
  });
}

for (const [phase, runPair] of [
  ["builds", buildPackagingOutputs], ["generators", generatePackagingInputs],
  ["deployments", (...args) => deployPackagingOutputs(...args, async () => {})],
]) {
  test(`packaging ${phase} overlap with separate writable homes, caches and temporary files`, async () => {
    await temporaryDirectory("packaging-builds-", async runtimeRoot => {
      const env = { DATABASE_URL: "backend-only", npm_config_package_import_method: "copy", npm_config_store_dir: "/store", TMPDIR: "/caller", COREPACK_HOME: "/prepared",
        npm_config_offline: "true", NEXT_PUBLIC_BACKEND_URL: "http://127.0.0.1:3000" };
      const started = Promise.withResolvers();
      const environments = [];
      const build = async (child, signal) => {
        assert.equal(signal.aborted, false);
        environments.push(child);
        if (environments.length === 2) started.resolve();
        await waitWithTimeout(started.promise, 2000, "builds did not overlap");
        assert.equal(child.COREPACK_HOME, env.COREPACK_HOME);
        assert.equal(child.npm_config_offline, "true");
        assert.equal(child.npm_config_package_import_method, "copy");
        assert.equal(child.npm_config_store_dir, "/store");
        assert.equal(child.NEXT_PUBLIC_BACKEND_URL, env.NEXT_PUBLIC_BACKEND_URL);
        assert.equal(child.TMPDIR, child.TEMP);
        assert.equal(child.TMP, child.TEMP);
        await writeFile(path.join(child.TMPDIR, "same-name"), "private", { flag: "wx" });
      };
      await runPair(runtimeRoot, env, undefined,
        (child, signal) => { assert.equal(child.DATABASE_URL, phase === "deployments" ? undefined : env.DATABASE_URL); return build(child, signal); },
        (child, signal) => { assert.ok(!("DATABASE_URL" in child)); return build(child, signal); });
      for (const key of ["HOME", "TMPDIR", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"]) {
        assert.notEqual(environments[0][key], environments[1][key]);
        for (const child of environments) assert.ok(child[key].startsWith(runtimeRoot + path.sep));
      }
      assert.equal(env.TMPDIR, "/caller");
    });
  });

  for (const reason of ["failure", "abort"]) {
    test(`parallel packaging ${phase} stop and drain the other command on ${reason}`, async () => {
      await temporaryDirectory("packaging-build-stop-", async root => {
        const controller = new AbortController();
        const error = new Error(reason);
        const ready = Promise.withResolvers();
        let drained = false;
        const result = runPair(root, {}, controller.signal, async () => {
          await ready.promise;
          if (reason === "abort") controller.abort(error);
          else throw error;
        }, async (_, signal) => {
          const cancelled = new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
          ready.resolve();
          await waitWithTimeout(cancelled, 2000, "sibling did not stop");
          await new Promise(resolve => setImmediate(resolve));
          drained = true;
        });
        await assert.rejects(result, e => e === error);
        assert.equal(drained, true);
      });
    });
  }

  for (const reason of ["failure", "abort"]) {
    test(`parallel packaging ${phase} retain command cleanup errors after ${reason}`, async () => {
      await temporaryDirectory("packaging-build-log-", async root => {
        const controller = new AbortController();
        const primary = Object.assign(new Error(reason), { exitCode: 124 });
        const cleanup = new Error("command log did not close");
        const ready = Promise.withResolvers();
        const result = runPair(root, {}, controller.signal, async () => {
          await ready.promise;
          if (reason === "abort") controller.abort(primary);
          else throw primary;
        }, async (_, signal) => {
          const stopped = new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
          ready.resolve();
          await waitWithTimeout(stopped, 2000, "sibling did not stop");
          throw combineFailures(new Error("command aborted", { cause: signal.reason }), [cleanup], "command");
        });
        await assert.rejects(result, error => {
          assert.equal(error.primaryError, primary);
          assert.equal(error.exitCode, primary.exitCode);
          assert.deepEqual(error.secondaryErrors, [cleanup]);
          return true;
        });
      });
    });
  }
}

test("both traced payloads require the generated regular CommonJS package marker", async () => {
  const { assertNextModuleType } = await import("./packaging-smoke.mjs");
  await temporaryDirectory("traced-package-", async root => {
    const next = path.join(root, ".next");
    const file = path.join(next, "package.json");
    await mkdir(next);
    await assert.rejects(assertNextModuleType(root), /regular file/);
    await writeFile(file, '{"type":"module"}');
    await assert.rejects(assertNextModuleType(root), /commonjs/);
    await writeFile(file, '{"type":"commonjs"}');
    await assertNextModuleType(root);
    await rename(file, file + ".original");
    await symlink("package.json.original", file);
    await assert.rejects(assertNextModuleType(root), /regular file/);
  });
});

test("Next standalone configuration is module-relative and derives apps/web", async () => {
  const source = await readFile(
    path.join(repositoryRoot, "apps/web/next.config.mjs"),
    "utf8",
  );
  assert.match(source, /output:\s*["']standalone["']/);
  const { default: config } = await import("../../apps/web/next.config.mjs");
  assert.equal(config.experimental.parallelServerBuildTraces, true);
  assert.equal(config.experimental.parallelServerCompiles, true);
  assert.equal(config.outputFileTracingRoot, repositoryRoot);
  assert.equal(config.outputFileTracingExcludes, undefined);
  assert.match(source, /fileURLToPath\(import\.meta\.url\)/);
  assert.doesNotMatch(source, /process\.cwd\(/);

  const layout = deriveStandaloneLayout({
    repositoryRoot: "/private/source",
    webRoot: "/private/source/apps/web",
    stageRoot: "/private/stage",
  });
  assert.deepEqual(layout, {
    appRelativePath: "apps/web",
    standaloneRoot: "/private/source/apps/web/.next/standalone",
    stagedWebRoot: "/private/stage/web",
    stagedAppRoot: "/private/stage/web/apps/web",
    serverEntrypoint: "/private/stage/web/apps/web/server.js",
  });
  assert.throws(
    () =>
      deriveStandaloneLayout({
        repositoryRoot: "/private/source",
        webRoot: "/private/other/web",
        stageRoot: "/private/stage",
      }),
    /apps\/web/,
  );
});

test("aggregate gate workspace ownership requires matching durable records", async () => {
  await temporaryDirectory("packaging-gate-ownership-test-", async (root) => {
    const canonicalRoot = await realpath(root);
    const workspace = path.join(canonicalRoot, "workspace");
    const workspaceMarkerPath = path.join(
      workspace,
      ".git",
      "lmbg-workspace-owner.json",
    );
    const ownershipMarkerPath = path.join(
      canonicalRoot,
      "workspace-ownership.json",
    );
    const corepackHome = path.join(canonicalRoot, "corepack-home");
    await mkdir(path.dirname(workspaceMarkerPath), {
      recursive: true,
      mode: 0o700,
    });
    await mkdir(corepackHome, { mode: 0o700 });
    const workspaceInfo = await lstat(workspace);
    const ownershipMarker = "a".repeat(48);
    const workspaceMarker = {
      schemaVersion: 1,
      workspace,
      ownershipMarker,
      device: String(workspaceInfo.dev),
      inode: String(workspaceInfo.ino),
    };
    const ownershipRecord = {
      schemaVersion: 1,
      workspace,
      ownershipMarker,
      ownershipMarkerPath,
      workspaceMarkerPath,
      device: workspaceMarker.device,
      inode: workspaceMarker.inode,
    };
    const environment = {
      MIGRATION_PACKAGING_GATE_WORKSPACE: workspace,
      MIGRATION_PACKAGING_GATE_OWNERSHIP_MARKER: ownershipMarker,
      MIGRATION_PACKAGING_GATE_OWNERSHIP_FILE: ownershipMarkerPath,
      MIGRATION_PACKAGING_COREPACK_HOME: corepackHome,
    };
    const writePrivateJson = (filePath, value) =>
      writeFile(filePath, `${JSON.stringify(value)}\n`, { mode: 0o600 });

    await writePrivateJson(workspaceMarkerPath, workspaceMarker);
    await writePrivateJson(ownershipMarkerPath, ownershipRecord);
    assert.deepEqual(
      await verifyGateWorkspaceOwnership(workspace, environment),
      {
        workspace,
        marker: ownershipMarker,
        markerPath: ownershipMarkerPath,
        corepackHome,
      },
    );

    await writePrivateJson(workspaceMarkerPath, {
      ...workspaceMarker,
      ownershipMarker: "b".repeat(48),
    });
    await assert.rejects(
      verifyGateWorkspaceOwnership(workspace, environment),
      /workspace ownership did not verify/,
    );
    await writePrivateJson(workspaceMarkerPath, workspaceMarker);

    await rm(workspaceMarkerPath);
    await assert.rejects(
      verifyGateWorkspaceOwnership(workspace, environment),
      /workspace ownership did not verify/,
    );
    await writePrivateJson(workspaceMarkerPath, workspaceMarker);

    await writePrivateJson(ownershipMarkerPath, {
      ...ownershipRecord,
      ownershipMarkerPath: path.join(canonicalRoot, "replacement.json"),
    });
    await assert.rejects(
      verifyGateWorkspaceOwnership(workspace, environment),
      /ownership record did not verify/,
    );
    await writePrivateJson(ownershipMarkerPath, {
      ...ownershipRecord,
      workspaceMarkerPath: path.join(workspace, ".git", "replacement.json"),
    });
    await assert.rejects(
      verifyGateWorkspaceOwnership(workspace, environment),
      /ownership record did not verify/,
    );
  });
});

test("diagnostic sanitation preserves lifecycle controls under colliding canaries", async () => {
  await temporaryDirectory("packaging-lifecycle-redaction-test-", async (root) => {
    const canaries = [
      "admin",
      "database",
      "passed",
      "postgres",
      "1",
      "true",
      "null",
    ];
    const journal = await createResourceLifecycleJournal(root, { canaries });
    await journal.acquiring({
      id: "administration",
      type: "external-administration",
      owned: false,
      identity: { source: "admin database passed postgres" },
      recovery: "admin database passed postgres",
    });
    await journal.acquired("administration");
    await journal.cleanupFinished("administration", {
      status: "not-owned",
    });
    await journal.acquiring({
      id: "database",
      type: "owned-test-database",
      owned: true,
      identity: {
        value: "admin database passed postgres",
        generation: 1,
        ready: true,
        optional: null,
      },
      recovery: "admin database passed postgres",
    });
    await journal.acquired("database");
    await journal.cleanupFinished("database", { status: "removed" });
    await journal.finish("passed");

    await sanitizeDiagnostics(root, canaries);
    const persisted = JSON.parse(await readFile(journal.filePath, "utf8"));
    assert.equal(persisted.status, "passed");
    assert.deepEqual(
      persisted.resources.map(({ id, type, status, cleanup }) => ({
        id,
        type,
        status,
        cleanup: cleanup.status,
      })),
      [
        {
          id: "administration",
          type: "external-administration",
          status: "acquired",
          cleanup: "not-owned",
        },
        {
          id: "database",
          type: "owned-test-database",
          status: "acquired",
          cleanup: "removed",
        },
      ],
    );
    assert.equal(persisted.resources[1].identity.generation, 1);
    assert.equal(persisted.resources[1].identity.ready, true);
    assert.equal(persisted.resources[1].identity.optional, null);
    const inspectionValues = await diagnosticContents(root);
    assert.doesNotThrow(() =>
      assertNoCanaryLeak(inspectionValues, canaries),
    );
  });
});

test("packaging operations create private files and restore the caller umask", async () => {
  const before = process.umask();
  assert.equal(
    await withPrivateFileCreationMask(async () => {
      assert.equal(process.umask(), 0o077);
      return "private";
    }),
    "private",
  );
  assert.equal(process.umask(), before);
  await assert.rejects(
    withPrivateFileCreationMask(async () => {
      assert.equal(process.umask(), 0o077);
      throw new Error("forced private operation failure");
    }),
    /forced private operation failure/,
  );
  assert.equal(process.umask(), before);
});

test("backend deploy command policy permits exactly one offline production target", () => {
  assert.deepEqual(BACKEND_DEPLOY_ARGV_PREFIX, [
    "pnpm",
    "--offline",
    "--filter",
    "backend",
    "deploy",
    "--prod",
  ]);
  assert.deepEqual(buildBackendDeployArgv("/private/stage/backend"), [
    ...BACKEND_DEPLOY_ARGV_PREFIX,
    "/private/stage/backend",
  ]);
  assert.throws(
    () => buildBackendDeployArgv("relative/backend"),
    /absolute/,
  );

  const context = {
    repositoryRoot: "/private/repository",
    sourceRoot: "/private/source",
    stageBackend: "/private/stage/backend",
    stageLocalUi: "/private/stage/local-ui",
  };
  for (const id of PACKAGING_CHILD_COMMAND_IDS) {
    const argv = approvedPackagingChildArgv(id, context);
    assert.deepEqual(
      assertApprovedPackagingChildCommand(id, argv, context),
      argv,
    );
  }
  assert.throws(() => assertApprovedPackagingChildCommand("chromium-install",
    ["/usr/bin/nice", "-n", "10", process.execPath, "scripts/local-migration/ci-install-chromium.mjs", "web"]), /allowlist/);
  assert.throws(() => assertApprovedPackagingChildCommand("chromium-install",
    ["/usr/bin/nice", "-n", "-1", process.execPath, "scripts/local-migration/ci-install-chromium.mjs", "smoke"]), /allowlist/);
  const rejected = [
    ["pnpm", "--filter", "backend", "deploy", "--prod", context.stageBackend],
    ["pnpm", "install", "--frozen-lockfile"],
    ["npm", "install"],
    [...buildBackendDeployArgv(context.stageBackend), "--extra-materializer"],
    ["curl", "https://packages.invalid/archive.tgz"],
    ["node", "scripts/contact-live-provider.mjs"],
  ];
  for (const argv of rejected) {
    assert.throws(
      () => assertApprovedPackagingChildCommand("backend-deploy", argv, context),
      /does not match its allowlist/,
    );
  }
  assert.throws(
    () => assertApprovedPackagingChildCommand("second-materializer", [], context),
    /unapproved packaging child command id/,
  );
});

const ciPackaging = {
  GITHUB_ACTIONS: "true", GITHUB_JOB: "packaging", RUNNER_OS: "Linux",
  PACKAGING_RUNNER: "github-hosted", RUNNER_TEMP: "/runner", PLAYWRIGHT_BROWSERS_PATH: "/runner/playwright",
  HOME: "/home", PATH: "/bin", LANG: "C", DATABASE_URL: "private", MIGRATION_TEST_ADMIN_URL: "private",
  GITHUB_TOKEN: "private", PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS: "1",
};

test("only validated direct hosted Linux packaging lowers backend build priority", async () => {
  const { preparePackagingBuild } = await import("./packaging-smoke.mjs");
  const backend = ["pnpm", "--filter", "backend", "build"];
  const lowered = ["/usr/bin/nice", "-n", "5", ...backend];
  for (const [env, mode, platform, expected] of [
    [ciPackaging, "direct", "linux", true], [ciPackaging, "aggregate-gate", "linux", false],
    [ciPackaging, "direct", "darwin", false], [{}, "direct", "linux", false],
  ]) {
    let calls = 0;
    await preparePackagingBuild(env, "/diagnostics", undefined, async (signal, yieldToWeb) => {
      calls++;
      assert.equal(yieldToWeb, expected);
      assert.deepEqual(approvedPackagingChildArgv("backend-build", { yieldToWeb }), expected ? lowered : backend);
      assert.deepEqual(approvedPackagingChildArgv("web-prebuild"), ["pnpm", "--filter", "web", "run", "prebuild"]);
      assert.deepEqual(approvedPackagingChildArgv("web-build", { yieldToWeb }),
        ["pnpm", "--filter", "web", "exec", "node", "../../scripts/local-migration/build-next.mjs"]);
      for (const bad of [expected ? backend : lowered, ["/usr/bin/nice", "-n", "-1", ...backend], [...lowered, "--extra"]]) {
        assert.throws(() => assertApprovedPackagingChildCommand("backend-build", bad, { yieldToWeb }), /allowlist/);
      }
    }, { mode, platform, install: async () => ({ outputTail: "" }), probe: () => ({ executable: "/test" }) });
    assert.equal(calls, 1);
  }
});

test("packaging overlaps builds with private Chromium and checks its version before continuing", { timeout: 5000 }, async () => {
  const { preparePackagingBuild } = await import("./packaging-smoke.mjs");
  const building = Promise.withResolvers(), installing = Promise.withResolvers();
  let built = false, installed = false;
  const result = await preparePackagingBuild(ciPackaging, "/diagnostics", undefined, async signal => {
    building.resolve();
    await installing.promise;
    signal.throwIfAborted();
    built = true;
  }, {
    async install(argv, options) {
      assert.deepEqual(argv, ["/usr/bin/nice", "-n", "10", process.execPath, "scripts/local-migration/ci-install-chromium.mjs", "smoke"]);
      assert.equal(options.cwd, repositoryRoot);
      assert.equal(options.timeoutMs, 600_000);
      assert.deepEqual(options.env, { CI: "true", PATH: "/bin", HOME: "/home", LANG: "C", PLAYWRIGHT_BROWSERS_PATH: "/runner/playwright" });
      installing.resolve();
      await building.promise;
      installed = true;
      return { outputTail: "" };
    },
    probe(root, environment, browserRoot) {
      assert.equal(root, repositoryRoot);
      assert.ok(built && installed);
      assert.equal(browserRoot, ciPackaging.PLAYWRIGHT_BROWSERS_PATH);
      return { executable: browserRoot + "/chrome" };
    },
  });
  assert.equal(result.LOCAL_UI_BROWSER_EXECUTABLE, "/runner/playwright/chrome");
  assert.equal(ciPackaging.LOCAL_UI_BROWSER_EXECUTABLE, undefined);
});

test("packaging preserves local setup and refuses an ambiguous CI browser", async () => {
  const { preparePackagingBuild } = await import("./packaging-smoke.mjs");
  const local = { LOCAL_UI_BROWSER_EXECUTABLE: "/local/chrome" };
  const prepare = environment => preparePackagingBuild(environment, "/diagnostics", undefined,
    () => assert.equal(environment, local), { install: () => assert.fail("unexpected install") });
  assert.equal(await prepare(local), local);
  for (const overrides of [
    { RUNNER_OS: "macOS" }, { PACKAGING_RUNNER: "self-hosted" }, { PACKAGING_RUNNER: undefined },
    { LOCAL_UI_BROWSER_EXECUTABLE: "/other" }, { GITHUB_JOB: "restart" }, { GITHUB_ACTIONS: "false" },
    { RUNNER_TEMP: "relative" }, { PLAYWRIGHT_BROWSERS_PATH: "/other" },
  ]) await assert.rejects(prepare({ ...ciPackaging, ...overrides }), /packaging browser/);
});

for (const failure of ["build", "install", "interrupt"]) {
  test("packaging cancels and drains browser and build on " + failure, { timeout: 5000 }, async () => {
    const { preparePackagingBuild } = await import("./packaging-smoke.mjs");
    const controller = new AbortController();
    const ready = Promise.withResolvers(), reason = new Error(failure);
    let drained = false;
    async function run(name, signal) {
      if (name === failure || (failure === "interrupt" && name === "install")) {
        await ready.promise;
        if (failure === "interrupt") controller.abort(reason);
        throw reason;
      }
      const stopped = new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
      ready.resolve();
      await stopped;
      await new Promise(resolve => setImmediate(resolve));
      drained = true;
      signal.throwIfAborted();
    }
    await assert.rejects(preparePackagingBuild(ciPackaging, "/diagnostics", controller.signal,
      signal => run("build", signal), {
        install: (_, options) => run("install", options.signal),
        probe: () => assert.fail("unexpected browser probe"),
      }), error => error === reason);
    assert.ok(drained);
  });
}

test("packaging tools force copied pnpm imports and staged Node disables global search", async () => {
  const packaging = await import("./packaging-smoke.mjs");
  assert.equal(typeof packaging.strictToolEnvironment, "function");
  assert.equal(typeof packaging.buildPackagedNodeArgv, "function");
  const environment = packaging.strictToolEnvironment(
    { PATH: "/usr/bin", AUTH0_CLIENT_SECRET: "must-not-pass-through" },
    {
      home: "/private/tool-home",
      corepackHome: "/private/corepack",
      storeRoot: "/private/pnpm-store",
      proxyOrigin: "http://127.0.0.1:4100",
    },
  );
  assert.equal(environment.npm_config_package_import_method, "copy");
  assert.equal(environment.npm_config_offline, "true");
  assert.equal("AUTH0_CLIENT_SECRET" in environment, false);
  assert.deepEqual(
    packaging.buildPackagedNodeArgv("/private/stage/server.js"),
    ["--no-global-search-paths", "/private/stage/server.js"],
  );
  assert.throws(
    () => packaging.buildPackagedNodeArgv("relative/server.js"),
    /absolute/,
  );
});

test("every packaging subprocess has materializer policy or a reviewed helper census", async () => {
  const source = await readFile(
    path.join(repositoryRoot, "scripts/local-migration/packaging-smoke.mjs"),
    "utf8",
  );
  const ids = [
    ...source.matchAll(
      /assertApprovedPackagingChildCommand\(\s*"([^"]+)"/g,
    ),
  ].map((match) => match[1]);
  assert.deepEqual(ids.sort(), [...PACKAGING_CHILD_COMMAND_IDS].sort());
  assert.equal(
    [...source.matchAll(/\brunCommand\s*\(/g)].length,
    PACKAGING_CHILD_COMMAND_IDS.length,
    "a packaging runCommand callsite bypassed the exact command policy",
  );

  assert.match(
    source,
    /import \{ execFile, spawn \} from "node:child_process";/,
  );
  assert.equal(
    [...source.matchAll(/node:child_process/g)].length,
    2,
    "only the smoke runner and its embedded orphan-process fixture may import child_process",
  );
  assert.match(source, /'import \{ spawn \} from "node:child_process";'/);
  assert.equal([...source.matchAll(/\bexecFile\s*\(/g)].length, 0);
  assert.equal([...source.matchAll(/\bexecFileAsync\s*\(/g)].length, 2);
  assert.match(source, /const result = await execFileAsync\("git", args, \{/);
  assert.match(source, /execFileAsync\(executable, args, options\);/);
  assert.equal([...source.matchAll(/\bspawn\s*\(/g)].length, 2);
  assert.match(
    source,
    /const child = spawn\(process\.execPath, buildPackagedNodeArgv\(entrypoint\), \{/,
  );
  assert.match(
    source,
    /const child = spawn\(process\.execPath, \[new URL\("\.\/grandchild\.mjs"/,
  );

  const restartSource = await readFile(
    path.join(repositoryRoot, "scripts/local-migration/restart-smoke.mjs"),
    "utf8",
  );
  const tlsStart = restartSource.indexOf(
    "export async function createTlsFixture",
  );
  const tlsEnd = restartSource.indexOf(
    "export async function startJwksFixture",
    tlsStart,
  );
  assert.ok(tlsStart >= 0 && tlsEnd > tlsStart);
  const tlsSource = restartSource.slice(tlsStart, tlsEnd);
  assert.equal([...tlsSource.matchAll(/\brunCommand\s*\(/g)].length, 3);
  assert.deepEqual(
    [...tlsSource.matchAll(/"openssl", "(req|x509)"/g)].map(
      (match) => match[1],
    ),
    ["req", "req", "x509"],
  );

  const databaseSource = await readFile(
    path.join(repositoryRoot, "scripts/local-migration/test-database.mjs"),
    "utf8",
  );
  const administrationStart = databaseSource.indexOf(
    "export async function prepareTestAdministration",
  );
  assert.ok(administrationStart >= 0);
  const administrationSource = databaseSource.slice(administrationStart);
  assert.equal(
    [...administrationSource.matchAll(/\bcommandRunner\s*\(/g)].length,
    5,
  );
  for (const fragment of [
    '"context", "inspect", "default"',
    '"image", "inspect", image',
    '"container",\n          "inspect"',
    '"rm", "--force", containerId',
    '"run",\n          "--pull=never"',
  ]) {
    assert.ok(
      administrationSource.includes(fragment),
      `missing reviewed Docker helper command fragment: ${fragment}`,
    );
  }

  const modelSource = await readFile(path.join(repositoryRoot, 'scripts/local-migration/local-model-smoke.mjs'), 'utf8');
  assert.equal([...modelSource.matchAll(/\bspawnSync\s*\(/g)].length, 1);
  assert.match(modelSource, /spawnSync\('openssl', \['req', '-x509'/);
  assert.match(modelSource, /stdio: 'ignore', timeout: 15000/);
  assert.equal([...modelSource.matchAll(/\bcreateGatedNodeChild\s*\(/g)].length, 1);

  const mcpSource = await readFile(path.join(repositoryRoot, 'scripts/local-migration/local-mcp-smoke.mjs'), 'utf8');
  assert.equal([...mcpSource.matchAll(/\bcreateGatedNodeChild\s*\(/g)].length, 1);
  assert.equal([...mcpSource.matchAll(/\b(?:spawn|spawnSync|exec|execFile)\s*\(/g)].length, 0);
  assert.match(mcpSource, /createSmokeModelCredentials\(modelRoot\)/);

  const localIdentitySource = await readFile(
    path.join(repositoryRoot, "scripts/local-migration/local-identity-smoke.mjs"),
    "utf8",
  );
  assert.match(
    localIdentitySource,
    /import \{ spawn \} from "node:child_process";/,
  );
  assert.equal(
    [...localIdentitySource.matchAll(/\bspawn\s*\(/g)].length,
    1,
    "the local identity helper must retain one reviewed process launcher",
  );
  assert.equal(
    [...localIdentitySource.matchAll(/\bcommandRunner\s*\(/g)].length,
    6,
    "the local identity helper Docker command census changed",
  );
  for (const fragment of [
    '"context",\n        "inspect",',
    '"image", "inspect", image',
    '"run",',
    '"container",\n          "inspect",',
    '"exec",\n            "--user",',
    '"rm", "--force", containerId',
  ]) {
    assert.ok(
      localIdentitySource.includes(fragment),
      `missing reviewed local identity Docker command fragment: ${fragment}`,
    );
  }
});

test("direct caller integrity covers ignored outputs and every copied input tree", async () => {
  await temporaryDirectory("packaging-direct-integrity-test-", async (root) => {
    const storeRoot = path.join(root, "pnpm-store");
    const sourceCorepack = path.join(root, "source-corepack");
    const expectedRelative = [
      "node_modules",
      "apps/backend/node_modules",
      "apps/web/node_modules",
      "apps/local-orchestrator/node_modules",
      "apps/backend/dist",
      "apps/web/.next",
      "apps/backend/src/generated/prisma",
      "apps/web/lib/generated",
    ];
    for (const relative of [...expectedRelative, "dirty.txt"]) {
      const target = path.join(root, relative);
      await mkdir(path.dirname(target), { recursive: true });
      if (path.extname(target)) await writeFile(target, "sentinel\n");
      else {
        await mkdir(target, { recursive: true });
        await writeFile(path.join(target, "sentinel"), "unchanged\n");
      }
    }
    for (const target of [storeRoot, sourceCorepack]) {
      await mkdir(target);
      await writeFile(path.join(target, "sentinel"), "unchanged\n");
    }
    const paths = directCallerIntegrityPaths({
      repositoryRoot: root,
      presentFiles: ["dirty.txt"],
      storeRoot,
      sourceCorepack,
    });
    for (const relative of expectedRelative) {
      assert.ok(paths.includes(path.join(root, relative)));
    }
    assert.ok(paths.includes(storeRoot));
    assert.ok(paths.includes(sourceCorepack));
    const snapshot = await captureCallerIntegrity(paths);
    await writeFile(path.join(root, "apps/backend/dist/sentinel"), "mutated\n");
    await assert.rejects(assertCallerIntegrity(snapshot), /apps\/backend\/dist/);
  });
});

test("diagnostics require a newly owned directory and never adopt existing content", async () => {
  await temporaryDirectory("packaging-diagnostics-ownership-test-", async (root) => {
    const existing = path.join(root, "existing");
    const sentinel = path.join(existing, "sentinel.txt");
    await mkdir(existing);
    await writeFile(sentinel, "untouched\n", { mode: 0o644 });
    await assert.rejects(
      preparePackagingDiagnosticsDirectory(existing),
      /must be a new directory owned by this run/,
    );
    assert.equal(await readFile(sentinel, "utf8"), "untouched\n");
    assert.equal((await stat(sentinel)).mode & 0o777, 0o644);

    const symlinkPath = path.join(root, "linked");
    await symlink(existing, symlinkPath);
    await assert.rejects(
      preparePackagingDiagnosticsDirectory(symlinkPath),
      /must be a new directory owned by this run/,
    );

    const protectedRoot = path.join(root, "protected");
    await mkdir(protectedRoot);
    const protectedDiagnostics = path.join(protectedRoot, "diagnostics");
    await assert.rejects(
      preparePackagingDiagnosticsDirectory(protectedDiagnostics, {
        protectedRoots: [protectedRoot],
      }),
      /outside repository, dependency, and store roots/,
    );
    await assert.rejects(lstat(protectedDiagnostics), /ENOENT/);
    const protectedAlias = path.join(root, "protected-alias");
    await symlink(protectedRoot, protectedAlias);
    await assert.rejects(
      preparePackagingDiagnosticsDirectory(
        path.join(protectedAlias, "through-symlink"),
        { protectedRoots: [protectedRoot] },
      ),
      /outside repository, dependency, and store roots/,
    );
    assert.deepEqual(await readdir(protectedRoot), []);

    const owned = await preparePackagingDiagnosticsDirectory(
      path.join(root, "new-diagnostics"),
    );
    assert.equal(
      await assertPackagingDiagnosticsOwnership(owned),
      await realpath(owned.directory),
    );
    await writeFile(
      owned.markerPath,
      `${JSON.stringify({ schemaVersion: 1, directory: owned.directory, nonce: "wrong" })}\n`,
    );
    await assert.rejects(
      assertPackagingDiagnosticsOwnership(owned),
      /marker did not verify/,
    );
  });
});

test("diagnostics allocation rolls back when private preparation fails", async () => {
  await temporaryDirectory("packaging-diagnostics-rollback-test-", async (root) => {
    const requested = path.join(root, "diagnostics");
    await assert.rejects(
      preparePackagingDiagnosticsDirectory(requested, {
        async setPrivateMode() {
          throw new Error("injected diagnostics chmod failure");
        },
      }),
      /injected diagnostics chmod failure/,
    );
    await assert.rejects(lstat(requested), /ENOENT/);
  });
});

test("private packaging roots persist verifiable recovery identity immediately", async () => {
  await temporaryDirectory("packaging-private-root-test-", async (root) => {
    const protectedRoot = path.join(root, "protected");
    await mkdir(protectedRoot);
    await assert.rejects(
      createPackagingPrivateRoot(
        path.join(protectedRoot, "owned-"),
        async () => {},
        { protectedRoots: [protectedRoot] },
      ),
      /outside repository, dependency, and store roots/,
    );
    assert.deepEqual(await readdir(protectedRoot), []);

    const diagnostics = path.join(root, "diagnostics");
    await mkdir(diagnostics, { mode: 0o700 });
    const journal = await createResourceLifecycleJournal(diagnostics);
    await journal.acquiring({
      id: "private-root",
      type: "packaging-private-root",
      owned: true,
      identity: {},
      recovery: "remove only the exact recorded root",
    });
    let callbackOwnership;
    const ownership = await createPackagingPrivateRoot(
      path.join(root, "owned-"),
      async (created) => {
        callbackOwnership = created;
        await journal.acquired("private-root", {
          identity: {
            path: created.directory,
            markerPath: created.markerPath,
            nonce: created.nonce,
            mode: "preparing",
          },
        });
        const persisted = JSON.parse(await readFile(journal.filePath, "utf8"));
        assert.deepEqual(persisted.resources[0].identity, {
          path: created.directory,
          markerPath: created.markerPath,
          nonce: created.nonce,
          mode: "preparing",
        });
        await assert.rejects(lstat(created.markerPath), /ENOENT/);
      },
    );
    assert.deepEqual(callbackOwnership, ownership);
    assert.match(ownership.nonce, /^[a-f0-9]{48}$/);
    assert.equal(
      await assertPackagingPrivateRootOwnership(ownership),
      ownership.directory,
    );
    await writeFile(
      ownership.markerPath,
      `${JSON.stringify({ schemaVersion: 1, directory: ownership.directory, nonce: "wrong" })}\n`,
    );
    await assert.rejects(
      assertPackagingPrivateRootOwnership(ownership),
      /marker did not verify/,
    );
  });
});

test("private packaging root allocation rolls back when ownership handoff fails", async () => {
  await temporaryDirectory("packaging-private-root-rollback-test-", async (root) => {
    let allocated;
    let rollbackError;
    const diagnostics = path.join(root, "diagnostics");
    await mkdir(diagnostics);
    const journal = await createResourceLifecycleJournal(diagnostics);
    await journal.acquiring({
      id: "private-root",
      type: "packaging-private-root",
      owned: true,
      identity: {},
      recovery: "remove exact root",
    });
    await assert.rejects(
      createPackagingPrivateRoot(path.join(root, "owned-"), async (ownership) => {
        allocated = ownership.directory;
        await journal.acquired("private-root", {
          identity: { path: ownership.directory, nonce: ownership.nonce },
        });
        throw new Error("injected ownership handoff failure");
      }),
      (error) => {
        rollbackError = error;
        return /injected ownership handoff failure/.test(error.message);
      },
    );
    assert.equal(rollbackError.allocationRolledBack, true);
    assert.equal(rollbackError.ownership.directory, allocated);
    await assert.rejects(lstat(allocated), /ENOENT/);
    await journal.cleanupFinished("private-root", { status: "removed" });
    const resource = journal.state.resources[0];
    assert.equal(resource.cleanup.status, "removed");
    assert.equal(resource.recoveryRequired, false);
    assert.deepEqual((await readdir(root)).sort(), ["diagnostics"]);
  });
});

test("late packaging evidence validation downgrades summary and lifecycle to failed", async () => {
  await temporaryDirectory("packaging-finalizer-validation-test-", async (root) => {
    const ownership = await preparePackagingDiagnosticsDirectory(
      path.join(root, "diagnostics"),
    );
    const journal = await createResourceLifecycleJournal(ownership.directory);
    const cleanupErrors = [];
    const summary = { schemaVersion: 1, status: "passed" };
    await finalizePackagingSmokeEvidence({
      diagnostics: ownership.directory,
      diagnosticsOwnership: ownership,
      ownsDiagnostics: false,
      summary,
      journal,
      primaryError: null,
      cleanupErrors,
      signal: undefined,
      canaries: [],
      validateLifecycle() {
        throw new Error("injected late lifecycle validation failure");
      },
    });
    const persistedSummary = JSON.parse(
      await readFile(path.join(ownership.directory, "summary.json"), "utf8"),
    );
    const persistedLifecycle = JSON.parse(await readFile(journal.filePath, "utf8"));
    assert.equal(summary.status, "failed");
    assert.equal(persistedSummary.status, "failed");
    assert.equal(persistedLifecycle.status, "failed");
    assert.match(cleanupErrors[0].message, /injected late lifecycle/);
  });
});

test("packaging evidence treats cancellation without another failure as terminal", async () => {
  await temporaryDirectory("packaging-finalizer-cancel-test-", async (root) => {
    const ownership = await preparePackagingDiagnosticsDirectory(
      path.join(root, "diagnostics"),
    );
    const journal = await createResourceLifecycleJournal(ownership.directory);
    const cleanupErrors = [];
    const summary = { schemaVersion: 1, status: "running" };
    const controller = new AbortController();
    controller.abort(new Error("injected packaging cancellation"));
    await finalizePackagingSmokeEvidence({
      diagnostics: ownership.directory,
      diagnosticsOwnership: ownership,
      ownsDiagnostics: false,
      summary,
      journal,
      primaryError: null,
      cleanupErrors,
      signal: controller.signal,
      canaries: [],
    });
    const persistedSummary = JSON.parse(
      await readFile(path.join(ownership.directory, "summary.json"), "utf8"),
    );
    const persistedLifecycle = JSON.parse(await readFile(journal.filePath, "utf8"));
    assert.equal(summary.status, "cancelled");
    assert.equal(persistedSummary.status, "cancelled");
    assert.equal(persistedLifecycle.status, "cancelled");
    assert.match(cleanupErrors[0].message, /injected packaging cancellation/);
  });
});

test("retained packaging evidence never publishes pass before lifecycle finalization", async () => {
  await temporaryDirectory("packaging-finalizer-order-test-", async (root) => {
    const ownership = await preparePackagingDiagnosticsDirectory(
      path.join(root, "diagnostics"),
    );
    const baseJournal = await createResourceLifecycleJournal(ownership.directory);
    const cleanupErrors = [];
    const summary = { schemaVersion: 1, status: "running" };
    let statusObservedInsideFinish;
    const journal = {
      ...baseJournal,
      async finish() {
        statusObservedInsideFinish = JSON.parse(
          await readFile(path.join(ownership.directory, "summary.json"), "utf8"),
        ).status;
        throw new Error("injected lifecycle finalization failure");
      },
    };
    await finalizePackagingSmokeEvidence({
      diagnostics: ownership.directory,
      diagnosticsOwnership: ownership,
      ownsDiagnostics: false,
      summary,
      journal,
      primaryError: null,
      cleanupErrors,
      signal: undefined,
      canaries: [],
    });
    const persistedSummary = JSON.parse(
      await readFile(path.join(ownership.directory, "summary.json"), "utf8"),
    );
    assert.equal(summary.status, "failed");
    assert.equal(statusObservedInsideFinish, "running");
    assert.notEqual(persistedSummary.status, "passed");
    assert.match(cleanupErrors[0].message, /lifecycle finalization failure/);
  });
});

test("automatic diagnostics removal never leaves pass evidence or adopts an unverified tree", async () => {
  await temporaryDirectory("packaging-finalizer-removal-test-", async (root) => {
    const ownership = await preparePackagingDiagnosticsDirectory(
      path.join(root, "diagnostics"),
    );
    const journal = await createResourceLifecycleJournal(ownership.directory);
    const cleanupErrors = [];
    const summary = { schemaVersion: 1, status: "passed" };
    await finalizePackagingSmokeEvidence({
      diagnostics: ownership.directory,
      diagnosticsOwnership: ownership,
      ownsDiagnostics: true,
      summary,
      journal,
      primaryError: null,
      cleanupErrors,
      signal: undefined,
      canaries: [],
      async removeDiagnostics() {
        await rm(ownership.markerPath);
        throw new Error("injected partial diagnostics removal failure");
      },
    });
    const persistedSummary = JSON.parse(
      await readFile(path.join(ownership.directory, "summary.json"), "utf8"),
    );
    const persistedLifecycle = JSON.parse(await readFile(journal.filePath, "utf8"));
    assert.equal(summary.status, "failed");
    assert.notEqual(persistedSummary.status, "passed");
    assert.equal(
      persistedSummary.cleanupPending,
      "automatic-diagnostics-removal",
    );
    assert.notEqual(persistedLifecycle.status, "passed");
    await assert.rejects(lstat(ownership.markerPath), /ENOENT/);
    assert.equal((await stat(ownership.directory)).isDirectory(), true);
    assert.match(cleanupErrors[0].message, /injected partial diagnostics removal/);
  });
});

test("automatic diagnostics removal reports cancellation and whether evidence remains", async () => {
  await temporaryDirectory("packaging-finalizer-removal-cancel-test-", async (root) => {
    const ownership = await preparePackagingDiagnosticsDirectory(
      path.join(root, "diagnostics"),
    );
    const journal = await createResourceLifecycleJournal(ownership.directory);
    const cleanupErrors = [];
    const summary = { schemaVersion: 1, status: "running" };
    const controller = new AbortController();
    const finalization = await finalizePackagingSmokeEvidence({
      diagnostics: ownership.directory,
      diagnosticsOwnership: ownership,
      ownsDiagnostics: true,
      summary,
      journal,
      primaryError: null,
      cleanupErrors,
      signal: controller.signal,
      canaries: [],
      async removeDiagnostics(directory) {
        await rm(directory, { recursive: true, force: true });
        controller.abort(new Error("injected cancellation during removal"));
      },
    });
    assert.equal(summary.status, "cancelled");
    assert.equal(finalization.completionCommitted, false);
    assert.equal(finalization.diagnosticsRetained, false);
    assert.match(cleanupErrors[0].message, /cancellation during removal/);
  });
});

test("sealed stage inventory excludes only its manifest and external hashes cover final modes", async () => {
  await temporaryDirectory("packaging-stage-test-", async (root) => {
    const stageRoot = path.join(root, "stage");
    await mkdir(path.join(stageRoot, "backend", "dist"), {
      recursive: true,
      mode: 0o700,
    });
    await mkdir(path.join(stageRoot, "web", "apps", "web"), {
      recursive: true,
      mode: 0o700,
    });
    await writeFile(
      path.join(stageRoot, "backend", "dist", "main.js"),
      "console.log('backend');\n",
      { mode: 0o600 },
    );
    for (const name of ["a.txt", "_.txt", "B.txt", "@.txt"]) {
      await writeFile(
        path.join(stageRoot, "backend", "dist", name),
        `${name}\n`,
        { mode: 0o600 },
      );
    }
    await writeFile(
      path.join(stageRoot, "web", "apps", "web", "server.js"),
      "console.log('web');\n",
      { mode: 0o600 },
    );
    await symlink(
      "dist/main.js",
      path.join(stageRoot, "backend", "entrypoint.js"),
    );

    const sealed = await sealAndDescribeStage(stageRoot, {
      schemaVersion: 1,
      appRelativePath: "apps/web",
      serverEntrypoint: "web/apps/web/server.js",
      publicPresent: false,
      nested: { labels: ["synthetic"] },
    });
    assert.throws(() => { sealed.manifest = {}; }, TypeError);
    assert.throws(() => { sealed.manifest.nested.labels[0] = "changed"; }, TypeError);
    assert.throws(() => { sealed.manifest.inventory[0].mode = 0; }, TypeError);
    assert.throws(() => { sealed.manifest.inventory.pop(); }, TypeError);
    assert.deepEqual(sealed.manifest.inventoryExcludes, ["manifest.json"]);
    assert.equal(
      sealed.manifest.inventory.some(({ path: entry }) => entry === "manifest.json"),
      false,
    );
    assert.deepEqual(
      sealed.manifest.inventory.map(({ path: entry }) => entry),
      [
        "backend",
        "backend/dist",
        "backend/dist/@.txt",
        "backend/dist/B.txt",
        "backend/dist/_.txt",
        "backend/dist/a.txt",
        "backend/dist/main.js",
        "backend/entrypoint.js",
        "web",
        "web/apps",
        "web/apps/web",
        "web/apps/web/server.js",
      ],
    );
    assert.match(sealed.manifestSha256, /^[a-f0-9]{64}$/);
    assert.match(sealed.stageTreeSha256, /^[a-f0-9]{64}$/);
    assert.equal((await stat(stageRoot)).mode & 0o777, 0o555);
    assert.equal(
      (await stat(path.join(stageRoot, "manifest.json"))).mode & 0o777,
      0o444,
    );
    assert.equal(
      (await stat(path.join(stageRoot, "backend", "dist", "main.js"))).mode &
        0o777,
      0o444,
    );
    assert.deepEqual(await verifySealedStage(stageRoot, sealed), sealed);
    assert.equal(await verifySealedStage(stageRoot, sealed), sealed);
    const supplied = structuredClone(sealed);
    assert.equal(await verifySealedStage(stageRoot, supplied), supplied);
    supplied.manifest.inventory[0].mode = 0;
    await assert.rejects(verifySealedStage(stageRoot, supplied), /stage integrity changed/);

    await chmod(stageRoot, 0o755);
    await chmod(path.join(stageRoot, "backend"), 0o755);
    await chmod(path.join(stageRoot, "backend", "dist"), 0o755);
    await chmod(path.join(stageRoot, "backend", "dist", "main.js"), 0o644);
    await writeFile(
      path.join(stageRoot, "backend", "dist", "main.js"),
      "console.log('tampered');\n",
    );
    await assert.rejects(
      verifySealedStage(stageRoot, sealed),
      /stage integrity changed/,
    );
  });
});

test("stage sealing rejects escaping symlinks before writing a manifest", async () => {
  await temporaryDirectory("packaging-stage-link-test-", async (root) => {
    const stageRoot = path.join(root, "stage");
    await mkdir(path.join(stageRoot, "backend"), { recursive: true });
    await mkdir(path.join(stageRoot, "web"), { recursive: true });
    await symlink("../../outside", path.join(stageRoot, "backend", "escape"));
    await assert.rejects(
      sealAndDescribeStage(stageRoot, { schemaVersion: 1 }),
      /escapes the stage/,
    );
    await assert.rejects(
      lstat(path.join(stageRoot, "manifest.json")),
      (error) => error.code === "ENOENT",
    );
  });
});

test("stage sealing rejects dangling and chained escaping symlinks", async () => {
  await temporaryDirectory("packaging-stage-chain-test-", async (root) => {
    const stageRoot = path.join(root, "stage");
    await mkdir(path.join(stageRoot, "backend"), { recursive: true });
    await mkdir(path.join(stageRoot, "web"), { recursive: true });
    await writeFile(path.join(root, "outside"), "outside\n");
    await symlink("../../outside", path.join(stageRoot, "web", "outside-link"));
    await symlink("../web/outside-link", path.join(stageRoot, "backend", "chain"));
    await assert.rejects(
      sealAndDescribeStage(stageRoot, { schemaVersion: 1 }),
      /escapes the stage/,
    );

    await rm(path.join(stageRoot, "backend", "chain"));
    await rm(path.join(stageRoot, "web", "outside-link"));
    await symlink("missing", path.join(stageRoot, "backend", "dangling"));
    await assert.rejects(
      sealAndDescribeStage(stageRoot, { schemaVersion: 1 }),
      /dangling stage symlink/,
    );
  });
});

test("sealed traversal produces the exact inventory, manifest bytes and final tree digest", async () => {
  await temporaryDirectory("packaging-exact-inventory-", async (root) => {
    const stage = path.join(root, "stage");
    await mkdir(path.join(stage, "backend", "a"), { recursive: true });
    await mkdir(path.join(stage, "web"));
    const contents = {
      "backend/B": Buffer.from("text\n"),
      "backend/a.txt": Buffer.alloc(0),
      "backend/a/z": Buffer.from([0, 255, 1, 128]),
    };
    for (const [name, bytes] of Object.entries(contents)) await writeFile(path.join(stage, name), bytes);
    await symlink("a/z", path.join(stage, "backend", "link"));
    const linkMode = (await lstat(path.join(stage, "backend", "link"))).mode & 0o777;
    const digest = (value) => createHash("sha256").update(value).digest("hex");
    const fileRow = (name) => ({ path: name, type: "file", mode: 0o444,
      size: contents[name].length, sha256: digest(contents[name]) });
    const inventory = [
      { path: "backend", type: "directory", mode: 0o555 },
      fileRow("backend/B"),
      { path: "backend/a", type: "directory", mode: 0o555 },
      fileRow("backend/a.txt"), fileRow("backend/a/z"),
      { path: "backend/link", type: "symlink", mode: linkMode, target: "a/z" },
      { path: "web", type: "directory", mode: 0o555 },
    ];
    const manifest = { schemaVersion: 1, inventoryExcludes: ["manifest.json"], inventory };
    const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
    const rows = [
      { path: ".", type: "directory", mode: 0o555 }, ...inventory.slice(0, -1),
      { path: "manifest.json", type: "file", mode: 0o444,
        size: manifestBytes.length, sha256: digest(manifestBytes) }, inventory.at(-1),
    ];
    const expected = { manifest, manifestSha256: digest(manifestBytes),
      stageTreeSha256: digest(JSON.stringify(rows)) };
    assert.deepEqual(await sealAndDescribeStage(stage, { schemaVersion: 1 }), expected);
    assert.deepEqual(await readFile(path.join(stage, "manifest.json")), manifestBytes);
    assert.equal(await verifySealedStage(stage, expected), expected);

    const file = path.join(stage, "backend", "a", "z");
    await chmod(file, 0o644);
    await writeFile(file, Buffer.from([0, 255, 2, 128]));
    await chmod(file, 0o444);
    await assert.rejects(verifySealedStage(stage, expected), /stage integrity changed/);
    await chmod(file, 0o644);
    await writeFile(file, contents["backend/a/z"]);
    await chmod(file, 0o444);
    assert.equal(await verifySealedStage(stage, expected), expected);
    await chmod(file, 0o400);
    await assert.rejects(verifySealedStage(stage, expected), /stage integrity changed/);
  });
});

test("stage verification refuses escaping, dangling and cyclic links added after sealing", async () => {
  await temporaryDirectory("packaging-recheck-links-", async (root) => {
    const stage = path.join(root, "stage");
    const backend = path.join(stage, "backend");
    await mkdir(backend, { recursive: true });
    await mkdir(path.join(stage, "web"));
    const expected = await sealAndDescribeStage(stage, {});
    await chmod(backend, 0o755);
    const link = path.join(backend, "link");
    for (const [target, error] of [
      ["../..", /symlink escapes/],
      ["missing", /dangling stage symlink/],
      ["link", /ambiguous stage symlink cycle/],
    ]) {
      await symlink(target, link);
      await assert.rejects(verifySealedStage(stage, expected), error);
      await rm(link);
    }
    await chmod(backend, 0o555);
    assert.equal(await verifySealedStage(stage, expected), expected);
  });
});

test("fourth verification scanner takes web only with a full store and drains on failure", async () => {
  const { parallelStageDigest } = await import("./packaging-tree.mjs");
  await temporaryDirectory("four-scanners-", async root => {
    const store = path.join(root, "local-ui/node_modules/.pnpm");
    for (const dir of [store, path.join(root, "backend"), path.join(root, "web")]) await mkdir(dir, { recursive: true });
    await writeFile(path.join(root, "manifest.json"), "manifest");
    for (const size of [0, 9]) {
      for (let i = 0; i < size; i++) await writeFile(path.join(store, String(i)), "file");
      for (const cores of [3, 4, 8]) {
        const extra = cores >= 4 && size === 9;
        const seen = [];
        let finished = false;
        const check = parallelStageDigest(root, (_, name) => {
          seen.push(name);
          if (extra && name === "web") throw new Error("web failure");
          return [];
        }, async (_, entries) => {
          assert.deepEqual(entries, extra ? ["manifest.json"] : ["manifest.json", "web"]);
          await new Promise(resolve => setImmediate(resolve));
          finished = true;
          return [];
        }, undefined, cores);
        if (extra) await assert.rejects(check, /web failure/);
        else await check;
        assert.deepEqual(seen, extra ? ["backend", "local-ui", "web"] : ["backend", "local-ui"]);
        assert.ok(finished);
      }
    }
  });
});

test("balanced stage workers recheck every store partition, metadata and new entries", async () => {
  const { verifyTreeInWorker, stageTreeDigest } = await import("./packaging-tree.mjs");
  await temporaryDirectory("balanced-stage-", async root => {
    const store = path.join(root, "local-ui/node_modules/.pnpm");
    await mkdir(store, { recursive: true });
    await mkdir(path.join(root, "backend"));
    await mkdir(path.join(root, "web"));
    const entries = ["a", "a.txt", "b", "c", "d", "e", "f", "g", "h"];
    for (const name of entries) {
      await mkdir(path.join(store, name));
      await writeFile(path.join(store, name, "file"), "original");
    }
    await symlink("../d/file", path.join(store, "a/link"));
    await symlink("../a/file", path.join(store, "d/link"));
    await symlink("../../../backend", path.join(store, "payload"));
    const timings = new Map();
    const digest = await stageTreeDigest(root);
    assert.equal(await verifyTreeInWorker(root, (name, ms) => timings.set(name, ms), 4), digest);
    const { readSizeFields } = await import("./packaging-tree.mjs");
    assert.equal(timings.get("bufferedClockCalls"), entries.length * 4);
    assert.equal(timings.get("avoidedClockCalls"), entries.length * 4);
    assert.ok(timings.get("reusedViews") >= entries.length - 4);
    assert.ok(timings.get("estimatedClockUs") >= 0);
    for (const key of ["bufferedClockCalls", "avoidedClockCalls", "reusedViews", "estimatedClockUs"]) timings.delete(key);
    assert.equal(timings.get("smallFiles"), entries.length);
    assert.equal(timings.get("smallBytes"), entries.length * 8);
    assert.equal(timings.get("smallReadMs"), timings.get("readMs"));
    for (const field of readSizeFields) {
      if (!field.startsWith("small")) assert.equal(timings.get(field), 0);
      timings.delete(field);
    }
    assert.deepEqual([...timings.keys()].sort(), [
      "closeMs", "decodeMs", "encodeMs", "finalDigestMs", "handoffMs", "hashMs", "lstatMs",
      "messageBytes", "openMs", "readMs", "readSyncMs", "sortMs",
      "stageBackendMs", "stageLocalUiMs", "stageRootMs", "stageWebMs", "startupMs", "transferMs",
    ]);
    assert.ok([...timings.values()].every(ms => Number.isFinite(ms) && ms > 0));
    assert.equal(await verifyTreeInWorker(root, () => { throw new Error("output failed"); }), digest);
    const fallback = new Map();
    assert.equal(await verifyTreeInWorker(root, (key, ms) => fallback.set(key, ms), 3), digest);
    assert.equal(fallback.get("stageWebMs"), 0);
    assert.ok(fallback.get("stageRootMs") > 0);
    await writeFile(path.join(root, "web/late"), "changed");
    assert.notEqual(await verifyTreeInWorker(root, undefined, 4), digest);
    assert.equal(await verifyTreeInWorker(root, undefined, 4), await stageTreeDigest(root));
    await rm(path.join(root, "web/late"));
    for (const name of ["a", "d"]) {
      const file = path.join(store, name, "file");
      await writeFile(file, "replaced");
      assert.notEqual(await verifyTreeInWorker(root), digest);
      assert.equal(await verifyTreeInWorker(root), await stageTreeDigest(root));
      await writeFile(file, "original");
    }
    await chmod(store, 0o555);
    assert.notEqual(await verifyTreeInWorker(root), digest);
    await chmod(store, 0o700);
    await writeFile(path.join(store, "!new"), "new");
    assert.equal(await verifyTreeInWorker(root), await stageTreeDigest(root));
    await symlink("../../../../escape", path.join(store, "!escape"));
    await assert.rejects(verifyTreeInWorker(root), /escapes the stage/);
  });
});

test("backend and local UI stores share scanners but keep independent listings, cursors and identities", async () => {
  const { parallelStageDigest, scanStageEntries, stageTreeDigest, verificationBatch, verifyTreeInWorker } = await import("./packaging-tree.mjs");
  const fs = await import("node:fs");
  await temporaryDirectory("two-stores-", async root => {
    const stage = await realpath(root);
    await mkdir(path.join(stage, "web"));
    const folders = ["backend", "local-ui"].map(name => path.join(stage, name, "node_modules/.pnpm"));
    for (const [i, folder] of folders.entries()) {
      await mkdir(folder, { recursive: true });
      for (let j = 0; j < 10; j++) {
        await mkdir(path.join(folder, String(j)));
        await writeFile(path.join(folder, String(j), "file"), String(i));
      }
    }
    const baseline = await stageTreeDigest(stage);
    for (const cores of [3, 4]) assert.equal(await verifyTreeInWorker(stage, undefined, cores), baseline);
    const batch = verificationBatch();
    async function prestartedCheck() {
      try {
        batch.warm();
        return await verifyTreeInWorker(stage, () => {}, 4, batch.take);
      } finally { await batch.close(); }
    }
    assert.equal(await prestartedCheck(), baseline);
    const lists = [];
    const record = (_, name, stores) => { lists.push(structuredClone(stores)); return []; };
    await parallelStageDigest(stage, record, record, undefined, 4);
    assert.equal(lists.length, 4);
    for (const stores of lists) {
      assert.deepEqual(stores.map(store => store.payload), ["backend", "local-ui"]);
      assert.deepEqual(stores.map(store => store.entries.length), [10, 10]);
      Atomics.add(stores[0].cursor, 0, 1);
    }
    assert.deepEqual(lists[0].map(store => store.cursor[0]), [4, 0]);
    const backend = folders[0];
    await writeFile(path.join(backend, "1/file"), "changed");
    await writeFile(path.join(backend, "new"), "new");
    const updated = await verifyTreeInWorker(stage, undefined, 4);
    assert.equal(await prestartedCheck(), updated);
    assert.notEqual(updated, baseline);
    assert.equal(updated, await stageTreeDigest(stage));
    await symlink("../../../../escape", path.join(backend, "escape"));
    await assert.rejects(verifyTreeInWorker(stage), /escapes the stage/);
    await assert.rejects(prestartedCheck(), /escapes the stage/);
    await rename(backend, backend + "-old");
    await mkdir(backend);
    for (const stores of lists) {
      await assert.rejects(scanStageEntries(stage, [], true,
        { realpath: fs.realpathSync.native, lstat: fs.lstatSync }, stores), /store changed/);
    }
  });
});

test("all three stage scanners claim one fresh listing and reject a replaced store", async () => {
  const { parallelStageDigest, scanStageEntries } = await import("./packaging-tree.mjs");
  const fs = await import("node:fs");
  await temporaryDirectory("changed-store-", async root => {
    const stage = await realpath(root);
    const store = path.join(stage, "local-ui/node_modules/.pnpm");
    await mkdir(store, { recursive: true });
    for (let i = 0; i < 7; i++) await writeFile(path.join(store, String(i)), "file");
    await mkdir(path.join(stage, "backend"));
    const partitions = {};
    await parallelStageDigest(stage, (_, name, partition) => {
      partitions[name] = structuredClone(partition);
      return [];
    }, (_, entries, partition) => {
      partitions.web = structuredClone(partition);
      return [];
    });
    const { backend, "local-ui": local, web } = partitions;
    const { claimStoreEntries } = await import("./store-entries.mjs");
    const slots = [backend, local, web].map(([{ entries, cursor }]) => {
      assert.deepEqual(entries, ["0", "1", "2", "3", "4", "5", "6"]);
      return claimStoreEntries(entries, cursor);
    });
    // A faster scanner takes another subtree without waiting on its peers.
    assert.deepEqual([0, 1, 1, 2, 0, 2, 2].map(i => slots[i].next().value),
      ["0", "1", "2", "3", "4", "5", "6"]);
    assert.ok(slots.every(slot => slot.next().done));
    await rename(store, store + "-old");
    await mkdir(store);
    const io = { realpath: fs.realpathSync.native, lstat: fs.lstatSync };
    await assert.rejects(scanStageEntries(stage, ["backend"], false, io, backend), /store changed/);
    await assert.rejects(scanStageEntries(stage, ["local-ui"], false, io, local), /store changed/);
    await assert.rejects(scanStageEntries(stage, [], true, io, web), /store changed/);
  });
});

test("scanners recheck store identity after fixed work and after claiming children", async () => {
  const { scanStageEntries } = await import("./packaging-tree.mjs");
  const fs = await import("node:fs");
  await temporaryDirectory("store-identity-", async root => {
    const stage = await realpath(root);
    const store = path.join(stage, "local-ui/node_modules/.pnpm");
    await mkdir(store, { recursive: true });
    await writeFile(path.join(stage, "backend"), "fixed");
    await writeFile(path.join(store, "dep"), "dynamic");
    for (const replaceAfter of ["fixed", "dynamic"]) {
      const ancestors = ["local-ui", "local-ui/node_modules", "local-ui/node_modules/.pnpm"]
        .map(name => fs.lstatSync(path.join(stage, name)));
      const reads = [];
      const io = { realpath: fs.realpathSync.native, lstat: fs.lstatSync, readFile(file) {
        const contents = fs.readFileSync(file);
        reads.push(contents.toString());
        if (contents.toString() === replaceAfter) {
          fs.renameSync(store, store + "-old");
          fs.mkdirSync(store);
        }
        return contents;
      } };
      const cursor = new Int32Array(new SharedArrayBuffer(4));
      await assert.rejects(scanStageEntries(stage, ["backend"], false, io,
        [{ payload: "local-ui", entries: ["dep"], cursor, ancestors }]), /store changed/);
      assert.deepEqual(reads, replaceAfter === "fixed" ? ["fixed"] : ["fixed", "dynamic"]);
      await rm(store, { recursive: true });
      await rename(store + "-old", store);
    }
  });
});

test("balanced stage workers never descend through a linked store ancestor", async () => {
  const { verifyTreeInWorker, stageTreeDigest } = await import("./packaging-tree.mjs");
  await temporaryDirectory("balanced-links-", async root => {
    const stage = path.join(root, "stage");
    const ui = path.join(stage, "local-ui");
    await mkdir(ui, { recursive: true });
    await mkdir(path.join(stage, "web/.pnpm"), { recursive: true });
    await symlink("../web", path.join(ui, "node_modules"));
    assert.equal(await verifyTreeInWorker(stage), await stageTreeDigest(stage));
    await rm(path.join(ui, "node_modules"));
    await symlink("../..", path.join(ui, "node_modules"));
    await assert.rejects(verifyTreeInWorker(stage), /escapes the stage/);
  });
});

test("hardlink audit worker scans all references, ignores symbolic links and honors cancellation", async () => {
  await temporaryDirectory("audit-worker-", async root => {
    const stage = path.join(root, "stage"), store = path.join(root, "store");
    await mkdir(stage);
    await mkdir(store);
    const file = path.join(store, "original");
    await writeFile(file, "external");
    await symlink(store, path.join(stage, "symbolic"));
    const refs = [path.join(root, "missing"), store];
    const times = [];
    await assertNoSharedRegularFiles(stage, refs, { recordWorker: (key, ms) => times.push([key, ms]) });
    assert.equal(times[0][0], "auditMs");
    await writeFile(path.join(stage, "internal"), "internal");
    await link(path.join(stage, "internal"), path.join(stage, "peer"));
    await assertNoSharedRegularFiles(stage, refs);
    await link(file, path.join(stage, "hardlink"));
    await assert.rejects(assertNoSharedRegularFiles(stage, refs), /hardlink to mutable/);
    const controller = new AbortController();
    const task = assertNoSharedRegularFiles(stage, refs, { signal: controller.signal });
    const reason = new Error("stop audit");
    controller.abort(reason);
    await assert.rejects(task, error => error === reason);
  });
});

test("filesystem worker timings are bounded, additive, optional and independent of operation timings", () => {
  const lines = [];
  const timer = packagingProgress.createPackagingOperationTimer({ write: line => lines.push(line) });
  timer.recordWorker("stageLocalUiMs", 15);
  timer.recordWorker("stageLocalUiMs", 26);
  timer.recordWorker("clone4Ms", 8);
  timer.recordWorker("stageRootMs", 17);
  timer.recordWorker("private/root", 123);
  timer.finish();
  const row = lines.pop();
  const base = completeTimingLog() + lines.join("");
  const parse = extra => packagingProgress.parsePackagingTimings(Buffer.from(base + extra));
  assert.doesNotMatch(row, /private/);
  assert.equal(parse(row).workerTimings.stageLocalUiMs, 41);
  assert.equal(parse(row).workerTimings.clone4Ms, 8);
  assert.equal(parse(row).workerTimings.stageRootMs, 17);
  assert.equal(parse(row.replace(" stageRootMs=17", "")).workerTimings.clone4Ms, 8);
  for (const bad of [row + row, row.trimEnd(), row.replace("=41", "=-1"), row.replace("=41", "=9007199254740992")]) {
    assert.deepEqual(parse(bad), parse(""));
  }
  const failed = packagingProgress.createPackagingOperationTimer({ write() { throw new Error("output failed"); } });
  failed.recordWorker("stageBackendMs", 9);
  failed.finish();
});

test("parallel verification preserves root, extras, global ordering and cross-payload links", async () => {
  const { stageTreeDigest, verifyTreeInWorker } = await import("./packaging-tree.mjs");
  await temporaryDirectory("packaging-parallel-", async root => {
    const stage = path.join(root, "stage");
    for (const name of ["backend", "web", "local-ui", "extra"]) {
      await mkdir(path.join(stage, name), { recursive: true });
      await writeFile(path.join(stage, name, "file"), "abc");
    }
    // Punctuation interleaves the root and entries from different workers.
    for (const name of ["!first", "backend.txt", "local-ui.1"]) await writeFile(path.join(stage, name), "extra");
    await symlink("../web/file", path.join(stage, "backend", "link"));
    await symlink("../backend/link", path.join(stage, "local-ui", "chain"));
    const sealed = await sealAndDescribeStage(stage, { localUiEntrypoint: "local-ui/file" });
    assert.equal(await stageTreeDigest(stage), sealed.stageTreeSha256);
    assert.equal(await verifyTreeInWorker(stage), sealed.stageTreeSha256);
    assert.equal(await verifySealedStage(stage, sealed), sealed);
    for (const name of ["backend", "web", "local-ui", "extra"]) {
      const file = path.join(stage, name, "file");
      const mode = (await lstat(file)).mode & 0o777;
      await chmod(file, 0o600);
      await writeFile(file, "xyz");
      await chmod(file, mode);
      await assert.rejects(verifySealedStage(stage, sealed), /stage integrity changed/);
      await chmod(file, 0o600);
      await writeFile(file, "abc");
      await chmod(file, mode);
    }
    await chmod(stage, 0o755);
    await assert.rejects(verifySealedStage(stage, sealed), /stage integrity changed/);
    await chmod(stage, 0o555);
    await verifySealedStage(stage, sealed);
    const target = path.join(stage, "web", "file");
    await chmod(path.dirname(target), 0o755);
    await rm(target);
    await writeFile(path.join(root, "outside"), "abc");
    await symlink("../../outside", target);
    await assert.rejects(verifySealedStage(stage, sealed), /escapes the stage/);
  });
});

test("failure in the last payload leaves every payload unsealed and no manifest", async () => {
  await temporaryDirectory("packaging-before-modes-", async root => {
    const stage = path.join(root, "stage");
    for (const name of ["backend", "local-ui", "web"]) {
      await mkdir(path.join(stage, name), { recursive: true, mode: 0o700 });
      await writeFile(path.join(stage, name, "file"), "abc", { mode: 0o600 });
    }
    await symlink("missing", path.join(stage, "web", "last"));
    await assert.rejects(sealAndDescribeStage(stage, {}), /dangling stage symlink/);
    for (const name of ["backend", "local-ui", "web"]) {
      assert.equal((await lstat(path.join(stage, name))).mode & 0o777, 0o700);
      assert.equal((await lstat(path.join(stage, name, "file"))).mode & 0o777, 0o600);
    }
    await assert.rejects(lstat(path.join(stage, "manifest.json")), { code: "ENOENT" });
  });
});

test("owned manifest bytes are checked fresh alongside every independent scan", async () => {
  await temporaryDirectory("packaging-manifest-", async root => {
    const stage = path.join(root, "stage");
    await mkdir(path.join(stage, "backend"), { recursive: true });
    await mkdir(path.join(stage, "web"));
    const seal = await sealAndDescribeStage(stage, { label: "sample \u2603" });
    const bytes = await readFile(path.join(stage, "manifest.json"));
    const timings = new Map();
    let reads = 0, scans = 0;
    const check = (value, record) => verifyStageContents(seal,
      () => { reads++; return value; },
      () => { scans++; return seal.stageTreeSha256; }, record);
    assert.equal(await check(bytes, (key, ms) => timings.set(key, ms)), seal);
    assert.deepEqual([...timings.keys()].sort(), ["manifestCompareMs", "manifestHashMs", "manifestParseMs",
      "manifestReadMs", "manifestWaitMs", "treeWaitMs"]);
    assert.ok([...timings.values()].every(ms => Number.isFinite(ms) && ms >= 0));
    assert.equal(await check(Buffer.from(bytes), () => { throw new Error("sink"); }), seal);
    await assert.rejects(check(Buffer.from("{")), SyntaxError);
    await assert.rejects(check(Buffer.from(JSON.stringify(seal.manifest))), /stage integrity/);
    await assert.rejects(check(Buffer.from(bytes.toString().replace("sample", "edited"))), /stage integrity/);
    assert.equal(reads, 5);
    assert.equal(scans, 5);
    await chmod(stage, 0o700);
  });
});

test("verification charges only the unfinished branch after the first settles, including failures", async () => {
  const bytes = Buffer.from("{}");
  const expected = { manifest: {}, manifestSha256: createHash("sha256").update(bytes).digest("hex"),
    stageTreeSha256: "digest" };
  for (const treeLast of [true, false]) for (const fail of [false, true]) {
    const manifest = Promise.withResolvers(), tree = Promise.withResolvers();
    const times = new Map();
    const result = verifyStageContents(expected, () => manifest.promise, () => tree.promise,
      (key, ms) => times.set(key, ms));
    const done = fail ? assert.rejects(result, SyntaxError) : result;
    const finishManifest = () => manifest.resolve(fail ? Buffer.from("{") : bytes);
    const finishTree = () => fail ? tree.reject(new Error("scan failed")) : tree.resolve("digest");
    (treeLast ? finishManifest : finishTree)();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(times.has("treeWaitMs"), false);
    (treeLast ? finishTree : finishManifest)();
    if (fail) await done;
    else assert.equal(await done, expected);
    assert.equal(times.get(treeLast ? "manifestWaitMs" : "treeWaitMs"), 0);
    assert.ok(times.get(treeLast ? "treeWaitMs" : "manifestWaitMs") > 0);
  }
});

test("a malformed manifest cannot leave an overlapping stage scan running during cleanup", async () => {
  const reading = Promise.withResolvers(), scanning = Promise.withResolvers(), scan = Promise.withResolvers();
  let finished = false;
  const check = verifyStageContents({}, () => reading.promise, () => {
    scanning.resolve();
    return scan.promise;
  }).finally(() => { finished = true; });
  const rejected = assert.rejects(check, SyntaxError);
  try {
    await waitWithTimeout(scanning.promise, 2000, "scan must overlap manifest I/O");
    reading.resolve(Buffer.from("{"));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(finished, false);
  } finally {
    scan.resolve("digest");
    await rejected;
  }
});

test("stage verification compares parsed content even when both digests match", async () => {
  const bytes = Buffer.from('{"test":1}');
  const expected = { manifest: { test: 2 }, manifestSha256: createHash("sha256").update(bytes).digest("hex"),
    stageTreeSha256: "digest" };
  await assert.rejects(verifyStageContents(expected, () => bytes, () => "digest"), /stage integrity changed/);
});

test("a coordinator scan failure still drains both payload workers", async () => {
  const { parallelStageDigest } = await import("./packaging-tree.mjs");
  await temporaryDirectory("packaging-coordinator-", async root => {
    for (const name of ["backend", "local-ui"]) await mkdir(path.join(root, name));
    const scans = Promise.withResolvers(), started = Promise.withResolvers();
    let workers = 0, completed = false;
    const checking = parallelStageDigest(root, () => {
      workers++;
      return scans.promise;
    }, () => {
      started.resolve();
      throw new Error("coordinator failed");
    }).finally(() => { completed = true; });
    const failed = assert.rejects(checking, /coordinator failed/);
    try {
      await waitWithTimeout(started.promise, 2000, "coordinator did not start");
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(workers, 2);
      assert.equal(completed, false);
    } finally {
      scans.resolve([]);
      await failed;
    }
  });
});

test("parallel verification waits for all started scans even after a worker fails to start", async () => {
  const { parallelStageDigest } = await import("./packaging-tree.mjs");
  await temporaryDirectory("packaging-drain-scans-", async root => {
    for (const name of ["backend", "local-ui", "web"]) await mkdir(path.join(root, name));
    const pending = Promise.withResolvers();
    const started = Promise.withResolvers();
    const names = [];
    let complete = false;
    const result = parallelStageDigest(root, (stage, name) => {
      names.push(name);
      if (name === "local-ui") {
        started.resolve();
        throw new Error("worker startup failed");
      }
      return pending.promise;
    }).finally(() => { complete = true; });
    const failed = assert.rejects(result, /worker startup failed/);
    try {
      await waitWithTimeout(started.promise, 2000, "worker start deadline");
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(complete, false);
      assert.deepEqual(names, ["backend", "local-ui"]);
    } finally {
      pending.resolve([]);
      await failed;
    }
  });
});

test("buffered timing reuses views only after fresh reads, including short reads and EOF", async () => {
  const { createVerificationReader, sha256 } = await import("./packaging-tree.mjs");
  const fs = await import("node:fs");
  await temporaryDirectory("verification-cost-", async root => {
    const file = path.join(root, "payload");
    const totals = { openMs: 0, readSyncMs: 0, closeMs: 0, bufferedClockCalls: 0, avoidedClockCalls: 0, reusedViews: 0 };
    let opens = 0, reads = 0, closes = 0;
    const { read } = createVerificationReader({
      constants: fs.constants,
      openSync(name, flags) { opens++; return fs.openSync(name, flags); },
      readSync(fd, buffer, start, size) { reads++; return fs.readSync(fd, buffer, start, Math.min(size, 2)); },
      closeSync(fd) { closes++; fs.closeSync(fd); },
    }, totals);
    await writeFile(file, "before");
    const first = read(file, 6);
    assert.equal(sha256(first), sha256("before"));
    await writeFile(file, "second");
    const second = read(file, 6);
    assert.equal(second, first);
    assert.equal(sha256(second), sha256("second"));
    assert.deepEqual([opens, reads, closes], [2, 8, 2]);
    assert.equal(totals.bufferedClockCalls, 8);
    assert.equal(totals.avoidedClockCalls, 16);
    assert.equal(totals.reusedViews, 1);
    assert.throws(() => read(file, 5), /size changed/);
    assert.throws(() => read(file, 7), /size changed/);
    assert.equal(closes, 4);
    await writeFile(file, Buffer.alloc(4097));
    assert.notEqual(read(file, 4097), read(file, 4097));
    assert.equal(totals.reusedViews, 1);
    assert.notEqual(createVerificationReader(fs).read(file, 4097).buffer, second.buffer);
  });
});

test("verification reuses only fully read bytes, checks EOF and closes every opened descriptor", async () => {
  const { createVerificationReader } = await import("./packaging-tree.mjs");
  const fs = await import("node:fs");
  await temporaryDirectory("stage-small-reads-", async root => {
    const file = path.join(root, "fixture");
    const original = Buffer.from("abcdef");
    await writeFile(file, original);
    let reads = 0, closes = 0, fallback = 0, fail = false;
    const { read } = createVerificationReader({
      ...fs,
      readSync(fd, buffer, offset, length) {
        reads++;
        if (fail) throw new Error("read failed");
        return fs.readSync(fd, buffer, offset, Math.min(2, length));
      },
      readFileSync(...args) { fallback++; return fs.readFileSync(...args); },
      closeSync(fd) { closes++; fs.closeSync(fd); },
    });
    const content = read(file, 6);
    assert.deepEqual(content, original);
    assert.equal(reads, 4); // Three short reads plus the explicit EOF.
    assert.throws(() => read(file, 5), /size changed/);
    assert.throws(() => read(file, 7), /size changed/);
    assert.throws(() => read(file, 0), /size changed/);
    fail = true;
    assert.throws(() => read(file, 6), /read failed/);
    fail = false;
    assert.equal(closes, 5);
    for (const size of [0, 1, 65_535, 65_536, 65_537]) {
      const bytes = Buffer.alloc(size, size % 251);
      await writeFile(file, bytes);
      const value = read(file, size);
      assert.deepEqual(value, bytes);
      assert.equal(value.buffer === content.buffer, size <= 65_536);
    }
    assert.equal(fallback, 0);
    assert.throws(() => read(file, 65_538), /size changed/);
    assert.equal(closes, 11);
    const link = path.join(root, "link");
    await symlink("fixture", link);
    // The target has the expected length, so following it would pass.
    assert.throws(() => read(link, 65_537), { code: "ELOOP" });
    const large = 4 * 1024 * 1024;
    const medium = read(file, 65_537);
    await writeFile(file, Buffer.alloc(large, 31));
    const { read: normal, hashLarge } = createVerificationReader(fs);
    const atLimit = normal(file, large);
    assert.deepEqual(atLimit, Buffer.alloc(large, 31));
    assert.throws(() => normal(file, large - 1), /size changed/);
    assert.throws(() => hashLarge(file, large + 1), /size changed/);
    await writeFile(file, Buffer.alloc(70_001, 37));
    assert.equal(normal(file, 70_001).buffer, atLimit.buffer);
    assert.equal(read(file, 70_001).buffer, medium.buffer);
    assert.notEqual(medium.buffer, atLimit.buffer);
    await writeFile(file, Buffer.alloc(large + 1, 41));
    assert.equal(hashLarge(file, large + 1).digest, createHash("sha256").update(Buffer.alloc(large + 1, 41)).digest("hex"));
    assert.equal(fallback, 0);
    assert.throws(() => normal(file, large), /size changed/);
    assert.throws(() => hashLarge(file, large + 2), /size changed/);
    assert.throws(() => hashLarge(link, large + 1), { code: "ELOOP" });
    await writeFile(file, original);
    assert.throws(() => read(link, original.length), { code: "ELOOP" });
  });
});

test("large verification reads stream through one bounded buffer and close on every outcome", async () => {
  const { createVerificationReader } = await import("./packaging-tree.mjs");
  const fs = await import("node:fs");
  const chunk = 1024 * 1024;
  const data = Buffer.alloc(5 * chunk);
  for (let i = 0; i < 5; i++) data.fill(i, i * chunk, (i + 1) * chunk);
  const expected = createHash("sha256").update(data).digest("hex");
  await temporaryDirectory("stage-stream-", async root => {
    const file = path.join(root, "file");
    await writeFile(file, data);
    let scratch, reads = 0, closes = 0, limit = chunk;
    const { hashLarge } = createVerificationReader({
      ...fs,
      readFileSync() { assert.fail("unexpected whole-file allocation"); },
      readSync(fd, buffer, offset, length) {
        scratch ??= buffer;
        assert.equal(buffer, scratch);
        assert.equal(buffer.length, chunk);
        assert.ok(length > 0 && length <= chunk);
        reads++;
        if (!limit) throw new Error("read failed");
        return fs.readSync(fd, buffer, offset, Math.min(limit, length));
      },
      closeSync(fd) { closes++; fs.closeSync(fd); },
    });
    const result = hashLarge(file, data.length, true);
    assert.equal(result.digest, expected);
    assert.ok(result.hashMs > 0);
    assert.equal(reads, 6); // Five exact chunks and a separate EOF probe.
    limit = chunk - 7;
    assert.equal(hashLarge(file, data.length).digest, expected);
    assert.throws(() => hashLarge(file, data.length - 1), /size changed/);
    assert.throws(() => hashLarge(file, data.length + 1), /size changed/);
    limit = 0;
    assert.throws(() => hashLarge(file, data.length), /read failed/);
    assert.equal(closes, 5);
  });
});

test("small and large files match the independent stage walk on every recheck", async () => {
  const { verifyTreeInWorker, stageTreeDigest } = await import("./packaging-tree.mjs");
  await temporaryDirectory("stage-recheck-bytes-", async root => {
    await mkdir(path.join(root, "backend"));
    const large = 4 * 1024 * 1024;
    for (const size of [0, 1, 65_535, 65_536, 65_537, large - 1, large, large + 1]) {
      await writeFile(path.join(root, "backend", String(size)), Buffer.alloc(size, 23));
    }
    const first = await stageTreeDigest(root);
    const metrics = new Map();
    assert.equal(await verifyTreeInWorker(root, (key, value) => metrics.set(key, value)), first);
    for (const [bucket, count, bytes] of [["small", 4, 131072], ["medium", 3, 65536 + large * 2], ["large", 1, large + 1]]) {
      assert.equal(metrics.get(bucket + "Files"), count);
      assert.equal(metrics.get(bucket + "Bytes"), bytes);
      assert.ok(metrics.get(bucket + "ReadMs") > 0);
    }
    for (const size of [1, 65_536, 65_537, large - 1, large, large + 1]) {
      const file = path.join(root, "backend", String(size));
      await writeFile(file, Buffer.alloc(size, 42));
      const changed = await verifyTreeInWorker(root);
      assert.notEqual(changed, first);
      assert.equal(changed, await stageTreeDigest(root));
      await writeFile(file, Buffer.alloc(size, 23));
    }
    assert.equal(await verifyTreeInWorker(root), first);
  });
});

test("verification paths preserve canonical joins and literal names without changing the seal walk", async () => {
  const { verificationChildren } = await import("./packaging-tree.mjs");
  for (const parent of ["/", "/stage", "/stage/", "/stage/../dir", "relative"]) {
    for (const name of ["", ".", "..", "a/b", "a/../file", ".pnpm", "file\\name", "日本語\n🦉"]) {
      assert.equal(verificationChildren(parent)(name), path.join(parent, name));
    }
  }
});

test("delegated verification emits the same fields directly and rechecks nested links and files", async () => {
  const { scanStageEntries, createVerificationReader, encodeInventory, encodeFields } = await import("./packaging-tree.mjs");
  const fs = await import("node:fs");
  await temporaryDirectory("direct-fields-", async root => {
    const stage = await realpath(root);
    const nested = path.join(stage, "backend/日本語/a");
    await mkdir(nested, { recursive: true });
    await writeFile(path.join(nested, "data"), "one");
    await symlink("a/data", path.join(nested, "../link"));
    const io = { lstat: fs.lstatSync, realpath: fs.realpathSync.native, readdir: fs.readdirSync,
      readlink: fs.readlinkSync, readFile: fs.readFileSync };
    const worker = { ...io, verification: createVerificationReader(fs) };
    const compact = () => scanStageEntries(stage, ["backend"], false, worker, [], undefined, true);
    const packet = async () => {
      const reference = await scanStageEntries(stage, ["backend"], false, io);
      const fields = await compact();
      assert.equal(fields[0], "backend");
      assert.deepEqual(encodeFields(fields), encodeInventory(reference));
      return fields;
    };
    const first = await packet();
    await writeFile(path.join(nested, "data"), "two");
    assert.notDeepEqual(await packet(), first);
    await symlink("missing", path.join(nested, "broken"));
    await assert.rejects(compact(), /dangling stage symlink/);
    await rm(path.join(nested, "broken"));
    await symlink("cycle", path.join(nested, "cycle"));
    await assert.rejects(compact(), /symlink cycle/);
  });
});

test("stage inventory transfers preserve exact sorted bytes and reject missing or corrupt packets", async () => {
  const { encodeInventory, digestInventory, sha256 } = await import("./packaging-tree.mjs");
  const root = { path: ".", type: "directory", mode: 365 };
  const backend = { ...root, path: "backend" };
  const extra = { ...root, path: "backend.txt" };
  const child = { path: "backend/日本語\n🦉", type: "symlink", mode: 511, target: "../web" };
  const data = encodeInventory([backend, child]);
  const packet = structuredClone(data, { transfer: [data.buffer] });
  assert.equal(data.byteLength, 0);
  assert.equal(digestInventory([root, extra], ["backend"], [packet]), sha256(JSON.stringify([root, backend, extra, child])));
  for (const packets of [[], [packet, packet], [new Uint8Array([255])], [packet.slice(0, -1)],
    [encodeInventory([])], [encodeInventory([extra])]]) {
    assert.throws(() => digestInventory([root], ["backend"], packets));
  }
});

test("compact inventory preserves mixed store claims, file bytes, modes and literal link targets", async () => {
  const { encodeInventory, digestInventory, sha256 } = await import("./packaging-tree.mjs");
  const backend = { path: "backend", type: "directory", mode: 0 };
  const ui = { ...backend, path: "local-ui", mode: 0o755 };
  const file = { path: "local-ui/node_modules/.pnpm/🙂/index.js", type: "file", mode: 0o444,
    size: 0, sha256: sha256("") };
  const large = { ...file, path: "backend/\\a\n日本語", mode: 0o555, size: 2 ** 33, sha256: sha256("other") };
  const link = { path: "backend/link", type: "symlink", mode: 0o777, target: "../local-ui/\"file\"" };
  const packets = [encodeInventory([backend, file, link]), encodeInventory([ui, large])];
  const expected = JSON.stringify([backend, large, link, ui, file]);
  assert.ok(packets[0].byteLength + packets[1].byteLength < Buffer.byteLength(expected));
  assert.equal(digestInventory([], ["backend", "local-ui"], packets), sha256(expected));
  assert.throws(() => digestInventory([], ["local-ui", "backend"], packets));
  assert.throws(() => encodeInventory([{ ...backend, type: "unknown" }]));
});

test("inventory rejects partial records, bad metadata and malformed file digests", async () => {
  const { digestInventory, sha256 } = await import("./packaging-tree.mjs");
  const hash = sha256("");
  for (const fields of [
    ["file"], ["file", 0], [null, 0, null], ["", 0, null], ["file", 512, null],
    ["file", -1, null], ["file", 1.5, null], ["file", 0, ""], ["file", 0, {}],
    ["file", 0, -1, hash], ["file", 0, 1.5, hash], ["file", 0, 0], ["file", 0, 0, null],
    ["file", 0, 0, hash.slice(1)], ["file", 0, 0, "A".repeat(64)], ["file", 0, 0, "雪".repeat(64)],
  ]) {
    const packet = new TextEncoder().encode(JSON.stringify(["backend", 365, null, ...fields]));
    assert.throws(() => digestInventory([], ["backend"], [packet]), /invalid stage inventory/);
  }
});

test("prestarted stage workers take only fresh plans and exit even after a smaller or missing tree", async () => {
  const { verificationBatch, verifyTreeInWorker, stageTreeDigest } = await import("./packaging-tree.mjs");
  await temporaryDirectory("stage-prestart-", async root => {
    const file = path.join(root, "backend", "a");
    await mkdir(path.dirname(file));
    await writeFile(file, "before");
    const before = await stageTreeDigest(root);
    const batch = verificationBatch();
    try {
      batch.warm();
      await writeFile(file, "after!");
      await writeFile(path.join(root, "new"), "new");
      const after = await verifyTreeInWorker(root, undefined, 4, batch.take);
      assert.notEqual(after, before);
      assert.equal(after, await stageTreeDigest(root));
    } finally { await batch.close(); }
    try {
      batch.warm();
      await assert.rejects(verifyTreeInWorker(path.join(root, "missing"), undefined, 4, batch.take), { code: "ENOENT" });
    } finally { await batch.close(); }
  });
});

test("prestarted stage workers retain idle failures and drain partial launches before cleanup", async () => {
  const { verificationBatch } = await import("./packaging-tree.mjs");
  for (const fault of ["spawn", "exit", "error", "message", "handoff"]) {
    const idle = new EventEmitter();
    const stopped = Promise.withResolvers();
    idle.terminate = () => { stopped.resolve(); };
    idle.postMessage = () => { throw Error("handoff failed"); };
    let calls = 0;
    const batch = verificationBatch(data => {
      assert.deepEqual(data, { operation: "prestart" });
      if (calls++ === 0) return idle;
      throw Error("spawn failed");
    });
    assert.throws(() => batch.warm(), /spawn failed/);
    if (fault === "exit") idle.emit("exit", 0);
    if (fault === "error") idle.emit("error", Error("early failure"));
    if (fault === "message") idle.emit("message", "unexpected");
    if (fault !== "spawn") assert.throws(() => batch.take({ operation: "verify" }),
      { exit: /exited/, error: /early failure/, message: /unexpected/, handoff: /handoff failed/ }[fault]);
    let finished = false;
    const closing = batch.close().finally(() => { finished = true; });
    const checked = ["exit", "error", "message"].includes(fault) ? assert.rejects(closing) : closing;
    if (fault !== "exit") {
      await stopped.promise;
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(finished, false);
      idle.emit("exit", 1);
    }
    await checked;
  }
});

test("stage verification starts peers together and drains every exit on delivery and scanner failures", async () => {
  const { verifyTreeInWorker } = await import("./packaging-tree.mjs");
  await temporaryDirectory("stage-peers-", async root => {
    for (const dir of ["backend", "local-ui"]) await mkdir(path.join(root, dir));
    for (const fault of ["startup", "duplicate", "coordinator", "handoff"]) {
      const ready = Promise.withResolvers();
      const coordinator = new EventEmitter(), backend = new EventEmitter(), local = new EventEmitter();
      let settled = false, terminated = false;
      coordinator.terminate = () => { terminated = true; coordinator.emit("exit", 1); };
      coordinator.postMessage = packets => {
        if (fault === "handoff") throw new Error("handoff failed");
        if (fault === "coordinator") return;
        assert.deepEqual(packets, []);
        coordinator.emit("exit", 1);
      };
      const checking = verifyTreeInWorker(root, undefined, 4, ({ operation, name }) => {
        if (operation === "verify") return coordinator;
        if (name === "backend") return backend;
        ready.resolve();
        if (fault === "startup") throw new Error("launch failed");
        return local;
      }).finally(() => { settled = true; });
      const failed = assert.rejects(checking, {
        startup: /launch failed/, duplicate: /invalid stage inventory/,
        handoff: /handoff failed/, coordinator: /stage digest/,
      }[fault]);
      await waitWithTimeout(ready.promise, 2000, "peer creation deadline");
      if (fault === "coordinator") coordinator.emit("exit", 1);
      if (fault !== "startup") {
        local.emit("message", new Uint8Array([1]));
        local.emit("exit", 0);
      }
      backend.emit("message", new Uint8Array([2]));
      if (fault === "duplicate") backend.emit("message", new Uint8Array([3]));
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(settled, false);
      backend.emit("exit", 0);
      await failed;
      assert.equal(terminated, fault === "handoff");
    }
  });
});

test("stage workers reject duplicate, undecodable and incomplete results after exit", async () => {
  const { stageDigestResult } = await import("./packaging-tree.mjs");
  for (const bad of ["duplicate", "messageerror", "missing"]) {
    const worker = new EventEmitter();
    let settled = false;
    const result = stageDigestResult(worker).finally(() => { settled = true; });
    if (bad !== "missing") worker.emit("message", "a".repeat(64));
    if (bad === "duplicate") worker.emit("message", "b".repeat(64));
    if (bad === "messageerror") worker.emit("messageerror", new Error("cannot decode"));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false);
    worker.emit("exit", 0);
    await assert.rejects(result, /stage digest|cannot decode/);
  }
});

test("stage verification waits for worker exit and refuses incomplete or failed reads", async () => {
  const { stageDigestResult } = await import("./packaging-tree.mjs");
  const digest = "1".repeat(64);
  for (const [message, code, failure] of [
    [undefined, 0, /stage digest/],
    ["malformed", 0, /stage digest/],
    [digest, 1, /stage digest/],
    [digest, 0, null],
  ]) {
    const worker = new EventEmitter();
    const result = stageDigestResult(worker);
    if (message) worker.emit("message", message);
    worker.emit("exit", code);
    if (failure) await assert.rejects(result, failure);
    else assert.equal(await result, digest);
  }
  const worker = new EventEmitter();
  let settled = false;
  const result = stageDigestResult(worker).finally(() => { settled = true; });
  worker.emit("error", new Error("stage read failure"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  worker.emit("exit", 1);
  await assert.rejects(result, /stage read failure/);
});

test("initial stage validation rejects symlink cycles without sealing any payload", async () => {
  await temporaryDirectory("packaging-cycle-", async (root) => {
    const stage = path.join(root, "stage");
    await mkdir(path.join(stage, "backend"), { recursive: true, mode: 0o700 });
    await mkdir(path.join(stage, "web"), { mode: 0o700 });
    await writeFile(path.join(stage, "backend", "a"), "unchanged", { mode: 0o600 });
    await symlink("cycle-b", path.join(stage, "backend", "cycle-a"));
    await symlink("cycle-a", path.join(stage, "backend", "cycle-b"));
    await assert.rejects(sealAndDescribeStage(stage, {}), /ambiguous stage symlink cycle/);
    assert.equal((await lstat(path.join(stage, "backend"))).mode & 0o777, 0o700);
    assert.equal((await lstat(path.join(stage, "backend", "a"))).mode & 0o777, 0o600);
    await assert.rejects(lstat(path.join(stage, "manifest.json")), { code: "ENOENT" });
  });
});

// Builtin mocks are process-local. These top-level tests rely on node:test's
// default serial scheduling; concurrency: false only controls their subtests.
// Restore the mocks and named ESM bindings before fixture teardown.
async function withTraversalProbe(t, operation) {
  await temporaryDirectory("packaging-traversal-probe-", async (root) => {
    const stage = path.join(await realpath(root), "stage");
    await mkdir(path.join(stage, "backend", "a"), { recursive: true, mode: 0o700 });
    await mkdir(path.join(stage, "web"), { mode: 0o700 });
    const first = path.join(stage, "backend", "a", "z");
    const next = path.join(stage, "backend", "a.txt");
    const last = path.join(stage, "backend", "b.txt");
    for (const file of [first, next, last]) await writeFile(file, "payload", { mode: 0o600 });
    const original = { ...fsPromises };
    const gates = [];
    let pending;
    const probe = {
      stage, first, next, last, original,
      defer() { const gate = Promise.withResolvers(); gates.push(gate); return gate; },
      patch(name, implementation) {
        t.mock.method(fsPromises, name, implementation);
        syncBuiltinESMExports();
      },
      start() {
        // Exercise the worker's actual sealing algorithm in this process
        // so the deferred I/O and iterator failures are observable.
        pending = sealStage(stage, {}, fsPromises).then(
          (value) => ({ value }), (error) => ({ error }),
        );
        return pending;
      },
      async assertUnsealed() {
        for (const directory of ["backend", "backend/a", "web"]) {
          assert.equal((await original.lstat(path.join(stage, directory))).mode & 0o777, 0o700);
        }
        for (const file of [first, next, last]) {
          const info = await original.lstat(file).catch((error) => {
            if (error.code === "ENOENT") return null;
            throw error;
          });
          if (info?.isFile()) assert.equal(info.mode & 0o777, 0o600);
        }
        await assert.rejects(original.lstat(path.join(stage, "manifest.json")), { code: "ENOENT" });
      },
    };
    try { await operation(probe); }
    finally {
      for (const gate of gates) gate.resolve();
      await pending;
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
}

const probeEvent = (promise) => waitWithTimeout(promise, 2000, "traversal probe event");

test("parallel seal walks re-list every entry and match the independent reference inventory", async () => {
  const { scanSealInventory, walkTree } = await import("./packaging-tree.mjs");
  const fs = await import("node:fs");
  const io = { realpath: fs.realpathSync.native, lstat: fs.lstatSync, readFile: fs.readFileSync,
    readdir: fs.readdirSync, readlink: fs.readlinkSync };
  await temporaryDirectory("seal-scan-", async root => {
    const stage = path.join(root, "stage");
    await mkdir(path.join(stage, "backend", "inner"), { recursive: true });
    const store = path.join(stage, "local-ui/node_modules/.pnpm");
    await mkdir(store, { recursive: true });
    for (let i = 0; i < 15; i++) await writeFile(path.join(store, String(i)), "one");
    await symlink("../backend/inner/entry", path.join(stage, "local-ui", "link"));
    await writeFile(path.join(stage, "backend", "inner", "entry"), "one");
    await symlink("backend/inner/entry", path.join(stage, "alias"));
    await symlink("stage", path.join(root, "stage-alias"));
    const scan = () => scanSealInventory(path.join(root, "stage-alias"), io);
    const first = await scan();
    assert.deepEqual(first, await walkTree(stage));
    await writeFile(path.join(stage, "backend.txt"), "sibling sorts before backend/inner");
    await writeFile(path.join(stage, "backend", "inner", "entry"), "two");
    await writeFile(path.join(store, "8"), "two");
    await writeFile(path.join(store, "extra"), "new");
    await chmod(path.join(store, "2"), 0o444);
    const second = await scan();
    assert.deepEqual(second, await walkTree(stage));
    assert.notDeepEqual(first.at(-1), second.at(-1));
    for (const file of ["backend/inner/entry", "local-ui/node_modules/.pnpm/8"]) {
      assert.notEqual(first.find(row => row.path === file).sha256, second.find(row => row.path === file).sha256);
    }
    await symlink("../outside", path.join(stage, "escape"));
    await assert.rejects(scan(), /escapes the stage/);
    await rm(path.join(stage, "escape"));
    await symlink("../../../../outside", path.join(store, "escape"));
    await assert.rejects(scan(), /escapes the stage/);
  });
});

test("size records count repeated physical reads and reject malformed or incomplete totals", () => {
  const lines = [];
  const timer = packagingProgress.createPackagingOperationTimer({ write: line => lines.push(line) });
  for (let i = 0; i < 38; i++) {
    for (const tier of ["small", "medium", "large"]) {
      timer.recordWorker(tier + "Files", 2);
      timer.recordWorker(tier + "Bytes", 100);
      timer.recordWorker(tier + "ReadMs", 1.5);
    }
  }
  timer.finish();
  const row = lines.find(line => line.startsWith("packaging-smoke: reads "));
  const parse = line => packagingProgress.parsePackagingTimings(Buffer.from(line)).readSizes;
  assert.ok(row);
  assert.deepEqual(parse(row), {
    smallFiles: 76, smallBytes: 3800, smallReadMs: 57,
    mediumFiles: 76, mediumBytes: 3800, mediumReadMs: 57,
    largeFiles: 76, largeBytes: 3800, largeReadMs: 57,
  });
  for (const bad of [row + row, row.trimEnd(), row.replace("3800", "-2"), row.replace("76", "private"),
    row.replace("57", "9007199254740992")]) assert.equal(parse(bad), undefined);
});

test("I/O and manifest diagnostics are additive, independently optional and bounded", () => {
  const lines = [];
  const timer = packagingProgress.createPackagingOperationTimer({ write: line => lines.push(line) });
  const groups = [
    ["overhead", "overheadTimings", ["bufferedClockCalls", "avoidedClockCalls", "reusedViews", "estimatedClockUs"]],
    ["file-io", "fileIoTimings", ["lstatMs", "openMs", "readSyncMs", "closeMs"]],
    ["manifest", "manifestTimings", ["manifestReadMs", "manifestParseMs", "manifestHashMs", "manifestCompareMs"]],
    ["verify-wait", "verificationWait", ["treeWaitMs", "manifestWaitMs"]],
  ];
  for (let i = 0; i < 38; i++) for (const [, , fields] of groups) {
    for (const field of fields) timer.recordWorker(field, 1.5);
  }
  timer.finish();
  for (const [name, field, keys] of groups) {
    const row = lines.find(s => s.startsWith("packaging-smoke: " + name + " "));
    assert.ok(row);
    const parse = input => packagingProgress.parsePackagingTimings(Buffer.from(input))[field];
    assert.deepEqual(parse(lines.join("")), Object.fromEntries(keys.map(key => [key, 57])));
    for (const bad of ["", row + row, row.trimEnd(), row.replace("57", "-1"),
      row.replace("57", "private"), row.replace("57", "9007199254740992")]) {
      assert.equal(parse(bad), undefined);
    }
  }
});

test("verification totals project all repeated checks without changing the digest verdict", () => {
  const lines = [];
  const timer = packagingProgress.createPackagingOperationTimer({ write: line => lines.push(line) });
  for (let i = 0; i < 38; i++) {
    timer.recordWorker("readMs", 1.5);
    timer.recordWorker("hashMs", 2);
    timer.recordWorker("sortMs", 3);
    timer.recordWorker("transferMs", 4);
    timer.recordWorker("finalDigestMs", 5);
    timer.recordWorker("startupMs", 4);
    timer.recordWorker("encodeMs", 5);
    timer.recordWorker("handoffMs", 6);
    timer.recordWorker("decodeMs", 7);
    timer.recordWorker("messageBytes", 1000);
  }
  timer.finish();
  const row = lines.find(line => line.startsWith("packaging-smoke: verify "));
  const parse = extra => packagingProgress.parsePackagingTimings(Buffer.from(completeTimingLog() + extra));
  assert.deepEqual(parse(row).verifyTimings, {
    readMs: 57, hashMs: 76, sortMs: 114, transferMs: 152, finalDigestMs: 190,
  });
  const transport = lines.find(line => line.startsWith("packaging-smoke: transport "));
  assert.deepEqual(parse(transport).transportTimings, {
    startupMs: 152, encodeMs: 190, handoffMs: 228, decodeMs: 266, messageBytes: 38000,
  });
  for (const bad of [transport + transport, transport.trimEnd(), transport.replace("38000", "private"),
    transport.replace("152", "-1"), transport.replace("190", "9007199254740992")]) {
    assert.deepEqual(parse(row + bad), parse(row));
  }
  for (const bad of [row + row, row.trimEnd(), row.replace("57", "-1"), row.replace("57", "9007199254740992"),
    row.replace("hashMs", "private")]) assert.deepEqual(parse(bad), parse(""));
});

test("CPU diagnostics expose only recognized models and tolerate absent samples and broken output", async () => {
  const { reportCpuModel } = await import("./build-diagnostics.mjs");
  const parse = extra => packagingProgress.parsePackagingTimings(Buffer.from(completeTimingLog() + extra));
  for (const [model, expected] of [
    ["Intel(R) Xeon(R) Platinum 8370C CPU @ 2.80GHz", "Intel-Xeon-8370C"],
    ["Intel(R) Xeon(R) CPU E5-2673 v4 @ 2.30GHz", "Intel-Xeon-E5-2673-v4"],
    ["AMD EPYC 7763 64-Core Processor", "AMD-EPYC-7763"], ["Apple M3 Pro", "Apple-M3-Pro"],
    ["private\n::warning::secret", "unknown"], [undefined, "unknown"],
  ]) {
    const lines = [];
    reportCpuModel(() => [{ model }], line => lines.push(line));
    const row = "packaging-smoke: cpu-model " + expected + "\n";
    assert.deepEqual(lines, [row]);
    assert.equal(parse(row).cpuModel, expected);
    assert.deepEqual(parse(row + row), parse(""));
  }
  assert.deepEqual(parse("packaging-smoke: cpu-model private\n"), parse(""));
  reportCpuModel(() => { throw new Error("no cpu data"); });
  reportCpuModel(() => [], () => { throw new Error("no output"); });
});

test("seal timings exclude private data and preserve the independent final digest", async () => {
  const { stageTreeDigest, walkTree } = await import("./packaging-tree.mjs");
  const lines = [];
  const timer = packagingProgress.createPackagingOperationTimer({ write: line => lines.push(line) });
  await temporaryDirectory("seal-timing-", async root => {
    const stage = path.join(root, "stage");
    for (const name of ["backend", "web", "local-ui"]) {
      await mkdir(path.join(stage, name), { recursive: true });
      await writeFile(path.join(stage, name, "private"), "secret");
    }
    const result = await sealAndDescribeStage(stage, {}, timer.recordWorker);
    assert.deepEqual(result.manifest.inventory, (await walkTree(stage)).filter(row => row.path !== "manifest.json"));
    assert.equal(result.stageTreeSha256, await stageTreeDigest(stage));
    timer.finish();
    const row = lines.find(line => line.startsWith("packaging-smoke: seal "));
    assert.match(row, /^packaging-smoke: seal validateMs=\d+ permissionsMs=\d+ inventoryMs=\d+ manifestMs=\d+ digestMs=\d+\n$/);
    const parse = extra => packagingProgress.parsePackagingTimings(Buffer.from(completeTimingLog() + extra));
    const phases = parse(row).sealTimings;
    assert.ok(phases.validateMs > 0 && phases.inventoryMs > 0);
    for (const bad of [row + row, row.trimEnd(), row.replace(/=\d+/, "=-1"), row.replace("manifestMs", "private")]) {
      assert.deepEqual(parse(bad), parse(""));
    }
  });
});

test("traversal overlaps only one next metadata entry with one serial content read", { concurrency: false }, async (t) => {
  await withTraversalProbe(t, async (probe) => {
    const reading = probe.defer();
    const releaseRead = probe.defer();
    const prefetched = probe.defer();
    let activeReads = 0;
    let maxReads = 0;
    let activeMetadata = 0;
    let maxMetadata = 0;
    let laterEntrySeen = false;
    probe.patch("lstat", async (file, ...args) => {
      activeMetadata++; maxMetadata = Math.max(maxMetadata, activeMetadata);
      try {
        if (file === probe.last) laterEntrySeen = true;
        const info = await probe.original.lstat(file, ...args);
        if (file === probe.next) prefetched.resolve();
        return info;
      } finally { activeMetadata--; }
    });
    probe.patch("readFile", async (file, ...args) => {
      activeReads++; maxReads = Math.max(maxReads, activeReads);
      try {
        if (file === probe.first) { reading.resolve(); await releaseRead.promise; }
        return await probe.original.readFile(file, ...args);
      } finally { activeReads--; }
    });
    const result = probe.start();
    await probeEvent(reading.promise);
    await probeEvent(prefetched.promise);
    assert.equal(activeReads, 1);
    assert.equal(laterEntrySeen, false);
    releaseRead.resolve();
    assert.equal((await result).error, undefined);
    assert.equal(maxReads, 1);
    assert.equal(maxMetadata, 1);
    assert.equal(activeReads + activeMetadata, 0);
  });
});

test("traversal closes an already-yielded nested prefetch after an earlier read error", { concurrency: false }, async (t) => {
  await withTraversalProbe(t, async (probe) => {
    const nestedNext = path.join(probe.stage, "backend", "a", "zz");
    await writeFile(nestedNext, "prefetched payload", { mode: 0o600 });
    const prefetched = probe.defer();
    const primary = new Error("earlier read failure after nested prefetch yielded");
    const reads = [];
    let laterEntrySeen = false;
    let prefetchSettledBeforeFailure = false;
    probe.patch("lstat", async (file, ...args) => {
      if (file === probe.next || file === probe.last) laterEntrySeen = true;
      const info = await probe.original.lstat(file, ...args);
      if (file === nestedNext) prefetched.resolve();
      return info;
    });
    probe.patch("readFile", async (file, ...args) => {
      reads.push(file);
      if (file === probe.first) {
        await probeEvent(prefetched.promise);
        // The real regular-file lstat has resolved. Only promise microtasks
        // remain to propagate its yield through nested yield* and settle next().
        // A new event-loop turn drains those before the current read rejects.
        await new Promise((resolve) => setImmediate(resolve));
        prefetchSettledBeforeFailure = true;
        throw primary;
      }
      return probe.original.readFile(file, ...args);
    });
    assert.equal((await probe.start()).error, primary);
    assert.equal(prefetchSettledBeforeFailure, true);
    assert.equal(laterEntrySeen, false);
    assert.deepEqual(reads, [probe.first]);
    await probe.assertUnsealed();
    assert.equal((await probe.original.lstat(nestedNext)).mode & 0o777, 0o600);
  });
});

for (const metadataOperation of ["lstat", "readlink", "realpath"]) {
  test(`traversal drains pending ${metadataOperation} before returning an earlier read error`, { concurrency: false }, async (t) => {
    await withTraversalProbe(t, async (probe) => {
      if (metadataOperation !== "lstat") {
        await rm(probe.next);
        await symlink("a/z", probe.next);
      }
      const reading = probe.defer();
      const releaseRead = probe.defer();
      const metadataStarted = probe.defer();
      const releaseMetadata = probe.defer();
      const primary = new Error("earlier DFS content failure");
      let metadataActive = false;
      let laterEntrySeen = false;
      let completed = false;
      probe.patch("lstat", async (file, ...args) => {
        if (file === probe.last) laterEntrySeen = true;
        if (metadataOperation === "lstat" && file === probe.next) {
          metadataActive = true; metadataStarted.resolve();
          await releaseMetadata.promise; metadataActive = false;
        }
        return probe.original.lstat(file, ...args);
      });
      if (metadataOperation !== "lstat") probe.patch(metadataOperation, async (file, ...args) => {
        if (file === probe.next) {
          metadataActive = true; metadataStarted.resolve();
          await releaseMetadata.promise; metadataActive = false;
        }
        return probe.original[metadataOperation](file, ...args);
      });
      probe.patch("readFile", async (file, ...args) => {
        if (file === probe.first) { reading.resolve(); await releaseRead.promise; throw primary; }
        return probe.original.readFile(file, ...args);
      });
      const result = probe.start();
      result.then(() => { completed = true; });
      await probeEvent(reading.promise);
      await probeEvent(metadataStarted.promise);
      releaseRead.resolve();
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(completed, false);
      assert.equal(metadataActive, true);
      releaseMetadata.resolve();
      assert.equal((await result).error, primary);
      assert.equal(metadataActive, false);
      assert.equal(laterEntrySeen, false);
      await probe.assertUnsealed();
    });
  });
}

for (const earlierReadFails of [false, true]) {
  test(`traversal preserves DFS error order when prefetched metadata fails first (read fails: ${earlierReadFails})`, { concurrency: false }, async (t) => {
    await withTraversalProbe(t, async (probe) => {
      const metadataFailed = probe.defer();
      const primary = new Error("earlier DFS read failure");
      let metadataError;
      probe.patch("lstat", async (file, ...args) => {
        if (file === probe.next) {
          await probe.original.rm(file);
          try { return await probe.original.lstat(file, ...args); }
          catch (error) { metadataError = error; metadataFailed.resolve(); throw error; }
        }
        return probe.original.lstat(file, ...args);
      });
      probe.patch("readFile", async (file, ...args) => {
        if (file === probe.first) {
          await probeEvent(metadataFailed.promise);
          if (earlierReadFails) throw primary;
        }
        return probe.original.readFile(file, ...args);
      });
      const { error } = await probe.start();
      assert.equal(metadataError?.code, "ENOENT");
      assert.equal(error, earlierReadFails ? primary : metadataError);
      await probe.assertUnsealed();
    });
  });
}

test("traversal cleanup errors cannot replace an earlier content failure", { concurrency: false }, async (t) => {
  await withTraversalProbe(t, async (probe) => {
    const primary = new Error("content failure remains primary");
    const generatorPrototype = Object.getPrototypeOf(Object.getPrototypeOf((async function* () {})()));
    const originalReturn = generatorPrototype.return;
    let closes = 0;
    t.mock.method(generatorPrototype, "return", async function (...args) {
      await originalReturn.apply(this, args);
      closes++;
      throw new Error("injected iterator close failure");
    });
    probe.patch("readFile", async (file, ...args) => {
      if (file === probe.first) throw primary;
      return probe.original.readFile(file, ...args);
    });
    assert.equal((await probe.start()).error, primary);
    assert.ok(closes > 0);
    await probe.assertUnsealed();
  });
});

test("stage sealing refuses regular files hardlinked to mutable sources", async () => {
  await temporaryDirectory("packaging-stage-hardlink-test-", async (root) => {
    const sourceRoot = path.join(root, "source");
    const stageRoot = path.join(root, "stage");
    await mkdir(sourceRoot);
    await mkdir(path.join(stageRoot, "backend"), { recursive: true });
    await mkdir(path.join(stageRoot, "web"), { recursive: true });
    const sourceFile = path.join(sourceRoot, "artifact.js");
    await writeFile(sourceFile, "shared\n", { mode: 0o600 });
    await link(sourceFile, path.join(stageRoot, "backend", "artifact.js"));
    await assert.rejects(
      assertNoSharedRegularFiles(stageRoot, [sourceRoot]),
      /hardlink/,
    );
  });
});

test("local UI deployment copying separates source hardlinks before sealing", async () => {
  await temporaryDirectory("packaging-ui-copy-test-", async (root) => {
    const source = path.join(root, "source");
    const deployment = path.join(root, "deployment");
    const stage = path.join(root, "stage");
    await mkdir(source); await mkdir(deployment);
    const original = path.join(source, "artifact.js");
    await writeFile(original, "source remains writable\n", { mode: 0o600 });
    await link(original, path.join(deployment, "artifact.js"));
    await symlink("artifact.js", path.join(deployment, "internal.js"));
    await writeFile(path.join(deployment, "launcher"), "launcher", { mode: 0o755 });
    await mkdir(path.join(stage, "backend"), { recursive: true });
    await mkdir(path.join(stage, "web"));
    await copyLocalUiDeployment(deployment, path.join(stage, "local-ui"));
    const executable = await stat(path.join(stage, "local-ui", "launcher"));
    assert.equal(executable.mode & 0o777, (await stat(path.join(deployment, "launcher"))).mode & 0o777);
    assert.equal(await readlink(path.join(stage, "local-ui", "internal.js")), "artifact.js");
    await assertNoSharedRegularFiles(stage, [source, deployment]);
    await sealAndDescribeStage(stage, { schemaVersion: 1 });
    assert.equal((await stat(path.join(stage, "local-ui/artifact.js"))).mode & 0o777, 0o444);
    assert.equal((await stat(path.join(stage, "local-ui"))).mode & 0o777, 0o555);
    assert.equal((await stat(original)).mode & 0o777, 0o600);
    assert.equal(await readFile(original, "utf8"), "source remains writable\n");
    assert.equal(await realpath(path.join(stage, "local-ui/internal.js")), await realpath(path.join(stage, "local-ui/artifact.js")));
  });
});

test("deployment copy refuses existing destinations, including directory links", async () => {
  await temporaryDirectory("packaging-copy-existing-", async root => {
    const source = path.join(root, "source"), target = path.join(root, "target");
    await mkdir(source);
    await mkdir(target);
    await writeFile(path.join(source, "file"), "new");
    const alias = path.join(root, "alias");
    await symlink("target", alias);
    for (const destination of [target, alias]) {
      await assert.rejects(copyLocalUiDeployment(source, destination), /already exists/);
      assert.deepEqual(await readdir(target), []);
    }
  });
});

test("payload copy excludes only top-level Next build caches and standalone output", async () => {
  const { copyPayloadInWorker } = await import("./packaging-tree.mjs");
  await temporaryDirectory("packaging-copy-next-", async root => {
    const source = path.join(root, ".next"), build = path.join(root, "build");
    for (const name of ["cache", "standalone", "static/cache", "static/standalone"]) {
      await mkdir(path.join(source, name), { recursive: true });
      await writeFile(path.join(source, name, "asset"), name);
    }
    await copyPayloadInWorker(source, build, "next");
    assert.deepEqual(await readdir(build), ["static"]);
    for (const name of ["cache", "standalone"]) {
      assert.equal(await readFile(path.join(build, "static", name, "asset"), "utf8"), "static/" + name);
    }
    await copyPayloadInWorker(source, build);
    assert.deepEqual((await readdir(build)).sort(), ["cache", "standalone", "static"]);
    await assert.rejects(copyPayloadInWorker(path.join(root, "absent"), build), { code: "ENOENT" });
  });
});

test("cleanup prepares nested sealed directories without following external links", async () => {
  await temporaryDirectory("packaging-cleanup-directories-", async root => {
    const owned = path.join(root, "owned"), external = path.join(root, "external");
    const nested = path.join(owned, "nested");
    await mkdir(nested, { recursive: true });
    await mkdir(external);
    await writeFile(path.join(external, "sentinel"), "retained");
    await symlink(external, path.join(nested, "link"));
    await symlink("missing", path.join(nested, "dangling"));
    for (const dir of [nested, owned, external]) await chmod(dir, 0o555);
    await removeOwnedTree(owned);
    await assert.rejects(lstat(owned), { code: "ENOENT" });
    await removeOwnedTree(owned);
    assert.equal((await stat(external)).mode & 0o777, 0o555);
    assert.equal(await readFile(path.join(external, "sentinel"), "utf8"), "retained");
  });
});

test("cleanup refuses a replaced root before changing permissions or removing it", async () => {
  await temporaryDirectory("packaging-cleanup-replaced-", async root => {
    const target = path.join(root, "owned");
    await mkdir(target);
    const identity = await lstat(target);
    await rename(target, path.join(root, "original"));
    await mkdir(target, { mode: 0o555 });
    const mode = (await lstat(target)).mode;
    await assert.rejects(removeOwnedTree(target, identity), /changed identity/);
    assert.equal((await lstat(target)).mode, mode);
  });
});

test("owned-tree cleanup unlinks hardlinks without changing external source modes", async () => {
  await temporaryDirectory("packaging-cleanup-hardlink-test-", async (root) => {
    const source = path.join(root, "external.js");
    const owned = path.join(root, "owned");
    await writeFile(source, "unchanged source\n", { mode: 0o644 });
    await mkdir(owned, { mode: 0o700 });
    await link(source, path.join(owned, "injected.js"));
    await chmod(owned, 0o555);
    await removeOwnedTree(owned);
    assert.equal(await lstat(owned).catch((error) => error.code), "ENOENT");
    assert.equal((await stat(source)).mode & 0o777, 0o644);
    assert.equal(await readFile(source, "utf8"), "unchanged source\n");
  });
});

test("separate packaging scratch is journaled and retained until both roots and UI cleanup verify", async () => {
  await temporaryDirectory("packaging-scratch-", async root => {
    const journal = await createResourceLifecycleJournal(root);
    const primary = await createPackagingPrivateRoot(path.join(root, "private-"), async () => {});
    const mount = path.join(root, "mount");
    await mkdir(mount);
    const scratch = await allocatePackagingScratch(mount, journal, [primary.directory]);
    const record = journal.state.resources.find(item => item.id === "build-root");
    assert.equal(record.identity.path, scratch.directory);
    assert.equal(record.identity.nonce, scratch.nonce);
    const cleanup = () => removePackagingRoots(primary, scratch, journal);
    for (const ownership of [primary, scratch]) {
      const marker = await readFile(ownership.markerPath);
      await writeFile(ownership.markerPath, "{}");
      await assert.rejects(cleanup(), /marker did not verify/);
      await writeFile(ownership.markerPath, marker);
    }
    await journal.acquired({ id: "local-ui-browser", type: "local-ui-process", owned: true, identity: {} });
    await assert.rejects(cleanup(), /cleanup is unconfirmed/);
    await assertPackagingPrivateRootOwnership(primary);
    await assertPackagingPrivateRootOwnership(scratch);
    await journal.cleanupFinished("local-ui-browser", { status: "exited" });
    await cleanup();
    assert.equal(record.cleanup.status, "removed");
    assert.deepEqual(await readdir(mount), []);
    await assert.rejects(lstat(primary.directory), { code: "ENOENT" });
  });
});

test("scratch allocation rolls back an unrecorded root on journal failure", async () => {
  await temporaryDirectory("packaging-scratch-", async root => {
    const journal = await createResourceLifecycleJournal(root);
    const mount = path.join(root, "mount");
    await mkdir(mount);
    journal.acquired = async () => { throw new Error("journal failed"); };
    await assert.rejects(allocatePackagingScratch(mount, journal, []), /journal failed/);
    assert.deepEqual(await readdir(mount), []);
    assert.equal(journal.state.resources[0].cleanup.status, "removed");
  });
});

test("retained execution roots stay outside diagnostic sanitization", async () => {
  await temporaryDirectory("packaging-retained-payload-test-", async (diagnostics) => {
    const ownership = await createPackagingExecutionRoot({ diagnostics, onPrivateRoot: () => {} });
    try {
      const canonicalDiagnostics = await realpath(diagnostics);
      assert.equal(ownership.directory.startsWith(canonicalDiagnostics + path.sep), false);
      const recoveryFile = path.join(ownership.directory, "recovery-state");
      await writeFile(recoveryFile, "synthetic-recovery-canary", { mode: 0o600 });
      await writeFile(path.join(diagnostics, "run.log"), "synthetic-recovery-canary");
      await sanitizeDiagnostics(diagnostics, ["synthetic-recovery-canary"]);
      assert.equal(await readFile(recoveryFile, "utf8"), "synthetic-recovery-canary");
      assert.equal((await stat(recoveryFile)).mode & 0o777, 0o600);
      assert.equal((await readFile(path.join(diagnostics, "run.log"), "utf8")).includes("synthetic-recovery-canary"), false);
    } finally { await removeOwnedTree(ownership.directory); }
  });
});

test("native package resolution and its manifest must both stay in the staged web closure", async () => {
  await temporaryDirectory("packaging-native-closure-test-", async (root) => {
    const stage = path.join(root, "stage-web");
    const stagedPackage = path.join(stage, "node_modules", "sharp");
    const outsidePackage = path.join(root, "ancestor-node-modules", "sharp");
    await mkdir(stagedPackage, { recursive: true });
    await mkdir(outsidePackage, { recursive: true });
    for (const packageRoot of [stagedPackage, outsidePackage]) {
      await writeFile(path.join(packageRoot, "index.js"), "module.exports = {};\n");
      await writeFile(
        path.join(packageRoot, "package.json"),
        '{"name":"sharp","version":"1.0.0"}\n',
      );
    }
    await assert.doesNotReject(
      assertPackageResolutionWithinRoot(
        stage,
        path.join(stagedPackage, "index.js"),
        path.join(stagedPackage, "package.json"),
        "sharp",
      ),
    );
    await assert.rejects(
      assertPackageResolutionWithinRoot(
        stage,
        path.join(outsidePackage, "index.js"),
        path.join(outsidePackage, "package.json"),
        "sharp",
      ),
      /escaped the staged web closure/,
    );
    await assert.rejects(
      assertPackageResolutionWithinRoot(
        stage,
        path.join(stagedPackage, "index.js"),
        path.join(outsidePackage, "package.json"),
        "sharp",
      ),
      /escaped the staged web closure/,
    );
  });
});

test("packaged runtime environment is strict, private, loopback, and supports MCP fallback", () => {
  const fallback = buildPackagedRuntimeEnvironment(
    {
      PATH: "/bin",
      LANG: "en_US.UTF-8",
      HOME: "/caller/home",
      AUTH0_CLIENT_SECRET: "caller-secret",
      GOOGLE_APPLICATION_CREDENTIALS: "/caller/key.json",
    },
    {
      home: "/private/runtime/home",
      temp: "/private/runtime/tmp",
      proxyOrigin: "http://127.0.0.1:41001",
      webOrigin: "http://127.0.0.1:41002",
      databaseUrl: "postgresql://synthetic@127.0.0.1:5433/context_router_deadbeef_test",
      auth: {
        domain: "127.0.0.1:4443",
        issuer: "https://127.0.0.1:4443/",
        audience: "urn:synthetic",
        clientId: "synthetic-client",
        clientSecret: "synthetic-secret",
        sessionSecret: "synthetic-session-secret",
        caCertificate: "/private/secrets/ca.crt",
      },
    },
  );
  assert.equal(fallback.HOME, "/private/runtime/home");
  assert.equal(fallback.TMPDIR, "/private/runtime/tmp");
  assert.equal(fallback.APP_BASE_URL, "http://127.0.0.1:41002");
  assert.equal(fallback.MCP_SERVER_URL, "http://127.0.0.1:41001");
  assert.equal(fallback.APP_HOST, "127.0.0.1");
  assert.equal(fallback.AUTH0_SECRET, "synthetic-session-secret");
  assert.equal(fallback.AUTH0_ISSUER, "https://127.0.0.1:4443/");
  assert.equal(fallback.AUTH0_AUDIENCE, "urn:synthetic");
  assert.equal("AUTH0_LEGACY_ISSUER" in fallback, false);
  assert.equal("AUTH0_IDENTITY_LINK_CLAIMS" in fallback, false);
  assert.equal(fallback.NODE_EXTRA_CA_CERTS, "/private/secrets/ca.crt");
  assert.equal("MCP_RESOURCE" in fallback, false);
  assert.equal("MCP_HTTP_ALLOWED_ORIGINS" in fallback, false);
  assert.equal(fallback.COREPACK_ENABLE_NETWORK, "0");
  assert.equal(JSON.stringify(fallback).includes("caller-secret"), false);
  assert.equal(JSON.stringify(fallback).includes("/caller/home"), false);

  const explicit = buildPackagedRuntimeEnvironment(
    { PATH: "/bin" },
    {
      home: "/private/runtime/home",
      temp: "/private/runtime/tmp",
      proxyOrigin: "http://127.0.0.1:41001",
      webOrigin: "http://127.0.0.1:41002",
      databaseUrl: "postgresql://synthetic@127.0.0.1:5433/context_router_deadbeef_test",
      auth: {
        domain: "127.0.0.1:4443",
        issuer: "https://127.0.0.1:4443/",
        audience: "urn:synthetic",
        clientId: "synthetic-client",
        clientSecret: "synthetic-secret",
        sessionSecret: "synthetic-session-secret",
        caCertificate: "/private/secrets/ca.crt",
      },
      explicitMcpResource: true,
      explicitMcpAllowedOrigins: true,
    },
  );
  assert.equal(explicit.MCP_RESOURCE, "http://127.0.0.1:41001/mcp");
  assert.equal(explicit.MCP_HTTP_ALLOWED_ORIGINS, "http://127.0.0.1:41002");
  assert.throws(
    () =>
      buildPackagedRuntimeEnvironment(
        { PATH: "/bin" },
        {
          home: "/private/runtime/home",
          temp: "/private/runtime/tmp",
          proxyOrigin: "http://127.0.0.1:41001",
          webOrigin: "http://127.0.0.1:41002",
          databaseUrl: "postgresql://synthetic@127.0.0.1:5433/context_router_deadbeef_test",
          auth: {
            domain: "127.0.0.1:4443",
            issuer: "https://127.0.0.1:4443/",
            audience: "urn:synthetic",
            clientId: "synthetic-client",
            clientSecret: "synthetic-secret",
          },
        },
      ),
    /sessionSecret/,
  );
});

test("backend readiness parsing accepts only the structured loopback record", () => {
  assert.deepEqual(
    parseBackendReadinessLine(
      '{"type":"context-router.backend.ready","version":1,"address":"127.0.0.1","port":43123}',
    ),
    { address: "127.0.0.1", port: 43123 },
  );
  assert.equal(parseBackendReadinessLine("Application is running"), null);
  assert.throws(
    () =>
      parseBackendReadinessLine(
        '{"type":"context-router.backend.ready","version":1,"address":"0.0.0.0","port":43123}',
      ),
    /loopback/,
  );
});

test("stable proxy is loopback-only, fail-closed, and switches exact targets", async () => {
  let firstRequests = 0;
  const firstSockets = new Set();
  const first = createServer((request, response) => {
    firstRequests += 1;
    response.end(`one:${request.url}`);
  });
  first.on("connection", (socket) => {
    firstSockets.add(socket);
    socket.once("close", () => firstSockets.delete(socket));
  });
  const second = createServer((request, response) => {
    response.end(`two:${request.url}`);
  });
  const firstOrigin = await listen(first);
  const secondOrigin = await listen(second);
  const proxy = await createStableLoopbackProxy();
  try {
    assert.match(proxy.origin, /^http:\/\/127\.0\.0\.1:[0-9]+$/);
    const before = await fetch(`${proxy.origin}/health`, { redirect: "manual" });
    assert.equal(before.status, 503);
    proxy.setTarget(firstOrigin);
    assert.equal(await (await fetch(`${proxy.origin}/health`)).text(), "one:/health");
    const rejectedAbsoluteForm = await new Promise((resolve, reject) => {
      const request = httpRequest(
        proxy.origin,
        { path: `${secondOrigin}/must-not-forward`, method: "GET" },
        (response) => {
          response.resume();
          response.once("end", () => resolve(response.statusCode));
        },
      );
      request.once("error", reject);
      request.end();
    });
    assert.equal(rejectedAbsoluteForm, 400);
    assert.equal(firstRequests, 1);
    for (const socket of firstSockets) socket.resetAndDestroy();
    await new Promise((resolve) => setTimeout(resolve, 25));
    proxy.setTarget(secondOrigin);
    assert.equal(await (await fetch(`${proxy.origin}/graphql`)).text(), "two:/graphql");
    proxy.clearTarget();
    assert.equal((await fetch(`${proxy.origin}/health`)).status, 503);
  } finally {
    await proxy.close();
    await Promise.all([close(first), close(second)]);
  }
});

test("web startup retries only a bounded EADDRINUSE collision and cleans the failed child", async () => {
  const ports = [41001, 41002];
  const stopped = [];
  const started = await startWebWithAddressRetry({
    allocatePort: async () => ports.shift(),
    start: async ({ port, attempt }) => ({
      managed: {
        id: attempt,
        outputTail: () => (attempt === 1 ? "listen EADDRINUSE" : "ready"),
      },
      origin: `http://127.0.0.1:${port}`,
    }),
    waitReady: async ({ managed }) => {
      if (managed.id === 1) throw new Error("web exited before readiness");
    },
    stop: async (managed) => stopped.push(managed.id),
  });
  assert.equal(started.port, 41002);
  assert.equal(started.attempts, 2);
  assert.deepEqual(stopped, [1]);

  await assert.rejects(
    startWebWithAddressRetry({
      allocatePort: async () => 42001,
      start: async () => ({
        managed: { id: 3, outputTail: () => "unexpected syntax failure" },
      }),
      waitReady: async () => {
        throw new Error("unexpected syntax failure");
      },
      stop: async (managed) => stopped.push(managed.id),
    }),
    /unexpected syntax failure/,
  );
  assert.deepEqual(stopped, [1, 3]);
});

test("web retries persist each distinct PID before readiness and terminalize collisions", async () => {
  await temporaryDirectory("packaging-web-retry-journal-test-", async (root) => {
    const journal = await createResourceLifecycleJournal(root);
    const lifecycle = createWebAttemptLifecycleHooks({ generation: 7, journal });
    const stopped = [];
    const started = await startWebWithAddressRetry({
      maxAttempts: 2,
      allocatePort: async () => 43000 + journal.state.resources.length,
      ...lifecycle,
      start: async ({ attempt, port, registerManaged }) => {
        const managed = {
          child: { pid: 9100 + attempt },
          outputTail: () => (attempt === 1 ? "listen EADDRINUSE" : "ready"),
        };
        registerManaged(managed);
        return { managed, origin: `http://127.0.0.1:${port}` };
      },
      waitReady: async ({ managed }) => {
        const persisted = JSON.parse(await readFile(journal.filePath, "utf8"));
        const current = persisted.resources.at(-1);
        assert.equal(current.status, "acquired");
        assert.equal(current.identity.pid, managed.child.pid);
        if (current.identity.attempt === 1) {
          throw new Error("listen EADDRINUSE before readiness");
        }
        const first = persisted.resources[0];
        assert.equal(first.cleanup.status, "exited");
      },
      stop: async (managed) => stopped.push(managed.child.pid),
    });
    assert.equal(started.attemptContext.id, "web-generation-7-attempt-2");
    assert.deepEqual(stopped, [9101]);
    assert.deepEqual(
      journal.state.resources.map(({ id }) => id),
      ["web-generation-7-attempt-1", "web-generation-7-attempt-2"],
    );
    assert.equal(journal.state.resources[0].cleanup.status, "exited");
    assert.equal(journal.state.resources[1].status, "acquired");
    await journal.cleanupFinished(started.attemptContext.id, { status: "exited" });
  });
});

test("web retry never hides lifecycle-hook failures that mention EADDRINUSE", async () => {
  let allocations = 0;
  let readinessCalls = 0;
  let stopCalls = 0;
  let stoppedRecord;
  await assert.rejects(
    startWebWithAddressRetry({
      maxAttempts: 3,
      allocatePort: async () => {
        allocations += 1;
        return 44000 + allocations;
      },
      beginAttempt: async () => ({ id: "attempt-1" }),
      start: async ({ registerManaged }) => {
        const managed = { child: { pid: 9201 }, outputTail: () => "" };
        registerManaged(managed);
        return { managed };
      },
      recordStarted: async () => {
        throw new Error("journal EADDRINUSE sentinel");
      },
      waitReady: async () => {
        readinessCalls += 1;
      },
      stop: async () => {
        stopCalls += 1;
      },
      recordStopped: async (record) => {
        stoppedRecord = record;
      },
    }),
    /journal EADDRINUSE sentinel/,
  );
  assert.equal(allocations, 1);
  assert.equal(readinessCalls, 0);
  assert.equal(stopCalls, 1);
  assert.equal(stoppedRecord.started.managed.child.pid, 9201);
});

test("web retry retains an immediately registered handle when start later throws", async () => {
  const stopped = [];
  let recorded;
  await assert.rejects(
    startWebWithAddressRetry({
      maxAttempts: 2,
      allocatePort: async () => 45001,
      beginAttempt: async () => ({ id: "attempt-1" }),
      start: async ({ registerManaged }) => {
        const managed = { child: { pid: 9301 }, outputTail: () => "EADDRINUSE" };
        registerManaged(managed);
        throw new Error("post-spawn EADDRINUSE failure");
      },
      waitReady: async () => assert.fail("readiness must not run"),
      stop: async (managed) => stopped.push(managed.child.pid),
      recordStopped: async (value) => {
        recorded = value;
      },
    }),
    /post-spawn EADDRINUSE failure/,
  );
  assert.deepEqual(stopped, [9301]);
  assert.equal(recorded.started.managed.child.pid, 9301);
});

function startupChild({ exitCode, logError } = {}) {
  const signals = [];
  const closed = Promise.withResolvers();
  const status = { exited: false, exitCode: null };
  const managed = {
    name: "fixture", status,
    child: {
      kill(signal) {
        signals.push(signal);
        status.signal = exitCode === undefined ? signal : null;
        status.exitCode = exitCode ?? null;
        status.exited = true;
        closed.resolve();
        return true;
      },
    },
    closePromise: closed.promise,
    async finishLog() { if (logError) throw logError; },
  };
  return { managed, signals };
}

for (const signalName of ["SIGINT", "SIGTERM"]) {
  test(`startup ${signalName} does not wait on the PID write but joins it before cleanup`, async () => {
    await temporaryDirectory("startup-pid-", async root => {
      const journal = await createResourceLifecycleJournal(root);
      const persist = journal.acquired.bind(journal);
      const pending = Promise.withResolvers();
      const writing = Promise.withResolvers();
      const { managed, signals } = startupChild();
      journal.acquired = async (...args) => {
        writing.resolve();
        await pending.promise;
        return persist(...args);
      };
      const probe = runStartupSignalProbe({
        childType: "web", signalName, journal,
        start: async () => {
          const saved = JSON.parse(await readFile(journal.filePath, "utf8"));
          assert.equal(saved.resources[0].status, "acquiring");
          return managed;
        },
      });
      try {
        await Promise.race([writing.promise, probe]);
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(signals, [signalName]);
        assert.equal(journal.state.resources[0].cleanup.status, "pending");
      } finally {
        pending.resolve();
        await probe;
      }
      const saved = JSON.parse(await readFile(journal.filePath, "utf8"));
      assert.equal(saved.resources[0].cleanup.status, "exited");
      assert.equal(saved.resources[0].identity.signal, signalName);
      assert.deepEqual(signals, [signalName]);
    });
  });
}

test("startup retains simultaneous PID persistence and cleanup failures", async () => {
  await temporaryDirectory("startup-errors-", async root => {
    const journal = await createResourceLifecycleJournal(root);
    const persist = journal.acquired.bind(journal);
    journal.acquired = async (...args) => {
      await persist(...args);
      throw new Error("PID persistence failed");
    };
    const { managed, signals } = startupChild({ logError: new Error("log close failed") });
    await assert.rejects(runStartupSignalProbe({
      childType: "backend", signalName: "SIGINT", journal, start: () => managed,
    }), error => {
      assert.match(error.message, /PID persistence failed/);
      assert.match(error.message, /log close failed/);
      return true;
    });
    assert.deepEqual(signals, ["SIGINT"]);
    const record = journal.state.resources[0];
    assert.equal(record.cleanup.status, "failed");
    assert.equal(record.recoveryRequired, true);
  });
});

test("a synchronous PID journal failure cannot strand a startup child or pass the probe", async () => {
  await temporaryDirectory("startup-write-", async root => {
    const journal = await createResourceLifecycleJournal(root);
    const persist = journal.acquired.bind(journal);
    journal.acquired = () => {
      journal.acquired = persist;
      throw new Error("PID rejected");
    };
    const { managed, signals } = startupChild();
    await assert.rejects(runStartupSignalProbe({
      childType: "backend", signalName: "SIGINT", journal, start: () => managed,
    }), /PID rejected/);
    assert.deepEqual(signals, ["SIGINT"]);
    assert.equal(journal.state.resources[0].cleanup.status, "exited");
  });
});

test("cancelling during a startup PID write still records verified exit and rejects the probe", async () => {
  await temporaryDirectory("startup-cancel-", async root => {
    const journal = await createResourceLifecycleJournal(root);
    const controller = new AbortController();
    const persist = journal.acquired.bind(journal);
    const { managed, signals } = startupChild();
    journal.acquired = async (...args) => {
      await persist(...args);
      controller.abort(new Error("probe cancelled"));
    };
    await assert.rejects(runStartupSignalProbe({
      childType: "web", signalName: "SIGTERM", journal, signal: controller.signal, start: () => managed,
    }), /probe cancelled/);
    assert.deepEqual(signals, ["SIGTERM"]);
    assert.equal(journal.state.resources[0].cleanup.status, "exited");
  });
});

test("a wrong startup exit code fails the assertion without re-signalling a drained group", async () => {
  await temporaryDirectory("startup-exit-", async root => {
    const journal = await createResourceLifecycleJournal(root);
    const { managed, signals } = startupChild({ exitCode: 130 });
    await assert.rejects(runStartupSignalProbe({
      childType: "web", signalName: "SIGTERM", journal, start: () => managed,
    }), { message: "fixture exited unexpectedly (130)" });
    assert.deepEqual(signals, ["SIGTERM"]);
    assert.equal(journal.state.resources[0].cleanup.status, "exited");
  });
});

for (const [order, signalName] of [["before", "SIGINT"], ["after", "SIGTERM"]]) {
  test(`startup fails on readiness observed ${order} requesting ${signalName}, even outside the tail`, async () => {
    if (process.platform === "win32") return;
    await temporaryDirectory("startup-order-", async root => {
      const entrypoint = path.join(root, "startup.mjs");
      const journal = await createResourceLifecycleJournal(root);
      await writeFile(entrypoint, `
        const ready = () => console.log(JSON.stringify({
          type: "context-router.backend.ready", version: 1, address: "127.0.0.1", port: 4321
        }));
        const timer = setInterval(() => {}, 1000);
        process.on("${signalName}", () => {
          if ("${order}" === "after") ready();
          process.stdout.write(("x".repeat(1023) + "\\n").repeat(256));
          clearInterval(timer);
        });
        if ("${order}" === "before") ready();
        console.log("armed");
      `);
      let managed;
      try {
        await assert.rejects(runStartupSignalProbe({
          childType: "backend", signalName, journal,
          async start(name) {
            const armed = Promise.withResolvers();
            managed = await startManagedChild({
              name, entrypoint, cwd: root, environment: {}, diagnostics: root, canaries: [],
              readinessParser(line) {
                if (line === "armed") armed.resolve();
                return parseBackendReadinessLine(line);
              },
            });
            await waitWithTimeout(armed.promise, 5000, "fixture did not arm");
            return managed;
          },
        }), new RegExp("readiness observed " + order + " requesting " + signalName));
        assert.equal(managed.outputTail().includes("context-router.backend.ready"), false);
        const record = journal.state.resources[0];
        assert.equal(record.identity.pid, managed.child.pid);
        assert.equal(record.cleanup.status, "exited");
        assert.equal(record.recoveryRequired, false);
        await journal.finish("failed");
        assertCompletedLifecycle(JSON.parse(await readFile(journal.filePath, "utf8")));
      } finally {
        if (managed && !managed.status.exited) await stopManagedChild(managed, "SIGTERM", { requireRunning: false });
      }
    });
  });
}

test("startup recognizes a split, unterminated stderr marker independently of stdout", async () => {
  await temporaryDirectory("startup-split-", async root => {
    const entrypoint = path.join(root, "pending.mjs");
    await writeFile(entrypoint, "setInterval(() => {}, 1000);\n");
    const journal = await createResourceLifecycleJournal(root);
    await assert.rejects(runStartupSignalProbe({
      childType: "backend", signalName: "SIGINT", journal,
      async start(name) {
        const managed = await startManagedChild({
          name, entrypoint, cwd: root, environment: {}, diagnostics: root, canaries: [],
          readinessParser: parseBackendReadinessLine,
        });
        // Force chunk boundaries without depending on OS pipe buffering.
        managed.child.stderr.emit("data", "context-router.");
        managed.child.stdout.emit("data", "unrelated\n");
        managed.child.stderr.emit("data", "backend.ready");
        return managed;
      },
    }), /readiness observed before requesting SIGINT/);
    assert.equal(journal.state.resources[0].cleanup.status, "exited");
  });
});

test("managed child readiness rejection is observed before delayed journal work", async () => {
  await temporaryDirectory("packaging-fast-exit-test-", async (root) => {
    const entrypoint = path.join(root, "exit.mjs");
    const diagnostics = path.join(root, "diagnostics");
    await mkdir(diagnostics, { mode: 0o700 });
    await writeFile(entrypoint, "process.exitCode = 17;\n", { mode: 0o600 });
    const managed = await startManagedChild({
      name: "fast-exit",
      entrypoint,
      cwd: root,
      environment: { PATH: process.env.PATH },
      diagnostics,
      canaries: [],
      readinessParser: () => null,
    });
    const status = await waitWithTimeout(managed.closePromise, 5_000, "fast-exit child did not close");
    assert.equal(status.exitCode, 17);
    // Leave readiness unawaited through the unhandled-rejection check.
    await new Promise((resolve) => setImmediate(resolve));
    await assert.rejects(managed.readyPromise, /exited before readiness/);
    await assert.rejects(
      stopManagedChild(managed, "SIGTERM"),
      /exited before shutdown was requested/,
    );
  });
});

test("managed shutdown removes descendants after the process-group leader exits", async () => {
  if (process.platform === "win32") return;
  await temporaryDirectory("packaging-leader-exit-test-", async (root) => {
    const grandchild = path.join(root, "grandchild.mjs");
    const parent = path.join(root, "parent.mjs");
    const diagnostics = path.join(root, "diagnostics");
    await mkdir(diagnostics, { mode: 0o700 });
    await writeFile(grandchild, "setInterval(() => {}, 1000);\n", { mode: 0o600 });
    await writeFile(
      parent,
      [
        'import { spawn } from "node:child_process";',
        'const child = spawn(process.execPath, [new URL("./grandchild.mjs", import.meta.url).pathname], { stdio: "ignore" });',
        "child.unref();",
        'process.stdout.write(JSON.stringify({ type: "ready", grandchildPid: child.pid }) + "\\n");',
        "",
      ].join("\n"),
      { mode: 0o600 },
    );
    const managed = await startManagedChild({
      name: "leader-exit",
      entrypoint: parent,
      cwd: root,
      environment: { PATH: process.env.PATH },
      diagnostics,
      canaries: [],
      readinessParser(line) {
        const record = JSON.parse(line);
        return record.type === "ready" ? record : null;
      },
    });
    const ready = await managed.readyPromise;
    await managed.closePromise;
    assert.doesNotThrow(() => process.kill(ready.grandchildPid, 0));
    try {
      await stopManagedChild(managed, "SIGTERM", { requireRunning: false });
      assert.equal(await isProcessLive(ready.grandchildPid), false);
    } finally {
      try {
        process.kill(ready.grandchildPid, "SIGKILL");
      } catch {}
    }
  });
});

test("managed shutdown accepts only the exit code for the requested POSIX signal", async () => {
  if (process.platform === "win32") return;
  await temporaryDirectory("packaging-signal-exit-test-", async (root) => {
    const entrypoint = path.join(root, "signal-exit.mjs");
    const diagnostics = path.join(root, "diagnostics");
    await mkdir(diagnostics, { mode: 0o700 });
    await writeFile(
      entrypoint,
      [
        'process.on("SIGINT", () => process.exit(130));',
        'process.on("SIGTERM", () => process.exit(130));',
        'process.stdout.write(JSON.stringify({ type: "ready" }) + "\\n");',
        "setInterval(() => {}, 1000);",
        "",
      ].join("\n"),
      { mode: 0o600 },
    );
    async function start(name) {
      const managed = await startManagedChild({
        name,
        entrypoint,
        cwd: root,
        environment: { PATH: process.env.PATH },
        diagnostics,
        canaries: [],
        readinessParser(line) {
          const record = JSON.parse(line);
          return record.type === "ready" ? record : null;
        },
      });
      await managed.readyPromise;
      return managed;
    }

    const sigint = await start("sigint-exit");
    await assert.doesNotReject(stopManagedChild(sigint, "SIGINT"));

    const mismatched = await start("mismatched-signal-exit");
    await assert.rejects(
      stopManagedChild(mismatched, "SIGTERM"),
      /exited unexpectedly \(130\)/,
    );
  });
});

test("managed shutdown rejects a race that prevents signal delivery", async () => {
  const status = {
    exited: false,
    exitCode: 0,
    signal: null,
    error: null,
    abortSignalError: null,
  };
  const managed = {
    name: "signal-race",
    child: {
      pid: undefined,
      kill() {
        return false;
      },
    },
    status,
    closePromise: Promise.resolve().then(() => {
      status.exited = true;
      return status;
    }),
    async finishLog() {},
  };
  await assert.rejects(
    stopManagedChild(managed, "SIGTERM"),
    /exited before SIGTERM could be delivered/,
  );
});

test("owned process and TCP waits fail boundedly when dependencies hang", async () => {
  await assert.rejects(
    waitWithTimeout(
      new Promise(() => {}),
      5,
      "injected close wait timed out",
    ),
    /injected close wait timed out/,
  );

  let destroyed = false;
  await assert.rejects(
    requireTcpConnection({
      host: "127.0.0.1",
      port: 1,
      timeoutMs: 5,
      connect() {
        const socket = new EventEmitter();
        socket.destroy = () => {
          destroyed = true;
        };
        return socket;
      },
    }),
    /TCP connection probe timed out/,
  );
  assert.equal(destroyed, true);
});

test("network-interface evidence preserves family/scope and treats empty or timeout as inconclusive", () => {
  assert.deepEqual(
    enumerateNonLoopbackProbeTargets({
      lo0: [
        { address: "127.0.0.1", family: "IPv4", internal: true },
        { address: "::1", family: "IPv6", internal: true },
      ],
      en0: [
        { address: "192.0.2.20", family: "IPv4", internal: false },
        {
          address: "fe80::1%en0",
          family: "IPv6",
          internal: false,
          scopeid: 7,
        },
      ],
    }),
    [
      {
        interface: "en0",
        address: "192.0.2.20",
        family: 4,
        scopeid: null,
      },
      {
        interface: "en0",
        address: "fe80::1%en0",
        family: 6,
        scopeid: 7,
      },
    ],
  );
  assert.throws(
    () => enumerateNonLoopbackProbeTargets({ lo0: [] }),
    /no non-loopback addresses/,
  );
  assert.equal(classifyNegativeProbe({ errorCode: "ECONNREFUSED" }), "unreachable");
  assert.equal(classifyNegativeProbe({ errorCode: "EHOSTUNREACH" }), "unreachable");
  assert.equal(classifyNegativeProbe({ errorCode: "ENETDOWN" }), "unreachable");
  assert.equal(classifyNegativeProbe({ timedOut: true }), "inconclusive");
  assert.equal(classifyNegativeProbe({ connected: true }), "reachable");
  assert.equal(classifyNegativeProbe({ errorCode: "EINVAL" }), "inconclusive");
  assert.equal(
    formatNetworkProbeHost({
      interface: "awdl0",
      address: "fe80::1",
      family: 6,
      scopeid: 12,
    }),
    "fe80::1%awdl0",
  );
  assert.equal(
    formatNetworkProbeHost({
      interface: "en0",
      address: "fe80::1%en0",
      family: 6,
      scopeid: 7,
    }),
    "fe80::1%en0",
  );
});

test("Darwin listener evidence parses native rows and invokes exact shell-free lsof", async () => {
  const signal = new AbortController().signal;
  let invocation;
  const listener = {
    name: "backend-generation-1",
    pid: 12540,
    address: "127.0.0.1",
    port: 4322,
  };
  const fixture =
    "p12540\0\nf14\0PTCP\0n127.0.0.1:4322\0TST=LISTEN\0TQR=0\0" +
    "f15\0PTCP\0n127.0.0.1:4322\0TST=LISTEN\0";
  assert.deepEqual(parseDarwinLsofListenerRows(fixture), [
    {
      pid: 12540,
      fd: "14",
      protocol: "TCP",
      endpoint: "127.0.0.1:4322",
      state: "LISTEN",
    },
    {
      pid: 12540,
      fd: "15",
      protocol: "TCP",
      endpoint: "127.0.0.1:4322",
      state: "LISTEN",
    },
  ]);
  const evidence = await collectDarwinListenerEvidence(listener, {
    signal,
    async execute(executable, args, options) {
      invocation = { executable, args, options };
      return { stdout: fixture, stderr: "" };
    },
  });
  assert.equal(invocation.executable, "/usr/sbin/lsof");
  assert.deepEqual(invocation.args, [
    "-nP",
    "-a",
    "-p",
    "12540",
    "-iTCP:4322",
    "-sTCP:LISTEN",
    "-F0pfnPT",
  ]);
  assert.deepEqual(invocation.options.env, {
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    LANG: "C",
    LC_ALL: "C",
  });
  assert.equal(invocation.options.encoding, "utf8");
  assert.equal(invocation.options.timeout, 5_000);
  assert.equal(invocation.options.maxBuffer, 64 * 1024);
  assert.equal(invocation.options.signal, signal);
  assert.deepEqual(
    evidence.map(({ fd, address, port, classification }) => ({
      fd,
      address,
      port,
      classification,
    })),
    [
      { fd: "14", address: "127.0.0.1", port: 4322, classification: "loopback-only" },
      { fd: "15", address: "127.0.0.1", port: 4322, classification: "loopback-only" },
    ],
  );
});

test("Darwin listener evidence rejects wildcard, mixed, malformed, and tool failures", async () => {
  const listener = {
    name: "stable-proxy",
    pid: 15001,
    address: "127.0.0.1",
    port: 7000,
  };
  const executeWith = (stdout, stderr = "") => async () => ({ stdout, stderr });
  for (const output of [
    "p15001\0f8\0PTCP\0n*:7000\0TST=LISTEN\0",
    "p15001\0f8\0PTCP\0n127.0.0.1:7000\0TST=LISTEN\0f9\0PTCP\0n0.0.0.0:7000\0TST=LISTEN\0",
    "p15002\0f8\0PTCP\0n127.0.0.1:7000\0TST=LISTEN\0",
    "p15001\0f8\0PUDP\0n127.0.0.1:7000\0TST=LISTEN\0",
    "p15001\0f8\0PTCP\0n127.0.0.1:7000\0",
    "not-nul-delimited",
  ]) {
    await assert.rejects(
      collectDarwinListenerEvidence(listener, { execute: executeWith(output) }),
      /listener|lsof|endpoint|ownership/i,
    );
  }
  await assert.rejects(
    collectDarwinListenerEvidence(listener, {
      execute: executeWith(
        "p15001\0f8\0PTCP\0n127.0.0.1:7000\0TST=LISTEN\0",
        "unexpected diagnostic",
      ),
    }),
    /wrote stderr/,
  );
  await assert.rejects(
    collectDarwinListenerEvidence(listener, {
      async execute() {
        throw new Error("ENOENT");
      },
    }),
    /native listener inspection failed/,
  );
  await assert.rejects(
    collectDarwinListenerEvidence(
      { ...listener, address: "127.0.0.2" },
      {
        execute: executeWith(
          "p15001\0f8\0PTCP\0n127.0.0.2:7000\0TST=LISTEN\0",
        ),
      },
    ),
    /exactly 127\.0\.0\.1/,
  );
  await assert.rejects(
    collectDarwinListenerEvidence(
      { ...listener, address: "::1" },
      { execute: executeWith("p15001\0f8\0PTCP\0n[::1]:7000\0TST=LISTEN\0") },
    ),
    /exactly 127\.0\.0\.1/,
  );
});

test("Darwin listener dispatch never uses route-dependent interface probes", async () => {
  const listeners = [
    { name: "web", pid: 16001, address: "127.0.0.1", port: 7100 },
  ];
  let collected = 0;
  const result = await collectListenerIsolationEvidence(listeners, {
    platform: "darwin",
    async collectDarwin(listener) {
      collected += 1;
      return [{
        method: "darwin-lsof-listener-table",
        listener: listener.name,
        address: listener.address,
        port: listener.port,
      }];
    },
    enumerateTargets() {
      assert.fail("Darwin dispatch must not enumerate route-dependent interfaces");
    },
    probe() {
      assert.fail("Darwin dispatch must not connect to route-dependent interfaces");
    },
  });
  assert.equal(collected, 1);
  assert.equal(result.method, "darwin-lsof-listener-table");
  assert.equal(result.failures.length, 0);
});

test("listener isolation fails closed on analysis-only platforms", async () => {
  for (const platform of ["freebsd", "win32"]) {
    await assert.rejects(
      collectListenerIsolationEvidence(
        [{ name: "web", pid: 17001, address: "127.0.0.1", port: 7200 }],
        {
          platform,
          enumerateTargets() {
            assert.fail("unsupported platforms must not use Linux probes");
          },
          probe() {
            assert.fail("unsupported platforms must not use Linux probes");
          },
        },
      ),
      new RegExp(`unsupported listener isolation platform: ${platform}`),
    );
  }
});

test("listener isolation requires the literal IPv4 loopback contract", async () => {
  for (const platform of ["darwin", "linux"]) {
    for (const address of ["127.0.0.2", "::1"]) {
      await assert.rejects(
        collectListenerIsolationEvidence(
          [{ name: "web", pid: 18001, address, port: 7300 }],
          {
            platform,
            collectDarwin() {
              assert.fail("invalid readiness must fail before native inspection");
            },
            enumerateTargets() {
              assert.fail("invalid readiness must fail before Linux probes");
            },
          },
        ),
        /exactly 127\.0\.0\.1/,
      );
    }
  }
});

test("Linux listener isolation stops probing immediately when cancelled", async () => {
  const controller = new AbortController();
  const reason = new Error("cancel listener isolation");
  let probes = 0;
  await assert.rejects(
    collectListenerIsolationEvidence(
      [{ name: "web", pid: 19001, address: "127.0.0.1", port: 7400 }],
      {
        platform: "linux",
        signal: controller.signal,
        enumerateTargets() {
          return [
            { interface: "eth0", address: "192.0.2.10", family: 4 },
            { interface: "eth1", address: "192.0.2.11", family: 4 },
          ];
        },
        async probe(_target, _port, options) {
          probes += 1;
          assert.equal(options.signal, controller.signal);
          controller.abort(reason);
          return { errorCode: "ECONNREFUSED" };
        },
      },
    ),
    reason,
  );
  assert.equal(probes, 1);
});

test("redaction and lifecycle validation reject raw, encoded, split, or incomplete evidence", () => {
  const canary = "synthetic secret/value";
  const encoded = encodeURIComponent(canary);
  const base64 = Buffer.from(canary).toString("base64");
  assert.doesNotThrow(() =>
    assertNoCanaryLeak(
      ["safe output", "<redacted-canary>", "synthetic ***"],
      [canary],
    ),
  );
  for (const leaked of [canary, encoded, base64, `prefix ${canary.slice(0, 9)}${canary.slice(9)}`]) {
    assert.throws(() => assertNoCanaryLeak([leaked], [canary]), /canary/);
  }

  assert.doesNotThrow(() =>
    assertCompletedLifecycle({
      schemaVersion: 1,
      status: "passed",
      resources: [
        {
          id: "proxy",
          type: "proxy",
          status: "acquired",
          cleanup: { status: "closed" },
        },
        {
          id: "stage",
          type: "stage",
          status: "acquired",
          cleanup: { status: "removed" },
        },
      ],
    }),
  );
  for (const invalid of [
    { schemaVersion: 1, status: "running", resources: [] },
    { schemaVersion: 2, status: "passed", resources: [] },
    {
      schemaVersion: 1,
      status: "passed",
      resources: [
        {
          id: "proxy",
          type: "proxy",
          status: "acquired",
          cleanup: { status: "pending" },
        },
      ],
    },
    {
      schemaVersion: 1,
      status: "passed",
      resources: [
        {
          id: "proxy",
          type: "proxy",
          status: "acquired",
          cleanup: { status: "closed" },
          recoveryRequired: true,
        },
      ],
    },
  ]) {
    assert.throws(() => assertCompletedLifecycle(invalid), /lifecycle/);
  }
  const leaked = new Error("Bearer recursive-secret");
  leaked.cause = new Error("recursive-secret");
  const sanitized = createSanitizedPackagingError(leaked, ["recursive-secret"]);
  assert.equal(sanitized.cause, undefined);
  assert.equal(
    [sanitized.message, sanitized.stack].join("\n").includes("recursive-secret"),
    false,
  );
  assert.equal(PACKAGED_SMOKE_TERMINATION_GRACE_MS, 180_000);
});


test("local UI payload uses one exact offline production deploy and an explicit file allowlist", async () => {
  assert.deepEqual(buildLocalUiDeployArgv('/private/stage/local-ui'), ['pnpm', '--offline', '--filter', 'web', 'deploy', '--prod', '/private/stage/local-ui']);
  assert.throws(() => buildLocalUiDeployArgv('relative'), /absolute/);
  const manifest = JSON.parse(await readFile(path.join(repositoryRoot, 'apps/web/package.json'), 'utf8'));
  assert.deepEqual(manifest.files, ['local-ui.mjs', 'next.config.mjs']);
  assert.equal(manifest.dependencies.backend, 'workspace:*');
});

test("packaging milestones reject private input and remain finite, monotonic diagnostics", async () => {
  const { createPackagingProgressReporter, PACKAGING_MILESTONES } =
    await import("./packaging-progress.mjs");
  let now = 100.5;
  const output = [];
  const report = createPackagingProgressReporter({
    now: () => now,
    write: (line) => output.push(line),
  });
  const canary = "synthetic-private-path-token-error";
  assert.equal(report(canary), false);
  assert.equal(report({ toString: () => canary }), false);
  assert.deepEqual(output, []);
  for (const milestone of PACKAGING_MILESTONES) {
    now += 1.5;
    assert.equal(report(milestone), true);
    assert.equal(report(milestone), false);
  }
  assert.equal(output.length, PACKAGING_MILESTONES.length);
  assert.equal(new Set(PACKAGING_MILESTONES).size, PACKAGING_MILESTONES.length);
  assert.ok(PACKAGING_MILESTONES.length <= 20);
  let previous = -1;
  for (const line of output) {
    const match =
      /^packaging-smoke: milestone=([a-z0-9-]+) elapsedMs=([0-9]+)\n$/.exec(
        line,
      );
    assert.ok(match);
    assert.ok(PACKAGING_MILESTONES.includes(match[1]));
    assert.ok(Number(match[2]) >= previous);
    previous = Number(match[2]);
  }
  assert.equal(output.join("").includes(canary), false);
  assert.ok(Buffer.byteLength(output.join("")) < 4096);
  assert.ok(PACKAGING_MILESTONES.includes("failed"));
  assert.ok(PACKAGING_MILESTONES.includes("cleanup-started"));
  assert.ok(PACKAGING_MILESTONES.includes("cleanup-complete"));
});

test("invalid clocks and reporting failures cannot interrupt resource cleanup", async () => {
  const { createPackagingProgressReporter } = await import(
    "./packaging-progress.mjs"
  );
  for (const invalid of [-1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    let now = 0;
    const output = [];
    const report = createPackagingProgressReporter({
      now: () => now,
      write: (line) => output.push(line),
    });
    now = invalid;
    assert.equal(report("cleanup-started"), false);
    assert.deepEqual(output, []);
  }
  let now = 0;
  const report = createPackagingProgressReporter({
    now: () => now,
    write: () => {
      throw new Error("synthetic-private-write-error");
    },
  });
  let cleaned = false;
  try {
    throw new Error("synthetic-primary-error");
  } catch {
    assert.equal(report("failed"), false);
  } finally {
    now++;
    assert.equal(report("cleanup-started"), false);
    cleaned = true;
    assert.equal(report("cleanup-complete"), false);
  }
  assert.equal(cleaned, true);
  const output = [];
  now = 0;
  const monotonic = createPackagingProgressReporter({
    now: () => now,
    write: (line) => output.push(line),
  });
  now = 10;
  assert.equal(monotonic("context-prepared"), true);
  now = 9;
  assert.equal(monotonic("build-complete"), false);
  assert.equal(output.length, 1);
});

test("default milestone writer survives a closed stdout pipe and completes owned cleanup", async () => {
  await temporaryDirectory("packaging-closed-pipe-test-", async (root) => {
    const resource = path.join(root, "owned-resource");
    const marker = path.join(root, "cleanup-complete");
    const child = spawn(process.execPath, [
      "--input-type=module", "--eval", `
        import { mkdir, rm, writeFile } from 'node:fs/promises';
        import { setTimeout } from 'node:timers/promises';
        import { createPackagingProgressReporter } from ${JSON.stringify(new URL("./packaging-progress.mjs", import.meta.url).href)};
        const [resource, marker] = process.argv.slice(1);
        await mkdir(resource, { mode: 0o700 });
        const released = new Promise(resolve => process.once('message', resolve));
        process.send('armed');
        await released;
        const report = createPackagingProgressReporter();
        try {
          report('context-prepared');
          await setTimeout(30);
        } finally {
          report('cleanup-started');
          await rm(resource, { recursive: true });
          await writeFile(marker, 'cleaned', { mode: 0o600 });
          report('cleanup-complete');
          await setTimeout(30);
          process.disconnect();
        }
      `, resource, marker,
    ], { stdio: ["ignore", "pipe", "pipe", "ipc"] });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const closed = new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code, signal) => resolve({ code, signal }));
    });
    const armed = new Promise((resolve) => child.once("message", resolve));
    try {
      assert.equal(await waitWithTimeout(Promise.race([armed, closed]), 5_000, "closed-pipe child did not arm"), "armed");
      const pipeClosed = new Promise((resolve) => child.stdout.once("close", resolve));
      child.stdout.destroy();
      await waitWithTimeout(pipeClosed, 5_000, "stdout pipe did not close");
      child.send("release");
      assert.deepEqual(await waitWithTimeout(closed, 5_000, "closed-pipe child did not exit"), { code: 0, signal: null }, stderr);
      assert.equal(stderr, "");
      assert.equal(await readFile(marker, "utf8"), "cleaned");
      await assert.rejects(lstat(resource), { code: "ENOENT" });
      assert.equal(await isProcessLive(child.pid), false);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await waitWithTimeout(closed, 5_000, "closed-pipe child was not reaped");
    }
  });
});
