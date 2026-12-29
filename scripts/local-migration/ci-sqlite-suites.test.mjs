import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { runSqlite, withHcpPressure } from './ci-sqlite-suites.mjs';
import HcpTimings from './ci-hcp-timings.cjs';

for (const scenario of ['success', 'writes', 'read', 'write-http', 'serial', 'all', 'interrupt', 'timeout', 'read-last']) {
  test('HCP overlaps reads with write HTTP and drains both before serial cases on ' + scenario, { timeout: 5000 }, async () => {
    const controller = new AbortController();
    const both = Promise.withResolvers(), release = Promise.withResolvers();
    const writes = Promise.withResolvers(), reading = Promise.withResolvers(), read = Promise.withResolvers();
    const calls = [];
    let time = 0, settled = false;
    const env = { PATH: process.env.PATH, DATABASE_URL: 'forbidden', MIGRATION_TEST_ADMIN_URL: 'forbidden',
      CR_DATABASE_EVIDENCE: 'forbidden', CI_SQLITE_PARTITION: 'other' };
    const done = runSqlite('hcp', controller.signal, async (argv, options) => {
      const group = options.env.CI_SQLITE_PARTITION;
      calls.push({ argv, group, ...options });
      if (calls.length === 2) both.resolve();
      if (group === 'hcp-writes') await writes.promise;
      if (group === 'hcp-read') { reading.resolve(); await read.promise; }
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
    const stopped = ['interrupt', 'timeout'].includes(scenario);
    writes.resolve();
    if (!stopped) {
      await reading.promise;
      assert.equal(calls[2].group, 'hcp-read');
      time += 7000;
      if (scenario === 'read-last') release.resolve();
      else read.resolve();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(calls.length, 3);
      assert.equal(settled, false);
    }
    read.resolve();
    release.resolve();
    if (scenario === 'success' || scenario === 'read-last') await done;
    else if (scenario === 'interrupt') await assert.rejects(done, { name: 'AbortError' });
    else await assert.rejects(done, error => {
      const messages = error.errors.map(e => e.message);
      if (scenario === 'timeout') assert.match(messages[0], /deadline/);
      else assert.deepEqual(messages.sort(), scenario === 'all'
        ? ['hcp-read', 'hcp-serial', 'hcp-write-http', 'hcp-writes'] : ['hcp-' + scenario]);
      return true;
    });
    assert.deepEqual(calls.map(c => c.timeoutMs), stopped ? [600000, 600000] : [600000, 600000, 588999, 581999]);
    if (!stopped) assert.equal(calls[3].group, 'hcp-serial');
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

for (const failure of [null, 'sqlite-files', 'sqlite-rest', 'hcp-oauth', 'abort', 'deadline']) {
  test('SQLite reuses the files slot for isolated OAuth and drains both on ' + (failure ?? 'success'), { timeout: 5000 }, async () => {
    const seen = new Map();
    const controller = new AbortController();
    const both = Promise.withResolvers(), files = Promise.withResolvers(), rest = Promise.withResolvers();
    const oauth = Promise.withResolvers();
    let time = 0, settled = false;
    const done = runSqlite('sqlite', controller.signal, async (argv, options) => {
      const { env, timeoutMs, signal } = options;
      const group = env.CI_SQLITE_PARTITION;
      const expected = ['pnpm', '--filter', 'backend', 'test:local-database:tests-only',
        '--filter=../../scripts/local-migration/ci-sqlite-filter.cjs'];
      if (group === 'hcp-oauth') expected.push('--reporters=default', '--reporters=../../scripts/local-migration/ci-hcp-timings.cjs');
      assert.deepEqual(argv, expected);
      assert.equal(timeoutMs, group === 'hcp-oauth' ? 580000 : 600000);
      assert.equal(signal, controller.signal);
      assert.equal(env.DATABASE_URL ?? env.MIGRATION_TEST_ADMIN_URL ?? env.CR_DATABASE_EVIDENCE, undefined);
      assert.equal(statSync(env.TMPDIR).mode & 0o777, 0o700);
      assert.ok(!seen.has(group));
      seen.set(group, env.TMPDIR);
      if (seen.size === 2) both.resolve();
      if (group === 'sqlite-files') await files.promise;
      if (group === 'sqlite-rest') await rest.promise;
      if (group === 'hcp-oauth') oauth.resolve();
      if (failure === group) throw new Error(failure);
    }, () => time, { DATABASE_URL: 'forbidden', MIGRATION_TEST_ADMIN_URL: 'forbidden', CR_DATABASE_EVIDENCE: 'forbidden' })
      .finally(() => { settled = true; });
    await both.promise;
    assert.deepEqual([...seen.keys()].sort(), ['sqlite-files', 'sqlite-rest']);
    if (failure === 'abort') controller.abort();
    time = failure === 'deadline' ? 600001 : 20000;
    files.resolve();
    const stopped = failure === 'abort' || failure === 'deadline';
    if (!stopped) await oauth.promise;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false);
    for (const dir of seen.values()) assert.ok(existsSync(dir));
    rest.resolve();
    if (failure === 'abort') await assert.rejects(done, { name: 'AbortError' });
    else if (failure === 'deadline') await assert.rejects(done, error => /deadline/.test(error.errors[0].message));
    else if (failure) await assert.rejects(done, error => error.errors[0].message === failure);
    else await done;
    assert.equal(seen.size, stopped ? 2 : 3);
    assert.equal(new Set(seen.values()).size, seen.size);
    for (const dir of seen.values()) assert.ok(!existsSync(dir));
  });
}

test('HCP pressure uses fixed labels, stable groups and monotonic counters without affecting results', async () => {
  const lines = [];
  const snapshot = (pressure, time, group = '/private') => ({ pressure, throttle: { group, counters: [1, 0, time] } });
  const samples = [snapshot(1000, 3000), snapshot(3000, 7000), snapshot(20, 30), snapshot(10, 40, '/other')];
  const task = async () => 123;
  for (const lane of ['hcp-serial', 'hcp-oauth', 'private']) {
    assert.equal(await withHcpPressure(lane, task, () => samples.shift(), line => lines.push(line)), 123);
  }
  assert.deepEqual(lines, [
    'hcp-pressure: suite=mcp cpuPressureMs=2 throttledMs=4\n',
    'hcp-pressure: suite=oauth cpuPressureMs=- throttledMs=-\n',
  ]);
  const broken = () => { throw new Error('closed'); };
  assert.equal(await withHcpPressure('hcp-writes', task, broken, broken), 123);
  await assert.rejects(withHcpPressure('hcp-read', async () => { throw new Error('assertion'); },
    () => snapshot(1, 2), broken), /assertion/);
});
