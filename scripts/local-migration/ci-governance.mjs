import { writeSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSignalAbortController, runCommand } from './gate-runner.mjs';

// Both commands read the completed backend build. Keep Jest serial and
// preserve the separate process groups and deadlines even on sibling failure.
export async function runGovernance(signal, run = runCommand) {
  signal.throwIfAborted();
  const root = await mkdtemp(path.join(os.tmpdir(), 'ci-gov-'));
  const commands = [
    ['backend', 600_000, 'test:local-database:tests-only', '--filter=../../scripts/local-migration/ci-sqlite-filter.cjs'],
    ['desktop', 480_000, 'test'],
  ];
  try {
    for (const [name] of commands) await mkdir(path.join(root, name), { mode: 0o700 });
    const results = await Promise.allSettled(commands.map(async ([name, timeoutMs, ...args]) => {
      const tmp = path.join(root, name);
      const env = { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp };
      delete env.DATABASE_URL;
      delete env.MIGRATION_TEST_ADMIN_URL;
      delete env.CI_SQLITE_PARTITION;
      if (name === 'backend') env.CI_SQLITE_PARTITION = 'governance';
      const start = performance.now();
      try {
        await run(['pnpm', '--filter', name, ...args], {
          cwd: path.resolve(import.meta.dirname, '../..'), env, signal, timeoutMs, echo: true,
        });
      } finally {
        try {
          writeSync(1, `governance-timing: suite=${name} elapsedMs=${Math.round(performance.now() - start)}\n`);
        } catch { /* Diagnostic output is optional. */ }
      }
    }));
    signal.throwIfAborted();
    const errors = results.filter(r => r.status === 'rejected').map(r => r.reason);
    if (errors.length) throw new AggregateError(errors, 'Governance or portable desktop checks failed');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const controller = createSignalAbortController();
  try { await runGovernance(controller.signal); }
  finally { controller.dispose(); }
}
