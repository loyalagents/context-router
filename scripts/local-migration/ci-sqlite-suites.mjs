import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSignalAbortController, runCommand } from './gate-runner.mjs';

// Each job has one deadline. Within a wave use separate processes, including
// for bootstrap and backup, which exercise process-wide filesystem settings.
export async function runSqlite(job, signal, run = runCommand, now = () => performance.now(), environment = process.env) {
  const waves = job === 'hcp' ? [['hcp-writes', 'hcp-write-http'], ['hcp-serial']]
    : job === 'sqlite' ? [['sqlite-files', 'sqlite-rest']] : undefined;
  if (!waves) throw new Error('Unknown SQLite job');
  signal.throwIfAborted();
  const deadline = now() + 600_000;
  const root = await mkdtemp(path.join(os.tmpdir(), 'ci-sqlite-'));
  const errors = [];
  async function group(lane) {
    const tmp = path.join(root, lane);
    await mkdir(tmp, { mode: 0o700 });
    const env = { ...environment, TMPDIR: tmp, TMP: tmp, TEMP: tmp, CI_SQLITE_PARTITION: lane };
    delete env.DATABASE_URL;
    delete env.MIGRATION_TEST_ADMIN_URL;
    delete env.CR_DATABASE_EVIDENCE;
    signal.throwIfAborted();
    const timeoutMs = Math.floor(deadline - now());
    if (timeoutMs <= 0) throw new Error(job + ' deadline expired');
    const argv = ['pnpm', '--filter', 'backend', 'test:local-database:tests-only',
      '--filter=../../scripts/local-migration/ci-sqlite-filter.cjs'];
    if (job === 'hcp') argv.push('--reporters=default', '--reporters=../../scripts/local-migration/ci-hcp-timings.cjs');
    await run(argv, {
      cwd: path.resolve(import.meta.dirname, '../..'), env, signal, timeoutMs, echo: true,
    });
  }
  try {
    for (const wave of waves) {
      const results = await Promise.allSettled(wave.map(group));
      signal.throwIfAborted();
      for (const result of results) if (result.status === 'rejected') errors.push(result.reason);
    }
    if (errors.length) throw new AggregateError(errors, job + ' checks failed');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const controller = createSignalAbortController();
  try { await runSqlite(process.argv[2], controller.signal); }
  finally { controller.dispose(); }
}
