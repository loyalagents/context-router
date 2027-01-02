import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { runFrontendPair } from './ci-frontend-pair.mjs';
import { reportFiles, startFrontendTiming, timedHistorical, workerTimes } from './ci-frontend-timing.mjs';

test('worker timing separates delayed starts, gaps and idle tails from active commands', () => {
  const lines = [];
  let now = 10;
  const workers = workerTimes('browser', () => now, line => lines.push(line));
  const oauth = workers.start(0);
  now += 5;
  const activity = workers.start(1);
  now += 4;
  oauth();
  now += 2;
  const permissions = workers.start(0);
  now += 2;
  activity();
  const boundary = workers.start(1);
  now += 8;
  boundary();
  now += 6;
  permissions();
  now += 30; // unrelated history or diagnostic cleanup
  workers.finish();
  assert.deepEqual(lines, [
    'frontend-worker: group=browser slot=1 busyMs=25 startWaitMs=0 gapMs=2 tailIdleMs=0\n',
    'frontend-worker: group=browser slot=2 busyMs=16 startWaitMs=5 gapMs=0 tailIdleMs=6\n',
  ]);
});

test('incomplete slots, broken clocks and unavailable output cannot change a test result', () => {
  const fail = () => { throw Error('unavailable'); };
  const lines = [];
  for (const now of [fail, () => NaN, () => 3]) {
    const workers = workerTimes('demo', now, line => lines.push(line));
    workers.start(0)();
    workers.start(1);
    workers.finish();
  }
  assert.deepEqual(lines, []);
  const workers = workerTimes('demo', () => 1, fail);
  workers.start(0)();
  workers.start(1)();
  workers.finish();
});

test('reporter emits only selected file totals including failures, in actual completion order', async () => {
  const first = '/private/first.test.mjs', last = '/private/demo.integration.test.mjs';
  const events = [];
  const queue = file => ({ type: 'test:dequeue', data: { name: file, file, nesting: 0 } });
  const complete = (file, duration_ms, name = file) => ({ type: 'test:complete', data: {
    name, file, nesting: 0, details: { duration_ms, passed: false, error: Error('private') },
  } });
  const input = [null, queue(first), queue(last), complete(first, 1, 'sensitive name'),
    queue('/private/extra.test.mjs'), complete('/private/extra.test.mjs', 1),
    complete(last, 7.1), complete(last, 9), complete(first, 10.8)];
  await reportFiles(input, [first, last], 'dashboard', line => events.push(line), () => 1);
  assert.deepEqual(events.slice(0, 2), [
    'frontend-file: suite=dashboard file=demo.integration.test.mjs elapsedMs=7\n',
    'frontend-file: suite=dashboard file=first.test.mjs elapsedMs=11\n',
  ]);
  assert.equal(events.length, 4);
  assert.doesNotMatch(events.join(''), /private|sensitive|extra/);
  const silent = [];
  await reportFiles([queue(first), complete(first, Infinity)], [first], 'web', line => silent.push(line));
  assert.deepEqual(silent, []);
  await reportFiles(input, [first, last], 'dashboard', () => { throw Error('broken'); });
});

test('phase diagnostics report only elapsed time and counter deltas', () => {
  let clock = 10;
  const lines = [];
  const stop = startFrontendTiming('setup=web', () => clock, () => ({
    pressure: clock * 1000, throttle: { group: '/private', counters: [0, 0, clock * 500] },
  }), line => lines.push(line));
  clock += 18;
  stop();
  assert.equal(lines.join(''), 'frontend-timing: setup=web elapsedMs=18\n' +
    'frontend-pressure: setup=web cpuPressureMs=18 throttledMs=9\n');
  const fail = () => { throw new Error('unavailable'); };
  startFrontendTiming('suite=demo', fail, fail, fail)();
});

test('historical fixture diagnostics preserve results and errors and never print inputs', async () => {
  const lines = [];
  const secret = new Error('synthetic-secret');
  const result = {};
  const wrap = (fn, enabled = true) => timedHistorical('browser', 'prepareDemo', fn, enabled, line => lines.push(line));
  const prepare = async input => { assert.equal(input, secret); return result; };
  assert.equal(wrap(prepare, false), prepare);
  assert.equal(await wrap(prepare)(secret), result);
  await assert.rejects(wrap(async () => { throw secret; })(), error => error === secret);
  assert.equal(lines.length, 2);
  for (const line of lines) assert.match(line, /^historical-fixture: fixture=browser phase=prepareDemo elapsedMs=\d+ cpuPressureMs=(?:\d+|-) throttledMs=(?:\d+|-)\n$/);
  const badWrite = () => { throw new Error('diagnostic'); };
  assert.equal(await timedHistorical('browser', 'prepareDemo', prepare, true, badWrite)(secret), result);
});

test('web keeps its isolated ten-minute run and propagates failures without launching history', async () => {
  const failure = new Error('web failed');
  const calls = [];
  await assert.rejects(runFrontendPair('web', new AbortController().signal, async (argv, options) => {
    calls.push({ argv, ...options });
    assert.ok(existsSync(options.env.TMPDIR));
    throw failure;
  }), error => error.errors?.length === 1 && error.errors[0] === failure);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].argv, ['pnpm', '--filter', 'web', 'exec', 'node', '../../scripts/local-migration/ci-test-partitions.mjs', 'web']);
  assert.equal(calls[0].timeoutMs, 600_000);
  assert.equal(calls[0].env.DATABASE_URL, undefined);
  assert.equal(calls[0].env.MIGRATION_TEST_ADMIN_URL, undefined);
  assert.equal(calls[0].env.CR_HISTORICAL_TIMING, undefined);
  assert.equal(calls[0].env.LOCAL_UI_TEST_PRESTART, process.env.LOCAL_UI_TEST_PRESTART);
  assert.equal(calls[0].env.LOCAL_UI_TEST_TIMING, process.env.LOCAL_UI_TEST_TIMING);
  assert.equal(existsSync(calls[0].env.TMPDIR), false);
});

for (const [lane, history] of [['dashboard', 'home'], ['demo', 'historical']]) {
  test(lane + ' overlaps independent suites with private scratch and deadlines', async t => {
    const controller = new AbortController();
    const both = Promise.withResolvers();
    const calls = [];
    let elapsed = 0;
    let recovery;
    const script = 'scripts/local-migration/ci-test-partitions.mjs';
    const timer = setTimeout(() => both.reject(new Error('suites did not overlap')), 5000);
    t.after(() => clearTimeout(timer));
    await runFrontendPair(lane, controller.signal, async (argv, options) => {
      if (argv.at(-1) === 'recovery') {
        assert.equal(lane, 'dashboard');
        assert.equal(calls.length, 0);
        assert.deepEqual(argv, ['node', script, 'recovery']);
        assert.equal(options.timeoutMs, 300_000);
        assert.equal(options.signal, controller.signal);
        assert.equal(options.env.LOCAL_UI_TEST_TIMING, undefined);
        recovery = options.env.TMPDIR;
        elapsed = 12_345;
        return;
      }
      if (lane === 'dashboard') assert.equal(elapsed, 12_345);
      calls.push({ argv, ...options });
      if (calls.length === (lane === 'demo' ? 3 : 2)) both.resolve();
      await both.promise;
      assert.ok(existsSync(options.env.TMPDIR));
    }, () => elapsed);
    if (lane === 'dashboard') assert.equal(existsSync(recovery), false);
    // Independent mkdir calls can finish in either order.
    calls.sort((a, b) => b.timeoutMs - a.timeoutMs || a.argv.at(-1).localeCompare(b.argv.at(-1)));
    assert.deepEqual(calls.map(c => [c.argv, c.timeoutMs]), [
      [['pnpm', '--filter', 'web', 'exec', 'node', '../../' + script, lane], 600_000],
      [[...(history === 'home' ? ['/usr/bin/nice', '-n', '10'] : []), 'node', script, history], 300_000 - elapsed],
      ...(lane === 'demo' ? [[['node', script, 'historical-desktop'], 300_000]] : []),
    ]);
    assert.equal(new Set(calls.map(c => c.env.TMPDIR)).size, calls.length);
    assert.equal(calls[0].env.CR_HISTORICAL_TIMING, undefined);
    for (const { env } of calls.slice(1)) {
      assert.equal(env.CR_HISTORICAL_TIMING, lane === 'demo' ? '1' : undefined);
      assert.equal(env.LOCAL_UI_TEST_PRESTART, undefined);
      assert.equal(env.LOCAL_UI_TEST_TIMING, undefined);
    }
    // Simulate the Linux runner even when these tests run on macOS.
    const dir = calls[0].env.TMPDIR;
    const linuxPath = path.join('/tmp', path.basename(path.dirname(dir)), path.basename(dir),
      'hcp-c6-browser-lifecycle-XXXXXX/browser/org.chromium.Chromium.XXXXXX/SingletonSocket');
    assert.ok(Buffer.byteLength(linuxPath) <= 107);
    if (process.platform === 'linux') assert.equal(path.dirname(path.dirname(dir)), '/tmp');
    for (const { env, cwd, signal, echo } of calls) {
      assert.equal(cwd, path.resolve(import.meta.dirname, '../..'));
      assert.equal(signal, controller.signal);
      assert.equal(echo, true);
      assert.equal(env.TMP, env.TMPDIR);
      assert.equal(env.TEMP, env.TMPDIR);
      assert.equal(env.DATABASE_URL, undefined);
      assert.equal(env.MIGRATION_TEST_ADMIN_URL, undefined);
      assert.equal(env.PLAYWRIGHT_BROWSERS_PATH, process.env.PLAYWRIGHT_BROWSERS_PATH);
      assert.equal(existsSync(env.TMPDIR), false);
    }
    assert.equal(calls[0].env.LOCAL_UI_TEST_TIMING, process.env.LOCAL_UI_TEST_TIMING);
  });
}

for (const failure of ['dashboard', 'home', 'both', 'interrupt']) {
  test('frontend pair drains both process groups before cleanup on ' + failure, async () => {
    const controller = new AbortController();
    const started = Promise.withResolvers();
    const finish = Promise.withResolvers();
    const roots = [];
    let settled = false;
    const check = runFrontendPair('dashboard', controller.signal, async (argv, { env }) => {
      if (argv.at(-1) === 'recovery') return;
      roots.push(env.TMPDIR);
      if (roots.length === 2) started.resolve();
      const name = argv.at(-1);
      if (failure === name || failure === 'both') throw new Error(name);
      await finish.promise;
    }).finally(() => { settled = true; });
    const rejected = assert.rejects(check, error => {
      if (failure === 'interrupt') assert.equal(error, controller.signal.reason);
      else assert.deepEqual(error.errors.map(e => e.message), failure === 'both' ? ['dashboard', 'home'] : [failure]);
      return true;
    });
    await started.promise;
    if (failure === 'interrupt') controller.abort();
    if (failure !== 'both') {
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(settled, false);
      assert.ok(roots.every(root => existsSync(root)));
    }
    finish.resolve();
    await rejected;
    assert.equal(roots.length, 2);
    assert.ok(roots.every(root => !existsSync(root)));
  });
}

test('both historical workers charge startup to a single wall deadline', async () => {
  let time = 0;
  const caps = [];
  await runFrontendPair('demo', new AbortController().signal, async (argv, options) => {
    if (argv.at(-1).startsWith('historical')) {
      caps.push(options.timeoutMs);
      time += 500;
    }
  }, () => time);
  assert.deepEqual(caps, [300_000, 299_500]);
});

test('an interrupted demo drains all three private directories before removal', { timeout: 5000 }, async () => {
  const controller = new AbortController();
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const roots = [];
  const done = runFrontendPair('demo', controller.signal, async (argv, { env }) => {
    roots.push(env.TMPDIR);
    if (roots.length === 3) started.resolve();
    if (argv.at(-1) === 'historical-desktop') await release.promise;
  });
  await started.promise;
  controller.abort();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(roots.every(root => existsSync(root)));
  release.resolve();
  await assert.rejects(done, error => error === controller.signal.reason);
  assert.ok(roots.every(root => !existsSync(root)));
});

test('unknown or already interrupted pairs launch nothing', async () => {
  const run = () => assert.fail('unexpected child');
  await assert.rejects(runFrontendPair('browser', new AbortController().signal, run), /Unknown frontend/);
  await assert.rejects(runFrontendPair('demo', AbortSignal.abort(new Error('stop')), run), /stop/);
});

for (const mode of ['failed', 'timed out', 'cancelled']) {
  test('recovery ' + mode + ' cannot produce a green pair or extend its budget', async () => {
    const controller = new AbortController();
    const calls = [];
    let time = 0;
    await assert.rejects(runFrontendPair('dashboard', controller.signal, async argv => {
      const name = argv.at(-1);
      calls.push(name);
      if (name !== 'recovery') return;
      if (mode === 'cancelled') controller.abort(new Error('interrupt'));
      if (mode === 'timed out') time = 300_000;
      throw new Error('fixture failure');
    }, () => time), error => {
      if (mode === 'cancelled') return error === controller.signal.reason;
      assert.deepEqual(error.errors.map(e => e.message), mode === 'failed'
        ? ['fixture failure'] : ['fixture failure', 'Historical demo deadline expired']);
      return true;
    });
    assert.deepEqual(calls.sort(), mode === 'failed' ? ['dashboard', 'home', 'recovery'] :
      mode === 'timed out' ? ['dashboard', 'recovery'] : ['recovery']);
  });
}
