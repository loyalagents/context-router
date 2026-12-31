// Ubuntu Product CI. The outer GNU timeout bounds this entire process group.
import { spawn } from 'node:child_process';
import { lstatSync, mkdirSync, renameSync, writeSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { cpuSample, contentionTimings } from './build-diagnostics.mjs';

const web = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const playwright = web.resolve('playwright/package.json');
const core = createRequire(playwright).resolve('playwright-core/package.json');
const { browsers } = web(path.join(path.dirname(core), 'browsers.json'));

function boundedLines(observe) {
  let pending = '', overflow = false;
  return function consume(chunk) {
    const parts = chunk.toString().split(/[\r\n]/);
    for (const [i, part] of parts.entries()) {
      if (pending.length + part.length > 512) overflow = true;
      if (!overflow) pending += part;
      if (i === parts.length - 1) break;
      if (!overflow) observe(pending);
      pending = '';
      overflow = false;
    }
  };
}

// Playwright emits one start per attempt. Match only the pinned titles, never
// forward URLs or paths, and close unfinished spans at each CLI process exit.
export function artifactTimings(now = () => performance.now()) {
  const titles = ['ffmpeg', 'chromium', 'chromium-headless-shell'].map(name => {
    const { title, browserVersion, revision } = browsers.find(browser => browser.name === name);
    const label = name === 'ffmpeg' ? 'FFmpeg' : title + ' ' + browserVersion;
    return { name, text: `${label} (playwright ${name} v${revision})` };
  });
  const samples = new Map();
  let current;
  function stop(status) {
    if (!current) return;
    current.elapsed += now() - current.start;
    current.status = status;
    current = undefined;
  }
  const consume = boundedLines(raw => {
    const line = stripVTControlCharacters(raw);
    for (const { name, text } of titles) {
      if (line.startsWith('Downloading ' + text + ' from ')) {
        stop('incomplete');
        if (!samples.has(name)) samples.set(name, { name, attempts: 0, elapsed: 0 });
        current = samples.get(name);
        current.start = now();
        current.attempts++;
      } else if (current?.name === name && line.startsWith(text + ' downloaded to ')) {
        stop('downloaded');
      }
    }
  });
  return {
    consume,
    finish() { consume('\n'); stop('incomplete'); },
    report() {
      return [...samples.values()].map(({ name, elapsed, attempts, status }) =>
        `chromium-artifact: name=${name} elapsedMs=${Math.round(elapsed)} attempts=${attempts} retries=${attempts - 1} status=${status}\n`);
    },
  };
}

// Observe the pinned CLI without supplying an alternative package list or
// running APT twice. Keep only bounded numeric data and known mirror names.
export function aptTimings(now = () => performance.now()) {
  let mirror = 'unknown';
  let start, install, archives, archiveEnd, indexKB, archiveKB;
  const totals = {};
  const triggers = new Map([['libc-bin', 'libc'], ['man-db', 'manDb'], ['fontconfig', 'fontconfig']]);
  let phase, since;
  // APT may configure a prerequisite before unpacking more archives. Count
  // intervals between visible dpkg markers, including the last one until exit.
  function enter(next) {
    if (phase === next) return;
    const time = now();
    if (phase) totals[phase] += time - since;
    phase = next;
    since = time;
    totals[phase] ??= 0;
  }
  function observe(line) {
    if (/^(?:Get|Hit|Ign):\d+ /.test(line)) {
      start ??= now();
      const host = /^(?:Get|Hit):\d+ https?:\/\/([a-z0-9.-]+)\.ubuntu\.com\/ubuntu /.exec(line)?.[1];
      if (host) {
        const source = host === 'azure.archive' ? 'azure' : host.endsWith('.ec2.archive') ? 'ec2' :
          host === 'archive' || host === 'security' ? host : 'unknown';
        mirror = mirror === 'unknown' || mirror === source ? source : 'mixed';
      }
    }
    if (line.startsWith('Reading package lists...')) install ??= now();
    if (line.startsWith('Need to get ')) archives ??= now();
    if (line.startsWith('(Reading database ...')) {
      enter('dpkgRead');
      if (line.endsWith('files and directories currently installed.)')) enter('other');
    }
    if (line.startsWith('Preparing to unpack ') || line.startsWith('Unpacking ')) enter('unpack');
    else if (line.startsWith('Setting up ')) enter('configure');
    else if (line.startsWith('Processing triggers for ')) {
      const name = line.slice('Processing triggers for '.length).split(' ', 1)[0];
      enter(triggers.get(name) ?? 'otherTrigger');
    }
    const fetched = /^Fetched (\d{1,6}(?:\.\d{1,3})?) (B|kB|MB) in /.exec(line);
    if (fetched) {
      const kb = Math.round(Number(fetched[1]) * ({ B: 0.001, kB: 1, MB: 1000 })[fetched[2]]);
      if (install === undefined) indexKB = kb;
      else { archiveKB = kb; archiveEnd = now(); }
    }
  }
  const elapsed = (from, to) => from === undefined || to === undefined ? '-' : Math.round(to - from);
  return {
    consume: boundedLines(observe),
    report() {
      if (start === undefined) return;
      const end = now();
      const duration = key => totals[key] === undefined ? '-' :
        Math.round(totals[key] + (phase === key ? end - since : 0));
      const triggerKeys = [...triggers.values(), 'otherTrigger'];
      const observed = triggerKeys.filter(key => totals[key] !== undefined);
      const total = observed.length ? observed.reduce((sum, key) => sum + duration(key), 0) : '-';
      return 'chromium-apt: mirror=' + mirror + ' indexMs=' + elapsed(start, install) +
        ' indexKB=' + (indexKB ?? '-') + ' installMs=' + elapsed(install, end) +
        ' archiveMs=' + elapsed(archives, archiveEnd) + ' archiveKB=' + (archiveKB ?? '-') +
        ' unpackMs=' + duration('unpack') + ' configureMs=' + duration('configure') +
        ' triggersMs=' + total + ' dpkgReadMs=' + duration('dpkgRead') +
        triggerKeys.map(key => ' ' + key + 'Ms=' + duration(key)).join('') + '\n';
    },
  };
}

export async function installChromium(mode, directory, signal, {
  cli = path.join(path.dirname(playwright), 'cli.js'),
  write = line => writeSync(process.stdout.fd, line),
} = {}) {
  if (!['smoke', 'web'].includes(mode) || !path.isAbsolute(directory)) throw new Error('Invalid Chromium setup');
  signal.throwIfAborted();
  // Playwright trusts recent validation markers. Never inherit one from an
  // earlier invocation or a shared cache.
  mkdirSync(directory, { mode: 0o700 });
  const beforeCpu = cpuSample();
  const start = performance.now();
  const install = mode === 'smoke' ? ['install', '--no-shell', 'chromium'] : ['install', 'chromium'];
  const artifacts = artifactTimings();
  function run(args, prefetch = false) {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const before = performance.now();
      const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: directory,
        PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS: prefetch ? '1' : '0' };
      const apt = args[0] === 'install-deps' ? aptTimings() : null;
      if (apt) env.LC_ALL = 'C';
      const ffmpeg = args[1] === 'ffmpeg';
      if (ffmpeg) env.PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT = '5000';
      const child = spawn(process.execPath, [cli, ...args], { env, stdio: ['inherit', 'pipe', 'inherit'] });
      child.stdout.on('data', (apt ?? artifacts).consume);
      child.stdout.pipe(process.stdout, { end: false });
      const stop = () => child.kill('SIGTERM');
      signal.addEventListener('abort', stop, { once: true });
      let failure;
      child.on('error', error => { failure = error; });
      child.once('close', (code, killed) => {
        signal.removeEventListener('abort', stop);
        try {
          if (!apt) artifacts.finish();
          const summary = apt?.report();
          if (summary) write(summary);
        } catch { /* Diagnostics cannot change the verdict. */ }
        if (signal.aborted) reject(signal.reason);
        else if (failure || killed || (code !== 0 && !ffmpeg)) {
          reject(failure ?? new Error('Playwright ' + args[0] + ' failed: ' + (killed ?? code)));
        } else resolve({ code, elapsedMs: Math.round(performance.now() - before) });
      });
    });
  }

  async function downloadAll() {
    const before = performance.now();
    // The CLI locks its registry. Prefetch only FFmpeg with the shorter idle
    // timeout, then always run the full pinned install with normal retries.
    const result = await run(['install', 'ffmpeg'], true);
    signal.throwIfAborted();
    if (result.code !== 0) {
      // A failed attempt must never supply a completion marker to the retry.
      const { revision } = browsers.find(browser => browser.name === 'ffmpeg');
      const root = path.join(directory, 'ffmpeg-' + revision);
      if (lstatSync(root, { throwIfNoEntry: false })) renameSync(root, path.join(directory, '.failed-ffmpeg'));
    }
    await run(install, true);
    return Math.round(performance.now() - before);
  }

  // Only the downloads defer validation. Join both sides before validating.
  const [deps, download] = await Promise.allSettled([run(['install-deps', 'chromium']), downloadAll()]);
  let validationMs;
  try {
    signal.throwIfAborted();
    if (deps.status === 'rejected') throw deps.reason;
    if (download.status === 'rejected') throw download.reason;
    validationMs = (await run(install)).elapsedMs;
  } finally {
    try { for (const line of artifacts.report()) write(line); }
    catch { /* Diagnostics cannot change the verdict. */ }
  }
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
    write(`chromium-install: depsMs=${deps.value.elapsedMs} downloadMs=${download.value} validationMs=${validationMs} wallMs=${wallMs}${contentionTimings(beforeCpu, cpuSample())}\n`);
  } catch { /* Timing output is optional. */ }
}

if (import.meta.main) {
  const controller = new AbortController();
  for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => controller.abort());
  await installChromium(process.argv[2], process.env.PLAYWRIGHT_BROWSERS_PATH, controller.signal);
}
