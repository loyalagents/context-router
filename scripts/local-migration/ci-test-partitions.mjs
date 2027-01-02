import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { globSync, readdirSync } from 'node:fs';
import path from 'node:path';

const apps = path.resolve(import.meta.dirname, '../../apps');
const webRoot = path.join(apps, 'web/test');
const wrapper = name => path.join(apps, 'backend/test/local-database/hcp-experiment', name + '.spec.ts');
const databaseGroups = {
  hcp: ['mcp', 'oauth', 'read', 'write-http', 'writes'].map(wrapper),
  governance: ['governance-http', 'source'].map(wrapper),
};
const postgresGroups = {
  identity: [path.join(apps, 'backend/test/integration/local-identity.repository.spec.ts')],
};
const webFiles = (...names) => names.map(name => path.join(webRoot, name + '.test.mjs'));
const profileSwitch = 'profile-switch-browser';
const webGroups = {
  browser: webFiles('demo-activity-browser'),
  oauth: webFiles('hcp-oauth-browser'),
  permissions: webFiles('permissions-browser'),
  snapshots: webFiles('saved-snapshot-browser'),
  // Node sorts file paths. Keep the three longer journeys ahead of the session file.
  dashboard: webFiles('demo-browser', 'demo-launch-browser', profileSwitch, 'session-browser'),
  uncertain: webFiles('uncertain-refresh-browser'),
  demo: webFiles('grant-browser'),
  source: webFiles('hcp-source-browser'),
};

const historicalRoot = path.resolve(apps, '../examples/demo-10-2026');
const historicalGroups = {
  'historical-desktop': ['demo.integration', 'desktop-bridge', 'desktop-setup']
    .map(name => path.join(historicalRoot, name + '.test.mjs')),
  home: [path.join(historicalRoot, 'home.test.mjs')],
  recovery: [path.join(historicalRoot, 'recovery.integration.test.mjs')],
};

// Pin only the time-consuming files. New suites run in the remainder by
// default. A moved or removed pinned file must be reclassified explicitly.
export function partition(files, lane) {
  const project = [
    ['sqlite', databaseGroups], ['postgres', postgresGroups],
    ['web', webGroups], ['historical', historicalGroups],
  ].find(([rest, groups]) => lane === rest || Object.hasOwn(groups, lane));
  assert.ok(project, 'Unknown test partition');
  const [remainder, groups] = project;
  const heavy = Object.values(groups).flat();
  const rest = files.filter(file => !heavy.includes(file));
  assert.ok(rest.length && Object.values(groups).every(group => group.length), 'Empty test partition');
  assert.equal(new Set(files).size, files.length, 'Duplicate test file');
  assert.deepEqual([...rest, ...heavy].sort(), [...files].sort(), 'Incomplete test partition');
  return lane === remainder ? rest : groups[lane];
}

const staged = {
  contributor: webFiles('app-contributor-browser'),
  'client-names': webFiles('client-names'),
  boundary: webFiles('contributor-boundary-browser'),
  access: webFiles('contributor-access-browser'),
};

export function webArguments(lane) {
  const serial = Object.hasOwn(staged, lane) || lane === 'web-rest';
  const group = serial ? 'web' : lane;
  assert.ok(group === 'web' || Object.hasOwn(webGroups, group));
  const files = readdirSync(webRoot).filter(name => name.endsWith('.test.mjs')).sort()
    .map(name => path.join(webRoot, name));
  let selected = partition(files, group);
  // The standalone web command keeps the journey extracted from app-contributor.
  // In CI the dashboard command owns it, so web-rest must leave it out.
  if (lane === 'web') selected.push(...webFiles(profileSwitch));
  if (group === 'web') selected.push(...partition(files, 'snapshots'));
  // CI schedules the staged files separately. The standalone web command
  // still runs all of them, including the access and HTTP checks.
  if (serial) {
    const moved = Object.values(staged).flat();
    for (const file of moved) assert.ok(selected.includes(file), 'Missing staged web test: ' + path.basename(file));
    selected = lane === 'web-rest' ? selected.filter(file => !moved.includes(file)) : staged[lane];
    assert.ok(selected.length, 'Empty frontend worker');
    return ['--unhandled-rejections=strict', '--test', '--test-concurrency=1', ...selected];
  }
  return ['--unhandled-rejections=strict', '--test', '--test-concurrency=2', ...selected];
}

export function historicalArguments(lane) {
  assert.ok(lane === 'historical' || Object.hasOwn(historicalGroups, lane));
  const files = globSync('*.test.mjs', { cwd: historicalRoot }).sort().map(name => path.join(historicalRoot, name));
  if (lane === 'historical' || lane === 'historical-desktop') {
    return ['--test', '--test-concurrency=1', ...partition(files, lane)];
  }
  return ['--test', '--test-concurrency=2', ...partition(files, lane)];
}

export function reporterArguments(lane) {
  const reporter = new URL('./ci-frontend-timing.mjs', import.meta.url);
  reporter.searchParams.set('suite', lane);
  const hooks = lane === 'dashboard' || lane === 'uncertain'
    ? ['--import', new URL('./ci-dashboard-timing.mjs', import.meta.url).href] : [];
  return [...hooks, '--test-reporter=spec', '--test-reporter-destination=stdout',
    '--test-reporter=' + reporter.href, '--test-reporter-destination=stdout'];
}

// withFrontendSuites owns command timing, deadlines and temporary directories.
function main() {
  const lane = process.argv[2];
  const args = lane === 'historical' || Object.hasOwn(historicalGroups, lane)
    ? historicalArguments(lane) : webArguments(lane);
  args.unshift(...reporterArguments(lane));
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

if (import.meta.main) main();
