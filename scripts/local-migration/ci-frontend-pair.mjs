import { writeSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSignalAbortController, runCommand } from './gate-runner.mjs';

const script = 'scripts/local-migration/ci-test-partitions.mjs';
const historicalBudget = 300_000;

// Keep the HCP Chromium SingletonSocket path within Linux's 107-byte limit.
// Give each process group a private directory until all commands settle.
export async function withFrontendSuites(signal, run, now, task) {
  signal.throwIfAborted();
  const root = await mkdtemp(path.join(process.platform === 'linux' ? '/tmp' : os.tmpdir(), 'f'));
  async function execute(name, dir, timeoutMs) {
    signal.throwIfAborted();
    const historical = ['recovery', 'historical', 'home'].includes(name);
    if (timeoutMs <= 0) throw new Error(historical ? 'Historical demo deadline expired' : 'Frontend deadline expired');
    const tmp = path.join(root, dir);
    await mkdir(tmp, { mode: 0o700 });
    const env = { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp };
    delete env.DATABASE_URL;
    delete env.MIGRATION_TEST_ADMIN_URL;
    if (historical) {
      delete env.LOCAL_UI_TEST_TIMING;
      delete env.LOCAL_UI_TEST_PRESTART;
    }
    const argv = !historical
      ? ['pnpm', '--filter', 'web', 'exec', 'node', '../../' + script, name]
      : ['node', script, name];
    const start = now();
    try {
      await run(argv, {
        cwd: path.resolve(import.meta.dirname, '../..'), env, signal, timeoutMs, echo: true,
      });
    } finally {
      try {
        writeSync(1, `frontend-timing: suite=${name} elapsedMs=${Math.round(now() - start)}\n`);
      } catch { /* Diagnostics are optional. */ }
    }
  }
  try { return await task(execute); }
  finally { await rm(root, { recursive: true, force: true }); }
}

export async function runFrontendPair(lane, signal, run = runCommand, now = () => performance.now(), deadline = Infinity) {
  if (lane !== 'web' && lane !== 'demo') throw new Error('Unknown frontend pair');
  return withFrontendSuites(signal, run, now, async execute => {
    const errors = [];
    let remaining = historicalBudget;
    if (lane === 'web') {
      // Recovery signals a real importer at a time-bound checkpoint. Run it
      // before starting Chromium and keep the original combined 5-minute cap.
      const start = now();
      try { await execute('recovery', 'r', historicalBudget); }
      catch (error) { errors.push(error); }
      signal.throwIfAborted();
      remaining -= Math.ceil(now() - start);
    }
    const results = await Promise.allSettled([
      execute(lane, 'w', Math.min(600_000, Math.floor(deadline - now()))),
      execute(lane === 'web' ? 'home' : 'historical', 'h', remaining),
    ]);
    signal.throwIfAborted();
    for (const result of results) if (result.status === 'rejected') errors.push(result.reason);
    if (errors.length) throw new AggregateError(errors, 'Frontend or historical demo checks failed');
  });
}

if (import.meta.main) {
  const controller = createSignalAbortController();
  try { await runFrontendPair(process.argv[2], controller.signal); }
  finally { controller.dispose(); }
}
