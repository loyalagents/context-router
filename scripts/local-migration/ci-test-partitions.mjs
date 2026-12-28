import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';

const apps = path.resolve(import.meta.dirname, '../../apps');
const webRoot = path.join(apps, 'web/test');
const wrapper = name => path.join(apps, 'backend/test/local-database/hcp-experiment', name + '.spec.ts');
const databaseGroups = {
  hcp: ['mcp', 'oauth', 'read', 'write-http'].map(wrapper),
  governance: ['governance-http', 'source'].map(wrapper),
};
const postgresGroups = {
  identity: [path.join(apps, 'backend/test/integration/local-identity.repository.spec.ts')],
};
const webFiles = (...names) => names.map(name => path.join(webRoot, name + '.test.mjs'));
const webGroups = {
  browser: webFiles('demo-activity-browser', 'hcp-oauth-browser', 'permissions-browser'),
  dashboard: webFiles('demo-browser', 'demo-launch-browser', 'session-browser'),
  demo: webFiles('grant-browser', 'hcp-source-browser'),
};

// Pin only the time-consuming files. New suites run in the remainder by
// default. A moved or removed pinned file must be reclassified explicitly.
export function partition(files, lane) {
  const project = [['sqlite', databaseGroups], ['postgres', postgresGroups], ['web', webGroups]]
    .find(([rest, groups]) => lane === rest || Object.hasOwn(groups, lane));
  assert.ok(project, 'Unknown test partition');
  const [remainder, groups] = project;
  const heavy = Object.values(groups).flat();
  const rest = files.filter(file => !heavy.includes(file));
  assert.ok(rest.length && Object.values(groups).every(group => group.length), 'Empty test partition');
  assert.equal(new Set(files).size, files.length, 'Duplicate test file');
  assert.deepEqual([...rest, ...heavy].sort(), [...files].sort(), 'Incomplete test partition');
  return lane === remainder ? rest : groups[lane];
}

export function webArguments(lane) {
  assert.ok(lane === 'web' || Object.hasOwn(webGroups, lane));
  const files = readdirSync(webRoot).filter(name => name.endsWith('.test.mjs')).sort()
    .map(name => path.join(webRoot, name));
  return ['--unhandled-rejections=strict', '--test', '--test-concurrency=2', ...partition(files, lane)];
}

if (import.meta.main) {
  const result = spawnSync(process.execPath, webArguments(process.argv[2]), { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
