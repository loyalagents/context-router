import test from 'node:test';
import assert from 'node:assert/strict';
import { contributorTiming, createFixtureTiming } from './fixture-timing.mjs';

test('contributor measurements separate startup, route, compiler and authenticated restart without forwarding output', () => {
  const rows = [];
  let clock = 10;
  const options = { enabled: true, now: () => clock, report: row => rows.push(row) };
  const timer = contributorTiming({ ...options, restart: true });
  clock += 100;
  timer.ready();
  clock += 12;
  const loaded = timer.firstRoute();
  clock += 2600; loaded();
  clock += 45; timer.authenticated();
  timer.finish('private\n  ✓ Compiled /dashboard in 2.3s (120 modules)\r\n' +
    '\x1b[32m✓\x1b[0m Compiled in 45ms\nCompiled /private in 7s\nCompiled in 1234567890s\n');
  assert.deepEqual(rows, [{ type: 'context-router.contributor-timing', version: 1, restart: true,
    startupMs: 100, firstRouteMs: 2600, compileCount: 2, compileMs: 2345, restartMs: 2757 }]);
  const partial = contributorTiming(options);
  partial.authenticated();
  partial.finish('private');
  assert.deepEqual(rows[1], { type: 'context-router.contributor-timing', version: 1, restart: false,
    startupMs: null, firstRouteMs: null, compileCount: 0, compileMs: null, restartMs: null });
  const unavailable = () => { throw Error('unavailable'); };
  contributorTiming({ ...options, enabled: false }).finish('');
  contributorTiming({ ...options, now: unavailable }).finish('');
  contributorTiming({ ...options, report: unavailable }).finish('');
  assert.equal(rows.length, 2);
});

test('contributor phases add only completed, allowlisted measurements across repeated edits and tabs', () => {
  const rows = [];
  let clock = 0;
  const timer = contributorTiming({ enabled: true, restart: false, now: () => clock, report: row => rows.push(row) });
  for (const key of ['contextRefreshMs', 'contextRefreshMs', 'sessionRefreshMs', 'competingRefreshMs',
    'authenticationMs', 'sessionLossMs', 'tabPrepareMs', 'tabWaitMs', 'shutdownMs',
    'navigationMs', 'navigationMs', 'peerPrepareMs', 'peerWaitMs', 'profileSwitchMs', 'browserLaunchMs', 'private-data']) {
    const done = timer.phase(key);
    clock += 5;
    done();
  }
  timer.phase('focusRetryMs');
  timer.finish('private-data');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1], {
    type: 'context-router.contributor-phases', version: 1, restart: false,
    contextRefreshMs: 10, sessionRefreshMs: 5, competingRefreshMs: 5, authenticationMs: 5,
    sessionLossMs: 5, tabPrepareMs: 5, tabWaitMs: 5, shutdownMs: 5, focusRetryMs: null,
    navigationMs: 10, peerPrepareMs: 5, peerWaitMs: 5, profileSwitchMs: 5, browserLaunchMs: 5,
  });
  assert.ok(!JSON.stringify(rows).includes('private-data'));
  const disabled = contributorTiming({ enabled: false, report: row => rows.push(row) });
  disabled.phase('shutdownMs')();
  disabled.finish('');
  assert.equal(rows.length, 2);
});

test('browser fixture timing emits one fixed redacted setup/body/cleanup record', () => {
  let clock = 10;
  const rows = [];
  const timer = createFixtureTiming({ enabled: true, model: true, now: () => clock, report: row => rows.push(row) });
  clock = 30; timer.setupComplete();
  clock = 90; timer.cleanupStarted();
  clock = 110; timer.finish();
  clock = 200; timer.finish();
  assert.deepEqual(rows, [{ type: 'context-router.browser-fixture-timing', version: 1, mode: 'model', setupMs: 20, bodyMs: 60, cleanupMs: 20 }]);
});

test('failed setup still records setup and cleanup without claiming a test body', () => {
  let clock = 0;
  const rows = [];
  const timer = createFixtureTiming({ enabled: true, demo: true, now: () => clock, report: row => rows.push(row) });
  clock = 20; timer.cleanupStarted();
  clock = 25; timer.finish();
  assert.deepEqual(rows, [{ type: 'context-router.browser-fixture-timing', version: 1, mode: 'demo', setupMs: 20, bodyMs: null, cleanupMs: 5 }]);
});

test('disabled timing and failed reporting cannot change fixture outcomes', () => {
  const disabled = createFixtureTiming({ enabled: false, now: () => { throw new Error('clock read'); }, report: () => { throw new Error('reported'); } });
  disabled.setupComplete(); disabled.cleanupStarted(); disabled.finish();
  const timer = createFixtureTiming({ enabled: true, model: true, demo: true, now: () => 0, report: () => { throw new Error('diagnostics unavailable'); } });
  timer.setupComplete(); timer.cleanupStarted();
  assert.doesNotThrow(() => timer.finish());
});

test('startup diagnostics measure overlapping launches independently and include only fixed phases', () => {
  const rows = [];
  let clock = 0;
  const timer = createFixtureTiming({ enabled: true, now: () => clock, report: row => rows.push(row) });
  const admin = timer.start('adminMs');
  clock = 10; admin();
  const server = timer.start('uiReadyMs');
  clock = 11;
  const browser = timer.start('chromiumMs');
  clock = 21; browser();
  clock = 50; server();
  timer.recordStartup('{"nextPrepareMs":14,"backendLoadMs":12,"storeWaitMs":0,"backendInitMs":8,"other":"private"}');
  timer.start('private data')();
  timer.setupComplete();
  const roles = timer.start('rolesMs');
  clock = 55; roles();
  clock = 60; timer.cleanupStarted();
  clock = 65; timer.finish(); timer.finish();
  assert.deepEqual(rows, [
    { type: 'context-router.browser-fixture-timing', version: 1, mode: 'manual', setupMs: 50, bodyMs: 10, cleanupMs: 5 },
    { type: 'context-router.browser-fixture-startup', version: 1, mode: 'manual',
      adminMs: 10, adminWaitMs: null, seedMs: null, provisionMs: null, modelMs: null, uiReadyMs: 40, chromiumMs: 10,
      prestartMs: null, nextPrepareMs: 14, backendLoadMs: 12, storeWaitMs: 0, backendInitMs: 8,
      pageMs: null, finalizeMs: null, rolesMs: 5 },
  ]);
});

test('prestart lead is separate from fixture setup and readiness still starts at launch', () => {
  const rows = [];
  let clock = 900;
  const timer = createFixtureTiming({ enabled: true, now: () => clock, report: row => rows.push(row) });
  const ready = timer.start('uiReadyMs', 100);
  clock = 1400; ready();
  clock = 1450; timer.setupComplete(); timer.finish();
  assert.equal(rows[0].setupMs, 550);
  assert.equal(rows[1].prestartMs, 800);
  assert.equal(rows[1].uiReadyMs, 1300);
});

test('grant preparation reports the full administration and just the remaining wait', () => {
  const rows = [];
  let clock = 200;
  const timer = createFixtureTiming({ enabled: true, now: () => clock, report: row => rows.push(row) });
  const done = timer.start('adminWaitMs');
  clock = 220; done();
  timer.recordSeed({ adminMs: 180, client: 'private' });
  timer.setupComplete(); timer.finish();
  assert.equal(rows[0].setupMs, 20);
  assert.equal(rows[1].adminMs, 180);
  assert.equal(rows[1].adminWaitMs, 20);
  assert.equal('client' in rows[1], false);
});

test('preparing a full demo store reports actual work separately from time waiting for it', () => {
  const rows = [];
  let clock = 800;
  const timer = createFixtureTiming({ enabled: true, demo: true, now: () => clock, report: row => rows.push(row) });
  const wait = timer.start('seedWaitMs');
  clock += 50;
  wait();
  timer.recordSeed({ adminMs: 80, seedMs: 770, privateData: 'never emit' });
  timer.setupComplete(); timer.finish();
  assert.equal(rows[0].setupMs, 50);
  assert.equal(rows[1].adminMs, 80);
  assert.equal(rows[1].seedMs, 770);
  assert.equal(rows[1].seedWaitMs, 50);
  assert.equal('privateData' in rows[1], false);
});

test('invalid or partial server records cannot leak output or overwrite parent timings', () => {
  for (const raw of ['bad', 'null', '{"nextPrepareMs":1}',
    '{"nextPrepareMs":14,"backendLoadMs":-1,"storeWaitMs":"private","backendInitMs":8,"uiReadyMs":88}']) {
    const rows = [];
    const timer = createFixtureTiming({ enabled: true, now: () => 1, report: row => rows.push(row) });
    timer.start('uiReadyMs')();
    timer.recordStartup(raw);
    timer.finish();
    assert.equal(rows[1].uiReadyMs, 0);
    for (const key of ['nextPrepareMs', 'backendLoadMs', 'storeWaitMs', 'backendInitMs']) assert.equal(rows[1][key], null);
  }
});

test('uncompleted phases remain unknown and timing failures cannot fail startup', () => {
  const rows = [];
  const timer = createFixtureTiming({ enabled: true, now: () => 10, report: row => rows.push(row) });
  timer.start('seedMs');
  timer.cleanupStarted(); timer.finish();
  assert.equal(rows[0].bodyMs, null);
  assert.equal(rows[1].seedMs, null);
  for (const enabled of [true, false]) {
    const broken = createFixtureTiming({ enabled, now() { throw Error('clock'); }, report() { throw Error('report'); } });
    broken.start('chromiumMs')(); broken.setupComplete(); broken.cleanupStarted(); broken.finish();
  }
});

test('P2 timings retain the first navigation and only count known compilation routes', () => {
  let clock = 0;
  const rows = [];
  const timer = contributorTiming({ enabled: true, now: () => clock, report: row => rows.push(row) });
  const first = timer.firstRoute();
  clock += 50;
  first();
  const peer = timer.firstRoute();
  clock += 30;
  peer();
  timer.finish(['permissions', 'profiles', 'activity', 'private'].map(
    route => 'Compiled /dashboard/' + route + ' in 250ms').join('\n'));
  assert.equal(rows[0].firstRouteMs, 50);
  assert.equal(rows[0].compileCount, 3);
  assert.equal(rows[0].compileMs, 750);
  assert.ok(!JSON.stringify(rows).includes('private'));
});
