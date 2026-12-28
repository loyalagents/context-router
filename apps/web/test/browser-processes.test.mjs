import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fixtureCacheEnv, startBrowser } from './browser-processes.mjs';
import { fixtureCommands, readFixtureReceipts, runFixtureCommands } from './fixture-admin.mjs';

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
  for (const env of [
    { NODE_V8_COVERAGE: 'coverage' },
    { NODE_DISABLE_COMPILE_CACHE: '1' },
    { NODE_OPTIONS: '--experimental-test-coverage' },
  ]) {
    assert.deepEqual(fixtureCacheEnv(register, env, []), {});
  }
  assert.deepEqual(fixtureCacheEnv(register, {}, ['--experimental-test-coverage']), {});
  assert.equal(cleanups.length, 2);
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
  ]);
  assert.throws(() => fixtureCommands('roles', '/fixture'));
  assert.throws(() => fixtureCommands('unknown', '/fixture'));
  for (const commands of [manual, roles]) {
    for (let failed = 0; failed <= commands.length; failed++) {
      const calls = [];
      const run = argv => calls.push(argv) === failed + 1 ? 2 : 0;
      const code = await runFixtureCommands(commands, ({ argv }) => run(argv), run);
      assert.equal(code, failed === commands.length ? 0 : 2);
      assert.deepEqual(calls, commands.slice(0, failed + 1));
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
