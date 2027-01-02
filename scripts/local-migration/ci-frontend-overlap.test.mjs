import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { runFrontendOverlap } from './ci-frontend-overlap.mjs';

function launch(lane, holdGeneration = false, holdSetup = false, holdGraphql = false) {
  const controller = new AbortController();
  const started = new Map(), finish = new Map(), calls = new Map();
  let time = 0;
  for (const name of ['packages', 'apt', 'prisma:generate', 'prebuild', 'backend', 'web', 'chromium', 'oauth', 'browser', 'permissions', 'client-names', 'snapshots', 'boundary', 'access', 'uncertain', 'contributor', 'web-rest', 'source', 'demo', 'historical', 'historical-desktop']) {
    started.set(name, Promise.withResolvers());
    finish.set(name, Promise.withResolvers());
  }
  const run = async (argv, options) => {
    if (argv[0] === 'bash' && !holdSetup) return;
    if (argv[1]?.endsWith('/build-diagnostics.mjs')) throw new Error('optional');
    const lowered = argv[0] === '/usr/bin/nice';
    if (lowered) {
      assert.deepEqual(argv.slice(0, 3), ['/usr/bin/nice', '-n', argv.at(-1) === 'build' ? '5' : '10']);
      argv = argv.slice(3);
    }
    const name = argv.at(-1).endsWith('/build-next.mjs') ? 'web' :
      argv.at(-1) === 'build' ? argv[2] :
      argv[1]?.endsWith('/ci-install-chromium.mjs') ? 'chromium' : argv.at(-1);
    assert.equal(calls.has(name), false);
    calls.set(name, { argv, lowered, ...options });
    started.get(name).resolve();
    await finish.get(name).promise;
  };
  const done = runFrontendOverlap(lane, controller.signal, run, () => time);
  if (!holdGraphql) finish.get('prebuild').resolve();
  if (!holdGeneration) finish.get('prisma:generate').resolve();
  return {
    controller, calls, done,
    wait: (...names) => Promise.all(names.map(name => started.get(name).promise)),
    pass: (...names) => names.forEach(name => finish.get(name).resolve()),
    fail: name => finish.get(name).reject(new Error(name)),
    advance: ms => { time += ms; },
  };
}

for (const lane of ['demo', 'browser']) {
  test(lane + ' starts Chromium alongside generation and drains both failures without building', async () => {
    const { calls, done, wait, fail } = launch(lane, true);
    await wait('chromium', 'prisma:generate');
    const prisma = calls.get('prisma:generate');
    assert.deepEqual(prisma.argv, ['pnpm', '--filter', 'backend', 'prisma:generate']);
    assert.equal(prisma.timeoutMs, 300_000);
    assert.equal(prisma.env.PLAYWRIGHT_BROWSERS_PATH, undefined);
    assert.equal(prisma.env.LOCAL_UI_TEST_TIMING, undefined);
    fail('prisma:generate');
    await new Promise(resolve => setImmediate(resolve));
    fail('chromium');
    await assert.rejects(done, error => {
      assert.deepEqual(error.errors.map(e => e.message), ['prisma:generate', 'chromium']);
      return true;
    });
    assert.equal(calls.size, 3);
    assert.ok(calls.has('prebuild'));
  });
}

for (const [lane, early, first] of [
  ['browser', 'oauth', 'oauth'], ['browser', 'oauth', 'browser'], ['demo', 'source', 'source'], ['demo', 'source', 'demo'],
]) {
  test(lane + ' waits for both HCP dependencies and drains all suites when ' + first + ' finishes first', { timeout: 5000 }, async () => {
    const { calls, done, wait, pass, advance, controller } = launch(lane);
    await wait('backend', 'web', 'chromium');
    for (const app of ['backend', 'web']) {
      const build = calls.get(app);
      assert.deepEqual(build.argv, app === 'web'
        ? ['pnpm', '--filter', 'web', 'exec', 'node', '../../scripts/local-migration/build-next.mjs']
        : ['pnpm', '--filter', 'backend', 'build']);
      assert.equal(build.timeoutMs, 300_000);
      assert.equal(build.env.NODE_ENV, 'production');
      assert.equal(build.env.LOCAL_UI_TEST_TIMING, undefined);
      assert.equal(build.env.PLAYWRIGHT_BROWSERS_PATH, undefined);
    }
    const install = calls.get('chromium');
    assert.deepEqual(install.argv, ['node', 'scripts/local-migration/ci-install-chromium.mjs', 'web']);
    assert.equal(install.timeoutMs, 600_000);
    assert.equal(install.env.PLAYWRIGHT_BROWSERS_PATH, process.env.PLAYWRIGHT_BROWSERS_PATH);
    pass(lane === 'browser' ? 'backend' : 'chromium');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.size, 5);
    pass(lane === 'browser' ? 'chromium' : 'backend');
    await wait(early);
    assert.equal(calls.size, 6);
    assert.equal(calls.get(early).timeoutMs, 600_000);
    if (first === early) pass(early);
    advance(12_000);
    pass('web');
    await wait(lane);
    assert.equal(calls.get(lane).timeoutMs, 588_000);
    if (lane === 'demo') {
      await wait('historical', 'historical-desktop');
      assert.equal(calls.get('historical-desktop').timeoutMs, 300_000);
      assert.equal(calls.get('historical').timeoutMs, 300_000);
      assert.deepEqual(calls.get('historical').argv, ['node', 'scripts/local-migration/ci-test-partitions.mjs', 'historical']);
      if (first === 'demo') {
        assert.equal(calls.has('access'), false);
        advance(20_000);
        pass('demo');
      }
      // Neither historical queue has finished yet.
      await wait('access');
      assert.equal(calls.get('access').timeoutMs, first === 'demo' ? 568_000 : 588_000);
      assert.equal(calls.has('uncertain'), false);
      advance(5_000);
      pass(first === 'demo' ? 'source' : 'access');
      await wait('uncertain');
      assert.equal(calls.get('uncertain').timeoutMs, first === 'demo' ? 563_000 : 583_000);
      pass('historical', 'historical-desktop', 'demo', 'access', 'source', 'uncertain');
    } else {
      if (first === 'browser') {
        assert.equal(calls.has('permissions'), false);
        advance(30_000);
        pass('browser');
      }
      await wait('permissions');
      assert.equal(calls.get('permissions').timeoutMs, first === 'browser' ? 558_000 : 588_000);
      assert.equal(calls.has('snapshots'), false);
      assert.equal(calls.has('client-names'), false);
      assert.equal(calls.has('boundary'), false);
      advance(8000);
      pass(first === 'browser' ? 'oauth' : 'browser');
      await wait('client-names');
      assert.equal(calls.get('client-names').timeoutMs, first === 'browser' ? 550_000 : 580_000);
      assert.equal(calls.has('boundary'), false);
      pass('permissions', 'client-names');
    }
    await done;
    assert.equal(calls.size, lane === 'demo' ? 11 : 9);
    assert.equal(calls.has('snapshots'), false);
    const dirs = new Set();
    for (const [name, { env, argv, signal, echo, lowered }] of calls) {
      assert.equal(lowered, ['chromium', 'backend'].includes(name) ||
        lane === 'demo' && ['source', 'demo', 'access', 'uncertain', 'historical', 'historical-desktop'].includes(name), name);
      assert.equal(signal, controller.signal);
      assert.equal(echo, true);
      if (['prisma:generate', 'prebuild', 'backend', 'web', 'chromium'].includes(name)) continue;
      if (!name.startsWith('historical')) {
        assert.deepEqual(argv, ['pnpm', '--filter', 'web', 'exec', 'node', '../../scripts/local-migration/ci-test-partitions.mjs', name]);
        assert.equal(env.LOCAL_UI_TEST_TIMING, process.env.LOCAL_UI_TEST_TIMING);
      }
      assert.equal(env.DATABASE_URL, undefined);
      assert.equal(env.MIGRATION_TEST_ADMIN_URL, undefined);
      assert.equal(existsSync(env.TMPDIR), false);
      dirs.add(env.TMPDIR);
    }
    assert.equal(dirs.size, lane === 'demo' ? 6 : 4);
  });
}

for (const first of ['prebuild', 'prisma:generate']) {
  test('charge only active web work when ' + first + ' finishes first', { timeout: 5000 }, async () => {
    const { calls, done, wait, pass, advance } = launch('web', true, false, true);
    await wait('prisma:generate', 'prebuild', 'chromium');
    const graphql = calls.get('prebuild');
    assert.deepEqual(graphql.argv, ['pnpm', '--filter', 'web', 'run', 'prebuild']);
    assert.equal(graphql.timeoutMs, 300_000);
    assert.equal(graphql.env.NODE_ENV, 'production');
    assert.equal(graphql.env.CR_CI_WEBPACK_CACHE, undefined);
    advance(2000);
    pass(first);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.size, 3);
    advance(3000);
    pass(first === 'prebuild' ? 'prisma:generate' : 'prebuild');
    await wait('web', 'backend');
    assert.equal(calls.get('web').timeoutMs, first === 'prebuild' ? 298_000 : 295_000);
    assert.equal(calls.get('backend').timeoutMs, 300_000);
    pass('web', 'backend', 'chromium', 'contributor', 'web-rest', 'boundary');
    await done;
  });
}

test('an exhausted web build budget prevents both builds', { timeout: 5000 }, async () => {
  const { calls, done, wait, pass, advance } = launch('web', false, false, true);
  await wait('prebuild', 'chromium');
  advance(300_000);
  pass('prebuild', 'chromium');
  await assert.rejects(done, error => error.errors.some(e => /deadline expired/.test(e.message)));
  assert.equal(calls.size, 3);
});

for (const [lane, early] of [['demo', 'source'], ['web', 'contributor']]) {
  for (const failed of ['backend', 'chromium', 'web', 'interrupt']) {
    test(lane + ' failed ' + failed + ' prevents dependent launches and drains running children', { timeout: 5000 }, async () => {
      const { controller, calls, done, wait, pass, fail } = launch(lane);
      let settled = false;
      const rejected = assert.rejects(done.finally(() => { settled = true; }), error =>
        failed === 'interrupt' ? error === controller.signal.reason : error.errors.some(e => e.message === failed));
      await wait('backend', 'web', 'chromium');
      const late = failed === 'web' || failed === 'interrupt';
      if (late) {
        pass('backend', 'chromium');
        await wait(early);
        if (lane === 'web') await wait('boundary');
        if (failed === 'interrupt') { controller.abort(); pass('web'); }
        else fail('web');
      } else {
        pass('web');
        fail(failed);
      }
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(settled, false);
      pass(late ? early : failed === 'backend' ? 'chromium' : 'backend');
      if (late && lane === 'web') {
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(settled, false);
        assert.equal(calls.has('web-rest'), false);
        pass('boundary');
      }
      await rejected;
      assert.equal(calls.size, late ? (lane === 'web' ? 7 : 6) : 5);
    });
  }
}

test('an early test rejection cannot go green or suppress independent tests when Next finishes first', async () => {
  const { done, wait, pass, fail } = launch('browser');
  await wait('backend', 'web', 'chromium');
  pass('web', 'backend', 'chromium');
  await wait('browser', 'oauth');
  fail('oauth');
  await wait('permissions');
  fail('permissions');
  await wait('client-names');
  fail('client-names');
  pass('browser');

  await assert.rejects(done, error => {
    assert.deepEqual(error.errors.map(e => e.message).sort(), ['client-names', 'oauth', 'permissions']);
    return true;
  });
});

test('demo workers keep normal priority when Next has already finished', { timeout: 5000 }, async () => {
  const { calls, done, wait, pass } = launch('demo');
  await wait('web', 'backend', 'chromium');
  pass('web', 'backend');
  await new Promise(resolve => setImmediate(resolve));
  pass('chromium');
  await wait('source', 'demo', 'historical', 'historical-desktop');
  pass('source', 'demo', 'access', 'uncertain', 'historical', 'historical-desktop');
  await done;
  for (const [name, call] of calls) assert.equal(call.lowered, name === 'chromium' || name === 'backend');
});

test('source, grant, access, uncertain and historical failures are all retained after early source failure', { timeout: 5000 }, async () => {
  const { done, wait, pass, fail } = launch('demo');
  await wait('backend', 'web', 'chromium');
  pass('backend', 'chromium');
  await wait('source');
  fail('source');
  await new Promise(resolve => setImmediate(resolve));
  pass('web');
  await wait('demo', 'historical', 'historical-desktop');
  await wait('access');
  fail('access');
  await wait('uncertain');
  fail('uncertain');
  fail('historical');
  fail('historical-desktop');
  fail('demo');
  await assert.rejects(done, error => {
    assert.equal(error.errors[0].message, 'source');
    assert.deepEqual(error.errors.map(e => e.message).sort(), ['access', 'demo', 'historical', 'historical-desktop', 'source', 'uncertain']);
    return true;
  });
});

test('elapsed web budget cannot be reset by starting a later partition', async () => {
  const { calls, done, wait, pass, advance } = launch('browser');
  await wait('backend', 'web', 'chromium');
  pass('backend', 'chromium');
  await wait('oauth');
  advance(600_000);
  pass('oauth', 'web');
  await assert.rejects(done, error => error.errors.some(e => /deadline expired/.test(e.message)));
  assert.equal(calls.size, 6);
});

for (const lane of ['browser', 'demo', 'web', 'dashboard']) {
  test(lane + ' starts builds on frozen install, keeps Chromium behind font verification', { timeout: 5000 }, async () => {
    const { calls, done, wait, pass, fail } = launch(lane, false, true);
    await wait('packages', 'apt');
    for (const phase of ['packages', 'apt']) {
      assert.deepEqual(calls.get(phase).argv, ['bash', 'scripts/local-migration/ci-prepare-web.sh', phase]);
      assert.equal(calls.get(phase).env.PLAYWRIGHT_BROWSERS_PATH, undefined);
      assert.equal(calls.get(phase).timeoutMs, phase === 'packages' ? 660_000 : 90_000);
    }
    assert.equal(calls.size, 2);
    pass('packages');
    await wait('backend', 'web');
    assert.equal(calls.size, 6);
    pass('backend', 'web');
    fail('apt');
    await assert.rejects(done, error => error.errors[0].message === 'apt');
    assert.equal(calls.size, 6);
  });
}
test('failed frozen install drains APT without starting generation, Chromium or tests', { timeout: 5000 }, async () => {
  const { calls, done, wait, fail } = launch('web', false, true);
  await wait('packages', 'apt');
  fail('packages');
  await new Promise(resolve => setImmediate(resolve));
  fail('apt');
  await assert.rejects(done, error => {
    assert.deepEqual(error.errors.map(e => e.message).sort(), ['apt', 'packages']);
    return true;
  });
  assert.equal(calls.size, 2);
});

for (const lane of ['web', 'dashboard']) {
  test(lane + ' lowers Chromium and backend priority and joins all required work', { timeout: 5000 }, async () => {
    const { calls, done, wait, pass } = launch(lane, true, true);
    await wait('packages', 'apt');
    pass('apt');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.size, 2);
    pass('packages');
    await wait('chromium', 'prisma:generate');
    pass('prisma:generate');
    await wait('backend', 'web');
    pass('web', 'chromium', 'backend');
    if (lane === 'web') {
      await wait('contributor', 'web-rest');
      pass('contributor', 'web-rest', 'boundary');
    }
    await done;
    assert.equal(calls.size, lane === 'web' ? 10 : 7);
    assert.deepEqual(calls.get('chromium').argv, ['node', 'scripts/local-migration/ci-install-chromium.mjs', 'web']);
    assert.equal(calls.get('chromium').timeoutMs, 600000);
    for (const [name, options] of calls) assert.equal(options.lowered, name === 'chromium' || name === 'backend');
  });
}

test('both web workers wait for Chromium and share the deadline from backend readiness', { timeout: 5000 }, async () => {
  const { calls, done, wait, pass, fail, advance } = launch('web');
  await wait('backend', 'web', 'chromium');
  pass('backend');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.has('contributor'), false);
  assert.equal(calls.has('boundary'), false);
  advance(2000);
  pass('chromium');
  await wait('contributor', 'boundary');
  assert.equal(calls.get('boundary').timeoutMs, 598_000);
  assert.equal(calls.has('web-rest'), false);
  assert.equal(calls.get('contributor').timeoutMs, 598_000);
  advance(10_000);
  fail('contributor');
  await new Promise(resolve => setImmediate(resolve));
  pass('web');
  await wait('web-rest');
  assert.equal(calls.get('web-rest').timeoutMs, 588_000);
  fail('web-rest');
  fail('boundary');
  await assert.rejects(done, error => {
    assert.deepEqual(error.errors.map(e => e.message).sort(), ['boundary', 'contributor', 'web-rest']);
    return true;
  });
  const suites = ['contributor', 'web-rest', 'boundary'];
  assert.equal(new Set(suites.map(name => calls.get(name).env.TMPDIR)).size, 3);
  for (const lane of suites) {
    const { argv, env } = calls.get(lane);
    assert.deepEqual(argv, ['pnpm', '--filter', 'web', 'exec', 'node', '../../scripts/local-migration/ci-test-partitions.mjs', lane]);
    assert.equal(env.DATABASE_URL, undefined);
    assert.equal(env.MIGRATION_TEST_ADMIN_URL, undefined);
    assert.equal(existsSync(env.TMPDIR), false);
  }
});

test('boundary can free the second web slot but web-rest still needs Next', { timeout: 5000 }, async () => {
  const { calls, done, wait, pass } = launch('web');
  await wait('backend', 'web', 'chromium');
  pass('backend', 'chromium');
  await wait('boundary', 'contributor');
  pass('boundary');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.has('web-rest'), false);
  pass('web');
  await wait('web-rest');
  pass('web-rest', 'contributor');
  await done;
});

test('web waits for backend when Next and Chromium finish first', { timeout: 5000 }, async () => {
  const { calls, done, wait, pass } = launch('web');
  await wait('backend', 'web', 'chromium');
  pass('chromium', 'web');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.size, 5);
  pass('backend');
  await wait('web-rest', 'contributor');
  assert.equal(calls.has('boundary'), false);
  assert.equal(calls.has('client-names'), false);
  assert.equal(calls.has('access'), false);
  pass('web-rest');
  await wait('boundary');
  pass('boundary', 'contributor');
  await done;
});

test('a slow Chromium installation cannot reset the web test deadline', { timeout: 5000 }, async () => {
  const { calls, done, wait, pass, advance } = launch('web');
  await wait('backend', 'web', 'chromium');
  pass('backend', 'web');
  await new Promise(resolve => setImmediate(resolve));
  advance(600_000);
  pass('chromium');
  await assert.rejects(done, error => {
    assert.deepEqual(error.errors.map(e => e.message), Array(3).fill('Frontend deadline expired'));
    return true;
  });
  assert.ok(!calls.has('contributor') && !calls.has('web-rest') && !calls.has('boundary'));
});

for (const [lane, first, second, queued] of [
  ['browser', 'oauth', 'browser', 'client-names'], ['web', 'contributor', 'web-rest', 'boundary'], ['demo', 'source', 'demo', 'access'],
]) {
  test(lane + ' cancellation prevents queued work and drains all active children', { timeout: 5000 }, async () => {
    const { controller, calls, done, wait, pass } = launch(lane);
    await wait('backend', 'web', 'chromium');
    pass('web', 'backend', 'chromium');
    await wait(first, second);
    if (lane === 'browser') {
      pass(first);
      await wait('permissions');
    } else if (lane === 'demo') await wait('historical', 'historical-desktop');
    const root = calls.get(second).env.TMPDIR;
    controller.abort();
    if (lane === 'browser') pass('permissions');
    else if (lane === 'demo') pass(first, 'historical', 'historical-desktop');
    else pass(first);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.has(queued), false);
    assert.equal(calls.has('uncertain'), false);
    assert.equal(calls.has('boundary'), false);
    assert.ok(existsSync(root));
    pass(second);
    await assert.rejects(done, error => error === controller.signal.reason);
    assert.equal(existsSync(root), false);
  });
}
