import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { initializeAhead, prepareSource, sourcePhase } from './hcp-source-fixture.mjs';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import { startContributorPair, waitForContributorOutput } from './contributor-fixture.mjs';
import { declineCheck } from './hcp-decline.mjs';
import { cachedFixtureCli, contributorCacheEnv, fixtureCacheEnv, prepareDraftPair, prepareUi, runContributorTabs, startBrowser, waitForStore } from './browser-processes.mjs';
import { demoSeedSlot, modelUiSlot, ownUiServer, prestartSlot, prepareSpareStore, spareUi } from './fixture-server.mjs';
import { fixtureCommands, readFixtureReceipts, runFixtureCommands } from './fixture-admin.mjs';

const origin = 'http://127.0.0.1:1234';
const timing = { phase: () => () => {} };
function probeBrowser(navigate, onClose) {
  const tabs = [];
  return {
    tabs,
    async newPage() {
      const tab = {
        index: tabs.length, closed: 0,
        async route(pattern, guard) {
          assert.equal(pattern, '**/*');
          for (const [url, expected] of [[origin + '/dashboard', 'continue'], [origin + '0', 'abort']]) {
            const result = guard({ request: () => ({ url: () => url }), continue: () => 'continue', abort: () => 'abort' });
            assert.equal(result, expected);
          }
          tab.guarded = true;
        },
        async goto(url) {
          assert.ok(tab.guarded);
          assert.equal(url, origin + '/dashboard');
          await navigate?.(tab);
        },
        async close() { tab.closed++; onClose?.(tab); },
      };
      tabs.push(tab);
      return tab;
    },
  };
}

test('a profile draft can overlap one locked peer only after the first navigation', async () => {
  for (const prestart of [true, false]) {
    const events = [];
    let count = 0;
    const pair = await prepareDraftPair({ prestart, timing }, async () => {
      const id = ++count;
      events.push('open' + id);
      await Promise.resolve();
      events.push('ready' + id);
      return id;
    }, async tab => {
      events.push('edit' + tab);
      await new Promise(resolve => setImmediate(resolve));
      events.push('drafted');
    });
    assert.deepEqual(pair, [1, 2]);
    assert.deepEqual(events, ['open1', 'ready1', 'edit1', ...(prestart
      ? ['open2', 'ready2', 'drafted'] : ['drafted', 'open2', 'ready2'])]);
  }
});

test('a failed draft or locked peer drains the other operation and reports both failures', async () => {
  for (const fault of ['edit', 'peer', 'both']) {
    let count = 0;
    const finished = [];
    const task = async name => {
      if (fault !== name) await new Promise(resolve => setImmediate(resolve));
      finished.push(name);
      if (fault === name || fault === 'both') throw Error(name);
    };
    await assert.rejects(prepareDraftPair({ prestart: true, timing },
      () => ++count === 1 ? 1 : task('peer'), () => task('edit')), error => {
      if (fault === 'both') assert.deepEqual(error.errors.map(e => e.message), ['edit', 'peer']);
      else assert.equal(error.message, fault);
      return true;
    });
    assert.deepEqual(finished.sort(), ['edit', 'peer']);
  }
});

test('contributor session probes prepare at most one fresh locked tab and claim strictly in order', async () => {
  for (const prestart of [false, true]) {
    const browser = probeBrowser();
    const visits = [];
    await runContributorTabs(browser, origin, [0, 1, 2], { prestart, timing }, async (index, tab) => {
      assert.equal(tab.index, index);
      assert.equal(tab.closed, 0);
      assert.equal(browser.tabs.length, Math.min(3, index + (prestart ? 2 : 1)));
      if (index) assert.equal(browser.tabs[index - 1].closed, 1);
      visits.push(index);
    });
    assert.deepEqual(visits, [0, 1, 2]);
    assert.deepEqual(browser.tabs.map(tab => tab.closed), [1, 1, 1]);
  }
});

test('failed contributor probes drain late tabs and preserve early navigation errors', async () => {
  for (const fault of ['navigation', 'probe', 'both']) {
    const wait = Promise.withResolvers();
    const firstClosed = Promise.withResolvers();
    const browser = probeBrowser(async tab => {
      if (!tab.index) return;
      if (fault === 'probe') await wait.promise;
      else throw Error('navigation');
    }, tab => {
      if (!tab.index) firstClosed.resolve();
    });
    const run = runContributorTabs(browser, origin, [0, 1, 2], { prestart: true, timing }, async index => {
      assert.equal(index, 0);
      await new Promise(resolve => setImmediate(resolve));
      if (fault !== 'navigation') throw Error('probe');
    });
    const failed = assert.rejects(run, error => {
      if (fault === 'both') assert.deepEqual(error.errors.map(e => e.message), ['probe', 'navigation']);
      else assert.equal(error.message, fault);
      return true;
    });
    if (fault === 'probe') {
      // The active probe has failed and its tab is closed. The pending
      // navigation must still be owned until it completes and closes.
      await Promise.race([firstClosed.promise, failed]);
      assert.deepEqual(browser.tabs.map(tab => tab.closed), [1, 0]);
      wait.resolve();
    }
    await failed;
    assert.deepEqual(browser.tabs.map(tab => tab.closed), [1, 1]);
  }
});

test('prepared model peers are single-use and only plain model cases can claim them', async () => {
  let launches = 0;
  const closed = [];
  const create = async owner => {
    const id = ++launches;
    owner.after(() => closed.push(id));
    return { id };
  };
  const disabled = modelUiSlot(false, create, assert.fail);
  disabled.fill();
  assert.equal(disabled.take({ model: true }), undefined);
  const slot = modelUiSlot(true, create, peer => ({
    workspace: { root: peer.id }, async dispose() { closed.push('ui' + peer.id); },
  }));
  slot.fill();
  slot.fill();
  for (const mode of [{}, { demo: true, model: true }, { model: true, sharing: true }])
    assert.equal(slot.take(mode), undefined);
  const first = await slot.take({ model: true });
  assert.equal(first.workspace.root, 1);
  assert.equal(first.peer.id, 1);
  assert.equal(slot.take({ model: true }), undefined);
  slot.fill();
  await slot.close();
  assert.deepEqual(closed, ['ui2', 2]);
  await first.dispose();
  assert.deepEqual(closed, ['ui2', 2, 'ui1', 1]);
});

test('model preparation drains peer startup, launch and receipt failures even when unused', async () => {
  for (const failure of ['peer', 'launch', 'admin', 'stop']) {
    const wait = Promise.withResolvers();
    const closed = [];
    const slot = modelUiSlot(true, async owner => {
      owner.after(() => closed.push('peer'));
      await wait.promise;
      if (failure === 'peer') throw Error(failure);
      return {};
    }, () => spareUi({ root: 'store' }, () => {
      if (failure === 'launch') throw Error(failure);
      return { async stop() { if (failure === 'stop') throw Error(failure); } };
    }, root => closed.push(root), async () => {
      if (failure === 'admin') throw Error(failure);
    }));
    slot.fill();
    const closing = assert.rejects(slot.close(), { message: failure });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(closed, []);
    wait.resolve();
    await closing;
    assert.deepEqual(closed, failure === 'peer' ? ['peer'] : ['store', 'peer']);
  }
});

test('unused grant spare drains administration even when UI shutdown fails', async () => {
  const pending = Promise.withResolvers();
  const removed = [];
  const spare = spareUi({ root: 'grant' }, () => ({
    async stop() { throw Error('UI failed'); },
  }), root => removed.push(root), () => pending.promise);
  const closing = assert.rejects(spare.dispose(), /UI failed/);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(removed, []);
  pending.resolve();
  await closing;
  assert.deepEqual(removed, ['grant']);
});

test('grant spare surfaces failed provisioning without opening the store or reusing it', async () => {
  let stopped = 0, removed = 0;
  const spare = spareUi({}, () => ({
    claim() { assert.fail('the spare cannot authorize access'); },
    async stop() { stopped++; },
  }), () => removed++, async () => { throw Error('provision failed'); });
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(spare.dispose(), /provision failed/);
  assert.equal(stopped, 1);
  assert.equal(removed, 1);
});

test('one full seed is reserved per claim and disposal waits for even a failed import', async () => {
  const first = Promise.withResolvers(), second = Promise.withResolvers();
  const pending = [first, second];
  const removed = [];
  let created = 0;
  const slot = prestartSlot(() => prepareSpareStore(
    { root: ++created }, ({ root }) => pending[root - 1].promise, root => removed.push(root)));
  slot.fill();
  slot.fill();
  assert.equal(created, 1);
  const claimed = slot.take();
  assert.equal(claimed.workspace.root, 1);
  assert.equal(slot.take(), undefined);
  first.resolve('seeded');
  assert.equal(await claimed.ready, 'seeded');
  slot.fill();
  assert.equal(created, 2);
  const closing = slot.close();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(removed, []);
  second.reject(new Error('failed seed'));
  await assert.rejects(closing, /failed seed/);
  assert.deepEqual(removed, [2]);
});

for (const sample of ['full', 'readable-work']) test(sample === 'full'
  ? 'only full dashboard demos claim a preloaded store, once per fresh root'
  : 'only readable-work demos claim a compact store, once per fresh root', async () => {
  const matching = { demo: true, demoSample: sample };
  const disabled = demoSeedSlot(false, sample, () => assert.fail('unexpected preparation'));
  disabled.fill();
  assert.equal(disabled.take(matching), undefined);
  await disabled.close();

  let created = 0;
  const removed = [];
  const slot = demoSeedSlot(true, sample, () => prepareSpareStore(
    { root: ++created }, async ({ root }) => root, root => removed.push(root)));
  assert.equal(slot.take(matching), undefined); // Filtered run without the preceding test.
  slot.fill();
  for (const options of [{ demo: false }, { model: true }, { healthDemo: true },
    { demoSample: 'categories' }, { demoSample: 'refresh' }, { demoSample: sample === 'full' ? 'readable-work' : 'full' }]) {
    assert.equal(slot.take({ ...matching, ...options }), undefined);
  }
  slot.fill();
  const first = slot.take(matching);
  assert.equal(await first.ready, 1);
  assert.equal(slot.take(matching), undefined);
  slot.fill();
  await slot.close(); // The next test was filtered out.
  assert.deepEqual(removed, [2]);
  await first.dispose();
  assert.deepEqual(removed, [2, 1]);
});

for (const mode of ['healthDemo', 'model']) {
  test('only the matching full ' + mode + ' case can claim a fresh seed', async () => {
    const full = { demo: true, demoSample: 'full' };
    const matching = { ...full, [mode]: true };
    const removed = [];
    let created = 0;
    const slot = demoSeedSlot(true, 'full', () => prepareSpareStore(
      { root: ++created }, async ({ root }) => root, root => removed.push(root)), { [mode]: true });
    assert.equal(slot.take(matching), undefined);
    slot.fill();
    for (const other of [full, { ...full, [mode === 'model' ? 'healthDemo' : 'model']: true },
      { ...full, model: true, healthDemo: true }, { ...matching, demo: false },
      { ...matching, sharing: true }, { ...matching, demoSample: 'categories' }]) {
      assert.equal(slot.take(other), undefined);
    }
    const claimed = slot.take(matching);
    assert.equal(await claimed.ready, 1);
    assert.equal(slot.take(matching), undefined);
    slot.fill();
    await slot.close();
    await claimed.dispose();
    assert.deepEqual(removed, [2, 1]);
  });
}

test('a dashboard model seed survives personal and ordinary demo navigation without a second import', async () => {
  let imports = 0;
  const seed = Promise.withResolvers();
  const slot = demoSeedSlot(true, 'full', () => prepareSpareStore(
    { root: ++imports }, () => seed.promise, () => {}), { model: true });
  slot.fill();
  assert.equal(slot.take({ demo: true, demoSample: 'categories' }), undefined);
  for (const demo of [false, true]) {
    assert.equal(slot.take({ demo, demoSample: 'full' }), undefined);
    slot.fill();
  }
  assert.equal(imports, 1);
  seed.resolve('ready');
  const claimed = slot.take({ demo: true, model: true, demoSample: 'full' });
  assert.equal(await claimed.ready, 'ready');
  await claimed.dispose();
  await slot.close();
});

test('early seed rejection reaches the claiming test without an unhandled rejection', async () => {
  const spare = prepareSpareStore({ root: 1 }, async () => { throw new Error('setup failed'); });
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(spare.ready, /setup failed/);
});

test('browser starts during UI startup and the page waits for both', async () => {
  const ui = Promise.withResolvers();
  const chrome = Promise.withResolvers();
  const events = [];
  const browser = { close: () => events.push('browser closed') };
  const session = startBrowser(ui.promise, () => {
    events.push('launch');
    return chrome.promise;
  }, () => events.push('server stopped'));
  session.ready.then(() => events.push('ready'));
  await Promise.resolve();
  assert.deepEqual(events, ['launch']);
  chrome.resolve(browser);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['launch']);
  ui.resolve('origin');
  assert.deepEqual(await session.ready, ['origin', browser]);
  await session.close();
  assert.deepEqual(events, ['launch', 'ready', 'browser closed', 'server stopped']);
});

test('failed UI startup still closes a browser that finishes launching during teardown', async () => {
  const chrome = Promise.withResolvers();
  const events = [];
  const session = startBrowser(Promise.reject(new Error('UI failed')), () => chrome.promise,
    () => events.push('server stopped'));
  await assert.rejects(session.ready, /UI failed/);
  const closing = session.close();
  chrome.resolve({ close: () => events.push('browser closed') });
  await closing;
  assert.deepEqual(events, ['browser closed', 'server stopped']);
});

test('launch and close failures propagate while still stopping the UI child', async () => {
  let stops = 0;
  const failed = startBrowser(Promise.resolve(), async () => { throw new Error('launch failed'); }, () => stops++);
  await assert.rejects(failed.ready, /launch failed/);
  await failed.close();
  const opened = startBrowser(Promise.resolve(), async () => ({
    close: async () => { throw new Error('close failed'); },
  }), () => stops++);
  await opened.ready;
  await assert.rejects(opened.close(), /close failed/);
  assert.equal(stops, 2);
});

test('fixture compile caches are private to one file, disposable and disabled during coverage', t => {
  const cleanups = [];
  const register = fn => { cleanups.push(fn); t.after(fn); };
  const first = fixtureCacheEnv(register, { NODE_COMPILE_CACHE: '/untrusted' }, []);
  const second = fixtureCacheEnv(register, {}, []);
  assert.notEqual(first.NODE_COMPILE_CACHE, '/untrusted');
  assert.notEqual(first.NODE_COMPILE_CACHE, second.NODE_COMPILE_CACHE);
  assert.equal(fs.statSync(first.NODE_COMPILE_CACHE).mode & 0o777, 0o700);
  cleanups[0]();
  assert.equal(fs.existsSync(first.NODE_COMPILE_CACHE), false);
  assert.ok(fs.existsSync(second.NODE_COMPILE_CACHE));
  const privateRoot = second.NODE_COMPILE_CACHE;
  const cache = contributorCacheEnv(privateRoot, { NODE_COMPILE_CACHE: '/untrusted' }, []);
  assert.ok(cache.NODE_COMPILE_CACHE.startsWith(privateRoot + '/.node-compile-'));
  assert.equal(fs.statSync(cache.NODE_COMPILE_CACHE).mode & 0o777, 0o700);
  assert.notEqual(contributorCacheEnv(privateRoot, {}, []).NODE_COMPILE_CACHE, cache.NODE_COMPILE_CACHE);
  for (const env of [
    { NODE_V8_COVERAGE: 'coverage' },
    { NODE_DISABLE_COMPILE_CACHE: '1' },
    { NODE_OPTIONS: '--experimental-test-coverage' },
  ]) {
    assert.deepEqual(fixtureCacheEnv(register, env, []), {});
    assert.deepEqual(contributorCacheEnv(privateRoot, env, []), {});
  }
  assert.deepEqual(fixtureCacheEnv(register, {}, ['--experimental-test-coverage']), {});
  assert.deepEqual(contributorCacheEnv(privateRoot, {}, ['--experimental-test-coverage']), {});
  assert.equal(cleanups.length, 2);
});

test('CLI children share only the private cache and cleanup waits for their close', async t => {
  let cleanup;
  const launch = cachedFixtureCli(fn => { cleanup = fn; }, (exe, args, options) => {
    assert.equal(exe, process.execPath);
    const child = Object.assign(new EventEmitter(), { pid: 42, exitCode: null, signalCode: null,
      env: options.env, kill(signal) { this.stopped = signal; } });
    return child;
  }, {}, []);
  const first = launch(['init'], { env: { PATH: 'one' } });
  const second = launch(['serve'], { env: { PATH: 'two' } });
  const cache = first.env.NODE_COMPILE_CACHE;
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }));
  assert.equal(fs.statSync(cache).mode & 0o777, 0o700);
  assert.deepEqual(second.env, { PATH: 'two', NODE_COMPILE_CACHE: cache });
  first.emit('close', 0);
  const closing = cleanup();
  assert.equal(first.stopped, undefined);
  assert.equal(second.stopped, 'SIGKILL');
  assert.ok(fs.existsSync(cache));
  second.emit('close', null, 'SIGKILL');
  await closing;
  assert.equal(fs.existsSync(cache), false);
});

test('source CLI launches preserve the caller environment during coverage', async () => {
  let cleanup;
  const launch = cachedFixtureCli(fn => { cleanup = fn; }, (exe, args, options) => {
    assert.deepEqual(options.env, { PATH: 'only' });
    return new EventEmitter();
  }, { NODE_V8_COVERAGE: 'coverage' }, []);
  launch(['init'], { env: { PATH: 'only' } }).emit('close', 0);
  await cleanup();
});

test('fixture batches keep seed ordering and stop before any command following a failure', async () => {
  const manual = fixtureCommands('manual', '/fixture');
  assert.deepEqual(manual, [
    ['initialize'], ['upgrade'], ['provision', '--label', 'synthetic-browser-peer', '--out', '/fixture/mcp.token'],
  ]);
  assert.deepEqual(fixtureCommands('before-seed', '/fixture'), manual.slice(0, 2));
  const roles = fixtureCommands('roles', '/fixture', 'writer');
  assert.deepEqual(roles, [
    ['rename', '--id', 'writer', '--label', 'Codex — writer'],
    ['permissions', '--id', 'writer', '--capabilities', 'preferences:write,preferences:define', '--targets', '*'],
    ['provision', '--label', 'Claude Code — reader', '--out', '/fixture/second.token'],
    ['permissions', '--id', null, '--capabilities', 'preferences:read', '--targets', '*'],
  ]);
  assert.throws(() => fixtureCommands('roles', '/fixture'));
  assert.throws(() => fixtureCommands('unknown', '/fixture'));
  for (const commands of [manual, roles]) {
    for (let failed = 0; failed <= commands.length; failed++) {
      const calls = [];
      const run = argv => calls.push(argv) === failed + 1 ? 2 : 0;
      const reader = '-' + 'r'.repeat(21);
      const code = await runFixtureCommands(commands, ({ argv }) => run(argv), run, file => {
        assert.equal(file, '/fixture/second.token');
        assert.equal(calls.length, 3);
        return 'cr_mcp_' + reader + '.' + 's'.repeat(43);
      });
      assert.equal(code, failed === commands.length ? 0 : 2);
      assert.deepEqual(calls, commands.slice(0, failed + 1).map(argv =>
        argv[2] === null ? argv.with(2, reader) : argv));
    }
  }
});

test('fixture setup validates ordered receipts and returns only the new identity even for duplicate labels', () => {
  const commands = fixtureCommands('manual', '/fixture');
  const identity = { type: 'context-router.local-identity.admin', version: 1, operation: 'initialize', status: 'ok' };
  const upgrade = { type: 'context-router.local-mcp.admin', version: 1, operation: 'upgrade', result: 'upgraded' };
  const label = 'synthetic-browser-peer';
  const provision = { ...upgrade, operation: 'provision', result: { id: 'first', label, policy: {} } };
  const read = rows => readFixtureReceipts(rows.map(row => JSON.stringify(row)).join('\n'), commands);
  assert.deepEqual(read([identity, upgrade, provision]), { id: 'first', label });
  assert.deepEqual(readFixtureReceipts(JSON.stringify({ ...provision, result: { id: 'second', label } }),
    [['provision', '--label', label, '--out', '/fixture/second.token']]), { id: 'second', label });
  for (const bad of [
    [identity, upgrade], [identity, upgrade, provision, provision], [upgrade, identity, provision],
    [{ ...identity, status: 'failed' }, upgrade, provision], [identity, { ...upgrade, result: 'unexpected' }, provision],
    [identity, upgrade, { ...provision, result: { id: '', label } }],
    [identity, upgrade, { ...provision, result: { id: 'first', label: 'wrong' } }],
  ]) assert.throws(() => read(bad));
});

test('reader permissions require a distinct provisioned client and its final read-only receipt', async () => {
  const writer = 'a'.repeat(22), reader = 'b'.repeat(22);
  const commands = fixtureCommands('roles', '/fixture', writer);
  for (const token of ['invalid', 'cr_mcp_' + writer + '.' + 'x'.repeat(43)]) {
    let count = 0;
    await assert.rejects(runFixtureCommands(commands, null, () => { count++; return 0; }, () => token),
      /Invalid fixture reader/);
    assert.equal(count, 3);
  }
  const rows = commands.map(([operation], i) => ({
    type: 'context-router.local-mcp.admin', version: 1, operation,
    result: { id: i < 2 ? writer : reader, label: i < 2 ? 'Codex — writer' : 'Claude Code — reader',
      policy: { capabilities: ['preferences:read'], targets: ['*'], allowSensitive: false } },
  }));
  const read = records => readFixtureReceipts(records.map(row => JSON.stringify(row)).join('\n'), commands);
  assert.deepEqual(read(rows), { id: reader, label: 'Claude Code — reader' });
  assert.throws(() => read(rows.slice(0, -1)));
  assert.throws(() => read(rows.with(3, rows[1])));
  for (const change of [{ id: writer }, { id: 'other' }, { label: 'Codex — writer' }, { policy: {} }])
    assert.throws(() => read(rows.with(3, { ...rows[3], result: { ...rows[3].result, ...change } })));
  assert.throws(() => read(rows.map(row => ({ ...row, result: { ...row.result, id: writer } }))));
});

function uiChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stdio = [null, child.stdout, null, new PassThrough()];
  return child;
}

test('the spare UI belongs to only one test and file cleanup drains an unused spare', async () => {
  const events = [];
  const slot = prestartSlot(() => {
    const id = events.length;
    events.push('start ' + id);
    return { id, async dispose() { await Promise.resolve(); events.push('stop ' + id); } };
  });
  assert.equal(slot.take(), undefined);
  slot.fill(); slot.fill();
  const first = slot.take();
  assert.equal(slot.take(), undefined);
  slot.fill();
  assert.equal(first.id, 0);
  await slot.close();
  assert.deepEqual(events, ['start 0', 'start 1', 'stop 1']);
});

function monitoredChild() {
  const child = uiChild();
  child.pid = 42;
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.signalCode = null;
  child.kill = signal => {
    child.signalCode = signal;
    setImmediate(() => child.emit('close', null, signal));
  };
  return child;
}

test('a prepared manual store stays gated across intervening fixtures and is claimed only once', async () => {
  const child = monitoredChild();
  const gate = child.stdio[3];
  const removed = [];
  let preparations = 0;
  const slot = prestartSlot(() => spareUi({ root: 'manual' }, () => ownUiServer(child, false),
    root => removed.push(root), async () => { preparations++; return { client: 'next' }; }));
  slot.fill();
  await new Promise(resolve => setImmediate(resolve));
  slot.fill();
  assert.equal(preparations, 1);
  assert.equal(gate.writableEnded, false);
  const spare = slot.take();
  assert.equal(slot.take(), undefined);
  const { ready } = await spare.server.claim(async () => {
    assert.deepEqual(await spare.admin.ready, { client: 'next' });
    assert.equal(gate.writableEnded, false);
  });
  await waitForStore(gate);
  child.stdout.write('{"type":"context-router.local-ui.ready","version":1}\n');
  await ready;
  await spare.dispose();
  await slot.close();
  assert.deepEqual(removed, ['manual']);
});

test('a prestarted UI cannot open its store before the owning test finishes setup', async () => {
  const child = monitoredChild();
  const server = ownUiServer(child, false);
  const gate = child.stdio[3];
  const pending = Promise.withResolvers();
  assert.equal(gate.writableEnded, false);
  const claiming = server.claim(() => pending.promise);
  assert.equal(gate.writableEnded, false);
  pending.resolve();
  const { ready } = await claiming;
  await waitForStore(gate);
  child.stdout.write('{"type":"context-router.local-ui.ready","version":1}\n');
  await ready;
  assert.throws(() => server.claim(() => assert.fail()), /already claimed/);
  await server.stop();
  assert.equal(child.signalCode, 'SIGTERM');
});

test('unused or failed prestarts never release the gate or hide child and egress failures', async () => {
  for (const failure of ['unused', 'spawn', 'pipe', 'exit', 'egress', 'ready']) {
    const child = monitoredChild();
    if (failure === 'spawn') { child.pid = undefined; child.stdio = []; }
    const server = ownUiServer(child, false);
    if (failure === 'spawn') { child.emit('error', new Error('spawn')); child.emit('close', 1); }
    if (failure === 'pipe') child.stdio[3].emit('error', new Error('broken'));
    if (failure === 'exit') { child.exitCode = 1; child.emit('close', 1); }
    if (failure === 'egress') child.stderr.write('LOCAL_UI_TEST_FORBIDDEN_EGRESS');
    if (failure === 'ready') child.stdout.write('{"type":"context-router.local-ui.ready"}\n');
    if (failure === 'unused') await server.stop();
    else await assert.rejects(server.stop(), /before|egress|spawn|pipe/);
    assert.equal(child.stdio[3]?.readableLength ?? 0, 0);
  }
});

test('UI waits for successful store setup and a complete ready line while preserving stdout', async () => {
  const child = uiChild();
  const store = Promise.withResolvers();
  const setup = prepareUi(child, () => store.promise, () => '');
  const gate = child.stdio[3];
  assert.equal(gate.readableLength, 0);
  assert.equal(gate.writableEnded, false);
  store.resolve();
  const { ready } = await setup;
  await waitForStore(gate);
  let output = '', settled = false;
  child.stdout.on('data', data => { output += data; });
  ready.then(() => { settled = true; });
  const line = '{"type":"context-router.local-ui.ready","version":1,"origin":"local"}';
  child.stdout.write('log\n' + line.slice(0, 19));
  child.stdout.write(line.slice(19));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  child.stdout.write('\r\nunlock\n');
  assert.deepEqual(await ready, JSON.parse(line));
  assert.equal(child.stdout.listenerCount('data'), 1);
  assert.equal(child.listenerCount('close'), 0);
  child.stdout.write('next unlock\n');
  assert.ok(output.endsWith('unlock\nnext unlock\n'));
});

test('failed setup, lost parent and invalid signals never release the store', async () => {
  const child = uiChild();
  await assert.rejects(prepareUi(child, async () => { throw new Error('seed'); }, () => ''), /seed/);
  assert.equal(child.stdio[3].destroyed, true);
  assert.equal(child.stdio[3].readableLength, 0);
  for (const chunks of [[], ['re'], ['other'], ['ready', 'x']])
    await assert.rejects(waitForStore(Readable.from(chunks)), /fixture setup/i);
  await waitForStore(Readable.from(['re', 'ady']));
});

test('UI reports malformed readiness, deadline, child exit and pipe loss during setup', async () => {
  for (const failure of ['record', 'deadline', 'exit', 'pipe', 'spawn']) {
    const child = uiChild();
    const setup = prepareUi(child, async () => {
      if (failure === 'exit') child.emit('close', 7);
      if (failure === 'pipe') child.stdio[3].emit('error', new Error('lost'));
      if (failure === 'spawn') child.emit('error', new Error('lost'));
      await new Promise(resolve => setImmediate(resolve));
    }, () => 'diagnostic', failure === 'deadline' ? 5 : 20000);
    await assert.rejects(async () => {
      const { ready } = await setup;
      if (failure === 'record') child.stdout.write('{"type":"context-router.local-ui.ready",oops}\n');
      await ready;
    }, {
      record: /Invalid local UI/, deadline: /timed out: diagnostic/,
      exit: /before ready: 7 diagnostic/, pipe: /pipe failed/, spawn: /pipe failed/,
    }[failure]);
    assert.equal(child.stdout.listenerCount('data'), 0);
    assert.equal(child.listenerCount('close'), 0);
  }
});

test('one decline deadline covers a stalled click, redirect or helper even after partial success', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const stalled of ['click', 'redirect', 'helper']) {
    const trace = [];
    const check = declineCheck({ signal: t.signal, installed: false, callbackCount: () => 1,
      report: row => trace.push(row) });
    const pending = new Promise(() => {});
    const observe = part => stalled === part ? pending : Promise.resolve();
    const page = {
      waitForURL: () => observe('redirect'),
      getByRole: () => ({ click: () => observe('click') }),
    };
    const wait = stalled === 'helper' ? pending : Promise.reject(new Error('authorization refused (access_denied)'));
    const delivery = check.deliver(page, wait, 'private-url');
    const rejected = assert.rejects(delivery, /Missing decline/);
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(5000);
    await rejected;
    assert.match(check.failure().message, /during decline/);
    assert.equal(trace.length, 1);
    const [row] = trace;
    assert.equal(row.clicked, stalled !== 'click');
    assert.equal(row.redirected, stalled !== 'redirect');
    assert.equal(row.refused, stalled !== 'helper');
    assert.equal(row.callbacks, 1);
    assert.ok(!JSON.stringify(row).includes('private-url'));
    await check.close({ close() {} });
  }
});

test('decline requires the correct refusal and reports only fixed fields on failure or abort', async () => {
  const controller = new AbortController(), trace = [];
  const check = declineCheck({ signal: controller.signal, installed: true, callbackCount: () => 0,
    report: row => trace.push(row) });
  const page = { getByRole: () => ({ click: async () => {} }) };
  for (const wait of [Promise.resolve('private'), Promise.reject(new Error('private'))])
    await assert.rejects(check.deliver(page, wait));
  controller.abort('private');
  assert.equal(trace.length, 1);
  assert.deepEqual(Object.keys(trace[0]).sort(), ['type', 'version', 'installed', 'phase', 'elapsedMs',
    'callbacks', 'clicked', 'redirected', 'refused', 'helperClosed', 'browserClosed'].sort());
  assert.equal(trace[0].redirected, null);
  assert.ok(!JSON.stringify(trace).includes('private'));
  await check.close({ close() {} });
});

test('HCP shutdown starts both closes and drains the survivor after a synchronous failure', async t => {
  for (const failing of ['browser', 'helper']) {
    const trace = [], started = [], drain = Promise.withResolvers();
    const check = declineCheck({ signal: t.signal, installed: true, callbackCount: () => 1,
      report: row => trace.push(row) });
    const resource = name => ({ close() {
      started.push(name);
      if (name === failing) throw new Error('private');
      return drain.promise;
    } });
    const closed = check.close(resource('helper'), resource('browser'));
    assert.deepEqual(started, ['helper', 'browser']);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(trace.length, 0);
    drain.resolve();
    await assert.rejects(closed, /failed during cleanup/);
    assert.equal(trace[0].browserClosed, failing !== 'browser');
    assert.equal(trace[0].helperClosed, failing !== 'helper');
  }
});

test('contributor waits arm before writing, ignore old text and accept only complete new replies', async () => {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), exitCode: null, signalCode: null });
  let text = 'Unlock file: earlier\n';
  child.stdout.on('data', chunk => { text += chunk; });
  const offset = text.length;
  const reply = await waitForContributorOutput(child, () => /Unlock file: (.+)\n/.exec(text.slice(offset)),
    1000, 'unlock', () => {
      child.stdout.write('Unlock fi');
      child.stdout.write('le: fresh');
      child.stdout.write('-only\n');
    });
  assert.equal(reply[1], 'fresh-only');
  assert.equal(await waitForContributorOutput(child, () => text.includes('earlier'), 1000, 'ready'), true);
  const prompt = waitForContributorOutput(child, () => text.includes('Type approve'), 1000, 'confirm');
  child.stdout.write('Type app');
  child.stdout.write('rove');
  assert.equal(await prompt, true);
  assert.equal(child.stdout.listenerCount('data'), 1);
  assert.equal(child.listenerCount('close'), 0);
});

test('contributor waits remove listeners on failure, timeout, partial prompts and exit', async () => {
  for (const event of ['close', 'error', 'timeout', 'write', 'already closed']) {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(), exitCode: event === 'already closed' ? 1 : null, signalCode: null,
    });
    const denied = waitForContributorOutput(child, () => false, 20, 'ready', () => {
      if (event === 'write') throw Error('write');
      if (event === 'close') child.emit('close');
      if (event === 'error') child.emit('error', Error('private'));
    });
    await assert.rejects(denied, /ready|write/);
    assert.equal(child.stdout.listenerCount('data'), 0);
    assert.equal(child.listenerCount('close'), 0);
    assert.equal(child.listenerCount('error'), 0);
  }
});

test('contributor startup joins both launches and owns even a late browser on provider failure', { timeout: 5000 }, async () => {
  const hooks = [];
  const launched = Promise.withResolvers();
  let closed = 0;
  const result = startContributorPair({ after: f => hooks.push(f) }, async () => {
    await launched.promise;
    throw Error('provider');
  }, async () => {
    launched.resolve();
    await new Promise(resolve => setImmediate(resolve));
    return { close: () => { closed++; } };
  });
  await assert.rejects(result, /provider/);
  for (const hook of hooks) await hook();
  assert.equal(closed, 1);
  const failures = ['provider', 'browser'].map(name => () => { throw Error(name); });
  await assert.rejects(startContributorPair({ after: f => hooks.push(f) }, ...failures), error => {
    assert.deepEqual(error.errors.map(e => e.message), ['provider', 'browser']);
    return true;
  });
});

async function tryPort(port) {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  await new Promise(resolve => server.close(resolve));
}

// Capture the synthetic phases locally so only real HCP runs emit CI samples.
function captureSourcePhases() {
  const completed = [];
  return { completed, options: { ahead: true, phase: name => () => completed.push(name) } };
}

test('source reservation survives initialization and releases only on claim or joined disposal', async () => {
  for (const claim of [true, false]) {
    const initialized = Promise.withResolvers(), work = Promise.withResolvers();
    const removed = [];
    const { completed, options } = captureSourcePhases();
    const slot = prestartSlot(() => prepareSource('private', async (root, port) => {
      assert.equal(root, 'private');
      initialized.resolve(port);
      await work.promise;
    }, root => removed.push(root), options));
    slot.fill();
    const port = await initialized.promise;
    const spare = claim ? slot.take() : undefined;
    const draining = claim ? undefined : slot.close();
    await assert.rejects(tryPort(port), { code: 'EADDRINUSE' });
    assert.deepEqual(removed, []);
    work.resolve();
    if (claim) {
      await new Promise(resolve => setImmediate(resolve));
      await assert.rejects(tryPort(port), { code: 'EADDRINUSE' });
      await spare.claim();
      assert.equal(slot.take(), undefined);
    }
    await draining;
    await tryPort(port);
    assert.deepEqual(removed, claim ? [] : ['private']);
    assert.deepEqual(completed, claim ? ['initialize-ahead', 'claim'] : ['initialize-ahead']);
  }
});

test('failed source preparation releases the port and fails the claimant or unused spare cleanup', async () => {
  for (const method of ['claim', 'dispose']) {
    let port, removed;
    const { completed, options } = captureSourcePhases();
    const spare = prepareSource('private', async (_, assigned) => {
      port = assigned;
      throw new Error('failed initialization');
    }, root => { removed = root; }, options);
    await new Promise(resolve => setImmediate(resolve));
    await assert.rejects(spare[method](), /failed initialization/);
    await tryPort(port);
    assert.equal(removed, method === 'dispose' ? 'private' : undefined);
    assert.deepEqual(completed, method === 'claim' ? ['initialize-ahead', 'claim'] : ['initialize-ahead']);
  }
});

test('source initialization requires a positive acknowledgement and successful worker exit', async () => {
  for (const mode of ['ok', 'error', 'early', 'failed', 'timeout']) {
    const worker = new EventEmitter();
    worker.terminate = () => setImmediate(() => worker.emit('exit', 1));
    let exited = false;
    worker.once('exit', () => { exited = true; });
    const result = initializeAhead('private', 12345, options => {
      assert.deepEqual(options.workerData, { sandbox: 'private', port: 12345 });
      return worker;
    }, mode === 'timeout' ? 1 : 1000);
    if (mode === 'error') worker.emit('error', new Error('worker failed'));
    if (mode !== 'early') worker.emit('message', 'ready');
    if (mode !== 'timeout') worker.emit('exit', mode === 'failed' ? 1 : 0);
    if (mode === 'ok') await result;
    else await assert.rejects(result, /worker failed|before successful|timed out/);
    assert.equal(exited, true);
  }
});

test('source phases report only fixed labels and durations and tolerate disabled or failed output', () => {
  const lines = [];
  for (const [phase, enabled] of [['private', true], ['serve', false], ['serve', true]]) {
    sourcePhase(phase, enabled, line => lines.push(JSON.parse(line)))();
  }
  sourcePhase('serve', true, () => { throw new Error('write failed'); })();
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0], { type: 'context-router.hcp-source-timing', version: 1,
    phase: 'serve', elapsedMs: lines[0].elapsedMs });
  assert.ok(Number.isSafeInteger(lines[0].elapsedMs) && lines[0].elapsedMs >= 0);
});
