import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { prepareHome, resolveHome } from './home.mjs';
import { backend, configuration, cleanEnvironment, readManifest } from './runtime.mjs';
import { loadDemoPlan, defaultInput } from './records.mjs';

const checkpointMs = 20000, normalMs = 30000, manifestMs = 45000;

function watchChild(child, { now = () => performance.now(), sleep = delay } = {}) {
  const started = now(), messages = [];
  child.on('message', message => messages.push(message));
  async function waitFor(condition, checkpoint, deadline = now() + checkpointMs) {
    for (;;) {
      // A queued message cannot excuse a late checkpoint or a dead importer.
      assert.ok(child.exitCode === null && child.signalCode === null, 'Child exited before ' + checkpoint);
      assert.ok(now() < deadline, 'Child timed out before ' + checkpoint);
      if (condition()) return;
      await sleep(5);
    }
  }
  async function next(checkpoint, deadline) {
    await waitFor(() => messages.length, checkpoint, deadline);
    return messages.shift();
  }
  return { started, now, waitFor, next };
}

async function waitForPublication({ started, now, next }, testStart, report = () => {}) {
  let deadline = started + checkpointMs;
  for (const completed of [1, 32, 64, 96, 128, 160, 192]) {
    const label = 'write ' + completed;
    // Require progress into the second half within the original test budget.
    // Only 96 and 192 start new windows, regardless of intermediate messages.
    const totalDeadline = testStart + (completed <= 128 ? normalMs : manifestMs);
    const event = await next(label, Math.min(deadline, totalDeadline));
    assert.ok(isDeepStrictEqual(event, { completed, total: 192 }), 'Invalid progress at ' + label);
    if (completed === 96 || completed === 192) deadline = now() + checkpointMs;
    report(label);
  }
  const published = await next('manifest publication', Math.min(deadline, testStart + manifestMs));
  assert.ok(typeof published?.root === 'string' &&
    isDeepStrictEqual(published, { manifestWritten: true, root: published.root }), 'Invalid manifest checkpoint');
  report('manifest publication');
  return published;
}

// Advance directly to the next IPC event or timeout. Exercise the same
// deadline and exit checks as the real importer without sleeping in CI.
function replay(events, times = [], spawned = 0) {
  const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null });
  let time = spawned, index = 0;
  const watcher = watchChild(child, {
    now: () => time,
    sleep: async () => {
      time = times[index] ?? time + 1;
      if (index > events.length) throw new Error('Replay exhausted without a timeout');
      if (index === events.length) { index++; time += 45000; return; }
      const event = events[index++];
      if (event === 'exit') child.exitCode = 1;
      else if (event === 'signal') child.signalCode = 'SIGTERM';
      else child.emit('message', event);
    },
  });
  return waitForPublication(watcher, 0);
}

const progress = [1, 32, 64, 96, 128, 160, 192].map(completed => ({ completed, total: 192 }));
const published = { manifestWritten: true, root: 'fixture' };
test('publication requires ordered import counts and a completed manifest', async () => {
  const half = progress.slice(0, 4), full = progress.at(-1);
  await assert.rejects(replay([]), /timed out before write 1/);
  await assert.rejects(replay(progress), /timed out before manifest publication/);
  for (const events of [
    [...half, published], [...half.slice(0, 3), full, half.at(-1), published],
    [...half, ...progress.slice(3), published],
    [...progress.slice(0, -1), { ...full, total: 193 }, published],
    ...progress.map((_, i) => [...progress.toSpliced(i, 1), published]),
  ]) await assert.rejects(replay(events), /Invalid progress/);
  for (const invalid of [full, { ...published, manifestWritten: false }, { manifestWritten: true }, { ...published, ...full }]) {
    await assert.rejects(replay([...progress, invalid, published]), /Invalid manifest checkpoint/);
  }
});

test('only sustained progress earns extra time for manifest recovery', async () => {
  const events = [...progress, published];
  const times = [3000, 9000, 15000, 20000, 28000, 34000, 39000, 44000];
  assert.deepEqual(await replay(events, times, 2000), published);
  await assert.rejects(replay(events, times.with(4, 30000), 2000), /timed out before write 128/);
  await assert.rejects(replay(events, times.with(7, 45000), 2000), /timed out before manifest publication/);
});

test('intermediate writes cannot renew either 20-second import window or publication', async () => {
  const events = [...progress, published];
  const times = [1000, 3000, 6000, 9000, 12000, 15000, 18000, 19000];
  for (const [index, late, label] of [[3, 20000, 'write 96'], [6, 29000, 'write 192'], [7, 38000, 'manifest publication']]) {
    await assert.rejects(replay(events, times.with(index, late)), new RegExp('timed out before ' + label));
  }
  await assert.rejects(replay(progress.slice(0, 5)), /timed out before write 160/);
});

test('premature child exit fails immediately during import or publication', async () => {
  await assert.rejects(replay([progress[0], 'exit']), /exited before write 32/);
  await assert.rejects(replay([...progress, 'signal']), /exited before manifest publication/);
  const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null });
  const watcher = watchChild(child);
  child.emit('message', progress[0]);
  child.exitCode = 0;
  await assert.rejects(watcher.next('write 1'), /exited before write 1/);
});

test('signal acknowledgement still has a 20-second deadline', async () => {
  const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null });
  let time = 0;
  const watcher = watchChild(child, { now: () => time, sleep: async () => { time += 20000; } });
  await assert.rejects(watcher.waitFor(() => time >= 20000, 'signal acknowledgement'), /timed out before signal acknowledgement/);
});

function cpuPressure(read = readFileSync) {
  try {
    const value = Number(/^some .* total=(\d+)$/m.exec(read('/proc/pressure/cpu', 'utf8'))?.[1]);
    if (Number.isSafeInteger(value)) return value;
  } catch { /* Host PSI is optional, including on macOS. */ }
}

function phaseTimer(t, start, sample = cpuPressure) {
  let last = start, pressure = sample();
  return (phase, origin = start) => {
    const now = performance.now(), current = sample();
    const cpu = current >= pressure ? Math.round((current - pressure) / 1000) : '-';
    t.diagnostic(phase + ' elapsedMs=' + Math.round(now - origin) +
      ' phaseMs=' + Math.round(now - last) + ' cpuPressureMs=' + cpu);
    last = now; pressure = current;
  };
}

// A separate write on the fixture filesystem, never the importer's database.
// Run asynchronously so a slow flush cannot block checkpoint handling.
async function diskProbe(file, write = fs.writeFile) {
  const start = performance.now();
  try {
    await write(file, Buffer.alloc(4096), { flag: 'wx', mode: 0o600, flush: true });
    return Math.round(performance.now() - start);
  } catch { return '-'; }
}

test('recovery diagnostics report host pressure deltas and tolerate missing metrics', async () => {
  const lines = [], samples = ['some avg10=1 total=1000\nfull avg10=0 total=0', 'some avg10=2 total=4000',
    'some avg10=0 total=3', 'some avg10=0 total=9007199254740992', 'private'];
  const mark = phaseTimer({ diagnostic: line => lines.push(line) }, performance.now(),
    () => cpuPressure(() => samples.shift()));
  for (let i = 0; i < 4; i++) mark('write 32');
  assert.match(lines[0], /^write 32 elapsedMs=\d+ phaseMs=\d+ cpuPressureMs=3$/);
  for (const line of lines.slice(1)) assert.match(line, /^write 32 elapsedMs=\d+ phaseMs=\d+ cpuPressureMs=-$/);
  const unavailable = () => { throw new Error('private'); };
  assert.equal(cpuPressure(unavailable), undefined);
  assert.equal(await diskProbe('unused', unavailable), '-');
  let request;
  const latency = await diskProbe('scratch', async (file, bytes, options) => { request = [file, bytes.length, options]; });
  assert.deepEqual(request, ['scratch', 4096, { flag: 'wx', mode: 0o600, flush: true }]);
  assert.ok(Number.isInteger(latency) && latency >= 0);
});

async function fixture(t, fresh, mode = 'import') {
  const testStart = performance.now();
  const mark = mode === 'manifest' ? phaseTimer(t, testStart) : undefined;
  const probes = [];
  const parent = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cr-demo-signal-')));
  const home = path.join(parent, 'home'); let child, exited;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    try { await exited; }
    finally {
      for (const [checkpoint, probe] of probes) t.diagnostic(checkpoint + ' scratchWriteSyncMs=' + await probe);
      await fs.rm(parent, { recursive: true, force: true });
      mark?.('cleanup');
    }
  });
  let previous;
  if (fresh) {
    const input = path.join(parent, 'input'); await fs.mkdir(input);
    const record = (await loadDemoPlan()).entries.find(e => e.definition.slug.startsWith('home.')).preference.evidence.sourceRecord;
    await fs.writeFile(path.join(input, 'home.jsonl'), JSON.stringify(record) + '\n');
    previous = await prepareHome({ home, input });
    mark?.('prior home');
  }
  function start() {
    t.signal.throwIfAborted();
    assert.ok(performance.now() - testStart < normalMs, 'Previous home setup timed out');
    // The actual importer pauses after a settled write. IPC carries counts and
    // the owned root only; the parent never opens SQLite while this child lives.
    const script = `
      import { prepareHome } from ${JSON.stringify(new URL('./home.mjs', import.meta.url).href)};
      import { prepareDemo, writeJson } from ${JSON.stringify(new URL('./runtime.mjs', import.meta.url).href)};
      const pause = value => new Promise(resolve => { process.once('message', resolve); process.send(value); });
      try {
        await prepareHome(${JSON.stringify({ home, input: defaultInput, fresh })}, { prepare: (options, hooks) => prepareDemo(options, {
          ...hooks,
          onProgress: async ({ completed, total }) => {
            if (${JSON.stringify(mode)} === 'import' && completed === 1) await pause({ completed, total, root: options.out });
            if (${JSON.stringify(mode)} === 'manifest' && (completed === 1 || completed % 32 === 0)) process.send({ completed, total });
          },
          writeManifest: async (file, manifest) => { await writeJson(file, manifest); if (${JSON.stringify(mode)} === 'manifest') await pause({ root: options.out, manifestWritten: true }); },
        }) });
      } catch (error) { console.error(error.demoSafeMessage ?? 'Preparation failed.'); process.exitCode = 1; }
      finally { process.disconnect(); }
    `;
    child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...cleanEnvironment(), PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    const watcher = watchChild(child);
    let stderr = '';
    child.stderr.on('data', bytes => { stderr += bytes; }); child.stdout.resume();
    exited = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code, signal) => resolve({ code, signal })); });
    function report(checkpoint) {
      if (mark) mark(checkpoint, watcher.started);
      else t.diagnostic(checkpoint + ' elapsedMs=' + Math.round(performance.now() - watcher.started));
      if (checkpoint === 'write 32' || checkpoint === 'write 128') {
        probes.push([checkpoint, diskProbe(path.join(parent, 'probe-' + probes.length))]);
      }
    }
    return { child, exited, stderr: () => stderr,
      async ready() {
        if (mode === 'manifest') return waitForPublication(watcher, testStart, report);
        const event = await watcher.next('first write');
        report('first write');
        return event;
      },
      async interrupt(signal) {
        assert.equal(child.kill(signal), true);
        await watcher.waitFor(() => /Stopping preparation/.test(stderr), 'signal acknowledgement');
        mark?.('signal acknowledgement');
      },
    };
  }
  return { home, previous, start, mark };
}

function credentialsAt(root, principalId) {
  const b = backend(), config = configuration(root);
  return new b.SqliteMcpCredentials(b.SqliteDatabase.open({ databaseRoot: config.databaseRoot, identityRoot: config.stateRoot }), principalId);
}

for (const [signal, fresh] of [['SIGINT', false], ['SIGTERM', true]]) {
  test(`${signal} during real import revokes the importer and preserves failure evidence${fresh ? ' and prior selection' : ''}`, { timeout: 30000 }, async t => {
    const f = await fixture(t, fresh), worker = f.start();
    const progress = await worker.ready(), root = progress.root;
    assert.equal(progress.completed, 1); assert.equal(progress.total, 192);
    await worker.interrupt(signal);
    worker.child.send('continue'); // Resume only after the child caught the signal.
    assert.deepEqual(await worker.exited, { code: 1, signal: null });
    assert.match(worker.stderr(), /uncertain/);
    assert.doesNotMatch(worker.stderr(), /new (output )?directory/i);
    const failure = JSON.parse(await fs.readFile(path.join(root, 'failed.json'), 'utf8'));
    assert.equal(failure.stage, 'import'); assert.equal(failure.interruptedBy, signal);
    assert.equal(failure.importerRevoked, true); assert.equal(failure.cleanupRequiresInspection, false);
    assert.match(failure.retry, /inspect.*writer.lock/i);
    await assert.rejects(fs.access(path.join(root, 'manifest.json')));
    await fs.access(path.join(f.home, 'writer.lock'));
    const identity = JSON.parse(await fs.readFile(path.join(root, 'identity/identity.json'), 'utf8'));
    const credentials = credentialsAt(root, identity.principalId);
    assert.equal(credentials.list().length, 1); assert.equal(credentials.list()[0].revoked, true);
    const database = new DatabaseSync(path.join(root, 'data/database.sqlite'), { readOnly: true });
    try { assert.equal(database.prepare('SELECT COUNT(*) AS count FROM preference_audit_events').get().count, 2); }
    finally { database.close(); }
    if (f.previous) {
      assert.equal((await resolveHome({ home: f.home, allowLocked: true })).root, f.previous.root);
      await assert.rejects(resolveHome({ home: f.home }), /lock/);
    } else await assert.rejects(fs.access(path.join(f.home, 'current.json')));
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  test(`a repeated ${signal} terminates a stalled preparation without claiming cleanup`, { timeout: 30000 }, async t => {
    const f = await fixture(t, false), worker = f.start();
    const { root } = await worker.ready();
    await worker.interrupt(signal);
    assert.equal(worker.child.kill(signal), true);
    assert.deepEqual(await worker.exited, { code: null, signal });
    await fs.access(path.join(f.home, 'writer.lock'));
    await assert.rejects(fs.access(path.join(root, 'manifest.json')));
    await assert.rejects(fs.access(path.join(root, 'failed.json')));
    await assert.rejects(fs.access(path.join(f.home, 'current.json')));
  });
}

test('a signal during manifest publication preserves the completed manifest and prior selection', { timeout: manifestMs }, async t => {
  const f = await fixture(t, true, 'manifest'), worker = f.start();
  const { root, manifestWritten } = await worker.ready(); assert.equal(manifestWritten, true);
  assert.ok(path.dirname(root) === path.join(f.home, 'generations') && /^[a-f0-9-]{36}$/.test(path.basename(root)));
  await worker.interrupt('SIGINT'); worker.child.send('continue');
  assert.deepEqual(await worker.exited, { code: 1, signal: null });
  f.mark('child exit');
  assert.ok(await fs.realpath(root) === root && root !== f.previous.root);
  assert.match(worker.stderr(), /manifest.*preserved/i);
  const manifest = await readManifest(root);
  assert.equal(credentialsAt(root, manifest.principalId).list().find(c => c.id === manifest.importerId).revoked, true);
  await assert.rejects(fs.access(path.join(root, 'failed.json')));
  await assert.rejects(fs.access(path.join(root, 'generation.json')));
  assert.equal((await resolveHome({ home: f.home, allowLocked: true })).root, f.previous.root);
  await fs.access(path.join(f.home, 'writer.lock'));
  f.mark('recovery checks');
});
