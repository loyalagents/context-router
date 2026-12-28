import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { after } from 'node:test';
import { fixtureCacheEnv, prepareUi, startBrowser } from './browser-processes.mjs';
import { chromium } from 'playwright';
import { createFixtureTiming } from './fixture-timing.mjs';
import { fixtureCommands, peerLabel, readFixtureReceipts } from './fixture-admin.mjs';

const webRoot = path.resolve(import.meta.dirname, '..');
const cacheEnv = fixtureCacheEnv(after);

export async function browserFixture(t, { model = false, demo = false, healthDemo = false, demoSample = 'full', sharing = false } = {}) {
  if (sharing && (model || demo)) throw new Error('Sharing requires an isolated model-free fixture');
  if (healthDemo && !demo) throw new Error('Health fixture requires the demo seed');
  if (demoSample !== 'full' && (!demo || model || healthDemo)) throw new Error('Compact seed is only for basic demo UI fixtures');
  const timed = process.env.LOCAL_UI_TEST_TIMING === '1';
  const timing = createFixtureTiming({
    enabled: timed, model, demo,
    report: row => t.diagnostic(JSON.stringify(row)),
  });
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
  let child,
    session,
    closed,
    peer,
    peerCleanup,
    stdout = '',
    stderr = '';
  const outbound = [],
    errors = [],
    policyViolations = [];
  t.after(async () => {
    timing.cleanupStarted();
    try {
      if (session) await session.close();
      else if (child) await stopServer();
      assert.equal(
        stderr.includes('LOCAL_UI_TEST_FORBIDDEN_EGRESS'),
        false,
        'backend attempted external network',
      );
      assert.equal(fs.existsSync(root), true);
      assert.deepEqual(outbound, []);
      assert.deepEqual(errors, []);
      assert.deepEqual(policyViolations, []);
    } finally {
      try {
        await peerCleanup?.();
      } finally {
        try {
          fs.rmSync(root, { recursive: true, force: true });
        } finally {
          timing.finish();
        }
      }
    }
  });
  let initialClient;
  async function prepareStore() {
    const adminDone = timing.start('adminMs');
    initialClient = batch(demo || sharing ? 'before-seed' : 'manual');
    adminDone();
    if (demo) {
      const seedDone = timing.start('seedMs');
      const { seedDemo } = await import('../../backend/scripts/demo/domain.mjs');
      const { loadBrowserDemoSeed } = await import('./demo-seed.mjs');
      const { configuration } = await import('../../../examples/demo-10-2026/runtime.mjs');
      const directory=path.join(root,'demo');fs.mkdirSync(directory,{mode:0o700});fs.mkdirSync(path.join(directory,'exports'),{mode:0o700});
      await seedDemo({
        configuration: configuration(root),
        directory,
        seed: await loadBrowserDemoSeed({ sample: demoSample }),
        storeId: 'b'.repeat(32),
        installationId: 'a'.repeat(32),
      });
      seedDone();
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
  if (model) {
    const modelDone = timing.start('modelMs');
    const { fixture } = await import(
      '../../backend/test/local-model/fixtures/session-fixture.mjs'
    );
    peer = await fixture({
      after: (cleanup) => {
        peerCleanup = cleanup;
      },
    });
    uiEnv.LOCAL_MODEL_SESSION_ROOT = peer.config.root;
    uiEnv.LOCAL_MODEL_PORT = String(peer.config.port);
    modelDone();
  }
  if (healthDemo) uiEnv.NODE_OPTIONS += ` --require=${path.join(import.meta.dirname, 'demo-health-preload.cjs')}`;
  if (sharing) uiEnv.NODE_OPTIONS += ` --require=${path.join(import.meta.dirname, 'sharing-preload.cjs')}`;
  if (timed) uiEnv.LOCAL_UI_TEST_TIMING = '1';
  const uiReadyDone = timing.start('uiReadyMs');
  const launched = spawn(
    process.execPath,
    [
      '--no-global-search-paths',
      path.join(import.meta.dirname, 'fixture-ui.mjs'),
      model ? 'serve-model' : 'serve',
      '--unlock-dir',
      exportRoot,
      '--port',
      '0',
      '--mcp-port',
      '0',
    ],
    { cwd: root, env: uiEnv, stdio: [
      'pipe', 'pipe', 'pipe', 'pipe', ...(timed ? ['pipe'] : []), ...(sharing ? ['ipc'] : []),
    ] },
  );
  // Resource exhaustion can fail before Node creates any stdio pipes.
  if (!launched.pid) {
    const [error] = await once(launched, 'error');
    throw new Error('Local UI spawn failed: ' + error.code);
  }
  child = launched;
  if (timed) {
    // Separate from readiness, unlock, captured stderr and sharing IPC.
    let record = '';
    child.stdio[4].on('error', () => {}).on('data', chunk => {
      if (record.length <= 512) record += chunk;
    }).once('end', () => timing.recordStartup(record));
  }
  closed = new Promise(resolve => child.once('close', resolve));
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  async function stopServer() {
    child.stdio[3].destroy();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    let timer;
    try {
      await Promise.race([
        closed,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Local UI shutdown deadline')), 12000);
        }),
      ]);
    } catch (error) {
      child.kill('SIGKILL');
      await closed;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  const { ready: uiReady } = await prepareUi(child, prepareStore, () => stderr);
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
  }, stopServer);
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
    child,
    database,
    graphql,
    stdout: () => stdout,
    stderr: () => stderr,
    outbound,
    errors,
    policyViolations,
  };
}
