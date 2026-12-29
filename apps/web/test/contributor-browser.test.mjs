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
function stage() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cr-contributor-')));
  fs.chmodSync(root, 0o700);
  const app = path.join(root, 'apps/web');
  for (const source of [
    'apps/web/contributor',
    'apps/web/dev-demo.mjs',
    'apps/web/components/local',
    'apps/web/package.json',
    'apps/desktop/src/profiles/samples.mjs',
  ]) {
    const dest = path.join(root, source);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(path.join(repo, source), dest, {
      recursive: true,
      filter: (f) => !path.basename(f).startsWith('.'),
    });
  }
  fs.mkdirSync(path.join(root, 'apps/backend'));
  for (const dir of ['apps/web/node_modules', 'apps/backend/dist'])
    fs.symlinkSync(path.join(repo, dir), path.join(root, dir), 'dir');
  return { root, app };
}
async function run(t, fixture, args = [], approve = true) {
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
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    const deadline = setTimeout(() => child.kill('SIGKILL'), 15000);
    try {
      assert.deepEqual(await closed, [0, null], error.slice(-1000));
    } finally {
      clearTimeout(deadline);
    }
    assert.doesNotMatch(error, /FORBIDDEN_EGRESS/);
  };
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) await stop();
  });
  for (let i = 0; i < 600; i++) {
    if (approve === 'interrupt' && text.includes('Type approve')) {
      return {
        interrupt: async () => {
          child.kill('SIGKILL');
          assert.deepEqual(await closed, [null, 'SIGKILL']);
        },
      };
    }
    const ready = /Open (http:\/\/127\.0\.0\.1:\d+)\/dashboard\nUnlock file: (.+)\n/.exec(text);
    if (ready) {
      const code = fs.readFileSync(ready[2], 'utf8').trim();
      assert.equal(fs.statSync(ready[2]).mode & 0o777, 0o600);
      assert.ok(!text.includes(code));
      return {
        origin: ready[1],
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
    const { origin, code, stop } = await run(t, fixture);
    function refuseCompetingOwner() {
      const other = spawnSync(
        process.execPath,
        ['--no-global-search-paths', 'apps/web/dev-demo.mjs', '--profile', 'empty'],
        {
          cwd: fixture.root,
          env: { PATH: process.env.PATH, HOME: fixture.root, TMPDIR: fixture.root, LANG: 'C' },
          timeout: 10000,
        },
      );
      assert.equal(other.status, 1);
      assert.match(other.stderr.toString(), /Could not open/);
    }
    refuseCompetingOwner();
    // Exercise upgrades after Next has attached its own request listener.
    assert.equal((await fetch(origin + '/dashboard')).status, 200);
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
    const login = await post(origin, 'unlock', { code });
    assert.equal(login.status, 200);
    const { session, csrf } = await login.json();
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
    const paused = await run(t, fixture, reset, 'interrupt');
    refuseCompetingOwner();
    await paused.interrupt();
    async function reopened(args, approve) {
      const next = await run(t, fixture, args, approve);
      const { session, csrf } = await (await post(next.origin, 'unlock', { code: next.code })).json();
      const current = await (
        await post(next.origin, 'entries', {}, { 'x-cr-session': session, 'x-cr-csrf': csrf })
      ).json();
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
      await page.goto(server.origin + '/dashboard', { timeout: 65000 });
      await page.getByLabel('Unlock code').fill(server.code);
      await page.getByRole('button', { name: 'Unlock dashboard' }).click();
      await page.getByRole('heading', { name: 'Your context' }).waitFor();
      return server;
    };
    const first = await start();
    const target = path.join(fixture.app, 'contributor/Context.tsx');
    const original = fs.readFileSync(target, 'utf8');
    await page.getByLabel('Search your context').fill('checklist');
    fs.writeFileSync(target, original.replace('Your context', 'Edited context'));
    await page.getByRole('heading', { name: 'Edited context' }).waitFor();
    assert.equal(await page.getByLabel('Search your context').inputValue(), 'checklist');
    fs.writeFileSync(target, original);
    await page.getByRole('heading', { name: 'Your context' }).waitFor();
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1') {
      t.diagnostic('Retained synthetic journey in ' + fixture.root);
      await page.screenshot({ path: path.join(fixture.root, 'library.png') });
    }
    await page.getByLabel('Search your context').clear();
    const marker = 'Only Marina sees this.\nUse a very short summary.';
    const edit = async () => {
      await page.getByRole('button', { name: /Start with a numbered checklist/ }).click();
      await page.getByRole('button', { name: 'Edit memory' }).click();
      await page.getByLabel('New wording').fill(marker);
      await page.getByRole('button', { name: 'Review change' }).click();
      await page.getByRole('heading', { name: 'Review change' }).waitFor();
    };
    await edit();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await edit();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await page.getByRole('button', { name: /Only Marina sees/ }).waitFor();
    const activity = async () => {
      await page.getByRole('link', { name: 'Activity', exact: true }).click();
      await page.getByRole('heading', { name: 'Activity', exact: true }).waitFor();
    };
    await activity();
    await page.getByText('Memory revised', { exact: true }).waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(), /Only Marina sees/);
    await page.getByRole('button', { name: 'Inspect version' }).first().click();
    await page
      .getByRole('complementary', { name: 'Version details' })
      .getByText(/Only Marina sees/)
      .waitFor();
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
        fs.writeFileSync(target, original.replace('Your context', 'Edited context'));
        await page.getByRole('heading', { name: 'Edited context' }).waitFor();
        assert.equal(await page.getByLabel('New wording').inputValue(), 'Keep this draft');
        await page.getByRole('button', { name: 'Review change' }).click();
        await page.getByText(/Could not review this version/).waitFor({ timeout: 5000 });
        await page.getByRole('button', { name: 'Check saved version' }).click();
        await page.getByRole('button', { name: /Competing edit/ }).waitFor();
        fs.writeFileSync(target, original);
        await page.getByRole('heading', { name: 'Your context' }).waitFor();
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
