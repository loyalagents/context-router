import { writeSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSignalAbortController, runCommand } from './gate-runner.mjs';

// Each child reads the completed build, runs with its own deadline and
// process group, and keeps its temporary directory until both children exit.
export async function runIsolatedPair(label, commands, signal, run = runCommand, environment = process.env) {
  signal.throwIfAborted();
  const root = await mkdtemp(path.join(os.tmpdir(), 'ci-pair-'));
  try {
    for (const [name] of commands) await mkdir(path.join(root, name), { mode: 0o700 });
    const results = await Promise.allSettled(commands.map(async ([name, timeoutMs, argv, partition]) => {
      const tmp = path.join(root, name);
      const env = { ...environment, TMPDIR: tmp, TMP: tmp, TEMP: tmp };
      delete env.DATABASE_URL;
      delete env.MIGRATION_TEST_ADMIN_URL;
      delete env.CR_DATABASE_EVIDENCE;
      delete env.CI_SQLITE_PARTITION;
      if (partition) env.CI_SQLITE_PARTITION = partition;
      const start = performance.now();
      try {
        await run(argv, {
          cwd: path.resolve(import.meta.dirname, '../..'), env, signal, timeoutMs, echo: true,
        });
      } finally {
        try {
          writeSync(1, `${label}-timing: suite=${name} elapsedMs=${Math.round(performance.now() - start)}\n`);
        } catch { /* Diagnostic output is optional. */ }
      }
    }));
    signal.throwIfAborted();
    const errors = results.filter(r => r.status === 'rejected').map(r => r.reason);
    if (errors.length) throw new AggregateError(errors, label + ' checks failed');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

export function runBoundaries(signal, run, environment) {
  return runIsolatedPair('backend', [
    ['model', 300_000, ['pnpm', '--filter', 'backend', 'test:local-model']],
    ['mcp', 300_000, ['pnpm', '--filter', 'backend', 'test:local-mcp']],
  ], signal, run, environment);
}

if (import.meta.main) {
  const controller = createSignalAbortController();
  try { await runBoundaries(controller.signal); }
  finally { controller.dispose(); }
}
