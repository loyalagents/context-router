#!/usr/bin/env node
import { runPairedTasks, runSmokePair } from "./smoke-pair.mjs";
import { localUiBrowserPrerequisite } from "./local-ui-browser.mjs";
import { forwardRestartTimings } from "./restart-timings.mjs";
import { assertLocalUiParentCleanupSafe } from './local-ui-lifecycle.mjs';
import { runLocalUiSmoke } from './local-ui-smoke.mjs';
import { runLocalMcpSmoke } from './local-mcp-smoke.mjs';
import { createCpuMonitor, measureWrites, reportCpuModel, reportNextBuild } from './build-diagnostics.mjs';
import { webBuildEnvironment } from './build-next.mjs';
import { createPackagingOperationTimer, createPackagingProbeTimer, createPackagingProgressReporter } from './packaging-progress.mjs';
import { recordWorkerTime } from './digest-worker.mjs';

import assert from "node:assert/strict";
import {
  assertNoSharedRegularFiles, copyPayloadInWorker, normalizedRelative, pathIsWithin, prepareRemovalInWorker,
  sha256, sealInWorker, verificationBatch, verifyTreeInWorker,
} from "./packaging-tree.mjs";
import { execFile, spawn } from "node:child_process";
import {
  generateKeyPairSync,
  randomBytes,
} from "node:crypto";
import { createWriteStream } from "node:fs";
import {
  access,
  chmod,
  copyFile,
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import http, { createServer } from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

import {
  assertCallerIntegrity,
  assertCompletedResourceLifecycle,
  buildIsolatedGateEnvironment,
  buildIsolatedGitEnvironment,
  captureCallerIntegrity,
  cloneCorepackCache,
  cloneDependencyTrees,
  combineFailures,
  copyWorkspaceFiles,
  createResourceLifecycleJournal,
  createSignalAbortController,
  createStreamingRedactor,
  hasLiveProcessGroupMembers,
  isLoopbackAddress,
  isProcessLive,
  prepareOwnedTemporaryDirectory,
  readPrivateRegularJson,
  redactSecrets,
  resourceLifecycleDynamicValues,
  runCommand,
  writeSanitizedResourceLifecycleJson,
  writeSanitizedJson,
} from "./gate-runner.mjs";
import { EXPECTED_PNPM_VERSION } from "../check-toolchain.mjs";
import {
  createIsolatedTestDatabase,
  dropIsolatedTestDatabase,
  prepareTestAdministration,
} from "./test-database.mjs";
import { runLocalIdentitySmoke } from "./local-identity-smoke.mjs";
import { runLocalDatabaseSmoke } from "./local-database-smoke.mjs";
import { runLocalModelSmoke } from "./local-model-smoke.mjs";
import {
  assertCatalogState,
  createSignedTestToken,
  createTlsFixture,
  fetchJson,
  graphql,
  mcpPost,
  startJwksFixture,
} from "./restart-smoke.mjs";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const defaultRepositoryRoot = path.resolve(scriptDirectory, "../..");
const execFileAsync = promisify(execFile);
const backendEntrypointRelative = "dist/main.js";
const localIdentityEntrypointRelative = "dist/local-identity-postgres-reference.js";
const localDatabaseEntrypointRelative = "dist/local-identity.js";
const localMcpEntrypointRelative = "dist/local-mcp.js";
const expectedCatalogCount = 19;
const packagingAudience = "urn:context-router:packaging-smoke";
const aggregateGateWorkspaceMarkerRelativePath = path.join(
  ".git",
  "lmbg-workspace-owner.json",
);

export const BACKEND_DEPLOY_ARGV_PREFIX = Object.freeze([
  "pnpm",
  "--offline",
  "--filter",
  "backend",
  "deploy",
  "--prod",
]);
export const PACKAGED_SMOKE_PHASE_TIMEOUT_MS = 1_500_000;
export const PACKAGED_SMOKE_TERMINATION_GRACE_MS = 180_000;

function validateAbsoluteDirectory(value, label) {
  if (!path.isAbsolute(value)) {
    throw new Error(`${label} must be an absolute path`);
  }
  return path.resolve(value);
}

export function buildBackendDeployArgv(stageBackendRoot) {
  return [
    ...BACKEND_DEPLOY_ARGV_PREFIX,
    validateAbsoluteDirectory(stageBackendRoot, "backend deploy target"),
  ];
}

export function buildLocalUiDeployArgv(stageLocalUi) {
  return ['pnpm', '--offline', '--filter', 'web', 'deploy', '--prod',
    validateAbsoluteDirectory(stageLocalUi, 'local UI deploy target')];
}

export function buildPackagedNodeArgv(entrypoint) {
  return [
    "--no-global-search-paths",
    validateAbsoluteDirectory(entrypoint, "staged Node entrypoint"),
  ];
}

export const PACKAGING_CHILD_COMMAND_IDS = Object.freeze([
  "source-clone",
  "source-read-tree",
  "prisma-generate",
  "web-prebuild",
  "chromium-install",
  "backend-build",
  "web-build",
  "backend-deploy",
  "local-ui-deploy",
  "database-migrate",
  "database-seed",
]);

export function approvedPackagingChildArgv(
  id,
  { repositoryRoot, sourceRoot, stageBackend, stageLocalUi, yieldToWeb } = {},
) {
  switch (id) {
    case "source-clone":
      return [
        "git",
        "-c",
        "core.hooksPath=/dev/null",
        "clone",
        "--quiet",
        "--no-local",
        "--no-hardlinks",
        "--no-checkout",
        validateAbsoluteDirectory(repositoryRoot, "source repository"),
        validateAbsoluteDirectory(sourceRoot, "disposable source root"),
      ];
    case "source-read-tree":
      return ["git", "read-tree", "HEAD"];
    case "prisma-generate":
      return ["pnpm", "--filter", "backend", "prisma:generate"];
    case "web-prebuild":
      return ["pnpm", "--filter", "web", "run", "prebuild"];
    case "chromium-install":
      return ["/usr/bin/nice", "-n", "10", process.execPath, "scripts/local-migration/ci-install-chromium.mjs", "smoke"];
    case "backend-build":
      if (yieldToWeb === true) return ["/usr/bin/nice", "-n", "5", "pnpm", "--filter", "backend", "build"];
      return ["pnpm", "--filter", "backend", "build"];
    case "web-build":
      return ["pnpm", "--filter", "web", "exec", "node", "../../scripts/local-migration/build-next.mjs"];
    case "backend-deploy":
      return buildBackendDeployArgv(stageBackend);
    case "local-ui-deploy":
      return buildLocalUiDeployArgv(stageLocalUi);
    case "database-migrate":
      return [
        "pnpm",
        "--filter",
        "backend",
        "exec",
        "prisma",
        "migrate",
        "deploy",
      ];
    case "database-seed":
      return [
        "pnpm",
        "--filter",
        "backend",
        "exec",
        "ts-node",
        "prisma/seed-catalog-smoke.ts",
      ];
    default:
      throw new Error(`unapproved packaging child command id: ${id}`);
  }
}

export function assertApprovedPackagingChildCommand(id, argv, context) {
  const expected = approvedPackagingChildArgv(id, context);
  if (
    !Array.isArray(argv) ||
    argv.length !== expected.length ||
    argv.some((value, index) => value !== expected[index])
  ) {
    throw new Error(`packaging child command ${id} does not match its allowlist`);
  }
  return argv;
}

export function deriveStandaloneLayout({ repositoryRoot, webRoot, stageRoot }) {
  const repository = validateAbsoluteDirectory(repositoryRoot, "repository root");
  const web = validateAbsoluteDirectory(webRoot, "web root");
  const stage = validateAbsoluteDirectory(stageRoot, "stage root");
  const appRelativePath = normalizedRelative(repository, web);
  if (appRelativePath !== "apps/web") {
    throw new Error(
      `Next outputFileTracingRoot must derive apps/web, received ${appRelativePath}`,
    );
  }
  const stagedWebRoot = path.join(stage, "web");
  const stagedAppRoot = path.join(stagedWebRoot, ...appRelativePath.split("/"));
  return {
    appRelativePath,
    standaloneRoot: path.join(web, ".next", "standalone"),
    stagedWebRoot,
    stagedAppRoot,
    serverEntrypoint: path.join(stagedAppRoot, "server.js"),
  };
}

export { assertNoSharedRegularFiles };

export async function assertNoStageAncestorNodeModules(
  stageBackend,
  privateRoot,
) {
  const canonicalStageBackend = await realpath(stageBackend);
  const canonicalPrivateRoot = await realpath(privateRoot);
  let current = path.dirname(canonicalStageBackend);
  let foundPrivateRoot = false;
  while (true) {
    const candidate = path.join(current, "node_modules");
    const info = await lstat(candidate).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    assert.equal(info, null, `stage ancestor owns node_modules: ${current}`);
    if (current === canonicalPrivateRoot) foundPrivateRoot = true;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  assert.equal(foundPrivateRoot, true, "private root must be a stage ancestor");
}

// Only cache the expected side of an owned, worker-cloned seal. Freezing a
// Date or another object with internal state would not make it immutable.
const expectedManifests = new WeakMap();
function freezeSeal(value) {
  if (value === null || typeof value !== "object") return true;
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) return false;
  if (!Object.values(value).every(freezeSeal)) return false;
  Object.freeze(value);
  return true;
}

export async function sealAndDescribeStage(stageRoot, metadata, recordWorker) {
  const sealed = await sealInWorker(validateAbsoluteDirectory(stageRoot, "stage root"), metadata, recordWorker);
  if (freezeSeal(sealed)) {
    // Reconstruct the publisher's exact format from the frozen object. Never
    // retain a disk read or expose this buffer to a reader or worker.
    expectedManifests.set(sealed, Buffer.from(JSON.stringify(sealed.manifest, null, 2) + "\n"));
  }
  return sealed;
}

export async function verifySealedStage(stageRoot, expected, recordWorker, createWorker) {
  const stage = validateAbsoluteDirectory(stageRoot, "stage root");
  return verifyStageContents(expected,
    () => readFile(path.join(stage, "manifest.json")),
    () => verifyTreeInWorker(stage, recordWorker, undefined, createWorker), recordWorker);
}

// The tree digest independently covers manifest.json as well. Always drain the
// worker before reporting a manifest failure or allowing cleanup to start.
export async function verifyStageContents(expected, readManifest, scanTree, recordWorker) {
  let manifestDone, treeDone;
  const [manifest, tree] = await Promise.allSettled([
    (async () => {
      const start = performance.now();
      const bytes = await readManifest();
      const read = performance.now();
      const parsed = JSON.parse(bytes.toString("utf8"));
      const parse = performance.now();
      const digest = sha256(bytes);
      const hash = performance.now();
      const canonical = expectedManifests.get(expected);
      const matches = canonical ? bytes.equals(canonical)
        : JSON.stringify(parsed) === JSON.stringify(expected.manifest);
      const compare = performance.now();
      recordWorkerTime(recordWorker, "manifestReadMs", read - start);
      recordWorkerTime(recordWorker, "manifestParseMs", parse - read);
      recordWorkerTime(recordWorker, "manifestHashMs", hash - parse);
      recordWorkerTime(recordWorker, "manifestCompareMs", compare - hash);
      return digest === expected.manifestSha256 && matches;
    })().finally(() => { manifestDone = performance.now(); }),
    Promise.resolve().then(scanTree).finally(() => { treeDone = performance.now(); }),
  ]);
  // Only the time after the first branch settles is exclusive to the other.
  recordWorkerTime(recordWorker, "treeWaitMs", Math.max(0, treeDone - manifestDone));
  recordWorkerTime(recordWorker, "manifestWaitMs", Math.max(0, manifestDone - treeDone));
  if (manifest.status === "rejected") throw manifest.reason;
  if (tree.status === "rejected") throw tree.reason;
  if (!manifest.value || tree.value !== expected.stageTreeSha256) {
    throw new Error("stage integrity changed after sealing");
  }
  return expected;
}

function assertLoopbackOrigin(raw, label) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${label} must be an HTTP loopback origin`);
  }
  if (
    parsed.protocol !== "http:" ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== "/" ||
    parsed.search ||
    parsed.hash ||
    !isLoopbackAddress(parsed.hostname)
  ) {
    throw new Error(`${label} must be an HTTP loopback origin`);
  }
  return parsed.origin;
}

export function buildPackagedRuntimeEnvironment(
  sourceEnvironment,
  {
    home,
    temp,
    proxyOrigin,
    webOrigin,
    databaseUrl,
    auth,
    explicitMcpResource = false,
    explicitMcpAllowedOrigins = false,
    port = 0,
  },
) {
  const homeRoot = validateAbsoluteDirectory(home, "runtime HOME");
  const tempRoot = validateAbsoluteDirectory(temp, "runtime temp root");
  const proxy = assertLoopbackOrigin(proxyOrigin, "proxy origin");
  const web = assertLoopbackOrigin(webOrigin, "web origin");
  for (const key of [
    "domain",
    "issuer",
    "audience",
    "clientId",
    "clientSecret",
    "sessionSecret",
    "caCertificate",
  ]) {
    if (typeof auth?.[key] !== "string" || !auth[key]) {
      throw new Error(`synthetic auth ${key} is required`);
    }
  }
  const passThrough = ["PATH", "LANG", "LC_ALL"];
  const environment = Object.fromEntries(
    passThrough.flatMap((key) =>
      sourceEnvironment[key] === undefined ? [] : [[key, sourceEnvironment[key]]],
    ),
  );
  Object.assign(environment, {
    NODE_ENV: "production",
    HOME: homeRoot,
    TMPDIR: tempRoot,
    TMP: tempRoot,
    TEMP: tempRoot,
    XDG_CONFIG_HOME: path.join(homeRoot, ".config"),
    XDG_CACHE_HOME: path.join(homeRoot, ".cache"),
    XDG_DATA_HOME: path.join(homeRoot, ".local", "share"),
    XDG_STATE_HOME: path.join(homeRoot, ".local", "state"),
    NEXT_TELEMETRY_DISABLED: "1",
    PRISMA_HIDE_UPDATE_MESSAGE: "1",
    COREPACK_DEFAULT_TO_LATEST: "0",
    COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
    COREPACK_ENABLE_NETWORK: "0",
    DO_NOT_TRACK: "1",
    NO_COLOR: "1",
    PORT: String(port),
    APP_HOST: "127.0.0.1",
    APP_BASE_URL: web,
    CORS_ORIGIN: web,
    MCP_SERVER_URL: proxy,
    MCP_HTTP_ENABLED: "true",
    MCP_HTTP_REQUIRE_AUTH: "true",
    MCP_STDIO_ENABLED: "false",
    MCP_TOOLS_PREFERENCES_ENABLED: "true",
    MCP_RESOURCES_SCHEMA_ENABLED: "true",
    DATABASE_URL: databaseUrl,
    AUTH0_DOMAIN: auth.domain,
    AUTH0_ISSUER: auth.issuer,
    AUTH0_AUDIENCE: auth.audience,
    AUTH0_CLIENT_ID: auth.clientId,
    AUTH0_CLIENT_SECRET: auth.clientSecret,
    AUTH0_SECRET: auth.sessionSecret,
    AUTH0_MCP_CLAUDE_CLIENT_ID: auth.clientId,
    AUTH0_MCP_CODEX_CLIENT_ID: `${auth.clientId}-codex`,
    AUTH0_MCP_FALLBACK_CLIENT_ID: `${auth.clientId}-fallback`,
    AUTH0_MCP_PUBLIC_CLIENT_ID: `${auth.clientId}-fallback`,
    GRAPHQL_PLAYGROUND: "false",
    GRAPHQL_DEBUG: "false",
    GCP_PROJECT_ID: "packaging-smoke-deny-provider",
    GOOGLE_CLOUD_PROJECT: "packaging-smoke-deny-provider",
    VERTEX_REGION: "us-central1",
    VERTEX_MODEL_ID: "packaging-smoke-no-live-model",
    METADATA_SERVER_DETECTION: "none",
    DOC_UPLOAD_MAX_BYTES: "10485760",
    DOC_UPLOAD_MAX_SUGGESTIONS: "25",
    NODE_EXTRA_CA_CERTS: validateAbsoluteDirectory(
      auth.caCertificate,
      "synthetic CA certificate",
    ),
  });
  if (explicitMcpResource) environment.MCP_RESOURCE = `${proxy}/mcp`;
  if (explicitMcpAllowedOrigins) environment.MCP_HTTP_ALLOWED_ORIGINS = web;
  return environment;
}

const backendReadyType = "context-router.backend.ready";

export function parseBackendReadinessLine(line) {
  let value;
  try {
    value = JSON.parse(String(line));
  } catch {
    return null;
  }
  if (value?.type !== backendReadyType) return null;
  if (
    value.version !== 1 ||
    !isLoopbackAddress(value.address) ||
    !Number.isInteger(value.port) ||
    value.port < 1 ||
    value.port > 65_535
  ) {
    throw new Error("backend readiness record must name a valid loopback address and port");
  }
  return { address: value.address, port: value.port };
}

async function closeServer(server, sockets) {
  for (const socket of sockets) socket.destroy();
  if (!server.listening) return;
  let timer;
  try {
    await Promise.race([
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("loopback server cleanup timed out")),
          5_000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function trackOwnedSocket(sockets, socket) {
  sockets.add(socket);
  socket.once("close", () => sockets.delete(socket));
  // Owned listeners can observe an expected reset when a probe or a staged
  // generation closes. Always consume the transport-level socket error; the
  // request-level owner remains responsible for the observable outcome.
  socket.on("error", () => {});
}

export async function createStableLoopbackProxy() {
  let target = null;
  const sockets = new Set();
  const upstreamSockets = new Set();
  const upstreamRequests = new Set();
  const server = createServer((request, response) => {
    if (!target) {
      response.statusCode = 503;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ error: "Backend unavailable" }));
      return;
    }
    if (!request.url?.startsWith("/") || request.url.startsWith("//")) {
      response.statusCode = 400;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ error: "Invalid proxy request target" }));
      return;
    }
    const targetUrl = new URL(target);
    const upstreamUrl = new URL(request.url, targetUrl);
    if (upstreamUrl.origin !== targetUrl.origin) {
      response.statusCode = 400;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ error: "Invalid proxy request target" }));
      return;
    }
    const upstream = http.request(
      upstreamUrl,
      {
        method: request.method,
        headers: { ...request.headers, host: new URL(target).host },
      },
      (upstreamResponse) => {
        upstreamResponse.once("error", () => response.destroy());
        response.writeHead(
          upstreamResponse.statusCode ?? 502,
          upstreamResponse.headers,
        );
        upstreamResponse.pipe(response);
      },
    );
    upstreamRequests.add(upstream);
    upstream.once("close", () => upstreamRequests.delete(upstream));
    upstream.on("socket", (socket) => {
      trackOwnedSocket(upstreamSockets, socket);
    });
    upstream.once("error", () => {
      if (response.headersSent) response.destroy();
      else {
        response.statusCode = 502;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ error: "Backend unavailable" }));
      }
    });
    request.pipe(upstream);
    request.once("error", () => upstream.destroy());
    response.once("error", () => upstream.destroy());
  });
  server.on("connection", (socket) => {
    trackOwnedSocket(sockets, socket);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    port: address.port,
    setTarget(origin) {
      target = assertLoopbackOrigin(origin, "proxy target");
    },
    clearTarget() {
      target = null;
    },
    async close() {
      target = null;
      for (const request of upstreamRequests) request.destroy();
      for (const socket of upstreamSockets) socket.destroy();
      await closeServer(server, sockets);
    },
  };
}

export function enumerateNonLoopbackProbeTargets(
  interfaces = os.networkInterfaces(),
) {
  const targets = [];
  for (const [interfaceName, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.internal || isLoopbackAddress(entry.address)) continue;
      const family =
        entry.family === "IPv6" || entry.family === 6
          ? 6
          : entry.family === "IPv4" || entry.family === 4
            ? 4
            : net.isIP(String(entry.address).split("%")[0]);
      if (!family) {
        throw new Error(`unprobeable network address on ${interfaceName}`);
      }
      targets.push({
        interface: interfaceName,
        address: entry.address,
        family,
        scopeid: entry.scopeid ?? null,
      });
    }
  }
  targets.sort((left, right) =>
    `${left.interface}\0${left.family}\0${left.address}`.localeCompare(
      `${right.interface}\0${right.family}\0${right.address}`,
    ),
  );
  if (!targets.length) {
    throw new Error("no non-loopback addresses were available for isolation evidence");
  }
  return targets;
}

export function classifyNegativeProbe({ connected = false, timedOut = false, errorCode } = {}) {
  if (connected) return "reachable";
  if (timedOut) return "inconclusive";
  if (
    new Set([
      "ECONNREFUSED",
      "EHOSTUNREACH",
      "ENETUNREACH",
      "ENETDOWN",
      "EHOSTDOWN",
      "EADDRNOTAVAIL",
    ]).has(errorCode)
  ) {
    return "unreachable";
  }
  return "inconclusive";
}

export function formatNetworkProbeHost(target) {
  if (
    target.family === 6 &&
    !String(target.address).includes("%") &&
    String(target.address).toLowerCase().startsWith("fe80:")
  ) {
    return `${target.address}%${target.interface}`;
  }
  return target.address;
}

function canaryRepresentations(canary) {
  const value = String(canary);
  return [...new Set([
    value,
    encodeURIComponent(value),
    Buffer.from(value).toString("base64"),
    Buffer.from(value).toString("base64url"),
  ])].filter(Boolean);
}

export function assertNoCanaryLeak(values, canaries) {
  const combined = values.map((value) => String(value ?? "")).join("\n");
  for (const canary of canaries) {
    for (const representation of canaryRepresentations(canary)) {
      if (combined.includes(representation)) {
        throw new Error("sanitized evidence contains a canary representation");
      }
    }
  }
}

export function createSanitizedPackagingError(error, canaries) {
  const sanitized = new Error(
    redactSecrets(error?.message ?? error, expandedCanaries(canaries)),
  );
  sanitized.exitCode = error?.exitCode ?? 1;
  return sanitized;
}

export function assertCompletedLifecycle(state) {
  return assertCompletedResourceLifecycle(state);
}

function throwIfAborted(signal, message = "packaging smoke aborted") {
  if (signal?.aborted) throw signal.reason ?? new Error(message);
}

async function gitOutput(
  repositoryRoot,
  args,
  { encoding = "utf8", signal, environment } = {},
) {
  throwIfAborted(signal);
  const result = await execFileAsync("git", args, {
    cwd: repositoryRoot,
    encoding,
    maxBuffer: 64 * 1024 * 1024,
    signal,
    env: environment,
  });
  return result.stdout;
}

async function listPresentWorkspaceFiles(
  repositoryRoot,
  signal,
  environment,
) {
  const [presentBuffer, deletedBuffer] = await Promise.all([
    gitOutput(
      repositoryRoot,
      ["ls-files", "-co", "--exclude-standard", "-z"],
      { encoding: "buffer", signal, environment },
    ),
    gitOutput(repositoryRoot, ["ls-files", "--deleted", "-z"], {
      encoding: "buffer",
      signal,
      environment,
    }),
  ]);
  const deleted = new Set(
    deletedBuffer.toString("utf8").split("\0").filter(Boolean),
  );
  return presentBuffer
    .toString("utf8")
    .split("\0")
    .filter(Boolean)
    .filter((entry) => !deleted.has(entry))
    .filter((entry) => {
      const parts = entry.split("/");
      return !parts.some((part) => part === ".git" || part === "node_modules");
    });
}

async function callerStatus(repositoryRoot, signal, environment) {
  return gitOutput(
    repositoryRoot,
    ["status", "--porcelain=v2", "-z", "--untracked-files=all"],
    { encoding: "buffer", signal, environment },
  );
}

async function readObservedPnpmStore(repositoryRoot) {
  const modules = await readFile(
    path.join(repositoryRoot, "node_modules", ".modules.yaml"),
    "utf8",
  );
  const store = modules.match(/^storeDir:\s*(.+)$/m)?.[1]?.trim();
  if (!store || !path.isAbsolute(store)) {
    throw new Error("installed pnpm metadata must identify an absolute offline store");
  }
  const info = await stat(store);
  if (!info.isDirectory()) throw new Error("observed pnpm store is not a directory");
  return await realpath(store);
}

async function collectPackagingProtectedRoots(repositoryRoot, storeRoot) {
  const candidates = [
    repositoryRoot,
    storeRoot,
    path.join(repositoryRoot, "node_modules"),
    path.join(repositoryRoot, "apps/backend/node_modules"),
    path.join(repositoryRoot, "apps/web/node_modules"),
    path.join(repositoryRoot, "apps/local-orchestrator/node_modules"),
  ];
  const roots = [];
  for (const candidate of candidates) {
    const info = await lstat(candidate).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info) continue;
    roots.push(await realpath(candidate));
  }
  return [...new Set(roots)];
}

async function assertGeneratedPathOutsideProtectedRoots(
  candidate,
  protectedRoots,
  label,
) {
  for (const protectedRoot of protectedRoots) {
    const canonicalProtected = await realpath(protectedRoot);
    if (pathIsWithin(canonicalProtected, candidate)) {
      throw new Error(
        `${label} must be outside repository, dependency, and store roots`,
      );
    }
  }
}

export async function removeOwnedTree(directory, identity) {
  if (!directory) return;
  const before = identity ?? await lstat(directory).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!before) return;
  await prepareRemovalInWorker(directory, before);
  const after = await lstat(directory);
  if (!after.isDirectory() || before.dev !== after.dev || before.ino !== after.ino) {
    throw new Error("cleanup directory changed identity");
  }
  await rm(directory, { recursive: true, force: true });
}

export async function removePackagingPrivateRootAfterCleanup(ownership, state) {
  assertLocalUiParentCleanupSafe(state);
  const identity = await lstat(ownership.directory);
  await assertPackagingPrivateRootOwnership(ownership);
  await removeOwnedTree(ownership.directory, identity);
}

async function removeFreshDirectoryAllocation(directory, identity) {
  const info = await lstat(directory).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!info) return;
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    info.dev !== identity.dev ||
    info.ino !== identity.ino
  ) {
    throw new Error("fresh directory allocation changed identity before rollback");
  }
  await removeOwnedTree(directory, identity);
}

export async function preparePackagingDiagnosticsDirectory(
  requestedPath,
  {
    protectedRoots = [],
    setPrivateMode = (directory) => chmod(directory, 0o700),
    writeMarker = writeSanitizedJson,
  } = {},
) {
  let directory;
  const removeOnSuccess = !requestedPath;
  if (requestedPath) {
    if (!path.isAbsolute(requestedPath)) {
      throw new Error("packaging diagnostics path must be absolute");
    }
    const existing = await lstat(requestedPath).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (existing) {
      throw new Error(
        "packaging diagnostics path must be a new directory owned by this run",
      );
    }
    const requestedParent = await realpath(path.dirname(requestedPath));
    const canonicalRequested = path.join(
      requestedParent,
      path.basename(requestedPath),
    );
    await assertGeneratedPathOutsideProtectedRoots(
      canonicalRequested,
      protectedRoots,
      "packaging diagnostics path",
    );
    await mkdir(canonicalRequested, { mode: 0o700 });
    directory = canonicalRequested;
  } else {
    const temporaryRoot = await realpath(os.tmpdir());
    const prefix = path.join(
      temporaryRoot,
      "context-router-packaging-diagnostics-",
    );
    await assertGeneratedPathOutsideProtectedRoots(
      prefix,
      protectedRoots,
      "packaging diagnostics root",
    );
    directory = await mkdtemp(prefix);
  }
  const allocated = await lstat(directory);
  const allocationIdentity = { dev: allocated.dev, ino: allocated.ino };
  try {
    await setPrivateMode(directory);
    const directoryReal = await realpath(directory);
    const nonce = randomBytes(24).toString("hex");
    const markerPath = path.join(directoryReal, ".packaging-smoke-owner.json");
    await writeMarker(markerPath, {
      schemaVersion: 1,
      directory: directoryReal,
      nonce,
    });
    return {
      directory: directoryReal,
      markerPath,
      nonce,
      removeOnSuccess,
    };
  } catch (error) {
    const rollbackErrors = [];
    try {
      await removeFreshDirectoryAllocation(directory, allocationIdentity);
    } catch (rollbackError) {
      rollbackErrors.push(rollbackError);
    }
    throw combineFailures(error, rollbackErrors, "packaging diagnostics allocation");
  }
}

export async function createPackagingPrivateRoot(
  prefix,
  onPrivateRoot,
  { protectedRoots = [] } = {},
) {
  const canonicalParent = await realpath(path.dirname(prefix));
  const canonicalPrefix = path.join(canonicalParent, path.basename(prefix));
  await assertGeneratedPathOutsideProtectedRoots(
    canonicalPrefix,
    protectedRoots,
    "packaging private root",
  );
  const nonce = randomBytes(24).toString("hex");
  const directory = await mkdtemp(canonicalPrefix);
  const allocatedDirectory = path.resolve(directory);
  const allocated = await lstat(allocatedDirectory);
  const allocationIdentity = { dev: allocated.dev, ino: allocated.ino };
  const markerPath = path.join(
    allocatedDirectory,
    ".packaging-private-root-owner.json",
  );
  const ownership = {
    directory: allocatedDirectory,
    markerPath,
    nonce,
  };
  try {
    // Persist the exact recovery identity before any further filesystem work can
    // fail. The marker is intentionally written only after this handoff.
    await onPrivateRoot(ownership);
    await chmod(directory, 0o700);
    const canonicalDirectory = await realpath(directory);
    if (canonicalDirectory !== allocatedDirectory) {
      throw new Error("packaging private root changed identity after allocation");
    }
    await assertGeneratedPathOutsideProtectedRoots(
      canonicalDirectory,
      protectedRoots,
      "packaging private root",
    );
    await writeSanitizedJson(markerPath, {
      schemaVersion: 1,
      directory: canonicalDirectory,
      nonce,
    });
    return ownership;
  } catch (error) {
    const rollbackErrors = [];
    try {
      await removeFreshDirectoryAllocation(
        allocatedDirectory,
        allocationIdentity,
      );
    } catch (rollbackError) {
      rollbackErrors.push(rollbackError);
    }
    const combined = combineFailures(
      error,
      rollbackErrors,
      "packaging private-root allocation",
    );
    if (!rollbackErrors.length) {
      combined.allocationRolledBack = true;
      combined.ownership = ownership;
    }
    throw combined;
  }
}

export async function assertPackagingPrivateRootOwnership(ownership) {
  if (!ownership?.directory || !ownership.markerPath || !ownership.nonce) {
    throw new Error("packaging private-root ownership is incomplete");
  }
  const [directoryInfo, markerInfo] = await Promise.all([
    lstat(ownership.directory),
    lstat(ownership.markerPath),
  ]);
  if (
    !directoryInfo.isDirectory() ||
    directoryInfo.isSymbolicLink() ||
    !markerInfo.isFile() ||
    markerInfo.isSymbolicLink() ||
    (await realpath(ownership.directory)) !== ownership.directory
  ) {
    throw new Error("packaging private-root ownership path is invalid");
  }
  const marker = JSON.parse(await readFile(ownership.markerPath, "utf8"));
  if (
    marker.schemaVersion !== 1 ||
    marker.directory !== ownership.directory ||
    marker.nonce !== ownership.nonce
  ) {
    throw new Error("packaging private-root ownership marker did not verify");
  }
  return ownership.directory;
}

export async function assertPackagingDiagnosticsOwnership(ownership) {
  const directoryInfo = await lstat(ownership.directory);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
    throw new Error("packaging diagnostics ownership directory is invalid");
  }
  if ((await realpath(ownership.directory)) !== ownership.directory) {
    throw new Error("packaging diagnostics ownership directory changed identity");
  }
  const markerInfo = await lstat(ownership.markerPath);
  if (!markerInfo.isFile() || markerInfo.isSymbolicLink()) {
    throw new Error("packaging diagnostics ownership marker is invalid");
  }
  const marker = JSON.parse(await readFile(ownership.markerPath, "utf8"));
  if (
    marker.schemaVersion !== 1 ||
    marker.directory !== ownership.directory ||
    marker.nonce !== ownership.nonce
  ) {
    throw new Error("packaging diagnostics ownership marker did not verify");
  }
  return ownership.directory;
}

async function ensurePrivateTree(root) {
  const rootReal = await realpath(root);
  async function visit(candidate) {
    const info = await lstat(candidate);
    if (info.isSymbolicLink()) {
      throw new Error(`mutable private tree contains a symlink: ${candidate}`);
    }
    if (info.isDirectory()) {
      await chmod(candidate, 0o700);
      for (const name of await readdir(candidate)) await visit(path.join(candidate, name));
      return;
    }
    if (info.isFile()) {
      await chmod(candidate, 0o600);
      return;
    }
    throw new Error(`mutable private tree contains an unsupported entry: ${candidate}`);
  }
  await visit(rootReal);
}

async function assertPrivateTree(root) {
  if (process.platform === "win32") return;
  async function visit(candidate) {
    const info = await lstat(candidate);
    if (info.isDirectory()) {
      assert.equal(info.mode & 0o777, 0o700, `${candidate} must use mode 0700`);
      for (const name of await readdir(candidate)) await visit(path.join(candidate, name));
    } else if (info.isFile()) {
      assert.equal(info.mode & 0o777, 0o600, `${candidate} must use mode 0600`);
    } else if (!info.isSymbolicLink()) {
      throw new Error(`unsupported private entry: ${candidate}`);
    }
  }
  await visit(root);
}

export async function verifyGateWorkspaceOwnership(repositoryRoot, environment) {
  const values = [
    environment.MIGRATION_PACKAGING_GATE_WORKSPACE,
    environment.MIGRATION_PACKAGING_GATE_OWNERSHIP_MARKER,
    environment.MIGRATION_PACKAGING_GATE_OWNERSHIP_FILE,
    environment.MIGRATION_PACKAGING_COREPACK_HOME,
  ];
  if (values.every((value) => value === undefined)) return null;
  if (values.some((value) => typeof value !== "string" || !value)) {
    throw new Error("aggregate-gate packaging ownership variables must be supplied together");
  }
  const [workspace, marker, markerPath, corepackHome] = values;
  if (!/^[a-f0-9]{48}$/.test(marker)) {
    throw new Error("aggregate-gate packaging ownership marker is invalid");
  }
  const workspaceReal = await realpath(workspace);
  if (workspaceReal !== (await realpath(repositoryRoot))) {
    throw new Error("aggregate-gate packaging workspace does not match the launch workspace");
  }
  if (!path.isAbsolute(markerPath) || !path.isAbsolute(corepackHome)) {
    throw new Error("aggregate-gate packaging ownership paths must be absolute");
  }
  let record;
  let canonicalMarkerPath;
  try {
    [{ value: record }, canonicalMarkerPath] = await Promise.all([
      readPrivateRegularJson(markerPath),
      realpath(markerPath),
    ]);
  } catch {
    throw new Error(
      "aggregate-gate packaging ownership file must be a private regular JSON file",
    );
  }
  const expectedWorkspaceMarkerPath = path.join(
    workspaceReal,
    aggregateGateWorkspaceMarkerRelativePath,
  );
  if (
    canonicalMarkerPath !== markerPath ||
    !record ||
    typeof record !== "object" ||
    Array.isArray(record) ||
    record.schemaVersion !== 1 ||
    record.ownershipMarker !== marker ||
    record.workspace !== workspaceReal ||
    record.ownershipMarkerPath !== markerPath ||
    record.workspaceMarkerPath !== expectedWorkspaceMarkerPath ||
    typeof record.device !== "string" ||
    !record.device ||
    typeof record.inode !== "string" ||
    !record.inode
  ) {
    throw new Error("aggregate-gate packaging ownership record did not verify");
  }
  let workspaceInfo;
  let canonicalWorkspaceMarker;
  let workspaceMarker;
  try {
    [
      workspaceInfo,
      canonicalWorkspaceMarker,
      { value: workspaceMarker },
    ] = await Promise.all([
      lstat(workspaceReal),
      realpath(expectedWorkspaceMarkerPath),
      readPrivateRegularJson(expectedWorkspaceMarkerPath),
    ]);
  } catch {
    throw new Error("aggregate-gate packaging workspace ownership did not verify");
  }
  if (
    !workspaceInfo.isDirectory() ||
    workspaceInfo.isSymbolicLink() ||
    String(workspaceInfo.dev) !== record.device ||
    String(workspaceInfo.ino) !== record.inode ||
    canonicalWorkspaceMarker !== expectedWorkspaceMarkerPath ||
    !workspaceMarker ||
    typeof workspaceMarker !== "object" ||
    Array.isArray(workspaceMarker) ||
    workspaceMarker.schemaVersion !== 1 ||
    workspaceMarker.workspace !== workspaceReal ||
    workspaceMarker.ownershipMarker !== marker ||
    workspaceMarker.device !== record.device ||
    workspaceMarker.inode !== record.inode
  ) {
    throw new Error("aggregate-gate packaging workspace ownership did not verify");
  }
  const corepackReal = await realpath(corepackHome);
  if (!(await stat(corepackReal)).isDirectory()) {
    throw new Error("aggregate-gate Corepack home is not a directory");
  }
  return { workspace: workspaceReal, marker, markerPath, corepackHome: corepackReal };
}

export function directCallerIntegrityPaths({
  repositoryRoot,
  presentFiles,
  storeRoot,
  sourceCorepack,
}) {
  return [...new Set([
    ...presentFiles.map((entry) => path.join(repositoryRoot, entry)),
    path.join(repositoryRoot, "node_modules"),
    path.join(repositoryRoot, "apps/backend/node_modules"),
    path.join(repositoryRoot, "apps/web/node_modules"),
    path.join(repositoryRoot, "apps/local-orchestrator/node_modules"),
    path.join(repositoryRoot, "apps/backend/dist"),
    path.join(repositoryRoot, "apps/web/.next"),
    path.join(repositoryRoot, "apps/backend/src/generated/prisma"),
    path.join(repositoryRoot, "apps/web/lib/generated"),
    storeRoot,
    sourceCorepack,
  ])];
}

export async function createPackagingExecutionRoot({ diagnostics, onPrivateRoot, protectedRoots = [] }) {
  // Recovery payloads may contain credentials, binary files and source hardlinks.
  // Keep them outside the tree that diagnostic finalization sanitizes/chmods.
  return createPackagingPrivateRoot(
    path.join(os.tmpdir(), "context-router-packaging-smoke-"),
    onPrivateRoot,
    { protectedRoots: [...protectedRoots, diagnostics] },
  );
}

// The optional CI filesystem holds only the disposable build and stage.
// The runtime, secrets, diagnostics and their recovery records stay on disk.
export async function allocatePackagingScratch(parent, journal, protectedRoots) {
  await journal.acquiring({
    id: "build-root", type: "packaging-build-root", owned: true, identity: {},
    recovery: "Check the recorded marker and nonce before removing the packaging build root.",
  });
  try {
    return await createPackagingPrivateRoot(path.join(parent, "build-"), async ownership => {
      await journal.acquired("build-root", { identity: {
        path: ownership.directory, markerPath: ownership.markerPath, nonce: ownership.nonce,
      } });
    }, { protectedRoots });
  } catch (error) {
    const status = error.allocationRolledBack ? "removed" : "failed";
    try { await journal.cleanupFinished("build-root", { status, error }); }
    catch (journalError) { throw combineFailures(error, [journalError], "build root rollback"); }
    throw error;
  }
}

export async function removePackagingRoots(primary, scratch, journal) {
  if (scratch) {
    await assertPackagingPrivateRootOwnership(primary);
    await removePackagingPrivateRootAfterCleanup(scratch, journal.state);
    await journal.cleanupFinished("build-root");
  }
  await removePackagingPrivateRootAfterCleanup(primary, journal.state);
}

async function prepareExecutionContext({
  repositoryRoot,
  environment,
  diagnostics,
  signal,
  onPrivateRoot = () => {},
  allocateScratch,
  protectedRoots = [],
  measure,
  recordWorker,
}) {
  const gate = await verifyGateWorkspaceOwnership(repositoryRoot, environment);
  const storeRoot = await readObservedPnpmStore(repositoryRoot);
  if (gate) {
    const privateRootOwnership = await createPackagingExecutionRoot({
      diagnostics, onPrivateRoot, protectedRoots,
    });
    const privateRoot = privateRootOwnership.directory;
    return {
      mode: "aggregate-gate",
      sourceRoot: gate.workspace,
      privateRoot,
      privateRootOwnership,
      corepackHome: gate.corepackHome,
      storeRoot,
      callerStatusBefore: null,
      callerIntegrity: await measure('caller-snapshot', () => captureCallerIntegrity([
        path.join(gate.workspace, "node_modules"),
        path.join(gate.workspace, "apps/backend/node_modules"),
        path.join(gate.workspace, "apps/web/node_modules"),
        path.join(gate.workspace, "apps/local-orchestrator/node_modules"),
        gate.corepackHome,
        storeRoot,
      ], { signal, parallel: true, recordWorker })),
    };
  }

  const privateRootOwnership = await createPackagingExecutionRoot({
    diagnostics, onPrivateRoot, protectedRoots,
  });
  const privateRoot = privateRootOwnership.directory;
  const gitHome = path.join(privateRoot, "git-home");
  await mkdir(gitHome, { recursive: true, mode: 0o700 });
  const gitEnvironment = buildIsolatedGitEnvironment(environment, gitHome);
  const presentFiles = await listPresentWorkspaceFiles(
    repositoryRoot,
    signal,
    gitEnvironment,
  );
  const callerStatusBefore = await callerStatus(
    repositoryRoot,
    signal,
    gitEnvironment,
  );
  const sourceCorepack =
    environment.COREPACK_HOME ??
    path.join(
      environment.XDG_CACHE_HOME ?? path.join(environment.HOME ?? os.homedir(), ".cache"),
      "node",
      "corepack",
    );
  const callerStores = new Map([[path.join(repositoryRoot, "node_modules"), ".pnpm"], [storeRoot, "files"]]);
  const callerIntegrity = await measure('caller-snapshot', () => captureCallerIntegrity(
    directCallerIntegrityPaths({
      repositoryRoot,
      presentFiles,
      storeRoot,
      sourceCorepack,
    }),
    { signal, parallel: true, recordWorker, callerStores },
  ));
  const buildRoot = allocateScratch ? await allocateScratch(privateRoot) : privateRoot;
  const sourceRoot = path.join(buildRoot, "source");
  await runCommand(
    assertApprovedPackagingChildCommand(
      "source-clone",
      approvedPackagingChildArgv("source-clone", {
        repositoryRoot,
        sourceRoot,
      }),
      { repositoryRoot, sourceRoot },
    ),
    {
      cwd: privateRoot,
      env: gitEnvironment,
      timeoutMs: 120_000,
      logPath: path.join(diagnostics, "source-clone.log"),
      signal,
    },
  );
  await runCommand(assertApprovedPackagingChildCommand(
    "source-read-tree",
    ["git", "read-tree", "HEAD"],
  ), {
    cwd: sourceRoot,
    env: gitEnvironment,
    timeoutMs: 30_000,
    logPath: path.join(diagnostics, "source-read-tree.log"),
    signal,
  });
  await measure('source-copy', () => copyWorkspaceFiles(
    repositoryRoot,
    sourceRoot,
    presentFiles,
    { signal },
  ));
  const dependencyCounts = await measure('dependency-clone', () => measureWrites('clone', () => cloneDependencyTrees(
    repositoryRoot,
    sourceRoot,
    ["", "apps/backend", "apps/web", "apps/local-orchestrator"],
    { signal, parallelStore: true, recordWorker },
  )));
  const corepackHome = path.join(buildRoot, "corepack");
  await measure('corepack-clone', () => cloneCorepackCache(sourceCorepack, corepackHome, {
    signal,
    requiredPnpmVersion: EXPECTED_PNPM_VERSION,
  }));
  return {
    mode: "direct",
    buildRoot,
    dependencyCounts,
    sourceRoot,
    privateRoot,
    privateRootOwnership,
    corepackHome,
    storeRoot,
    callerStatusBefore,
    callerIntegrity,
    callerStores,
    gitEnvironment,
  };
}

export function strictToolEnvironment(
  sourceEnvironment,
  { home, corepackHome, storeRoot, databaseUrl, proxyOrigin },
) {
  const environment = buildIsolatedGateEnvironment(
    sourceEnvironment,
    home,
    corepackHome,
  );
  return {
    ...environment,
    NODE_ENV: "production",
    DATABASE_URL:
      databaseUrl ??
      "postgresql://packaging-smoke:packaging-smoke@127.0.0.1:1/context_router_packaging_test",
    npm_config_offline: "true",
    npm_config_package_import_method: "copy",
    npm_config_store_dir: storeRoot,
    NEXT_PUBLIC_BACKEND_URL: proxyOrigin,
    NEXT_PUBLIC_GRAPHQL_URL: `${proxyOrigin}/graphql`,
  };
}

// Only the hosted packaging job installs a browser. Run from the checkout,
// outside the offline source copy, with no database or build credentials.
export async function preparePackagingBuild(environment, diagnostics, signal, build, {
  mode, platform = process.platform,
  install = (argv, options) => runCommand(argv, options), probe = localUiBrowserPrerequisite,
} = {}) {
  const { GITHUB_ACTIONS, GITHUB_JOB, RUNNER_OS, RUNNER_TEMP, PACKAGING_RUNNER,
    PLAYWRIGHT_BROWSERS_PATH, LOCAL_UI_BROWSER_EXECUTABLE, PATH, HOME, LANG } = environment;
  if (PACKAGING_RUNNER === undefined && !(GITHUB_ACTIONS === "true" && GITHUB_JOB === "packaging")) {
    await build(signal, false);
    return environment;
  }
  if (PACKAGING_RUNNER !== "github-hosted" || GITHUB_ACTIONS !== "true" || GITHUB_JOB !== "packaging" ||
      RUNNER_OS !== "Linux" || !path.isAbsolute(RUNNER_TEMP ?? "") ||
      PLAYWRIGHT_BROWSERS_PATH !== path.join(RUNNER_TEMP, "playwright") || LOCAL_UI_BROWSER_EXECUTABLE) {
    throw new Error("Invalid CI packaging browser configuration");
  }
  // The web build normally finishes last. Let it lead the shorter Nest
  // build and the installer only on the validated standalone Linux job.
  const yieldToWeb = platform === "linux" && mode === "direct";
  await runPairedTasks(signal, "packaging build and Chromium", stop => build(stop, yieldToWeb), async stop => {
    const result = await install(assertApprovedPackagingChildCommand(
      "chromium-install", ["/usr/bin/nice", "-n", "10", process.execPath, "scripts/local-migration/ci-install-chromium.mjs", "smoke"],
    ), {
      cwd: defaultRepositoryRoot, signal: stop, timeoutMs: 600_000, terminationGraceMs: 10_000,
      env: { CI: "true", PATH, HOME, LANG, PLAYWRIGHT_BROWSERS_PATH },
      logPath: path.join(diagnostics, "chromium-install.log"),
    });
    forwardRestartTimings(result.outputTail);
  });
  const { executable } = probe(defaultRepositoryRoot, environment, PLAYWRIGHT_BROWSERS_PATH);
  return { ...environment, LOCAL_UI_BROWSER_EXECUTABLE: executable };
}

// Codegen reads the tracked SDL. Join both writers before either compiler
// starts, charging active prebuild time to the original web deadline.
export async function generatePackagingInputs(root, env, signal, prisma, prebuild, now = () => performance.now()) {
  let remaining = 600_000;
  await runSmokePair(root, env, signal, "generate", prisma, async (child, stop) => {
    const start = now();
    await prebuild(child, stop, remaining);
    remaining -= Math.ceil(now() - start);
    if (remaining <= 0) throw new Error("Packaging web build deadline expired");
  });
  return remaining;
}

export async function buildPackagingOutputs(runtimeRoot, env, signal, backend, web) {
  return runSmokePair(runtimeRoot, env, signal, "build", backend, web);
}

export async function deployPackagingOutputs(root, env, signal, backend, web, standalone) {
  return runPairedTasks(signal, "deployments and standalone copy",
    stop => runSmokePair(root, env, stop, "deploy", backend, web), standalone);
}

async function sha256File(filePath) {
  return sha256(await readFile(filePath));
}

async function assertRegularFile(filePath, label) {
  const info = await lstat(filePath).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!info?.isFile() || info.isSymbolicLink()) {
    throw new Error(`${label} must be a regular file`);
  }
  return info;
}

// Parallel Next tracing can finish before this generated file enters the
// server trace lists. Both real payloads still need the CommonJS boundary.
export async function assertNextModuleType(appRoot) {
  const marker = path.join(appRoot, ".next/package.json");
  await assertRegularFile(marker, "Next module type marker");
  assert.equal(JSON.parse(await readFile(marker, "utf8")).type, "commonjs");
}

async function findFiles(root, predicate) {
  const results = [];
  async function visit(directory) {
    for (const name of (await readdir(directory)).sort()) {
      const candidate = path.join(directory, name);
      const info = await lstat(candidate);
      if (info.isDirectory()) await visit(candidate);
      else if (info.isFile() && predicate(candidate)) results.push(candidate);
    }
  }
  await visit(root);
  return results;
}

async function assertBuiltPublicUrls(staticRoot, proxyOrigin) {
  const files = await findFiles(staticRoot, () => true);
  let foundProxy = false;
  for (const file of files) {
    const bytes = await readFile(file);
    if (bytes.includes(Buffer.from(proxyOrigin))) foundProxy = true;
    if (
      bytes.includes(Buffer.from("http://localhost:3000")) ||
      bytes.includes(Buffer.from("http://127.0.0.1:3000"))
    ) {
      throw new Error("staged web bundle retained the default/dead backend endpoint");
    }
  }
  if (!foundProxy) throw new Error("staged web bundle omitted the stable proxy origin");
}

async function readPackageVersion(packageRoot) {
  const manifest = JSON.parse(await readFile(path.join(packageRoot, "package.json"), "utf8"));
  return manifest.version ?? null;
}

async function packageManifestFromResolved(resolvedPath, expectedName) {
  let current = path.dirname(resolvedPath);
  while (true) {
    const candidate = path.join(current, "package.json");
    const content = await readFile(candidate, "utf8").catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (content) {
      const manifest = JSON.parse(content);
      if (manifest.name === expectedName) return { path: candidate, manifest };
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error(`could not locate package manifest for ${expectedName}`);
}

export async function assertPackageResolutionWithinRoot(
  stageRoot,
  resolvedPath,
  manifestPath,
  packageName,
) {
  const [stageReal, resolvedReal, manifestReal] = await Promise.all([
    realpath(stageRoot),
    realpath(resolvedPath),
    realpath(manifestPath),
  ]);
  if (
    !pathIsWithin(stageReal, resolvedReal) ||
    !pathIsWithin(stageReal, manifestReal)
  ) {
    throw new Error(
      `staged dependency ${packageName} escaped the staged web closure`,
    );
  }
  return { resolved: resolvedReal, manifest: manifestReal };
}

async function collectNativeEvidence(
  sourceRoot,
  stageBackend,
  webEntrypoint,
  stagedWebRoot,
) {
  const sourceWebManifest = JSON.parse(
    await readFile(path.join(sourceRoot, "apps/web/package.json"), "utf8"),
  );
  const stagedWebManifest = JSON.parse(
    await readFile(path.join(stagedWebRoot, "apps/web/package.json"), "utf8"),
  );
  const sourceWebAuth0Dependency =
    sourceWebManifest.dependencies?.["@auth0/nextjs-auth0"];
  if (
    typeof sourceWebAuth0Dependency !== "string" ||
    stagedWebManifest.dependencies?.["@auth0/nextjs-auth0"] !==
      sourceWebAuth0Dependency
  ) {
    throw new Error("staged web manifest did not retain its Auth0 dependency");
  }
  const sourceRequire = createRequire(path.join(sourceRoot, "apps/web/package.json"));
  const backendRequire = createRequire(path.join(stageBackend, "package.json"));
  const webRequire = createRequire(webEntrypoint);
  const sourceNextRequire = createRequire(sourceRequire.resolve("next/package.json"));
  const closure = {};
  const stageBackendReal = await realpath(stageBackend);
  const backendManifest = JSON.parse(
    await readFile(path.join(stageBackend, "package.json"), "utf8"),
  );
  if (
    backendManifest.dependencies?.auth0 !== undefined ||
    backendManifest.optionalDependencies?.auth0 !== undefined ||
    backendManifest.peerDependencies?.auth0 !== undefined
  ) {
    throw new Error("staged backend manifest retained the Auth0 server SDK");
  }
  try {
    backendRequire.resolve("auth0");
    throw new Error("staged backend unexpectedly resolved the Auth0 server SDK");
  } catch (error) {
    if (error?.code !== "MODULE_NOT_FOUND") throw error;
  }
  for (const packageName of ["@google-cloud/vertexai", "@prisma/client", "pg"]) {
    const resolved = await realpath(backendRequire.resolve(packageName));
    if (!pathIsWithin(stageBackendReal, resolved)) {
      throw new Error(`backend dependency ${packageName} escaped the staged closure`);
    }
    if (packageName !== "@prisma/client") backendRequire(packageName);
    const packageManifest = await packageManifestFromResolved(resolved, packageName);
    closure[packageName] = packageManifest.manifest.version;
  }
  backendRequire(path.join(stageBackend, "dist/app.module.js"));
  backendRequire(
    path.join(stageBackend, "dist/composition/local-application.module.js"),
  );
  backendRequire(
    path.join(stageBackend, "dist/infrastructure/storage/sqlite/sqlite-database.js"),
  );
  const { DatabaseSync } = backendRequire("node:sqlite");
  const sqliteProbe = new DatabaseSync(":memory:");
  let sqlite;
  try {
    sqlite = {
      driver: "node:sqlite",
      node: process.versions.node,
      version: sqliteProbe.prepare("SELECT sqlite_version() version").get().version,
      sourceId: sqliteProbe.prepare("SELECT sqlite_source_id() source").get().source,
      compileOptionsDigest: sha256(Buffer.from(JSON.stringify(
        sqliteProbe.prepare("PRAGMA compile_options").all(),
      ))),
      nativeAddon: false,
      compiledLocalRootLoaded: true,
    };
    assert.equal(sqlite.node, "24.21.0");
    assert.equal(sqlite.version, "3.53.4");
  } finally {
    sqliteProbe.close();
  }

  const swcPackages = [
    "@next/swc-darwin-arm64",
    "@next/swc-darwin-x64",
    "@next/swc-linux-arm64-gnu",
    "@next/swc-linux-arm64-musl",
    "@next/swc-linux-x64-gnu",
    "@next/swc-linux-x64-musl",
    "@next/swc-win32-arm64-msvc",
    "@next/swc-win32-x64-msvc",
  ];
  const loadedSwc = [];
  for (const packageName of swcPackages) {
    try {
      const resolved = sourceNextRequire.resolve(packageName);
      sourceNextRequire(packageName);
      const packageManifest = await packageManifestFromResolved(resolved, packageName);
      loadedSwc.push({
        package: packageName,
        version: packageManifest.manifest.version,
      });
    } catch {
      // Packages for other targets are expected in a cross-platform lockfile.
    }
  }
  if (!loadedSwc.length) {
    throw new Error("no target-native Next SWC package loaded after the production build");
  }

  let sharp;
  try {
    let sharpRequire = webRequire;
    try {
      sharpRequire.resolve("sharp");
    } catch {
      sharpRequire = createRequire(webRequire.resolve("next/package.json"));
    }
    const resolved = sharpRequire.resolve("sharp");
    const packageManifest = await packageManifestFromResolved(resolved, "sharp");
    await assertPackageResolutionWithinRoot(
      stagedWebRoot,
      resolved,
      packageManifest.path,
      "sharp",
    );
    const sharpModule = sharpRequire("sharp");
    sharp = {
      version: packageManifest.manifest.version,
      vips: sharpModule.versions?.vips ?? null,
    };
  } catch (error) {
    throw new Error(`staged target-native sharp package failed to load: ${error.message}`);
  }
  return {
    backendDependencyClosure: closure,
    sqlite,
    webManifestDependencies: {
      "@auth0/nextjs-auth0": sourceWebAuth0Dependency,
    },
    swc: loadedSwc,
    sharp,
  };
}

// pnpm injected workspace packages may be source hardlinks even with copy mode.
// Copy into fresh inodes before any sealing/chmod; retain internal relative links.
export async function copyLocalUiDeployment(deploymentRoot, stageLocalUi) {
  await copyPayloadInWorker(deploymentRoot, stageLocalUi, "deployment");
}

async function assembleAndSealStage({
  sourceRoot,
  privateRoot,
  diagnostics,
  environment,
  toolEnvironment,
  proxyOrigin,
  storeRoot,
  signal,
  measure,
  recordWorker,
}) {
  const stageRoot = path.join(privateRoot, "stage");
  const stageBackend = path.join(stageRoot, "backend");
  await mkdir(stageRoot, { recursive: true, mode: 0o700 });
  await chmod(stageRoot, 0o700);
  const deploymentRoot = path.join(privateRoot, 'local-ui-deploy');
  const webRoot = path.join(sourceRoot, "apps/web");
  const layout = deriveStandaloneLayout({ repositoryRoot: sourceRoot, webRoot, stageRoot });
  const stagedStatic = path.join(layout.stagedAppRoot, ".next/static");
  const sourcePublic = path.join(webRoot, "public");
  const publicInfo = await lstat(sourcePublic).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (publicInfo && (!publicInfo.isDirectory() || publicInfo.isSymbolicLink())) {
    throw new Error("apps/web/public must be a real directory when present");
  }
  await measureWrites('deploy', () => deployPackagingOutputs(privateRoot, toolEnvironment, signal,
    (env, childSignal) => measure('backend-deploy', () => runCommand(assertApprovedPackagingChildCommand(
      "backend-deploy", buildBackendDeployArgv(stageBackend), { stageBackend },
    ), { cwd: sourceRoot, env, timeoutMs: 180_000,
      logPath: path.join(diagnostics, 'backend-deploy.log'), signal: childSignal })),
    (env, childSignal) => measure('local-ui-deploy', () => runCommand(assertApprovedPackagingChildCommand(
      "local-ui-deploy", buildLocalUiDeployArgv(deploymentRoot), { stageLocalUi: deploymentRoot },
    ), { cwd: sourceRoot, env, timeoutMs: 180_000,
      logPath: path.join(diagnostics, 'local-ui-deploy.log'), signal: childSignal })),
    // This branch only writes stage/web. Finish any in-flight worker on
    // cancellation before allowing the audit, seal or cleanup to proceed.
    async stop => {
      const copy = (source, target) => {
        stop.throwIfAborted();
        return measure('payload-copy', () => copyPayloadInWorker(source, target));
      };
      await copy(layout.standaloneRoot, layout.stagedWebRoot);
      stop.throwIfAborted();
      await assertNextModuleType(layout.stagedAppRoot);
      await mkdir(path.dirname(stagedStatic), { recursive: true });
      await copy(path.join(webRoot, ".next/static"), stagedStatic);
      if (publicInfo) await copy(sourcePublic, path.join(layout.stagedAppRoot, "public"));
    },
  ));
  assert.deepEqual((await readdir(stageBackend)).sort(), [
    "LICENSE",
    "dist",
    "node_modules",
    "package.json",
    "pnpm-lock.yaml",
    "scripts",
  ]);
  const projectLicense = await readFile(path.join(sourceRoot, 'LICENSE'));
  assert.deepEqual(await readFile(path.join(stageBackend, 'LICENSE')), projectLicense);
  assert.deepEqual((await readdir(path.join(stageBackend, 'scripts'))).sort(), ['demo', 'mcp-bridge']);
  for(const entry of ['demo/records.mjs','demo/mcp-import.mjs','demo/domain.mjs','demo/installed-clients.mjs','demo/installed-desktop.mjs','mcp-bridge/bridge.mjs'])assert.ok((await lstat(path.join(stageBackend,'scripts',entry))).isFile());

  // Custom Next servers are outside standalone tracing. Materialize a separate
  // production web workspace closure, then copy only the immutable build output.
  const stageLocalUi = path.join(stageRoot, 'local-ui');
  await measure('payload-copy', () => copyLocalUiDeployment(deploymentRoot, stageLocalUi));
  assert.deepEqual((await readdir(stageLocalUi)).sort(),
    ['LICENSE', 'local-ui.mjs', 'next.config.mjs', 'node_modules', 'package.json', 'pnpm-lock.yaml']);
  assert.deepEqual(await readFile(path.join(stageLocalUi, 'LICENSE')), projectLicense);
  await measure('payload-copy', () => copyPayloadInWorker(
    path.join(sourceRoot, 'apps/web/.next'), path.join(stageLocalUi, '.next'), 'next',
  ));
  const uiRequire = createRequire(path.join(stageLocalUi, 'local-ui.mjs'));
  for (const name of ['next', 'backend/dist/bootstrap/local-ui.js']) {
    const resolved = await realpath(uiRequire.resolve(name));
    assert.ok(pathIsWithin(stageLocalUi, resolved), 'local UI production dependency escaped payload');
  }
  await assertRegularFile(path.join(stageLocalUi, '.next/BUILD_ID'), 'local UI production build');

  await assertNextModuleType(stageLocalUi);
  if (publicInfo) {
    await measure('payload-copy', () => copyPayloadInWorker(sourcePublic, path.join(stageLocalUi, "public")));
  }
  await assertRegularFile(
    path.join(stageBackend, backendEntrypointRelative),
    "staged backend entrypoint",
  );
  await assertRegularFile(
    path.join(stageBackend, localIdentityEntrypointRelative),
    "staged local identity entrypoint",
  );
  await assertRegularFile(path.join(stageBackend, localDatabaseEntrypointRelative), "staged local database entrypoint");
  await assertRegularFile(path.join(stageBackend, localMcpEntrypointRelative), "staged local MCP entrypoint");
  await assertRegularFile(path.join(stageBackend, "dist/schema.gql"), "staged local MCP schema resource");
  await assertRegularFile(path.join(stageBackend, "dist/infrastructure/storage/sqlite/sqlite-coordination.worker.js"), "staged local database worker");
  await assertRegularFile(path.join(stageBackend, "dist/infrastructure/storage/sqlite/sqlite-schema.js"), "staged local schema");
  for (const file of ['client.mjs', 'stream.mjs', 'control-evidence.mjs', 'manual-session.mjs', 'pdf-process.mjs', 'pdf-worker.mjs', 'pdf.mjs',
    'pdfjs/package.json', 'pdfjs/LICENSE', 'pdfjs/pdf.mjs', 'pdfjs/pdf.worker.mjs']) {
    await assertRegularFile(path.join(stageBackend, 'dist/infrastructure/local-model/engine', file), 'staged model/parser closure');
  }
  await assertRegularFile(layout.serverEntrypoint, "staged web entrypoint");
  await assertRegularFile(
    path.join(stageBackend, "dist/config/preferences.catalog.json"),
    "staged preference catalog",
  );
  await measure('shared-file-exclusion', () => assertNoSharedRegularFiles(stageRoot, [sourceRoot, storeRoot], { signal, recordWorker }));
  await assertBuiltPublicUrls(stagedStatic, proxyOrigin);
  const stagedWebPackages = await measure('native-inventory', async () => {
    const packages = [];
    for (const manifestPath of await findFiles(
      layout.stagedWebRoot,
      (candidate) => path.basename(candidate) === "package.json",
    )) {
      let manifest;
      try {
        manifest = JSON.parse(await readFile(manifestPath, "utf8"));
      } catch {
        continue;
      }
      if (
        manifest &&
        (manifest.name === "next" ||
          manifest.name === "@auth0/nextjs-auth0" ||
          manifest.name === "sharp" ||
          manifest.name?.startsWith("@next/swc-") ||
          manifest.name?.startsWith("@img/"))
      ) {
        packages.push({
          name: manifest.name,
          version: manifest.version ?? null,
          path: normalizedRelative(layout.stagedWebRoot, manifestPath),
        });
      }
    }
    return packages;
  });
  await writeSanitizedJson(
    path.join(diagnostics, "staged-native-package-inventory.json"),
    stagedWebPackages,
  );
  const native = await measure('native-inventory', () => collectNativeEvidence(
    sourceRoot,
    stageBackend,
    layout.serverEntrypoint,
    layout.stagedWebRoot,
  ));
  const sourceSchemaPath = path.join(sourceRoot, "apps/backend/src/schema.gql");
  const sourceCatalogPath = path.join(
    sourceRoot,
    "apps/backend/src/config/preferences.catalog.json",
  );
  const stagedCatalogPath = path.join(
    stageBackend,
    "dist/config/preferences.catalog.json",
  );
  const sourceCatalogHash = await sha256File(sourceCatalogPath);
  assert.equal(await sha256File(stagedCatalogPath), sourceCatalogHash);
  const libc =
    process.platform === "linux"
      ? process.report?.getReport?.().header?.glibcVersionRuntime ?? "unknown"
      : null;
  const sealed = await measure('stage-seal', async () => sealAndDescribeStage(stageRoot, {
    schemaVersion: 1,
    proof: "hosted-artifact-feasibility",
    platform: process.platform,
    architecture: process.arch,
    libc,
    node: process.version,
    pnpm: EXPECTED_PNPM_VERSION,
    appRelativePath: layout.appRelativePath,
    backendEntrypoint: `backend/${backendEntrypointRelative}`,
    localIdentityEntrypoint: `backend/${localIdentityEntrypointRelative}`,
    localDatabaseEntrypoint: `backend/${localDatabaseEntrypointRelative}`,
    localMcpEntrypoint: `backend/${localMcpEntrypointRelative}`,
    localUiEntrypoint: "local-ui/local-ui.mjs",
    localDatabaseWorker: "backend/dist/infrastructure/storage/sqlite/sqlite-coordination.worker.js",
    localDatabaseSchema: "backend/dist/infrastructure/storage/sqlite/sqlite-schema.js",
    webEntrypoint: normalizedRelative(stageRoot, layout.serverEntrypoint),
    publicPresent: Boolean(publicInfo),
    buildTimePublicUrls: {
      backend: proxyOrigin,
      graphql: `${proxyOrigin}/graphql`,
    },
    schemaSha256: await sha256File(sourceSchemaPath),
    catalogSha256: sourceCatalogHash,
    native,
  }, recordWorker));
  await writeSanitizedJson(
    path.join(diagnostics, "stage-integrity.json"),
    {
      manifestSha256: sealed.manifestSha256,
      stageTreeSha256: sealed.stageTreeSha256,
    },
  );
  return {
    stageRoot,
    stageBackend,
    stageLocalUi,
    layout,
    sealed,
    native,
    localDatabaseEntrypoint: path.join(stageBackend, localDatabaseEntrypointRelative),
    localMcpEntrypoint: path.join(stageBackend, localMcpEntrypointRelative),
    localIdentityEntrypoint: path.join(
      stageBackend,
      localIdentityEntrypointRelative,
    ),
  };
}

function expandedCanaries(canaries) {
  return [...new Set(canaries.flatMap((canary) => canaryRepresentations(canary)))];
}

function signalProcessTree(child, signalName) {
  if (process.platform !== "win32" && child.pid) {
    try {
      process.kill(-child.pid, signalName);
      return true;
    } catch (error) {
      if (error.code === "ESRCH") return false;
      throw error;
    }
  }
  return child.kill(signalName);
}

async function waitForProcessGroupExit(pid, timeoutMs) {
  if (process.platform === "win32" || !pid) return;
  const deadline = Date.now() + timeoutMs;
  while (await hasLiveProcessGroupMembers(pid)) {
    if (Date.now() >= deadline) {
      throw new Error(`owned process group ${pid} did not settle`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

export async function waitWithTimeout(promise, timeoutMs, message, signal) {
  throwIfAborted(signal, message);
  let timer;
  let abort;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  const aborted = signal
    ? new Promise((_, reject) => {
        abort = () => reject(signal.reason ?? new Error("operation aborted"));
        signal.addEventListener("abort", abort, { once: true });
      })
    : new Promise(() => {});
  try {
    return await Promise.race([promise, timeout, aborted]);
  } finally {
    clearTimeout(timer);
    if (abort) signal.removeEventListener("abort", abort);
  }
}

export async function requireTcpConnection({
  host,
  port,
  timeoutMs = 2_000,
  signal,
  connect,
}) {
  throwIfAborted(signal, "TCP connection probe aborted");
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    let socket;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      socket?.destroy();
      if (error) reject(error);
      else resolve();
    };
    const abort = () =>
      finish(
        signal.reason instanceof Error
          ? signal.reason
          : new Error("TCP connection probe aborted"),
      );
    try {
      socket = connect ? connect({ host, port }) : net.connect({ host, port });
      socket.once("connect", () => finish());
      socket.once("error", finish);
      timer = setTimeout(
        () => finish(new Error(`TCP connection probe timed out for ${host}:${port}`)),
        timeoutMs,
      );
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
    } catch (error) {
      finish(error);
    }
  });
}

export async function startManagedChild({
  name,
  entrypoint,
  cwd,
  environment,
  diagnostics,
  canaries,
  readinessParser,
  signal,
}) {
  throwIfAborted(signal);
  const logPath = path.join(diagnostics, `${name}.log`);
  await mkdir(path.dirname(logPath), { recursive: true, mode: 0o700 });
  const log = createWriteStream(logPath, { flags: "w", mode: 0o600 });
  let logFailure;
  log.on("error", (error) => {
    logFailure ??= error;
  });
  const redactionCanaries = expandedCanaries(canaries);
  const tail = [];
  const append = (source) => (value) => {
    const tagged = `[${source}] ${value}`;
    tail.push(tagged.slice(-16_384));
    while (tail.join("").length > 32_768 && tail.length > 1) tail.shift();
    if (!log.destroyed && !logFailure) log.write(tagged);
  };
  const stdout = createStreamingRedactor(append("stdout"), redactionCanaries);
  const stderr = createStreamingRedactor(append("stderr"), redactionCanaries);
  const child = spawn(process.execPath, buildPackagedNodeArgv(entrypoint), {
    cwd,
    env: environment,
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
  const status = {
    pid: child.pid,
    exited: false,
    exitCode: null,
    signal: null,
    error: null,
    abortSignalError: null,
  };
  // Record when the parent first observes readiness, not when the child
  // emitted it. The diagnostic tail can roll over before shutdown finishes.
  function observeReady() {
    status.readinessObserved ??= status.shutdownRequested ? "after" : "before";
  }
  function watchOutput(output) {
    let suffix = "";
    return chunk => {
      // Preserve detection on both streams, including split, malformed and
      // unterminated records. Never store the line in the lifecycle journal.
      if (readinessParser && !status.readinessObserved) {
        const text = suffix + chunk;
        if (text.includes(backendReadyType)) observeReady();
        suffix = text.slice(1 - backendReadyType.length);
      }
      output.write(chunk);
    };
  }
  let lineBuffer = "";
  let resolveReady;
  let rejectReady;
  const readyPromise = readinessParser
    ? new Promise((resolve, reject) => {
        resolveReady = resolve;
        rejectReady = reject;
      })
    : null;
  // Observe rejection at construction time. Callers may need to persist the
  // PID before awaiting readiness, and a fast child exit must not become an
  // unhandled rejection during that journal write.
  readyPromise?.catch(() => {});
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", watchOutput(stdout));
  child.stdout.on("data", (chunk) => {
    if (!readinessParser) return;
    lineBuffer += chunk;
    const lines = lineBuffer.split(/\r?\n/);
    lineBuffer = lines.pop() ?? "";
    for (const line of lines) {
      try {
        const ready = readinessParser(line);
        if (ready) {
          observeReady();
          resolveReady?.(ready);
          resolveReady = null;
          rejectReady = null;
        }
      } catch (error) {
        rejectReady?.(error);
        resolveReady = null;
        rejectReady = null;
      }
    }
  });
  child.stderr.on("data", watchOutput(stderr));
  const closePromise = new Promise((resolve) => {
    child.once("error", (error) => {
      status.exited = true;
      status.error = error.message;
      rejectReady?.(error);
      resolve(status);
    });
    child.once("close", (exitCode, childSignal) => {
      status.exited = true;
      status.exitCode = exitCode;
      status.signal = childSignal;
      rejectReady?.(
        new Error(
          `${name} exited before readiness (${exitCode ?? childSignal ?? "unknown"})`,
        ),
      );
      resolve(status);
    });
  });
  const abort = () => {
    if (status.groupExited) return;
    try {
      signalProcessTree(child, "SIGTERM");
    } catch (error) {
      status.abortSignalError ??= error;
    }
  };
  signal?.addEventListener("abort", abort, { once: true });
  let logFinished = false;
  async function finishLog() {
    if (logFinished) return;
    logFinished = true;
    signal?.removeEventListener("abort", abort);
    stdout.end();
    stderr.end();
    await new Promise((resolve) => {
      if (log.destroyed) return resolve();
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        logFailure ??= new Error(`${name} log close timed out`);
        log.destroy();
        finish();
      }, 2_000);
      log.once("finish", finish);
      log.once("close", finish);
      log.end();
    });
    if (logFailure) throw logFailure;
  }
  return {
    name,
    child,
    status,
    readyPromise,
    closePromise,
    outputTail: () => tail.join(""),
    finishLog,
  };
}

export async function stopManagedChild(
  managed,
  signalName,
  { timeoutMs = 20_000, requireRunning = true } = {},
) {
  const alreadyExited = managed.status.exited;
  const errors = [];
  let escalated = false;
  let signalDelivered = false;
  managed.status.shutdownRequested = true;
  try {
    signalDelivered = signalProcessTree(managed.child, signalName);
  } catch (error) {
    errors.push(error);
  }
  if (!managed.status.exited) {
    try {
      await waitWithTimeout(
        managed.closePromise,
        timeoutMs,
        `${managed.name} did not stop after ${signalName}`,
      );
    } catch (error) {
      errors.push(error);
    }
  }
  try {
    await waitForProcessGroupExit(managed.child.pid, timeoutMs);
    managed.status.groupExited = true;
  } catch (error) {
    escalated = true;
    errors.push(error);
    try {
      signalProcessTree(managed.child, "SIGKILL");
      await waitForProcessGroupExit(managed.child.pid, 2_000);
      managed.status.groupExited = true;
      if (!managed.status.exited) {
        await waitWithTimeout(
          managed.closePromise,
          2_000,
          `${managed.name} did not settle after SIGKILL`,
        );
      }
    } catch (killError) {
      errors.push(killError);
    }
  }
  try {
    await managed.finishLog();
  } catch (error) {
    errors.push(error);
  }
  if (managed.status.abortSignalError) errors.push(managed.status.abortSignalError);
  // A failed probe assertion (e.g. wrong exit code) need not imply an
  // outstanding resource. Keep delivery, exit and escalation checks strict.
  managed.status.cleanupComplete = managed.status.exited && managed.status.groupExited &&
    !managed.status.error && errors.length === 0;
  let assertionError;
  if (requireRunning && alreadyExited) {
    assertionError = new Error(`${managed.name} exited before shutdown was requested`);
  }
  if (requireRunning && !alreadyExited && !signalDelivered) {
    assertionError = new Error(`${managed.name} exited before ${signalName} could be delivered`);
  }
  const signalNumber = os.constants.signals[signalName];
  const exitedForRequestedSignal =
    managed.status.signal === signalName ||
    (process.platform !== "win32" &&
      signalDelivered &&
      Number.isInteger(signalNumber) &&
      managed.status.exitCode === 128 + signalNumber);
  if (
    requireRunning &&
    !alreadyExited &&
    signalDelivered &&
    managed.status.exitCode !== 0 &&
    !exitedForRequestedSignal
  ) {
    assertionError = new Error(
      `${managed.name} exited unexpectedly (${managed.status.exitCode ?? managed.status.signal ?? managed.status.error ?? "unknown"})`,
    );
  }
  if (managed.status.error) {
    errors.push(new Error(`${managed.name} process error: ${managed.status.error}`));
  }
  if (escalated) {
    errors.push(new Error(`${managed.name} required SIGKILL escalation`));
  }
  const combined = combineFailures(assertionError, errors, `${managed.name} shutdown`);
  if (combined) throw combined;
  return { exitCode: managed.status.exitCode, signal: managed.status.signal };
}

async function findFreeLoopbackPort() {
  const server = net.createServer();
  const sockets = new Set();
  server.on("connection", (socket) => trackOwnedSocket(sockets, socket));
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const port = address.port;
  await closeServer(server, sockets);
  return port;
}

async function waitForWebReady(managed, origin, signal) {
  const deadline = Date.now() + 30_000;
  let lastError;
  while (Date.now() < deadline) {
    throwIfAborted(signal);
    if (managed.status.exited) {
      throw new Error(
        `${managed.name} exited before readiness: ${redactSecrets(managed.outputTail())}`,
      );
    }
    try {
      const response = await fetch(`${origin}/`, {
        redirect: "manual",
        signal: AbortSignal.timeout(2_000),
      });
      if (response.status >= 200 && response.status < 400) {
        console.log(
          JSON.stringify({
            type: "context-router.web.ready",
            version: 1,
            address: "127.0.0.1",
            port: Number(new URL(origin).port),
          }),
        );
        return;
      }
      lastError = new Error(`web readiness returned ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`web readiness timed out: ${lastError?.message ?? "unknown"}`);
}

function isAddressInUseFailure(error, managed) {
  return /(?:\bEADDRINUSE\b|address already in use)/i.test(
    `${error?.message ?? error}\n${managed?.outputTail?.() ?? ""}`,
  );
}

export async function startWebWithAddressRetry({
  maxAttempts = 3,
  allocatePort,
  start,
  waitReady,
  stop,
  beginAttempt = async () => null,
  recordStarted = async () => {},
  recordStopped = async () => {},
}) {
  if (!Number.isInteger(maxAttempts) || maxAttempts <= 0) {
    throw new Error("web address retry count must be positive");
  }
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const port = await allocatePort();
    let attemptContext;
    let started;
    let registeredManaged;
    let readinessAttempted = false;
    const registerManaged = (managed) => {
      registeredManaged ??= managed;
      return managed;
    };
    try {
      attemptContext = await beginAttempt({ port, attempt });
      started = await start({
        port,
        attempt,
        attemptContext,
        registerManaged,
      });
      if (started?.managed) registerManaged(started.managed);
      await recordStarted({ started, attemptContext, port, attempt });
      readinessAttempted = true;
      await waitReady(started);
      return { ...started, port, attempts: attempt, attemptContext };
    } catch (error) {
      const cleanupErrors = [];
      const managed = started?.managed ?? registeredManaged;
      const recordedStart = started ?? (managed ? { managed } : undefined);
      if (managed) {
        try {
          await stop(managed, {
            started: recordedStart,
            attemptContext,
            port,
            attempt,
          });
        } catch (stopError) {
          cleanupErrors.push(stopError);
        }
      }
      try {
        await recordStopped({
          started: recordedStart,
          attemptContext,
          port,
          attempt,
          error,
          cleanupErrors,
        });
      } catch (recordError) {
        cleanupErrors.push(recordError);
      }
      const combined = combineFailures(error, cleanupErrors, "web address retry");
      if (
        !cleanupErrors.length &&
        attempt < maxAttempts &&
        readinessAttempted &&
        managed &&
        isAddressInUseFailure(error, managed)
      ) {
        continue;
      }
      throw combined;
    }
  }
  throw new Error("web address retry exhausted without a result");
}

export function createWebAttemptLifecycleHooks({ generation, journal }) {
  const webId = `web-generation-${generation}`;
  return {
    async beginAttempt({ port, attempt }) {
      const id = `${webId}-attempt-${attempt}`;
      await journal.acquiring({
        id,
        type: "staged-web-process",
        owned: true,
        identity: { generation, attempt, address: "127.0.0.1", port },
        recovery: `Verify the recorded PID belongs to ${id}, then signal only its owned process group.`,
      });
      return { id };
    },
    async recordStarted({ started, attemptContext, port, attempt }) {
      await journal.acquired(attemptContext.id, {
        identity: { pid: started.managed.child.pid, port, attempt },
      });
    },
    async recordStopped({ started, attemptContext, cleanupErrors }) {
      if (!attemptContext?.id) return;
      const resource = journal.state.resources.find(
        (item) => item.id === attemptContext.id,
      );
      if (resource?.status === "acquiring") {
        await journal.acquired(attemptContext.id, {
          identity: { pid: started?.managed?.child.pid ?? null },
        });
      }
      await journal.cleanupFinished(attemptContext.id, {
        status: cleanupErrors.length
          ? "failed"
          : started?.managed
            ? "exited"
            : "not-owned",
        error: cleanupErrors[0],
      });
    },
  };
}

async function negativeConnectProbe(
  target,
  port,
  { timeoutMs = 1_000, signal } = {},
) {
  throwIfAborted(signal, "listener isolation probe aborted");
  return new Promise((resolve, reject) => {
    const socket = net.connect({
      host: formatNetworkProbeHost(target),
      port,
      family: target.family,
    });
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      socket.destroy();
      resolve(result);
    };
    const abort = () => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      socket.destroy();
      reject(
        signal.reason instanceof Error
          ? signal.reason
          : new Error("listener isolation probe aborted"),
      );
    };
    socket.setTimeout(timeoutMs, () => finish({ timedOut: true }));
    socket.once("connect", () => finish({ connected: true }));
    socket.once("error", (error) => finish({ errorCode: error.code }));
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
  });
}

function assignUniqueLsofField(row, field, value) {
  if (row[field] !== undefined && row[field] !== value) {
    throw new Error(`ambiguous lsof ${field} field`);
  }
  row[field] = value;
}

export function parseDarwinLsofListenerRows(output) {
  const text = Buffer.isBuffer(output) ? output.toString("utf8") : String(output);
  if (!text.includes("\0")) {
    throw new Error("lsof listener output is not NUL-delimited");
  }
  const rows = [];
  let processId;
  let row;
  const finishRow = () => {
    if (!row) return;
    for (const field of ["pid", "fd", "protocol", "endpoint", "state"]) {
      if (row[field] === undefined || row[field] === "") {
        throw new Error(`lsof listener row is missing ${field}`);
      }
    }
    rows.push(row);
    row = undefined;
  };
  for (const rawField of text.split("\0")) {
    const field = rawField.replace(/^[\r\n]+|[\r\n]+$/g, "");
    if (!field) continue;
    const code = field[0];
    const value = field.slice(1);
    if (code === "p") {
      finishRow();
      if (!/^[1-9][0-9]*$/.test(value)) {
        throw new Error("lsof listener process id is malformed");
      }
      processId = Number(value);
      continue;
    }
    if (code === "f") {
      finishRow();
      if (!processId || !value) {
        throw new Error("lsof listener file row lacks process identity");
      }
      row = { pid: processId, fd: value };
      continue;
    }
    if (!row) throw new Error(`lsof listener field ${code} lacks a file row`);
    if (code === "P") assignUniqueLsofField(row, "protocol", value);
    else if (code === "n") assignUniqueLsofField(row, "endpoint", value);
    else if (code === "T") {
      const separator = value.indexOf("=");
      if (separator <= 0) throw new Error("lsof listener TCP field is malformed");
      if (value.slice(0, separator) === "ST") {
        assignUniqueLsofField(row, "state", value.slice(separator + 1));
      }
    } else {
      throw new Error(`unexpected lsof listener field ${code}`);
    }
  }
  finishRow();
  if (!rows.length) throw new Error("lsof listener output contains no file rows");
  return rows;
}

function parseLsofEndpoint(endpoint) {
  let address;
  let portText;
  if (endpoint.startsWith("[")) {
    const match = /^\[([^\]]+)]:(\d+)$/.exec(endpoint);
    if (!match) throw new Error("lsof listener endpoint is malformed");
    [, address, portText] = match;
  } else {
    const separator = endpoint.lastIndexOf(":");
    if (separator <= 0) throw new Error("lsof listener endpoint is malformed");
    address = endpoint.slice(0, separator);
    portText = endpoint.slice(separator + 1);
  }
  if (!/^[0-9]+$/.test(portText)) {
    throw new Error("lsof listener port is not numeric");
  }
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("lsof listener port is outside the TCP range");
  }
  return { address, port };
}

const executeDarwinLsof = (executable, args, options) =>
  execFileAsync(executable, args, options);

export async function collectDarwinListenerEvidence(
  listener,
  { execute = executeDarwinLsof, signal } = {},
) {
  if (listener.address !== "127.0.0.1") {
    throw new Error(
      `${listener.name} listener address must be exactly 127.0.0.1`,
    );
  }
  if (!Number.isInteger(listener.pid) || listener.pid <= 0) {
    throw new Error(`${listener.name} has no valid owned listener PID`);
  }
  const executable = "/usr/sbin/lsof";
  const args = [
    "-nP",
    "-a",
    "-p",
    String(listener.pid),
    `-iTCP:${listener.port}`,
    "-sTCP:LISTEN",
    "-F0pfnPT",
  ];
  let result;
  try {
    result = await execute(executable, args, {
      encoding: "utf8",
      env: {
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        LANG: "C",
        LC_ALL: "C",
      },
      timeout: 5_000,
      maxBuffer: 64 * 1024,
      signal,
    });
  } catch (error) {
    throw new Error(`${listener.name} native listener inspection failed`, {
      cause: error,
    });
  }
  if (String(result.stderr ?? "").trim()) {
    throw new Error(`${listener.name} native listener inspection wrote stderr`);
  }
  const expectedEndpoint = `127.0.0.1:${listener.port}`;
  const evidence = parseDarwinLsofListenerRows(result.stdout).map((row) => {
    const endpoint = parseLsofEndpoint(row.endpoint);
    if (
      row.pid !== listener.pid ||
      endpoint.port !== listener.port ||
      row.protocol !== "TCP" ||
      row.state !== "LISTEN"
    ) {
      throw new Error(`${listener.name} native listener row did not match ownership`);
    }
    return {
      method: "darwin-lsof-listener-table",
      tool: executable,
      listener: listener.name,
      pid: row.pid,
      fd: row.fd,
      protocol: row.protocol,
      address: endpoint.address,
      port: endpoint.port,
      state: row.state,
      classification: "loopback-only",
    };
  });
  const endpoints = new Set(
    evidence.map((row) => `${row.address}:${row.port}`),
  );
  if (endpoints.size !== 1 || !endpoints.has(expectedEndpoint)) {
    throw new Error(
      `${listener.name} native listener endpoint set is not exactly ${expectedEndpoint}`,
    );
  }
  return evidence;
}

export async function collectListenerIsolationEvidence(
  listeners,
  {
    platform = process.platform,
    collectDarwin = collectDarwinListenerEvidence,
    enumerateTargets = enumerateNonLoopbackProbeTargets,
    probe = negativeConnectProbe,
    signal,
  } = {},
) {
  const evidence = [];
  const failures = [];
  for (const listener of listeners) {
    if (listener.address !== "127.0.0.1") {
      throw new Error(
        `${listener.name} listener address must be exactly 127.0.0.1`,
      );
    }
  }
  if (platform === "darwin") {
    for (const listener of listeners) {
      evidence.push(...(await collectDarwin(listener, { signal })));
    }
    return { evidence, failures, method: "darwin-lsof-listener-table" };
  }
  if (platform !== "linux") {
    throw new Error(`unsupported listener isolation platform: ${platform}`);
  }
  const targets = enumerateTargets();
  for (const listener of listeners) {
    for (const target of targets) {
      throwIfAborted(signal, "listener isolation probe aborted");
      const result = await probe(target, listener.port, { signal });
      const classification = classifyNegativeProbe(result);
      evidence.push({
        listener: listener.name,
        interface: target.interface,
        address: target.address,
        family: target.family,
        scopeid: target.scopeid,
        classification,
      });
      if (classification !== "unreachable") {
        failures.push(
          `${listener.name} non-loopback probe was ${classification} on ${target.interface}/${target.address}`,
        );
      }
    }
  }
  return { evidence, failures, method: "linux-interface-negative-reachability" };
}

async function firstStaticAsset(layout) {
  const staticRoot = path.join(layout.stagedAppRoot, ".next/static");
  const files = await findFiles(staticRoot, () => true);
  if (!files.length) throw new Error("staged web static tree is empty");
  return `/_next/static/${normalizedRelative(staticRoot, files[0])}`;
}

async function probeGeneration({
  generation,
  proxy,
  stage,
  hostileCwd,
  runtimeRoot,
  databaseUrl,
  auth,
  token,
  marker,
  canaries,
  diagnostics,
  journal,
  signal,
}) {
  const generationHome = path.join(runtimeRoot, `generation-${generation}`);
  const generationTemp = path.join(generationHome, "tmp");
  await mkdir(generationTemp, { recursive: true, mode: 0o700 });
  const explicitMcpResource = generation === 2;
  const explicitMcpAllowedOrigins = generation === 1;
  let web;
  let webResourceId;
  let webPort;
  let webOrigin;
  let baseEnvironment;
  let backend;
  const backendId = `backend-generation-${generation}`;
  let primaryError;
  let result;
  try {
    const webLifecycle = createWebAttemptLifecycleHooks({ generation, journal });
    const startedWeb = await startWebWithAddressRetry({
      allocatePort: findFreeLoopbackPort,
      ...webLifecycle,
      start: async ({ port, attemptContext, registerManaged }) => {
        const origin = `http://127.0.0.1:${port}`;
        const runtimeEnvironment = buildPackagedRuntimeEnvironment(process.env, {
          home: generationHome,
          temp: generationTemp,
          proxyOrigin: proxy.origin,
          webOrigin: origin,
          databaseUrl,
          auth,
          explicitMcpResource,
          explicitMcpAllowedOrigins,
        });
        const managed = await startManagedChild({
          name: attemptContext.id,
          entrypoint: stage.layout.serverEntrypoint,
          cwd: hostileCwd,
          environment: {
            ...runtimeEnvironment,
            HOSTNAME: "127.0.0.1",
            PORT: String(port),
          },
          diagnostics,
          canaries,
          signal,
        });
        registerManaged(managed);
        return { managed, origin, environment: runtimeEnvironment };
      },
      waitReady: ({ managed, origin }) =>
        waitForWebReady(managed, origin, signal),
      stop: (managed) =>
        stopManagedChild(managed, "SIGTERM", { requireRunning: false }),
    });
    web = startedWeb.managed;
    webResourceId = startedWeb.attemptContext.id;
    webPort = startedWeb.port;
    webOrigin = startedWeb.origin;
    baseEnvironment = startedWeb.environment;
    await journal.acquiring({
      id: backendId,
      type: "staged-backend-process",
      owned: true,
      identity: { generation, requestedPort: 0 },
      recovery: `Verify the recorded PID belongs to ${backendId}, then signal only its owned process group.`,
    });
    backend = await startManagedChild({
      name: backendId,
      entrypoint: path.join(stage.stageBackend, backendEntrypointRelative),
      cwd: hostileCwd,
      environment: baseEnvironment,
      diagnostics,
      canaries,
      readinessParser: parseBackendReadinessLine,
      signal,
    });
    await journal.acquired(backendId, { identity: { pid: backend.child.pid } });
    const ready = await waitWithTimeout(
      backend.readyPromise,
      30_000,
      `${backendId} readiness timed out`,
      signal,
    );
    const backendOrigin = `http://${ready.address}:${ready.port}`;
    proxy.setTarget(backendOrigin);

    const health = await fetchJson(`${proxy.origin}/health`, { signal });
    assert.equal(health.status, 200);
    const principal = await graphql(
      proxy.origin,
      `query PackagingSmokePrincipal { me { userId email } }`,
      token,
      signal,
    );
    assert.equal(principal.status, 200);
    assert.equal(principal.body.errors, undefined);
    const catalog = await graphql(
      proxy.origin,
      `query PackagingSmokeCatalog {
        preferenceCatalog { id slug }
        activePreferences { id slug value userId }
      }`,
      token,
      signal,
    );
    assert.equal(catalog.status, 200);
    assert.equal(catalog.body.errors, undefined);
    assertCatalogState(catalog.body.data.preferenceCatalog);
    if (generation === 1) {
      const written = await graphql(
        proxy.origin,
        `mutation PackagingSmokeWrite {
          setPreference(input: { slug: "profile.first_name", value: "${marker}" }) {
            id slug value userId
          }
        }`,
        token,
        signal,
      );
      assert.equal(written.status, 200);
      assert.equal(written.body.errors, undefined);
      assert.equal(written.body.data.setPreference.value, marker);
    } else {
      const persisted = catalog.body.data.activePreferences.find(
        (preference) => preference.slug === "profile.first_name",
      );
      assert.equal(persisted?.value, marker, "generation two must read generation-one state");
    }

    const cors = await fetchJson(`${proxy.origin}/graphql`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        origin: webOrigin,
      },
      body: JSON.stringify({ query: `query PackagingSmokeCors { __typename }` }),
      signal,
    });
    assert.equal(cors.status, 200);
    assert.equal(cors.headers.get("access-control-allow-origin"), webOrigin);

    const mcpSchema = await mcpPost(
      proxy.origin,
      token,
      {
        jsonrpc: "2.0",
        id: generation,
        method: "resources/read",
        params: { uri: "schema://graphql" },
      },
      signal,
    );
    assert.equal(mcpSchema.status, 200);
    assert.equal(mcpSchema.body.result.contents[0].uri, "schema://graphql");
    assert.equal(
      sha256(mcpSchema.body.result.contents[0].text),
      stage.sealed.manifest.schemaSha256,
    );
    const mcpOrigin = await fetchJson(`${proxy.origin}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
        origin: webOrigin,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: `origin-${generation}`,
        method: "tools/list",
        params: {},
      }),
      signal,
    });
    assert.equal(mcpOrigin.status, 200);
    assert.equal(mcpOrigin.headers.get("access-control-allow-origin"), webOrigin);
    const protectedMetadata = await fetchJson(
      `${proxy.origin}/.well-known/oauth-protected-resource/mcp`,
      { signal },
    );
    assert.equal(protectedMetadata.status, 200);
    assert.equal(protectedMetadata.body.resource, `${proxy.origin}/mcp`);

    const webPage = await fetch(`${webOrigin}/`, {
      redirect: "manual",
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(webPage.status, 200);
    assert.match(await webPage.text(), /Context Router/);
    const staticResponse = await fetch(`${webOrigin}${await firstStaticAsset(stage.layout)}`, {
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(staticResponse.status, 200);
    const chat = await fetchJson(`${webOrigin}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "synthetic" }),
      signal,
    });
    assert.equal(chat.status, 401);
    const debug = await fetchJson(`${webOrigin}/api/debug/token?format=json`, { signal });
    assert.equal(debug.status, 401);

    const isolation = await collectListenerIsolationEvidence([
      {
        name: backendId,
        pid: backend.child.pid,
        address: ready.address,
        port: ready.port,
      },
      {
        name: webResourceId,
        pid: web.child.pid,
        address: "127.0.0.1",
        port: webPort,
      },
      {
        name: "stable-proxy",
        pid: process.pid,
        address: "127.0.0.1",
        port: proxy.port,
      },
    ], { signal });
    result = {
      generation,
      principalId: principal.body.data.me.userId,
      catalog: catalog.body.data.preferenceCatalog,
      backend: ready,
      web: { address: "127.0.0.1", port: webPort },
      explicitMcpResource,
      explicitMcpAllowedOrigins,
      isolation: isolation.evidence,
      isolationFailures: isolation.failures,
      isolationMethod: isolation.method,
    };
  } catch (error) {
    primaryError = error;
  }

  proxy.clearTarget();
  const shutdownErrors = [];
  const shutdownSignal = generation === 1 ? "SIGINT" : "SIGTERM";
  if (backend) {
    try {
      await stopManagedChild(backend, shutdownSignal, {
        requireRunning: !primaryError,
      });
      await journal.cleanupFinished(backendId, { status: "exited" });
    } catch (error) {
      shutdownErrors.push(error);
      try {
        await journal.cleanupFinished(backendId, { status: "failed", error });
      } catch (journalError) {
        shutdownErrors.push(journalError);
      }
    }
  }
  if (web) {
    try {
      await stopManagedChild(web, shutdownSignal, {
        requireRunning: !primaryError,
      });
      await journal.cleanupFinished(webResourceId, { status: "exited" });
    } catch (error) {
      shutdownErrors.push(error);
      try {
        await journal.cleanupFinished(webResourceId, {
          status: "failed",
          error,
        });
      } catch (journalError) {
        shutdownErrors.push(journalError);
      }
    }
  }
  const combined = combineFailures(primaryError, shutdownErrors, `generation ${generation}`);
  if (combined) throw combined;
  return result;
}

const startupSignalId = (childType, signalName) => `startup-${childType}-${signalName.toLowerCase()}`;

export async function runStartupSignalProbe({ childType, signalName, journal, start, signal }) {
  const id = startupSignalId(childType, signalName);
  await journal.acquiring({
    id,
    type: `staged-${childType}-startup-process`,
    owned: true,
    identity: { signal: signalName },
    recovery: `Verify the recorded PID belongs to ${id}, then signal only its owned process group.`,
  });
  let managed;
  let primaryError;
  const cleanupErrors = [];
  try {
    managed = await start(id);
    // The intent is already durable. Signal in the same turn as the PID
    // write, then join both before making any subsequent journal update.
    const [saved, stopped] = await Promise.allSettled([
      Promise.try(() => journal.acquired(id, { identity: { pid: managed.child.pid } })),
      stopManagedChild(managed, signalName),
    ]);
    const observed = managed.status.readinessObserved;
    if (childType === "backend" && observed) {
      primaryError = new Error(`${id} readiness observed ${observed} requesting ${signalName}`);
    }
    if (stopped.status === "rejected") {
      if (!primaryError && managed.status.cleanupComplete) primaryError = stopped.reason;
      else cleanupErrors.push(stopped.reason);
    }
    if (saved.status === "rejected") cleanupErrors.push(saved.reason);
  } catch (error) {
    primaryError = error;
  }
  // Never signal a group again after its exit was verified. This includes
  // readiness and journal errors reported after successful shutdown.
  if (managed && !managed.status.groupExited) {
    try {
      await stopManagedChild(managed, "SIGTERM", { requireRunning: false });
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  const resource = journal.state.resources.find(item => item.id === id);
  if (resource?.status === "acquiring") {
    try {
      await journal.acquired(id, { identity: { pid: managed?.child.pid ?? null } });
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  try {
    await journal.cleanupFinished(id, managed?.status.cleanupComplete
      ? { status: "exited" }
      : { status: "failed", error: cleanupErrors[0] ?? primaryError });
  } catch (error) {
    cleanupErrors.push(error);
  }
  const failure = combineFailures(primaryError, cleanupErrors, id);
  if (failure) throw failure;
  throwIfAborted(signal);
}

async function runStartupSignalMatrix({
  stage,
  hostileCwd,
  runtimeRoot,
  proxy,
  databaseUrl,
  auth,
  diagnostics,
  canaries,
  journal,
  signal,
}) {
  const evidence = [];
  for (const childType of ["web", "backend"]) {
    for (const signalName of ["SIGINT", "SIGTERM"]) {
      const id = startupSignalId(childType, signalName);
      const home = path.join(runtimeRoot, id);
      const temp = path.join(home, "tmp");
      await mkdir(temp, { recursive: true, mode: 0o700 });
      const webPort = await findFreeLoopbackPort();
      const webOrigin = `http://127.0.0.1:${webPort}`;
      const runtimeEnvironment = buildPackagedRuntimeEnvironment(process.env, {
        home,
        temp,
        proxyOrigin: proxy.origin,
        webOrigin,
        databaseUrl,
        auth,
      });
      const entrypoint =
        childType === "web"
          ? stage.layout.serverEntrypoint
          : path.join(stage.stageBackend, backendEntrypointRelative);
      const childEnvironment =
        childType === "web"
          ? {
              ...runtimeEnvironment,
              HOSTNAME: "127.0.0.1",
              PORT: String(webPort),
            }
          : runtimeEnvironment;
      await runStartupSignalProbe({
        childType, signalName, journal, signal,
        start: name => startManagedChild({
          name,
          entrypoint,
          cwd: hostileCwd,
          environment: childEnvironment,
          diagnostics,
          canaries,
          readinessParser:
            childType === "backend" ? parseBackendReadinessLine : undefined,
          signal,
        }),
      });
      evidence.push({ childType, signal: signalName, escalated: false });
    }
  }
  return evidence;
}

async function runOccupiedPortFailure({
  stage,
  hostileCwd,
  runtimeRoot,
  proxy,
  databaseUrl,
  auth,
  diagnostics,
  canaries,
  journal,
  signal,
}) {
  const id = "backend-occupied-port";
  const holderId = "occupied-port-holder";
  const holderSockets = new Set();
  await journal.acquiring({
    id: holderId,
    type: "occupied-port-holder",
    owned: true,
    identity: { address: "127.0.0.1", requestedPort: 0 },
    recovery: `Close only the exact journal-owned loopback holder listener.`,
  });
  let holder;
  let holderError;
  let managed;
  let primaryError;
  let result;
  const cleanupErrors = [];
  try {
    holder = net.createServer((socket) => socket.end("owned-holder"));
    holder.on("connection", (socket) => {
      trackOwnedSocket(holderSockets, socket);
    });
    holder.on("error", (error) => {
      holderError ??= error;
    });
    await new Promise((resolve, reject) => {
      holder.once("error", reject);
      holder.listen(0, "127.0.0.1", resolve);
    });
    const address = holder.address();
    assert.ok(address && typeof address === "object");
    await journal.acquired(holderId, {
      identity: { address: "127.0.0.1", port: address.port },
    });
    const home = path.join(runtimeRoot, id);
    const temp = path.join(home, "tmp");
    await mkdir(temp, { recursive: true, mode: 0o700 });
    const base = buildPackagedRuntimeEnvironment(process.env, {
      home,
      temp,
      proxyOrigin: proxy.origin,
      webOrigin: `http://127.0.0.1:${await findFreeLoopbackPort()}`,
      databaseUrl,
      auth,
      port: address.port,
    });
    await journal.acquiring({
      id,
      type: "staged-backend-expected-failure",
      owned: true,
      identity: { address: "127.0.0.1", port: address.port },
      recovery: `Verify the recorded PID belongs to ${id}, then signal only its owned process group.`,
    });
    managed = await startManagedChild({
      name: id,
      entrypoint: path.join(stage.stageBackend, backendEntrypointRelative),
      cwd: hostileCwd,
      environment: base,
      diagnostics,
      canaries,
      readinessParser: parseBackendReadinessLine,
      signal,
    });
    managed.readyPromise.catch(() => {});
    await journal.acquired(id, { identity: { pid: managed.child.pid } });
    await waitWithTimeout(
      managed.closePromise,
      20_000,
      "occupied-port backend did not fail boundedly",
      signal,
    );
    await managed.finishLog();
    if (managed.status.exitCode === 0 || managed.status.readinessObserved) {
      throw new Error("occupied-port backend unexpectedly reached readiness or exited zero");
    }
    await requireTcpConnection({
      host: "127.0.0.1",
      port: address.port,
      signal,
    });
    result = { port: address.port, holderPreserved: true };
  } catch (error) {
    primaryError = error;
  } finally {
    if (managed) {
      let processCleanupError;
      try {
        await stopManagedChild(managed, "SIGTERM", { requireRunning: false });
      } catch (error) {
        processCleanupError = error;
        cleanupErrors.push(error);
      }
      try {
        await journal.cleanupFinished(id, {
          status: processCleanupError ? "failed" : "exited",
          error: processCleanupError,
        });
      } catch (error) {
        cleanupErrors.push(error);
      }
    } else {
      const backendResource = journal.state.resources.find(
        (resource) => resource.id === id,
      );
      if (backendResource) {
        try {
          if (backendResource.status === "acquiring") {
            await journal.acquired(id, { identity: { pid: null } });
          }
          await journal.cleanupFinished(id, { status: "not-owned" });
        } catch (error) {
          cleanupErrors.push(error);
        }
      }
    }
    let holderCleanupError = holderError;
    try {
      if (holder) await closeServer(holder, holderSockets);
    } catch (error) {
      holderCleanupError ??= error;
      if (holderCleanupError !== error) cleanupErrors.push(error);
    }
    if (holderCleanupError) cleanupErrors.push(holderCleanupError);
    try {
      const holderResource = journal.state.resources.find(
        (resource) => resource.id === holderId,
      );
      if (holderResource?.status === "acquiring") {
        await journal.acquired(holderId, { identity: { port: null } });
      }
      await journal.cleanupFinished(holderId, {
        status: holderCleanupError ? "failed" : holder ? "closed" : "not-owned",
        error: holderCleanupError,
      });
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  const combined = combineFailures(primaryError, cleanupErrors, "occupied-port proof");
  if (combined) throw combined;
  return result;
}

async function runPartialStartCleanup({
  stage,
  hostileCwd,
  runtimeRoot,
  proxy,
  databaseUrl,
  auth,
  diagnostics,
  canaries,
  journal,
  signal,
}) {
  const id = "web-partial-start";
  const port = await findFreeLoopbackPort();
  const home = path.join(runtimeRoot, id);
  const temp = path.join(home, "tmp");
  await mkdir(temp, { recursive: true, mode: 0o700 });
  const environment = {
    ...buildPackagedRuntimeEnvironment(process.env, {
      home,
      temp,
      proxyOrigin: proxy.origin,
      webOrigin: `http://127.0.0.1:${port}`,
      databaseUrl,
      auth,
    }),
    HOSTNAME: "127.0.0.1",
    PORT: String(port),
  };
  await journal.acquiring({
    id,
    type: "staged-web-partial-start",
    owned: true,
    identity: { port },
    recovery: `Verify the recorded PID belongs to ${id}, then signal only its owned process group.`,
  });
  let managed;
  try {
    managed = await startManagedChild({
      name: id,
      entrypoint: stage.layout.serverEntrypoint,
      cwd: hostileCwd,
      environment,
      diagnostics,
      canaries,
      signal,
    });
    await journal.acquired(id, { identity: { pid: managed.child.pid } });
  } catch (error) {
    const cleanupErrors = [];
    if (managed) {
      try {
        await stopManagedChild(managed, "SIGTERM", { requireRunning: false });
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError);
      }
    }
    const resource = journal.state.resources.find((item) => item.id === id);
    if (resource?.status === "acquiring") {
      try {
        await journal.acquired(id, {
          identity: { pid: managed?.child.pid ?? null },
        });
      } catch (journalError) {
        cleanupErrors.push(journalError);
      }
    }
    try {
      await journal.cleanupFinished(id, { status: "failed", error });
    } catch (journalError) {
      cleanupErrors.push(journalError);
    }
    throw combineFailures(error, cleanupErrors, `${id} cleanup`);
  }
  const injected = new Error("injected partial-start failure");
  const cleanupErrors = [];
  try {
    await stopManagedChild(managed, "SIGTERM");
    await journal.cleanupFinished(id, { status: "exited" });
  } catch (error) {
    cleanupErrors.push(error);
    try {
      await journal.cleanupFinished(id, { status: "failed", error });
    } catch (journalError) {
      cleanupErrors.push(journalError);
    }
  }
  const combined = combineFailures(injected, cleanupErrors, "partial-start injection");
  assert.match(combined.message, /injected partial-start failure/);
  if (cleanupErrors.length) throw combined;
  await writeSanitizedJson(
    path.join(diagnostics, "partial-start-evidence.json"),
    { primary: injected.message, cleanup: "complete", pid: managed.child.pid },
    expandedCanaries(canaries),
  );
  return { primaryPreserved: true, cleanupComplete: true };
}

async function runOrphanRegression({
  runtimeRoot,
  hostileCwd,
  diagnostics,
  canaries,
  journal,
  signal,
}) {
  if (process.platform === "win32") {
    return { status: "analysis-only", reason: "job-object coverage is not implemented" };
  }
  const fixtureRoot = path.join(runtimeRoot, "orphan-fixture");
  await mkdir(fixtureRoot, { recursive: true, mode: 0o700 });
  const grandchildPath = path.join(fixtureRoot, "grandchild.mjs");
  const parentPath = path.join(fixtureRoot, "parent.mjs");
  await writeFile(grandchildPath, "setInterval(() => {}, 1000);\n", { mode: 0o600 });
  await writeFile(
    parentPath,
    [
      'import { spawn } from "node:child_process";',
      'const child = spawn(process.execPath, [new URL("./grandchild.mjs", import.meta.url).pathname], { stdio: "ignore" });',
      "child.unref();",
      'process.stdout.write(JSON.stringify({ type: "packaging-orphan-ready", parentPid: process.pid, grandchildPid: child.pid }) + "\\n");',
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
  const id = "posix-orphan-regression";
  await journal.acquiring({
    id,
    type: "owned-posix-process-tree",
    owned: true,
    identity: {},
    recovery: `Verify the recorded PIDs belong to ${id}, then signal only the owned process group.`,
  });
  let managed;
  let ready;
  try {
    managed = await startManagedChild({
      name: id,
      entrypoint: parentPath,
      cwd: hostileCwd,
      environment: Object.fromEntries(
        ["PATH", "LANG", "LC_ALL"].flatMap((key) =>
          process.env[key] === undefined ? [] : [[key, process.env[key]]],
        ),
      ),
      diagnostics,
      canaries,
      readinessParser(line) {
        try {
          const record = JSON.parse(line);
          return record.type === "packaging-orphan-ready" ? record : null;
        } catch {
          return null;
        }
      },
      signal,
    });
    await journal.acquired(id, { identity: { pid: managed.child.pid } });
    ready = await waitWithTimeout(
      managed.readyPromise,
      5_000,
      "orphan fixture did not start",
      signal,
    );
    await journal.acquired(id, {
      identity: { parentPid: ready.parentPid, grandchildPid: ready.grandchildPid },
    });
    await waitWithTimeout(
      managed.closePromise,
      5_000,
      "orphan fixture parent did not exit boundedly",
      signal,
    );
    await stopManagedChild(managed, "SIGTERM", { requireRunning: false });
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline) {
      const parentLive = await isProcessLive(ready.parentPid);
      const grandchildLive = await isProcessLive(ready.grandchildPid);
      if (!parentLive && !grandchildLive) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (
      (await isProcessLive(ready.parentPid)) ||
      (await isProcessLive(ready.grandchildPid))
    ) {
      throw new Error("owned nested-grandchild process survived scoped shutdown");
    }
    await journal.cleanupFinished(id, { status: "exited" });
    return {
      status: "passed",
      parentQuiescent: true,
      grandchildQuiescent: true,
    };
  } catch (error) {
    const cleanupErrors = [];
    if (managed) {
      try {
        await stopManagedChild(managed, "SIGTERM", { requireRunning: false });
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError);
      }
    }
    const resource = journal.state.resources.find((item) => item.id === id);
    if (resource?.status === "acquiring") {
      try {
        await journal.acquired(id, {
          identity: { pid: managed?.child.pid ?? null },
        });
      } catch (journalError) {
        cleanupErrors.push(journalError);
      }
    }
    try {
      await journal.cleanupFinished(id, { status: "failed", error });
    } catch (journalError) {
      cleanupErrors.push(journalError);
    }
    throw combineFailures(error, cleanupErrors, `${id} cleanup`);
  }
}

function appendCanaryInspectionText(value, output) {
  if (typeof value === "string") {
    output.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) appendCanaryInspectionText(item, output);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, item] of Object.entries(value)) {
    output.push(key);
    appendCanaryInspectionText(item, output);
  }
}

export async function diagnosticContents(root) {
  const values = [];
  for (const file of await findFiles(root, () => true)) {
    const content = await readFile(file, "utf8");
    if (path.basename(file).endsWith("resource-lifecycle.json")) {
      for (const value of resourceLifecycleDynamicValues(JSON.parse(content))) {
        appendCanaryInspectionText(value, values);
      }
    } else {
      values.push(content);
    }
  }
  return values;
}

export async function sanitizeDiagnostics(root, canaries) {
  const expanded = expandedCanaries(canaries);
  for (const file of await findFiles(root, () => true)) {
    const content = await readFile(file, "utf8");
    if (path.basename(file).endsWith("resource-lifecycle.json")) {
      await writeSanitizedResourceLifecycleJson(
        file,
        JSON.parse(content),
        expanded,
      );
      continue;
    }
    const sanitized = redactSecrets(content, expanded);
    if (sanitized !== content) await writeFile(file, sanitized, { mode: 0o600 });
  }
}

function addJournalCanaries(journal, canaries, ...values) {
  for (const value of values.flat()) {
    if (!value) continue;
    if (!canaries.includes(value)) canaries.push(value);
    for (const representation of canaryRepresentations(value)) {
      journal.addCanary(representation);
    }
  }
}

export async function finalizePackagingSmokeEvidence({
  diagnostics,
  diagnosticsOwnership,
  ownsDiagnostics,
  summary,
  journal,
  primaryError,
  cleanupErrors,
  signal,
  canaries,
  verifyOwnership = assertPackagingDiagnosticsOwnership,
  removeDiagnostics = removeOwnedTree,
  validateLifecycle = assertCompletedLifecycle,
  validateContents = async () => {
    await sanitizeDiagnostics(diagnostics, canaries);
    await ensurePrivateTree(diagnostics);
    await assertPrivateTree(diagnostics);
    assertNoCanaryLeak(await diagnosticContents(diagnostics), canaries);
  },
}) {
  const redactionCanaries = expandedCanaries(canaries);
  let ownershipVerified = false;
  let cancellationRecorded = false;
  const recordError = (error) => {
    if (error) cleanupErrors.push(error);
  };
  const observeCancellation = () => {
    if (!signal?.aborted) return false;
    if (!cancellationRecorded) {
      cancellationRecorded = true;
      if (!primaryError) {
        recordError(
          signal.reason instanceof Error
            ? signal.reason
            : new Error("packaging smoke cancelled"),
        );
      }
    }
    return true;
  };
  const terminalStatus = () =>
    signal?.aborted
      ? "cancelled"
      : primaryError || cleanupErrors.length
        ? "failed"
        : "passed";
  const refreshSummary = (status = terminalStatus()) => {
    summary.status = status;
    summary.cleanupErrors = cleanupErrors.map((error) =>
      redactSecrets(error.message, redactionCanaries),
    );
    if (status !== "running") delete summary.cleanupPending;
  };
  const persistSummary = () =>
    writeSanitizedJson(
      path.join(diagnostics, "summary.json"),
      summary,
      redactionCanaries,
    );
  const terminalLifecycle = (status) => {
    const snapshot = structuredClone(journal.state);
    snapshot.status = status;
    return snapshot;
  };
  const evidenceState = async (completionCommitted = false) => {
    let diagnosticsRetained = true;
    try {
      await lstat(diagnostics);
    } catch (error) {
      if (error.code === "ENOENT") diagnosticsRetained = false;
      else recordError(error);
    }
    return { summary, diagnosticsRetained, completionCommitted };
  };
  const persistTerminal = async (requestedStatus = terminalStatus()) => {
    observeCancellation();
    const requestedPass =
      requestedStatus === "passed" && terminalStatus() === "passed";
    if (requestedPass) {
      refreshSummary("running");
      summary.cleanupPending = "lifecycle-finalization";
      await persistSummary().catch(recordError);
      observeCancellation();
      if (terminalStatus() === "passed") {
        await journal.finish("passed").catch(recordError);
      }
      observeCancellation();
      if (terminalStatus() === "passed") {
        refreshSummary("passed");
        await persistSummary().catch(recordError);
        observeCancellation();
      }
    }
    if (!requestedPass || terminalStatus() !== "passed") {
      const status = terminalStatus();
      refreshSummary(status);
      await journal
        .finish(status, primaryError ?? cleanupErrors[0])
        .catch(recordError);
      observeCancellation();
      refreshSummary(terminalStatus());
      await persistSummary().catch(recordError);
      observeCancellation();
      refreshSummary(terminalStatus());
    }
  };

  observeCancellation();
  try {
    await verifyOwnership(diagnosticsOwnership);
    ownershipVerified = true;
  } catch (error) {
    recordError(error);
  }
  observeCancellation();
  if (!ownershipVerified) {
    refreshSummary();
    return evidenceState();
  }

  try {
    await validateContents();
  } catch (error) {
    recordError(error);
  }
  observeCancellation();
  try {
    validateLifecycle(terminalLifecycle(terminalStatus()));
  } catch (error) {
    recordError(error);
  }

  if (primaryError || cleanupErrors.length || !ownsDiagnostics) {
    await persistTerminal();
    return evidenceState(
      terminalStatus() === "passed" &&
        summary.status === "passed" &&
        journal.state.status === "passed" &&
        !signal?.aborted,
    );
  }

  // Automatic diagnostics removal is itself part of success. Persist only a
  // nonterminal, non-pass recovery record until verified removal completes.
  refreshSummary("running");
  summary.cleanupPending = "automatic-diagnostics-removal";
  try {
    await persistSummary();
    if (observeCancellation()) {
      await persistTerminal();
      return evidenceState();
    }
    await validateContents();
    if (observeCancellation()) {
      await persistTerminal();
      return evidenceState();
    }
    validateLifecycle(terminalLifecycle("passed"));
    await verifyOwnership(diagnosticsOwnership);
    if (observeCancellation()) {
      await persistTerminal();
      return evidenceState();
    }
    await removeDiagnostics(diagnostics);
    const cancelled = observeCancellation();
    refreshSummary(cancelled ? "cancelled" : "passed");
    return evidenceState(!cancelled);
  } catch (error) {
    recordError(error);
  }

  // A partially removed tree is never adopted. Rewrite terminal failure
  // evidence only if the original ownership marker still verifies.
  try {
    await verifyOwnership(diagnosticsOwnership);
    ownershipVerified = true;
  } catch (error) {
    ownershipVerified = false;
    recordError(error);
  }
  if (ownershipVerified) await persistTerminal("failed");
  else refreshSummary();
  return evidenceState();
}

async function runPackagingSmokeWithPrivateUmask({
  repositoryRoot = defaultRepositoryRoot,
  diagnosticsDirectory,
  environment = process.env,
  signal,
} = {}) {
  const startedAt = Date.now();
  const progress = createPackagingProgressReporter();
  const operationTimer = createPackagingOperationTimer();
  reportCpuModel();
  const cpu = createCpuMonitor();
  const { measure, recordWorker } = operationTimer;
  const workers = process.platform === "linux" && environment.GITHUB_ACTIONS === "true" &&
    environment.PACKAGING_RUNNER === "github-hosted" ? verificationBatch() : undefined;
  const requestedDiagnostics =
    diagnosticsDirectory ?? environment.MIGRATION_PACKAGING_SMOKE_DIAGNOSTICS_DIR;
  const protectedStoreRoot = await readObservedPnpmStore(repositoryRoot);
  const protectedRoots = await collectPackagingProtectedRoots(
    repositoryRoot,
    protectedStoreRoot,
  );
  const diagnosticsOwnership = await preparePackagingDiagnosticsDirectory(
    requestedDiagnostics,
    { protectedRoots },
  );
  const ownsDiagnostics = diagnosticsOwnership.removeOnSuccess;
  const diagnostics = diagnosticsOwnership.directory;

  const hostileSecret = `hostile-${randomBytes(18).toString("base64url")}`;
  const urlSecret = `url-${randomBytes(18).toString("base64url")}`;
  const filenameSecret = `filename-${randomBytes(18).toString("hex")}`;
  const userMarker = `Packaged${randomBytes(10).toString("hex")}`;
  const clientSecret = `client-${randomBytes(24).toString("base64url")}`;
  const sessionSecret = randomBytes(32).toString("hex");
  const canaries = [
    hostileSecret,
    urlSecret,
    filenameSecret,
    userMarker,
    clientSecret,
    sessionSecret,
  ];
  const journalCanaries = expandedCanaries(canaries);
  const journal = await createResourceLifecycleJournal(diagnostics, {
    canaries: journalCanaries,
  });
  let context;
  let ownedPrivateRootOwnership;
  let scratchOwnership;
  let privateRootRolledBack = false;
  let sourceSnapshot;
  let proxy;
  let stage;
  let administration;
  let database;
  let jwks;
  let secretDirectory;
  let primaryError;
  let finalization;
  const cleanupErrors = [];
  let boundedCleanupSignal;
  const getCleanupSignal = () => {
    boundedCleanupSignal ??= AbortSignal.timeout(120_000);
    return boundedCleanupSignal;
  };
  let summary = {
    schemaVersion: 1,
    status: "running",
    proof: "hosted-artifact-feasibility",
    startedAt: new Date().toISOString(),
  };

  try {
    throwIfAborted(signal);
    await journal.acquiring({
      id: "private-root",
      type: "packaging-private-root",
      owned: true,
      identity: {},
      recovery: `Verify the recorded path, nonce, and marker, then remove only that packaging root.`,
    });
    const scratch = process.platform === "linux" && environment.GITHUB_ACTIONS === "true" &&
      environment.PACKAGING_RUNNER === "github-hosted" && environment.CI_PACKAGING_SCRATCH;
    context = await prepareExecutionContext({
      allocateScratch: scratch ? async privateRoot => {
        scratchOwnership = await allocatePackagingScratch(scratch, journal, [...protectedRoots, diagnostics, privateRoot]);
        return scratchOwnership.directory;
      } : undefined,
      repositoryRoot,
      environment,
      diagnostics,
      signal,
      protectedRoots,
      measure,
      recordWorker,
      async onPrivateRoot(ownership) {
        ownedPrivateRootOwnership = ownership;
        await journal.acquired("private-root", {
          identity: {
            path: ownership.directory,
            markerPath: ownership.markerPath,
            nonce: ownership.nonce,
            mode: "preparing",
          },
        });
      },
    });
    await journal.acquired("private-root", {
      identity: { mode: context.mode },
    });
    summary.mode = context.mode;
    progress('context-prepared');

    const runtimeRoot = path.join(context.privateRoot, "runtime");
    const hostileCwd = path.join(runtimeRoot, "hostile-cwd");
    const toolHome = path.join(runtimeRoot, "tool-home");
    for (const directory of [runtimeRoot, hostileCwd, toolHome]) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await chmod(directory, 0o700);
    }
    await mkdir(path.join(hostileCwd, "src"), { recursive: true, mode: 0o700 });
    await Promise.all([
      writeFile(
        path.join(hostileCwd, ".env"),
        `AUTH0_CLIENT_SECRET=${hostileSecret}\nPORT=1\nAPP_HOST=0.0.0.0\n`,
        { mode: 0o600 },
      ),
      writeFile(
        path.join(hostileCwd, ".env.local"),
        `DATABASE_URL=postgresql://hostile:${urlSecret}@203.0.113.1:5432/hostile\n`,
        { mode: 0o600 },
      ),
      writeFile(
        path.join(hostileCwd, "src/schema.gql"),
        `type ${filenameSecret} { poisoned: String }\n`,
        { mode: 0o600 },
      ),
      writeFile(path.join(hostileCwd, filenameSecret), hostileSecret, {
        mode: 0o600,
      }),
    ]);

    proxy = await createStableLoopbackProxy();
    await journal.acquired({
      id: "stable-proxy",
      type: "loopback-http-proxy",
      owned: true,
      identity: { address: "127.0.0.1", port: proxy.port },
      recovery: `Close only the packaging proxy listener on its recorded loopback port.`,
    });

    const toolEnvironment = strictToolEnvironment(environment, {
      home: toolHome,
      corepackHome: context.corepackHome,
      storeRoot: context.storeRoot,
      proxyOrigin: proxy.origin,
    });
    const commandCanaries = expandedCanaries(canaries);
    const webBudget = await generatePackagingInputs(runtimeRoot, toolEnvironment, signal,
      (env, stop) => measure('prisma-generate', () => runCommand(assertApprovedPackagingChildCommand(
        "prisma-generate", ["pnpm", "--filter", "backend", "prisma:generate"],
      ), {
        cwd: context.sourceRoot, env, timeoutMs: 120_000,
        logPath: path.join(diagnostics, "prisma-generate.log"), canaries: commandCanaries, signal: stop,
      })),
      (env, stop, timeoutMs) => measure('web-build', () => runCommand(assertApprovedPackagingChildCommand(
        "web-prebuild", ["pnpm", "--filter", "web", "run", "prebuild"],
      ), {
        cwd: context.sourceRoot, env, timeoutMs,
        logPath: path.join(diagnostics, "web-prebuild.log"), canaries: commandCanaries, signal: stop,
      })),
    );
    const build = async (stop, yieldToWeb) => {
      const finishBuild = cpu.begin('build');
      await buildPackagingOutputs(runtimeRoot, toolEnvironment, stop,
        (env, childSignal) => measure('backend-build', () => runCommand(assertApprovedPackagingChildCommand(
          "backend-build", [...(yieldToWeb ? ["/usr/bin/nice", "-n", "5"] : []),
            "pnpm", "--filter", "backend", "build"], { yieldToWeb },
        ), {
          cwd: context.sourceRoot, env, timeoutMs: 300_000,
          logPath: path.join(diagnostics, "backend-build.log"),
          canaries: commandCanaries, signal: childSignal,
        })),
        (env, childSignal) => measure('web-build', () => runCommand(assertApprovedPackagingChildCommand(
          "web-build", ["pnpm", "--filter", "web", "exec", "node", "../../scripts/local-migration/build-next.mjs"],
        ), {
          cwd: context.sourceRoot, env: webBuildEnvironment(env, yieldToWeb), timeoutMs: webBudget,
          logPath: path.join(diagnostics, "web-build.log"),
          canaries: commandCanaries, signal: childSignal,
        })),
      );
      finishBuild();
    };
    const browserEnvironment = await preparePackagingBuild(environment, diagnostics, signal, build, { mode: context.mode });
    await reportNextBuild(path.join(context.sourceRoot, "apps/web/.next"));
    sourceSnapshot = await measure('source-snapshot', () => captureCallerIntegrity(
      [context.sourceRoot, context.corepackHome],
      { signal, sourceRoot: context.sourceRoot },
    ));
    progress('build-complete');

    await journal.acquiring({
      id: "sealed-stage",
      type: "read-only-packaged-stage",
      owned: true,
      identity: {},
      recovery: `Remove only the stage nested beneath the journal-owned packaging root.`,
    });
    stage = await assembleAndSealStage({
      sourceRoot: context.sourceRoot,
      privateRoot: context.buildRoot ?? context.privateRoot,
      diagnostics,
      environment,
      toolEnvironment,
      proxyOrigin: proxy.origin,
      storeRoot: context.storeRoot,
      signal,
      measure,
      recordWorker,
    });
    await journal.acquired("sealed-stage", {
      identity: {
        manifestSha256: stage.sealed.manifestSha256,
        stageTreeSha256: stage.sealed.stageTreeSha256,
      },
    });
    const checkStage = () => measure('stage-verify', async () => {
      const finishVerify = cpu.begin('verify');
      try {
        return await verifySealedStage(stage.stageRoot, stage.sealed, recordWorker, workers?.take);
      } finally {
        finishVerify();
        await workers?.close();
      }
    });
    const beginProbe = createPackagingProbeTimer();
    const verifyArtifact = async probe => {
      probe?.verification();
      try {
        const verified = await checkStage();
        if (!signal?.aborted) workers?.warm();
        return verified;
      } finally {
        probe?.finish();
      }
    };
    await verifyArtifact();
    progress('stage-sealed');

    administration = await prepareTestAdministration({
      repositoryRoot: context.sourceRoot,
      diagnosticsDirectory: diagnostics,
      environment,
      signal,
      cleanupSignal: getCleanupSignal,
      lifecycle: journal,
    });
    try {
      const password = new URL(administration.administrationUrl).password;
      if (password) {
        addJournalCanaries(journal, canaries, password);
        try {
          addJournalCanaries(journal, canaries, decodeURIComponent(password));
        } catch {}
      }
    } catch {}
    database = await createIsolatedTestDatabase(
      context.sourceRoot,
      administration.administrationUrl,
      {
        signal,
        cleanupSignal: getCleanupSignal,
        lifecycle: journal,
      },
    );
    const databaseToolEnvironment = strictToolEnvironment(environment, {
      home: toolHome,
      corepackHome: context.corepackHome,
      storeRoot: context.storeRoot,
      databaseUrl: database.databaseUrl,
      proxyOrigin: proxy.origin,
    });
    const migrateDatabase = (databaseUrl, logName) =>
      runCommand(
        assertApprovedPackagingChildCommand(
          "database-migrate",
          [
            "pnpm",
            "--filter",
            "backend",
            "exec",
            "prisma",
            "migrate",
            "deploy",
          ],
        ),
        {
          cwd: context.sourceRoot,
          env: strictToolEnvironment(environment, {
            home: toolHome,
            corepackHome: context.corepackHome,
            storeRoot: context.storeRoot,
            databaseUrl,
            proxyOrigin: proxy.origin,
          }),
          timeoutMs: 120_000,
          logPath: path.join(diagnostics, logName),
          canaries: expandedCanaries(canaries),
          signal,
        },
      );
    await migrateDatabase(database.databaseUrl, "database-migrate.log");
    const seedCatalog = (attempt) =>
      runCommand(
        assertApprovedPackagingChildCommand(
          "database-seed",
          [
            "pnpm",
            "--filter",
            "backend",
            "exec",
            "ts-node",
            "prisma/seed-catalog-smoke.ts",
          ],
        ),
        {
          cwd: context.sourceRoot,
          env: databaseToolEnvironment,
          timeoutMs: 120_000,
          logPath: path.join(diagnostics, `database-seed-${attempt}.log`),
          canaries: expandedCanaries(canaries),
          signal,
        },
      );

    secretDirectory = path.join(runtimeRoot, "synthetic-secrets");
    await mkdir(secretDirectory, { recursive: true, mode: 0o700 });
    await chmod(secretDirectory, 0o700);
    await journal.acquired({
      id: "synthetic-secrets",
      type: "synthetic-credential-directory",
      owned: true,
      identity: {},
      recovery: `Remove only the synthetic secret directory beneath the owned packaging root.`,
    });
    const tls = await createTlsFixture(
      context.sourceRoot,
      secretDirectory,
      diagnostics,
      signal,
      toolEnvironment,
    );
    const { privateKey: signingPrivateKey, publicKey: signingPublicKey } =
      generateKeyPairSync("rsa", { modulusLength: 2048 });
    const kid = `packaging-${randomBytes(8).toString("hex")}`;
    jwks = await startJwksFixture({
      key: tls.key,
      certificate: tls.certificate,
      signingPublicKey,
      kid,
    });
    await journal.acquired({
      id: "synthetic-jwks",
      type: "loopback-synthetic-jwks",
      owned: true,
      identity: { address: "127.0.0.1", port: jwks.port },
      recovery: `Close only the recorded synthetic JWKS listener.`,
    });
    const issuer = `https://127.0.0.1:${jwks.port}/`;
    const auth = {
      domain: `127.0.0.1:${jwks.port}`,
      issuer,
      audience: packagingAudience,
      clientId: "packaging-smoke-client",
      clientSecret,
      sessionSecret,
      caCertificate: tls.caCertificate,
    };
    const token = createSignedTestToken({
      privateKey: signingPrivateKey,
      kid,
      issuer,
      audience: packagingAudience,
      subject: "packaging-smoke@clients",
      clientId: auth.clientId,
      scopes: [
        "preferences:read",
        "preferences:write",
        "preferences:suggest",
        "preferences:define",
      ],
    });
    addJournalCanaries(journal, canaries, token);

    const occupiedPort = await runOccupiedPortFailure({
      stage,
      hostileCwd,
      runtimeRoot,
      proxy,
      databaseUrl: database.databaseUrl,
      auth,
      diagnostics,
      canaries,
      journal,
      signal,
    });
    const partialStart = await runPartialStartCleanup({
      stage,
      hostileCwd,
      runtimeRoot,
      proxy,
      databaseUrl: database.databaseUrl,
      auth,
      diagnostics,
      canaries,
      journal,
      signal,
    });
    const startupSignals = await runStartupSignalMatrix({
      stage,
      hostileCwd,
      runtimeRoot,
      proxy,
      databaseUrl: database.databaseUrl,
      auth,
      diagnostics,
      canaries,
      journal,
      signal,
    });
    const orphanRegression = await runOrphanRegression({
      runtimeRoot,
      hostileCwd,
      diagnostics,
      canaries,
      journal,
      signal,
    });
    progress('startup-probes-complete');

    const generations = [];
    for (const generation of [1, 2]) {
      await seedCatalog(generation);
      generations.push(
        await probeGeneration({
          generation,
          proxy,
          stage,
          hostileCwd,
          runtimeRoot,
          databaseUrl: database.databaseUrl,
          auth,
          token,
          marker: userMarker,
          canaries,
          diagnostics,
          journal,
          signal,
        }),
      );
      progress(`hosted-generation-${generation}-complete`);
    }
    assert.equal(generations[0].principalId, generations[1].principalId);
    assert.deepEqual(
      assertCatalogState(generations[0].catalog),
      assertCatalogState(generations[1].catalog),
    );
    assert.equal(generations[0].catalog.length, expectedCatalogCount);
    const isolationFailures = generations.flatMap(
      (generation) => generation.isolationFailures,
    );
    const localIdentity = await runLocalIdentitySmoke({
      repositoryRoot: context.sourceRoot,
      entrypoint: stage.localIdentityEntrypoint,
      cwd: hostileCwd,
      home: path.join(runtimeRoot, "local-identity-home"),
      temporaryDirectory: path.join(runtimeRoot, "local-identity-tmp"),
      stateParent: secretDirectory,
      tlsParent: secretDirectory,
      caPem: await readFile(tls.caCertificate, "utf8"),
      serverKey: tls.key,
      serverCertificate: tls.certificate,
      diagnosticsDirectory: diagnostics,
      journal,
      canaries,
      environment,
      signal,
      migrateDatabase: (localDatabaseUrl) =>
        migrateDatabase(
          localDatabaseUrl,
          "local-identity-database-migrate.log",
        ),
      verifyArtifact, beginProbe,
    });
    progress('local-identity-complete');
    const localDatabase = await runLocalDatabaseSmoke({
      entrypoint: stage.localDatabaseEntrypoint,
      cwd: hostileCwd,
      home: path.join(runtimeRoot, "local-database-home"),
      temporaryDirectory: path.join(runtimeRoot, "local-database-tmp"),
      stateParent: secretDirectory,
      journal,
      environment,
      signal,
      verifyArtifact, beginProbe,
    });
    progress('local-database-complete');
    const localModel = await runLocalModelSmoke({
      entrypoint: stage.localDatabaseEntrypoint, cwd: hostileCwd,
      home: path.join(runtimeRoot, 'local-model-home'), temporaryDirectory: path.join(runtimeRoot, 'local-model-tmp'),
      stateParent: secretDirectory, journal, environment, signal,
      verifyArtifact, beginProbe,
    });
    progress('local-model-complete');
    const localMcp = await runLocalMcpSmoke({
      entrypoint: stage.localMcpEntrypoint, cwd: hostileCwd,
      home: path.join(runtimeRoot, 'local-mcp-home'), temporaryDirectory: path.join(runtimeRoot, 'local-mcp-tmp'),
      stateParent: secretDirectory, journal, environment, signal,
      verifyArtifact, beginProbe,
    });
    progress('local-mcp-complete');
    const localUi = await runLocalUiSmoke({
      webRoot: stage.stageLocalUi, repositoryRoot: context.sourceRoot, cwd: hostileCwd,
      // Chromium appends its singleton socket path to TMPDIR. Keep this short
      // enough for Linux's 108-byte sockaddr_un, inside the same owned tree.
      home: path.join(runtimeRoot, 'local-ui-home'), temporaryDirectory: path.join(runtimeRoot, 'ui'),
      stateParent: secretDirectory, journal, environment: browserEnvironment, signal,
      verifyArtifact, beginProbe,
    });
    progress('local-ui-complete');
    assert.equal(localDatabase.sqlite, stage.native.sqlite.version);
    assert.equal(localDatabase.sourceId, stage.native.sqlite.sourceId);
    assert.equal(
      localDatabase.compileOptionsDigest,
      stage.native.sqlite.compileOptionsDigest,
    );
    await checkStage();
    await measure('source-verify', () => assertCallerIntegrity(sourceSnapshot, { sourceRoot: context.sourceRoot, signal }));
    assert.equal(
      await readFile(path.join(hostileCwd, "src/schema.gql"), "utf8"),
      `type ${filenameSecret} { poisoned: String }\n`,
    );
    await assertPrivateTree(runtimeRoot);
    progress('runtime-verified');

    summary = {
      ...summary,
      status: "passed",
      finishedAt: new Date().toISOString(),
      elapsedMs: Date.now() - startedAt,
      platform: process.platform,
      architecture: process.arch,
      node: process.version,
      pnpm: EXPECTED_PNPM_VERSION,
      manifestSha256: stage.sealed.manifestSha256,
      stageTreeSha256: stage.sealed.stageTreeSha256,
      publicPresent: stage.sealed.manifest.publicPresent,
      native: stage.native,
      occupiedPort,
      partialStart,
      startupSignals,
      orphanRegression,
      localIdentity,
      localDatabase,
      localModel,
      localMcp,
      localUi,
      seedRuns: 2,
      networkIsolationFailures: isolationFailures,
      generations: generations.map((generation) => ({
        generation: generation.generation,
        principalStable: generation.principalId === generations[0].principalId,
        catalogCount: generation.catalog.length,
        backend: generation.backend,
        web: generation.web,
        explicitMcpResource: generation.explicitMcpResource,
        explicitMcpAllowedOrigins: generation.explicitMcpAllowedOrigins,
        listenerEvidenceMethod: generation.isolationMethod,
        listenerEvidenceCount: generation.isolation.length,
        listenerEvidence: generation.isolation,
      })),
      selectedRouteProofOnly: true,
      zeroEgressClaim: false,
    };
    if (isolationFailures.length) {
      throw new Error(
        `network-isolation evidence is inconclusive for ${isolationFailures.length} listener/address probes; first: ${isolationFailures[0]}`,
      );
    }
  } catch (error) {
    if (
      error?.allocationRolledBack &&
      error.ownership?.directory === ownedPrivateRootOwnership?.directory
    ) {
      privateRootRolledBack = true;
    }
    primaryError = error;
    progress('failed');
    summary = {
      ...summary,
      status: signal?.aborted ? "cancelled" : "failed",
      finishedAt: new Date().toISOString(),
      elapsedMs: Date.now() - startedAt,
      failure: redactSecrets(error?.message ?? error, expandedCanaries(canaries)),
    };
  } finally {
    progress('cleanup-started');
    try { await workers?.close(); }
    catch (error) { cleanupErrors.push(error); }
    const cleanupSignal = getCleanupSignal();
    if (database && administration && context) {
      let error;
      try {
        await dropIsolatedTestDatabase(
          context.sourceRoot,
          administration.administrationUrl,
          database.databaseName,
          {
            expectedOwnershipMarker: database.ownershipMarker,
            signal: cleanupSignal,
          },
        );
      } catch (cleanupError) {
        error = cleanupError;
        cleanupErrors.push(cleanupError);
      }
      await journal.cleanupFinished("database", {
        status: error ? "failed" : "removed",
        error,
      }).catch((journalError) => cleanupErrors.push(journalError));
    }
    if (administration) {
      let error;
      try {
        await administration.cleanup({ signal: cleanupSignal });
      } catch (cleanupError) {
        error = cleanupError;
        cleanupErrors.push(cleanupError);
      }
      const id = administration.containerName ? "container" : "administration";
      await journal.cleanupFinished(id, {
        status: error
          ? "failed"
          : administration.containerName
            ? "removed"
            : "not-owned",
        error,
      }).catch((journalError) => cleanupErrors.push(journalError));
    }
    if (jwks) {
      let error;
      try {
        await jwks.close();
      } catch (cleanupError) {
        error = cleanupError;
        cleanupErrors.push(cleanupError);
      }
      await journal.cleanupFinished("synthetic-jwks", {
        status: error ? "failed" : "closed",
        error,
      }).catch((journalError) => cleanupErrors.push(journalError));
    }
    if (proxy) {
      let error;
      try {
        await proxy.close();
      } catch (cleanupError) {
        error = cleanupError;
        cleanupErrors.push(cleanupError);
      }
      await journal.cleanupFinished("stable-proxy", {
        status: error ? "failed" : "closed",
        error,
      }).catch((journalError) => cleanupErrors.push(journalError));
    }
    if (sourceSnapshot) {
      try {
        await measure('source-verify', () => assertCallerIntegrity(sourceSnapshot, { sourceRoot: context.sourceRoot, signal: cleanupSignal }));
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    const privateRootOwnership =
      context?.privateRootOwnership ?? ownedPrivateRootOwnership;
    const privateRoot = privateRootOwnership?.directory;
    if (privateRoot) {
      if (privateRootRolledBack) {
        try {
          const privateResource = journal.state.resources.find(
            (item) => item.id === "private-root",
          );
          if (privateResource?.status === "acquiring") {
            await journal.acquired("private-root", {
              identity: { mode: "preparation-rolled-back" },
            });
          }
          await journal.cleanupFinished("private-root", { status: "removed" });
        } catch (error) {
          cleanupErrors.push(error);
        }
      } else {
        try {
          await measure('private-root-removal', () => measureWrites('remove', () =>
            removePackagingRoots(privateRootOwnership, scratchOwnership, journal)));
          for (const id of ["sealed-stage", "synthetic-secrets"]) {
            const resource = journal.state.resources.find((item) => item.id === id);
            if (!resource) continue;
            if (resource.status === "acquiring") await journal.acquired(id);
            await journal.cleanupFinished(id, { status: "removed" });
          }
          const privateResource = journal.state.resources.find(
            (item) => item.id === "private-root",
          );
          if (privateResource?.status === "acquiring") {
            await journal.acquired("private-root", {
              identity: { mode: context?.mode ?? "preparation-failed" },
            });
          }
          await journal.cleanupFinished("private-root", { status: "removed" });
        } catch (error) {
          cleanupErrors.push(error);
          const scratchRemoved = journal.state.resources.some(item =>
            item.id === "build-root" && item.cleanup?.status === "removed");
          for (const id of [
            scratchOwnership && !scratchRemoved ? "build-root" : null,
            journal.state.resources.some((item) => item.id === "sealed-stage")
              ? "sealed-stage"
              : null,
            journal.state.resources.some((item) => item.id === "synthetic-secrets")
              ? "synthetic-secrets"
              : null,
            "private-root",
          ].filter(Boolean)) {
            try {
              if (id === "sealed-stage" && scratchRemoved) {
                await journal.cleanupFinished(id, { status: "removed" });
              } else {
                await journal.cleanupFinished(id, { status: "failed", error });
              }
            } catch (journalError) {
              cleanupErrors.push(journalError);
            }
          }
        }
      }
      if (context) {
        try {
          if (sourceSnapshot && context.mode === "aggregate-gate") {
            await measure('source-verify', () => assertCallerIntegrity(sourceSnapshot, { sourceRoot: context.sourceRoot, signal: cleanupSignal }));
          }
          await measure('caller-verify', () => assertCallerIntegrity(context.callerIntegrity, {
            signal: cleanupSignal, parallel: true, recordWorker, callerStores: context.callerStores,
          }));
          if (
            context.callerStatusBefore &&
            !(
              await callerStatus(
                repositoryRoot,
                cleanupSignal,
                context.gitEnvironment,
              )
            ).equals(context.callerStatusBefore)
          ) {
            throw new Error("caller Git status changed during packaging smoke");
          }
        } catch (error) {
          cleanupErrors.push(error);
        }
      }
    }
    if (!cleanupErrors.length) progress('cleanup-complete');
    finalization = await finalizePackagingSmokeEvidence({
      diagnostics,
      diagnosticsOwnership,
      ownsDiagnostics,
      summary,
      journal,
      primaryError,
      cleanupErrors,
      signal,
      canaries,
    });
    progress('finalization-complete');
    operationTimer.finish(context?.dependencyCounts, stage?.sealed?.manifest?.inventory);
    cpu.report();
  }

  if (
    signal?.aborted &&
    !finalization?.completionCommitted &&
    !primaryError &&
    !cleanupErrors.some((error) => error === signal.reason)
  ) {
    cleanupErrors.push(
      signal.reason instanceof Error
        ? signal.reason
        : new Error("packaging smoke cancelled before success commit"),
    );
  }

  const combined = combineFailures(primaryError, cleanupErrors, "packaging smoke");
  if (combined) {
    progress('failed');
    const sanitized = createSanitizedPackagingError(combined, canaries);
    console.error(
      finalization?.diagnosticsRetained
        ? `packaging-smoke: sanitized diagnostics retained at ${diagnostics}`
        : `packaging-smoke: diagnostics were removed before failure was observed (${diagnostics})`,
    );
    throw sanitized;
  }
  console.log(
    `packaging-smoke: ok; platform=${process.platform} architecture=${process.arch} ` +
      `node=${process.version} pnpm=${EXPECTED_PNPM_VERSION} ` +
      `manifest=${summary.manifestSha256} stage=${summary.stageTreeSha256} ` +
      `selected-route-proof=true zero-egress-claim=false elapsedMs=${summary.elapsedMs}`,
  );
  return summary;
}

export async function withPrivateFileCreationMask(operation) {
  const previousUmask = process.umask(0o077);
  try {
    return await operation();
  } finally {
    process.umask(previousUmask);
  }
}

export async function runPackagingSmoke(options) {
  return withPrivateFileCreationMask(() =>
    runPackagingSmokeWithPrivateUmask(options),
  );
}

async function main() {
  const cancellation = createSignalAbortController();
  try {
    await runPackagingSmoke({ signal: cancellation.signal });
  } catch (error) {
    console.error(`packaging-smoke: failed: ${redactSecrets(error?.message ?? error)}`);
    process.exitCode = error?.exitCode ?? 1;
  } finally {
    cancellation.dispose();
  }
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  await main();
}
