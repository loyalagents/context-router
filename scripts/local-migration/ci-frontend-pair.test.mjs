import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { runFrontendPair } from './ci-frontend-pair.mjs';

for (const [lane, history] of [['web', 'home'], ['demo', 'historical']]) {
  test(lane + ' overlaps exactly the original two suites with private scratch and deadlines', async t => {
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
        assert.equal(lane, 'web');
        assert.equal(calls.length, 0);
        assert.deepEqual(argv, ['node', script, 'recovery']);
        assert.equal(options.timeoutMs, 300_000);
        assert.equal(options.signal, controller.signal);
        assert.equal(options.env.LOCAL_UI_TEST_TIMING, undefined);
        recovery = options.env.TMPDIR;
        elapsed = 12_345;
        return;
      }
      if (lane === 'web') assert.equal(elapsed, 12_345);
      calls.push({ argv, ...options });
      if (calls.length === 2) both.resolve();
      await both.promise;
      assert.ok(existsSync(options.env.TMPDIR));
    }, () => elapsed);
    if (lane === 'web') assert.equal(existsSync(recovery), false);
    // Independent mkdir calls can finish in either order.
    calls.sort((a, b) => b.timeoutMs - a.timeoutMs);
    assert.deepEqual(calls.map(c => [c.argv, c.timeoutMs]), [
      [['pnpm', '--filter', 'web', 'exec', 'node', '../../' + script, lane], 600_000],
      [['node', script, history], 300_000 - elapsed],
    ]);
    assert.notEqual(calls[0].env.TMPDIR, calls[1].env.TMPDIR);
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
    assert.equal(calls[1].env.LOCAL_UI_TEST_TIMING, undefined);
  });
}

for (const failure of ['web', 'home', 'both', 'interrupt']) {
  test('frontend pair drains both process groups before cleanup on ' + failure, async () => {
    const controller = new AbortController();
    const started = Promise.withResolvers();
    const finish = Promise.withResolvers();
    const roots = [];
    let settled = false;
    const check = runFrontendPair('web', controller.signal, async (argv, { env }) => {
      if (argv.at(-1) === 'recovery') return;
      roots.push(env.TMPDIR);
      if (roots.length === 2) started.resolve();
      const name = argv.at(-1);
      if (failure === name || failure === 'both') throw new Error(name);
      await finish.promise;
    }).finally(() => { settled = true; });
    const rejected = assert.rejects(check, error => {
      if (failure === 'interrupt') assert.equal(error, controller.signal.reason);
      else assert.deepEqual(error.errors.map(e => e.message), failure === 'both' ? ['web', 'home'] : [failure]);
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
    await assert.rejects(runFrontendPair('web', controller.signal, async argv => {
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
    assert.deepEqual(calls.sort(), mode === 'failed' ? ['home', 'recovery', 'web'] :
      mode === 'timed out' ? ['recovery', 'web'] : ['recovery']);
  });
}
