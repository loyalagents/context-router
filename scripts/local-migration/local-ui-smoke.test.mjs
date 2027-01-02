import test from 'node:test';
import assert from 'node:assert/strict';
import { assertLocalUiSmokeSuccessResources } from './local-ui-lifecycle.mjs';
import { localUiLifecycleResources } from './fixtures/local-ui-lifecycle.mjs';
import { localUiBrowserPrerequisite } from './local-ui-browser.mjs';
import {
  createLocalUiBrowserEnvironment,
  startBrowserConnection,
  cleanupLocalUiBrowserResources,
} from './local-ui-smoke.mjs';
import {
  createGatedNodeChild,
  activateJournaledNodeChild,
  terminateAndReapJournaledNodeChild,
} from './local-identity-smoke.mjs';

test('Chromium connects early but navigation waits for both CDP and the server checks', async () => {
  for (const readyFirst of [true, false]) {
    const events = [];
    const gate = Promise.withResolvers();
    const connection = startBrowserConnection({
      connect: async () => { events.push('launch'); await gate.promise; return { launchMs: 5, cdpMs: 2 }; },
      verify: async input => events.push(input),
      cleanup: async () => events.push('cleanup'),
      begin: () => ({
        detail({ launchMs, cdpMs, waitMs }) { assert.equal(launchMs + cdpMs, 7); assert.ok(waitMs >= 0); },
        execution() { events.push('execute'); }, finish() { events.push('finish'); },
      }),
    });
    if (readyFirst) gate.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events, ['launch']);
    const checked = connection.verify('navigate');
    if (!readyFirst) {
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(events, ['launch']);
      gate.resolve();
    }
    await checked;
    await assert.rejects(connection.verify('again'), /claimed/);
    await connection.dispose();
    assert.deepEqual(events, ['launch', 'execute', 'navigate', 'cleanup', 'finish']);
  }
});

test('unclaimed Chromium is drained on server failure and startup or navigation errors still clean up once', async () => {
  for (const failure of ['server', 'connect', 'navigate', 'cleanup']) {
    const gate = Promise.withResolvers();
    let cleaned = 0;
    const connection = startBrowserConnection({
      connect: () => gate.promise,
      verify: async () => { assert.equal(failure, 'navigate'); throw new Error('navigate'); },
      cleanup: async () => { cleaned++; if (failure === 'cleanup') throw new Error('cleanup'); },
    });
    if (failure === 'connect') gate.reject(new Error('connect'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cleaned, 0);
    const result = ['server', 'cleanup'].includes(failure) ? connection.dispose() : connection.verify();
    await Promise.resolve();
    if (failure !== 'connect') assert.equal(cleaned, 0);
    gate.resolve({});
    if (failure === 'server') await result;
    else await assert.rejects(result, new RegExp(failure));
    await connection.dispose();
    assert.equal(cleaned, 1);
  }
});

test('UI smoke deadlines name only fixed stages without leaking supplied data', async () => {
  const { withLocalUiSmokeDeadline } = await import('./local-ui-smoke.mjs');
  assert.equal(
    await withLocalUiSmokeDeadline(Promise.resolve('done'), 100, 'browser-ready'),
    'done',
  );
  const failure = new Error('underlying operation');
  await assert.rejects(
    withLocalUiSmokeDeadline(Promise.reject(failure), 100, 'browser-ready'),
    (error) => error === failure,
  );
  for (const stage of [
    'raw-protocol', 'browser-ready', 'websocket-control', 'context-close',
    'browser-disconnect', 'browser-exit', 'browser-group-exit',
    'cleanup-browser-disconnect', 'synthetic-private-canary',
    { toString: () => 'synthetic-private-canary' },
  ]) {
    const expected =
      typeof stage === 'string' && stage !== 'synthetic-private-canary'
        ? stage : 'operation';
    await assert.rejects(
      withLocalUiSmokeDeadline(new Promise(() => {}), 1, stage),
      { message: `Local UI smoke deadline: ${expected}` },
    );
  }
});

test(
  'browser startup failures emit only fixed diagnostics and reap their owned process group',
  { timeout: 30000 },
  async () => {
    const { mkdtemp, writeFile, mkdir, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const path = await import('node:path');
    const root = await mkdtemp(path.join(tmpdir(), 'ui-browser-failure-'));
    const canary = 'synthetic-browser-stderr-private-canary';
    try {
      for (const [reason, source] of [
        [
          'socket-path',
          `process.stderr.write('${canary}'.repeat(1000)); process.stderr.write('Socket path too'); setTimeout(() => { process.stderr.write(' long: ${canary}'); process.exitCode = 23; }, 20);`,
        ],
        ['exit', `process.stderr.write('${canary}'); process.exitCode = 23;`],
        ['signal', `process.kill(process.pid, 'SIGTERM');`],
        ['spawn', null],
        ['deadline', `setInterval(() => {}, 1000);`],
      ]) {
        const profile = path.join(root, reason);
        await mkdir(profile, { mode: 0o700 });
        const executable = path.join(profile, 'browser');
        if (source !== null)
          await writeFile(executable, `#!${process.execPath}\n${source}\n`, {
            mode: 0o700,
          });
        const handle = createGatedNodeChild({
          entrypoint: path.join(
            import.meta.dirname,
            'fixtures/local-ui-smoke/browser.cjs',
          ),
          operation: 'browser',
          cwd: root,
          env: {
            PATH: process.env.PATH,
            HOME: root,
            TMPDIR: root,
            LOCAL_UI_BROWSER_PROFILE: profile,
            LOCAL_UI_BROWSER_EXECUTABLE: executable,
          },
        });
        try {
          await activateJournaledNodeChild({
            handle,
            journal: { acquired: async () => {} },
            resourceId: 'browser',
            identity: {},
          });
          const result = await handle.result;
          assert.equal(result.code, 70);
          assert.deepEqual(handle.output(), {
            stdout: '',
            stderr: `local-ui-browser-startup:${reason}\n`,
            overflow: false,
          });
        } finally {
          assert.deepEqual(
            await terminateAndReapJournaledNodeChild(handle, 'browser fixture'),
            [],
          );
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test('browser launch uses a mock keychain and keeps caches inside the owned profile', async () => {
  const { mkdtemp, writeFile, mkdir, readdir, readFile, stat, rm } =
    await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { removeMcpSmokeStateAfterCleanup } = await import(
    './local-mcp-smoke.mjs'
  );
  const root = await mkdtemp(path.join(tmpdir(), 'ui-browser-home-'));
  const home = path.join(root, 'application-home');
  const profile = path.join(root, 'profile');
  const temporaryDirectory = path.join(root, 'tmp');
  let reaped = false;
  try {
    for (const directory of [home, profile, temporaryDirectory])
      await mkdir(directory, { mode: 0o700 });
    const executable = path.join(root, 'browser');
    await writeFile(
      executable,
      `#!${process.execPath}\n` +
        `const fs = require('node:fs'), path = require('node:path');\n` +
        `const cache = path.join(process.env.HOME, '.cache');\n` +
        `fs.mkdirSync(cache); fs.chmodSync(cache, 0o755);\n` +
        `fs.writeFileSync(path.join(cache, 'entry'), 'synthetic browser cache');\n` +
        `fs.chmodSync(path.join(cache, 'entry'), 0o644);\n` +
        `fs.writeFileSync(${JSON.stringify(path.join(profile, 'environment.json'))}, JSON.stringify({ home: process.env.HOME, temporaryDirectory: process.env.TMPDIR }));\n` +
        `fs.writeFileSync(${JSON.stringify(path.join(profile, 'arguments.json'))}, JSON.stringify(process.argv.slice(2)));\n` +
        `process.exitCode = 23;\n`,
      { mode: 0o700 },
    );
    const handle = createGatedNodeChild({
      entrypoint: path.join(
        import.meta.dirname,
        'fixtures/local-ui-smoke/browser.cjs',
      ),
      operation: 'browser',
      cwd: root,
      env: createLocalUiBrowserEnvironment(
        { home, temporaryDirectory, environment: { PATH: process.env.PATH } },
        profile,
        executable,
      ),
    });
    try {
      await activateJournaledNodeChild({
        handle,
        journal: { acquired: async () => {} },
        resourceId: 'browser',
        identity: {},
      });
      assert.equal((await handle.result).code, 70);
      assert.deepEqual(handle.output(), {
        stdout: '',
        stderr: 'local-ui-browser-startup:exit\n',
        overflow: false,
      });
    } finally {
      const errors = await terminateAndReapJournaledNodeChild(
        handle,
        'browser home fixture',
      );
      reaped = errors.length === 0;
      assert.deepEqual(errors, []);
    }
    assert.deepEqual(await readdir(home), []);
    const args = JSON.parse(
      await readFile(path.join(profile, 'arguments.json'), 'utf8'),
    );
    assert.ok(args.includes('--use-mock-keychain'));
    assert.ok(args.includes('--password-store=basic'));
    assert.ok(args.includes(`--user-data-dir=${profile}`));
    assert.deepEqual(
      JSON.parse(
        await readFile(path.join(profile, 'environment.json'), 'utf8'),
      ),
      { home: profile, temporaryDirectory },
    );
    assert.equal((await stat(profile)).mode & 0o777, 0o700);
    assert.equal(
      (await stat(path.join(profile, '.cache'))).mode & 0o777,
      0o755,
    );
    const cleanup = [];
    await removeMcpSmokeStateAfterCleanup({
      root: profile,
      created: true,
      cleanup,
      cleanupExtension: async () => assert.equal(reaped, true),
    });
    assert.deepEqual(cleanup, []);
    await assert.rejects(stat(profile), { code: 'ENOENT' });
    assert.deepEqual(await readdir(home), []);
  } finally {
    if (reaped) await rm(root, { recursive: true, force: true });
  }
});

test('UI lifecycle requires Chromium authentication and semantic proofs in both owned generations', () => {
  const state = { resources: localUiLifecycleResources('/owned') };
  assertLocalUiSmokeSuccessResources(state, 'fixture');
  for (const mutate of [
    (s) => s.resources.pop(),
    (s) => s.resources.push(s.resources[0]),
    ...[
      'authenticated',
      'authoritySeparated',
      'sharedState',
      'smartSearch',
      'rawProtocolsClosed',
      'pageRequestsConfined',
      'nonceCsp',
      'groupGone',
      'temporaryDirectoryRemoved',
    ].map((key) => (s) => {
      s.resources.find((r) => r.id === 'local-ui-browser-1').identity[key] =
        false;
    }),
    (s) => {
      s.resources.find(
        (r) => r.id === 'local-ui-browser-2',
      ).identity.restartSessionRejected = false;
    },
    (s) => {
      s.resources.find(
        (r) => r.id === 'local-ui-browser-1',
      ).identity.historyClear = false;
    },
    (s) => {
      s.resources
        .find((r) => r.id === 'local-ui-server-1')
        .identity.listeners.pop();
    },
    (s) => {
      s.resources.find(
        (r) => r.id === 'local-ui-server-1',
      ).identity.listeners[1].closed = false;
    },
    (s) => {
      s.resources.find((r) => r.id === 'local-ui-browser-1').cleanup.status =
        'failed';
    },
    (s) => {
      s.resources.find((r) => r.id === 'local-ui-browser-1').identity.version =
        'system';
    },
    (s) => {
      s.resources.find((r) => r.id === 'local-ui-browser-1').recovery
        .processGroupId++;
    },
    ...['relative/1', '/owned/2', '/owned/../tmp/1'].map(
      (temporaryDirectory) => (s) => {
        s.resources.find(
          (r) => r.id === 'local-ui-browser-1',
        ).identity.temporaryDirectory = temporaryDirectory;
      },
    ),
  ]) {
    const copy = structuredClone(state);
    mutate(copy);
    assert.throws(() => assertLocalUiSmokeSuccessResources(copy, 'fixture'));
  }
});

test('browser temporary cleanup removes a leftover socket only after reaping and retains uncertain ownership', async () => {
  const { mkdtemp, mkdir, lstat, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { spawn } = await import('node:child_process');
  const root = await mkdtemp(path.join(tmpdir(), 'ui-tmp-'));
  const temporaryDirectory = path.join(root, '1');
  await mkdir(temporaryDirectory, { mode: 0o700 });
  const socket = path.join(temporaryDirectory, 'socket');
  const child = spawn(
    process.execPath,
    [
      '-e',
      `require('node:net').createServer().listen(process.argv[1], () => process.exit(0))`,
      socket,
    ],
    { stdio: 'ignore' },
  );
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error('Socket fixture failed')),
    );
  });
  try {
    assert.equal((await lstat(socket)).isSocket(), true);
    const resource = {
      handle: {},
      reaped: false,
      temporaryDirectory,
      temporaryCreated: true,
    };
    let removalAttempted = false;
    await assert.rejects(
      cleanupLocalUiBrowserResources(resource, {
        terminate: async () => [new Error('unreaped')],
        remove: async () => {
          removalAttempted = true;
        },
      }),
      /Browser cleanup failed/,
    );
    assert.equal(removalAttempted, false);
    assert.equal((await lstat(socket)).isSocket(), true);
    await assert.rejects(
      cleanupLocalUiBrowserResources(
        { ...resource, reaped: true },
        {
          remove: async () => {
            throw new Error('removal failed');
          },
        },
      ),
      /removal failed/,
    );
    assert.equal((await lstat(socket)).isSocket(), true);
    await assert.rejects(
      cleanupLocalUiBrowserResources({
        ...resource,
        reaped: true,
        temporaryCreated: false,
      }),
      /ownership not established/,
    );
    assert.equal((await lstat(socket)).isSocket(), true);
    await assert.rejects(
      cleanupLocalUiBrowserResources({
        ...resource,
        reaped: true,
        retain: true,
      }),
      /journal failed/,
    );
    assert.equal((await lstat(socket)).isSocket(), true);
    let groupGone = false;
    await cleanupLocalUiBrowserResources(resource, {
      terminate: async () => {
        groupGone = true;
        return [];
      },
      remove: async (...args) => {
        assert.equal(groupGone, true);
        await rm(...args);
      },
    });
    await assert.rejects(lstat(temporaryDirectory), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('restart refuses a browser symlink that escapes the private install before running it', async t => {
  const { mkdtemp, symlink, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const root = await mkdtemp(path.join(tmpdir(), 'restart-browser-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const executable = path.join(root, 'chromium');
  await symlink(process.execPath, executable);
  assert.throws(() => localUiBrowserPrerequisite(process.cwd(), {
    LOCAL_UI_BROWSER_EXECUTABLE: executable,
  }, root), /private installation/);
});

test('missing Chromium fails as an explicit prerequisite, without installation fallback', () => {
  assert.throws(
    () =>
      localUiBrowserPrerequisite(process.cwd(), {
        LOCAL_UI_BROWSER_EXECUTABLE: '/missing/pinned-chromium',
      }),
    /Pinned Chromium prerequisite missing/,
  );
  assert.throws(
    () =>
      localUiBrowserPrerequisite(process.cwd(), {
        LOCAL_UI_BROWSER_EXECUTABLE: 'relative',
      }),
    /must be absolute/,
  );
});

test('unreaped browser cleanup retains its private root even when other smoke owners have exited', async () => {
  const { mkdtemp, writeFile, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { removeMcpSmokeStateAfterCleanup } = await import(
    './local-mcp-smoke.mjs'
  );
  const root = await mkdtemp(path.join(tmpdir(), 'ui-cleanup-retention-'));
  const cleanup = [];
  try {
    await writeFile(path.join(root, 'profile'), 'owned browser profile');
    await removeMcpSmokeStateAfterCleanup({
      root,
      created: true,
      cleanup,
      cleanupExtension: async () => {
        throw new Error('browser group still live');
      },
    });
    assert.equal(cleanup.length, 1);
    assert.equal(
      await readFile(path.join(root, 'profile'), 'utf8'),
      'owned browser profile',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('both enclosing smoke cleanups preserve recovery state until every local UI owner settles', async () => {
  const { mkdtemp, mkdir, writeFile, readFile, rm } = await import(
    'node:fs/promises'
  );
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { createPackagingPrivateRoot, removePackagingPrivateRootAfterCleanup } =
    await import('./packaging-smoke.mjs');
  const { removeRestartSmokeSecretsAfterCleanup } = await import(
    './restart-smoke.mjs'
  );
  const parent = await mkdtemp(path.join(tmpdir(), 'ui-parent-retention-'));
  try {
    for (const kind of ['packaging', 'restart']) {
      const ownership =
        kind === 'packaging'
          ? await createPackagingPrivateRoot(
              path.join(parent, 'packaging-'),
              () => {},
            )
          : null;
      const root = ownership?.directory ?? path.join(parent, 'restart');
      await mkdir(path.join(root, 'local-ui/browser-profile'), {
        recursive: true,
      });
      const profile = path.join(root, 'local-ui/browser-profile/recovery');
      await writeFile(profile, 'retained private state');
      const remove = (state) =>
        kind === 'packaging'
          ? removePackagingPrivateRootAfterCleanup(ownership, state)
          : removeRestartSmokeSecretsAfterCleanup(root, state);
      for (const cleanup of [
        undefined,
        { status: 'pending' },
        { status: 'failed' },
      ]) {
        await assert.rejects(
          remove({
            resources: [
              {
                id: 'local-ui-browser-1',
                type: 'local-ui-browser-process',
                owned: true,
                cleanup,
              },
            ],
          }),
          /retain/i,
        );
        assert.equal(await readFile(profile, 'utf8'), 'retained private state');
      }
      await assert.rejects(
        remove({
          resources: [
            {
              id: 'local-ui-state',
              type: 'local-ui-private-state',
              owned: true,
              cleanup: { status: 'failed' },
            },
          ],
        }),
        /retain/i,
      );
      assert.equal(await readFile(profile, 'utf8'), 'retained private state');
      await remove({
        resources: [
          {
            id: 'local-ui-browser-1',
            type: 'local-ui-browser-process',
            owned: true,
            cleanup: { status: 'exited' },
          },
        ],
      });
      await assert.rejects(readFile(profile), { code: 'ENOENT' });
    }
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
