import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { runFrontendPair } from './ci-frontend-pair.mjs';

for (const [lane, history] of [['web', 'recovery'], ['demo', 'historical']]) {
  test(lane + ' overlaps exactly the original two suites with private scratch and deadlines', async t => {
    const controller = new AbortController();
    const both = Promise.withResolvers();
    const calls = [];
    const timer = setTimeout(() => both.reject(new Error('suites did not overlap')), 5000);
    t.after(() => clearTimeout(timer));
    await runFrontendPair(lane, controller.signal, async (argv, options) => {
      calls.push({ argv, ...options });
      if (calls.length === 2) both.resolve();
      await both.promise;
      assert.ok(existsSync(options.env.TMPDIR));
    });
    const script = 'scripts/local-migration/ci-test-partitions.mjs';
    assert.deepEqual(calls.map(c => [c.argv, c.timeoutMs]), [
      [['pnpm', '--filter', 'web', 'exec', 'node', '../../' + script, lane], 600_000],
      [['node', script, history], 300_000],
    ]);
    assert.notEqual(calls[0].env.TMPDIR, calls[1].env.TMPDIR);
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

for (const failure of ['web', 'recovery', 'both', 'interrupt']) {
  test('frontend pair drains both process groups before cleanup on ' + failure, async () => {
    const controller = new AbortController();
    const started = Promise.withResolvers();
    const finish = Promise.withResolvers();
    const roots = [];
    let settled = false;
    const check = runFrontendPair('web', controller.signal, async (argv, { env }) => {
      roots.push(env.TMPDIR);
      if (roots.length === 2) started.resolve();
      const name = argv.at(-1);
      if (failure === name || failure === 'both') throw new Error(name);
      await finish.promise;
    }).finally(() => { settled = true; });
    const rejected = assert.rejects(check, error => {
      if (failure === 'interrupt') assert.equal(error, controller.signal.reason);
      else assert.deepEqual(error.errors.map(e => e.message), failure === 'both' ? ['web', 'recovery'] : [failure]);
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
