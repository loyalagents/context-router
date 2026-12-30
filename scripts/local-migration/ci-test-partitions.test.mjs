import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { historicalArguments, partition, webArguments } from './ci-test-partitions.mjs';

const apps = path.resolve(import.meta.dirname, '../../apps');
const wrapper = name => path.join(apps, 'backend/test/local-database/hcp-experiment', name + '.spec.ts');
const boundaries = ['mcp', 'oauth', 'read', 'write-http', 'writes'].map(wrapper);
const governance = ['governance-http', 'source'].map(wrapper);
const sqlite = [...boundaries, ...governance];
const browser = ['demo-activity-browser', 'hcp-oauth-browser', 'permissions-browser', 'saved-snapshot-browser', 'saved-snapshot-writes-browser']
  .map(name => path.join(apps, 'web/test', name + '.test.mjs'));
const dashboard = ['demo-browser', 'demo-launch-browser', 'session-browser', 'uncertain-refresh-browser']
  .map(name => path.join(apps, 'web/test', name + '.test.mjs'));
const demo = ['grant-browser', 'hcp-source-browser']
  .map(name => path.join(apps, 'web/test', name + '.test.mjs'));

test('all three CI filters cover the complete Jest local-database discovery exactly once', async () => {
  const list = async lane => {
    const args = ['--selectProjects', 'local-database', '--runInBand', '--listTests', '--json'];
    if (lane) args.push('--filter=../../scripts/local-migration/ci-sqlite-filter.cjs');
    const { stdout } = await promisify(execFile)(process.execPath, ['node_modules/jest/bin/jest.js', ...args], {
      cwd: path.join(apps, 'backend'), timeout: 30000, env: { ...process.env, CI_SQLITE_PARTITION: lane },
    });
    return JSON.parse(stdout).sort();
  };
  const all = await list('');
  const workers = await list('sqlite');
  const files = await list('sqlite-files');
  const rest = await list('sqlite-rest');
  assert.deepEqual(files, ['backup', 'bootstrap'].map(name =>
    path.join(apps, 'backend/test/local-database', name + '.spec.ts')));
  assert.ok(rest.includes(wrapper('bootstrap')));
  assert.deepEqual([...files, ...rest].sort(), workers);
  const hcp = await list('hcp');
  const writes = await list('hcp-writes');
  const http = await list('hcp-write-http');
  const reads = await list('hcp-read');
  const serial = await list('hcp-serial');
  assert.deepEqual(writes, [wrapper('writes')]);
  assert.deepEqual(http, [wrapper('write-http')]);
  assert.deepEqual(reads, [wrapper('read')]);
  const oauth = await list('hcp-oauth');
  assert.deepEqual(oauth, [wrapper('oauth')]);
  assert.deepEqual(serial, [wrapper('mcp')]);
  const sqliteJob = [...files, ...rest, ...oauth];
  const hcpJob = [...writes, ...http, ...reads, ...serial];
  const source = await list('governance');
  assert.deepEqual([...sqliteJob, ...hcpJob, ...source].sort(), all);
  assert.deepEqual([...hcpJob, ...oauth].sort(), hcp);
  assert.deepEqual(hcp, boundaries);
  assert.deepEqual(source, governance);
  assert.ok(workers.length > 0);
  assert.deepEqual([...workers, ...hcp, ...source].sort(), all);
});

const identity = [path.join(apps, 'backend/test/integration/local-identity.repository.spec.ts')];

test('PostgreSQL jobs cover the exact integration discovery once, including new suites', async () => {
  const list = async lane => {
    const args = ['--selectProjects', 'integration', '--runInBand', '--listTests', '--json'];
    if (lane) args.push('--filter=../../scripts/local-migration/ci-postgres-filter.cjs');
    const { stdout } = await promisify(execFile)(process.execPath, ['node_modules/jest/bin/jest.js', ...args], {
      cwd: path.join(apps, 'backend'), timeout: 30000, env: { ...process.env, CI_POSTGRES_PARTITION: lane },
    });
    return JSON.parse(stdout).sort();
  };
  const all = await list('');
  const tls = await list('identity');
  const rest = await list('postgres');
  assert.deepEqual(tls, identity);
  assert.ok(rest.length > 0);
  assert.deepEqual([...rest, ...tls].sort(), all);
});

test('all nine commands in the four CI web jobs retain strict settings and cover the full web umbrella exactly once', async () => {
  const root = path.join(apps, 'web/test');
  const all = (await readdir(root)).filter(name => name.endsWith('.test.mjs')).map(name => path.join(root, name)).sort();
  const flags = ['--unhandled-rejections=strict', '--test', '--test-concurrency=2'];
  const main = webArguments('web');
  const pinned = {
    browser: [browser[0]], oauth: [browser[1]], permissions: [browser[2]],
    demo: [demo[0]], source: [demo[1]], dashboard,
  };
  assert.deepEqual(main.slice(0, 3), flags);
  assert.deepEqual(webArguments('snapshots'), [...flags, ...browser.slice(3)]);
  assert.deepEqual(main.slice(-2), browser.slice(3));
  // The pinned Node test runner sorts filenames even with explicit arguments.
  const sorted = main.slice(flags.length).sort().map(file => path.basename(file));
  assert.deepEqual(sorted.slice(0, 2), ['ai-browser.test.mjs', 'app-contributor-browser.test.mjs']);
  for (const file of ['ai-browser', 'client-names', 'client-names-history']) assert.ok(main.includes(path.join(root, file + '.test.mjs')));
  const serial = [...flags.slice(0, 2), '--test-concurrency=1'];
  const journeys = webArguments('contributor');
  const boundary = webArguments('boundary');
  const rest = webArguments('web-rest');
  assert.deepEqual(journeys, [...serial, path.join(root, 'app-contributor-browser.test.mjs')]);
  assert.deepEqual(rest.slice(0, 3), serial);
  assert.deepEqual(boundary, [...serial, path.join(root, 'contributor-boundary-browser.test.mjs')]);
  const discovered = [...journeys.slice(3), ...boundary.slice(3), ...rest.slice(3)];
  assert.deepEqual([...discovered].sort(), main.slice(3).sort());
  for (const [lane, files] of Object.entries(pinned)) {
    const args = webArguments(lane);
    assert.deepEqual(args, [...flags, ...files]);
    discovered.push(...args.slice(flags.length));
  }
  assert.deepEqual(discovered.sort(), all);
  assert.throws(() => webArguments('other'));
  assert.throws(() => webArguments('sqlite'));
});

const historicalRoot = path.resolve(apps, '../examples/demo-10-2026');
const recovery = ['home.test.mjs', 'recovery.integration.test.mjs'].map(file => path.join(historicalRoot, file));

const desktop = ['demo.integration', 'desktop-bridge', 'desktop-setup'].map(name => path.join(historicalRoot, name + '.test.mjs'));

test('historical demo commands cover the original top-level glob once across at most two workers', async () => {
  const all = (await readdir(historicalRoot)).filter(name => !name.startsWith('.') && name.endsWith('.test.mjs'))
    .map(name => path.join(historicalRoot, name)).sort();
  const flags = ['--test', '--test-concurrency=2'];
  const home = historicalArguments('home');
  const moved = historicalArguments('recovery');
  const rest = historicalArguments('historical');
  assert.deepEqual(home, [...flags, recovery[0]]);
  assert.deepEqual(moved, [...flags, recovery[1]]);
  const serial = ['--test', '--test-concurrency=1'];
  const second = historicalArguments('historical-desktop');
  assert.deepEqual(second, [...serial, ...desktop]);
  assert.deepEqual(rest.slice(0, flags.length), serial);
  assert.deepEqual([...rest.slice(flags.length), ...second.slice(flags.length), ...home.slice(flags.length), ...moved.slice(flags.length)].sort(), all);
  for (const invalid of ['web', 'demo', 'other']) assert.throws(() => historicalArguments(invalid));
  for (const lane of ['historical', 'historical-desktop', 'home', 'recovery']) assert.throws(() => webArguments(lane));
});

test('partitioning defaults new files to the remainder and rejects ambiguous or empty inventories', () => {
  for (const [files, lane] of [
    [identity, 'postgres'], [sqlite, 'sqlite'], [[...recovery, ...desktop], 'historical'],
    [[...browser, ...dashboard, ...demo], 'web'],
  ]) {
    const future = path.join(apps, 'future', path.basename(files[0]));
    assert.deepEqual(partition([...files, future], lane), [future]);
    for (const invalid of [[], files, [...files.slice(1), future], [...files.slice(0, -1), future], [...files, future, future], [...files, files[0], future]]) {
      assert.throws(() => partition(invalid, lane));
    }
    for (const missing of files) {
      assert.throws(() => partition([...files.filter(file => file !== missing), future], lane));
    }
    assert.throws(() => partition([...files, future], 'typo'));
  }
});
