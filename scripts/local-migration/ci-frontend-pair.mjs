import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSignalAbortController, runCommand } from './gate-runner.mjs';
import { startFrontendTiming, workerTimes } from './ci-frontend-timing.mjs';

const script = 'scripts/local-migration/ci-test-partitions.mjs';
const historicalBudget = 300_000;

// Keep the HCP Chromium SingletonSocket path within Linux's 107-byte limit.
// Give each process group a private directory until all commands settle.
export async function withFrontendSuites(signal, run, now, task) {
  signal.throwIfAborted();
  const root = await mkdtemp(path.join(process.platform === 'linux' ? '/tmp' : os.tmpdir(), 'f'));
  async function execute(name, dir, timeoutMs, historicalDeadline = Infinity) {
    signal.throwIfAborted();
    const paired = name === 'historical' || name === 'historical-desktop';
    const historical = paired || name === 'recovery' || name === 'home';
    if (timeoutMs <= 0) throw new Error(historical ? 'Historical demo deadline expired' : 'Frontend deadline expired');
    const tmp = path.join(root, dir);
    await mkdir(tmp, { mode: 0o700 });
    const env = { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp };
    delete env.DATABASE_URL;
    delete env.MIGRATION_TEST_ADMIN_URL;
    delete env.CR_HISTORICAL_TIMING;
    if (historical) {
      delete env.LOCAL_UI_TEST_TIMING;
      delete env.LOCAL_UI_TEST_PRESTART;
    }
    const argv = !historical
      ? ['pnpm', '--filter', 'web', 'exec', 'node', '../../' + script, name]
      : ['node', script, name];
    // Only home competes with the two dashboard workers. Recovery has
    // already exited and still owns its full, normal-priority window.
    if (name === 'home') argv.unshift('/usr/bin/nice', '-n', '10');
    if (paired) {
      env.CR_HISTORICAL_TIMING = '1';
      timeoutMs = Math.min(timeoutMs, Math.floor(historicalDeadline - now()));
      if (timeoutMs <= 0) throw new Error('Historical demo deadline expired');
    }
    const finish = startFrontendTiming('suite=' + (name === 'historical' ? 'historical-core' : name), now);
    try {
      await run(argv, {
        cwd: path.resolve(import.meta.dirname, '../..'), env, signal, timeoutMs, echo: true,
      });
    } finally {
      finish();
    }
  }
  try { return await task(execute); }
  finally { await rm(root, { recursive: true, force: true }); }
}

// Run both historical queues independently of the web slots. In particular,
// finishing grants frees a browser slot even while imports are still running.
export async function runDemoHistory(execute, now) {
  const end = now() + historicalBudget;
  const finish = startFrontendTiming('suite=historical', now);
  const workers = workerTimes('historical', now);
  const tasks = ['historical', 'historical-desktop'].map(async (name, index) => {
    const stop = workers.start(index);
    try { await execute(name, index ? 'd' : 'h', historicalBudget, end); }
    finally { stop(); }
  });
  try { return await Promise.allSettled(tasks); }
  finally { workers.finish(); finish(); }
}

export async function runFrontendPair(lane, signal, run = runCommand, now = () => performance.now(), deadline = Infinity) {
  if (!['web', 'dashboard', 'demo'].includes(lane)) throw new Error('Unknown frontend pair');
  return withFrontendSuites(signal, run, now, async execute => {
    const errors = [];
    let remaining = historicalBudget;
    if (lane === 'dashboard') {
      // Recovery signals a real importer at a time-bound checkpoint. Run it
      // before starting Chromium and keep the original combined 5-minute cap.
      const start = now();
      try { await execute('recovery', 'r', historicalBudget); }
      catch (error) { errors.push(error); }
      signal.throwIfAborted();
      remaining -= Math.ceil(now() - start);
    }
    // Keep the same two historical file slots. Assign each a fixed queue so
    // the two expensive imports cannot end up on one worker at the tail.
    async function history() {
      if (lane === 'web') return [];
      if (lane === 'dashboard') return Promise.allSettled([execute('home', 'h', remaining)]);
      return runDemoHistory(execute, now);
    }
    const [[frontend], historical] = await Promise.all([
      Promise.allSettled([execute(lane, 'w', Math.min(600_000, Math.floor(deadline - now())))]),
      history(),
    ]);
    signal.throwIfAborted();
    for (const result of [frontend, ...historical]) if (result.status === 'rejected') errors.push(result.reason);
    if (errors.length) throw new AggregateError(errors, 'Frontend or historical demo checks failed');
  });
}

if (import.meta.main) {
  const controller = createSignalAbortController();
  try { await runFrontendPair(process.argv[2], controller.signal); }
  finally { controller.dispose(); }
}
