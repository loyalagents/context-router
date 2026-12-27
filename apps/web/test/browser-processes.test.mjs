import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fixtureCacheEnv, startBrowser } from './browser-processes.mjs';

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
