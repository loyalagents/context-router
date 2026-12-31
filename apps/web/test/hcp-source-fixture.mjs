import { once } from 'node:events';
import net from 'node:net';
import { Worker } from 'node:worker_threads';

const phases = new Set(['initialize', 'initialize-ahead', 'claim', 'serve', 'browser-open',
  'trusted-close', 'cli-ready', 'cli-exit', 'teardown']);

export function sourcePhase(phase, enabled = process.env.LOCAL_UI_TEST_TIMING === '1', report = console.log) {
  if (!enabled || !phases.has(phase)) return () => {};
  const start = performance.now();
  return () => {
    try {
      report(JSON.stringify({ type: 'context-router.hcp-source-timing', version: 1,
        phase, elapsedMs: Math.round(performance.now() - start) }));
    } catch { /* Diagnostics never change the result. */ }
  };
}

// Certificate generation and store creation block the event loop. Keep them
// off the active browser's thread and join the worker before transferring ownership.
export async function initializeAhead(sandbox, port, launch = options =>
  new Worker(new URL('./hcp-source-prepare.mjs', import.meta.url), options), timeout = 30_000) {
  const worker = launch({ workerData: { sandbox, port }, execArgv: [],
    env: { PATH: process.env.PATH, HOME: sandbox } });
  let ready = false, failure;
  worker.on('message', message => { ready = message === 'ready'; });
  worker.on('error', error => { failure ??= error; });
  const exited = new Promise(resolve => worker.once('exit', resolve));
  const timer = setTimeout(() => {
    failure ??= new Error('Source fixture initialization timed out');
    void worker.terminate();
  }, timeout);
  const code = await exited;
  clearTimeout(timer);
  if (failure) throw failure;
  if (code !== 0 || !ready) throw new Error('Source fixture worker exited before successful initialization');
}

// The issuer includes the port. Keep it reserved from before initialization
// until the provider can bind, including while a finished spare is unclaimed.
export function prepareSource(sandbox, initialize, remove, { ahead = false, phase = sourcePhase } = {}) {
  const probe = net.createServer(socket => socket.destroy());
  async function release() {
    if (probe.listening) await new Promise((resolve, reject) =>
      probe.close(error => error ? reject(error) : resolve()));
  }
  const ready = (async () => {
    const done = phase(ahead ? 'initialize-ahead' : 'initialize');
    try {
      probe.listen(0, '127.0.0.1');
      await once(probe, 'listening');
      await initialize(sandbox, probe.address().port);
    } catch (error) {
      await release();
      throw error;
    } finally { done(); }
  })();
  ready.catch(() => {});
  return {
    sandbox,
    async claim() {
      const done = ahead ? phase('claim') : () => {};
      try { await ready; await release(); }
      finally { done(); }
    },
    async dispose() {
      try { await ready; }
      finally { await release(); remove(sandbox); }
    },
  };
}
