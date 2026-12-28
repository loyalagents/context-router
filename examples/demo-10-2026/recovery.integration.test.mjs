import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { prepareHome, resolveHome } from './home.mjs';
import { backend, configuration, cleanEnvironment, readManifest } from './runtime.mjs';
import { loadDemoPlan, defaultInput } from './records.mjs';

// Each checkpoint follows settled, validated writes. A slow but progressing
// import still has to finish within the test's original 30-second deadline.
async function waitForPublication(next) {
  for (const completed of [96, 192]) {
    const event = await next('write ' + completed);
    assert.deepEqual(event, { completed, total: 192 });
  }
  const published = await next('manifest publication');
  assert.equal(published?.manifestWritten, true);
  assert.equal(typeof published.root, 'string');
  return published;
}

test('publication requires ordered import counts and a completed manifest', async () => {
  const half = { completed: 96, total: 192 };
  const full = { completed: 192, total: 192 };
  const published = { manifestWritten: true, root: 'fixture' };
  for (const events of [
    [], [half, published], [full, half, published], [half, half, full, published],
    [half, full, full, published], [half, { ...full, total: 193 }, published], [half, full],
  ]) await assert.rejects(waitForPublication(() => events.shift()), assert.AssertionError);
});

async function fixture(t, fresh) {
  const parent = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cr-demo-signal-')));
  const home = path.join(parent, 'home'); let child, exited;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited; await fs.rm(parent, { recursive: true, force: true });
  });
  let previous;
  if (fresh) {
    const input = path.join(parent, 'input'); await fs.mkdir(input);
    const record = (await loadDemoPlan()).entries.find(e => e.definition.slug.startsWith('home.')).preference.evidence.sourceRecord;
    await fs.writeFile(path.join(input, 'home.jsonl'), JSON.stringify(record) + '\n');
    previous = await prepareHome({ home, input });
  }
  function start(mode = 'import') {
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
            if (${JSON.stringify(mode)} === 'manifest' && (completed === 96 || completed === 192)) process.send({ completed, total });
          },
          writeManifest: async (file, manifest) => { await writeJson(file, manifest); if (${JSON.stringify(mode)} === 'manifest') await pause({ root: options.out, manifestWritten: true }); },
        }) });
      } catch (error) { console.error(error.demoSafeMessage ?? 'Preparation failed.'); process.exitCode = 1; }
      finally { process.disconnect(); }
    `;
    child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...cleanEnvironment(), PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    const messages = [];
    const started = performance.now();
    let stderr = '';
    child.stderr.on('data', bytes => { stderr += bytes; }); child.stdout.resume();
    child.on('message', message => messages.push(message));
    exited = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code, signal) => resolve({ code, signal })); });
    const waitFor = async (condition, checkpoint) => {
      const deadline = performance.now() + 20000;
      while (!condition()) {
        assert.ok(performance.now() < deadline && child.exitCode === null && child.signalCode === null, `Child exited or timed out before ${checkpoint}: ${stderr}`);
        await delay(5);
      }
    };
    const next = async checkpoint => {
      await waitFor(() => messages.length, checkpoint);
      t.diagnostic(checkpoint + ' elapsedMs=' + Math.round(performance.now() - started));
      return messages.shift();
    };
    return { child, exited, stderr: () => stderr,
      ready: () => mode === 'manifest' ? waitForPublication(next) : next('first write'),
      interrupt: async signal => { assert.equal(child.kill(signal), true); await waitFor(() => /Stopping preparation/.test(stderr), 'signal acknowledgement'); },
    };
  }
  return { home, previous, start };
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

test('a signal during manifest publication preserves the completed manifest and prior selection', { timeout: 30000 }, async t => {
  const f = await fixture(t, true), worker = f.start('manifest');
  const { root, manifestWritten } = await worker.ready(); assert.equal(manifestWritten, true);
  await worker.interrupt('SIGINT'); worker.child.send('continue');
  assert.deepEqual(await worker.exited, { code: 1, signal: null });
  assert.match(worker.stderr(), /manifest.*preserved/i);
  const manifest = await readManifest(root);
  assert.equal(credentialsAt(root, manifest.principalId).list().find(c => c.id === manifest.importerId).revoked, true);
  await assert.rejects(fs.access(path.join(root, 'failed.json')));
  await assert.rejects(fs.access(path.join(root, 'generation.json')));
  assert.equal((await resolveHome({ home: f.home, allowLocked: true })).root, f.previous.root);
  await fs.access(path.join(f.home, 'writer.lock'));
});
