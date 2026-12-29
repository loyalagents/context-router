import path from 'node:path';
import { reportCpuModel } from './build-diagnostics.mjs';
import { startFrontendTiming } from './ci-frontend-timing.mjs';
import { runFrontendPair, withFrontendSuites } from './ci-frontend-pair.mjs';
import { createSignalAbortController, runCommand } from './gate-runner.mjs';

const cwd = path.resolve(import.meta.dirname, '../..');

export async function runFrontendOverlap(lane, signal, run = runCommand, now = () => performance.now()) {
  const setupOnly = lane === 'web' || lane === 'dashboard';
  if (!setupOnly && lane !== 'browser' && lane !== 'demo') throw new Error('Unknown frontend overlap');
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
    const build = app => prepare(app, ['pnpm', '--filter', app, 'build'], { NODE_ENV: 'production' }, 300_000);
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
    const installer = ['node', 'scripts/local-migration/ci-install-chromium.mjs', 'web'];
    if (setupOnly || lane === 'demo') installer.unshift('/usr/bin/nice', '-n', '10');
    const chrome = apt.then(ready => ready && prepare('chromium', installer,
      { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }, 600_000));

    // The installer uses its private directory. Neither build may read a
    // partially generated Prisma client, even when Chromium finishes first.
    if (!await prepare('prisma', ['pnpm', '--filter', 'backend', 'prisma:generate'], {}, 300_000)) {
      await chrome;
      signal.throwIfAborted();
      throw new AggregateError(errors, 'Frontend preparation failed');
    }
    let nextFinished = false;
    const next = build('web').finally(() => { nextFinished = true; });
    const backend = build('backend');

    // Only the early OAuth and source suites can run before Next finishes.
    await Promise.all([backend, chrome]);
    if (setupOnly) {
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
    const early = errors.length ? undefined : suite(lane === 'browser' ? 'oauth' : 'source', 'e');
    if (await next && early && !signal.aborted) {
      const diagnostics = reportBuildDiagnostics(run, options);
      if (lane === 'browser') {
        // Each slot starts its next file only after its previous process
        // settles. Keep the original shared deadline and two-file limit.
        const pending = [['permissions', 'p'], ['snapshots', 's']];
        async function drain(first) {
          await first;
          while (pending.length && !signal.aborted) await suite(...pending.shift());
        }
        await Promise.all([drain(early), drain(suite('browser', 'a'))]);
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
