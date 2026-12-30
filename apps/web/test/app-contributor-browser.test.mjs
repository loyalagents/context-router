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
      assert.equal(path.dirname(ready[2]), path.join(fixture.root, '.cr-dev-demo-v2'));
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
  // A stale pre-P2 build must be rejected before its openProfile can touch P1.
  const stale = path.join(missing.root, 'apps/backend/dist/infrastructure/hcp-experiment');
  fs.mkdirSync(stale, { recursive: true });
  fs.writeFileSync(path.join(stale, 'app-management.js'), '');
  fs.writeFileSync(
    path.join(stale, 'app-profiles.js'),
    "exports.openProfile = () => require('node:fs').mkdirSync('.cr-dev-demo');",
  );
  launchCheck(missing, [], '', 1, /provider build/);
  assert.equal(fs.existsSync(path.join(missing.root, '.cr-dev-demo')), false);
  const fixture = stage();
  const state = path.join(fixture.root, '.cr-dev-demo-v2');
  fs.chmodSync(fixture.root, 0o770);
  launchCheck(fixture, [], '', 1, /checkout.*group/i);
  assert.equal(fs.existsSync(state), false);
  fs.chmodSync(fixture.root, 0o700);
  const reset = ['--profile', 'marina', '--reset-sample'];
  launchCheck(fixture, reset, '', 1, /no sample.*reset/i);
  launchCheck(fixture, [], 'do-not-print\n', 0, /Cancelled/);
  launchCheck(fixture, [], '', 0, /Cancelled/);
  const incomplete = stage();
  fs.mkdirSync(path.join(incomplete.root, '.cr-dev-demo-v2'), { mode: 0o700 });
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
    // This page now serves the locked contributor shell. The page URL
    // itself never accepts mutations or a management session.
    for (const path of ['/dashboard/permissions', '/dashboard/profiles']) {
      assert.equal((await fetch(origin + path)).status, 200);
      for (const method of ['GET', 'POST']) {
        const result = await fetch(origin + path, {
          method,
          headers: { origin, ...auth },
        });
        assert.equal(result.status, 404);
      }
    }
    for (const action of [
      'connections',
      'connection',
      'simulateRequest',
      'reviewAccess',
      'approveAccess',
      'cancelAccess',
      'simulateRead',
      'reviewCreate',
      'reviewWithdraw',
      'profiles',
      'reviewProfile',
      'approveProfile',
      'cancelProfile',
    ]) {
      assert.equal((await post(origin, action)).status, 401);
      assert.equal((await post(origin, action, {}, { 'x-cr-session': session })).status, 401);
      assert.equal(
        (await post(origin, action, {}, { ...auth, origin: 'http://example.test' })).status,
        403,
      );
    }
    for (const route of [
      ...legacy,
      '/mcp',
      '/v2/mcp',
      '/manage/entries',
      '/local-admin',
      '/context-schema',
      '/_next/image',
      '/__nextjs_launch-editor',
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

test(
  'Connections keyboard focus follows the acting assistant and respects a later move',
  { timeout: 120000 },
  async (t) => {
    const fixture = stage();
    const server = await run(t, fixture);
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1')
      t.diagnostic('Retained synthetic keyboard journey in ' + fixture.root);
    const browser = await chromium.launch({
      executablePath: localUiBrowserPrerequisite(repo).executable,
      headless: true,
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === server.origin) return route.continue();
      errors.push('Unexpected browser destination');
      return route.abort();
    });
    const client = (id) => page.getByRole('region', { name: 'Controlled client ' + id });
    const button = (card, name) => card.getByRole('button', { name, exact: true });
    const heading = (id) => client(id).getByRole('heading', { name: 'Controlled client ' + id });
    const idle = () => page.locator('main.flow-page [aria-busy="false"]').waitFor();
    const focusFailures = [];
    const checkFocus = async (target, step) => {
      await idle();
      const other = await target.evaluate((node) =>
        document.activeElement === node ? null : document.activeElement?.tagName || 'none',
      );
      if (other) focusFailures.push(step + ' focused ' + other);
    };
    await page.goto(server.origin + '/dashboard/permissions', { timeout: 65000 });
    await page.getByLabel('Unlock code').fill(server.code);
    await button(page, 'Unlock dashboard').press('Enter');
    const a = client('A');
    const b = client('B');
    for (const id of ['A', 'B']) {
      await button(client(id), 'Enroll').press('Enter');
      await button(client(id), 'Simulate request').waitFor();
      await checkFocus(heading(id), 'Enroll ' + id);
    }
    const select = async (id) => {
      const card = client(id);
      await button(card, 'Simulate request').press('Enter');
      const entry = card.getByRole('checkbox', { name: /numbered checklist/ });
      await entry.waitFor();
      await checkFocus(heading(id), 'Simulate request ' + id);
      await entry.press('Space');
      await page.keyboard.press('Tab');
      await checkFocus(card.getByLabel('Access duration'), 'Tab after selection ' + id);
      await page.keyboard.press('Tab');
      await checkFocus(button(card, 'Review access'), 'Tab after duration ' + id);
    };
    await select('A');
    await page.keyboard.press('Enter');
    await button(a, 'Approve access').waitFor();
    await checkFocus(a.getByRole('heading', { name: 'Review access' }), 'Review A');
    await page.keyboard.press('Tab');
    await checkFocus(button(a, 'Approve access'), 'Tab after review A');
    await page.keyboard.press('Enter');
    await button(a, 'Revoke access').waitFor();
    await checkFocus(heading('A'), 'Approve A');

    const search = b.getByLabel('Search words');
    await search.focus();
    const refreshed = page.waitForResponse('**/manage/app/connections');
    await focusTab(page);
    await refreshed;
    await checkFocus(search, 'Session refresh while typing in B');
    await button(a, 'Revoke access').press('Enter');
    await button(a, 'Simulate request').waitFor();
    await checkFocus(heading('A'), 'Revoke A');

    await select('B');
    const review = await holdReply(page, 'reviewAccess');
    await page.keyboard.press('Enter');
    assert.equal(await review.captured, 200);
    const link = page.getByRole('link', { name: 'Activity', exact: true });
    await link.focus();
    await review.resume();
    await button(b, 'Approve access').waitFor();
    await checkFocus(link, 'Review B after moving to navigation');
    const approval = await holdReply(page, 'approveAccess');
    await button(b, 'Approve access').press('Enter');
    assert.equal(await approval.captured, 200);
    approval.drop();
    await button(b, 'Revoke access').waitFor();
    await checkFocus(page.getByRole('alert').filter({ hasText: /outcome unknown/i }), 'Lost approval B');

    await select('A');
    await page.keyboard.press('Enter');
    await button(a, 'Approve access').waitFor();
    const stale = await holdReply(page, 'approveAccess', { stale: true });
    await button(a, 'Approve access').press('Enter');
    assert.equal(await stale.captured, 409);
    await stale.resume();
    await button(a, 'Decline').waitFor();
    await checkFocus(page.getByRole('alert').filter({ hasText: /Request refused/ }), 'Stale approval A');

    // Deliver the action or its follow-up read while the dashboard is inert.
    // Only a fresh read after the same session resumes can settle the action.
    const order = [];
    let approvalPosts = 0;
    page.on('request', (request) => {
      if (request.url().endsWith('/manage/app/approveAccess')) approvalPosts++;
      if (request.url().endsWith('/manage/app/connections')) order.push('read');
    });
    page.on('response', (response) => {
      if (response.url().endsWith('/manage/app/session')) order.push('verified');
    });
    const overlap = async (control, action, expected, { drop = false, move = false } = {}) => {
      const held = await holdReply(page, action);
      await control.press('Enter');
      assert.equal(await held.captured, 200);
      if (move) await link.focus();
      const session = await holdReply(page, 'session');
      await focusTab(page);
      assert.equal(await session.captured, 200);
      order.length = 0;
      if (drop) {
        const failed = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/manage/app/' + action));
        held.drop();
        await failed;
      } else await held.resume();
      await page.evaluate(() => new Promise(requestAnimationFrame));
      const fresh = page.waitForResponse('**/manage/app/connections', { timeout: 5000 });
      await session.resume();
      assert.equal((await fresh).status(), 200);
      await idle();
      assert.deepEqual(order, ['verified', 'read']);
      const focused = await expected.evaluateAll(
        (nodes) => nodes.length === 1 && document.activeElement === nodes[0],
      );
      if (!focused) focusFailures.push(action + (drop ? ' lost' : ' received') + ' during recheck');
    };
    await overlap(button(a, 'Decline'), 'connections', heading('A'), { drop: true });
    await overlap(button(b, 'Revoke access'), 'connections', heading('B'));
    await select('B');
    await page.keyboard.press('Enter');
    await button(b, 'Approve access').waitFor();
    await idle();
    await overlap(
      button(b, 'Approve access'),
      'approveAccess',
      page.getByRole('alert').filter({ hasText: /outcome unknown/i }),
      { drop: true },
    );
    assert.equal(approvalPosts, 1);
    await button(b, 'Revoke access').waitFor();
    await overlap(button(a, 'Simulate request'), 'simulateRequest', link, { move: true });
    const selected = a.getByRole('checkbox', { name: /numbered checklist/ });
    await selected.press('Space');
    await overlap(button(a, 'Review access'), 'reviewAccess', a.getByRole('heading', { name: 'Review access' }));
    assert.deepEqual(errors, []);
    assert.deepEqual(focusFailures, []);
    assert.match(await a.innerText(), /numbered checklist/);
    await button(a, 'Back to selection').press('Enter');
    await selected.waitFor();
    assert.equal(await selected.isChecked(), true);
  },
);

test(
  'reviewed creation, temporary access, corrections and withdrawal in an empty profile',
  { timeout: 150000 },
  async (t) => {
    const fixture = stage();
    const server = await run(t, fixture, ['--profile', 'empty'], false);
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1')
      t.diagnostic('Retained synthetic access journey in ' + fixture.root);
    const browser = await chromium.launch({
      executablePath: localUiBrowserPrerequisite(repo).executable,
      headless: true,
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === server.origin) return route.continue();
      errors.push('Unexpected browser destination');
      return route.abort();
    });
    const button = (name, within = page) => within.getByRole('button', { name, exact: true });
    const visit = (name) => page.getByRole('link', { name, exact: true }).click();
    const detail = page.getByRole('complementary', { name: 'Memory details' });
    const marker = 'Offer a printed checklist.';
    await page.goto(server.origin + '/dashboard/permissions', { timeout: 65000 });
    await page.getByLabel('Unlock code').fill(server.code);
    assert.doesNotMatch(await page.locator('body').innerText(), /Controlled client/);
    await button('Unlock dashboard').click();
    await page.getByRole('region', { name: 'Controlled client A' }).waitFor();
    await visit('Context');
    await page.getByText('No memories yet').waitFor();
    await button('Add memory').click();
    await page.getByLabel('Memory text').fill(marker);
    await button('Review memory').click();
    await detail.getByText(marker, { exact: true }).waitFor();
    await button('Back to editing').click();
    assert.equal(await page.getByLabel('Memory text').inputValue(), marker);
    await button('Review memory').click();
    let approvals = 0;
    page.on('request', (r) => {
      if (r.url().endsWith('/manage/app/approve')) approvals++;
    });
    await page.route(
      '**/manage/app/approve',
      async (route) => {
        assert.equal((await route.fetch()).status(), 200);
        await route.abort();
      },
      { times: 1 },
    );
    await button('Approve and save').click();
    await page.getByText(/Save outcome unknown/).waitFor();
    await button('Check saved memories').click();
    await detail.getByText(/matches your draft/i).waitFor();
    await button('Discard draft').click();
    await button(marker).waitFor();
    assert.equal(approvals, 1);
    await button('Add memory').click();
    await page.getByLabel('Category', { exact: true }).selectOption('work_context');
    const work = 'Project checklist for Thursday.';
    await page.getByLabel('Memory text').fill(work);
    await button('Review memory').click();
    await detail.getByText(/Plan the synthetic person's work/).waitFor();
    await button('Approve and save').click();
    await button(work).waitFor();
    await detail.getByText(work, { exact: true }).waitFor();

    await visit('Connections');
    const client = (id) => page.getByRole('region', { name: 'Controlled client ' + id, exact: true });
    const a = client('A'),
      b = client('B');
    const action = (card, name) => button(name, card).click();
    const read = async (card, expected, category = 'general_preferences') => {
      await card.getByLabel('Read category').selectOption(category);
      await card.getByLabel('Search words').fill('checklist');
      await action(card, 'Run query and get');
      await card.getByRole('status').filter({ hasText: expected }).waitFor();
      await page.locator('main.flow-page [aria-busy="false"]').waitFor();
    };
    const prepare = async (card) => {
      await action(card, 'Simulate request');
      const entry = card.getByRole('checkbox', { name: /printed checklist/ });
      assert.equal(await entry.isChecked(), false);
      assert.equal(await button('Review access', card).isDisabled(), true);
      await entry.check();
      await card.getByLabel('Access duration').selectOption('300');
      await action(card, 'Review access');
      await page.getByRole('heading', { name: 'Review access' }).waitFor();
      const terms = await card.innerText();
      assert.match(terms, /Synthetic fixture operator/);
      assert.match(terms, /1 hour/);
      assert.match(terms, /read.only/i);
      assert.match(terms, /version \d/i);
      assert.match(terms, /printed checklist/);
      assert.doesNotMatch(terms, /Project checklist/);
      assert.match(terms, /directives/i);
      if (process.env.CR_KEEP_TEST_ARTIFACTS === '1') {
        await page.screenshot({
          path: path.join(fixture.root, 'access-' + Date.now() + '.png'),
          fullPage: true,
        });
      }
    };
    for (const card of [a, b]) await action(card, 'Enroll');
    await action(b, 'Simulate request');
    await action(b, 'Decline');
    await read(b, /Access denied/);
    await prepare(a);
    // A second person session declines the request before the first
    // session can approve. The stale review must disappear on refusal.
    const peer = await (await post(server.origin, 'unlock', { code: await server.nextCode() })).json();
    const auth = { 'x-cr-session': peer.session, 'x-cr-csrf': peer.csrf };
    const { clients } = await (await post(server.origin, 'connections', {}, auth)).json();
    const { clientId, stateKey } = clients.find((c) => c.clientId === 'a');
    assert.equal(
      (await post(server.origin, 'connection', { clientId, stateKey, action: 'decline' }, auth)).status,
      200,
    );
    await button('Approve access').click();
    await page
      .getByRole('alert')
      .filter({ hasText: /refused/i })
      .waitFor();
    await button('Simulate request', a).waitFor();
    await read(a, /Access denied/);
    // Closing this tab's review cannot deny an approval in another tab.
    await prepare(a);
    const next = await (await post(server.origin, 'connections', {}, auth)).json();
    const pending = next.clients.find((c) => c.clientId === 'a');
    const review = await (
      await post(server.origin, 'reviewAccess', {
        clientId,
        stateKey: pending.stateKey,
        entries: pending.pending.entries.map(({ id, version }) => ({ id, version })),
        durationSeconds: 300,
      }, auth)
    ).json();
    assert.equal(
      (await post(server.origin, 'approveAccess', { handle: review.handle }, auth)).status,
      200,
    );
    await button('Back to selection').click();
    await button('Revoke access', a).waitFor();
    assert.doesNotMatch(await page.locator('main').innerText(), /No access granted/i);
    // A delayed snapshot taken before revocation must not swallow the fresh
    // access check requested when this tab gets focus again.
    const captured = Promise.withResolvers();
    const resume = Promise.withResolvers();
    await page.route('**/manage/app/connections', async (route) => {
      const response = await route.fetch();
      captured.resolve(await response.json());
      await resume.promise;
      await route.fulfill({ response });
    }, { times: 1 });
    await button('Refresh').click();
    const stale = (await captured.promise).clients.find((c) => c.clientId === 'a');
    try {
      const revoked = await post(server.origin, 'connection', {
        clientId, stateKey: stale.stateKey, action: 'revoke',
      }, auth);
      assert.equal(revoked.status, 200);
      await page.evaluate(() => new Promise((resolve) => {
        window.addEventListener('context-router.session-resumed', () => resolve(true), { once: true });
        window.dispatchEvent(new Event('focus'));
      }));
    } finally {
      resume.resolve();
    }
    await page.locator('main.flow-page [aria-busy="false"]').waitFor();
    assert.equal(await button('Revoke access', a).count(), 0);
    await button('Simulate request', a).waitFor();
    await prepare(a);
    // Lose a successful approval. Refresh the current grant without replay.
    let accessApprovals = 0;
    page.on('request', (r) => {
      if (r.url().endsWith('/manage/app/approveAccess')) accessApprovals++;
    });
    await page.route(
      '**/manage/app/approveAccess',
      async (route) => {
        assert.equal((await route.fetch()).status(), 200);
        await route.abort();
      },
      { times: 1 },
    );
    await button('Approve access').click();
    await page
      .getByRole('alert')
      .filter({ hasText: /outcome unknown/i })
      .waitFor();
    await button('Revoke access', a).waitFor();
    assert.equal(accessApprovals, 1);
    await read(a, /printed checklist/);
    await read(a, /Access denied/, 'work_context');
    await action(a, 'Reconnect');
    await read(a, /printed checklist/);
    await read(b, /Access denied/);
    await prepare(b);
    await page.locator('main.flow-page [aria-busy="false"]').waitFor();
    assert.equal(await button('Revoke access', a).isEnabled(), true);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.setViewportSize({ width: 1280, height: 800 });
    await button('Approve access').click();
    await action(a, 'Revoke access');
    await read(a, /Access denied/);
    await read(b, /printed checklist/);
    await b.getByLabel('Search words').fill('absent-phrase');
    await action(b, 'Run query and get');
    await b.getByText(/No matching memories/).waitFor();
    await page.locator('main.flow-page [aria-busy="false"]').waitFor();
    await visit('Context');
    await button(marker).click();
    for (const value of ['Use a spoken summary.', marker]) {
      await button('Edit memory').click();
      await page.getByLabel('New wording').fill(value);
      await button('Review change').click();
      await button('Approve and save').click();
      await button(value).waitFor();
    }
    await visit('Connections');
    await read(b, /Access denied/);
    await action(b, 'Block');
    await button('Unblock', b).waitFor();
    assert.equal(await button('Simulate request', b).count(), 0);
    await action(b, 'Unblock');
    await action(b, 'Disconnect');
    await button('Enroll', b).waitFor();
    await visit('Context');
    await button(marker).click();
    await button('Withdraw memory').click();
    await detail
      .getByText(/history/i)
      .first()
      .waitFor();
    await button('Confirm withdrawal').click();
    await detail.getByText('Withdrawn', { exact: true }).waitFor();
    assert.equal(await button('Edit memory').count(), 0);
    await visit('Activity');
    await page.getByText('Memory withdrawn', { exact: true }).waitFor();
    await button('Inspect version').first().click();
    await page.getByText(marker, { exact: true }).waitFor();
    await button('Access').waitFor({ timeout: 5000 });
    await button('Access').click();
    const log = page.getByRole('list', { name: 'Activity' });
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1')
      await page.screenshot({ path: path.join(fixture.root, 'access-activity.png') });
    assert.equal(await button('Inspect version').count(), 0);
    assert.doesNotMatch(await page.locator('main').innerText(), /checklist|absent-phrase/i);
    const rows = log.getByRole('listitem');
    for (const [action, detail] of [
      ['Request declined', /Controlled client B · Enrollment 1/],
      ['Access approved', /1 version/],
      ['Access denied', /Work context/],
      ['Query attempted', /0 matches.*receipt unconfirmed/i],
      ['Get attempted', /1 version.*receipt unconfirmed/i],
      ['Access revoked', /Controlled client A · Enrollment 1/],
      ['Disconnected', /Controlled client B · Enrollment 1/],
    ]) {
      assert.ok(await rows.filter({ hasText: action }).filter({ hasText: detail }).count(), action);
    }
    await button('Memory').click();
    assert.doesNotMatch(await log.innerText(), /Controlled client/);
    assert.ok(await button('Inspect version').count());
    await button('All').click();
    await log.getByText('Memory withdrawn').waitFor();
    await log.getByText('Get attempted').first().waitFor();
    assert.equal(await page.getByText(marker, { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
  },
);

async function holdReply(tab, action, { stale = false } = {}) {
  const pattern = '**/manage/app/' + action;
  const captured = Promise.withResolvers();
  const pause = Promise.withResolvers();
  const guard = setTimeout(() => {
    captured.resolve('Timed out waiting for ' + action);
    pause.resolve('drop');
  }, 14000);
  const release = (outcome) => {
    clearTimeout(guard);
    pause.resolve(outcome);
  };
  await tab.route(
    pattern,
    async (route) => {
      const response = await route.fetch(stale ? { postData: { handle: 'stale' } } : {});
      captured.resolve(response.status());
      if ((await pause.promise) === 'drop') return route.abort();
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  return {
    captured: captured.promise,
    drop: () => release('drop'),
    async resume() {
      const late = tab.waitForResponse(pattern);
      release();
      const response = await late;
      if (response.ok()) await response.finished();
    },
  };
}

test(
  'profile switch notifications only retire the outgoing activation',
  { timeout: 120000 },
  async (t) => {
    const fixture = stage();
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1')
      t.diagnostic('Retained synthetic peer switches in ' + fixture.root);
    const server = await run(t, fixture);
    const browser = await chromium.launch({
      executablePath: localUiBrowserPrerequisite(repo).executable,
      headless: true,
    });
    t.after(() => browser.close());
    const button = (tab, name) => tab.getByRole('button', { name, exact: true });
    for (const [name, outcome] of [
      ['Rowan', 'success'],
      ['Marina', 'dropped'],
      ['Rowan', 'locked'],
      ['Marina', 'before commit'],
      ['Marina', 'refused'],
    ]) {
      await t.test(outcome, async (sub) => {
        const context = await browser.newContext();
        sub.after(() => context.close());
        context.setDefaultTimeout(5000);
        await context.route('**/*', (route) =>
          new URL(route.request().url()).origin === server.origin ? route.continue() : route.abort(),
        );
        async function enter(held = false) {
          const tab = await context.newPage();
          await tab.goto(server.origin + '/dashboard', { timeout: 65000 });
          const reply = held && (await holdReply(tab, 'unlock'));
          await tab.getByLabel('Unlock code').fill(await server.nextCode());
          await button(tab, 'Unlock dashboard').click();
          if (reply) assert.equal(await reply.captured, 200);
          else await button(tab, 'Edit memory').waitFor();
          return { tab, reply };
        }
        async function draft() {
          const { tab } = await enter();
          await button(tab, 'Edit memory').click();
          await tab.getByLabel('New wording').fill('Keep this live draft');
          return tab;
        }
        const old = await draft();
        const { tab } = await enter();
        await tab.getByRole('link', { name: 'Profiles' }).click();
        await button(tab, 'Switch to ' + name).click();
        if (outcome === 'before commit') {
          const opening = await enter(true);
          const recheck = await holdReply(opening.tab, 'session');
          await tab.route('**/manage/app/approveProfile', (route) => route.abort());
          const checked = old.waitForResponse('**/manage/app/session');
          await button(tab, 'Confirm switch').click();
          await tab.getByText(/Switch outcome unknown/).waitFor();
          assert.equal((await checked).status(), 200);
          assert.equal(await old.getByLabel('New wording').inputValue(), 'Keep this live draft');
          // Leaving during the extra verification cannot resurrect the
          // pending unlock, even though its server-side session is live.
          await opening.reply.resume();
          assert.equal(await recheck.captured, 200);
          await opening.tab.evaluate(() => window.dispatchEvent(new Event('pagehide')));
          await recheck.resume();
          await button(opening.tab, 'Unlock dashboard').waitFor();
          return;
        }
        // A real refusal sent just before another tab switches must not
        // return an overtaken session to the previous profile.
        if (outcome === 'refused') {
          const refusal = await holdReply(tab, 'approveProfile', { stale: true });
          await button(tab, 'Confirm switch').click();
          assert.equal(await refusal.captured, 409);
          const { tab: other } = await enter();
          await other.getByRole('link', { name: 'Profiles' }).click();
          await button(other, 'Switch to ' + name).click();
          await button(other, 'Confirm switch').click();
          await old.getByLabel('Unlock code').waitFor();
          await refusal.resume();
          await tab.getByLabel('Unlock code').waitFor();
          return;
        }
        const switchReply = await holdReply(tab, 'approveProfile');
        await button(tab, 'Confirm switch').click();
        assert.equal(await switchReply.captured, 200);
        // These two sessions belong to the new profile before the approving
        // tab has received its response. One unlock is still in transit.
        const fresh = await draft();
        const opening = await enter(true);
        if (outcome === 'locked') await button(tab, 'Lock dashboard').click();
        if (outcome === 'success') await switchReply.resume();
        else switchReply.drop();
        try {
          await old.getByLabel('Unlock code').waitFor();
        } finally {
          await opening.reply.resume();
        }
        await opening.tab.getByLabel('Active profile').getByText(name).waitFor();
        await fresh.getByLabel('Active profile').getByText(name).waitFor();
        assert.equal(await fresh.getByLabel('New wording').inputValue(), 'Keep this live draft');
      });
    }
  },
);

test(
  'switches reviewed profiles, retires other tabs and reopens isolated access Activity',
  { timeout: 140000 },
  async (t) => {
    const fixture = stage();
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1')
      t.diagnostic('Retained synthetic profile journey in ' + fixture.root);
    let server = await run(t, fixture);
    const browser = await chromium.launch({
      executablePath: localUiBrowserPrerequisite(repo).executable,
      headless: true,
    });
    t.after(() => browser.close());
    const context = await browser.newContext();
    const errors = [];
    context.on('weberror', (e) => errors.push(e.error().message));
    await context.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === server.origin) return route.continue();
      errors.push('Unexpected browser destination');
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const button = (name, within = page) => within.getByRole('button', { name, exact: true });
    const visit = (name) => page.getByRole('link', { name, exact: true }).click();
    const unlock = async (tab, code) => {
      await tab.goto(server.origin + '/dashboard', { timeout: 65000 });
      await tab.getByLabel('Unlock code').fill(code);
      await button('Unlock dashboard', tab).click();
      await tab.getByRole('heading', { name: 'Your context' }).waitFor();
    };
    const active = (name) =>
      page.getByLabel('Active profile').getByText(name, { exact: true }).waitFor();
    const review = async (name) => {
      await button('Switch to ' + name).click();
      await page.getByRole('heading', { name: 'Switch to ' + name + '?' }).waitFor();
    };
    const confirm = async (name) => {
      await button('Confirm switch').click();
      await active(name);
      await page.getByText('Current', { exact: true }).waitFor();
    };
    await unlock(page, server.code);
    await page.getByRole('link', { name: 'Profiles' }).waitFor({ timeout: 5000 });
    await button('Edit memory').click();
    await page.getByLabel('New wording').fill('Do not switch yet');
    page.once('dialog', (dialog) => dialog.dismiss());
    await visit('Profiles');
    assert.equal(await page.getByLabel('New wording').inputValue(), 'Do not switch yet');
    await button('Discard draft').click();
    await visit('Connections');
    const a = page.getByRole('region', { name: 'Controlled client A' });
    await button('Enroll', a).click();
    await button('Simulate request', a).click();
    await a.getByRole('checkbox', { name: /numbered checklist/ }).check();
    await button('Review access', a).click();
    await button('Approve access', a).click();
    await button('Revoke access', a).waitFor();
    await visit('Profiles');
    await button('Switch to Rowan').waitFor();
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1')
      await page.screenshot({ path: path.join(fixture.root, 'profile-list.png') });
    await review('Rowan');
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1')
      await page.screenshot({ path: path.join(fixture.root, 'switch-review.png'), fullPage: true });
    const main = page.locator('main');
    const terms = await main.innerText();
    assert.match(terms, /one-sentence recommendation/);
    assert.match(terms, /fictional observatory/);
    assert.match(terms, /synthetic persona statements/);
    assert.match(terms, /temporary access/i);
    assert.match(terms, /other tabs/i);
    assert.match(terms, /copies/i);
    await page.getByText('Exact sample', { exact: true }).click();
    assert.match(await main.innerText(), /permittedPurposes/);
    await button('Cancel').click();
    await active('Marina');
    await visit('Connections');
    await button('Revoke access', a).waitFor();
    await visit('Profiles');
    await review('Rowan');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.setViewportSize({ width: 1280, height: 800 });
    const peer = await context.newPage();
    await unlock(peer, await server.nextCode());
    await button('Edit memory', peer).click();
    await peer.getByLabel('New wording').fill('Another tab private draft');
    // A valid session reply already in flight must never restore the previous
    // profile or its draft after another tab switches.
    const held = await holdReply(peer, 'session');
    await focusTab(peer);
    assert.equal(await held.captured, 200);
    const changing = await holdReply(page, 'approveProfile');
    await button('Confirm switch').click();
    try {
      assert.equal(await changing.captured, 200);
      await focusTab(page);
    } finally {
      await changing.resume();
    }
    await active('Rowan');
    try {
      await peer.getByLabel('Unlock code').waitFor({ timeout: 5000 });
    } finally {
      await held.resume();
    }
    await peer.getByLabel('Unlock code').waitFor();
    assert.equal(await peer.locator('textarea').count(), 0);
    await visit('Context');
    await page.getByRole('button', { name: /one-sentence recommendation/ }).waitFor();
    assert.doesNotMatch(await main.innerText(), /checklist/);
    await visit('Connections');
    await button('Enroll', a).waitFor();
    await visit('Activity');
    await button('Access').click();
    await page.getByText('No access activity yet').waitFor();
    await visit('Profiles');
    const label = page.getByLabel('Profile name');
    await label.fill('marina');
    await button('Review new profile').click();
    await page
      .getByRole('alert')
      .filter({ hasText: /unique/i })
      .waitFor();
    await label.fill('Practice');
    await button('Review new profile').click();
    await page.getByRole('heading', { name: 'Create Practice and switch?' }).waitFor();
    // This time the peer is unlocking when the profile changes. Discard
    // the superseded login but keep the tab usable with a fresh code.
    const opening = await holdReply(peer, 'unlock');
    await peer.getByLabel('Unlock code').fill(await server.nextCode());
    await button('Unlock dashboard', peer).click();
    assert.equal(await opening.captured, 200);
    try {
      await confirm('Practice');
    } finally {
      await opening.resume();
    }
    await peer.getByLabel('Unlock code').waitFor({ timeout: 5000 });
    await peer.getByLabel('Unlock code').fill(await server.nextCode(), { timeout: 5000 });
    await button('Unlock dashboard', peer).click();
    await peer.getByLabel('Active profile').getByText('Practice').waitFor({ timeout: 5000 });
    await peer.close();
    await visit('Context');
    await page.getByText('No memories yet').waitFor();
    await visit('Activity');
    await page.getByText('No activity yet').waitFor();
    await visit('Profiles');
    await review('Marina');
    assert.equal(await page.getByText('Exact sample', { exact: true }).count(), 0);
    await confirm('Marina');
    await visit('Connections');
    await button('Simulate request', a).waitFor();
    assert.equal(await button('Revoke access', a).count(), 0);
    await visit('Activity');
    await page.getByText('Access revoked').waitFor();
    await visit('Profiles');
    await review('Practice');
    let approvals = 0;
    await page.route('**/manage/app/approveProfile', async (route) => {
      approvals++;
      assert.equal((await route.fetch()).status(), 200);
      await route.abort();
    });
    await button('Confirm switch').click();
    await page
      .getByRole('alert')
      .filter({ hasText: /switch outcome unknown/i })
      .waitFor();
    assert.equal(await page.getByLabel('Active profile').count(), 0);
    await unlock(page, await server.nextCode());
    await active('Practice');
    assert.equal(approvals, 1);
    await page.unroute('**/manage/app/approveProfile');
    await page.goto('about:blank');
    await server.stop();
    server = await run(t, fixture, [], false);
    await page.clock.install();
    await page.route('**/manage/app/unlock', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), remainingMs: 120000 } });
    });
    await unlock(page, server.code);
    await active('Marina');
    await visit('Activity');
    await page.getByText('Access revoked').waitFor();
    await button('Refresh').click();
    await page
      .getByText(/Controlled client A · Enrollment 1/)
      .first()
      .waitFor();
    await visit('Profiles');
    await review('Practice');
    await confirm('Practice');
    // A new credential does not reset the local lock deadline.
    await page.clock.fastForward(120001);
    await page.getByLabel('Unlock code').waitFor();
    assert.deepEqual(errors, []);
  },
);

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
