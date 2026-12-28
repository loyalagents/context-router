import { writeSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSignalAbortController, runCommand } from './gate-runner.mjs';

// Both suites consume the completed builds. Keep the original working
// directories, time limits and browser executable, with independent fixtures.
export async function runFrontendPair(lane, signal, run = runCommand) {
  if (lane !== 'web' && lane !== 'demo') throw new Error('Unknown frontend pair');
  signal.throwIfAborted();
  const historical = lane === 'web' ? 'recovery' : 'historical';
  const script = 'scripts/local-migration/ci-test-partitions.mjs';
  const commands = [
    [lane, 600_000, ['pnpm', '--filter', 'web', 'exec', 'node', '../../' + script, lane]],
    [historical, 300_000, ['node', script, historical]],
  ];
  const root = await mkdtemp(path.join(os.tmpdir(), 'ci-pair-'));
  try {
    for (const [name] of commands) await mkdir(path.join(root, name), { mode: 0o700 });
    const results = await Promise.allSettled(commands.map(async ([name, timeoutMs, argv]) => {
      const tmp = path.join(root, name);
      const env = { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp };
      delete env.DATABASE_URL;
      delete env.MIGRATION_TEST_ADMIN_URL;
      if (name === historical) delete env.LOCAL_UI_TEST_TIMING;
      const start = performance.now();
      try {
        await run(argv, {
          cwd: path.resolve(import.meta.dirname, '../..'), env, signal, timeoutMs, echo: true,
        });
      } finally {
        try {
          writeSync(1, `frontend-timing: suite=${name} elapsedMs=${Math.round(performance.now() - start)}\n`);
        } catch { /* Diagnostics are optional. */ }
      }
    }));
    signal.throwIfAborted();
    const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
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
