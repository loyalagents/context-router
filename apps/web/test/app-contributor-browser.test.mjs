import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { connect } from 'node:net';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { contributorCacheEnv, runContributorTabs } from './browser-processes.mjs';
import { contributorTiming } from './fixture-timing.mjs';
import { localUiBrowserPrerequisite } from '../../../scripts/local-migration/local-ui-browser.mjs';

const repo = path.resolve(import.meta.dirname, '../../..');
const web = path.join(repo, 'apps/web');
const localRoutes = fs
  .readFileSync(path.join(repo, 'apps/backend/src/local-ui/local-ui-http.ts'), 'utf8')
  .split('const apiRoutes = new Set([')[1]
  .split(']);')[0];
const legacy = [...localRoutes.matchAll(/['"](\/[^'"]+)['"]/g)].map((m) => m[1]);

// Keep this private source copy, including the edit and state, for review.
// Neither hot reload nor fixture creation may touch the contributor checkout.
function stage({ built = true } = {}) {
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
async function run(t, fixture, args = [], approve = true) {
  fixture.cacheEnv ??= contributorCacheEnv(fixture.root);
  const timing = contributorTiming({
    enabled: process.env.LOCAL_UI_TEST_TIMING === '1', restart: fixture.started,
    report: row => t.diagnostic(JSON.stringify(row)),
  });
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
  for (let i = 0; i < 600; i++) {
    if (approve === 'interrupt' && text.includes('Type approve')) {
      return {
        interrupt: async () => {
          const stopped = timing.phase('shutdownMs');
          child.kill('SIGKILL');
          assert.deepEqual(await closed, [null, 'SIGKILL']);
          stopped();
        },
      };
    }
    const ready = /Open (http:\/\/127\.0\.0\.1:\d+)\/dashboard\nUnlock file: (.+)\n/.exec(text);
    if (ready) {
      timing.ready();
      fixture.started = true;
      const code = fs.readFileSync(ready[2], 'utf8').trim();
      assert.equal(fs.statSync(ready[2]).mode & 0o777, 0o600);
      assert.ok(!text.includes(code));
      return {
        origin: ready[1],
        timing,
        code,
        stop,
        nextCode: async () => {
          const offset = text.length;
          child.stdin.write('unlock\n');
          for (let n = 0; n < 200; n++) {
            const file = /Unlock file: (.+)\n/.exec(text.slice(offset));
            if (file) return fs.readFileSync(file[1], 'utf8').trim();
            await delay(25);
          }
          assert.fail('No fresh unlock');
        },
      };
    }
    if (child.exitCode !== null || child.signalCode !== null) break;
    await delay(100);
  }
  assert.fail('Launcher did not become ready. ' + error.slice(-1200));
}
function launchCheck({ root }, args, input, status, message) {
  const result = spawnSync(
    process.execPath,
    [
      '--no-global-search-paths',
      '--require',
      path.join(web, 'test/contributor-offline.cjs'),
      'apps/web/dev-demo.mjs',
      ...args,
    ],
    {
      cwd: root,
      env: { PATH: process.env.PATH, HOME: root, TMPDIR: root, LANG: 'C' },
      timeout: 10000,
      encoding: 'utf8',
      input,
    },
  );
  assert.equal(result.status, status);
  assert.match(result.stderr, message);
  assert.ok(!result.stderr.includes(root));
  assert.doesNotMatch(result.stderr, /FORBIDDEN_EGRESS|do-not-print|Error:|\n\s+at /);
  assert.doesNotMatch(result.stdout, /Unlock file/);
}
test('launcher distinguishes usage, build, cancellation and unsafe or incomplete state privately', () => {
  const missing = stage({ built: false });
  launchCheck(missing, ['--profile', 'do-not-print'], '', 1, /Usage: pnpm dev:demo/);
  launchCheck(missing, [], '', 1, /provider build/);
  const fixture = stage();
  const state = path.join(fixture.root, '.cr-dev-demo');
  fs.chmodSync(fixture.root, 0o770);
  launchCheck(fixture, [], '', 1, /checkout.*group/i);
  assert.equal(fs.existsSync(state), false);
  fs.chmodSync(fixture.root, 0o700);
  const reset = ['--profile', 'marina', '--reset-sample'];
  launchCheck(fixture, reset, '', 1, /no sample.*reset/i);
  launchCheck(fixture, [], 'do-not-print\n', 0, /Cancelled/);
  launchCheck(fixture, [], '', 0, /Cancelled/);
  const incomplete = stage();
  fs.mkdirSync(path.join(incomplete.root, '.cr-dev-demo'), { mode: 0o700 });
  launchCheck(incomplete, [], '', 1, /incomplete.*preserve/i);
});
function post(origin, action, data = {}, headers = {}) {
  return fetch(origin + '/manage/app/' + action, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(data),
  });
}
test(
  'real contributor boundary refuses legacy routes, debug handlers and crossed credentials',
  { timeout: 100000 },
  async (t) => {
    assert.equal(new Set(legacy).size, 28, 'Review the live route inventory when registrations change');
    const fixture = stage();
    const { origin, code, stop, timing } = await run(t, fixture);
    function refuseCompetingOwner() {
      launchCheck(fixture, ['--profile', 'empty'], '', 1, /busy.*terminal/i);
    }
    refuseCompetingOwner();
    // Exercise upgrades after Next has attached its own request listener.
    const served = timing.firstRoute();
    assert.equal((await fetch(origin + '/dashboard')).status, 200);
    served();
    const { port, host } = new URL(origin);
    for (const [method, url, headers] of [
      ['GET', '/dashboard', 'Host: localhost:' + port],
      ['GET', '/dashboard', 'Host: ' + host + '\r\nHost: ' + host],
      [
        'GET',
        '/unlisted',
        'Host: ' + host + '\r\nOrigin: ' + origin + '\r\nConnection: Upgrade\r\nUpgrade: websocket',
      ],
      [
        'GET',
        '/_next/webpack-hmr',
        'Host: ' + host + '\r\nOrigin: http://example.test\r\nConnection: Upgrade\r\nUpgrade: websocket',
      ],
      ['CONNECT', host, 'Host: ' + host],
    ]) {
      const socket = connect({ host: '127.0.0.1', port });
      socket.setTimeout(3000, () => socket.destroy(new Error('Unexpected open connection')));
      let reply = '';
      socket.on('data', (data) => {
        reply += data;
      });
      socket.write(
        method +
          ' ' +
          url +
          ' HTTP/1.1\r\n' +
          headers +
          '\r\n' +
          (headers.includes('Upgrade') ? '' : 'Connection: close\r\n') +
          '\r\n',
      );
      await once(socket, 'close');
      assert.match(reply, /^$|^HTTP\/1\.1 403 /);
    }
    for (const headers of [
      { origin: 'http://example.test' },
      { 'x-forwarded-host': new URL(origin).host },
      { authorization: 'Bearer legacy' },
      { cookie: 'legacy=1' },
    ]) {
      assert.equal((await post(origin, 'unlock', { code }, headers)).status, 403);
    }
    const loggedIn = timing.phase('authenticationMs');
    const login = await post(origin, 'unlock', { code });
    assert.equal(login.status, 200);
    const { session, csrf } = await login.json();
    loggedIn();
    const auth = { 'x-cr-session': session, 'x-cr-csrf': csrf };
    assert.equal((await post(origin, 'unlock', { code })).status, 401);
    assert.equal((await post(origin, 'entries', {}, { 'x-cr-session': session })).status, 401);
    const entries = await (await post(origin, 'entries', {}, auth)).json();
    assert.equal(entries.entries.length, 2);
    const activity = await (await post(origin, 'activity', {}, auth)).json();
    assert.equal(activity.events.length, 2);
    for (const route of [
      ...legacy,
      '/mcp',
      '/v2/mcp',
      '/manage/entries',
      '/local-admin',
      '/context-schema',
      '/_next/image',
      '/__nextjs_launch-editor',
      '/dashboard/permissions',
    ]) {
      for (const headers of [
        {},
        auth,
        { authorization: 'Bearer cr_ui_session_legacy', 'x-context-router-ui': '1' },
      ]) {
        for (const method of ['GET', 'POST']) {
          const response = await fetch(origin + route, {
            method,
            headers: { origin, ...headers },
            redirect: 'manual',
          });
          assert.ok([403, 404].includes(response.status), route + ' ' + response.status);
          assert.equal(await response.text(), '');
        }
      }
    }
    assert.deepEqual(await (await post(origin, 'activity', {}, auth)).json(), activity);
    assert.deepEqual(await (await post(origin, 'entries', {}, auth)).json(), entries);
    await stop();
    const reset = ['--profile', 'marina', '--reset-sample'];
    launchCheck(fixture, reset, 'reset rowan\n', 0, /Cancelled/);
    const paused = await run(t, fixture, reset, 'interrupt');
    refuseCompetingOwner();
    await paused.interrupt();
    async function reopened(args, approve) {
      const next = await run(t, fixture, args, approve);
      const loggedIn = next.timing.phase('authenticationMs');
      const { session, csrf } = await (await post(next.origin, 'unlock', { code: next.code })).json();
      loggedIn();
      const current = await (
        await post(next.origin, 'entries', {}, { 'x-cr-session': session, 'x-cr-csrf': csrf })
      ).json();
      next.timing.authenticated();
      assert.equal((await post(next.origin, 'entries', {}, auth)).status, 401);
      await next.stop();
      return current;
    }
    assert.deepEqual(await reopened([], false), entries);
    const replaced = await reopened(reset, true);
    assert.equal(replaced.entries.length, 2);
    assert.notEqual(replaced.entries[0].id, entries.entries[0].id);
    assert.deepEqual(await reopened([], false), replaced);
  },
);
const focusTab = (page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));

// Wait for the second public probe even if Chromium dispatches the first
// request before dispatchEvent returns to the test.
async function waitForProbeRetry(page) {
  let probes = 0;
  const retry = page.waitForRequest(
    (req) => req.url().endsWith('/manage/app/instance') && ++probes === 2,
    { timeout: 5000 },
  );
  await Promise.all([retry, focusTab(page)]);
}

async function checkTransientFocus(page, wording, marker, failure) {
  if (failure === 'body') {
    // Keep the real 200 headers. The network stream then fails before any
    // JSON arrives, a different fetch failure from aborting the request.
    await page.evaluate(() => {
      const original = window.fetch;
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (!response.url.endsWith('/manage/app/session')) return response;
        window.fetch = original;
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError('Interrupted body'));
            },
          }),
          { status: response.status, headers: response.headers },
        );
      };
    });
  }
  const release = Promise.withResolvers();
  const calls = [];
  const intercept = async (route) => {
    const action = route.request().url().split('/').at(-1);
    calls.push(action);
    if (action === 'instance') assert.equal(route.request().headers()['x-cr-session'], undefined);
    if (failure === 'headers' && calls.length === 2) return route.abort();
    if (calls.length === 3) await release.promise;
    return route.fallback();
  };
  await page.route('**/manage/app/*', intercept);
  await wording.focus();
  try {
    await waitForProbeRetry(page);
    await page.getByText(/Rechecking this session/).waitFor({ timeout: 5000 });
    await focusTab(page);
    assert.equal(await wording.isVisible(), false);
    assert.equal(await page.locator('[inert] textarea').count(), 1);
  } finally {
    release.resolve();
  }
  await wording.waitFor({ timeout: 5000 });
  assert.equal(await wording.inputValue(), marker);
  assert.deepEqual(calls, ['instance', 'session', 'instance', 'session']);
  await page.unroute('**/manage/app/*', intercept);
}

async function checkSessionLoss(browser, server, prestart) {
  const outcomes = ['changed', 'lock', 'pagehide', 'expired', 'denied', 'malformed', 'late'];
  const options = { prestart, timing: server.timing };
  await runContributorTabs(browser, server.origin, outcomes, options, async (outcome, tab) => {
    const sessionReply = ['denied', 'malformed', 'late'].includes(outcome);
    const release = Promise.withResolvers();
    try {
      if (outcome === 'expired') {
        // Shorten only the browser deadline so the delayed probe can still
        // complete within its own five-second network timeout.
        await tab.clock.install();
        await tab.route('**/manage/app/unlock', async (route) => {
          const response = await route.fetch();
          await route.fulfill({ response, json: { ...(await response.json()), remainingMs: 3500 } });
        });
      }
      await tab.getByLabel('Unlock code').fill(await server.nextCode());
      await tab.getByRole('button', { name: 'Unlock dashboard' }).click();
      await tab.getByRole('button', { name: 'Edit memory' }).click();
      await tab.getByLabel('New wording').fill('Private until locked');
      const calls = [];
      let attempts = 0;
      await tab.route('**/manage/app/*', async (route) => {
        const req = route.request();
        if (req.headers()['x-cr-session'] || req.headers()['x-cr-csrf'])
          calls.push(req.url().split('/').at(-1));
        if (sessionReply) {
          if (req.url().endsWith('/session')) {
            if (outcome === 'denied') return route.fulfill({ status: 401 });
            if (outcome === 'malformed') return route.fulfill({ status: 200, body: '{' });
            const response = await route.fetch();
            await delay(75);
            return route.fulfill({ response, json: { ...(await response.json()), remainingMs: 20 } });
          }
        } else if (req.url().endsWith('/instance')) {
          attempts++;
          if (attempts === 1) return route.abort();
          if (outcome === 'changed') return route.fulfill({ json: { instance: 'another-run' } });
          if (attempts === 2) await release.promise;
        }
        return route.fallback();
      });
      if (sessionReply || outcome === 'changed') await focusTab(tab);
      else {
        await waitForProbeRetry(tab);
        if (outcome === 'lock') await tab.getByRole('button', { name: 'Lock dashboard' }).click();
        else if (outcome === 'pagehide')
          await tab.evaluate(() => window.dispatchEvent(new Event('pagehide')));
        else await tab.clock.fastForward(3501);
        const lateResponse = tab.waitForResponse('**/manage/app/instance', { timeout: 5000 });
        release.resolve();
        await (await lateResponse).finished();
      }
      if (outcome === 'denied') await tab.getByLabel('Unlock code').waitFor({ timeout: 5000 });
      else await tab.getByRole('heading', { name: 'Dashboard disconnected' }).waitFor({ timeout: 5000 });
      assert.equal(await tab.locator('textarea').count(), 0);
      assert.deepEqual(calls, sessionReply ? ['session'] : []);
      if (!sessionReply) assert.equal(attempts, 2);
    } catch (error) {
      throw new Error('Session probe case ' + outcome, { cause: error });
    } finally {
      release.resolve();
    }
  });
}

test(
  'contributor uses real React Fast Refresh, exact review, Activity and isolated reopens',
  { timeout: 240000 },
  async (t) => {
    const fixture = stage();
    const browser = await chromium.launch({
      executablePath: localUiBrowserPrerequisite(repo).executable,
      headless: true,
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    let expectedOrigin;
    await page.route('**/*', async (route) => {
      if (new URL(route.request().url()).origin !== expectedOrigin) {
        errors.push('Unexpected browser destination');
        return route.abort();
      }
      return route.continue();
    });
    page.on('pageerror', (e) => errors.push(e.message));
    const start = async (args = [], approve = true) => {
      const server = await run(t, fixture, args, approve);
      expectedOrigin = server.origin;
      const loaded = server.timing.firstRoute();
      await page.goto(server.origin + '/dashboard', { timeout: 65000 });
      loaded();
      const loggedIn = server.timing.phase('authenticationMs');
      await page.getByLabel('Unlock code').fill(server.code);
      await page.getByRole('button', { name: 'Unlock dashboard' }).click();
      await page.getByRole('heading', { name: 'Your context' }).waitFor();
      loggedIn();
      server.timing.authenticated();
      return server;
    };
    const first = await start();
    const target = path.join(fixture.app, 'contributor/Context.tsx');
    const original = fs.readFileSync(target, 'utf8');
    await page.getByLabel('Search your context').fill('checklist');
    const refreshedContext = first.timing.phase('contextRefreshMs');
    fs.writeFileSync(target, original.replace('Your context', 'Edited context'));
    await page.getByRole('heading', { name: 'Edited context' }).waitFor();
    assert.equal(await page.getByLabel('Search your context').inputValue(), 'checklist');
    fs.writeFileSync(target, original);
    await page.getByRole('heading', { name: 'Your context' }).waitFor();
    refreshedContext();
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1') {
      t.diagnostic('Retained synthetic journey in ' + fixture.root);
      await page.screenshot({ path: path.join(fixture.root, 'library.png') });
    }
    await page.getByLabel('Search your context').clear();
    const marker = 'Only Marina sees this.\nUse a very short summary.';
    const button = (name) => page.getByRole('button', { name, exact: true });
    const wording = page.getByLabel('New wording');
    const focused = async (locator) => {
      await locator.waitFor();
      await page.waitForFunction(
        (node) => document.activeElement === node,
        await locator.elementHandle(),
        { timeout: 5000 },
      );
    };
    const key = (name) => page.keyboard.press(name);
    const status = await page.getByRole('status').elementHandle();
    const reviewHeading = page.getByRole('heading', { name: 'Review change' });
    await page.getByRole('button', { name: /Start with a numbered checklist/ }).click();
    await button('Edit memory').focus();
    await key('Enter');
    await focused(wording);
    await key('ControlOrMeta+a');
    await page.keyboard.insertText(marker);
    // Editing the session component itself must preserve the tab and draft.
    const sessionFile = path.join(fixture.app, 'contributor/Session.tsx');
    const sessionSource = fs.readFileSync(sessionFile, 'utf8');
    const refreshedSession = first.timing.phase('sessionRefreshMs');
    fs.writeFileSync(
      sessionFile,
      sessionSource.replace('profile={access.label}', "profile={access.label + ' preview'}"),
    );
    await page.getByText('Marina preview', { exact: true }).waitFor();
    fs.writeFileSync(sessionFile, sessionSource);
    await page.getByText('Marina', { exact: true }).waitFor();
    refreshedSession();
    assert.equal(await wording.inputValue(), marker);
    const retried = first.timing.phase('focusRetryMs');
    await checkTransientFocus(page, wording, marker, 'headers');
    await checkTransientFocus(page, wording, marker, 'body');
    retried();

    const reviewWithKeyboard = async () => {
      await focused(wording);
      await key('Tab');
      await focused(button('Review change'));
      await key('Enter');
      await focused(reviewHeading);
      await page.getByText(/applies this change once/i).waitFor();
      assert.doesNotMatch(await page.locator('body').innerText(), /0 evidence/);
      await key('Tab');
      await focused(page.locator('summary'));
      await key('Tab');
      await focused(button('Approve and save'));
    };
    await reviewWithKeyboard();
    await key('Tab');
    await focused(button('Back to editing'));
    const cancelled = page.waitForResponse('**/manage/app/cancel');
    await key('Enter');
    assert.equal((await cancelled).status(), 200);
    await focused(wording);
    assert.equal(await wording.inputValue(), marker);

    // Lost before commit. A failed read cannot discard the draft or auto-submit it.
    await reviewWithKeyboard();
    await page.route('**/manage/app/approve', (route) => route.abort(), { times: 1 });
    await key('Enter');
    await focused(page.getByRole('alert').filter({ hasText: 'Save outcome unknown' }));
    await page.route('**/manage/app/entry', (route) => route.abort(), { times: 1 });
    await button('Check saved version').click();
    await page.getByText(/Could not check the saved version/).waitFor();
    await page.getByText(/Only Marina sees/).waitFor();
    await button('Check saved version').click();
    await button('Continue editing').click();
    await focused(wording);
    assert.equal(await wording.inputValue(), marker);
    await reviewWithKeyboard();
    await key('Enter');
    await page.getByRole('button', { name: /Only Marina sees/ }).waitFor();
    await focused(page.getByRole('status'));
    assert.equal(
      await status.evaluate((node) => node.isConnected && node.textContent.includes('Memory saved')),
      true,
    );
    const activity = async () => {
      await page.getByRole('link', { name: 'Activity', exact: true }).click();
      await page.getByRole('heading', { name: 'Activity', exact: true }).waitFor();
    };
    // Strict Mode can issue multiple reads on mount. Restore the connection
    // only once the retry control is visible.
    const offline = (route) => route.abort();
    await page.route('**/manage/app/activity', offline);
    await activity();
    await button('Retry activity').waitFor({ timeout: 5000 });
    await page.unroute('**/manage/app/activity', offline);
    await button('Retry activity').click();
    await page.getByText('Memory revised', { exact: true }).waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(), /Only Marina sees/);
    await page.route('**/manage/app/entry', offline);
    await page.getByRole('button', { name: 'Inspect version' }).first().click();
    await button('Retry version').waitFor({ timeout: 5000 });
    await page.unroute('**/manage/app/entry', offline);
    await button('Retry version').click();
    await page
      .getByRole('complementary', { name: 'Version details' })
      .getByText(/Only Marina sees/)
      .waitFor();
    const checkedLoss = first.timing.phase('sessionLossMs');
    await checkSessionLoss(browser, first,
      process.env.LOCAL_UI_TEST_PRESTART === '1' && !!fixture.cacheEnv.NODE_COMPILE_CACHE);
    checkedLoss();
    const locked = await browser.newPage();
    await locked.goto(first.origin + '/dashboard');
    await locked.getByLabel('Unlock code').fill('no-code-should-be-sent');
    let submitted = false;
    locked.on('request', (request) => {
      if (request.url().endsWith('/manage/app/unlock')) submitted = true;
    });
    await first.stop();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await locked.getByRole('button', { name: 'Unlock dashboard' }).click();
    for (const tab of [page, locked]) {
      await tab.getByRole('heading', { name: 'Dashboard disconnected' }).waitFor({ timeout: 5000 });
      assert.equal(await tab.getByLabel('Unlock code').count(), 0);
    }
    assert.equal(submitted, false);
    await locked.close();
    await page.goto('about:blank');
    for (const id of ['marina', 'rowan', 'empty']) {
      const server = await start(['--profile', id], id === 'rowan');
      if (id === 'marina') await page.getByRole('button', { name: /Only Marina sees/ }).waitFor();
      if (id === 'rowan')
        await page.getByRole('button', { name: /one-sentence recommendation/ }).waitFor();
      if (id === 'empty') await page.getByText('No memories yet', { exact: true }).waitFor();
      if (id !== 'marina')
        assert.doesNotMatch(await page.locator('body').innerText(), /Only Marina sees|lighthouse/);
      await activity();
      await page
        .getByText(
          id === 'empty' ? 'No activity yet' : id === 'marina' ? 'Memory revised' : 'Memory created',
          { exact: true },
        )
        .first()
        .waitFor();
      assert.equal(
        await page.getByText('Memory revised', { exact: true }).count(),
        id === 'marina' ? 1 : 0,
      );
      if (id === 'marina') {
        await page.getByRole('link', { name: 'Context', exact: true }).click();
        await page.getByRole('button', { name: /Only Marina sees/ }).click();
        await page.getByRole('button', { name: 'Edit memory' }).click();
        await page.getByLabel('New wording').fill('Check this once after a lost response.');
        await page.getByRole('button', { name: 'Review change' }).click();
        // Drop a real committed response. No automatic replay of an approval.
        let approvals = 0;
        page.on('request', (request) => {
          if (request.url().endsWith('/manage/app/approve')) approvals++;
        });
        await page.route(
          '**/manage/app/approve',
          async (route) => {
            const response = await route.fetch();
            assert.equal(response.status(), 200);
            await route.abort();
          },
          { times: 1 },
        );
        await page.getByRole('button', { name: 'Approve and save' }).click();
        await page.getByText(/Save outcome unknown/).waitFor();
        await page.getByRole('button', { name: 'Check saved version' }).click();
        await page.getByText(/matches your draft/i).waitFor();
        assert.equal(await page.getByText(/Memory saved/).count(), 0);
        await button('Discard draft').click();
        await page.getByRole('button', { name: /Check this once/ }).waitFor();
        await activity();
        await page.getByText('Memory revised', { exact: true }).nth(1).waitFor();
        assert.equal(approvals, 1);
        // Fast Refresh must never rebase an edit onto a competing version.
        await page.getByRole('link', { name: 'Context', exact: true }).click();
        await page.getByLabel('Search your context').fill('Check this once');
        await page.getByRole('button', { name: 'Edit memory' }).click();
        await page.getByLabel('New wording').fill('Keep this draft');
        const peer = await (
          await post(server.origin, 'unlock', { code: await server.nextCode() })
        ).json();
        const peerCall = async (action, data = {}) => {
          const result = await post(server.origin, action, data, {
            'x-cr-session': peer.session,
            'x-cr-csrf': peer.csrf,
          });
          assert.equal(result.status, 200);
          return result.json();
        };
        const memory = (await peerCall('entries')).entries.find((row) =>
          row.value.startsWith('Check this once'),
        );
        const review = await peerCall('review', {
          id: memory.id,
          expectedVersion: memory.version,
          purpose: memory.purpose.code,
          value: 'Competing edit',
        });
        await peerCall('approve', { handle: review.handle });
        const refreshedConflict = server.timing.phase('competingRefreshMs');
        fs.writeFileSync(target, original.replace('Your context', 'Edited context'));
        await page.getByRole('heading', { name: 'Edited context' }).waitFor();
        refreshedConflict();
        assert.equal(await page.getByLabel('New wording').inputValue(), 'Keep this draft');
        await page.getByRole('button', { name: 'Review change' }).click();
        await page.getByText(/Could not review this version/).waitFor({ timeout: 5000 });
        await page.getByRole('button', { name: 'Check saved version' }).click();
        const details = page.getByRole('complementary', { name: 'Memory details' });
        await details.getByText('Competing edit', { exact: true }).waitFor();
        await details.getByText('Keep this draft', { exact: true }).waitFor();
        await button('Continue editing').click();
        await focused(wording);
        assert.equal(await wording.inputValue(), 'Keep this draft');
        await button('Review change').click();
        await focused(reviewHeading);
        await details.getByText('Competing edit', { exact: true }).waitFor();
        await details.getByText('Keep this draft', { exact: true }).waitFor();
        assert.equal(approvals, 1);
        await page.route('**/manage/app/cancel', (route) => route.abort(), { times: 1 });
        await button('Back to editing').click();
        await page.getByText(/Unable to confirm cancellation/).waitFor();
        await button('Check saved version').click();
        await button('Continue editing').click();
        assert.equal(await wording.inputValue(), 'Keep this draft');
        await button('Discard draft').click();
        await page.getByRole('button', { name: /Competing edit/ }).waitFor();
        await focused(button('Edit memory'));
        const restoredConflict = server.timing.phase('competingRefreshMs');
        fs.writeFileSync(target, original);
        await page.getByRole('heading', { name: 'Your context' }).waitFor();
        restoredConflict();
      }
      if (id === 'rowan') await page.route('**/manage/app/lock', (route) => route.abort(), { times: 1 });
      await page.getByRole('button', { name: 'Lock dashboard' }).click();
      if (id === 'rowan') {
        await page.getByText(/Could not confirm lock/).waitFor({ timeout: 5000 });
        assert.equal(await page.getByLabel('Unlock code').count(), 0);
      } else await page.getByLabel('Unlock code').waitFor();
      await page.goto('about:blank');
      await server.stop();
    }
    assert.deepEqual(errors, []);
  },
);
