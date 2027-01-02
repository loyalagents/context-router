import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { after } from 'node:test';
import { fixtureCacheEnv, startBrowser } from './browser-processes.mjs';
import { demoSeedSlot, launchUiServer, modelUiSlot, prepareSpareStore, prestartSlot, spareUi } from './fixture-server.mjs';
import { chromium } from 'playwright';
import { createFixtureTiming } from './fixture-timing.mjs';
import { fixtureCommands, peerLabel, readFixtureReceipts } from './fixture-admin.mjs';

const webRoot = path.resolve(import.meta.dirname, '..');
let removeCache;
const cacheEnv = fixtureCacheEnv(cleanup => { removeCache = cleanup; });
const timed = process.env.LOCAL_UI_TEST_TIMING === '1';
const prestart = process.env.LOCAL_UI_TEST_PRESTART === '1' && !!cacheEnv.NODE_COMPILE_CACHE;

function createWorkspace() {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'cr-ui-browser-')),
  );
  fs.chmodSync(root, 0o700);
  const exportRoot = path.join(root, 'exports');
  fs.mkdirSync(exportRoot, { mode: 0o700 });
  const env = {
    ...cacheEnv,
    PATH: process.env.PATH,
    HOME: root,
    NODE_ENV: 'production',
    NEXT_TELEMETRY_DISABLED: '1',
    LOCAL_DATABASE_ROOT: path.join(root, 'data'),
    LOCAL_IDENTITY_STATE_ROOT: path.join(root, 'identity'),
    NODE_OPTIONS: `--require=${path.join(import.meta.dirname, 'deny-egress.cjs')}`,
  };
  return { root, env, exportRoot };
}

const remove = root => fs.rmSync(root, { recursive: true, force: true });
const slot = prestartSlot(next => spareUi(createWorkspace(),
  workspace => launchUiServer(workspace, workspace.env, { timed }),
  remove, next === 'prepared' ? prepareManualStore : undefined));

async function createPeer(owner) {
  const { fixture } = await import('../../backend/test/local-model/fixtures/session-fixture.mjs');
  return fixture(owner);
}

const modelEnv = peer => ({
  LOCAL_MODEL_SESSION_ROOT: peer.config.root,
  LOCAL_MODEL_PORT: String(peer.config.port),
});
const models = modelUiSlot(prestart, createPeer, peer => spareUi(createWorkspace(),
  workspace => launchUiServer(workspace, { ...workspace.env, ...modelEnv(peer) }, { model: true, timed }),
  remove, prepareManualStore));

const run = promisify(execFile);
async function execute({ root, env }, file, mode, timeout) {
  const { stdout, stderr } = await run(process.execPath, [
    '--no-global-search-paths', path.join(import.meta.dirname, file), mode,
  ], { cwd: root, env, timeout });
  assert.ok(!stderr.includes('LOCAL_UI_TEST_FORBIDDEN_EGRESS'), 'external egress during fixture preparation');
  return stdout;
}

async function prepareManualStore(workspace) {
  const start = performance.now();
  const receipts = await execute(workspace, 'fixture-admin.mjs', 'manual', 15000);
  const client = readFixtureReceipts(receipts, fixtureCommands('manual', workspace.root));
  return { client, adminMs: Math.round(performance.now() - start) };
}

async function prepareDemoStore(workspace, mode = 'prepare-full') {
  const start = performance.now();
  const receipts = await execute(workspace, 'fixture-admin.mjs', 'before-seed', 15000);
  readFixtureReceipts(receipts, fixtureCommands('before-seed', workspace.root));
  const imported = performance.now();
  await execute(workspace, 'demo-seed.mjs', mode, 90000);
  return { adminMs: Math.round(imported - start), seedMs: Math.round(performance.now() - imported) };
}

const freshDemo = () => prepareSpareStore(createWorkspace(), prepareDemoStore, remove);
const exchange = demoSeedSlot(prestart, 'full', freshDemo, { healthDemo: true });
const dashboardModel = demoSeedSlot(prestart, 'full', freshDemo, { model: true });
const dashboard = demoSeedSlot(prestart, 'full', freshDemo);
const readable = demoSeedSlot(prestart, 'readable-work', () => prepareSpareStore(
  createWorkspace(), workspace => prepareDemoStore(workspace, 'prepare-readable-work'), remove));

export function prepareNextExchange() {
  exchange.fill();
}

after(async () => {
  const failures = [];
  for (const pending of [readable, exchange, dashboardModel, dashboard, slot, models]) {
    try { await pending.close(); }
    catch (error) { failures.push(error); }
  }
  removeCache?.();
  if (failures.length) throw new AggregateError(failures, 'Unused browser fixture failed');
});

export async function browserFixture(t, {
  model = false, demo = false, healthDemo = false, demoSample = 'full', sharing = false,
  anotherExchange = false, nextDashboard = false, nextDashboardModel = false,
  nextReadable = false, nextManual = 'server', nextModel = false,
} = {}) {
  if (sharing && (model || demo)) throw new Error('Sharing requires an isolated model-free fixture');
  if (healthDemo && !demo) throw new Error('Health fixture requires the demo seed');
  if (anotherExchange && (!healthDemo || model)) throw new Error('Expected an isolated exchange fixture');
  if (demoSample !== 'full' && (!demo || model || healthDemo)) throw new Error('Compact seed is only for basic demo UI fixtures');
  const timing = createFixtureTiming({
    enabled: timed, model, demo,
    report: row => t.diagnostic(JSON.stringify(row)),
  });
  const eligible = prestart && !demo && !model && !sharing;
  const spare = eligible ? slot.take() : await models.take({ model, demo, sharing });
  const demoOptions = { demo, demoSample, model, healthDemo, sharing };
  const prepared = demo
    ? exchange.take(demoOptions) ?? dashboardModel.take(demoOptions) ??
      readable.take(demoOptions) ?? dashboard.take(demoOptions)
    : spare?.admin;
  const workspace = prepared?.workspace ?? spare?.workspace ?? createWorkspace();
  const { root, env } = workspace;
  const runNode = (entry, ...args) => {
    const result = spawnSync(
      process.execPath,
      [
        '--no-global-search-paths',
        entry,
        ...args,
      ],
      { env, cwd: root, encoding: 'utf8', timeout: 15000 },
    );
    assert.equal(result.status, 0, result.stderr);
    return result;
  };
  const cli = (file, ...args) => runNode(path.resolve(webRoot, '../backend/dist', file), ...args);
  function batch(mode, ...args) {
    const commands = fixtureCommands(mode, root, ...args);
    const { stdout } = runNode(path.join(import.meta.dirname, 'fixture-admin.mjs'), mode, ...args);
    return readFixtureReceipts(stdout, commands);
  }
  function provision(label, output) {
    const command = ['provision', '--label', label, '--out', output];
    return readFixtureReceipts(cli('local-mcp.js', ...command).stdout, [command]);
  }
  let server = spare?.server, session, peer = spare?.peer, peerCleanup = spare?.peerCleanup;
  const outbound = [],
    errors = [],
    policyViolations = [];
  t.after(async () => {
    timing.cleanupStarted();
    try {
      if (session) await session.close();
      else await server?.stop();
      assert.equal(fs.existsSync(root), true);
      assert.deepEqual(outbound, []);
      assert.deepEqual(errors, []);
      assert.deepEqual(policyViolations, []);
    } finally {
      try {
        await peerCleanup?.();
      } finally {
        try {
          // Launch or claim may have failed before prepareStore was called.
          if (prepared) await prepared.dispose();
          else remove(root);
        } finally {
          if (server && timed) timing.recordStartup(server.startup());
          timing.finish();
        }
      }
    }
  });
  if (nextReadable) readable.fill();
  // Prepare only the private store. The peer, credentials and page belong to
  // the later model case. Repeating the hint on filtered runs is idempotent.
  if (nextDashboardModel) dashboardModel.fill();
  let initialClient;
  async function prepareStore() {
    if (spare?.admin) {
      const waited = timing.start('adminWaitMs');
      const { client, adminMs } = await spare.admin.ready;
      waited();
      timing.recordSeed({ adminMs });
      initialClient = client;
      return;
    }
    if (prepared) {
      const waited = timing.start('seedWaitMs');
      timing.recordSeed(await prepared.ready);
      waited();
    } else {
      const adminDone = timing.start('adminMs');
      initialClient = batch(demo || sharing ? 'before-seed' : 'manual');
      adminDone();
      if (demo) {
        const seedDone = timing.start('seedMs');
        const { seedBrowserStore } = await import('./demo-seed.mjs');
        await seedBrowserStore(root, demoSample);
        seedDone();
      }
    }
    if (demo) {
      // The current importer has exited. Overlap the next one with this
      // test's remaining provisioning, UI startup and browser interactions.
      if (anotherExchange) prepareNextExchange();
      if (nextDashboard) dashboard.fill();
      // Seed importer and demo agents must still precede the synthetic peer.
      const provisionDone = timing.start('provisionMs');
      initialClient = provision(peerLabel, path.join(root, 'mcp.token'));
      provisionDone();
    }
  }
  function setupDemoRoles() {
    const rolesDone = timing.start('rolesMs');
    const a = initialClient.id;
    const { id: b } = batch('roles', a);
    assert.notEqual(b, a);
    rolesDone();
    return { a, b, readerToken: path.join(root, 'second.token') };
  }
  const uiEnv = { ...env };
  if (peer) {
    timing.recordSeed({ modelMs: spare.modelMs });
  } else if (model) {
    const modelDone = timing.start('modelMs');
    peer = await createPeer({
      after: (cleanup) => {
        peerCleanup = cleanup;
      },
    });
    Object.assign(uiEnv, modelEnv(peer));
    modelDone();
  }
  if (healthDemo) uiEnv.NODE_OPTIONS += ` --require=${path.join(import.meta.dirname, 'demo-health-preload.cjs')}`;
  if (sharing) uiEnv.NODE_OPTIONS += ` --require=${path.join(import.meta.dirname, 'sharing-preload.cjs')}`;
  const uiReadyDone = timing.start('uiReadyMs', spare?.launched);
  server ??= launchUiServer(workspace, uiEnv, { model, sharing, timed });
  const { ready: uiReady } = await server.claim(prepareStore);
  session = startBrowser(uiReady.then(ready => {
    uiReadyDone();
    return ready;
  }), async () => {
    const chromiumDone = timing.start('chromiumMs');
    const browser = await chromium.launch({
      headless: true,
      ...(process.env.LOCAL_UI_BROWSER_EXECUTABLE
        ? { executablePath: process.env.LOCAL_UI_BROWSER_EXECUTABLE }
        : {}),
    });
    chromiumDone();
    return browser;
  }, server.stop);
  const [ready, browser] = await session.ready;
  const pageDone = timing.start('pageMs');
  const context = await browser.newContext();
  await context.route('**/*', (route) => {
    if (new URL(route.request().url()).origin !== ready.origin) {
      outbound.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  context.on('page', (page) => {
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (
        message.type() === 'error' &&
        /Content Security Policy|violates.*directive/i.test(message.text())
      )
        policyViolations.push(message.text());
    });
  });
  const page = await context.newPage();
  pageDone();
  const finalizeDone = timing.start('finalizeMs');
  const bootstrap = fs.readFileSync(ready.unlockFile, 'utf8').trim();
  const identity = JSON.parse(
    fs.readFileSync(path.join(env.LOCAL_IDENTITY_STATE_ROOT, 'identity.json')),
  );
  const require = createRequire(path.join(webRoot, '../backend/package.json'));
  const {
    SqliteDatabase,
  } = require('../backend/dist/infrastructure/storage/sqlite/sqlite-database.js');
  const database = SqliteDatabase.open({
    databaseRoot: env.LOCAL_DATABASE_ROOT,
    identityRoot: env.LOCAL_IDENTITY_STATE_ROOT,
  });
  async function graphql(query, variables, target = page) {
    const result = await target.evaluate(
      async ({ query, variables }) => {
        const token = sessionStorage.getItem(
          'context-router.browser-session.v1',
        );
        const response = await fetch('/graphql', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
            'x-context-router-ui': '1',
          },
          body: JSON.stringify({ query, variables }),
        });
        return response.json();
      },
      { query, variables },
    );
    assert.equal(result.errors, undefined, JSON.stringify(result.errors));
    return result.data;
  }
  finalizeDone();
  timing.setupComplete();
  if (nextModel && !demo && !sharing) models.fill();
  else if (eligible && nextManual !== 'none') slot.fill(nextManual);
  return {
    root,
    peer,
    page,
    context,
    ready,
    bootstrap,
    identity,
    initialClient,
    provision,
    setupDemoRoles,
    cli,
    child: server.child,
    database,
    graphql,
    stdout: server.stdout,
    stderr: server.stderr,
    outbound,
    errors,
    policyViolations,
  };
}
