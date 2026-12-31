import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const repositoryRoot = path.resolve(import.meta.dirname, "../..");
const packageManager =
  "pnpm@10.25.0+sha512.5e82639027af37cf832061bcc6d639c219634488e0f2baebe785028a793de7b525ffcd3f7ff574f5e9860654e098fe852ba8ac5dd5cefe1767d23a020a92f501";

async function readJson(relativePath) {
  return JSON.parse(
    await readFile(path.join(repositoryRoot, relativePath), "utf8"),
  );
}

test("disposable production web builds can use memory cache without changing tracing or compiler workers", async () => {
  const configUrl = new URL("../../apps/web/next.config.mjs", import.meta.url);
  const script = `
    const {default: config} = await import(process.argv[1]);
    const webpack = {cache: {type: "filesystem"}, sentinel: true};
    process.stdout.write(JSON.stringify({
      cache: config.webpack?.(webpack) ?? webpack, custom: !!config.webpack,
      experimental: config.experimental, output: config.output,
      root: config.outputFileTracingRoot, excludes: config.outputFileTracingExcludes,
    }));
  `;
  for (const [ci, mode, cache, active] of [
    ["1", "production", "memory", true],
    ["true", "production", "memory", true], ["true", "production", "", false],
    ["true", "development", "memory", false], ["", "production", "memory", false],
  ]) {
    const { stdout } = await execFileAsync(process.execPath, ["--input-type=module", "-e", script, configUrl.href], {
      env: { CI: ci, NODE_ENV: mode, CR_CI_WEBPACK_CACHE: cache },
    });
    const result = JSON.parse(stdout);
    assert.equal(result.custom, active);
    assert.deepEqual(result.cache, { cache: { type: active ? "memory" : "filesystem" }, sentinel: true });
    assert.equal(result.experimental.webpackBuildWorker, active ? true : undefined);
    assert.equal(result.experimental.parallelServerBuildTraces, true);
    assert.equal(result.experimental.parallelServerCompiles, true);
    assert.equal(result.output, "standalone");
    assert.equal(result.root, repositoryRoot);
    assert.equal(result.excludes, undefined);
  }
});

test("trace cache stays inside real immutable dependencies and a single trace invocation", async t => {
  const { default: { cacheLookups } } = await import("./trace-worker.cjs");
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "next-trace-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  const store = path.join(base, "node_modules/.pnpm");
  const root = path.join(store, "dep/node_modules/dep");
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, "package.json"), "{}");
  await writeFile(path.join(root, "index.js"), "code");
  await writeFile(path.join(base, "package.json"), "mutable");
  await symlink(base, path.join(root, "workspace"));
  await symlink(path.join(base, "package.json"), path.join(root, "linked"));
  let calls = 0;
  const read = async () => ++calls;
  const options = { base, readFile: read, stat: read, readlink: read, ignore: () => true };
  const cache = cacheLookups(options);
  assert.equal(cache.ignore, options.ignore);
  const file = path.join(root, "package.json");
  for (const key of ["stat", "readlink", "readFile"]) {
    const [a, b] = await Promise.all([cache[key](file), cache[key](file)]);
    assert.equal(a, b);
    assert.equal(await cache[key](file), a);
    assert.notEqual(await cacheLookups(options)[key](file), a);
  }
  assert.equal(calls, 6);
  for (const mutable of [path.join(root, "linked"), path.join(root, "workspace/package.json"),
    path.join(base, "package.json"), path.join(base, ".next/package.json"), store + "-other/package.json",
    root + "/../dep/package.json", path.join(root, "missing")]) {
    assert.notEqual(await cache.stat(mutable), await cache.stat(mutable));
  }
  const code = path.join(root, "index.js");
  assert.notEqual(await cache.readFile(code), await cache.readFile(code));
  let attempts = 0;
  const unstable = cacheLookups({ ...options, stat: async () => {
    if (++attempts === 1) throw new Error("no result");
    return attempts === 2 ? null : attempts;
  } });
  await assert.rejects(unstable.stat(file), /no result/);
  assert.equal(await unstable.stat(file), null);
  assert.equal(await unstable.stat(file), 3);
  const other = path.join(base, "other");
  await mkdir(other);
  await symlink(path.join(base, "node_modules"), path.join(other, "node_modules"));
  const linked = cacheLookups({ ...options, base: other });
  const escaped = path.join(other, "node_modules/.pnpm/dep/node_modules/dep/package.json");
  assert.notEqual(await linked.stat(escaped), await linked.stat(escaped));
});

test("pinned trace uses real store metadata only for canonical nonlinks and counts avoided callbacks", async t => {
  const { default: { traceFiles } } = await import("./trace-worker.cjs");
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "next-metadata-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, "node_modules/.pnpm/dep/node_modules/dep");
  const file = path.join(root, "package.json");
  await mkdir(root, { recursive: true });
  await writeFile(file, "{}");
  await symlink(file, path.join(root, "link"));
  await symlink(root, path.join(root, "workspace"));
  const fallback = async () => { throw new Error("original callback"); };
  let reads = 0;
  const options = { base, stat: fallback, readlink: fallback,
    readFile: async p => { reads++; return readFile(p, "utf8"); } };
  const hits = { statHits: 0, readlinkHits: 0, packageHits: 0 };
  const run = () => traceFiles(hits, (_, callbacks) => callbacks, [], options);
  const cache = run();
  const [first, second] = await Promise.all([cache.stat(file), cache.stat(file)]);
  assert.equal(first, second);
  assert.equal(first.isFile(), true);
  assert.equal(first.size, 2);
  assert.equal((await cache.stat(root)).isDirectory(), true);
  assert.equal(await cache.readlink(file), null);
  assert.equal(await cache.readlink(root), null);
  assert.deepEqual(await Promise.all([cache.readFile(file), cache.readFile(file)]), ["{}", "{}"]);
  assert.equal(reads, 1);
  for (const dir of [".next", ".prisma", ".cache"]) {
    await mkdir(path.join(root, dir));
    await writeFile(path.join(root, dir, "file"), "");
  }
  for (const name of ["link", "workspace/", "workspace/package.json", "missing", "../dep/package.json",
    ".next", ".next/file", ".prisma", ".prisma/file", ".cache", ".cache/file"]) {
    await assert.rejects(cache.stat(root + "/" + name), /original callback/);
    await assert.rejects(cache.readlink(root + "/" + name), /original callback/);
  }
  assert.deepEqual(hits, { statHits: 3, readlinkHits: 2, packageHits: 1 });
  await writeFile(file, "changed");
  assert.equal((await run().stat(file)).size, 7);
  assert.equal(await run().readFile(file), "changed");
});

test("warm trace hits remain exact, callback-specific and scoped to one collector", async t => {
  const { default: { traceFiles } } = await import("./trace-worker.cjs");
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "trace-exact-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, "node_modules/.pnpm/dep");
  await mkdir(root, { recursive: true });
  const file = path.join(root, "index.js");
  const manifest = path.join(root, "package.json");
  await writeFile(file, "a");
  await writeFile(manifest, "{}");
  const hits = { statHits: 0, readlinkHits: 0, packageHits: 0 };
  let reads = 0;
  const run = () => traceFiles(hits, (_, callbacks) => callbacks, [], {
    base, stat: async () => "stat", readlink: async () => "link",
    readFile: async p => p === manifest ? ++reads === 1 ? null : "{}" : "original",
  });
  const cache = run();
  for (let i = 0; i < 3; i++) {
    assert.equal(await cache.readlink(file), null);
    assert.equal((await cache.stat(file)).size, 1);
    assert.equal(await cache.readFile(file), "original");
    assert.equal(await cache.stat(root + "/./index.js"), "stat");
    assert.equal(await cache.readlink(file + "/"), "link");
    assert.equal(await cache.readFile(manifest), i ? "{}" : null);
  }
  assert.equal(reads, 2);
  assert.deepEqual(hits, { statHits: 3, readlinkHits: 3, packageHits: 1 });
  await writeFile(file, "ab");
  assert.equal((await run().stat(file)).size, 2);
});

test("pinned trace reuses only exact, verified nonlink directory answers for the three store ancestors", async t => {
  const { default: { traceFiles } } = await import("./trace-worker.cjs");
  const tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), "trace-ancestors-")));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const base = path.join(tmp, "repo"), modules = path.join(base, "node_modules"), store = path.join(modules, ".pnpm");
  await mkdir(store, { recursive: true });
  const hits = { statHits: 0, readlinkHits: 0, packageHits: 0 };
  const original = async () => "fallback";
  const run = root => traceFiles(hits, (_, callbacks) => callbacks, [], {
    base: root, stat: original, readlink: original, readFile: original,
  });
  const cache = run(base);
  for (const dir of [base, modules, store]) {
    assert.deepEqual(await Promise.all([cache.readlink(dir), cache.readlink(dir)]), [null, null]);
    assert.equal(await cache.stat(dir), "fallback");
    assert.equal(await cache.readlink(dir + "/"), "fallback");
  }
  for (const other of [tmp, base + "/.", base + "/app", base + "/node_modules/../node_modules"])
    assert.equal(await cache.readlink(other), "fallback");
  const link = path.join(tmp, "link");
  await symlink(base, link);
  for (const dir of [link, link + "/node_modules", link + "/node_modules/.pnpm"])
    assert.equal(await run(link).readlink(dir), "fallback");
  const alias = path.join(tmp, "alias");
  await symlink(tmp, alias);
  assert.equal(await run(alias + "/repo").readlink(alias + "/repo"), "fallback");
  await rm(store, { recursive: true });
  assert.equal(await run(base).readlink(store), "fallback");
  await writeFile(store, "file");
  assert.equal(await run(base).readlink(store), "fallback");
  await rm(store);
  await symlink(tmp, store);
  assert.equal(await run(base).readlink(store), "fallback");
  assert.deepEqual(hits, { statHits: 0, readlinkHits: 6, packageHits: 0 });
});

test("only disposable web commands opt into memory caching and pinned worker interception", async () => {
  const { webBuildEnvironment, withTraceShutdown } = await import("./build-next.mjs");
  const { default: { instrumentCollector } } = await import("./trace-worker.cjs");
  const env = { NODE_ENV: "production", CI: "1" };
  const hosted = webBuildEnvironment(env, true);
  assert.equal(hosted.CR_CI_WEBPACK_CACHE, "memory");
  assert.deepEqual(webBuildEnvironment(hosted, false), env);
  assert.deepEqual(env, { NODE_ENV: "production", CI: "1" });
  const source = await readFile(path.join(repositoryRoot, "apps/web/node_modules/next/dist/build/index.js"), "utf8");
  const collector = await readFile(path.join(repositoryRoot, "apps/web/node_modules/next/dist/build/collect-build-traces.js"), "utf8");
  assert.match(instrumentCollector(collector), /traceFiles/);
  assert.throws(() => instrumentCollector(collector + " "), /Review/);
  assert.match(withTraceShutdown(source, true), /trace-worker\.cjs/);
  assert.doesNotMatch(withTraceShutdown(source), /trace-worker\.cjs/);
});

test("only the web build applies the pinned Next trace worker shutdown fix", async () => {
  const { withTraceShutdown } = await import("./build-next.mjs");
  const manifest = await readJson("apps/web/package.json");
  assert.equal(manifest.scripts.build, "node ../../scripts/local-migration/build-next.mjs");
  assert.equal(manifest.scripts.postbuild, undefined, "Include new lifecycle work in the split CI web build");
  const source = await readFile(path.join(repositoryRoot, "apps/web/node_modules/next/dist/build/index.js"), "utf8");
  const expected = "}).finally(()=>nextBuildSpan.traceChild('ci-trace-shutdown').traceAsyncFn(()=>buildTraceWorker.end()))).catch((err)=>{";
  const fixed = withTraceShutdown(source);
  assert.equal(fixed.split(expected).length, 2);
  const start = "nextBuildSpan.traceChild('ci-trace-collection').traceAsyncFn(()=>buildTraceWorker.collectBuildTraces(";
  const wait = "await nextBuildSpan.traceChild('ci-trace-wait').traceAsyncFn(()=>buildTracesPromise);";
  assert.equal(fixed.split(start).length, 2);
  assert.equal(fixed.split(wait).length, 2);
  assert.equal(fixed.replace(expected, "}).catch((err)=>{").replace(start, "buildTraceWorker.collectBuildTraces(")
    .replace(wait, "await buildTracesPromise;"), source);
  for (const changed of [source + source, source.replace("buildTraceWorker", "other"), fixed, ""]) {
    assert.throws(() => withTraceShutdown(changed), /review.*Next/i);
  }
  assert.doesNotMatch(await readFile(path.join(repositoryRoot, "pnpm-workspace.yaml"), "utf8"),
    /next@15\.5\.7/);
});

function actionSelections(workflowText, actionName) {
  const lines = workflowText.split(/\r?\n/);
  const selections = [];

  for (let index = 0; index < lines.length; index += 1) {
    const use = lines[index].match(/^(\s*)- uses:\s*([^@\s]+)@([^\s]+)\s*$/);
    if (!use || use[2] !== actionName) continue;

    const stepIndent = use[1].length;
    const inputs = new Map();
    for (let next = index + 1; next < lines.length; next += 1) {
      const line = lines[next];
      if (line.trim() === "") continue;
      const indentation = line.match(/^\s*/)[0].length;
      if (indentation <= stepIndent) break;
      const input = line.match(/^\s+([\w-]+):\s*['\"]?([^'\"]+?)['\"]?\s*$/);
      if (input) inputs.set(input[1], input[2]);
    }

    selections.push({ ref: use[3], inputs });
  }

  return selections;
}

test("the repository pins the exact Node and pnpm contract", async () => {
  const [packageJson, nvmrc, npmrc] = await Promise.all([
    readJson("package.json"),
    readFile(path.join(repositoryRoot, ".nvmrc"), "utf8"),
    readFile(path.join(repositoryRoot, ".npmrc"), "utf8"),
  ]);

  assert.equal(nvmrc, "24.21.0\n");
  assert.equal(packageJson.packageManager, packageManager);
  assert.deepEqual(packageJson.engines, {
    node: "24.21.0",
    pnpm: "10.25.0",
  });
  assert.deepEqual(
    new Set(npmrc.trim().split("\n")),
    new Set([
      "engine-strict=true",
      "package-manager-strict=true",
      "package-manager-strict-version=true",
      "manage-package-manager-versions=false",
    ]),
  );

  const gitignore = await readFile(
    path.join(repositoryRoot, ".gitignore"),
    "utf8",
  );
  assert.doesNotMatch(gitignore, /^\.nvmrc$/m);
});

test("the checker accepts only Node 24.21.0 and pnpm 10.25.0", async () => {
  const { TOOLCHAIN_ERROR_MESSAGE, assertSupportedToolchain } = await import(
    "../check-toolchain.mjs"
  );

  assert.doesNotThrow(() =>
    assertSupportedToolchain({
      nodeVersion: "24.21.0",
      pnpmVersion: "10.25.0",
    }),
  );

  for (const observation of [
    { nodeVersion: "24.20.1", pnpmVersion: "10.25.0" },
    { nodeVersion: "24.21.1", pnpmVersion: "10.25.0" },
    { nodeVersion: "22.13.1", pnpmVersion: "10.25.0" },
    { nodeVersion: "25.0.0", pnpmVersion: "10.25.0" },
    { nodeVersion: "24.21.0", pnpmVersion: "9.15.9" },
    { nodeVersion: "24.21.0", pnpmVersion: "10.24.0" },
    { nodeVersion: "24.21.0", pnpmVersion: "10.26.0" },
    { nodeVersion: "24.21.0\nsecret", pnpmVersion: "10.25.0" },
    { nodeVersion: "24.21.0", pnpmVersion: "10.25.0\nsecret" },
  ]) {
    assert.throws(
      () => assertSupportedToolchain(observation),
      (error) =>
        error instanceof Error && error.message === TOOLCHAIN_ERROR_MESSAGE,
      JSON.stringify(observation),
    );
  }
});

test("the pnpm version probe is bounded, shell-free, and credential-free", async () => {
  const { TOOLCHAIN_ERROR_MESSAGE, readCurrentToolchain } = await import(
    "../check-toolchain.mjs"
  );
  const canary = "toolchain-secret-canary";
  const original = process.env.TOOLCHAIN_TEST_SECRET;
  process.env.TOOLCHAIN_TEST_SECRET = canary;
  let observedFile;
  let observedArguments;
  let observedOptions;

  try {
    const observed = await readCurrentToolchain({
      run: async (file, args, options) => {
        observedFile = file;
        observedArguments = args;
        observedOptions = options;
        return { stdout: "10.25.0\n", stderr: "" };
      },
    });
    assert.deepEqual(observed, {
      nodeVersion: "24.21.0",
      pnpmVersion: "10.25.0",
    });
    assert.equal(observedFile, "pnpm");
    assert.deepEqual(observedArguments, ["--version"]);
    assert.equal(observedOptions.timeout, 10_000);
    assert.equal(observedOptions.maxBuffer, 16 * 1024);
    assert.equal(observedOptions.shell, false);
    assert.equal(observedOptions.env.TOOLCHAIN_TEST_SECRET, undefined);
    assert.doesNotMatch(
      JSON.stringify(observedOptions.env),
      new RegExp(canary),
    );

    for (const probeError of [
      Object.assign(new Error("missing /private/path"), { code: "ENOENT" }),
      Object.assign(new Error("exit secret"), { code: 7 }),
      Object.assign(new Error("timed out secret"), { code: "ETIMEDOUT" }),
      Object.assign(new Error("oversized secret"), {
        code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER",
      }),
    ]) {
      await assert.rejects(
        readCurrentToolchain({
          run: async () => {
            throw probeError;
          },
        }),
        (error) =>
          error instanceof Error && error.message === TOOLCHAIN_ERROR_MESSAGE,
      );
    }
  } finally {
    if (original === undefined) delete process.env.TOOLCHAIN_TEST_SECRET;
    else process.env.TOOLCHAIN_TEST_SECRET = original;
  }
});

test("the direct gate rejects an unsupported toolchain before acquisition", async () => {
  const { runWithToolchainPreflight } = await import("./migration-gate.mjs");
  const acquired = [];
  const rejection = new Error("unsupported-toolchain");

  await assert.rejects(
    runWithToolchainPreflight(async () => acquired.push("resource"), {
      checkToolchain: async () => {
        throw rejection;
      },
    }),
    (error) => error === rejection,
  );
  assert.deepEqual(acquired, []);
});

test("top-level gate failures distinguish preflight from later failures", async () => {
  const { TOOLCHAIN_ERROR_MESSAGE } = await import("../check-toolchain.mjs");
  const { formatUnhandledGateFailure } = await import("./migration-gate.mjs");
  const failure = new Error("cleanup failed");

  assert.equal(
    formatUnhandledGateFailure(failure, { beforeResourceAcquisition: true }),
    "migration-gate: failed before resource acquisition: cleanup failed",
  );
  assert.equal(
    formatUnhandledGateFailure(failure, { beforeResourceAcquisition: false }),
    "migration-gate: failed: cleanup failed",
  );
  assert.equal(
    formatUnhandledGateFailure(new Error(TOOLCHAIN_ERROR_MESSAGE), {
      beforeResourceAcquisition: true,
    }),
    TOOLCHAIN_ERROR_MESSAGE,
  );
  assert.equal(
    formatUnhandledGateFailure(new Error(TOOLCHAIN_ERROR_MESSAGE), {
      beforeResourceAcquisition: false,
    }),
    `migration-gate: failed: ${TOOLCHAIN_ERROR_MESSAGE}`,
  );
});

test("the direct gate CLI rejects before creating a diagnostic root", async () => {
  const { TOOLCHAIN_ERROR_MESSAGE } = await import("../check-toolchain.mjs");
  const fixtureRoot = await mkdtemp(
    path.join(os.tmpdir(), "context-router-gate-toolchain-"),
  );
  const binDirectory = path.join(fixtureRoot, "bin");
  const temporaryDirectory = path.join(fixtureRoot, "tmp");
  await Promise.all([mkdir(binDirectory), mkdir(temporaryDirectory)]);
  const fakePnpm = path.join(binDirectory, "pnpm");
  await writeFile(fakePnpm, "#!/bin/sh\nprintf '10.24.0\\n'\n", {
    mode: 0o700,
  });
  await chmod(fakePnpm, 0o700);
  const { NODE_TEST_CONTEXT: _nodeTestContext, ...childEnvironment } =
    process.env;

  try {
    await assert.rejects(
      execFileAsync(
        process.execPath,
        [
          path.join(
            repositoryRoot,
            "scripts/local-migration/migration-gate.mjs",
          ),
        ],
        {
          cwd: repositoryRoot,
          env: {
            ...childEnvironment,
            COREPACK_ENABLE_NETWORK: "0",
            PATH: `${binDirectory}:${process.env.PATH ?? ""}`,
            TMPDIR: temporaryDirectory,
          },
          encoding: "utf8",
        },
      ),
      (error) => {
        assert.equal(error.stdout, "");
        assert.equal(error.stderr.trim(), TOOLCHAIN_ERROR_MESSAGE);
        return true;
      },
    );
    assert.deepEqual(await readdir(temporaryDirectory), []);
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test("the checker CLI emits one sanitized actionable message", async () => {
  const { TOOLCHAIN_ERROR_MESSAGE } = await import("../check-toolchain.mjs");
  const fixtureRoot = await mkdtemp(
    path.join(os.tmpdir(), "context-router-toolchain-check-"),
  );
  const fakePnpm = path.join(fixtureRoot, "pnpm");
  await writeFile(fakePnpm, "#!/bin/sh\nprintf '10.24.0\\n'\n", {
    mode: 0o700,
  });
  await chmod(fakePnpm, 0o700);

  try {
    await assert.rejects(
      execFileAsync(
        process.execPath,
        [path.join(repositoryRoot, "scripts/check-toolchain.mjs")],
        {
          cwd: repositoryRoot,
          env: {
            ...process.env,
            COREPACK_ENABLE_NETWORK: "0",
            PATH: `${fixtureRoot}:${process.env.PATH ?? ""}`,
          },
          encoding: "utf8",
        },
      ),
      (error) => {
        assert.equal(error.stdout, "");
        assert.equal(error.stderr.trim(), TOOLCHAIN_ERROR_MESSAGE);
        assert.doesNotMatch(error.stderr, /10\.24\.0/);
        assert.equal(error.stderr.trim().split("\n").length, 1);
        return true;
      },
    );
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test("install, builds, and migration gates check the toolchain first", async () => {
  const [root, backend, web, orchestrator] = await Promise.all([
    readJson("package.json"),
    readJson("apps/backend/package.json"),
    readJson("apps/web/package.json"),
    readJson("apps/local-orchestrator/package.json"),
  ]);
  const check = "node scripts/check-toolchain.mjs";
  assert.equal(root.scripts.preinstall, check);
  assert.ok(root.scripts.build.startsWith(`${check} && `));
  assert.ok(root.scripts["migration:gate"].startsWith(`${check} && `));
  assert.ok(root.scripts["migration:smoke:restart"].startsWith(`${check} && `));
  assert.equal(
    backend.scripts.prebuild,
    "node ../../scripts/check-toolchain.mjs",
  );
  assert.equal(
    orchestrator.scripts.prebuild,
    "node ../../scripts/check-toolchain.mjs",
  );
  assert.equal(
    web.scripts.prebuild,
    "node ../../scripts/check-toolchain.mjs && pnpm run codegen",
  );
});

test("CI and supported Docker stages select only the exact pair", async () => {
  const [ci, dedicated, backendDockerfile] = await Promise.all([
    readFile(path.join(repositoryRoot, ".github/workflows/ci.yml"), "utf8"),
    readFile(
      path.join(
        repositoryRoot,
        ".github/workflows/local-migration-baseline.yml",
      ),
      "utf8",
    ),
    readFile(path.join(repositoryRoot, "apps/backend/Dockerfile"), "utf8"),
  ]);
  const workflowText = `${ci}\n${dedicated}`;
  const nodeSelections = actionSelections(workflowText, "actions/setup-node");
  const pnpmSelections = actionSelections(workflowText, "pnpm/action-setup");
  const corepackSeeds = [
    ...workflowText.matchAll(/corepack prepare pnpm@([^\s]+) --activate/g),
  ].map((match) => match[1]);

  assert.ok(nodeSelections.length > 0, "expected setup-node selections");
  assert.ok(pnpmSelections.length > 0, "expected pnpm setup selections");
  assert.ok(corepackSeeds.length > 0, "expected a Corepack pnpm seed");
  assert.deepEqual(
    nodeSelections.map(({ inputs }) => inputs.get("node-version")),
    Array(nodeSelections.length).fill("24.21.0"),
  );
  assert.deepEqual(
    pnpmSelections.map(({ inputs }) => inputs.get("version")),
    Array(pnpmSelections.length).fill("10.25.0"),
  );
  assert.deepEqual(
    pnpmSelections.map(({ ref }) => ref),
    Array(pnpmSelections.length).fill("v6.0.8"),
  );
  assert.deepEqual(corepackSeeds, Array(corepackSeeds.length).fill("10.25.0"));

  assert.equal(
    (backendDockerfile.match(/FROM node:24\.21\.0-alpine/g) ?? []).length,
    2,
  );
  assert.equal((backendDockerfile.match(/pnpm@10\.25\.0/g) ?? []).length, 2);
  assert.doesNotMatch(backendDockerfile, /node:20|pnpm@10\.24\.0/);
  await assert.rejects(
    readFile(path.join(repositoryRoot, "Dockerfile.dev"), "utf8"),
    { code: "ENOENT" },
  );
});

test("workspace tests finish the backend build and tests before desktop or web consume dist", async () => {
  const { scripts } = await readJson("package.json");
  // The backend integration tests themselves rebuild dist. A separate prebuild
  // alone would still let consumers race a deletion during the backend suite.
  const [first, remaining] = scripts.test.split(" && ");
  assert.equal(first, "pnpm --filter backend test");
  assert.equal(remaining, "pnpm -r --filter './apps/**' --filter '!backend' test");
  const { stdout } = await execFileAsync("pnpm", [
    "-r", "--filter", "./apps/**", "--filter", "!backend", "list", "--depth=-1", "--json",
  ], { cwd: repositoryRoot });
  const selected = JSON.parse(stdout).map(p => p.name).sort();
  const applications = await readdir(path.join(repositoryRoot, "apps"), {withFileTypes:true});
  const expected = [];
  for (const entry of applications.filter(entry => entry.isDirectory())) {
    const pkg = await readJson(`apps/${entry.name}/package.json`);
    if (pkg.name !== "backend" && pkg.scripts.test) expected.push(pkg.name);
  }
  assert.deepEqual(selected, expected.sort());
});
