import path from 'node:path';
import { reportCpuModel } from './build-diagnostics.mjs';
import { webBuildEnvironment } from './build-next.mjs';
import { startFrontendTiming } from './ci-frontend-timing.mjs';
import { runFrontendPair, withFrontendSuites } from './ci-frontend-pair.mjs';
import { createSignalAbortController, runCommand } from './gate-runner.mjs';

const cwd = path.resolve(import.meta.dirname, '../..');

export async function runFrontendOverlap(lane, signal, run = runCommand, now = () => performance.now()) {
  if (!['web', 'dashboard', 'browser', 'demo'].includes(lane)) throw new Error('Unknown frontend overlap');
  reportCpuModel(undefined, undefined, 'frontend');
  // nice execs the same command in its existing process group. When source
  // yields to Next, give the later demo peers equal priority without sudo.
  let yieldToBuild = false;
  const testRun = (argv, options) => run(yieldToBuild ? ['/usr/bin/nice', '-n', '10', ...argv] : argv, options);
  return withFrontendSuites(signal, testRun, now, async execute => {
    const errors = [];
    // Observe rejections immediately, even while waiting on another prerequisite.
    async function required(task) {
      try {
        signal.throwIfAborted();
        await task();
        return true;
      } catch (error) {
        errors.push(error);
        return false;
      }
    }
    const env = { ...process.env };
    delete env.LOCAL_UI_TEST_TIMING;
    delete env.LOCAL_UI_TEST_PRESTART;
    delete env.CR_HISTORICAL_TIMING;
    delete env.PLAYWRIGHT_BROWSERS_PATH;
    delete env.CR_CI_WEBPACK_CACHE;
    const options = { cwd, signal, echo: true, env };
    function prepare(name, argv, extra, timeoutMs) {
      return required(async () => {
        const finish = startFrontendTiming('setup=' + name, now);
        try {
          await run(argv, { ...options, env: { ...env, ...extra }, timeoutMs });
        } finally {
          finish();
        }
      });
    }
    // Keep both prerequisites bounded and joined even when one fails. Only
    // Chromium needs the verified font cache and a settled mirror decision.
    const dependencies = (phase, timeout) => prepare(phase,
      ['bash', 'scripts/local-migration/ci-prepare-web.sh', phase], {}, timeout);
    const apt = dependencies('apt', 90_000);
    if (!await dependencies('packages', 660_000)) {
      await apt;
      signal.throwIfAborted();
      throw new AggregateError(errors, 'Frozen installation failed');
    }
    const installer = ['/usr/bin/nice', '-n', '10', 'node', 'scripts/local-migration/ci-install-chromium.mjs', 'web'];
    const chrome = apt.then(ready => ready && prepare('chromium', installer,
      { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }, 600_000));

    // Prebuild reads the checked-in schema. Join both generators before any
    // compilation and charge prebuild to the existing active web budget.
    const production = { NODE_ENV: 'production' };
    const finishWeb = startFrontendTiming('setup=web', now);
    const started = now();
    let remaining = 300_000;
    const graphql = prepare('graphql', ['pnpm', '--filter', 'web', 'run', 'prebuild'], production, remaining)
      .finally(() => { remaining -= Math.ceil(now() - started); });
    const prisma = prepare('prisma', ['pnpm', '--filter', 'backend', 'prisma:generate'], {}, 300_000);
    const generated = await Promise.all([graphql, prisma]);
    if (!generated.every(Boolean) || remaining <= 0) {
      finishWeb();
      if (generated[0] && remaining <= 0) errors.push(new Error('Web build deadline expired'));
      await chrome;
      signal.throwIfAborted();
      throw new AggregateError(errors, 'Frontend preparation failed');
    }
    let nextFinished = false;
    const disposable = env.CI === 'true' && env.RUNNER_OS === 'Linux' && env.CI_APT_RUNNER === 'github-hosted';
    // Invoke the pinned build script directly so pnpm doesn't repeat prebuild.
    const next = prepare('next', ['pnpm', '--filter', 'web', 'exec', 'node', '../../scripts/local-migration/build-next.mjs'],
      webBuildEnvironment(production, disposable), remaining)
      .finally(() => { nextFinished = true; finishWeb(); });
    const backend = prepare('backend', ['/usr/bin/nice', '-n', '5', 'pnpm', '--filter', 'backend', 'build'],
      production, 300_000);

    // Both contributor files use private staged dev sources. The launcher
    // and HTTP boundary need only backend/dist. No browser starts before
    // host validation. Start the common test clock with the first worker.
    const providerReady = await backend;
    if (lane === 'web') {
      const deadline = now() + 600_000;
      const suite = (name, dir) => required(() => execute(name, dir, Math.floor(deadline - now())));
      const finishTests = startFrontendTiming('suite=web', now);
      const boundary = providerReady && !errors.length ? suite('boundary', 'b') : undefined;
      const browserReady = await chrome;
      const journeys = boundary && browserReady && !signal.aborted ? suite('contributor', 'e') : undefined;
      // A failed test still frees its slot. Gate the remaining tests on
      // successful preparation, independently of either test verdict.
      if (await next && journeys && !signal.aborted) {
        const diagnostics = reportBuildDiagnostics(run, options);
        await boundary;
        await Promise.all([journeys, suite('web-rest', 'w')]);
        finishTests();
        await diagnostics;
      } else {
        await Promise.all([boundary, journeys]);
        finishTests();
      }
      signal.throwIfAborted();
      if (errors.length) throw new AggregateError(errors, 'Frontend preparation or checks failed');
      return;
    }
    await chrome;
    if (lane === 'dashboard') {
      await next;
      signal.throwIfAborted();
      if (errors.length) throw new AggregateError(errors, 'Frontend preparation failed');
      await reportBuildDiagnostics(run, options);
      signal.throwIfAborted();
      return;
    }
    yieldToBuild = lane === 'demo' && !nextFinished;
    const deadline = now() + 600_000;
    const suite = (name, dir) => required(() => execute(name, dir, Math.floor(deadline - now())));
    const earlyName = lane === 'browser' ? 'oauth' : 'source';
    const early = errors.length ? undefined : suite(earlyName, 'e');
    if (await next && early && !signal.aborted) {
      const diagnostics = reportBuildDiagnostics(run, options);
      if (lane === 'browser') {
        // Start permissions in whichever slot frees up first, even on failure.
        const activity = suite('browser', 'a');
        await Promise.race([early, activity]);
        await Promise.all([early, activity, !signal.aborted && suite('permissions', 'p')]);
      } else {
        await Promise.all([early, required(() => runFrontendPair('demo', signal, testRun, now, deadline))]);
      }
      await diagnostics;
    } else {
      await early;
    }
    signal.throwIfAborted();
    if (errors.length) throw new AggregateError(errors, 'Frontend preparation or checks failed');
  });
}

async function reportBuildDiagnostics(run, options) {
  try {
    await run(['node', 'scripts/local-migration/build-diagnostics.mjs'], { ...options, timeoutMs: 30_000 });
  } catch { /* Build diagnostics are best effort. */ }
}

if (import.meta.main) {
  const controller = createSignalAbortController();
  try { await runFrontendOverlap(process.argv[2], controller.signal); }
  finally { controller.dispose(); }
}
