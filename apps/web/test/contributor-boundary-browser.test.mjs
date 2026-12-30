import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { connect } from 'node:net';
import { once } from 'node:events';
import { post, repo, run, stage } from './contributor-fixture.mjs';

const web = path.join(repo, 'apps/web');
const localRoutes = fs
  .readFileSync(path.join(repo, 'apps/backend/src/local-ui/local-ui-http.ts'), 'utf8')
  .split('const apiRoutes = new Set([')[1]
  .split(']);')[0];
const legacy = [...localRoutes.matchAll(/['"](\/[^'"]+)['"]/g)].map((m) => m[1]);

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
