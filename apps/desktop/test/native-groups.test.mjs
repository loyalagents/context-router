import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { nativeGroups } from './run-native.mjs';
import { suiteDriver } from './fixtures/suite-driver.mjs';

const directory = path.join(import.meta.dirname, 'native');
const files = (await readdir(directory)).filter(file => file.endsWith('.test.mjs'));

test('native groups cover every file once and keep port-sharing fixtures serial', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
  assert.equal(manifest.scripts['test:native'], 'node test/run-native.mjs');
  const future = 'future.test.mjs';
  const [shared, maintenance, isolated, lifecycle] = nativeGroups([...files, future]);
  assert.deepEqual([...shared, ...maintenance, ...isolated, ...lifecycle].sort(), [...files, future].sort());
  assert.ok(shared.includes(future));
  for (const file of ['menu-restart-dashboard.test.mjs', 'menu-unlock.test.mjs', 'menu.test.mjs']) {
    assert.ok(shared.includes(file), file);
  }
  assert.ok(isolated.includes('admission.test.mjs'));
  assert.throws(() => nativeGroups([...files, 'menu.test.mjs']));
  assert.throws(() => nativeGroups(files.filter(file => file !== 'admission.test.mjs')));
  assert.deepEqual(maintenance.toSorted(), [
    'demo-preflight', 'maintenance-cancel', 'maintenance', 'managed-signals',
    'model-cleanup', 'rotation-cancel',
  ].map(name => name + '.test.mjs').sort());
  assert.deepEqual(lifecycle.toSorted(), [
    'demo-publication', 'model-process', 'setup-recovery', 'sleep-clock',
  ].map(name => name + '.test.mjs').sort());
  for (const file of [...maintenance, ...isolated, ...lifecycle]) {
    assert.throws(() => nativeGroups(files.filter(name => name !== file)));
    const source = await readFile(path.join(directory, file), 'utf8');
    assert.doesNotMatch(source, /--(?:demo-)?mcp-port|--ui-port|\b321[0-3]\b/, file);
    if (maintenance.includes(file) || (lifecycle.includes(file) && file !== 'demo-publication.test.mjs')) {
      const maintenanceOnly = maintenance.includes(file);
      assert.match(source, maintenanceOnly ? /await maintenanceFixture\(t[,)]/ : /await lifecycleFixture\(t[,)]/, file);
      assert.doesNotMatch(source, maintenanceOnly ? /lifecycleFixture|\b323[0-3]\b/ : /maintenanceFixture|\b322[0-3]\b/, file);
      assert.doesNotMatch(source, /\b(?:fixture|editedFixture)\s*\(/, file);
    } else {
      assert.doesNotMatch(source, /supervisor-fixture|revision-fixture|\b32[23][013]\b/, file);
    }
  }
  for (const file of shared.filter(name => name !== future)) {
    const source = await readFile(path.join(directory, file), 'utf8');
    assert.doesNotMatch(source, /maintenanceFixture|lifecycleFixture|\b32[23][013]\b/, file);
  }
});

test.describe('native drivers compile once per suite with private executable copies', () => {
  let builds = 0, output;
  const copy = suiteDriver(async file => {
    builds++;
    output = file;
    await writeFile(file, 'original', { mode: 0o700 });
  });
  test.after(async () => assert.rejects(lstat(output), { code: 'ENOENT' }));
  for (const name of ['first', 'second']) test(name, async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'native-driver-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const file = path.join(root, 'driver');
    copy(file);
    assert.equal(builds, 1);
    assert.equal(await readFile(file, 'utf8'), 'original');
    assert.ok((await lstat(file)).mode & 0o100);
    await writeFile(file, 'changed');
    assert.equal(await readFile(output, 'utf8'), 'original');
    assert.throws(() => copy(file), { code: 'EEXIST' });
  });
});

test('a failure in any native group fails the command after all four groups run', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'native-groups-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'native'));
  await copyFile(new URL('./run-native.mjs', import.meta.url), path.join(root, 'run-native.mjs'));
  const run = promisify(execFile);
  const representatives = ['admission.test.mjs', 'maintenance.test.mjs', 'supervisor.test.mjs', 'sleep-clock.test.mjs'];
  for (const fail of representatives) {
    // Use the same launcher with tiny fixtures, never run native binaries on Linux.
    for (const file of [...nativeGroups(files).slice(1).flat(), 'supervisor.test.mjs']) {
      await writeFile(path.join(root, 'native', file),
        `console.log('ran ${file}'); process.exitCode = ${file === fail ? 1 : 0};`);
    }
    await assert.rejects(run(process.execPath, ['run-native.mjs'], {
      cwd: root, timeout: 30000, env: { PATH: process.env.PATH },
    }), error => {
      assert.equal(error.code, 1);
      assert.match(error.stdout, /ran admission\.test\.mjs/);
      assert.match(error.stdout, /ran maintenance\.test\.mjs/);
      assert.match(error.stdout, /ran supervisor\.test\.mjs/);
      assert.match(error.stdout, /ran sleep-clock\.test\.mjs/);
      return true;
    });
  }
});
