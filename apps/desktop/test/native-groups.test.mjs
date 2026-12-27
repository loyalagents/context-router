import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { nativeGroups } from './run-native.mjs';

const directory = path.join(import.meta.dirname, 'native');
const files = (await readdir(directory)).filter(file => file.endsWith('.test.mjs'));

test('native groups cover every file once and keep port-sharing fixtures serial', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
  assert.equal(manifest.scripts['test:native'], 'node test/run-native.mjs');
  const future = 'future.test.mjs';
  const [shared, isolated] = nativeGroups([...files, future]);
  assert.deepEqual([...shared, ...isolated].sort(), [...files, future].sort());
  assert.ok(shared.includes(future));
  for (const file of ['menu-restart-dashboard.test.mjs', 'menu-unlock.test.mjs', 'menu.test.mjs']) {
    assert.ok(shared.includes(file), file);
  }
  assert.ok(isolated.includes('admission.test.mjs'));
  assert.throws(() => nativeGroups(files.filter(file => file !== 'admission.test.mjs')));
  const maintenance = ['maintenance-cancel.test.mjs', 'maintenance.test.mjs', 'managed-signals.test.mjs'];
  assert.deepEqual(isolated.filter(name => maintenance.includes(name)).sort(), maintenance);
  for (const file of isolated) {
    const source = await readFile(path.join(directory, file), 'utf8');
    assert.doesNotMatch(source, /--(?:demo-)?mcp-port|--ui-port|\b321[0-3]\b/, file);
    if (maintenance.includes(file)) {
      assert.match(source, /await maintenanceFixture\(t[,)]/, file);
      assert.doesNotMatch(source, /\b(?:fixture|editedFixture)\s*\(/, file);
    } else {
      assert.doesNotMatch(source, /supervisor-fixture|revision-fixture/, file);
    }
  }
  for (const file of shared.filter(name => name !== future)) {
    const source = await readFile(path.join(directory, file), 'utf8');
    assert.doesNotMatch(source, /maintenanceFixture|\b322[013]\b/, file);
  }
});

test('a failure in either native group fails the command after both groups run', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'native-groups-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'native'));
  await copyFile(new URL('./run-native.mjs', import.meta.url), path.join(root, 'run-native.mjs'));
  const run = promisify(execFile);
  for (const fail of ['admission.test.mjs', 'supervisor.test.mjs']) {
    // Use the same launcher with tiny fixtures, never run native binaries on Linux.
    for (const file of [...nativeGroups(files)[1], 'supervisor.test.mjs']) {
      await writeFile(path.join(root, 'native', file),
        `console.log('ran ${file}'); process.exitCode = ${file === fail ? 1 : 0};`);
    }
    await assert.rejects(run(process.execPath, ['run-native.mjs'], {
      cwd: root, timeout: 30000, env: { PATH: process.env.PATH },
    }), error => {
      assert.equal(error.code, 1);
      assert.match(error.stdout, /ran admission\.test\.mjs/);
      assert.match(error.stdout, /ran supervisor\.test\.mjs/);
      return true;
    });
  }
});
