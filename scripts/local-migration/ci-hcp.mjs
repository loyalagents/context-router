import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSignalAbortController, runCommand } from './gate-runner.mjs';

// Only the two single-suite write wrappers overlap. The other wrappers
// already run concurrent children and retain a single serial Jest process.
export async function runHcp(signal, run = runCommand, now = () => performance.now(), environment = process.env) {
  signal.throwIfAborted();
  const deadline = now() + 600_000;
  const root = await mkdtemp(path.join(os.tmpdir(), 'ci-hcp-'));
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
    if (timeoutMs <= 0) throw new Error('HCP deadline expired');
    await run(['pnpm', '--filter', 'backend', 'test:local-database:tests-only',
      '--filter=../../scripts/local-migration/ci-sqlite-filter.cjs',
      '--reporters=default', '--reporters=../../scripts/local-migration/ci-hcp-timings.cjs'], {
      cwd: path.resolve(import.meta.dirname, '../..'), env, signal, timeoutMs, echo: true,
    });
  }
  try {
    for (const wave of [['hcp-writes', 'hcp-write-http'], ['hcp-serial']]) {
      const results = await Promise.allSettled(wave.map(group));
      signal.throwIfAborted();
      for (const result of results) if (result.status === 'rejected') errors.push(result.reason);
    }
    if (errors.length) throw new AggregateError(errors, 'HCP boundary checks failed');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const controller = createSignalAbortController();
  try { await runHcp(controller.signal); }
  finally { controller.dispose(); }
}
