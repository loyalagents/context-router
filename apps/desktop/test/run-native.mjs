import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';

// Only reviewed fixtures with private resources may overlap the guardian
// tests. New files stay with the serial group sharing ports 3210–3213.
const isolated = [
  'admission.test.mjs',
  'control.test.mjs',
  'demo-foreground.test.mjs',
  'demo-launch-request.test.mjs',
  'demo-mode.test.mjs',
  'demo-operation.test.mjs',
  'demo-publication.test.mjs',
  'diagnostics.test.mjs',
  'download-transport.test.mjs',
  'lock-contender.test.mjs',
  // These guardians use a second, disjoint set of ports (3220, 3221, 3223).
  'maintenance-cancel.test.mjs',
  'maintenance.test.mjs',
  'managed-signals.test.mjs',
  'managed-installation-cases.test.mjs',
  'menu-claude-connect.test.mjs',
  'menu-demo-controls.test.mjs',
  'menu-restart-dashboard.test.mjs',
  'menu-unlock.test.mjs',
  'menu.test.mjs',
  'model-cleanup-race.test.mjs',
  'process.test.mjs',
];

export function nativeGroups(files) {
  const shared = files.filter(file => !isolated.includes(file));
  assert.ok(shared.length && isolated.length, 'Both native groups must run');
  assert.deepEqual([...shared, ...isolated].sort(), [...files].sort(), 'Invalid native test partition');
  return [shared, isolated];
}

if (import.meta.main) {
  const root = path.join(import.meta.dirname, 'native');
  const groups = nativeGroups(readdirSync(root).filter(file => file.endsWith('.test.mjs')).sort());
  const children = groups.map(files => spawn(process.execPath, [
    '--test', '--test-concurrency=1', ...files.map(file => path.join(root, file)),
  ], { stdio: 'inherit' }));
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      process.exitCode = 1;
      for (const child of children) {
        if (child.exitCode === null && child.signalCode === null) child.kill(signal);
      }
    });
  }
  // Neither group short-circuits the other. Let all children close on failure.
  for (const child of children) {
    child.on('error', error => {
      console.error(error);
      process.exitCode = 1;
    });
    child.on('close', code => {
      if (code !== 0) process.exitCode = 1;
    });
  }
}
