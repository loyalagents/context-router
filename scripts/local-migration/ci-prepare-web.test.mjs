import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { promisify } from 'node:util';

const run = promisify(execFile);
const prepare = path.join(import.meta.dirname, 'ci-prepare-web.sh');

function cancelOnReady(child) {
  // Every worker reports the same rendezvous. A second TERM can interrupt
  // the shell's trap while it is reaping the first cancellation.
  const lines = createInterface({ input: child.stdout });
  function ready(line) {
    if (line !== 'ready' && line !== '[stdout] ready') return;
    lines.off('line', ready);
    child.kill('SIGTERM');
  }
  lines.on('line', ready);
}

test('cancellation sends one TERM for split, repeated or coalesced readiness lines', () => {
  for (const chunks of [['rea', 'dy\n', 'ready\n'], ['[stdout] re', 'ady\n[stdout] ready\n']]) {
    const stdout = new PassThrough();
    const signals = [];
    cancelOnReady({ stdout, kill: signal => signals.push(signal) });
    stdout.write('not ready\n');
    stdout.write(chunks[0]);
    assert.deepEqual(signals, []);
    stdout.write(chunks[1]);
    assert.deepEqual(signals, ['SIGTERM']);
    stdout.end(chunks[2] ?? 'ready\n');
    assert.deepEqual(signals, ['SIGTERM']);
  }
});

test('cancellation waits for the newline and keeps stdout flowing after SIGTERM', () => {
  const stdout = new PassThrough();
  const signals = [];
  let output = '';
  stdout.on('data', chunk => { output += chunk; });
  cancelOnReady({ stdout, kill: signal => signals.push(signal) });
  stdout.write('[stdout] ready');
  assert.deepEqual(signals, []);
  stdout.write('\n');
  assert.deepEqual(signals, ['SIGTERM']);
  stdout.end('stopped\n');
  assert.match(output, /stopped\n$/);
});

// Substitute only the timed commands. A sequential wrapper cannot pass the
// rendezvous. Verify each command and its scoped environment before signaling.
async function start(t, scenario, phase = 'web') {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ci-web-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'timeout'), `#!/usr/bin/env bash
set -eu
cd "$RUNNER_TEMP"
case "$*" in
  "--kill-after=10s 10m pnpm install --frozen-lockfile --store-dir $RUNNER_TEMP/web-pnpm --config.verify-store-integrity=true --config.strict-store-pkg-content-check=true --config.side-effects-cache=false")
    [[ -f cache.done ]]
    name=packages code=$PACKAGES ;;
  '--kill-after=10s 10m pnpm install --frozen-lockfile')
    [[ -z "\${WEB_PNPM_CACHE:-}" ]]
    name=packages code=$PACKAGES ;;
  '--kill-after=1s 4s /usr/bin/nice -n 15 node scripts/local-migration/ci-warm-dpkg.mjs')
    name=warm code=$WARM ;;
  '--kill-after=2s 8s node scripts/local-migration/ci-apt-mirrors.mjs')
    name=mirrors code=$MIRRORS ;;
  '--kill-after=10s 1m node scripts/local-migration/ci-chromium-fonts.mjs restore')
    name=fonts code=$FONTS ;;
  '--kill-after=10s 5m pnpm --filter backend exec prisma --version')
    name=engine code=$ENGINE ;;
  '--kill-after=10s 10m node scripts/local-migration/ci-install-chromium.mjs smoke')
    [[ "$PLAYWRIGHT_BROWSERS_PATH" == "$RUNNER_TEMP/playwright" && -z "\${NODE_ENV:-}" ]]
    name=chromium code=$CHROMIUM ;;
  'node scripts/local-migration/ci-install-chromium.mjs web')
    [[ "$PLAYWRIGHT_BROWSERS_PATH" == "$RUNNER_TEMP/playwright" && -z "\${NODE_ENV:-}" ]]
    name=install code=$INSTALL ;;
  'pnpm --filter backend prisma:generate')
    [[ -z "\${NODE_ENV:-}" && -z "\${PLAYWRIGHT_BROWSERS_PATH:-}" ]]
    name=prisma code=$PRISMA ;;
  'pnpm --filter web run prebuild')
    [[ -f packages.done && "$NODE_ENV" == production && -z "\${PLAYWRIGHT_BROWSERS_PATH:-}" && -z "\${CR_CI_WEBPACK_CACHE:-}" ]]
    name=graphql code=$GRAPHQL ;;
  'pnpm --filter web exec node ../../scripts/local-migration/ci-test-partitions.mjs boundary'|\
  'pnpm --filter web exec node ../../scripts/local-migration/ci-test-partitions.mjs browser'|\
  'pnpm --filter web exec node ../../scripts/local-migration/ci-test-partitions.mjs permissions'|\
  'pnpm --filter web exec node ../../scripts/local-migration/ci-test-partitions.mjs client-names'|\
  'pnpm --filter web exec node ../../scripts/local-migration/ci-test-partitions.mjs oauth'|\
  'pnpm --filter web exec node ../../scripts/local-migration/ci-test-partitions.mjs contributor'|\
  'pnpm --filter web exec node ../../scripts/local-migration/ci-test-partitions.mjs web-rest')
    [[ -f install.done && -f backend.done && "$PLAYWRIGHT_BROWSERS_PATH" == "$RUNNER_TEMP/playwright" ]]
    if [[ "$*" != *contributor && "$*" != *oauth ]]; then [[ -f build.done ]]; fi
    echo ran > "\${!#}.done"
    exit 0 ;;
  'pnpm --filter web exec node ../../scripts/local-migration/build-next.mjs')
    [[ "$CR_CI_WEBPACK_CACHE" == memory ]]
    [[ -f prisma.done && -f graphql.done && "$NODE_ENV" == production && -z "\${PLAYWRIGHT_BROWSERS_PATH:-}" ]]
    name=build code=$BUILD ;;
  'pnpm --filter backend build')
    [[ -f prisma.done && -f graphql.done && "$NODE_ENV" == production && -z "\${PLAYWRIGHT_BROWSERS_PATH:-}" ]]
    [[ -z "\${CR_CI_WEBPACK_CACHE:-}" ]]
    name=backend code=$BACKEND ;;
  *) exit 80 ;;
esac
trap 'echo stopped > "$name.done"; exit 1' TERM
echo ready > "$name.ready"
for _ in {1..300}; do
  if [[ "$PHASE" == web && ( "$name" == packages || "$name" == mirrors || "$name" == fonts || "$name" == warm ) ]]; then
    [[ -f packages.ready && -f fonts.ready && -f mirrors.ready && -f warm.ready ]] || { sleep 0.01; continue; }
    echo "$code" > "$name.done"
    exit "$code"
  fi
  if [[ ( "$name" == prisma || "$name" == graphql ) && -f install.ready && -f prisma.ready && -f graphql.ready ]]; then
    echo "$code" > "$name.done"
    exit "$code"
  fi
  if [[ ( "$PHASE" == web && ( "$PRISMA" != 0 || "$GRAPHQL" != 0 ) && -f prisma.done && -f graphql.done ) ||
        ( "$PHASE" == web && -f build.ready && -f backend.ready && -f install.ready ) ||
        ( "$PHASE" == dependencies && -f packages.ready && -f fonts.ready && -f mirrors.ready ) ||
        ( "$PHASE" == smoke && -f engine.ready && -f chromium.ready ) ]]; then
    if [[ "$CANCEL" == yes ]]; then
      echo ready
      for _ in {1..300}; do sleep 0.01; done
      exit 82
    fi
    echo "$code" > "$name.done"
    exit "$code"
  fi
  sleep 0.01
done
exit 81
`, { mode: 0o700 });
  await writeFile(path.join(root, 'pnpm'), `#!/usr/bin/env bash
exec timeout pnpm "$@"
`, { mode: 0o700 });
  await writeFile(path.join(root, 'node'), `#!/usr/bin/env bash
cd "$RUNNER_TEMP"
if [[ "$1" == scripts/local-migration/ci-install-chromium.mjs ]]; then
  [[ -f fonts.done && -f packages.done && -f mirrors.done ]] || exit 81
  exec timeout node "$@"
fi
if [[ "$1" == scripts/local-migration/ci-web-store.mjs ]]; then
  echo "$WEB_PNPM_CACHE" > cache.done
  exit 0
fi
[[ "$1" == scripts/local-migration/build-diagnostics.mjs ]] || exit 80
[[ -f install.done && -f backend.done && -f build.done ]] || exit 81
echo attempted > diagnostic.done
exit 9
`, { mode: 0o700 });
  const web = phase === 'web';
  const overlap = path.join(import.meta.dirname, 'ci-frontend-overlap.mjs');
  const result = run(web ? process.execPath : 'bash', web ? [overlap, scenario.LANE ?? 'web'] : [prepare, phase], {
    cwd: root, timeout: 10000,
    env: { PATH: root + ':/usr/bin:/bin', RUNNER_TEMP: root, PHASE: phase, CANCEL: 'no', BACKEND: '0', PRISMA: '0', MIRRORS: '0',
      ...(web && { PLAYWRIGHT_BROWSERS_PATH: path.join(root, 'playwright'), CI_APT_RUNNER: 'github-hosted',
        RUNNER_OS: 'Linux', CI: 'true', CR_CI_WEBPACK_CACHE: 'inherited', GRAPHQL: '0',
        WEB_PNPM_CACHE: 'hit', PACKAGES: '0', FONTS: '0', WARM: '124' }), ...scenario },
  });
  if (scenario.CANCEL === 'yes') cancelOnReady(result.child);
  const done = async name => (await readFile(path.join(root, name + '.done'), 'utf8')).trim();
  return { result, done };
}

test('a failed optional mirror probe is joined without masking a frozen install failure', async t => {
  for (const code of ['0', '1']) {
    const { result, done } = await start(t, { PACKAGES: code, FONTS: '0', MIRRORS: '124' }, 'dependencies');
    if (code === '0') await result;
    else await assert.rejects(result, { code: 1 });
    assert.equal(await done('mirrors'), '124');
    assert.equal(await done('packages'), code);
    assert.equal(await done('fonts'), '0');
  }
});

test('web cache hits and misses keep the frozen install and content verification mandatory', async t => {
  for (const match of ['hit', 'miss']) {
    for (const code of ['0', '1']) {
      const { result, done } = await start(t, { WEB_PNPM_CACHE: match, PACKAGES: code, FONTS: '0' }, 'dependencies');
      if (code === '0') await result;
      else await assert.rejects(result, { code: 1 });
      assert.equal(await done('cache'), match);
      assert.equal(await done('packages'), code);
      assert.equal(await done('fonts'), '0');
    }
  }
});

test('generation failures drain both generators and the installer and prevent both builds', async t => {
  for (const [PRISMA, GRAPHQL] of [['124', '0'], ['0', '1'], ['1', '124']]) {
    const { result, done } = await start(t, { PRISMA, GRAPHQL, INSTALL: '0', BUILD: '0' });
    await assert.rejects(result, { code: 1 });
    assert.equal(await done('prisma'), PRISMA);
    assert.equal(await done('graphql'), GRAPHQL);
    assert.equal(await done('install'), '0');
    for (const file of ['build', 'backend', 'diagnostic']) await assert.rejects(done(file), { code: 'ENOENT' });
  }
});

test('web setup overlaps three bounded commands, waits for all and propagates any failure', async t => {
  for (const [install, build, backend] of [
    ['0', '0', '0'], ['124', '0', '0'], ['0', '9', '0'], ['5', '3', '0'],
    ['0', '0', '124'], ['2', '0', '1'], ['0', '2', '1'], ['3', '2', '1'],
  ]) {
    const { result, done } = await start(t, { INSTALL: install, BUILD: build, BACKEND: backend });
    if (install === '0' && build === '0' && backend === '0') {
      const { stdout } = await result;
      for (const name of ['contributor', 'web-rest', 'boundary', 'web'])
        assert.equal(stdout.split('frontend-timing: suite=' + name + ' elapsedMs=').length, 2);
      assert.equal(await done('diagnostic'), 'attempted');
      assert.equal(await done('boundary'), 'ran');
      await assert.rejects(done('client-names'), { code: 'ENOENT' });
      assert.equal(await done('contributor'), 'ran');
      assert.equal(await done('web-rest'), 'ran');
    } else {
      await assert.rejects(result, { code: 1 });
      await assert.rejects(done('diagnostic'), { code: 'ENOENT' });
    }
    assert.equal(await done('warm'), '124');
    assert.equal(await done('install'), install);
    assert.equal(await done('build'), build);
    assert.equal(await done('backend'), backend);
  }
});

test('browser job joins client names exactly once and leaves the HTTP boundary to web after the builds and installer', async t => {
  const { result, done } = await start(t, { LANE: 'browser', INSTALL: '0', BUILD: '0' });
  const { stdout } = await result;
  await assert.rejects(done('boundary'), { code: 'ENOENT' });
  for (const name of ['oauth', 'browser', 'permissions', 'client-names']) {
    assert.equal(await done(name), 'ran');
    assert.equal(stdout.split('frontend-timing: suite=' + name + ' elapsedMs=').length, 2);
  }
  assert.equal(stdout.split('frontend-worker: group=browser slot=').length, 3);
});

test('web setup cancels and reaps all three timed commands on termination', async t => {
  const { result, done } = await start(t, { INSTALL: '0', BUILD: '0', CANCEL: 'yes' });
  await assert.rejects(result, { code: 1 });
  assert.equal(await done('install'), 'stopped');
  assert.equal(await done('build'), 'stopped');
  assert.equal(await done('backend'), 'stopped');
});

for (const [phase, first, second] of [['dependencies', 'packages', 'fonts'], ['smoke', 'engine', 'chromium']]) {
  test(phase + ' runs both bounded commands concurrently and requires both to finish successfully', async t => {
    for (const [left, right] of [['0', '0'], ['124', '0'], ['0', '9'], ['4', '124']]) {
      const { result, done } = await start(t, {
        [first.toUpperCase()]: left, [second.toUpperCase()]: right,
      }, phase);
      if (left === '0' && right === '0') await result;
      else await assert.rejects(result, { code: 1 });
      assert.equal(await done(first), left);
      assert.equal(await done(second), right);
    }
  });

  test(phase + ' cancels and reaps both commands on termination', async t => {
    const { result, done } = await start(t, {
      [first.toUpperCase()]: '0', [second.toUpperCase()]: '0', CANCEL: 'yes',
    }, phase);
    await assert.rejects(result, { code: 1 });
    assert.equal(await done(first), 'stopped');
    assert.equal(await done(second), 'stopped');
    if (phase === 'dependencies') assert.equal(await done('mirrors'), 'stopped');
  });
}

// Exercise the real child-process orchestration with a synthetic Playwright CLI.
// The two downloads must rendezvous. Neither can finish if run sequentially.
async function installer(t, mode, scenario = '') {
  const { installChromium } = await import('./ci-install-chromium.mjs');
  const root = await mkdtemp(path.join(os.tmpdir(), 'ci-chromium-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cli = path.join(root, 'cli.mjs');
  const browsers = path.join(root, 'browsers');
  const controller = new AbortController();
  const lines = [];
  await writeFile(cli, `
    import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
    import { setTimeout as sleep } from 'node:timers/promises';
    import assert from 'node:assert/strict';
    process.chdir(process.env.PLAYWRIGHT_BROWSERS_PATH);
    const args = process.argv.slice(2).join(' ');
    const skip = process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS;
    const scenario = ${JSON.stringify(scenario)};
    const phase = args === 'install-deps chromium' ? 'deps' : args === 'install ffmpeg' ? 'ffmpeg' :
      skip === '1' ? 'download' : 'validate';
    if (phase === 'download' || phase === 'validate')
      assert.equal(args, '${mode === 'web' ? 'install chromium' : 'install --no-shell chromium'}');
    assert.equal(skip, ['download', 'ffmpeg'].includes(phase) ? '1' : '0');
    assert.equal(process.env.PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT,
      phase === 'ffmpeg' ? '5000' : ${JSON.stringify(process.env.PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT)});
    if (phase === 'deps' && scenario === 'apt') {
      assert.equal(process.env.LC_ALL, 'C');
      console.log('Get:1 http://archive.ubuntu.com/ubuntu resolute-updates InRelease');
      console.log('Fetched 5.87 MB in 1s (5.87 MB/s)');
      console.log('Reading package lists...');
    }
    process.on('SIGTERM', () => { writeFileSync(phase + '.stopped', ''); process.exit(1); });
    writeFileSync(phase + '.ready', '');
    const ffmpeg = 'FFmpeg (playwright ffmpeg v1011)';
    const chrome = 'Chrome for Testing 153.0.8010.12 (playwright chromium v1243)';
    if (phase === 'ffmpeg') {
      if (scenario === 'abort-prefetch') await sleep(5000);
      assert.ok(!existsSync('download.ready'));
      if (scenario === 'fallback') {
        console.log('Downloading ' + ffmpeg + ' from private');
        mkdirSync('ffmpeg-1011');
        writeFileSync('ffmpeg-1011/INSTALLATION_COMPLETE', 'partial');
        writeFileSync('ffmpeg.done', 'failed');
        process.exit(7);
      }
      if (scenario === 'signal') {
        process.removeAllListeners('SIGTERM');
        process.kill(process.pid, 'SIGTERM');
        await sleep(5000);
      }
      writeFileSync('ffmpeg.done', 'finished');
      process.exit(0);
    }
    if (phase === 'download') {
      assert.ok(existsSync('ffmpeg.done'));
      if (scenario === 'fallback') {
        assert.ok(!existsSync('ffmpeg-1011/INSTALLATION_COMPLETE'));
        console.log('Downloading ' + chrome + ' from private');
        console.log(chrome + ' downloaded to private');
        console.log('Downloading ' + ffmpeg + ' from private');
        console.log(ffmpeg + ' downloaded to private');
      }
    }
    if (scenario === 'signal' && phase === 'deps') process.exit(0);
    if (phase !== 'validate') {
      for (let i = 0; i < 200 && !(existsSync('deps.ready') && existsSync('download.ready')); i++) await sleep(10);
      assert.ok(existsSync('deps.ready') && existsSync('download.ready'));
    } else {
      assert.ok(existsSync('deps.done') && existsSync('download.done'));
      for (const name of ['chromium', 'chromium_headless_shell']) {
        if (scenario === 'warning' && name === 'chromium') continue;
        if (scenario === 'shell' && name === 'chromium_headless_shell') continue;
        const dir = name + (scenario === 'wrong' ? '-1234' : '-1243');
        mkdirSync(dir);
        writeFileSync(dir + '/DEPENDENCIES_VALIDATED', '');
      }
    }
    if (scenario === 'abort-' + (phase === 'validate' ? 'final' : 'first')) await sleep(5000);
    writeFileSync(phase + '.done', 'finished');
    if (scenario === phase || scenario === 'both' && phase !== 'validate') process.exit(7);
  `);
  const start = () => installChromium(mode, browsers, controller.signal, { cli, write: line => lines.push(line) });
  const file = name => readFile(path.join(browsers, name), 'utf8');
  return { start, file, lines, controller };
}

test('APT diagnostics measure split lines, distinguish archives from indexes and discard unknown data', async () => {
  const { aptTimings } = await import('./ci-install-chromium.mjs');
  let clock = 0;
  const apt = aptTimings(() => clock);
  assert.equal(apt.report(), undefined);
  apt.consume('Get:1 file:/etc/apt/apt-mirrors.txt Mirrorlist [144 B]\nGet:3 http://azure.ar');
  apt.consume('chive.ubuntu.com/ubuntu resolute-updates InRelease\r\n');
  clock = 83000;
  apt.consume('Fetched 5870 kB in 1min 23s (70.9 kB/s)\nReading pack');
  apt.consume('age lists...\n');
  clock += 100;
  apt.consume('Reading package lists...\nNeed to get 416 kB/22.2 MB of archives.\n');
  clock += 5000;
  apt.consume('Fetched 416 kB in 5s (75.6 kB/s)\n');
  apt.consume('private'.repeat(5000));
  apt.consume('Fetched 99 MB in 1min\n');
  clock += 1500;
  assert.equal(apt.report(), 'chromium-apt: mirror=azure indexMs=83000 indexKB=5870 installMs=6600 archiveMs=5000 archiveKB=416 unpackMs=- configureMs=- triggersMs=- dpkgReadMs=- libcMs=- manDbMs=- fontconfigMs=- otherTriggerMs=-\n');
});

test('APT adds repeated unpack and configure intervals, preserving zero, unknown and split output', async () => {
  const { aptTimings } = await import('./ci-install-chromium.mjs');
  let clock = 0;
  const apt = aptTimings(() => clock);
  apt.consume('Hit:1 https://archive.ubuntu.com/ubuntu noble InRelease\nReading package lists...\n');
  clock = 10;
  apt.consume('Preparing to un');
  apt.consume('pack private... \r\n');
  clock = 14;
  apt.consume('Unpacking private...\n');
  clock = 21;
  apt.consume('Setting up private...\n');
  clock = 24;
  apt.consume('Unpacking second...\n');
  clock = 29;
  apt.consume('Setting up second...\nProcessing triggers for private...\n');
  assert.equal(apt.report(), 'chromium-apt: mirror=archive indexMs=0 indexKB=- installMs=29 archiveMs=- archiveKB=- unpackMs=16 configureMs=3 triggersMs=0 dpkgReadMs=- libcMs=- manDbMs=- fontconfigMs=- otherTriggerMs=0\n');
  clock = 32;
  assert.match(apt.report(), /unpackMs=16 configureMs=3 triggersMs=3 .* otherTriggerMs=3\n$/);
});

test('dpkg read progress and repeated trigger intervals only emit known labels', async () => {
  const { aptTimings } = await import('./ci-install-chromium.mjs');
  let clock = 0;
  const apt = aptTimings(() => clock);
  const line = (at, text) => { clock = at; apt.consume(text + '\r\n'); };
  line(0, 'Hit:1 private');
  line(1, '(Reading database ... ');
  line(2, '(Reading database ... 95%');
  line(6, '(Reading database ... 123 files and directories currently installed.)');
  line(8, 'Preparing to unpack private');
  line(11, 'Setting up private');
  const trigger = (at, name) => line(at, 'Processing triggers for ' + name + ' (123) ...');
  trigger(12, 'libc-bin');
  trigger(19, 'man-db');
  trigger(20, 'fontconfig');
  trigger(23, 'libc-bin-secret');
  trigger(27, 'libc-bin');
  clock = 28;
  assert.match(apt.report(), /unpackMs=3 configureMs=1 triggersMs=16 dpkgReadMs=5 libcMs=8 manDbMs=1 fontconfigMs=3 otherTriggerMs=4\n$/);
  assert.doesNotMatch(apt.report(), /secret|private/);
});

test('contention deltas require valid monotonic counters and stable group identity', async () => {
  const { cpuSample, contentionTimings } = await import('./build-diagnostics.mjs');
  const sample = (value, group = '/private') => cpuSample(file => {
    if (file === '/proc/pressure/cpu') return 'some avg10=0.12 total=' + value + '\nfull avg10=0.00 total=4\n';
    if (file === '/proc/self/cgroup') return '0::' + group + '\n';
    assert.equal(file, '/sys/fs/cgroup' + group + '/cpu.stat');
    return 'nr_periods 5\nnr_throttled 1\nthrottled_usec ' + 2 * value + '\n';
  });
  assert.equal(contentionTimings(sample(1200), sample(3700)), ' cpuPressureMs=3 throttledMs=5');
  assert.equal(contentionTimings(sample(1200), sample(1200, '/other')), ' cpuPressureMs=0 throttledMs=-');
  for (const end of [sample(100), sample('bad'), sample(1e18), cpuSample(() => { throw Error('missing'); })]) {
    assert.equal(contentionTimings(sample(1200), end), ' cpuPressureMs=- throttledMs=-');
  }
});

test('real installer forwards bounded APT diagnostics before the validated result', async t => {
  const { start, lines } = await installer(t, 'smoke', 'apt');
  await start();
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^chromium-apt: mirror=archive indexMs=\d+ indexKB=5870 installMs=\d+ archiveMs=- archiveKB=- unpackMs=- configureMs=- triggersMs=- dpkgReadMs=- libcMs=- manDbMs=- fontconfigMs=- otherTriggerMs=-\n$/);
  assert.match(lines[1], /^chromium-install: /);
});

test('Chromium phases overlap, join before host validation and reject reused directories', async t => {
  for (const mode of ['web', 'smoke']) {
    const { start, lines } = await installer(t, mode, mode === 'smoke' ? 'shell' : '');
    await start();
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^chromium-install: depsMs=\d+ downloadMs=\d+ validationMs=\d+ wallMs=\d+ cpuPressureMs=(?:\d+|-) throttledMs=(?:\d+|-)\n$/);
    await assert.rejects(start(), { code: 'EEXIST' });
  }
});

test('Chromium installation drains failures, rejects warnings and checks the exact pinned markers', async t => {
  for (const failure of ['deps', 'download', 'both', 'validate', 'warning', 'wrong', 'shell']) {
    const { start, file, lines } = await installer(t, 'web', failure);
    await assert.rejects(start(), /Playwright|validation/);
    assert.equal(await file('deps.done'), 'finished');
    assert.equal(await file('download.done'), 'finished');
    if (['deps', 'download', 'both'].includes(failure)) await assert.rejects(file('validate.ready'), { code: 'ENOENT' });
    else assert.equal(await file('validate.done'), 'finished');
    assert.equal(lines.length, 0);
  }
});

test('Chromium cancellation stops and drains both initial children or the final validator', async t => {
  for (const phase of ['prefetch', 'first', 'final']) {
    const { start, file, controller } = await installer(t, 'smoke', 'abort-' + phase);
    const result = assert.rejects(start(), { name: 'AbortError' });
    const active = phase === 'prefetch' ? ['deps', 'ffmpeg'] : phase === 'first' ? ['deps', 'download'] : ['validate'];
    for (const name of active) {
      for (let i = 0; i < 200; i++) {
        if (await file(name + '.ready').then(() => true, () => false)) break;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    }
    controller.abort();
    await result;
    for (const name of active) assert.equal(await file(name + '.stopped'), '');
    if (phase === 'prefetch') await assert.rejects(file('download.ready'), { code: 'ENOENT' });
    if (phase !== 'final') await assert.rejects(file('validate.ready'), { code: 'ENOENT' });
  }
});

test('a terminated FFmpeg process cannot be treated as a network fallback', async t => {
  const { start, file } = await installer(t, 'web', 'signal');
  await assert.rejects(start(), /SIGTERM/);
  await assert.rejects(file('download.ready'), { code: 'ENOENT' });
});

test('a failed short FFmpeg prefetch falls back to the unmodified required install and validation', async t => {
  for (const mode of ['smoke', 'web']) {
    const { start, file, lines } = await installer(t, mode, 'fallback');
    await start();
    assert.equal(await file('ffmpeg.done'), 'failed');
    for (const phase of ['deps', 'download', 'validate']) assert.equal(await file(phase + '.done'), 'finished');
    assert.match(lines.join(''), /chromium-artifact: name=ffmpeg elapsedMs=\d+ attempts=2 retries=1 status=downloaded\n/);
    assert.match(lines.join(''), /chromium-artifact: name=chromium elapsedMs=\d+ attempts=1 retries=0 status=downloaded\n/);
    assert.doesNotMatch(lines.join(''), /private/);
  }
});

test('per-artifact timings join retries across commands without charging another artifact or exposing paths', async () => {
  const { artifactTimings } = await import('./ci-install-chromium.mjs');
  let clock = 1;
  const stats = artifactTimings(() => clock);
  const ffmpeg = 'FFmpeg (playwright ffmpeg v1011)';
  const shell = 'Chrome Headless Shell 153.0.8010.12 (playwright chromium-headless-shell v1243)';
  stats.consume('Downloading FF');
  stats.consume('mpeg (playwright ffmpeg v1011) from private\r\n');
  clock += 5;
  stats.finish();
  clock += 400;
  stats.consume('Downloading ' + shell + ' from private\n');
  clock += 25;
  stats.consume(shell + ' downloaded to private\n');
  stats.consume('Downloading ' + ffmpeg + ' from private\n');
  clock += 11;
  stats.consume('Downloading ' + ffmpeg + ' from private\n');
  clock += 17;
  stats.consume(ffmpeg + ' downloaded to private\n');
  stats.consume('Downloading FFmpeg (playwright other v1011) from private\n');
  stats.consume('x'.repeat(600) + 'Downloading ' + ffmpeg + ' from private\n');
  stats.finish();
  assert.deepEqual(stats.report(), [
    'chromium-artifact: name=ffmpeg elapsedMs=33 attempts=3 retries=2 status=downloaded\n',
    'chromium-artifact: name=chromium-headless-shell elapsedMs=25 attempts=1 retries=0 status=downloaded\n',
  ]);
});
