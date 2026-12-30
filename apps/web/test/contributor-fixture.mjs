import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import os from 'node:os';
import { contributorCacheEnv } from './browser-processes.mjs';
import { contributorTiming } from './fixture-timing.mjs';

export const repo = path.resolve(import.meta.dirname, '../../..');
const web = path.join(repo, 'apps/web');

// The caller owns the stdout buffer. Observe it after the buffer listener
// runs and before sending input, including for split or synchronous replies.
export function waitForContributorOutput(child, match, timeoutMs, message, send) {
  return new Promise((resolve, reject) => {
    const deadline = setTimeout(fail, timeoutMs);
    function dispose() {
      clearTimeout(deadline);
      child.stdout.off('data', check);
      child.off('error', fail);
      child.off('close', fail);
    }
    function fail() {
      dispose();
      reject(new Error(message));
    }
    function check() {
      const result = match();
      if (result) {
        dispose();
        resolve(result);
      }
    }
    if (child.exitCode !== null || child.signalCode !== null) return fail();
    child.stdout.on('data', check);
    child.once('error', fail);
    child.once('close', fail);
    try {
      if (send) send();
      else check();
    } catch (error) {
      dispose();
      reject(error);
    }
  });
}

// run() owns provider teardown. Register the browser independently so a
// launch that finishes after its sibling fails is still joined and closed.
export async function startContributorPair(t, startProvider, startBrowser) {
  const provider = Promise.resolve().then(startProvider);
  const browser = Promise.resolve().then(startBrowser);
  t.after(() => browser.then(instance => instance.close(), () => {}));
  const results = await Promise.allSettled([provider, browser]);
  const failures = results.filter(r => r.status === 'rejected').map(r => r.reason);
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, 'Contributor startup failed');
  return { server: results[0].value, browser: results[1].value };
}

// Keep this private source copy, including the edit and state, for review.
// Neither hot reload nor fixture creation may touch the contributor checkout.
export function stage({ built = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cr-contributor-')));
  fs.chmodSync(root, 0o700);
  const app = path.join(root, 'apps/web');
  for (const source of [
    'apps/web/contributor',
    'apps/web/dev-demo.mjs',
    'apps/web/components/local',
    'apps/web/package.json',
    'scripts/hcp/profile-samples.mjs',
  ]) {
    const dest = path.join(root, source);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(path.join(repo, source), dest, {
      recursive: true,
      filter: (f) => !path.basename(f).startsWith('.'),
    });
  }
  fs.mkdirSync(path.join(root, 'apps/backend'));
  for (const dir of ['apps/web/node_modules', ...(built ? ['apps/backend/dist'] : [])])
    fs.symlinkSync(path.join(repo, dir), path.join(root, dir), 'dir');
  return { root, app };
}

export function launchTiming(t, fixture) {
  return contributorTiming({
    enabled: process.env.LOCAL_UI_TEST_TIMING === '1', restart: fixture.started,
    report: row => t.diagnostic(JSON.stringify(row)),
  });
}

export async function run(t, fixture, args = [], approve = true, timing = launchTiming(t, fixture)) {
  fixture.cacheEnv ??= contributorCacheEnv(fixture.root);
  const child = spawn(
    process.execPath,
    [
      '--no-global-search-paths',
      '--require',
      path.join(web, 'test/contributor-offline.cjs'),
      'apps/web/dev-demo.mjs',
      ...args,
    ],
    {
      cwd: fixture.root,
      env: {
        ...fixture.cacheEnv,
        PATH: process.env.PATH,
        HOME: fixture.root,
        TMPDIR: fixture.root,
        LANG: 'C',
        NEXT_TELEMETRY_DISABLED: '1',
      },
      stdio: 'pipe',
    },
  );
  const closed = once(child, 'close');
  closed.catch(() => {}); // Readiness observes spawn failures before stop() joins close.
  child.stdout.setEncoding('utf8');
  let confirmingReset = args.includes('--reset-sample');
  let text = '',
    error = '';
  child.stderr.on('data', (data) => {
    error += data;
  });
  child.stdout.on('data', (data) => {
    text += data;
    if (confirmingReset && text.includes('Type reset marina')) {
      confirmingReset = false;
      child.stdin.write('reset marina\n');
    }
    if (approve === true && text.includes('Type approve')) {
      approve = false;
      child.stdin.write('approve\n');
    }
  });
  const stop = async () => {
    const stopped = timing.phase('shutdownMs');
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    const deadline = setTimeout(() => child.kill('SIGKILL'), 15000);
    try {
      assert.deepEqual(await closed, [0, null], error.slice(-1000));
    } finally {
      clearTimeout(deadline);
    }
    assert.doesNotMatch(error, /FORBIDDEN_EGRESS/);
    stopped();
  };
  t.after(async () => {
    try {
      if (child.exitCode === null && child.signalCode === null) await stop();
    } finally { timing.finish(text); }
  });
  const ready = await waitForContributorOutput(child, () => {
    if (approve === 'interrupt' && text.includes('Type approve')) return 'interrupt';
    return /Open (http:\/\/127\.0\.0\.1:\d+)\/dashboard\nUnlock file: (.+)\n/.exec(text);
  }, 60_000, 'Launcher did not become ready');
  if (ready === 'interrupt') {
    return {
      interrupt: async () => {
        const stopped = timing.phase('shutdownMs');
        child.kill('SIGKILL');
        assert.deepEqual(await closed, [null, 'SIGKILL']);
        stopped();
      },
    };
  }
  timing.ready();
  fixture.started = true;
  function readCode(file) {
    assert.equal(path.dirname(file), path.join(fixture.root, '.cr-dev-demo-v2'));
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    const code = fs.readFileSync(file, 'utf8').trim();
    assert.ok(!text.includes(code));
    return code;
  }
  return {
    origin: ready[1],
    timing,
    code: readCode(ready[2]),
    stop,
    nextCode: async () => {
      const offset = text.length;
      const file = await waitForContributorOutput(child, () => /Unlock file: (.+)\n/.exec(text.slice(offset)),
        5_000, 'No fresh unlock', () => child.stdin.write('unlock\n'));
      return readCode(file[1]);
    },
  };
}

export function post(origin, action, data = {}, headers = {}) {
  return fetch(origin + '/manage/app/' + action, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(data),
  });
}
