import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSignalAbortController, runCommand } from './gate-runner.mjs';

// Each job has one deadline. Within a wave use separate processes, including
// for bootstrap and backup, which exercise process-wide filesystem settings.
export async function runSqlite(job, signal, run = runCommand, now = () => performance.now(), environment = process.env) {
  if (job !== 'hcp' && job !== 'sqlite') throw new Error('Unknown SQLite job');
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
  async function check(lane) {
    try { await group(lane); }
    catch (error) { errors.push(error); }
  }
  try {
    if (job === 'hcp') {
      // Fill the durable write slot with reads. Keep the two-process cap,
      // even on failure, and drain both slots before starting MCP and OAuth.
      await Promise.all([
        check('hcp-writes').then(() => { if (!signal.aborted) return check('hcp-read'); }),
        check('hcp-write-http'),
      ]);
      signal.throwIfAborted();
      await check('hcp-serial');
    } else {
      await Promise.all([check('sqlite-files'), check('sqlite-rest')]);
    }
    signal.throwIfAborted();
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
