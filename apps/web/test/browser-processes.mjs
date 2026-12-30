import fs from 'node:fs';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

// Node's test runner gives each file its own process. Only the synthetic
// CLI and UI children share compiled code, never a parent-supplied cache.
export function cacheDisabled(env, argv) {
  return env.NODE_V8_COVERAGE || env.NODE_DISABLE_COMPILE_CACHE ||
    argv.includes('--experimental-test-coverage') || env.NODE_OPTIONS?.includes('--experimental-test-coverage');
}

// Keep this cache in the retained private fixture, outside the watched app
// and profile. Only launches of this copy can reuse it across restarts.
export function contributorCacheEnv(root, env = process.env, argv = process.execArgv) {
  if (cacheDisabled(env, argv)) return {};
  return { NODE_COMPILE_CACHE: fs.mkdtempSync(path.join(root, '.node-compile-')) };
}

// Both tabs belong to this activation's guarded context. Wait for the first
// route, then overlap only locked navigation with editing the first tab.
export async function prepareDraftPair({ prestart, timing }, openLocked, draft) {
  const first = await openLocked();
  if (!prestart) {
    await draft(first);
    const waited = timing.phase('peerWaitMs');
    const second = await openLocked();
    waited();
    return [first, second];
  }
  let waited;
  const edit = async () => {
    await draft(first);
    waited = timing.phase('peerWaitMs');
  };
  const [edited, peer] = await Promise.allSettled([
    edit(),
    Promise.resolve().then(openLocked),
  ]);
  const failures = [edited, peer].filter(result => result.status === 'rejected').map(result => result.reason);
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, 'Draft and peer preparation failed');
  waited();
  return [first, peer.value];
}

// Each newPage owns a fresh browser context. Only navigation to the locked
// dashboard may overlap. The launcher has just one outstanding unlock code.
export async function runContributorTabs(browser, origin, outcomes, { prestart, timing }, visit) {
  async function drain(error, ...tabs) {
    const failures = [error];
    for (const tab of tabs) {
      if (!tab) continue;
      try { await (await tab).close(); }
      catch (failure) { failures.push(failure); }
    }
    if (failures.length > 1) throw new AggregateError(failures, 'Contributor tab failures');
    throw error;
  }
  async function open() {
    const prepared = timing.phase('tabPrepareMs');
    const tab = await browser.newPage();
    try {
      await tab.route('**/*', route =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
      );
      await tab.goto(origin + '/dashboard');
      prepared();
      return tab;
    } catch (error) {
      return drain(error, tab);
    }
  }
  let pending, active;
  try {
    for (const [index, outcome] of outcomes.entries()) {
      const waited = timing.phase('tabWaitMs');
      const ready = pending ?? open();
      pending = undefined;
      active = await ready;
      waited();
      if (prestart && index + 1 < outcomes.length) {
        pending = open();
        // Observe early errors now, then propagate on claim or teardown.
        pending.catch(() => {});
      }
      await visit(outcome, active);
      const finished = active;
      active = undefined;
      await finished.close();
    }
  } catch (error) {
    return drain(error, active, pending);
  }
}

export function fixtureCacheEnv(after, env = process.env, argv = process.execArgv) {
  if (cacheDisabled(env, argv)) return {};
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-ui-compile-'));
  after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { NODE_COMPILE_CACHE: directory };
}

// Keep cache ownership at file scope. Test-specific shutdown runs first.
// Even a failed startup must close its stdio before the cache disappears.
export function cachedFixtureCli(after, launch = spawn, env = process.env, argv = process.execArgv) {
  let remove;
  const cache = fixtureCacheEnv(cleanup => { remove = cleanup; }, env, argv);
  const pending = new Map();
  after(async () => {
    const closing = [...pending.values()];
    for (const child of pending.keys()) {
      if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
    await Promise.all(closing);
    remove?.();
  });
  return (args, options) => {
    const child = launch(process.execPath, args, { ...options, env: { ...options.env, ...cache } });
    pending.set(child, new Promise(resolve => child.once('close', () => {
      pending.delete(child);
      resolve();
    })));
    return child;
  };
}

// Register both failures immediately. If readiness rejects first, teardown
// still owns the pending launch and must close even a late browser.
export function startBrowser(uiReady, launch, stopServer) {
  const launching = Promise.resolve().then(launch);
  return {
    ready: Promise.all([uiReady, launching]),
    async close() {
      const browser = await launching.catch(() => undefined);
      try {
        await browser?.close();
      } finally {
        await stopServer();
      }
    },
  };
}

// One short, private pipe per fixture. An empty or truncated pipe (including
// a lost parent) never authorizes opening the store.
export async function waitForStore(gate) {
  let message = '';
  for await (const chunk of gate) {
    message += chunk;
    if (message.length > 5) throw new Error('Invalid fixture setup signal');
  }
  if (message !== 'ready') throw new Error('Fixture setup incomplete');
}

// Register errors before setup starts. Let the parent finish its store work
// before returning a failed readiness promise, even on a very early exit.
export async function prepareUi(child, prepare, stderr, timeoutMs = 20000) {
  const gate = child.stdio[3];
  const { promise, resolve, reject } = Promise.withResolvers();
  let timer, pending = '', earlyFailure;
  function fail(error) {
    if (timer) reject(error);
    else earlyFailure ??= error;
  }
  const failed = () => fail(new Error('Local UI startup pipe failed'));
  const exited = code => fail(new Error('Local UI exited before ready: ' + code + ' ' + stderr()));
  function read(chunk) {
    pending += chunk;
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('{"type":"context-router.local-ui.ready"')) continue;
      try { resolve(JSON.parse(line)); }
      catch { reject(new Error('Invalid local UI readiness record')); }
      return;
    }
  }
  child.once('error', failed);
  gate.once('error', failed);
  child.once('close', exited);
  function detach() {
    clearTimeout(timer);
    child.stdout.off('data', read);
    child.off('close', exited);
  }
  try {
    await prepare();
    if (earlyFailure) throw earlyFailure;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', read);
    timer = setTimeout(() => reject(new Error('Local UI readiness timed out: ' + stderr())), timeoutMs);
    gate.end('ready');
    return { ready: promise.finally(detach) };
  } catch (error) {
    gate.destroy();
    detach();
    throw error;
  }
}
