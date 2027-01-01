// Test-only process ownership. A spare has its own private root and a closed
// store gate. It never receives another test's credentials or browser.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { prepareUi } from './browser-processes.mjs';

export function prestartSlot(create) {
  let spare;
  return {
    fill(...args) { spare ??= create(...args); },
    take() {
      const next = spare;
      spare = undefined;
      return next;
    },
    async close() { await spare?.dispose(); },
  };
}

// A filtered run may skip either side of a handoff. Never give a prepared
// demo import to a different fixture, even if its test runs next.
export function demoSeedSlot(enabled, sample, create, { model = false, healthDemo = false } = {}) {
  const slot = prestartSlot(create);
  return {
    fill() { if (enabled) slot.fill(); },
    take(options) {
      if (options.demo && !options.sharing && options.demoSample === sample &&
          !!options.model === model && !!options.healthDemo === healthDemo) return slot.take();
    },
    close: slot.close,
  };
}

// A model launch needs its own synthetic TLS peer before the UI can start.
// Transfer both to the claiming test, or drain both at file teardown.
export function modelUiSlot(enabled, createPeer, createSpare) {
  async function prepare() {
    let peerCleanup;
    try {
      const start = performance.now();
      const peer = await createPeer({ after(cleanup) { peerCleanup = cleanup; } });
      const modelMs = Math.round(performance.now() - start);
      const spare = createSpare(peer);
      return {
        ...spare, peer, peerCleanup, modelMs,
        async dispose() {
          try { await spare.dispose(); }
          finally { await peerCleanup(); }
        },
      };
    } catch (error) {
      await peerCleanup?.();
      throw error;
    }
  }
  const slot = prestartSlot(() => {
    const ready = prepare();
    ready.catch(() => {});
    return { ready, async dispose() { await (await ready).dispose(); } };
  });
  return {
    fill() { if (enabled) slot.fill(); },
    take({ model, demo, sharing }) {
      if (model && !demo && !sharing) return slot.take()?.ready;
    },
    close: slot.close,
  };
}

// A slot owns the workspace until take(). Observe early errors immediately,
// but always propagate them to the claimant or to suite teardown.
export function prepareSpareStore(workspace, prepare, remove) {
  const ready = Promise.resolve().then(() => prepare(workspace));
  ready.catch(() => {});
  return {
    workspace, ready,
    async dispose() {
      try { await ready; }
      finally { remove(workspace.root); }
    },
  };
}

export function spareUi(workspace, launch, remove, prepare) {
  const launched = performance.now();
  let server;
  try { server = launch(workspace); }
  catch (error) { remove(workspace.root); throw error; }
  const admin = prepare && prepareSpareStore(workspace, prepare, remove);
  return {
    workspace, server, launched, admin,
    async dispose() {
      try { await server.stop(); }
      finally {
        if (admin) await admin.dispose();
        else remove(workspace.root);
      }
    },
  };
}

export function launchUiServer({ root, exportRoot }, env, { model = false, sharing = false, timed }) {
  const child = spawn(process.execPath, [
    '--no-global-search-paths', path.join(import.meta.dirname, 'fixture-ui.mjs'),
    model ? 'serve-model' : 'serve', '--unlock-dir', exportRoot, '--port', '0', '--mcp-port', '0',
  ], {
    cwd: root,
    env: timed ? { ...env, LOCAL_UI_TEST_TIMING: '1' } : env,
    stdio: ['pipe', 'pipe', 'pipe', 'pipe', ...(timed ? ['pipe'] : []), ...(sharing ? ['ipc'] : [])],
  });
  return ownUiServer(child, timed);
}

export function ownUiServer(child, timed) {
  let stdout = '', stderr = '', startup = '';
  let claimed = false, stopping = false, failure;
  const gate = child.stdio?.[3];
  function failed(message) {
    if (!claimed && !stopping) failure ??= new Error(message);
  }
  child.once('error', () => failed('Local UI spawn failed'));
  const closed = new Promise(resolve => child.once('close', () => {
    failed('Local UI exited before claim');
    resolve();
  }));
  gate?.once('error', () => failed('Local UI setup pipe failed'));
  child.stdout?.on('data', chunk => { stdout += chunk; });
  child.stderr?.on('data', chunk => { stderr += chunk; });
  if (timed && child.pid) {
    child.stdio[4].on('error', () => {}).on('data', chunk => {
      if (startup.length <= 512) startup += chunk;
    });
  }

  function check() {
    if (!child.pid) throw new Error('Local UI spawn failed');
    if (failure) throw failure;
    if (stdout.includes('context-router.local-ui.ready')) throw new Error('Local UI ready before claim');
  }
  return {
    child,
    stdout: () => stdout,
    stderr: () => stderr,
    startup: () => startup,
    claim(prepare) {
      assert.ok(!claimed, 'Local UI already claimed');
      check();
      claimed = true;
      return prepareUi(child, prepare, () => stderr);
    },
    async stop() {
      stopping = true;
      gate?.destroy();
      if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      let timer;
      try {
        await Promise.race([
          closed,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('Local UI shutdown deadline')), 12000);
          }),
        ]);
      } catch (error) {
        if (child.pid) child.kill('SIGKILL');
        await closed;
        throw error;
      } finally {
        clearTimeout(timer);
      }
      assert.equal(stderr.includes('LOCAL_UI_TEST_FORBIDDEN_EGRESS'), false, 'backend attempted external egress');
      if (!claimed) check();
    },
  };
}
