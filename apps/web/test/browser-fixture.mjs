import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { after } from 'node:test';
import { fixtureCacheEnv, startBrowser } from './browser-processes.mjs';
import { chromium } from 'playwright';
import { createFixtureTiming } from './fixture-timing.mjs';

const webRoot = path.resolve(import.meta.dirname, '..');
const cacheEnv = fixtureCacheEnv(after);

export async function browserFixture(t, { model = false, demo = false, healthDemo = false, demoSample = 'full' } = {}) {
  if (healthDemo && !demo) throw new Error('Health fixture requires the demo seed');
  if (demoSample !== 'full' && (!demo || model || healthDemo)) throw new Error('Compact seed is only for basic demo UI fixtures');
  const timing = createFixtureTiming({
    enabled: process.env.LOCAL_UI_TEST_TIMING === '1', model, demo,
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
  const cli = (file, ...args) => {
    const result = spawnSync(
      process.execPath,
      [
        '--no-global-search-paths',
        path.resolve(webRoot, '../backend/dist', file),
        ...args,
      ],
      { env, cwd: root, encoding: 'utf8', timeout: 15000 },
    );
    assert.equal(result.status, 0, result.stderr);
    return result;
  };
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
      await session?.close();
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
  cli('local-identity.js', 'initialize');
  cli('local-mcp.js', 'upgrade');
  if (demo) {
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
  }
  // Return only immutable setup identity. Read live policy, names and revocation via list.
  function provision(label, output) {
    const { stdout } = cli('local-mcp.js', 'provision', '--label', label, '--out', output);
    const { type, version, operation, result } = JSON.parse(stdout);
    assert.equal(type, 'context-router.local-mcp.admin');
    assert.equal(version, 1);
    assert.equal(operation, 'provision');
    assert.ok(typeof result.id === 'string' && result.id.length > 0);
    assert.equal(result.label, label);
    return { id: result.id, label: result.label };
  }
  const initialClient = provision('synthetic-browser-peer', path.join(root, 'mcp.token'));
  if (model) {
    const { fixture } = await import(
      '../../backend/test/local-model/fixtures/session-fixture.mjs'
    );
    peer = await fixture({
      after: (cleanup) => {
        peerCleanup = cleanup;
      },
    });
    env.LOCAL_MODEL_SESSION_ROOT = peer.config.root;
    env.LOCAL_MODEL_PORT = String(peer.config.port);
  }
  if (healthDemo) env.NODE_OPTIONS += ` --require=${path.join(import.meta.dirname, 'demo-health-preload.cjs')}`;
  child = spawn(
    process.execPath,
    [
      '--no-global-search-paths',
      path.join(webRoot, 'local-ui.mjs'),
      model ? 'serve-model' : 'serve',
      '--unlock-dir',
      exportRoot,
      '--port',
      '0',
      '--mcp-port',
      '0',
    ],
    { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  closed = once(child, 'close');
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  async function stopServer() {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      let timer;
      try {
        await Promise.race([
          closed,
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(new Error('Local UI shutdown deadline')),
              12000,
            );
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
  }
  let timer, tick;
  const uiReady = Promise.race([
    new Promise((resolve, reject) => {
      tick = setInterval(() => {
        const line = stdout
          .split('\n')
          .find((line) =>
            line.startsWith('{"type":"context-router.local-ui.ready"'),
          );
        if (line) resolve(JSON.parse(line));
      }, 25);
      timer = setTimeout(
        () => reject(new Error('Local UI readiness timed out: ' + stderr)),
        20000,
      );
    }),
    closed.then(([code]) => {
      throw new Error('Local UI exited before ready: ' + code + ' ' + stderr);
    }),
  ]).finally(() => {
    clearTimeout(timer);
    clearInterval(tick);
  });
  session = startBrowser(uiReady, () => chromium.launch({
    headless: true,
    ...(process.env.LOCAL_UI_BROWSER_EXECUTABLE
      ? { executablePath: process.env.LOCAL_UI_BROWSER_EXECUTABLE }
      : {}),
  }), stopServer);
  const [ready, browser] = await session.ready;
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
