// Ubuntu Product CI. The outer GNU timeout bounds this entire process group.
import { spawn } from 'node:child_process';
import { lstatSync, mkdirSync, writeSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const web = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const playwright = web.resolve('playwright/package.json');
const core = createRequire(playwright).resolve('playwright-core/package.json');
const { browsers } = web(path.join(path.dirname(core), 'browsers.json'));

export async function installChromium(mode, directory, signal, {
  cli = path.join(path.dirname(playwright), 'cli.js'),
  write = line => writeSync(process.stdout.fd, line),
} = {}) {
  if (!['smoke', 'web'].includes(mode) || !path.isAbsolute(directory)) throw new Error('Invalid Chromium setup');
  signal.throwIfAborted();
  // Playwright trusts recent validation markers. Never inherit one from an
  // earlier invocation or a shared cache.
  mkdirSync(directory, { mode: 0o700 });
  const start = performance.now();
  const install = mode === 'smoke' ? ['install', '--no-shell', 'chromium'] : ['install', 'chromium'];
  function run(args, prefetch = false) {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const before = performance.now();
      const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: directory,
        PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS: prefetch ? '1' : '0' };
      const child = spawn(process.execPath, [cli, ...args], { env, stdio: 'inherit' });
      const stop = () => child.kill('SIGTERM');
      signal.addEventListener('abort', stop, { once: true });
      let failure;
      child.on('error', error => { failure = error; });
      child.once('close', (code, killed) => {
        signal.removeEventListener('abort', stop);
        if (signal.aborted) reject(signal.reason);
        else if (failure || code !== 0) reject(failure ?? new Error('Playwright ' + args[0] + ' failed: ' + (killed ?? code)));
        else resolve(Math.round(performance.now() - before));
      });
    });
  }

  // Only prefetch defers validation. The real install reuses the downloads
  // and validates the completed APT installation before consumers may run.
  const [deps, download] = await Promise.allSettled([run(['install-deps', 'chromium']), run(install, true)]);
  signal.throwIfAborted();
  if (deps.status === 'rejected') throw deps.reason;
  if (download.status === 'rejected') throw download.reason;
  const validationMs = await run(install);
  // The pinned CLI can print a host validation warning and still return zero.
  for (const name of mode === 'smoke' ? ['chromium'] : ['chromium', 'chromium-headless-shell']) {
    const { revision } = browsers.find(browser => browser.name === name);
    const root = path.join(directory, name.replaceAll('-', '_') + '-' + revision);
    if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory() ||
        !lstatSync(path.join(root, 'DEPENDENCIES_VALIDATED'), { throwIfNoEntry: false })?.isFile()) {
      throw new Error('Missing Playwright host validation for ' + name);
    }
  }
  const wallMs = Math.round(performance.now() - start);
  try {
    write(`chromium-install: depsMs=${deps.value} downloadMs=${download.value} validationMs=${validationMs} wallMs=${wallMs}\n`);
  } catch { /* Timing output is optional. */ }
}

if (import.meta.main) {
  const controller = new AbortController();
  for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => controller.abort());
  await installChromium(process.argv[2], process.env.PLAYWRIGHT_BROWSERS_PATH, controller.signal);
}
