import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Node's test runner gives each file its own process. Only the synthetic
// CLI and UI children share compiled code, never a parent-supplied cache.
export function fixtureCacheEnv(after, env = process.env, argv = process.execArgv) {
  if (env.NODE_V8_COVERAGE || env.NODE_DISABLE_COMPILE_CACHE ||
      argv.includes('--experimental-test-coverage') || env.NODE_OPTIONS?.includes('--experimental-test-coverage')) {
    return {};
  }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-ui-compile-'));
  after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { NODE_COMPILE_CACHE: directory };
}

// Register both failures immediately. If readiness rejects first, teardown
// still owns the pending launch and must close even a late browser.
export function startBrowser(uiReady, launch, stopServer) {
  const launching = Promise.resolve().then(launch);
  return {
    ready: Promise.all([uiReady, launching]),
    async close() {
      const browser = await launching.catch(() => undefined);
      try {
        await browser?.close();
      } finally {
        await stopServer();
      }
    },
  };
}
