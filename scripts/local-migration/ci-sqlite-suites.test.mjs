import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { runSqlite } from './ci-sqlite-suites.mjs';
import HcpTimings from './ci-hcp-timings.cjs';

for (const scenario of ['success', 'writes', 'write-http', 'serial', 'all', 'interrupt', 'timeout']) {
  test('HCP write pair settles before serial cases on ' + scenario, { timeout: 5000 }, async () => {
    const controller = new AbortController();
    const both = Promise.withResolvers(), release = Promise.withResolvers();
    const calls = [];
    let time = 0, settled = false;
    const env = { PATH: process.env.PATH, DATABASE_URL: 'forbidden', MIGRATION_TEST_ADMIN_URL: 'forbidden',
      CR_DATABASE_EVIDENCE: 'forbidden', CI_SQLITE_PARTITION: 'other' };
    const done = runSqlite('hcp', controller.signal, async (argv, options) => {
      const group = options.env.CI_SQLITE_PARTITION;
      calls.push({ argv, group, ...options });
      if (calls.length === 2) both.resolve();
      if (group === 'hcp-write-http') await release.promise;
      if (scenario === 'all' || group === 'hcp-' + scenario) throw new Error(group);
    }, () => time, env).finally(() => { settled = true; });
    await both.promise;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false);
    assert.deepEqual(calls.map(c => c.group).sort(), ['hcp-write-http', 'hcp-writes']);
    assert.equal(new Set(calls.map(c => c.env.TMPDIR)).size, 2);
    for (const call of calls) assert.equal(statSync(call.env.TMPDIR).mode & 0o777, 0o700);
    time = scenario === 'timeout' ? 600_001 : 11_001;
    if (scenario === 'interrupt') controller.abort();
    release.resolve();
    if (scenario === 'success') await done;
    else if (scenario === 'interrupt') await assert.rejects(done, { name: 'AbortError' });
    else await assert.rejects(done, error => {
      const messages = error.errors.map(e => e.message);
      if (scenario === 'timeout') assert.match(messages[0], /deadline/);
      else assert.deepEqual(messages, scenario === 'all'
        ? ['hcp-writes', 'hcp-write-http', 'hcp-serial'] : ['hcp-' + scenario]);
      return true;
    });
    const stopped = ['interrupt', 'timeout'].includes(scenario);
    assert.deepEqual(calls.map(c => c.timeoutMs), stopped ? [600000, 600000] : [600000, 600000, 588999]);
    if (!stopped) assert.equal(calls[2].group, 'hcp-serial');
    assert.equal(new Set(calls.map(c => c.env.TMPDIR)).size, calls.length);
    for (const call of calls) {
      assert.deepEqual(call.argv, ['pnpm', '--filter', 'backend', 'test:local-database:tests-only',
        '--filter=../../scripts/local-migration/ci-sqlite-filter.cjs',
        '--reporters=default', '--reporters=../../scripts/local-migration/ci-hcp-timings.cjs']);
      assert.equal(call.signal, controller.signal);
      assert.equal(call.echo, true);
      assert.equal(call.env.DATABASE_URL, undefined);
      assert.equal(call.env.MIGRATION_TEST_ADMIN_URL, undefined);
      assert.equal(call.env.CR_DATABASE_EVIDENCE, undefined);
      assert.equal(call.env.TMPDIR, call.env.TMP);
      assert.equal(call.env.TMPDIR, call.env.TEMP);
      assert.equal(existsSync(call.env.TMPDIR), false);
    }
  });
}

test('HCP reporter emits only known suite names and bounded durations, including failures', () => {
  const lines = [];
  const reporter = new HcpTimings();
  const emit = (suite, runtime) => reporter.onTestResult({}, {
    testFilePath: path.resolve(import.meta.dirname, '../../apps/backend/test/local-database/hcp-experiment', suite + '.spec.ts'),
    perfStats: { runtime }, failureMessage: 'private',
  });
  reporter.write = line => lines.push(line);
  for (const name of ['mcp', 'oauth', 'read', 'writes', 'write-http']) emit(name, 123);
  for (const value of [NaN, 1e10, -3, 1.2, '2 secret']) emit('mcp', value);
  emit('private', 100);
  emit('../other/writes', 100);
  assert.deepEqual(lines, ['mcp', 'oauth', 'read', 'writes', 'write-http'].map(name =>
    'hcp-timing: suite=' + name + ' elapsedMs=123\n'));
  reporter.write = () => { throw new Error('closed'); };
  assert.doesNotThrow(() => emit('writes', 123));
});

for (const failure of [null, 'sqlite-files', 'sqlite-rest', 'abort']) {
  test('both isolated SQLite processes must settle on ' + (failure ?? 'success'), { timeout: 5000 }, async () => {
    const seen = new Map();
    const controller = new AbortController();
    const both = Promise.withResolvers(), drain = Promise.withResolvers();
    const done = runSqlite('sqlite', controller.signal, async (argv, options) => {
      const { env, timeoutMs, signal } = options;
      assert.deepEqual(argv, ['pnpm', '--filter', 'backend', 'test:local-database:tests-only',
        '--filter=../../scripts/local-migration/ci-sqlite-filter.cjs']);
      assert.equal(timeoutMs, 600000);
      assert.equal(signal, controller.signal);
      assert.equal(env.DATABASE_URL ?? env.MIGRATION_TEST_ADMIN_URL ?? env.CR_DATABASE_EVIDENCE, undefined);
      assert.equal(statSync(env.TMPDIR).mode & 0o777, 0o700);
      seen.set(env.CI_SQLITE_PARTITION, env.TMPDIR);
      if (seen.size === 2) both.resolve();
      if (failure === env.CI_SQLITE_PARTITION) throw new Error(failure);
      await drain.promise;
    }, () => 0, { DATABASE_URL: 'forbidden', MIGRATION_TEST_ADMIN_URL: 'forbidden', CR_DATABASE_EVIDENCE: 'forbidden' });
    await both.promise;
    assert.deepEqual([...seen.keys()].sort(), ['sqlite-files', 'sqlite-rest']);
    assert.equal(new Set(seen.values()).size, 2);
    if (failure === 'abort') controller.abort();
    await new Promise(resolve => setImmediate(resolve));
    for (const dir of seen.values()) assert.ok(existsSync(dir));
    drain.resolve();
    if (failure === 'abort') await assert.rejects(done, { name: 'AbortError' });
    else if (failure) await assert.rejects(done, error => error.errors[0].message === failure);
    else await done;
    for (const dir of seen.values()) assert.ok(!existsSync(dir));
  });
}
