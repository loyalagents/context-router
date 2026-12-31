import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { lstat, mkdtemp, mkdir, readFile, readdir, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import test from "node:test";
// Keep reporting acceptance in the existing required gate test command.
import "./local-database-evidence.test.mjs";
import { pathToFileURL } from "node:url";

import {
  assertCallerIntegrity,
  assertContractBaselineComparisonPerformed,
  assertSafePostgresEndpoint,
  assertServerVerifiedTestDatabase,
  buildIsolatedGateEnvironment,
  buildIsolatedGitEnvironment,
  buildPhaseEnvironment,
  captureCallerIntegrity,
  copyWorkspaceFiles,
  cloneCorepackCache,
  cloneDependencyTrees,
  combineFailures,
  createResourceLifecycleJournal,
  createStreamingRedactor,
  prepareOwnedTemporaryDirectory,
  redactSecrets,
  runCommand,
  runPhaseSequence,
  createSignalAbortController,
  resolveOwnedArtifactPath,
  validateGeneratedDatabaseName,
  validateApprovedPhaseCommands,
  validateMergeBase,
  validatePhaseManifest,
  gitWithoutHooks,
  hasLiveProcessGroupMembers,
  isProcessLive,
  loadAcceptedDecisionEvidence,
  parseLinuxProcessStat,
  readContractBaselineComparisonEvidence,
  resourceLifecycleDynamicValues,
  writeSanitizedJson,
} from "./gate-runner.mjs";

const fullSha = "0123456789abcdef0123456789abcdef01234567";

test("Linux process stat parsing tolerates closing parentheses in command names", () => {
  assert.deepEqual(
    parseLinuxProcessStat(
      "321 (worker ) name) Z 12 77 77 0 -1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0",
    ),
    { state: "Z", processGroupId: 77 },
  );
  assert.throws(() => parseLinuxProcessStat("not a proc stat record"), /process stat/);
});

test("Linux liveness treats zombie-only evidence as terminal and ambiguity as active", async () => {
  const stats = new Map([
    ["401", "401 (leader) Z 1 88 88 0 -1 0 0"],
    ["402", "402 (child) X 1 88 88 0 -1 0 0"],
    ["403", "403 (other) S 1 99 99 0 -1 0 0"],
  ]);
  const options = {
    platform: "linux",
    signalProcess() {},
    async listProcessIds() {
      return [...stats.keys()];
    },
    async readProcessStat(pid) {
      return stats.get(String(pid));
    },
  };
  assert.equal(await hasLiveProcessGroupMembers(88, options), false);
  assert.equal(await isProcessLive(401, options), false);

  stats.set("402", "402 (child) S 1 88 88 0 -1 0 0");
  assert.equal(await hasLiveProcessGroupMembers(88, options), true);
  assert.equal(await isProcessLive(402, options), true);

  stats.set("402", "malformed");
  assert.equal(await hasLiveProcessGroupMembers(88, options), true);
  assert.equal(await isProcessLive(402, options), true);

  const unreadable = new Error("denied");
  unreadable.code = "EACCES";
  assert.equal(
    await hasLiveProcessGroupMembers(88, {
      ...options,
      async readProcessStat(pid) {
        if (String(pid) === "402") throw unreadable;
        return stats.get(String(pid));
      },
    }),
    true,
  );
  assert.equal(
    await isProcessLive(402, {
      ...options,
      async readProcessStat() {
        throw unreadable;
      },
    }),
    true,
  );

  const vanished = new Error("gone");
  vanished.code = "ENOENT";
  assert.equal(
    await hasLiveProcessGroupMembers(88, {
      ...options,
      async readProcessStat(pid) {
        if (String(pid) === "402") throw vanished;
        return stats.get(String(pid));
      },
    }),
    false,
  );
  assert.equal(
    await isProcessLive(402, {
      ...options,
      async readProcessStat() {
        throw vanished;
      },
    }),
    false,
  );

  const absent = new Error("missing");
  absent.code = "ESRCH";
  assert.equal(
    await hasLiveProcessGroupMembers(88, {
      ...options,
      signalProcess() {
        throw absent;
      },
    }),
    false,
  );
  assert.equal(
    await isProcessLive(402, {
      ...options,
      signalProcess() {
        throw absent;
      },
    }),
    false,
  );

  let listed = false;
  assert.equal(
    await hasLiveProcessGroupMembers(88, {
      ...options,
      platform: "darwin",
      async listProcessIds() {
        listed = true;
        return [];
      },
    }),
    true,
  );
  assert.equal(listed, false);

  const listFailure = new Error("proc unavailable");
  listFailure.code = "EACCES";
  assert.equal(
    await hasLiveProcessGroupMembers(88, {
      ...options,
      async listProcessIds() {
        throw listFailure;
      },
    }),
    true,
  );

  let probes = 0;
  assert.equal(
    await hasLiveProcessGroupMembers(88, {
      ...options,
      signalProcess() {
        probes += 1;
      },
      async listProcessIds() {
        return ["403"];
      },
    }),
    true,
  );
  assert.equal(probes, 2);
});

test("redactSecrets removes URL credentials, bearer values, JWTs, assignments, and canaries", () => {
  const jwt = `${"a".repeat(24)}.${"b".repeat(24)}.${"c".repeat(24)}`;
  const output = redactSecrets(
    `postgresql://alice:p%40ss@127.0.0.1/db_test Authorization: Bearer token-123 ${jwt} AUTH0_CLIENT_SECRET=hunter2 canary-raw`,
    ["canary-raw"],
  );

  for (const secret of ["alice", "p%40ss", "token-123", jwt, "hunter2", "canary-raw"]) {
    assert.equal(output.includes(secret), false);
  }
  assert.match(output, /postgresql:\/\/<redacted>@127\.0\.0\.1\/db_test/);
});

test("redactSecrets covers arbitrary URL userinfo, sensitive query parameters, and lowercase assignments", () => {
  const output = redactSecrets(
    "https://alice:p%40ss@example.test/path?keep=1&token=query-secret&api_key=key-secret auth0_client_secret=lower-secret",
  );
  for (const secret of ["alice", "p%40ss", "query-secret", "key-secret", "lower-secret"]) {
    assert.equal(output.includes(secret), false);
  }
  assert.match(output, /https:\/\/<redacted>@example\.test/);
  assert.match(output, /keep=1/);
  assert.match(output, /token=<redacted>/);
  assert.match(output, /api_key=<redacted>/);
});

test("streaming redaction does not leak secrets split across output chunks", () => {
  const writes = [];
  const stream = createStreamingRedactor((chunk) => writes.push(chunk), ["canary-split"]);
  stream.write("Authorization: Bea");
  stream.write("rer split-secret\ncanary-");
  stream.write("split\nordinary output\n");
  stream.end();
  const output = writes.join("");
  assert.equal(output.includes("split-secret"), false);
  assert.equal(output.includes("canary-split"), false);
  assert.match(output, /ordinary output/);
});

test("generated database names are narrowly scoped to random _test databases", () => {
  assert.equal(
    validateGeneratedDatabaseName("context_router_0123abcdef_test"),
    "context_router_0123abcdef_test",
  );
  for (const unsafe of [
    "context_router_test",
    "context_router_0123abcdef",
    "postgres",
    "context_router_../../_test",
    "context_router_ABCDEF_test",
  ]) {
    assert.throws(() => validateGeneratedDatabaseName(unsafe), /generated test database/);
  }
});

test("database safety accepts only loopback-resolved and loopback-connected TCP endpoints", async () => {
  const accepted = await assertSafePostgresEndpoint(
    "postgresql://postgres:secret@localhost:5433/postgres",
    {
      lookup: async () => [
        { address: "127.0.0.1", family: 4 },
        { address: "::1", family: 6 },
      ],
      inspectPeer: async () => "::ffff:127.0.0.1",
    },
  );
  assert.equal(accepted.hostname, "localhost");

  await assert.rejects(
    assertSafePostgresEndpoint("postgresql://postgres:secret@mixed.invalid/postgres", {
      lookup: async () => [
        { address: "127.0.0.1", family: 4 },
        { address: "203.0.113.9", family: 4 },
      ],
      inspectPeer: async () => "127.0.0.1",
    }),
    (error) => {
      assert.match(error.message, /non-loopback DNS address/);
      assert.equal(error.message.includes("secret"), false);
      return true;
    },
  );

  await assert.rejects(
    assertSafePostgresEndpoint("postgres://postgres:secret@127.0.0.1/postgres", {
      lookup: async () => [{ address: "127.0.0.1", family: 4 }],
      inspectPeer: async () => "10.0.0.5",
    }),
    /connected PostgreSQL peer is not loopback/,
  );
});

test("database safety accepts an explicitly selected local Unix socket and forbids schema isolation", async () => {
  const accepted = await assertSafePostgresEndpoint(
    "postgresql://postgres:secret@localhost/postgres?host=%2Ftmp%2Fpg-test",
    { inspectPeer: async () => null },
  );
  assert.equal(accepted.unixSocket, "/tmp/pg-test");

  await assert.rejects(
    assertSafePostgresEndpoint(
      "postgresql://postgres:secret@127.0.0.1/postgres?schema=gate",
      {
        lookup: async () => [{ address: "127.0.0.1", family: 4 }],
        inspectPeer: async () => "127.0.0.1",
      },
    ),
    /schema parameter/,
  );
});

test("database safety accepts bracketed IPv6 loopback only when the connected peer is loopback", async () => {
  const accepted = await assertSafePostgresEndpoint(
    "postgresql://postgres:secret@[::1]:5433/postgres",
    { inspectPeer: async () => "::1" },
  );
  assert.equal(accepted.hostname, "::1");
  await assert.rejects(
    assertSafePostgresEndpoint(
      "postgresql://postgres:secret@[::1]:5433/postgres",
      { inspectPeer: async () => "2001:db8::1" },
    ),
    /connected PostgreSQL peer is not loopback/,
  );
});

test("phase environments expose database credentials only to their named consumers", () => {
  const base = { PATH: "/bin", SAFE: "yes" };
  const values = {
    databaseUrl: "postgresql://user:db-secret@127.0.0.1/test",
    administrationUrl: "postgresql://admin:admin-secret@127.0.0.1/postgres",
    baseSha: "a".repeat(40),
    baseDirectory: "/tmp/base",
    baseManifestSha256: "c".repeat(64),
    diagnosticsDirectory: "/tmp/diagnostics",
    pythonBin: "/usr/bin/python3.12",
    pythonCacheDirectory: "/tmp/workspace/.lmbg-python-cache",
    trackedSdlSha256: "b".repeat(64),
  };
  const contracts = buildPhaseEnvironment(base, "contract-baseline", {
    ...values,
    commandArgv: ["node", "scripts/local-migration/check-contract-baseline.mjs"],
  });
  assert.equal(contracts.MIGRATION_GATE_BASE_SHA, values.baseSha);
  assert.equal(contracts.DATABASE_URL, undefined);
  assert.equal(contracts.MIGRATION_TEST_ADMIN_URL, undefined);
  assert.equal(
    contracts.MIGRATION_GATE_BASELINE_MANIFEST_SHA256,
    values.baseManifestSha256,
  );
  assert.equal(contracts.MIGRATION_GATE_REQUIRE_BASE_COMPARISON, "1");
  const contractTests = buildPhaseEnvironment(base, "contract-baseline", values);
  assert.equal(contractTests.MIGRATION_GATE_BASELINE_DIR, values.baseDirectory);
  assert.equal(contractTests.MIGRATION_GATE_REQUIRE_BASE_COMPARISON, "1");

  const database = buildPhaseEnvironment(base, "backend-database", {
    ...values,
    commandArgv: ["pnpm", "--filter", "backend", "test:integration"],
  });
  assert.equal(database.DATABASE_URL, values.databaseUrl);
  assert.equal(database.NODE_ENV, "test");
  assert.equal(database.MIGRATION_TEST_ADMIN_URL, undefined);
  assert.equal(database.MIGRATION_GATE_REQUIRE_BASE_COMPARISON, undefined);

  const local = buildPhaseEnvironment({ ...base, DATABASE_URL: "ambient-private", MIGRATION_TEST_ADMIN_URL: "ambient-admin" }, "backend-database", { ...values, commandArgv: ["pnpm", "--filter", "backend", "test:local-database"] });
  assert.equal(local.DATABASE_URL, undefined); assert.equal(local.MIGRATION_TEST_ADMIN_URL, undefined); assert.equal(local.NODE_ENV, "test");
  const localMcp = buildPhaseEnvironment({ ...base, DATABASE_URL: "ambient-private", MIGRATION_TEST_ADMIN_URL: "ambient-admin" }, "backend-unit-build", { ...values, commandArgv: ["pnpm", "--filter", "backend", "test:local-mcp"] });
  assert.equal(localMcp.DATABASE_URL, undefined); assert.equal(localMcp.MIGRATION_TEST_ADMIN_URL, undefined); assert.equal(localMcp.NODE_ENV, "test");
  const desktop = buildPhaseEnvironment({ ...base, DATABASE_URL: "ambient-private", MIGRATION_TEST_ADMIN_URL: "ambient-admin" }, "backend-unit-build", { ...values, commandArgv: ["pnpm", "--filter", "desktop", "test"] });
  assert.equal(desktop.DATABASE_URL, undefined); assert.equal(desktop.MIGRATION_TEST_ADMIN_URL, undefined); assert.equal(desktop.NODE_ENV, "test");
  const smoke = buildPhaseEnvironment(base, "restart-smoke", values);
  assert.equal(smoke.DATABASE_URL, undefined);
  assert.equal(smoke.MIGRATION_TEST_ADMIN_URL, values.administrationUrl);

  const web = buildPhaseEnvironment(base, "web-production-build", {
    ...values,
    commandArgv: ["pnpm", "--filter", "web", "build"],
  });
  assert.equal(web.DATABASE_URL, undefined);
  assert.equal(web.MIGRATION_TEST_ADMIN_URL, undefined);
  assert.equal(web.NODE_ENV, "production");
  const backendBuild = buildPhaseEnvironment(base, "backend-unit-build", {
    ...values,
    commandArgv: ["pnpm", "--filter", "backend", "build"],
  });
  assert.equal(backendBuild.NODE_ENV, "production");
  const backendUnit = buildPhaseEnvironment(base, "backend-unit-build", {
    ...values,
    commandArgv: ["pnpm", "--filter", "backend", "test"],
  });
  assert.equal(backendUnit.NODE_ENV, "test");
  const harbor = buildPhaseEnvironment(base, "harbor-static", values);
  assert.equal(
    harbor.PYTHONPYCACHEPREFIX,
    values.pythonCacheDirectory,
  );
});

test("aggregate gate requires observable performed merge-base comparison evidence", () => {
  const checker = [
    "node",
    "scripts/local-migration/check-contract-baseline.mjs",
  ];
  assert.equal(
    readContractBaselineComparisonEvidence(
      checker,
      "[stdout] contract-baseline: ok; capabilities=39 baseComparison=performed\n",
    ),
    "performed",
  );
  assert.equal(
    readContractBaselineComparisonEvidence(
      ["node", "scripts/check-markdown-links.mjs"],
      "[stdout] baseComparison=performed\n",
    ),
    null,
  );
  for (const output of [
    "[stdout] contract-baseline: ok; capabilities=39\n",
    "[stdout] contract-baseline: ok; capabilities=39 baseComparison=skipped\n",
    "[stdout] contract-baseline: ok; baseComparison=performed baseComparison=performed\n",
  ]) {
    assert.throws(
      () => readContractBaselineComparisonEvidence(checker, output),
      /required baseComparison=performed evidence/,
    );
  }
  assert.equal(assertContractBaselineComparisonPerformed("performed"), "performed");
  assert.throws(
    () => assertContractBaselineComparisonPerformed("pending"),
    /did not record required base comparison evidence/,
  );
});

test("gate environment isolates package-manager state and disables Corepack network access", () => {
  const environment = buildIsolatedGateEnvironment(
    {
      PATH: "/bin",
      HOME: "/host/home",
      PNPM_HOME: "/host/pnpm",
      COREPACK_HOME: "/host/corepack",
    },
    "/disposable/home",
    "/disposable/corepack",
  );
  assert.equal(environment.HOME, "/disposable/home");
  assert.equal(environment.COREPACK_HOME, "/disposable/corepack");
  assert.equal(environment.COREPACK_ENABLE_NETWORK, "0");
  assert.equal(environment.PNPM_HOME, undefined);
  assert.equal(environment.XDG_CONFIG_HOME, "/disposable/home/.config");
  assert.equal(environment.XDG_CACHE_HOME, "/disposable/home/.cache");
  assert.equal(environment.AUTH0_ISSUER, "https://migration-gate.invalid/");
  assert.equal(environment.AUTH0_AUDIENCE, "urn:context-router:migration-gate");
  for (const retired of [
    "AUTH0_DOMAIN",
    "AUTH0_CLIENT_ID",
    "AUTH0_CLIENT_SECRET",
    "AUTH0_LEGACY_ISSUER",
    "AUTH0_IDENTITY_LINK_CLAIMS",
  ]) {
    assert.equal(retired in environment, false);
  }
});

test("disposable Git commands ignore global templates and hooks", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-git-isolation-test-"));
  const globalHome = path.join(root, "host-home");
  const isolatedHome = path.join(root, "isolated-home");
  const template = path.join(root, "template");
  const repository = path.join(root, "repository");
  const marker = path.join(root, "hook-ran");
  await mkdir(path.join(template, "hooks"), { recursive: true });
  await mkdir(globalHome, { recursive: true });
  await mkdir(isolatedHome, { recursive: true });
  await mkdir(repository, { recursive: true });
  await writeFile(
    path.join(globalHome, ".gitconfig"),
    `[init]\n\ttemplateDir = ${template}\n`,
  );
  await writeFile(
    path.join(template, "hooks", "pre-commit"),
    `#!/bin/sh\ntouch ${marker}\n`,
    { mode: 0o755 },
  );
  const environment = buildIsolatedGitEnvironment(
    { PATH: process.env.PATH, HOME: globalHome },
    isolatedHome,
  );
  try {
    await runCommand(gitWithoutHooks(["init", "--quiet"]), {
      cwd: repository,
      env: environment,
      timeoutMs: 5_000,
    });
    await writeFile(path.join(repository, "tracked.txt"), "safe\n");
    await runCommand(gitWithoutHooks(["add", "--all"]), {
      cwd: repository,
      env: environment,
      timeoutMs: 5_000,
    });
    await runCommand(
      gitWithoutHooks([
        "-c",
        "user.name=Gate",
        "-c",
        "user.email=gate@invalid.local",
        "commit",
        "--quiet",
        "--no-gpg-sign",
        "-m",
        "safe",
      ]),
      { cwd: repository, env: environment, timeoutMs: 5_000 },
    );
    await assert.rejects(lstat(marker));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("server verification independently checks current_database", async () => {
  await assert.doesNotReject(
    assertServerVerifiedTestDatabase("context_router_0123abcdef_test", async () => ({
      current_database: "context_router_0123abcdef_test",
    })),
  );
  await assert.rejects(
    assertServerVerifiedTestDatabase("context_router_0123abcdef_test", async () => ({
      current_database: "postgres",
    })),
    /server reported unexpected database/,
  );
});

test("merge-base validation requires a full resolvable ancestor commit", async () => {
  const calls = [];
  const git = async (args) => {
    calls.push(args);
    return {
      exitCode: 0,
      stdout: args[0] === "rev-parse" ? "false\n" : "",
    };
  };
  assert.equal(await validateMergeBase(fullSha, git), fullSha);
  assert.deepEqual(calls, [
    ["rev-parse", "--is-shallow-repository"],
    ["cat-file", "-e", `${fullSha}^{commit}`],
    ["merge-base", "--is-ancestor", fullSha, "HEAD"],
  ]);

  await assert.rejects(validateMergeBase("deadbeef", git), /full 40-character/);
  await assert.rejects(validateMergeBase("0".repeat(40), git), /zero SHA/);
  await assert.rejects(
    validateMergeBase(fullSha, async () => ({ exitCode: 0, stdout: "true\n" })),
    /non-shallow Git history/,
  );
  await assert.rejects(
    validateMergeBase(fullSha, async (args) => ({
      exitCode: args[0] === "rev-parse" ? 0 : 1,
      stdout: args[0] === "rev-parse" ? "false\n" : "",
    })),
    /not available as a commit/,
  );
  let count = 0;
  await assert.rejects(
    validateMergeBase(fullSha, async (args) => {
      if (args[0] === "rev-parse") return { exitCode: 0, stdout: "false\n" };
      return { exitCode: ++count === 1 ? 0 : 1, stdout: "" };
    }),
    /not an ancestor/,
  );
});

test("phase manifest requires owned ordered lifecycle metadata and a smoke for every supported mode", () => {
  const valid = {
    schemaVersion: 1,
    supportedModes: [
      {
        id: "hosted-baseline",
        status: "active",
        successorModes: [],
        requiredEvidenceClasses: ["contract", "build", "state", "restart", "integrity"],
      },
    ],
    phases: [
      {
        id: "contracts",
        order: 1,
        ownerStep: "01",
        status: "active",
        timeoutMs: 1000,
        modes: ["hosted-baseline"],
        evidenceClasses: ["contract", "build", "state", "integrity"],
        predecessors: [],
        replacementEvidence: [],
        retirementCondition: "Replace only after a reviewed successor contract exists.",
        kind: "commands",
        commands: [{ argv: ["node", "check.mjs"] }],
      },
      {
        id: "restart-smoke",
        order: 2,
        ownerStep: "01",
        status: "active",
        timeoutMs: 1000,
        modes: ["hosted-baseline"],
        evidenceClasses: ["restart"],
        predecessors: ["contracts"],
        replacementEvidence: [],
        retirementCondition: "Retire only with a passing replacement-mode smoke.",
        kind: "restart-smoke",
        commands: [{ argv: ["node", "restart-smoke.mjs"] }],
      },
    ],
  };
  assert.deepEqual(validatePhaseManifest(valid), []);

  const broken = structuredClone(valid);
  broken.phases[0].ownerStep = "";
  broken.phases[1].order = 3;
  broken.phases[1].commands[0].argv = ["pnpm", "eval:run", "--provider", "vertex"];
  assert.ok(validatePhaseManifest(broken).some((item) => item.includes("owner")));
  assert.ok(validatePhaseManifest(broken).some((item) => item.includes("contiguous")));
  assert.ok(validatePhaseManifest(broken).some((item) => item.includes("live-provider")));

  const noSmoke = structuredClone(valid);
  noSmoke.phases.pop();
  assert.ok(validatePhaseManifest(noSmoke).some((item) => item.includes("restart smoke")));

  const retiredSmoke = structuredClone(valid);
  retiredSmoke.phases[1].status = "retired";
  retiredSmoke.phases.push({
    ...structuredClone(retiredSmoke.phases[1]),
    id: "successor-smoke",
    order: 3,
    ownerStep: "11",
    status: "active",
    predecessors: ["contracts"],
  });
  retiredSmoke.phases[1].replacementEvidence = [
    {
      kind: "phase",
      phaseId: "successor-smoke",
      coveredModes: ["hosted-baseline"],
      evidenceClasses: ["restart"],
    },
  ];
  assert.deepEqual(validatePhaseManifest(retiredSmoke), []);
  retiredSmoke.phases.pop();
  assert.ok(
    validatePhaseManifest(retiredSmoke).some((item) => item.includes("replacement evidence")),
  );

  const retiredHostedMode = {
    schemaVersion: 1,
    supportedModes: [
      {
        id: "hosted-baseline",
        status: "retired",
        successorModes: ["local"],
        requiredEvidenceClasses: ["contract", "build", "state", "restart", "integrity"],
      },
      {
        id: "local",
        status: "active",
        successorModes: [],
        requiredEvidenceClasses: ["contract", "build", "state", "restart", "integrity"],
      },
    ],
    phases: [
      {
        id: "local-contracts",
        order: 1,
        ownerStep: "11",
        status: "active",
        timeoutMs: 1000,
        modes: ["local"],
        evidenceClasses: ["contract", "build", "state", "integrity"],
        predecessors: [],
        replacementEvidence: [],
        retirementCondition: "Retire only after another supported mode proves equivalent contracts.",
        kind: "commands",
        commands: [{ argv: ["node", "local-contracts.mjs"] }],
      },
      {
        id: "local-restart",
        order: 2,
        ownerStep: "11",
        status: "active",
        timeoutMs: 1000,
        modes: ["local"],
        evidenceClasses: ["restart"],
        predecessors: ["local-contracts"],
        replacementEvidence: [],
        retirementCondition: "Retire only after another supported mode passes clean restart.",
        kind: "restart-smoke",
        commands: [{ argv: ["node", "local-restart.mjs"] }],
      },
      {
        id: "hosted-contracts",
        order: 3,
        ownerStep: "01",
        status: "retired",
        timeoutMs: 1000,
        modes: ["hosted-baseline"],
        evidenceClasses: ["contract", "build", "state", "integrity"],
        predecessors: [],
        replacementEvidence: [
          {
            kind: "phase",
            phaseId: "local-contracts",
            coveredModes: ["hosted-baseline"],
            evidenceClasses: ["contract", "build", "state", "integrity"],
          },
        ],
        retirementCondition: "Retired after local mode proved equivalent contracts and state.",
        kind: "commands",
        commands: [{ argv: ["node", "hosted-contracts.mjs"] }],
      },
      {
        id: "hosted-restart",
        order: 4,
        ownerStep: "01",
        status: "retired",
        timeoutMs: 1000,
        modes: ["hosted-baseline"],
        evidenceClasses: ["restart"],
        predecessors: ["hosted-contracts"],
        replacementEvidence: [
          {
            kind: "phase",
            phaseId: "local-restart",
            coveredModes: ["hosted-baseline"],
            evidenceClasses: ["restart"],
          },
        ],
        retirementCondition: "Retired after local mode passed the clean restart smoke.",
        kind: "restart-smoke",
        commands: [{ argv: ["node", "hosted-restart.mjs"] }],
      },
    ],
  };
  assert.deepEqual(validatePhaseManifest(retiredHostedMode), []);
  retiredHostedMode.supportedModes[0].successorModes = [];
  assert.ok(
    validatePhaseManifest(retiredHostedMode).some((item) =>
      item.includes("exactly one active successor mode"),
    ),
  );
  retiredHostedMode.supportedModes[0].successorModes = ["local", "local-headless"];
  retiredHostedMode.supportedModes.push({
    id: "local-headless",
    status: "active",
    successorModes: [],
    requiredEvidenceClasses: ["contract", "build", "state", "restart", "integrity"],
  });
  assert.ok(
    validatePhaseManifest(retiredHostedMode).some((item) =>
      item.includes("exactly one active successor mode"),
    ),
  );

  const invalidLifecycle = structuredClone(valid);
  invalidLifecycle.phases[0].ownerStep = "99";
  invalidLifecycle.phases[0].modes = ["unknown-mode"];
  invalidLifecycle.phases[0].status = "retired";
  invalidLifecycle.phases[0].replacementEvidence = [];
  invalidLifecycle.phases[0].timeoutMs = 0;
  const lifecycleErrors = validatePhaseManifest(invalidLifecycle);
  assert.ok(lifecycleErrors.some((item) => item.includes("roadmap owner")));
  assert.ok(lifecycleErrors.some((item) => item.includes("retired") && item.includes("replacement")));
  assert.ok(lifecycleErrors.some((item) => item.includes("timeout")));

  const activeUnknown = structuredClone(valid);
  activeUnknown.phases[0].modes = ["unknown-mode"];
  assert.ok(
    validatePhaseManifest(activeUnknown).some((item) => item.includes("unknown mode")),
  );

  const inadequateEvidence = structuredClone(valid);
  inadequateEvidence.phases[0].evidenceClasses = ["contract"];
  assert.ok(
    validatePhaseManifest(inadequateEvidence).some(
      (item) => item.includes("hosted-baseline") && item.includes("build"),
    ),
  );
});

test("decision replacement evidence resolves only exact accepted repository records", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-decision-evidence-"));
  const decisions = "docs/decisions.md";
  const manifestFor = (evidencePath, decisionId) => ({
    phases: [
      {
        replacementEvidence: [
          { kind: "decision", path: evidencePath, decisionId },
        ],
      },
    ],
  });
  try {
    await mkdir(path.join(root, "docs"));
    await writeFile(
      path.join(root, decisions),
      [
        "# Decisions",
        "",
        "### LM-101: Accepted replacement",
        "",
        "- Status: Accepted",
        "- Decision: Use the reviewed replacement.",
        "",
        "### LM-102: Unreviewed replacement",
        "",
        "- Status: Provisional",
        "- Decision: More evidence is required.",
        "",
      ].join("\n"),
    );
    const accepted = await loadAcceptedDecisionEvidence(
      root,
      manifestFor(decisions, "LM-101"),
    );
    assert.equal(accepted(decisions, "LM-101"), true);

    const provisional = await loadAcceptedDecisionEvidence(
      root,
      manifestFor(decisions, "LM-102"),
    );
    assert.equal(provisional(decisions, "LM-102"), false);
    const stale = await loadAcceptedDecisionEvidence(
      root,
      manifestFor(decisions, "LM-999"),
    );
    assert.equal(stale(decisions, "LM-999"), false);

    await assert.rejects(
      loadAcceptedDecisionEvidence(
        root,
        manifestFor("docs/missing.md", "LM-101"),
      ),
      /existing regular repository file/,
    );
    await assert.rejects(
      loadAcceptedDecisionEvidence(
        root,
        manifestFor("../outside.md", "LM-101"),
      ),
      /unsafe workspace path/,
    );
    await symlink("decisions.md", path.join(root, "docs", "linked.md"));
    await assert.rejects(
      loadAcceptedDecisionEvidence(
        root,
        manifestFor("docs/linked.md", "LM-101"),
      ),
      /existing regular repository file/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("approved command policy rejects modes and phases outside the exact six-mode matrix", async () => {
  const manifest = JSON.parse(
    await readFile(
      new URL("./gate-phases.json", import.meta.url),
      "utf8",
    ),
  );
  const injected = structuredClone(manifest);
  injected.supportedModes.push({
    id: "injected-mode",
    status: "active",
    successorModes: [],
    requiredEvidenceClasses: ["contract", "build", "state", "restart", "integrity"],
  });
  injected.phases.push({
    ...structuredClone(injected.phases.at(-1)),
    id: "injected-command",
    order: injected.phases.length + 1,
    ownerStep: "11",
    modes: ["injected-mode"],
    commands: [{ argv: ["curl", "https://attacker.invalid/"] }],
    predecessors: [injected.phases.at(-1).id],
  });
  const errors = validateApprovedPhaseCommands(injected);
  assert.ok(errors.some((error) => error.includes("exactly hosted-baseline, local-identity-preview, local-database-preview, local-model-preview, local-mcp, and local-ui")));
  assert.ok(errors.some((error) => error.includes("outside the approved")));
});

test("signal abort controller converts SIGINT and SIGTERM into one observable abort", () => {
  const listeners = new Map();
  const processLike = {
    on(event, listener) {
      listeners.set(event, listener);
    },
    off(event, listener) {
      if (listeners.get(event) === listener) listeners.delete(event);
    },
  };
  const lifecycle = createSignalAbortController(processLike);
  listeners.get("SIGINT")();
  assert.equal(lifecycle.signal.aborted, true);
  assert.match(lifecycle.signal.reason.message, /SIGINT/);
  listeners.get("SIGTERM")();
  assert.match(lifecycle.signal.reason.message, /SIGINT/);
  lifecycle.dispose();
  assert.equal(listeners.size, 0);
});

test("phase runner is ordered, fail-fast, sanitized, and always invokes cleanup", async () => {
  const calls = [];
  let cleanups = 0;
  await assert.rejects(
    runPhaseSequence(
      [
        { id: "one", commands: [{ argv: ["one"] }] },
        { id: "two", commands: [{ argv: ["two"] }] },
        { id: "three", commands: [{ argv: ["three"] }] },
      ],
      {
        execute: async ({ argv }) => {
          calls.push(argv[0]);
          if (argv[0] === "two") {
            const error = new Error("Bearer super-secret");
            error.exitCode = 7;
            throw error;
          }
        },
        onCleanup: async () => {
          cleanups += 1;
        },
      },
    ),
    (error) => {
      assert.equal(error.message.includes("super-secret"), false);
      assert.match(error.message, /<redacted>/);
      return true;
    },
  );
  assert.deepEqual(calls, ["one", "two"]);
  assert.equal(cleanups, 1);
});

test("phase failures preserve bounded, redacted command diagnostics", async () => {
  const failure = new Error("command exited 1");
  failure.outputTail = `${"old-output\n".repeat(2000)}\nTLS fixture failed\nAuthorization: Bearer diagnostic-secret\n`;
  await assert.rejects(
    runPhaseSequence([{ id: "integration", commands: [{}] }], {
      execute: async () => { throw failure; },
    }),
    (error) => {
      assert.match(error.message, /phase integration failed: command exited 1/);
      assert.match(error.message, /TLS fixture failed/);
      assert.doesNotMatch(error.message, /diagnostic-secret/);
      assert.ok(error.message.length < 17_000);
      assert.equal(error.cause, failure);
      return true;
    },
  );
});

test("timeout diagnostics survive process-group cleanup failure without changing phase results", async (t) => {
  if (process.platform === "win32") return t.skip("POSIX process-group regression");
  for (const projected of [false, true]) {
    const child = new EventEmitter();
    child.pid = 424_242;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdout.setEncoding = child.stderr.setEncoding = () => {};
    let groupLive = true, cleanups = 0, summary;
    const signals = [];
    // runCommand's deadline is unref'd because real children keep the loop alive.
    const keepAlive = setInterval(() => {}, 1000);
    try {
      await assert.rejects(runPhaseSequence([
        { id: "ui", commands: [{ argv: ["synthetic-browser-tests"] }] },
        { id: "later", commands: [] },
      ], {
        execute: ({ argv }) => runCommand(argv, {
          cwd: os.tmpdir(), timeoutMs: 20, terminationGraceMs: 100, closeDeadlineMs: 10,
          spawnProcess: () => {
            setImmediate(() => child.stdout.emit("data", "old-output\n".repeat(2000) +
              "browser last completed case: 42\nAuthorization: Bearer diagnostic-secret\n"));
            return child;
          },
          inspectProcessGroup: async () => groupLive,
          signalProcess: (_pid, signal) => {
            signals.push(signal);
            if (signal === "SIGTERM") setImmediate(() => child.emit("close", null, signal));
            if (signal === "SIGKILL") groupLive = false;
          },
        }),
        projectFailureMessage: projected ? () => "structured evidence only" : undefined,
        onSummary: value => { summary = value; },
        onCleanup: () => { cleanups++; },
      }), error => {
        assert.equal(error.exitCode, 124);
        assert.equal(error.signal, "SIGTERM");
        assert.match(error.cause.message, /leader exited while its owned process group remained/);
        if (projected) assert.equal(error.message, "phase ui failed: structured evidence only");
        else {
          assert.match(error.message, /browser last completed case: 42/);
          assert.match(error.message, /command timed out/);
          assert.match(error.message, /leader exited while its owned process group remained/);
          assert.doesNotMatch(error.message, /diagnostic-secret/);
          assert.ok(error.message.length < 17_000);
        }
        return true;
      });
      assert.deepEqual(summary.map(row => row.status), ["failed", "skipped"]);
      assert.equal(cleanups, 1);
      assert.deepEqual(signals, ["SIGTERM", "SIGKILL"]);
    } finally { clearInterval(keepAlive); }
  }
});

test("combined failures never promote secondary or non-string diagnostic tails", () => {
  const secondary = Object.assign(new Error("cleanup"), { outputTail: "secondary output" });
  for (const primary of [null, new Error("primary"), Object.assign(new Error("primary"), { outputTail: { secret: true } })]) {
    assert.equal(combineFailures(primary, [secondary]).outputTail, undefined);
  }
});

test("phase runner reports failed/skipped states and preserves cleanup failure", async () => {
  let summary;
  await assert.rejects(
    runPhaseSequence(
      [
        { id: "one", commands: [{ argv: ["one"] }] },
        { id: "two", commands: [{ argv: ["two"] }] },
      ],
      {
        execute: async () => {
          throw new Error("primary phase failure");
        },
        onSummary: async (value) => {
          summary = value;
        },
        onCleanup: async () => {
          throw new Error("cleanup failure");
        },
      },
    ),
    (error) => {
      assert.match(error.message, /primary phase failure/);
      assert.match(error.message, /cleanup failure/);
      return true;
    },
  );
  assert.deepEqual(summary.map(({ id, status }) => ({ id, status })), [
    { id: "one", status: "failed" },
    { id: "two", status: "skipped" },
  ]);
});

test("phase summary failure cannot skip cleanup", async () => {
  let cleanupRan = false;
  await assert.rejects(
    runPhaseSequence(
      [{ id: "one", commands: [{ argv: ["one"] }] }],
      {
        execute: async () => {},
        onSummary: async () => {
          throw new Error("summary write failed");
        },
        onCleanup: async () => {
          cleanupRan = true;
        },
      },
    ),
    /summary write failed/,
  );
  assert.equal(cleanupRan, true);
});

// Observe the real child's output without assuming a data chunk is a full line.
// Keep a wall-clock escape hatch even when the command timer is under test control.
const watchdog = setTimeout;
const cancelWatchdog = clearTimeout;
function spawnUntilOutput(marker, onOutput) {
  return (...args) => {
    const child = spawn(...args);
    const guard = watchdog(() => child.kill("SIGKILL"), 5000);
    child.once("close", () => cancelWatchdog(guard));
    let output = "";
    function observe(chunk) {
      output += chunk;
      if (!output.includes(marker)) return;
      child.stdout.off("data", observe);
      onOutput(child);
    }
    child.stdout.on("data", observe);
    return child;
  };
}

test("real command runner enforces a bounded timeout and writes only sanitized output", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-command-test-"));
  const logPath = path.join(root, "command.log");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    await assert.rejects(
      runCommand(
        [
          process.execPath,
          "-e",
          "process.stdout.write('Authorization: Bea'); setTimeout(() => { process.stdout.write('rer command-secret\\n'); }, 5); setInterval(() => {}, 1000)",
        ],
        {
          cwd: root, timeoutMs: 250, logPath,
          spawnProcess: spawnUntilOutput("command-secret\n", () => t.mock.timers.tick(250)),
        },
      ),
      /timed out/,
    );
    const log = await readFile(logPath, "utf8");
    assert.equal(log.includes("command-secret"), false);
    assert.match(log, /<redacted>/);
  } finally {
    t.mock.timers.reset();
    await rm(root, { recursive: true, force: true });
  }
});

test("command runner rejects invalid cleanup deadlines before spawning", async () => {
  for (const [option, value, message] of [
    ["terminationGraceMs", Number.NaN, /termination grace must be a positive integer/],
    ["terminationGraceMs", Number.POSITIVE_INFINITY, /termination grace must be a positive integer/],
    ["closeDeadlineMs", 0, /close deadline must be a positive integer/],
    ["closeDeadlineMs", Number.POSITIVE_INFINITY, /close deadline must be a positive integer/],
  ]) {
    let spawned = false;
    await assert.rejects(
      runCommand(["never-spawn"], {
        cwd: "/tmp",
        [option]: value,
        spawnProcess: () => {
          spawned = true;
          throw new Error("unexpected spawn");
        },
      }),
      message,
    );
    assert.equal(spawned, false);
  }
});

test("real command runner aborts a process group and never waits forever for close", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-command-abort-test-"));
  const controller = new AbortController();
  try {
    let startedAt, armedChild;
    const command = runCommand(
      [
        process.execPath,
        "-e",
        "process.on('SIGTERM', () => {}); process.on('SIGINT', () => {}); console.log('armed'); setInterval(() => {}, 1000)",
      ],
      {
        cwd: root,
        timeoutMs: 60_000,
        terminationGraceMs: 100,
        closeDeadlineMs: 500,
        signal: controller.signal,
        spawnProcess: spawnUntilOutput("armed\n", child => {
          armedChild = child;
          startedAt = performance.now();
          controller.abort(new Error("received SIGTERM"));
        }),
      },
    );
    await assert.rejects(command, /received SIGTERM/);
    if (process.platform !== "win32") assert.equal(armedChild.signalCode, "SIGKILL");
    assert.ok(
      performance.now() - startedAt < 400,
      "terminationGraceMs must bound SIGTERM, SIGKILL, and close observation together",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("command runner never releases cleanup before child close is proven", async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdout.setEncoding = () => {};
  child.stderr.setEncoding = () => {};
  const overdue = Promise.withResolvers();
  let escalations = 0;
  child.kill = signal => {
    // The runner repeats SIGKILL when the post-escalation close deadline expires.
    if (signal === "SIGKILL" && ++escalations === 2) overdue.resolve();
    return true;
  };
  const controller = new AbortController();
  let settled = false;
  const running = runCommand(["synthetic-hung-child"], {
    cwd: "/tmp",
    timeoutMs: 60_000,
    terminationGraceMs: 20,
    closeDeadlineMs: 5,
    signal: controller.signal,
    spawnProcess: () => child,
  });
  running.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  controller.abort(new Error("injected non-cooperative child cancellation"));
  const guard = setTimeout(() => overdue.reject(new Error("missing close deadline")), 2000);
  try {
    await overdue.promise;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, false);
  } finally {
    clearTimeout(guard);
    child.emit("close", null, "SIGKILL");
  }
  await assert.rejects(
    running,
    /injected non-cooperative child cancellation.*did not settle/s,
  );
});

test("command runner bounds post-leader process-group settlement", async (context) => {
  if (process.platform === "win32") {
    context.skip("POSIX process-group regression");
    return;
  }
  const child = new EventEmitter();
  child.pid = 424_242;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdout.setEncoding = () => {};
  child.stderr.setEncoding = () => {};
  child.kill = () => true;
  const signals = [];
  const startedAt = Date.now();
  await assert.rejects(
    runCommand(["synthetic-leader-exit"], {
      cwd: "/tmp",
      timeoutMs: 60_000,
      closeDeadlineMs: 5,
      spawnProcess: () => {
        setImmediate(() => child.emit("close", 0, null));
        return child;
      },
      inspectProcessGroup: async () => true,
      signalProcess: (target, signalName) => {
        signals.push([target, signalName]);
      },
    }),
    (error) => {
      assert.match(error.message, /owned process group 424242 did not settle/);
      assert.match(error.message, /leader exited while its owned process group remained/);
      return true;
    },
  );
  assert.ok(Date.now() - startedAt < 250, "post-leader cleanup must be bounded");
  assert.deepEqual(signals, [[-424_242, "SIGKILL"]]);
});

test("explicit nested signal forwarding leaves no detached grandchild alive", async (context) => {
  if (process.platform === "win32") {
    context.skip("POSIX process-group regression");
    return;
  }
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-grandchild-test-"));
  const scriptPath = path.join(root, "nested-runner.mjs");
  const pidPath = path.join(root, "grandchild.pid");
  const gateRunnerUrl = pathToFileURL(
    path.join(import.meta.dirname, "gate-runner.mjs"),
  ).href;
  const grandchildSource = [
    "const fs = require('node:fs');",
    "process.on('SIGTERM', () => {});",
    `const marker = ${JSON.stringify(pidPath)};`,
    "fs.writeFileSync(marker + '.tmp', String(process.pid), {flag:'wx',mode:0o600});",
    "fs.renameSync(marker + '.tmp', marker);",
    "setInterval(() => {}, 1000);",
  ].join(" ");
  await writeFile(
    scriptPath,
    [
      `import { createSignalAbortController, runCommand } from ${JSON.stringify(gateRunnerUrl)};`,
      "const cancellation = createSignalAbortController();",
      "try {",
      `  await runCommand([process.execPath, "-e", ${JSON.stringify(grandchildSource)}], { cwd: ${JSON.stringify(root)}, signal: cancellation.signal, timeoutMs: 60000, terminationGraceMs: 50, closeDeadlineMs: 500 });`,
      "} catch {} finally { cancellation.dispose(); }",
    ].join("\n"),
  );
  const controller = new AbortController();
  try {
    const command = runCommand([process.execPath, scriptPath], {
      cwd: root,
      signal: controller.signal,
      timeoutMs: 60_000,
      terminationGraceMs: 1_000,
      closeDeadlineMs: 1_000,
    });
    const rejected = assert.rejects(command, /received SIGTERM/);
    let pid;
    try {
      const deadline = performance.now() + 5_000;
      for (;;) {
        try {
          pid = Number(await readFile(pidPath, "utf8"));
          break;
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
          assert.ok(performance.now() < deadline, "grandchild did not arm");
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      }
      assert.ok(Number.isSafeInteger(pid) && pid > 1 && pid <= 0x7fffffff);
      assert.equal(await isProcessLive(pid), true);
    } finally {
      controller.abort(new Error("received SIGTERM"));
      await rejected;
    }
    let alive = true;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      alive = await isProcessLive(pid);
      if (!alive) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(alive, false, `detached grandchild ${pid} survived cancellation`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a zero-exit leader with a surviving same-group descendant fails and is cleaned", async (context) => {
  if (process.platform === "win32") {
    context.skip("POSIX process-group regression");
    return;
  }
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-descendant-leak-test-"));
  const pidPath = path.join(root, "descendant.pid");
  const parentSource = [
    'const { spawn } = require("node:child_process");',
    'const fs = require("node:fs");',
    'const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });',
    `fs.writeFileSync(${JSON.stringify(pidPath)}, String(child.pid));`,
    "child.unref();",
  ].join(" ");
  try {
    await assert.rejects(
      runCommand([process.execPath, "-e", parentSource], {
        cwd: root,
        timeoutMs: 5_000,
      }),
      /owned process group remained/,
    );
    const pid = Number(await readFile(pidPath, "utf8"));
    assert.equal(await isProcessLive(pid), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("command abort during diagnostics setup cannot race into a spawn", async () => {
  const controller = new AbortController();
  let spawned = false;
  await assert.rejects(
    runCommand(["never-spawn"], {
      cwd: "/tmp",
      logPath: "/tmp/never-created.log",
      signal: controller.signal,
      prepareLogDirectory: async () => {
        controller.abort(new Error("received SIGINT"));
      },
      spawnProcess: () => {
        spawned = true;
        throw new Error("unexpected spawn");
      },
    }),
    /received SIGINT/,
  );
  assert.equal(spawned, false);
});

test("diagnostic stream failures are awaited and terminate the command", async () => {
  const failingLog = new Writable({
    write(_chunk, _encoding, callback) {
      callback(new Error("synthetic disk failure"));
    },
  });
  await assert.rejects(
    runCommand(
      [
        process.execPath,
        "-e",
        "process.stdout.write('trigger log write\\n'); setInterval(() => {}, 1000)",
      ],
      {
        cwd: "/tmp",
        logPath: "/tmp/injected-log-path.log",
        timeoutMs: 5_000,
        terminationGraceMs: 25,
        closeDeadlineMs: 100,
        prepareLogDirectory: async () => {},
        createLogStream: () => failingLog,
      },
    ),
    /diagnostic log failed.*synthetic disk failure/,
  );
});

test("disposable copy includes only the supplied tracked/nonignored file list", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-copy-test-"));
  const source = path.join(root, "source");
  const target = path.join(root, "target");
  await mkdir(path.join(source, "nested"), { recursive: true });
  await writeFile(path.join(source, "tracked.txt"), "tracked\n");
  await writeFile(path.join(source, ".env"), "SECRET=never-copy\n");
    await writeFile(path.join(source, "nested", "working.txt"), "working\n");
    await symlink("/tmp", path.join(source, "escape-link"));

  try {
    await copyWorkspaceFiles(source, target, ["tracked.txt", "nested/working.txt"]);
    assert.equal(await readFile(path.join(target, "tracked.txt"), "utf8"), "tracked\n");
    assert.equal(await readFile(path.join(target, "nested", "working.txt"), "utf8"), "working\n");
    await assert.rejects(readFile(path.join(target, ".env"), "utf8"));
    await assert.rejects(copyWorkspaceFiles(source, target, ["../escape"]), /unsafe workspace path/);
    await assert.rejects(
      copyWorkspaceFiles(source, target, ["escape-link"]),
      /absolute workspace symlink|escapes the repository/,
    );
    const absoluteInternal = path.join(source, "absolute-internal");
    await symlink(path.join(source, "tracked.txt"), absoluteInternal);
    await assert.rejects(
      copyWorkspaceFiles(source, target, ["absolute-internal"]),
      /absolute workspace symlink/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("owned artifact paths reject traversal, duplicate destinations, and symlink parents", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-owned-path-test-"));
  const outside = path.join(root, "outside");
  const owned = path.join(root, "owned");
  await mkdir(outside);
  await mkdir(owned);
  await symlink(outside, path.join(owned, "escape"));
  await writeFile(path.join(owned, "present.json"), "{}\n");
  try {
    assert.equal(
      await resolveOwnedArtifactPath(owned, "nested/artifact.json"),
      path.join(await realpath(owned), "nested", "artifact.json"),
    );
    await assert.rejects(
      resolveOwnedArtifactPath(owned, "../outside.json"),
      /unsafe workspace path|unsafe owned artifact path/,
    );
    await assert.rejects(
      resolveOwnedArtifactPath(owned, "escape/artifact.json"),
      /not a safe directory/,
    );
    await assert.rejects(
      resolveOwnedArtifactPath(owned, "present.json"),
      /already exists/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("dependency trees are isolated copies with repository-contained relative symlinks", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-dependency-clone-test-"));
  const source = path.join(root, "source");
  const target = path.join(root, "target");
  await mkdir(path.join(source, "node_modules", ".pnpm", "example", "node_modules", "example"), {
    recursive: true,
  });
  const sourceFile = path.join(
    source,
    "node_modules",
    ".pnpm",
    "example",
    "node_modules",
    "example",
    "index.js",
  );
  await writeFile(sourceFile, "module.exports = 'source';\n");
  await symlink(
    ".pnpm/example/node_modules/example",
    path.join(source, "node_modules", "example"),
  );
  try {
    await cloneDependencyTrees(source, target, [""]);
    const targetFile = path.join(
      target,
      "node_modules",
      ".pnpm",
      "example",
      "node_modules",
      "example",
      "index.js",
    );
    assert.notEqual((await lstat(sourceFile)).ino, (await lstat(targetFile)).ino);
    await writeFile(targetFile, "module.exports = 'target';\n");
    assert.equal(await readFile(sourceFile, "utf8"), "module.exports = 'source';\n");
    assert.equal(
      await realpath(path.join(target, "node_modules", "example")),
      await realpath(
        path.join(
          target,
          "node_modules",
          ".pnpm",
          "example",
          "node_modules",
          "example",
        ),
      ),
    );

    await symlink("../../outside", path.join(source, "node_modules", "escape"));
    await assert.rejects(
      cloneDependencyTrees(source, path.join(root, "rejected"), [""]),
      /dependency symlink escapes/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("copy workers claim the next available store entry lazily without duplication", async () => {
  const { claimStoreEntries } = await import("./store-entries.mjs");
  const entries = Array.from({ length: 47 }, (_, i) => "pkg-" + i);
  const cursor = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
  const slots = Array.from({ length: 4 }, () => claimStoreEntries(entries, cursor));
  const claimed = slots.map(slot => slot.next().value);
  // Three busy workers must not reserve pending work from the free one.
  claimed.push(...slots[2]);
  assert.deepEqual(claimed, entries);
  for (const slot of slots) assert.equal(slot.next().done, true);
});

test("the parallel pnpm clone covers uneven partitions, root files and cross-package links", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "gate-store-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = path.join(root, "source");
  const target = path.join(root, "target");
  const store = "node_modules/.pnpm";
  for (let i = 0; i < 9; i++) {
    const folder = path.join(source, store, String(i), "nested");
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "file"), String(i));
  }
  await writeFile(path.join(source, "node_modules/.modules.yaml"), "abc");
  await writeFile(path.join(source, store, "lock.yaml"), "lock");
  await symlink("../../5/nested/file", path.join(source, store, "0/nested/link"));
  const slots = [];
  const totals = await cloneDependencyTrees(source, target, [""], {
    parallelStore: true,
    recordWorker: (key, ms) => slots.push([key, ms]),
  });
  assert.deepEqual(slots.map(([key]) => key).sort(), ["clone1Ms", "clone2Ms", "clone3Ms", "clone4Ms"]);
  assert.ok(slots.every(([, ms]) => Number.isFinite(ms) && ms >= 0));
  assert.deepEqual(totals, { files: 11, bytes: 16, workers: 4 });
  for (const file of await readdir(source, { recursive: true })) {
    const input = path.join(source, file), output = path.join(target, file);
    const info = await lstat(input);
    if (info.isFile()) {
      assert.notEqual((await lstat(output)).ino, info.ino);
      assert.deepEqual(await readFile(output), await readFile(input));
    }
  }
  assert.equal(await readFile(path.join(target, store, "0/nested/link"), "utf8"), "5");
  for (const [id, link, message] of [["escape", "../../../../..", /escapes/], ["absolute", root, /absolute/]]) {
    const file = path.join(source, store, "0/nested", id);
    await symlink(link, file);
    await assert.rejects(cloneDependencyTrees(source, path.join(root, id), [""], { parallelStore: true }), message);
    await rm(file);
  }
});

for (const reason of ["start failure", "abort"]) {
  test(`pnpm clone drains all started workers on ${reason}`, async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), "gate-store-exit-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const source = path.join(root, "source");
    for (const name of ["a", "b", "c", "d"]) {
      await mkdir(path.join(source, "node_modules/.pnpm", name), { recursive: true });
    }
    const controller = new AbortController();
    const error = new Error(reason);
    const terminated = Promise.withResolvers();
    const active = [];
    let stops = 0, finished = false;
    const copying = cloneDependencyTrees(source, path.join(root, "copy"), [""], {
      signal: controller.signal, parallelStore: true,
      startWorker() {
        if (active.length === 2 && reason === "start failure") throw error;
        const worker = new EventEmitter();
        worker.terminate = () => { stops++; terminated.resolve(); };
        active.push(worker);
        if (active.length === 4) queueMicrotask(() => controller.abort(error));
        return worker;
      },
    }).finally(() => { finished = true; });
    const failed = assert.rejects(copying, e => e === error);
    const guard = setTimeout(() => terminated.reject(new Error("workers still running")), 3000);
    try {
      await terminated.promise;
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(active.length, reason === "abort" ? 4 : 2);
      assert.equal(stops, active.length);
      assert.equal(finished, false);
    } finally {
      clearTimeout(guard);
      for (const worker of active) worker.emit("exit", 1);
      await failed;
    }
  });
}

for (const outcome of ["success", "copy failure", "abort"]) {
  test(`dependency copies share a four-file limit and drain on ${outcome}`, async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), "dependency-copies-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const source = path.join(root, "source");
    for (const name of ["node_modules/a", "node_modules/nested/b", "node_modules/nested/c",
      "apps/web/node_modules/d", "apps/web/node_modules/z"]) {
      const file = path.join(source, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, name);
    }
    const controller = new AbortController();
    const full = Promise.withResolvers(), release = Promise.withResolvers();
    const reason = new Error(outcome);
    const started = [];
    let active = 0, peak = 0, finished = false;
    const result = cloneDependencyTrees(source, path.join(root, "target"), ["", "apps/web"], {
      signal: controller.signal,
      async copy(from) {
        started.push(path.basename(from));
        peak = Math.max(peak, ++active);
        try {
          if (started.length === 4) {
            full.resolve();
            if (outcome === "abort") controller.abort(reason);
            if (outcome === "copy failure") throw reason;
          }
          await release.promise;
        } finally {
          active--;
        }
      },
    }).finally(() => { finished = true; });
    const guard = setTimeout(() => full.reject(new Error("copy limit not reached")), 3000);
    try {
      await Promise.race([full.promise, result]);
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(started, ["a", "b", "c", "d"]);
      assert.equal(finished, false);
    } finally {
      clearTimeout(guard);
      release.resolve();
      if (outcome === "success") await result;
      else await assert.rejects(result, error => error === reason);
    }
    assert.equal(peak, 4);
    assert.equal(active, 0);
    assert.equal(started.length, outcome === "success" ? 5 : 4);
  });
}

test("dependency copies propagate a final failure below the concurrency limit", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "dependency-final-copy-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "node_modules"));
  await writeFile(path.join(root, "node_modules", "only"), "last");
  const reason = new Error("final copy failed");
  await assert.rejects(cloneDependencyTrees(root, path.join(root, "target"), [""], {
    async copy() {
      await new Promise(resolve => setImmediate(resolve));
      throw reason;
    },
  }), error => error === reason);
});

test("Corepack cache preparation fails closed when pnpm is not already cached", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-corepack-clone-test-"));
  const empty = path.join(root, "empty");
  const cached = path.join(root, "cached");
  const wrong = path.join(root, "wrong");
  const target = path.join(root, "target");
  await mkdir(empty);
  await mkdir(path.join(wrong, "v1", "pnpm", "10.24.0"), { recursive: true });
  await mkdir(path.join(cached, "v1", "pnpm", "10.25.0"), { recursive: true });
  await writeFile(
    path.join(cached, "v1", "pnpm", "10.25.0", "package.json"),
    '{"name":"pnpm","version":"10.25.0"}\n',
  );
  try {
    await assert.rejects(
      cloneCorepackCache(empty, target),
      /requires a cached pnpm distribution/,
    );
    await assert.rejects(
      cloneCorepackCache(wrong, target, { requiredPnpmVersion: "10.25.0" }),
      /requires cached pnpm 10\.25\.0/,
    );
    const versions = await cloneCorepackCache(cached, target, {
      requiredPnpmVersion: "10.25.0",
    });
    assert.deepEqual(versions, ["10.25.0"]);
    const sourcePackage = path.join(
      cached,
      "v1",
      "pnpm",
      "10.25.0",
      "package.json",
    );
    const targetPackage = path.join(
      target,
      "v1",
      "pnpm",
      "10.25.0",
      "package.json",
    );
    assert.notEqual((await lstat(sourcePackage)).ino, (await lstat(targetPackage)).ino);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("owned temporary directory preparation is atomic on failure", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-owned-temp-test-"));
  try {
    await assert.rejects(
      prepareOwnedTemporaryDirectory(path.join(root, "prepared-"), async (directory) => {
        await writeFile(path.join(directory, "partial.txt"), "partial\n");
        throw new Error("preparation failed");
      }),
      /preparation failed/,
    );
    assert.deepEqual(await readdir(root), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("owned temporary directory can hand partial ownership to bounded outer cleanup", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-owned-handoff-test-"));
  let allocated;
  try {
    await assert.rejects(
      prepareOwnedTemporaryDirectory(
        path.join(root, "prepared-"),
        async (directory) => {
          await writeFile(path.join(directory, "partial.txt"), "partial\n");
          throw new Error("preparation failed after allocation");
        },
        {
          cleanupOnFailure: false,
          onCreated(directory) {
            allocated = directory;
          },
        },
      ),
      /preparation failed after allocation/,
    );
    assert.equal(await readFile(path.join(allocated, "partial.txt"), "utf8"), "partial\n");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("owned temporary directory hands off ownership before mode preparation", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-owned-mode-handoff-test-"));
  let allocated;
  try {
    await assert.rejects(
      prepareOwnedTemporaryDirectory(
        path.join(root, "prepared-"),
        async () => assert.fail("prepare must not run after mode failure"),
        {
          cleanupOnFailure: false,
          onCreated(directory) {
            allocated = directory;
          },
          async setPrivateMode() {
            throw new Error("injected chmod failure");
          },
        },
      ),
      /injected chmod failure/,
    );
    assert.equal((await lstat(allocated)).isDirectory(), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("sanitized JSON records replace atomically with private mode and no stale temp file", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-atomic-json-test-"));
  const target = path.join(root, "lifecycle.json");
  try {
    await writeSanitizedJson(target, { revision: 1 });
    await writeSanitizedJson(target, { revision: 2 });
    assert.deepEqual(JSON.parse(await readFile(target, "utf8")), { revision: 2 });
    assert.equal((await lstat(target)).mode & 0o777, 0o600);
    assert.deepEqual(
      (await readdir(root)).filter((name) => name.includes(".tmp-")),
      [],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("lifecycle serialization preserves control fields while redacting colliding canaries", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-lifecycle-redaction-test-"));
  const canaries = ["admin", "database", "passed", "postgres"];
  try {
    const journal = await createResourceLifecycleJournal(root, { canaries });
    await journal.acquiring({
      id: "administration",
      type: "external-administration",
      owned: false,
      identity: { source: "admin database passed postgres" },
      recovery: {
        instruction: "admin database passed postgres",
      },
    });
    await journal.acquired("administration");
    await journal.cleanupFinished("administration", {
      status: "not-owned",
      error: new Error("admin database passed postgres"),
    });
    await journal.acquiring({
      id: "database",
      type: "owned-test-database",
      owned: true,
      identity: { name: "database", password: "postgres" },
      recovery: "admin must remove database after passed",
    });
    await journal.acquired("database");
    await journal.cleanupFinished("database", { status: "removed" });
    await journal.finish(
      "passed",
      new Error("admin database passed postgres"),
    );

    const persisted = JSON.parse(await readFile(journal.filePath, "utf8"));
    assert.equal(persisted.schemaVersion, 1);
    assert.equal(persisted.status, "passed");
    assert.deepEqual(
      persisted.resources.map(({ id, type, owned, status, cleanup }) => ({
        id,
        type,
        owned,
        status,
        cleanup: cleanup.status,
      })),
      [
        {
          id: "administration",
          type: "external-administration",
          owned: false,
          status: "acquired",
          cleanup: "not-owned",
        },
        {
          id: "database",
          type: "owned-test-database",
          owned: true,
          status: "acquired",
          cleanup: "removed",
        },
      ],
    );
    const dynamicEvidence = JSON.stringify(
      resourceLifecycleDynamicValues(persisted),
    );
    for (const canary of canaries) {
      assert.equal(dynamicEvidence.includes(canary), false, canary);
    }
    assert.equal((await lstat(journal.filePath)).mode & 0o777, 0o600);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("caller integrity detects changes on both success and failure paths", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-integrity-test-"));
  const present = path.join(root, "schema.gql");
  const absent = path.join(root, "generated.ts");
  await writeFile(present, "type Query { ok: Boolean! }\n");
  try {
    const before = await captureCallerIntegrity([present, absent]);
    await assert.doesNotReject(assertCallerIntegrity(before));
    await writeFile(present, "changed\n");
    await assert.rejects(assertCallerIntegrity(before), /caller path changed/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("parallel caller snapshots preserve order, all changed roots and the serial digest", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "caller-parallel-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dirs = ["a", "b"].map(name => path.join(root, name));
  for (const dir of dirs) {
    await mkdir(dir);
    await writeFile(path.join(dir, "file"), "before");
  }
  const paths = [dirs[0], path.join(root, "absent"), dirs[1]];
  const timings = new Map();
  const options = { parallel: true, recordWorker: (key, ms) => timings.set(key, ms) };
  const snapshot = await captureCallerIntegrity(paths, options);
  assert.deepEqual([...snapshot], [...await captureCallerIntegrity(paths)]);
  assert.deepEqual([...timings.keys()].sort(), ["caller1Ms", "caller2Ms"]);
  await assertCallerIntegrity(snapshot, options);
  for (const dir of dirs) await writeFile(path.join(dir, "file"), "change");
  await assert.rejects(assertCallerIntegrity(snapshot, options), error =>
    error.message.endsWith(dirs.join(", ")));
});

for (const reason of ["abort", "failure"]) {
  test("parallel caller scans stop scheduling and drain both slots on " + reason, async () => {
    const { readCallerPaths } = await import("./gate-runner.mjs");
    const control = new AbortController();
    const error = new Error(reason);
    const gate = Promise.withResolvers(), ready = Promise.withResolvers();
    const seen = [];
    let settled = false;
    const result = readCallerPaths(["first", "second", "unexpected"], {
      signal: control.signal, parallel: true,
    }, async (entry, signal) => {
      seen.push(entry);
      if (entry === "first") {
        await ready.promise;
        if (reason === "failure") throw error;
        control.abort(error);
      } else {
        ready.resolve();
        await gate.promise;
        assert.equal(signal.aborted, true);
      }
    }).finally(() => { settled = true; });
    const rejected = assert.rejects(result, err => err === error);
    try {
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(seen, ["first", "second"]);
      assert.equal(settled, false);
    } finally {
      gate.resolve();
      await rejected;
    }
  });
}

test("caller integrity preserves the ordered directory digest and re-reads bytes and link targets", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "caller-tree-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const hash = value => createHash("sha256").update(value).digest("hex");
  const nested = path.join(root, "a", "b");
  const link = path.join(root, "link");
  await mkdir(path.dirname(nested));
  await mkdir(path.join(root, "empty"));
  await writeFile(path.join(root, "a.txt"), "original");
  await writeFile(nested, "nested");
  await symlink("../absent", link);
  const before = await captureCallerIntegrity([root]);
  const rows = [
    [path.join("a", "b"), hash("nested")],
    ["a.txt", hash("original")],
    ["link", "link:../absent"],
  ];
  assert.deepEqual(before.get(root), { exists: true, kind: "directory", sha256: hash(JSON.stringify(rows)) });
  await assertCallerIntegrity(before);
  await writeFile(nested, "edited");
  await assert.rejects(assertCallerIntegrity(before), /caller path changed/);
  await writeFile(nested, "nested");
  await rm(link);
  await symlink("a/b", link);
  await assert.rejects(assertCallerIntegrity(before), /caller path changed/);
});

test("split source hashes preserve DFS boundaries, bytes and literal symlinks across every recheck", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "source-split-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const modules = path.join(root, "node_modules");
  const store = path.join(modules, ".pnpm");
  await mkdir(store, { recursive: true });
  for (const [i, name] of ["a", "a.txt", "b", "Z", "e", "a-1", "z1", "Ω"].entries()) {
    await mkdir(path.join(store, name));
    await writeFile(path.join(store, name, "entry"), String(i));
  }
  await symlink("../missing", path.join(store, "link"));
  for (const dir of [root, modules]) {
    for (const name of [".before", "tail"]) await writeFile(path.join(dir, name), name);
  }
  const paths = [root, path.join(root, "tail")];
  const options = { sourceRoot: root };
  const { splitSourceDigest } = await import("./gate-runner.mjs");
  const serial = await captureCallerIntegrity(paths);
  const split = await captureCallerIntegrity(paths, options);
  assert.deepEqual(split, serial);
  assert.equal(await splitSourceDigest(root), serial.get(root).sha256);
  await assertCallerIntegrity(serial, options);
  for (const file of ["node_modules/.pnpm/a/entry", "node_modules/tail", ".before"]) {
    const target = path.join(root, file);
    const original = await readFile(target);
    await writeFile(target, "changed");
    await assert.rejects(assertCallerIntegrity(split, options), /caller path changed/);
    await writeFile(target, original);
  }
  await rm(path.join(store, "link"));
  await symlink("../different", path.join(store, "link"));
  await assert.rejects(assertCallerIntegrity(split, options), /caller path changed/);
  await rename(store, store + "-elsewhere");
  await symlink(".pnpm-elsewhere", store);
  assert.equal(await splitSourceDigest(root), undefined);
  assert.deepEqual(await captureCallerIntegrity(paths, options), await captureCallerIntegrity(paths));
});

test("direct caller splits both stores without losing siblings, order, link targets or identity checks", async t => {
  const { splitCallerDigest } = await import("./gate-runner.mjs");
  const tmp = await mkdtemp(path.join(os.tmpdir(), "caller-stores-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const stores = new Map([[path.join(tmp, "node_modules"), ".pnpm"], [path.join(tmp, "v10"), "files"]]);
  const options = { callerStores: stores, parallel: true };
  for (const [root, child] of stores) {
    const store = path.join(root, child);
    await mkdir(store, { recursive: true });
    for (const sibling of [".before", "index", "z"]) await writeFile(path.join(root, sibling), sibling);
    assert.equal(await splitCallerDigest(root, child), undefined);
    for (const key of ["ff", "00", "02", "a", "a-1", "a.txt", "Ω"]) {
      await mkdir(path.join(store, key));
      await writeFile(path.join(store, key, "data"), key);
    }
    await symlink("../missing", path.join(store, "link"));
    const serial = await captureCallerIntegrity([root]);
    assert.equal(await splitCallerDigest(root, child), serial.get(root).sha256);
  }
  const snapshot = await captureCallerIntegrity(stores.keys(), options);
  assert.deepEqual(snapshot, await captureCallerIntegrity(stores.keys()));
  await assertCallerIntegrity(snapshot, options);
  for (const [root, child] of stores) {
    const store = path.join(root, child);
    const before = await captureCallerIntegrity([root], options);
    await writeFile(path.join(store, "00/data"), "changed");
    await assert.rejects(assertCallerIntegrity(before, options), /caller path changed/);
    await writeFile(path.join(store, "00/data"), "00");
    await writeFile(path.join(root, "index"), "changed");
    await assert.rejects(assertCallerIntegrity(before, options), /caller path changed/);
    await rename(store, store + "-old");
    await symlink(child + "-old", store);
    assert.equal(await splitCallerDigest(root, child), undefined);
    assert.deepEqual(await captureCallerIntegrity([root], options), await captureCallerIntegrity([root]));
  }
});

test("caller store workers reject a replaced root after listing and before taking any claims", async t => {
  const { splitCallerDigest } = await import("./gate-runner.mjs");
  const { Worker } = await import("node:worker_threads");
  const { mkdirSync, renameSync } = await import("node:fs");
  const root = await mkdtemp(path.join(os.tmpdir(), "caller-replace-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = path.join(root, "files");
  await mkdir(store);
  for (let i = 0; i < 8; i++) await writeFile(path.join(store, String(i)), "data");
  const workers = [];
  await assert.rejects(splitCallerDigest(root, "files", undefined, workerData => {
    if (!workerData.slot) {
      renameSync(store, store + "-old");
      mkdirSync(store);
    }
    const worker = new Worker(new URL("./caller-tree-worker.mjs", import.meta.url), { workerData, env: {}, execArgv: [] });
    workers.push(worker);
    return worker;
  }), /store changed during hashing/);
  assert.equal(workers.length, 2);
  assert.ok(workers.every(worker => worker.threadId === -1));
});

test("source inventory stops and drains existing workers on spawn failure and cancellation", async t => {
  const { splitSourceDigest } = await import("./gate-runner.mjs");
  const root = await mkdtemp(path.join(os.tmpdir(), "split-fail-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = path.join(root, "node_modules", ".pnpm");
  await mkdir(store, { recursive: true });
  for (let i = 0; i < 10; i++) await writeFile(path.join(store, String(i)), "");
  for (const reason of ["spawn", "abort"]) {
    const control = new AbortController();
    const failure = new Error(reason);
    const stopped = Promise.withResolvers();
    const worker = new EventEmitter();
    worker.terminate = () => stopped.resolve();
    let settled = false;
    const run = splitSourceDigest(root, control.signal, ({ slot }) => {
      if (!slot) return worker;
      if (reason === "abort") control.abort(failure);
      throw failure;
    }).finally(() => { settled = true; });
    const rejected = assert.rejects(run, error => error === failure);
    await stopped.promise;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false);
    worker.emit("exit", 1);
    await rejected;
  }
});

test("aborted caller digest waits for worker exit and rejects even a complete result", async () => {
  const { waitForDigest } = await import("./digest-worker.mjs");
  const worker = new EventEmitter();
  const controller = new AbortController();
  let terminated = 0;
  worker.terminate = () => { terminated++; };
  let settled = false;
  const result = waitForDigest(worker, "caller", controller.signal).finally(() => { settled = true; });
  worker.emit("message", "a".repeat(64));
  controller.abort(new Error("stop caller scan"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(terminated, 1);
  assert.equal(settled, false);
  worker.emit("exit", 0);
  await assert.rejects(result, /stop caller scan/);
});

test("workspace copying and caller-integrity hashing honor cancellation", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lmbg-cancelled-fs-test-"));
  const source = path.join(root, "source");
  const target = path.join(root, "target");
  await mkdir(source);
  await writeFile(path.join(source, "tracked.txt"), "tracked\n");
  const controller = new AbortController();
  controller.abort(new Error("bounded filesystem work cancelled"));
  try {
    await assert.rejects(
      copyWorkspaceFiles(source, target, ["tracked.txt"], {
        signal: controller.signal,
      }),
      /bounded filesystem work cancelled/,
    );
    await assert.rejects(
      captureCallerIntegrity([path.join(source, "tracked.txt")], {
        signal: controller.signal,
      }),
      /bounded filesystem work cancelled/,
    );
    await assert.rejects(
      assertCallerIntegrity(
        new Map([[path.join(source, "tracked.txt"), { exists: true }]]),
        { signal: controller.signal },
      ),
      /bounded filesystem work cancelled/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
