import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';

const apps = path.resolve(import.meta.dirname, '../../apps');
const webRoot = path.join(apps, 'web/test');
const hcp = ['governance-http', 'mcp', 'oauth', 'read', 'source', 'write-http']
  .map(name => path.join(apps, 'backend/test/local-database/hcp-experiment', name + '.spec.ts'));
const browser = ['demo-activity-browser', 'demo-browser', 'hcp-oauth-browser', 'permissions-browser']
  .map(name => path.join(webRoot, name + '.test.mjs'));

// Pin only the time-consuming files. New suites run in the remainder by
// default. A moved or removed pinned file must be reclassified explicitly.
export function partition(files, lane) {
  assert.ok(['sqlite', 'hcp', 'web', 'browser'].includes(lane), 'Unknown test partition');
  const heavy = lane === 'sqlite' || lane === 'hcp' ? hcp : browser;
  const rest = files.filter(file => !heavy.includes(file));
  assert.ok(rest.length && heavy.length, 'Empty test partition');
  assert.equal(new Set(files).size, files.length, 'Duplicate test file');
  assert.deepEqual([...rest, ...heavy].sort(), [...files].sort(), 'Incomplete test partition');
  return lane === 'sqlite' || lane === 'web' ? rest : heavy;
}

export function webArguments(lane) {
  assert.ok(lane === 'web' || lane === 'browser');
  const files = readdirSync(webRoot).filter(name => name.endsWith('.test.mjs')).sort()
    .map(name => path.join(webRoot, name));
  return ['--unhandled-rejections=strict', '--test', '--test-concurrency=2', ...partition(files, lane)];
}

if (import.meta.main) {
  const result = spawnSync(process.execPath, webArguments(process.argv[2]), { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
