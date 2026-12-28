import { writeSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSignalAbortController, runCommand } from './gate-runner.mjs';

const script = 'scripts/local-migration/ci-test-partitions.mjs';
const historicalBudget = 300_000;

// Keep the HCP Chromium SingletonSocket path within Linux's 107-byte limit.
// The short, private directories still isolate both process groups.
export async function runFrontendPair(lane, signal, run = runCommand, now = performance.now.bind(performance)) {
  if (lane !== 'web' && lane !== 'demo') throw new Error('Unknown frontend pair');
  signal.throwIfAborted();
  const root = await mkdtemp(path.join(process.platform === 'linux' ? '/tmp' : os.tmpdir(), 'f'));
  const errors = [];
  async function execute(name, dir, timeoutMs) {
    signal.throwIfAborted();
    if (timeoutMs <= 0) throw new Error('Historical demo deadline expired');
    const tmp = path.join(root, dir);
    await mkdir(tmp, { mode: 0o700 });
    const env = { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp };
    delete env.DATABASE_URL;
    delete env.MIGRATION_TEST_ADMIN_URL;
    if (name !== lane) delete env.LOCAL_UI_TEST_TIMING;
    const argv = name === lane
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
  try {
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
      execute(lane, 'w', 600_000),
      execute(lane === 'web' ? 'home' : 'historical', 'h', remaining),
    ]);
    signal.throwIfAborted();
    for (const result of results) if (result.status === 'rejected') errors.push(result.reason);
    if (errors.length) throw new AggregateError(errors, 'Frontend or historical demo checks failed');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const controller = createSignalAbortController();
  try { await runFrontendPair(process.argv[2], controller.signal); }
  finally { controller.dispose(); }
}
