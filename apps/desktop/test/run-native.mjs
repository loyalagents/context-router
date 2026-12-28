import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';

// The three guardian groups have disjoint ports. New files stay in the default
// group (3210–3213) until their fixtures have been reviewed.
const maintenance = [
  'demo-preflight.test.mjs',
  'maintenance-cancel.test.mjs',
  'maintenance.test.mjs',
  'managed-signals.test.mjs',
  'model-cleanup.test.mjs',
  'rotation-cancel.test.mjs',
  'setup-recovery.test.mjs',
];

// Keep real shutdown budgets, simulated clock jumps and publication faults
// serial here while the other groups run on the same Mac.
const lifecycle = [
  'demo-publication.test.mjs',
  'model-process.test.mjs',
  'sleep-clock.test.mjs',
];

// These tests do not use any guardian port range.
const isolated = [
  'admission.test.mjs',
  'control.test.mjs',
  'demo-foreground.test.mjs',
  'demo-launch-request.test.mjs',
  'demo-mode.test.mjs',
  'demo-operation.test.mjs',
  'diagnostics.test.mjs',
  'download-transport.test.mjs',
  'lock-contender.test.mjs',
  'managed-installation-cases.test.mjs',
  'menu-claude-connect.test.mjs',
  'menu-demo-controls.test.mjs',
  'model-cleanup-race.test.mjs',
  'process.test.mjs',
];

export function nativeGroups(files) {
  const pinned = [maintenance, isolated, lifecycle];
  const shared = files.filter(file => !pinned.some(group => group.includes(file)));
  const groups = [shared, ...pinned];
  assert.ok(groups.every(group => group.length), 'All native groups must run');
  assert.equal(new Set(files).size, files.length, 'Duplicate native file');
  assert.deepEqual(groups.flat().sort(), [...files].sort(), 'Invalid native test partition');
  return groups;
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
  // Let every child close on failure.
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
