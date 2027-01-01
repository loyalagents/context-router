import assert from "node:assert/strict";
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { parse } from "yaml";
import './ci-test-partitions.test.mjs';
import './ci-sqlite-suites.test.mjs';
import './ci-frontend-pair.test.mjs';
import './ci-frontend-overlap.test.mjs';
import './ci-prepare-web.test.mjs';
import './ci-warm-dpkg.test.mjs';
import './ci-web-store.test.mjs';
import './ci-packaging-scratch.test.mjs';
import './ci-apt-mirrors.test.mjs';
import './ci-chromium-fonts.test.mjs';
import './ci-mac-report.test.mjs';
import './ci-mac-queue.test.mjs';

const repositoryRoot = path.resolve(import.meta.dirname, "../..");
const ciPath = path.join(repositoryRoot, ".github/workflows/ci.yml");
const dedicatedPath = path.join(
  repositoryRoot,
  ".github/workflows/local-migration-baseline.yml",
);

// This existing suite is discovered by both the unchanged full gate and the
// nonruntime lane. Temporary Git repositories never modify the caller checkout.
const execFileAsync = promisify(execFile);
const eligiblePaths = [
  'AGENTS.md', 'CLAUDE.md', 'docs/README.md', 'docs/plans/README.md',
  'docs/plans/backlog/stabilization/README.md',
  'docs/plans/backlog/stabilization/agent-efficiency.md',
  'docs/useful/AGENT_WORKFLOW.md', 'print-repo-structure.sh',
  'scripts/print-repo-structure.test.mjs',
];
async function policyFixture(operation) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'ci-selection-'));
  const git = async (...args) => (await execFileAsync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd, encoding: 'utf8', timeout: 30000,
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  })).stdout.trim();
  const put = async (file, content = 'initial\n') => {
    await mkdir(path.dirname(path.join(cwd, file)), { recursive: true });
    await writeFile(path.join(cwd, file), content);
  };
  const commit = async () => { await git('add', '-A'); await git('commit', '-qm', 'fixture'); return git('rev-parse', 'HEAD'); };
  try {
    await git('init', '-q', '-b', 'main');
    await git('config', 'user.name', 'CI Fixture'); await git('config', 'user.email', 'ci@example.invalid');
    await git('config', 'core.filemode', 'true');
    for (const file of [...eligiblePaths, 'README.md', 'apps/backend/source.ts']) await put(file);
    const base = await commit();
    const environment = { GITHUB_EVENT_NAME: 'push', GITHUB_SHA: base, GITHUB_REF: 'refs/heads/main' };
    const event = { before: base, after: base, ref: 'refs/heads/main' };
    const detect = async () => {
      environment.GITHUB_SHA = await git('rev-parse', 'HEAD'); event.after = environment.GITHUB_SHA;
      return (await import('./ci-validation-policy.mjs')).selectValidation({ cwd, environment, event });
    };
    await operation({ cwd, git, put, commit, base, environment, event, detect });
  } finally { await rm(cwd, { recursive: true, force: true }); }
}

import { CI_LANES, classifyChanges, toolingSchedule, validateSelectionResults, workflowOutcomes } from './ci-validation-policy.mjs';

const changed = (file, extra = {}) => ({ file, status: 'M', oldMode: '100644', newMode: '100644', oldBlob: 'a'.repeat(40), newBlob: 'b'.repeat(40), ...extra });
const selected = changes => Object.entries(classifyChanges(changes)).filter(([, value]) => value).map(([lane]) => lane).sort();
const product = ['backend', 'browser', 'dashboard', 'demo', 'desktop', 'eval', 'governance', 'hcp', 'identity', 'packaging', 'postgres', 'sqlite', 'web'];

const linuxProduct = product.filter(lane => lane !== 'desktop');

test('fixed routing covers direct and cross-package consumers without unrelated tooling', () => {
  const cases = [
    ['apps/backend/src/domains/preferences/service.ts', linuxProduct],
    ['apps/backend/test/local-model/fixtures/session-fixture.mjs', [...product, 'restart']],
    ['apps/backend/src/mcp/auth/oauth-metadata.controller.ts', [...linuxProduct, 'restart']],
    ['apps/backend/src/modules/auth/auth.service.ts', [...linuxProduct, 'restart']],
    ['apps/backend/src/bootstrap/hosted-bootstrap.ts', [...linuxProduct, 'restart']],
    ['apps/backend/src/config/preferences.catalog.json', [...linuxProduct, 'restart']],
    ...['apps/backend/src/schema.gql', 'apps/backend/src/main.ts'].map(file => [file, [...linuxProduct, 'restart']]),
    ...['apps/backend/package.json', 'apps/backend/nest-cli.json', 'apps/backend/test/contracts/fixtures/http-contracts.v1.json', 'apps/backend/test/contracts/fixtures/mcp-contract-baseline.json', 'apps/backend/test/local-model/fixtures/qwen35-template.txt'].map(file => [file, [...product, 'restart']]),
    ['apps/web/app/dashboard/page.tsx', ['browser', 'dashboard', 'demo', 'packaging', 'web']],
    ['apps/web/app/globals.css', ['browser', 'dashboard', 'demo', 'packaging', 'web']],
    ['apps/web/test/hcp-source-browser.test.mjs', ['browser', 'dashboard', 'demo', 'web']],
    ['apps/web/lib/auth0.ts', ['browser', 'dashboard', 'demo', 'packaging', 'restart', 'web']],
    ['apps/web/app/api/debug/token/route.ts', ['browser', 'dashboard', 'demo', 'packaging', 'restart', 'web']],
    ['apps/web/middleware.ts', ['backend', 'browser', 'dashboard', 'demo', 'desktop', 'governance', 'hcp', 'packaging', 'restart', 'sqlite', 'web']],
    ['apps/web/hcp-source-browser.mjs', ['backend', 'browser', 'dashboard', 'demo', 'governance', 'hcp', 'packaging', 'sqlite', 'web']],
    ['apps/web/local-ui.mjs', ['backend', 'browser', 'dashboard', 'demo', 'desktop', 'governance', 'hcp', 'packaging', 'sqlite', 'web']],
    ['apps/desktop/native/guardian.m', ['backend', 'browser', 'dashboard', 'demo', 'desktop', 'governance', 'hcp', 'packaging', 'sqlite', 'web']],
    ['examples/demo-10-2026/001_user_001/home.jsonl', ['backend', 'browser', 'dashboard', 'demo', 'desktop', 'governance', 'hcp', 'packaging', 'sqlite', 'web']],
    ['apps/local-orchestrator/test/readme.test.ts', ['orchestrator']],
    ['apps/local-orchestrator/README.md', ['orchestrator']],
    ['examples/eval/scripts/generate.mjs', ['backend', 'eval', 'governance', 'hcp', 'identity', 'postgres', 'sqlite']],
    ['examples/eval/users/elena-marquez/profile.json', ['backend', 'eval', 'governance', 'hcp', 'identity', 'postgres', 'sqlite']],
    ['examples/eval/prompts/mcp-known-schema.md', ['backend', 'eval', 'governance', 'hcp', 'identity', 'postgres', 'sqlite']],
    ['examples/eval/forms/i-9/form.pdf', ['backend', 'eval', 'governance', 'hcp', 'identity', 'packaging', 'postgres', 'restart', 'sqlite']],
    ['examples/eval/users/maya-chen-newhire/corpora/packet-small/validation-report.json', ['backend', 'eval', 'governance', 'harbor', 'hcp', 'identity', 'postgres', 'sqlite']],
    ['examples/eval-harbor/scripts/check_static.sh', ['harbor']],
    ['examples/eval_harbor_agents/agent.py', ['harbor']],
  ];
  for (const [file, lanes] of cases) assert.deepEqual(selected([changed(file)]), [...lanes].sort(), file);
  assert.deepEqual(selected([changed('apps/web/app/globals.css'), changed('apps/local-orchestrator/src/index.ts')]), ['browser', 'dashboard', 'demo', 'orchestrator', 'packaging', 'web']);
});

test('portable changes keep Linux coverage, and a single native input still requires a Mac', () => {
  const isolated = [
    'apps/backend/src/infrastructure/hcp-experiment/disclosure.ts',
    'apps/backend/src/hcp-source.ts',
    'apps/backend/test/local-database/hcp-experiment/read.test.cjs',
    'apps/backend/test/local-database/backup.spec.ts',
    'apps/backend/src/domains/preferences/service.spec.ts',
  ];
  for (const file of isolated) assert.deepEqual(selected([changed(file)]), linuxProduct, file);
  for (const file of ['apps/backend/src/composition/hcp-authorization.ts', 'apps/backend/src/config/hcp-source-tools.ts']) {
    assert.deepEqual(selected([changed(file)]), [...linuxProduct, 'restart'].sort(), file);
  }
  for (const file of ['apps/desktop/test/demo.test.mjs', 'examples/demo-10-2026/002_user_002/work.jsonl']) {
    assert.deepEqual(selected([changed(file)]), ['backend', 'browser', 'dashboard', 'demo', 'governance', 'hcp', 'packaging', 'sqlite', 'web'], file);
  }
  const changes = isolated.map(file => changed(file));
  for (const file of [
    'apps/desktop/test/native/menu.test.mjs', 'apps/desktop/test/fixtures/menu-state.m',
    'apps/desktop/native/menu.m', 'apps/desktop/runtime/managed.mjs', 'apps/desktop/src/package.mjs',
    'apps/backend/src/infrastructure/managed/managed-admission.ts', 'apps/backend/src/modules/auth/local-identity-filesystem.ts',
    'apps/backend/src/infrastructure/storage/sqlite/sqlite-database.ts', 'apps/backend/src/infrastructure/unknown.ts',
    'apps/backend/test/local-model/fixtures/session-fixture.mjs', 'apps/backend/test/fixtures/fake.test.cjs',
    'apps/web/local-ui.mjs', 'examples/demo-10-2026/001_user_001/home.jsonl',
    'examples/demo-10-2026/runtime.mjs', 'scripts/local-migration/ci-validation-policy.mjs', 'pnpm-lock.yaml',
  ]) {
    const lanes = classifyChanges([changed(file)]);
    assert.ok(lanes.backend && lanes.sqlite && lanes.hcp && lanes.governance && lanes.desktop, file);
    assert.ok(classifyChanges([...changes, changed(file)]).desktop, file);
  }
});

test('non-native inputs retain every previously selected Linux job', () => {
  const withoutMac = lanes => lanes.filter(lane => lane !== 'desktop').sort();
  const cases = [
    [CI_LANES, [
      '.dockerignore', '.gcloudignore', 'cloudbuild.yaml', 'cloudrun.env.example',
      'docker-compose.env.example', 'docker-compose.yml', 'test-auth.sh',
      'test-document-upload.sh', 'test-graphql.sh', 'test-vertex-ai.sh',
    ]],
    [[...product, 'restart'], [
      'apps/backend/.env.example', 'apps/backend/Dockerfile', 'apps/backend/docker-compose.test.yml',
      'apps/backend/jest.config.js', 'apps/backend/tsconfig.seed.json',
    ]],
    [product, [
      'apps/backend/test/setup/env.ts', 'apps/backend/test/setup/jest.after-env.ts',
      'apps/backend/test/setup/test-app.ts', 'apps/backend/test/setup/test-database-target.ts',
      'apps/backend/test/setup/test-db.ts',
      'apps/backend/test/eval-runner/harness.ts', 'apps/backend/test/local-ui/synthetic-peer.cjs',
      'apps/backend/test/local-ui/recovery/interrupt.mjs', 'apps/backend/test/local-ui/recovery/profile.mjs',
      'apps/backend/test/local-ui/recovery/snapshot.mjs', 'apps/backend/test/local-ui/recovery/store.mjs',
      'apps/backend/test/local-database/hcp-experiment/remove-child.cjs',
      'apps/backend/test/integration/storage-contracts/local-coordination.contract.ts',
      'apps/backend/test/integration/storage-contracts/postgres-storage.fixture.ts',
      'apps/backend/test/integration/storage-contracts/storage.contract.ts',
    ]],
    [['backend', 'browser', 'dashboard', 'demo', 'governance', 'hcp', 'packaging', 'sqlite', 'web'], [
      'apps/web/.env.example', 'apps/web/.eslintrc.json', 'apps/web/codegen.ts',
      'apps/web/postcss.config.mjs', 'apps/web/tailwind.config.ts',
      'examples/demo-10-2026/recovery.integration.test.mjs', 'examples/demo-10-2026/new.test.mjs',
      'apps/desktop/test/offline/profile-journey.mjs', 'apps/desktop/test/offline/profile-supervision.mjs',
    ]],
  ];
  for (const [lanes, paths] of cases) for (const file of paths) {
    for (const extra of [{}, { status: 'A', oldMode: '000000' }, { status: 'D', newMode: '000000' }]) {
      assert.deepEqual(selected([changed(file, extra)]), withoutMac(lanes), file);
    }
    assert.deepEqual(selected([changed(file, { newMode: '120000' })]), [...CI_LANES].sort(), file);
  }
  const deployment = ['cloudbuild.yaml', 'cloudrun.env.example', '.gcloudignore', 'docs/useful/LOCAL_UI.md'].map(file => changed(file));
  assert.deepEqual(selected(deployment), withoutMac(CI_LANES));
  for (const file of [
    'cloudbuild-other.yaml', 'apps/backend/test/setup/unknown.ts', 'apps/backend/src/bootstrap/local-ui.ts',
    'apps/backend/test/local-mcp/fixtures/pilot-loss-proxy.mjs', 'apps/backend/scripts/demo/clients.mjs',
    'apps/backend/prisma/schema.prisma', 'apps/backend/tsconfig.json', 'apps/web/next.config.mjs',
    'apps/desktop/test/offline/recovery/review.mjs', 'apps/desktop/test/run-native.mjs',
    'apps/desktop/test/native/guardian.test.mjs', 'examples/demo-10-2026/runtime.mjs',
    '.github/workflows/native-qualification.yml', 'scripts/local-migration/ci-build-desktop.mjs',
  ]) assert.deepEqual(selected([...deployment, changed(file)]), [...CI_LANES].sort(), file);
});

test('the consumer map separates indirect backend integration from direct native inputs', () => {
  const linux = CI_LANES.filter(lane => lane !== 'desktop').sort();
  const ordinary = ['domains/documents/read.ts', 'modules/workflow/service.ts',
    'infrastructure/storage/postgres/repository.ts', 'local-ui/handler.ts'];
  for (const source of ordinary) {
    assert.deepEqual(selected([changed('apps/backend/src/' + source)]), linuxProduct);
  }
  const helpers = ['ci-apt-mirrors.mjs', 'ci-install-chromium.mjs', 'ci-prepare-web.sh',
    'ci-web-store.mjs', 'ci-chromium-fonts.mjs', 'ci-frontend-pair.mjs', 'ci-frontend-overlap.mjs',
    'ci-test-partitions.mjs', 'ci-test-partitions.test.mjs', 'ci-path-filters.test.mjs', 'ci-governance.mjs',
    'ci-postgres-filter.cjs', 'ci-sqlite-filter.cjs', 'ci-packaging-scratch.sh', 'ci-packaging-scratch.test.mjs'];
  for (const helper of helpers) {
    assert.deepEqual(selected([changed('scripts/local-migration/' + helper)]), linux);
  }
  const mixed = [changed('scripts/local-migration/ci-prepare-web.sh'), changed('apps/backend/src/main.ts')];
  for (const source of ['domains/shared/ports/ai.tokens.ts', 'modules/permission-grant/grant-decision.ts',
    'modules/auth/local-identity-admin.cli.ts', 'modules/auth/local-identity-filesystem.ts', 'local-mcp.ts',
    'bootstrap/local-ui.ts', 'infrastructure/local-model/engine/pdf-process.mjs',
    'domains/preferences/fixtures/shared.ts', 'modules/auth/__fixtures__/native.json',
    'modules/permissions/__fixtures__/helper.test.mjs', 'modules/preferences/worker.m',
    'infrastructure/managed/managed-prepare.ts',
    'infrastructure/storage/sqlite/sqlite-schema.ts', 'new-owner/service.ts']) {
    assert.deepEqual(selected([...mixed, changed('apps/backend/src/' + source)]), [...CI_LANES].sort(), source);
  }
  for (const file of ['apps/desktop/native/guardian.m', 'scripts/local-migration/ci-build-desktop.mjs',
    'apps/backend/test/local-database/hcp-experiment/authorization-child.cjs',
    'apps/backend/test/local-ui/recovery/unknown.mjs', 'apps/desktop/test/offline/recovery/review.mjs',
    'apps/backend/prisma/schema.prisma', '.github/workflows/mac-qualification-report.yml', 'pnpm-lock.yaml']) {
    assert.deepEqual(selected([...mixed, changed(file)]), [...CI_LANES].sort());
  }
  assert.deepEqual(selected([changed('apps/backend/src/main.ts', { newMode: '100755' })]), [...CI_LANES].sort());
});

test('a ready deployment PR skips only Mac and moving a native input still requires it', async () => {
  await policyFixture(async f => {
    await f.put('cloudbuild.yaml'); await f.put('apps/desktop/native/menu.m');
    const base = await f.commit();
    await f.git('switch', '-qc', 'feature');
    await f.put('cloudbuild.yaml', 'updated'); await f.put('docs/useful/LOCAL_UI.md');
    const head = await f.commit();
    Object.assign(f.environment, { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/1/merge' });
    f.event.action = 'ready_for_review';
    const pr = f.event.pull_request = { draft: false, base: { sha: base, ref: 'main' }, head: { sha: head } };
    const merge = async () => {
      await f.git('switch', '-q', 'main');
      await f.git('merge', '--no-ff', '-qm', 'test merge', 'feature');
      return f.detect();
    };
    const ready = await merge();
    assert.equal(ready.preview, false);
    assert.deepEqual(ready.lanes, Object.fromEntries(CI_LANES.map(name => [name, name !== 'desktop'])));
    const exported = { profile: ready.profile, binding: ready.binding, lanes: ready.lanes };
    const results = { selection: 'success', contracts: 'success',
      ...Object.fromEntries(CI_LANES.map(name => [name, name === 'desktop' ? 'skipped' : 'success'])) };
    validateSelectionResults(ready, exported, results);
    assert.throws(() => validateSelectionResults(ready, exported, { ...results, packaging: 'skipped' }));
    await f.git('switch', '-q', 'feature');
    await f.git('mv', 'apps/desktop/native/menu.m', '.gcloudignore');
    pr.head.sha = await f.commit();
    pr.base.sha = await f.git('rev-parse', 'main');
    const mixed = await merge();
    assert.equal(mixed.lanes.desktop, true);
    assert.throws(() => validateSelectionResults(mixed, {
      profile: mixed.profile, binding: mixed.binding, lanes: mixed.lanes,
    }, results));
  });
});

test('unknown/shared/mechanism inputs and unsafe path/type/mode changes run every lane', () => {
  for (const file of ['.github/workflows/ci.yml', '.github/workflows/local-migration-baseline.yml', '.nvmrc', '.npmrc',
    'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'scripts/check-toolchain.mjs',
    'scripts/local-migration/installation/artifact-preflight.mjs', 'scripts/hcp/host-boundary.mjs',
    'docs/current/local-migration-contract-baseline.json', 'docs/evidence/fixture.md', 'unknown.md',
    'docs/current/guide.md.js', 'docs/current/guide name.md', 'docs/current/bad\n::warning::injected.md']) {
    assert.deepEqual(selected([changed(file)]), [...CI_LANES].sort(), file);
  }
  for (const extra of [{ status: 'T', newMode: '120000' }, { newMode: '100755' }, { oldMode: '160000', newMode: '160000' }]) {
    assert.deepEqual(selected([changed('apps/web/app/page.tsx', extra)]), [...CI_LANES].sort());
    assert.deepEqual(selected([changed('apps/desktop/test/demo.test.mjs', extra)]), [...CI_LANES].sort());
  }
  assert.deepEqual(selected([]), [...CI_LANES].sort());
});

test('maintained documentation additions, deletion and both move endpoints need only consumers', async () => {
  for (const file of [...eligiblePaths, 'README.md', 'docs/current/new.md', 'docs/plans/active/area/README.md']) {
    assert.deepEqual(selected([changed(file)]), [], file);
  }
  for (const extra of [{ status: 'A', oldMode: '000000', oldBlob: '0'.repeat(40) }, { status: 'D', newMode: '000000', newBlob: '0'.repeat(40) }]) {
    assert.deepEqual(selected([changed('docs/current/guide.md', extra)]), []);
  }
  assert.deepEqual(selected([changed('docs/current/guide.md', { oldMode: '100755', newMode: '100755' })]), [...CI_LANES].sort());
  await policyFixture(async f => {
    await f.put('docs/current/new.md'); await f.commit();
    assert.equal((await f.detect()).profile, 'nonruntime');
    f.event.before = await f.git('rev-parse', 'HEAD');
    await rename(path.join(f.cwd, 'docs/current/new.md'), path.join(f.cwd, 'docs/current/moved.md')); await f.commit();
    assert.equal((await f.detect()).profile, 'nonruntime');
    f.event.before = await f.git('rev-parse', 'HEAD');
    await rename(path.join(f.cwd, 'docs/current/moved.md'), path.join(f.cwd, 'runtime.md')); await f.commit();
    assert.equal((await f.detect()).profile, 'full');
  });
});

test('draft previews defer only native work and cannot qualify a review-ready revision', async () => {
  await policyFixture(async f => {
    await f.git('switch', '-qc', 'feature');
    await f.put('.github/workflows/local-migration-baseline.yml');
    const head = await f.commit();
    await f.git('switch', '-q', 'main');
    await f.git('merge', '--no-ff', '-qm', 'test merge', 'feature');
    Object.assign(f.environment, { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/1/merge' });
    const pr = f.event.pull_request = { draft: true, base: { sha: f.base, ref: 'main' }, head: { sha: head } };
    for (const action of ['opened', 'synchronize', 'reopened']) {
      f.event.action = action;
      const preview = await f.detect();
      assert.equal(preview.reason, 'draft-preview');
      assert.deepEqual(preview.lanes, Object.fromEntries(CI_LANES.map(name => [name, name !== 'desktop'])));
      const exported = { profile: preview.profile, binding: preview.binding, lanes: preview.lanes };
      const results = { selection: 'success', contracts: 'success',
        ...Object.fromEntries(CI_LANES.map(name => [name, name === 'desktop' ? 'skipped' : 'success'])) };
      validateSelectionResults(preview, exported, results);
      assert.throws(() => validateSelectionResults(preview, exported, { ...results, demo: 'skipped' }));
      f.event.action = 'ready_for_review';
      const ready = await f.detect();
      f.environment.CI_MAC_SCHEDULE = 'release-only';
      const productReady = await f.detect();
      assert.deepEqual(productReady.lanes, preview.lanes);
      assert.notEqual(productReady.binding, preview.binding);
      assert.notEqual(productReady.binding, ready.binding);
      assert.equal(productReady.preview, false);
      assert.throws(() => validateSelectionResults(productReady, exported, results));
      delete f.environment.CI_MAC_SCHEDULE;
      assert.equal(ready.profile, 'full');
      assert.equal(ready.lanes.desktop, true);
      assert.throws(() => validateSelectionResults(ready, exported, results));
      assert.throws(() => validateSelectionResults(ready, {
        profile: ready.profile, binding: ready.binding, lanes: ready.lanes,
      }, results));
    }
    f.event.action = 'synchronize';
    for (const draft of [undefined, null, false, 'true', 1]) {
      pr.draft = draft;
      assert.equal((await f.detect()).profile, 'full');
    }
  });
});

test('PR comparison includes both branch changes and the actual test merge', async () => {
  await policyFixture(async f => {
    await f.git('switch', '-qc', 'feature'); await f.put('AGENTS.md', 'branch\n'); const head = await f.commit();
    await f.git('switch', '-q', 'main'); await f.git('merge', '--no-ff', '-qm', 'test merge', 'feature');
    Object.assign(f.environment, { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/1/merge' });
    f.event.pull_request = { base: { sha: f.base, ref: 'main' }, head: { sha: head } };
    assert.equal((await f.detect()).profile, 'nonruntime');
    await f.put('apps/backend/source.ts', 'merge-only change\n');
    await f.git('add', '-A'); await f.git('commit', '--amend', '-qm', 'merge result');
    assert.equal((await f.detect()).profile, 'selective');
    f.event.pull_request.head.sha = f.base;
    await assert.rejects(f.detect, /checkout/);
  });
  await policyFixture(async f => {
    await f.git('switch', '-qc', 'feature'); await f.put('AGENTS.md', 'branch\n'); const head = await f.commit();
    await f.git('switch', '-q', 'main'); await f.put('CLAUDE.md', 'advanced\n'); await f.commit();
    await f.git('merge', '--no-ff', '-qm', 'regenerated test merge', 'feature');
    Object.assign(f.environment, { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/1/merge' });
    f.event.pull_request = { base: { sha: f.base, ref: 'main' }, head: { sha: head } };
    assert.equal((await f.detect()).reason, 'advanced-base');
  });
});

test('push comparison accepts merge and squash results with a verified ancestor', async () => {
  for (const squash of [false, true]) await policyFixture(async f => {
    await f.git('switch', '-qc', 'feature'); await f.put('AGENTS.md', 'branch\n'); await f.commit();
    await f.git('switch', '-q', 'main');
    if (squash) { await f.git('merge', '--squash', 'feature'); await f.commit(); }
    else await f.git('merge', '--no-ff', '-qm', 'merge', 'feature');
    assert.equal((await f.detect()).profile, 'nonruntime');
  });
});

// The workflow run's head_sha is the PR branch tip, not the tested merge.
// GitHub may return an empty workflow_run.pull_requests after merge.
function nativeHistory({ base, head, merge, tree, checkout }) {
  const repo = { full_name: 'owner/product' };
  const passed = { status: 'completed', conclusion: 'success' };
  const pr = { number: 42, state: 'closed', merged_at: '2026-12-15T19:40:00Z', merge_commit_sha: checkout,
    base: { repo, ref: 'main', sha: base }, head: { repo, sha: head } };
  const run = { ...passed, id: 70, run_attempt: 2, event: 'pull_request', head_sha: head, repository: repo,
    head_repository: repo, path: '.github/workflows/local-migration-baseline.yml', pull_requests: [] };
  const job = { ...passed, id: 80, run_id: 70, run_attempt: 2, head_sha: head, labels: ['macos-15'], name: 'desktop-native',
    steps: ['Check out ' + merge + ' for refs/pull/42/merge', 'Assert supported native architecture',
      'Build native guardian and shell', 'Headless native fixtures'].map(name => ({ name, ...passed })) };
  const commit = { sha: merge, tree: { sha: tree }, parents: [{ sha: base }, { sha: head }] };
  return { pr, run, job, commit };
}

function githubFixture({ pr, run, job, commit }) {
  return {
    ['commits/' + pr.merge_commit_sha + '/pulls?per_page=2']: [pr],
    ['actions/workflows/local-migration-baseline.yml/runs?event=pull_request&head_sha=' + pr.head.sha + '&per_page=2']:
      { total_count: 1, workflow_runs: [run] },
    ['actions/runs/' + run.id + '/jobs?filter=latest&per_page=100']: { total_count: 1, jobs: [job] },
    ['git/commits/' + commit.sha]: commit,
  };
}

test('only a proven earlier draft may accompany a single qualifying Mac run', async () => {
  const { verifiedNativePass } = await import('./ci-native-reuse.mjs');
  const ids = Object.fromEntries(['base', 'head', 'merge', 'tree', 'checkout'].map((key, i) => [key, String(i + 1).repeat(40)]));
  const check = records => verifiedNativePass({ ...ids, repository: 'owner/product', github: async key => records[key] });
  const valid = nativeHistory(ids);
  Object.assign(valid.run, { display_title: 'Product CI', run_number: 10 });
  const preview = { ...valid.run, id: 60, run_number: 9, display_title: 'Draft preview refs/pull/42/merge' };
  const mac = { ...valid.job, run_id: 60, conclusion: 'skipped', steps: [] };
  const verdict = { ...mac, name: 'draft-linux-preview', conclusion: 'success' };
  const build = (run = preview, native = mac, aggregate = verdict) => {
    const records = githubFixture(valid);
    const list = Object.values(records).find(entry => entry.workflow_runs);
    list.workflow_runs.push(run);
    list.total_count++;
    records['actions/runs/60/jobs?filter=latest&per_page=100'] = { total_count: 2, jobs: [native, aggregate] };
    return records;
  };
  assert.equal((await check(build())).job, 80);
  const stale = structuredClone(build());
  Object.values(stale).find(entry => entry.workflow_runs).workflow_runs[0].display_title = 'Product CI refs/pull/42/merge';
  assert.equal(await check(stale), null);
  for (const bad of [{ run_number: 11 }, { display_title: 'Draft preview refs/pull/1/merge' },
    { status: 'in_progress' }, { head_sha: ids.merge }, { event: 'push' }, { head_repository: null }]) {
    assert.equal(await check(build({ ...preview, ...bad })), null);
  }
  for (const bad of [{ conclusion: 'success' }, { run_id: 70 }, { run_attempt: 1 }]) {
    assert.equal(await check(build(preview, { ...mac, ...bad })), null);
  }
  assert.equal(await check(build(preview, mac, { ...verdict, name: 'local-migration-baseline' })), null);
});

test('only an independently verified PR test merge can replace native work on a main push', async () => {
  const { selectValidation } = await import('./ci-validation-policy.mjs');
  for (const squash of [true, false]) await policyFixture(async f => {
    await f.git('switch', '-qc', 'feature');
    await f.put('apps/desktop/native/menu.m'); const head = await f.commit();
    await f.git('switch', '-q', 'main');
    await f.git('merge', '--no-ff', '-qm', 'test merge', 'feature');
    const merge = await f.git('rev-parse', 'HEAD');
    const tree = await f.git('rev-parse', 'HEAD^{tree}');
    await f.git('switch', '-qc', 'landed', f.base);
    if (squash) { await f.git('merge', '--squash', 'feature'); await f.commit(); }
    else await f.git('merge', '--no-ff', '-qm', 'real merge', 'feature');
    const normal = await f.detect();
    assert.equal(normal.lanes.desktop, true);
    const data = nativeHistory({ base: f.base, head, merge, tree, checkout: normal.checkoutSha });
    const args = { cwd: f.cwd, event: f.event, environment: { ...f.environment, GITHUB_REPOSITORY: 'owner/product' } };
    const select = (records, override = {}) => selectValidation({ ...args, github: async key => records[key], ...override });
    const records = githubFixture(data);
    const reused = await select(records);
    assert.deepEqual(reused.lanes, { ...normal.lanes, desktop: false });
    assert.notEqual(reused.binding, normal.binding);
    assert.equal(reused.nativeReuse.tree, tree);
    assert.equal(reused.nativeReuse.merge, merge);
    assert.equal(reused.nativeReuse.job, 80);
    const exported = { profile: reused.profile, lanes: reused.lanes, binding: reused.binding };
    const outcomes = { selection: 'success', contracts: 'success',
      ...Object.fromEntries(CI_LANES.map(lane => [lane, reused.lanes[lane] ? 'success' : 'skipped'])) };
    assert.doesNotThrow(() => validateSelectionResults(reused, exported, outcomes));
    assert.throws(() => validateSelectionResults(normal, exported, outcomes));
    for (const desktop of ['failure', 'cancelled', 'abandoned', undefined]) {
      assert.throws(() => validateSelectionResults(reused, exported, { ...outcomes, desktop }));
    }
    const changedJob = structuredClone(data); changedJob.job.id++;
    const other = await select(githubFixture(changedJob));
    assert.throws(() => validateSelectionResults(other, exported, outcomes));
    const forced = await select(records, { event: { ...f.event, forced: true } });
    assert.deepEqual(forced, normal);
    await f.git('checkout', '-q', merge);
    let requests = 0;
    const pr = await select(records, { environment: { ...args.environment, GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_REF: 'refs/pull/42/merge', GITHUB_SHA: merge },
      event: { pull_request: { base: data.pr.base, head: data.pr.head } }, github: () => { requests++; } });
    assert.equal(pr.lanes.desktop, true);
    assert.equal(requests, 0);
  });
});

test('stale, missing or ambiguous GitHub results never grant a native exemption', async () => {
  const { verifiedNativePass } = await import('./ci-native-reuse.mjs');
  const ids = { base: 'a'.repeat(40), head: 'b'.repeat(40), merge: 'c'.repeat(40), tree: 'd'.repeat(40), checkout: 'e'.repeat(40) };
  const check = records => verifiedNativePass({ ...ids, repository: 'owner/product', github: async key => records[key] });
  const valid = nativeHistory(ids);
  const original = githubFixture(valid);
  assert.ok(await check(original));
  for (const corrupt of [
    x => x.pr.merged_at = null, x => x.pr.merged_at = 'invalid', x => x.pr.base.ref = 'other', x => x.pr.base.sha = ids.head,
    x => x.pr.merge_commit_sha = ids.head, x => x.pr.head.repo = { full_name: 'other/product' },
    x => x.run.head_sha = ids.merge, x => x.run.path = '.github/workflows/ci.yml',
    x => x.run.head_repository = { full_name: 'fork/product' }, x => x.run.event = 'push',
    x => x.run.status = 'in_progress', x => x.run.conclusion = 'failure',
    x => x.job.run_id++, x => x.job.run_attempt--, x => x.job.labels = ['ubuntu-latest'],
    x => x.job.name = 'other', x => x.job.conclusion = 'skipped', x => x.job.conclusion = 'cancelled',
    x => x.job.steps.pop(), x => x.job.steps[2].conclusion = 'failure',
    x => x.job.steps[0].name = 'Check out ' + ids.merge + ' for refs/pull/43/merge',
    x => x.commit.parents.reverse(), x => x.commit.parents.pop(), x => x.commit.sha = ids.head,
    x => x.commit.tree.sha = ids.head,
  ]) {
    // Keep the same request keys when corrupting the response fields.
    const data = structuredClone(valid);
    const records = githubFixture(data);
    corrupt(data);
    assert.equal(await check(records), null, String(corrupt));
  }
  for (const key of Object.keys(original)) {
    assert.equal(await check({ ...original, [key]: undefined }), null);
  }
  for (const key of Object.keys(original).slice(0, 3)) {
    const copy = structuredClone(original);
    const list = copy[key].jobs ?? copy[key].workflow_runs ?? copy[key];
    list.push(list[0]);
    if (!Array.isArray(copy[key])) copy[key].total_count++;
    assert.equal(await check(copy), null);
  }
  assert.equal(await verifiedNativePass({ ...ids, repository: 'owner/product',
    github: async () => { throw new Error('API unavailable'); } }), null);
});

test('valid criss-cross PR history requires full qualification and binds every merge base', async () => {
  await policyFixture(async f => {
    const policy = await import('./ci-validation-policy.mjs');
    await f.git('switch', '-qc', 'feature'); await f.put('AGENTS.md', 'left\n'); const left = await f.commit();
    await f.git('switch', '-q', 'main'); await f.put('CLAUDE.md', 'right\n'); const right = await f.commit();
    await f.git('switch', '-q', 'feature'); await f.git('merge', '--no-ff', '-qm', 'cross left', right);
    await f.put('AGENTS.md', 'eligible content after crossing\n'); const head = await f.commit();
    await f.git('switch', '-q', 'main'); await f.git('merge', '--no-ff', '-qm', 'cross right', left);
    const base = await f.git('rev-parse', 'HEAD');
    assert.deepEqual((await f.git('merge-base', '--all', base, head)).split('\n').sort(), [left, right].sort());
    await f.git('merge', '--no-ff', '-qm', 'test merge', head);
    Object.assign(f.environment, { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/1/merge' });
    f.event.pull_request = { base: { sha: base, ref: 'main' }, head: { sha: head } };
    const selected = await f.detect();
    assert.equal(selected.profile, 'full'); assert.equal(selected.reason, 'ambiguous-base');
    assert.equal(selected.baseSha, base); assert.deepEqual(selected.paths, ['AGENTS.md']);
    const withBases = bases => policy.selectValidation({ cwd: f.cwd, environment: f.environment, event: f.event,
      git: args => args[0] === 'merge-base' && args[1] === '--all' ? Promise.resolve(bases.join('\n') + '\n') : policy.runGit(f.cwd, args) });
    assert.equal((await withBases([right, left])).binding, selected.binding, 'ordering is not identity');
    assert.notEqual((await withBases([right, f.base])).binding, selected.binding, 'different bases change identity');
    const exported = { profile: selected.profile, binding: selected.binding, lanes: selected.lanes };
    const outcomes = { selection: 'success', contracts: 'success', ...Object.fromEntries(policy.CI_LANES.map(lane => [lane, 'success'])) };
    assert.doesNotThrow(() => policy.validateSelectionResults(selected, exported, outcomes));
    for (const lane of policy.CI_LANES) assert.throws(() => policy.validateSelectionResults(selected, exported, { ...outcomes, [lane]: 'skipped' }));
  });
});

test('unavailable, nonancestor, malformed, shallow and unsupported comparisons fail closed', async () => {
  await policyFixture(async f => {
    await f.put('AGENTS.md', 'changed\n'); await f.commit();
    const policy = await import('./ci-validation-policy.mjs'); await f.detect();
    for (const before of ['', '0'.repeat(40), 'f'.repeat(40), 'HEAD']) {
      await assert.rejects(policy.selectValidation({ cwd: f.cwd, environment: f.environment, event: { ...f.event, before } }));
    }
    for (const name of ['merge_group', 'workflow_dispatch', 'pull_request_target']) {
      await assert.rejects(policy.selectValidation({ cwd: f.cwd, environment: { ...f.environment, GITHUB_EVENT_NAME: name }, event: f.event }), /event/);
    }
    await assert.rejects(policy.selectValidation({ cwd: f.cwd, environment: { ...f.environment, GITHUB_SHA: f.base }, event: f.event }), /checkout/);
    await assert.rejects(policy.selectValidation({ cwd: f.cwd, environment: f.environment, event: { ...f.event, after: f.base } }), /checkout/);
    await assert.rejects(policy.selectValidation({ cwd: f.cwd, environment: f.environment, event: { ...f.event, ref: 'refs/heads/other' } }), /event/);
    await assert.rejects(policy.selectValidation({ cwd: f.cwd,
      environment: { ...f.environment, GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/1/merge' },
      event: { pull_request: { base: { sha: f.base, ref: 'main' }, head: { sha: f.environment.GITHUB_SHA } } },
    }), /checkout/, 'one-parent PR checkout is not a test merge');
    await f.put('AGENTS.md', 'dirty\n'); await assert.rejects(f.detect, /clean/);
    await f.git('reset', '--hard', 'HEAD');
    await writeFile(path.join(f.cwd, '.git/shallow'), f.environment.GITHUB_SHA + '\n');
    await assert.rejects(f.detect, /history/); await rm(path.join(f.cwd, '.git/shallow'));
    const head = await f.git('rev-parse', 'HEAD');
    await f.git('switch', '-qc', 'other', f.base); await f.put('CLAUDE.md', 'diverged\n');
    const other = await f.commit(); await f.git('checkout', '-q', head); f.event.before = other;
    await assert.rejects(f.detect, /base/);
  });
});

test('incomplete Git data, command failures and malformed bases never produce exemptions', async () => {
  await policyFixture(async f => {
    await f.put('AGENTS.md', 'changed\n'); await f.commit(); await f.detect();
    const policy = await import('./ci-validation-policy.mjs');
    for (const output of ['', ':100644 100644 ' + 'a'.repeat(40) + ' ' + 'b'.repeat(40) + ' M\0AGENTS.md', 'truncated\0']) {
      const git = async args => args.includes('--raw') ? output : policy.runGit(f.cwd, args);
      if (output === '') assert.equal((await policy.selectValidation({ cwd: f.cwd, environment: f.environment, event: f.event, git })).profile, 'full');
      else await assert.rejects(policy.selectValidation({ cwd: f.cwd, environment: f.environment, event: f.event, git }), /diff/);
    }
    await assert.rejects(policy.selectValidation({ cwd: f.cwd, environment: f.environment, event: f.event, git: async () => { throw new Error('maxBuffer exceeded'); } }));
    const failedDiff = async args => {
      if (args.includes('--raw')) throw new Error('Git diff failed with partial stdout');
      return policy.runGit(f.cwd, args);
    };
    await assert.rejects(policy.selectValidation({ cwd: f.cwd, environment: f.environment, event: f.event, git: failedDiff }));
    await f.git('switch', '-qc', 'feature'); await f.put('CLAUDE.md', 'pr\n'); const head = await f.commit();
    await f.git('switch', '-q', 'main'); const base = await f.git('rev-parse', 'HEAD');
    await f.git('merge', '--no-ff', '-qm', 'merge', 'feature');
    Object.assign(f.environment, { GITHUB_EVENT_NAME: 'pull_request', GITHUB_SHA: await f.git('rev-parse', 'HEAD'), GITHUB_REF: 'refs/pull/1/merge' });
    f.event.pull_request = { base: { sha: base, ref: 'main' }, head: { sha: head } };
    for (const output of ['', base + '\n' + base + '\n', base + '\ninvalid\n']) {
      const git = async args => args[0] === 'merge-base' && args[1] === '--all' ? output : policy.runGit(f.cwd, args);
      await assert.rejects(policy.selectValidation({ cwd: f.cwd, environment: f.environment, event: f.event, git }), /base/);
    }
  });
});

test('Git output overflow rejects the actual subprocess rather than accepting partial stdout', async () => {
  await policyFixture(async f => {
    await f.put('large.txt', 'x'.repeat(8 * 1024 * 1024 + 1024)); await f.commit();
    const { runGit } = await import('./ci-validation-policy.mjs');
    await assert.rejects(runGit(f.cwd, ['show', 'HEAD:large.txt']), error => error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER');
  });
});

test('invalid UTF-8 Git output fails with a safe encoding category', async () => {
  await policyFixture(async f => {
    await f.put('binary.dat', Buffer.from([0xff])); await f.commit();
    const { runGit } = await import('./ci-validation-policy.mjs');
    await assert.rejects(runGit(f.cwd, ['show', 'HEAD:binary.dat']), /Git output encoding.*UTF-8/);
  });
});


test('aggregate rejects failed/cancelled/missing/unexpected outcomes and changed selection', () => {
  for (const changes of [[changed('README.md')], [changed('apps/web/app/page.tsx')], []]) {
    const lanes = classifyChanges(changes);
    const profile = Object.values(lanes).every(Boolean) ? 'full' : Object.values(lanes).some(Boolean) ? 'selective' : 'nonruntime';
    const selection = { profile, lanes, binding: 'a'.repeat(64) };
    const outcomes = { selection: 'success', contracts: 'success', ...Object.fromEntries(CI_LANES.map(lane => [lane, lanes[lane] ? 'success' : 'skipped'])) };
    assert.doesNotThrow(() => validateSelectionResults(selection, selection, outcomes));
    for (const key of Object.keys(outcomes)) for (const result of ['failure', 'cancelled', 'skipped', 'success', '', undefined, 'neutral']) {
      if (result !== outcomes[key]) assert.throws(() => validateSelectionResults(selection, selection, { ...outcomes, [key]: result }));
    }
    for (const exported of [{}, { ...selection, binding: 'b'.repeat(64) }, { ...selection, lanes: {} }]) {
      assert.throws(() => validateSelectionResults(selection, exported, outcomes));
    }
  }
});

test('Mac builds overlap with the same commands, isolated production setting and five-minute limits', async () => {
  const { buildDesktop } = await import('./ci-build-desktop.mjs');
  const calls = [];
  const gate = Promise.withResolvers();
  const controller = new AbortController();
  const building = buildDesktop(controller.signal, (argv, options) => {
    calls.push([argv.join(' '), options.env.NODE_ENV, options.timeoutMs, options.signal]);
    return gate.promise;
  });
  await new Promise(resolve => setImmediate(resolve));
  const started = calls.length;
  gate.resolve();
  await building;
  assert.equal(started, 2, 'Both builds must start before either completes');
  assert.deepEqual(calls, [
    ['pnpm --filter backend build', 'production', 300_000, controller.signal],
    ['pnpm --filter desktop build:native', process.env.NODE_ENV, 300_000, controller.signal],
  ]);
});

for (const scenario of ['backend', 'desktop', 'both', 'interrupt']) {
  test('parallel Mac builds wait for both commands and report failure on ' + scenario, async () => {
    const { buildDesktop } = await import('./ci-build-desktop.mjs');
    const controller = new AbortController();
    const gate = Promise.withResolvers();
    const finished = [];
    let settled = false;
    const building = buildDesktop(controller.signal, async (argv, { signal }) => {
      const project = argv[2];
      const firstFailure = scenario === 'both' ? 'backend' : scenario;
      if (project !== firstFailure) await gate.promise;
      finished.push(project);
      signal.throwIfAborted();
      if (scenario === project || scenario === 'both') throw new Error(project);
    }).finally(() => { settled = true; });
    const rejected = assert.rejects(building, error => {
      if (scenario === 'interrupt') return error === controller.signal.reason;
      if (scenario === 'both') assert.deepEqual(error.errors.map(e => e.message), ['backend', 'desktop']);
      else assert.match(error.message, new RegExp(scenario));
      return true;
    });
    if (scenario === 'interrupt') controller.abort(new Error('stop'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false);
    gate.resolve();
    await rejected;
    assert.deepEqual(finished.sort(), ['backend', 'desktop']);
  });
}

test('main workflow routes every lane, binds immutable checkout and aggregates all outcomes', async () => {
  const workflow = parse(await readFile(dedicatedPath, 'utf8'));
  assert.deepEqual(workflow.on, { push: { branches: ['main'] }, pull_request: { types: ['opened', 'synchronize', 'reopened', 'ready_for_review'], branches: ['main'] } });
  const direct = CI_LANES.filter(lane => !['orchestrator', 'eval', 'harbor'].includes(lane));
  const jobs = ['validation-selection', 'contracts', ...direct, 'tooling', 'tooling-selective'];
  assert.deepEqual(Object.keys(workflow.jobs).sort(), [...jobs, 'local-migration-baseline'].sort());
  for (const lane of direct) {
    const job = workflow.jobs[lane];
    assert.equal(job.needs, 'validation-selection');
    assert.equal(job.if, lane === 'desktop'
      ? "${{ !cancelled() && needs.validation-selection.result == 'success' && fromJSON(needs.validation-selection.outputs.lanes).desktop }}"
      : "${{ !cancelled() && (needs.validation-selection.result != 'success' || fromJSON(needs.validation-selection.outputs.lanes)." + lane + ") }}");
    assert.ok(job['timeout-minutes'] > 0);
  }
  for (const [lane, job] of Object.entries(workflow.jobs)) {
    const checkout = job.steps.find(step => step.uses?.startsWith('actions/checkout@')).with;
    assert.equal(checkout.ref, '${{ github.sha }}');
    const shallow = ['web', 'browser', 'dashboard', 'demo', 'desktop', 'packaging', 'sqlite', 'hcp', 'governance'];
    assert.equal(checkout['fetch-depth'], shallow.includes(lane) ? 1 : 0, lane);
    assert.ok(job.steps.every(step => !step['continue-on-error']));
  }
  const aggregate = workflow.jobs['local-migration-baseline'];
  const draft = "github.event_name == 'pull_request' && github.event.action != 'ready_for_review' && github.event.pull_request.draft == true";
  assert.equal(workflow['run-name'], "${{ " + draft + " && format('Draft preview {0}', github.ref) || 'Product CI' }}");
  assert.equal(aggregate.name, "${{ " + draft + " && 'draft-linux-preview' || 'local-migration-baseline' }}");
  assert.equal(aggregate.if, 'always()');
  assert.deepEqual(aggregate.needs.sort(), jobs.sort());
  const verdict = aggregate.steps.find(step => step.run === 'node scripts/local-migration/ci-validation-policy.mjs --aggregate');
  assert.equal(verdict.env.NEEDS_JSON, '${{ toJSON(needs) }}');
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  for (const [name, job] of Object.entries(workflow.jobs)) {
    if (['validation-selection', 'local-migration-baseline'].includes(name)) {
      assert.deepEqual(job.permissions, name === 'validation-selection' ? { contents: 'read' } : { contents: 'read', actions: 'read' });
      assert.equal(job.steps.find(step => step.uses?.startsWith('actions/checkout@')).with['persist-credentials'], false);
      assert.equal(job.steps.at(-1).env.CI_MAC_SCHEDULE, 'release-only');
      assert.equal(job.steps.at(-1).env.CI_NATIVE_TOKEN, undefined);
    } else assert.equal(job.permissions, undefined);
  }
  const selection = workflow.jobs['validation-selection'].steps[0];
  assert.equal(selection.name, 'Check out ${{ github.sha }} for ${{ github.ref }}');
  assert.equal(selection.uses, 'actions/checkout@v4');
  assert.equal(selection.with.ref, '${{ github.sha }}');
  assert.deepEqual(Object.keys(workflow.jobs).filter(key => [workflow.jobs[key].needs].flat().includes('desktop')), ['local-migration-baseline']);
  const desktop = workflow.jobs.desktop;
  assert.equal(desktop.name, 'desktop-native');
  assert.equal(desktop.steps[0].name, 'Check out ${{ github.sha }} for ${{ github.ref }}');
  for (const name of ['Assert supported native architecture', 'Build native guardian and shell', 'Headless native fixtures']) {
    assert.equal(desktop.steps.filter(step => step.name === name && !step.if).length, 1, name);
  }
  const maintenance = parse(await readFile(ciPath, 'utf8'));
  assert.deepEqual(maintenance.on.push.branches, ['hosted-v1-maintenance']);
  assert.deepEqual(maintenance.on.pull_request.branches, ['hosted-v1-maintenance']);
});

test('tooling shares one install, preserves every command and remains independent of prior failures', async () => {
  const { jobs } = parse(await readFile(dedicatedPath, 'utf8'));
  const full = jobs.tooling, narrow = jobs['tooling-selective'];
  const failed = "needs.validation-selection.result != 'success'";
  const lanes = 'fromJSON(needs.validation-selection.outputs.lanes).';
  assert.equal(jobs['validation-selection'].outputs.tooling, '${{ steps.selection.outputs.tooling }}');
  assert.deepEqual(full.needs, ['validation-selection', 'contracts']);
  assert.equal(full.if, "${{ !cancelled() && needs.validation-selection.result == 'success' && needs.validation-selection.outputs.tooling == 'deferred' }}");
  assert.equal(narrow.needs, 'validation-selection');
  assert.equal(narrow.if, "${{ !cancelled() && (" + failed + " || needs.validation-selection.outputs.tooling == 'immediate') }}");
  assert.deepEqual(narrow.steps, full.steps);
  assert.deepEqual(narrow.outputs, full.outputs);
  const steps = full.steps;
  assert.deepEqual(steps.map(step => step.uses ?? step.run), [
    'actions/checkout@v4', 'pnpm/action-setup@v6.0.8', 'actions/setup-node@v4',
    'node scripts/check-toolchain.mjs', 'pnpm install --frozen-lockfile', 'pnpm eval:verify',
    ['test', 'lint', 'build'].map(cmd => 'pnpm --filter local-orchestrator ' + cmd).join('\n'),
    'actions/setup-python@v5', 'bash examples/eval-harbor/scripts/check_static.sh',
  ]);
  assert.equal(steps[0].id, 'checkout');
  assert.equal(steps[4].id, 'install');
  assert.equal(steps[7].id, 'python');
  assert.equal(steps[7].with['python-version'], '3.12');
  for (const step of steps.slice(1, 5)) {
    assert.equal(step.if, '${{ ' + failed + ' || ' + lanes + 'orchestrator || ' + lanes + 'eval }}');
  }
  for (const [index, lane, prerequisite] of [[5, 'eval', 'install'], [6, 'orchestrator', 'install'], [7, 'harbor', 'checkout']]) {
    assert.equal(steps[index].if, '${{ !cancelled() && steps.' + prerequisite + ".outcome == 'success' && (" + failed + ' || ' + lanes + lane + ') }}');
    const suite = steps[lane === 'harbor' ? 8 : index];
    assert.equal(suite.id, lane);
    assert.equal(suite['timeout-minutes'], 5);
    assert.equal(full.outputs[lane], '${{ steps.' + lane + '.outcome }}');
  }
  assert.equal(steps[8].if, "${{ !cancelled() && steps.python.outcome == 'success' }}");
});

test('aggregate checks exactly one scheduled tooling job and all three individual outcomes', () => {
  const tools = ['eval', 'orchestrator', 'harbor'];
  for (const desktop of [true, false]) for (const other of [true, false]) for (let mask = 0; mask < 8; mask++) {
    const lanes = Object.fromEntries(CI_LANES.map(lane => [lane, lane === 'desktop' ? desktop
      : tools.includes(lane) ? Boolean(mask & (1 << tools.indexOf(lane))) : other]));
    const schedule = mask === 0 ? 'none' : other && mask === 7 ? 'deferred' : 'immediate';
    assert.equal(toolingSchedule(lanes), schedule);
    const selected = { lanes, binding: 'a'.repeat(64), profile: 'selective' };
    const result = lane => lanes[lane] ? 'success' : 'skipped';
    const needs = Object.fromEntries(CI_LANES.filter(lane => !tools.includes(lane)).map(lane => [lane, { result: result(lane) }]));
    needs['validation-selection'] = needs.contracts = { result: 'success' };
    const outputs = Object.fromEntries(tools.map(lane => [lane, result(lane)]));
    needs.tooling = schedule === 'deferred' ? { result: 'success', outputs } : { result: 'skipped' };
    needs['tooling-selective'] = schedule === 'immediate' ? { result: 'success', outputs } : { result: 'skipped' };
    const verify = input => validateSelectionResults(selected, selected, workflowOutcomes(lanes, input));
    verify(needs);
    for (const id of ['tooling', 'tooling-selective', 'contracts', 'validation-selection']) {
      for (const value of ['failure', 'cancelled', 'success', 'skipped', undefined]) {
        if (needs[id].result !== value) assert.throws(() => verify({ ...needs, [id]: { result: value, outputs } }));
      }
    }
    if (mask) for (const lane of tools) {
      for (const value of ['failure', 'cancelled', 'success', 'skipped', undefined]) {
        if (result(lane) === value) continue;
        outputs[lane] = value;
        assert.throws(() => verify(needs));
        outputs[lane] = result(lane);
      }
    }
  }
});

test('only non-deleted tag pushes and manual dispatch qualify the full Mac suite on the event commit', async () => {
  const product = parse(await readFile(dedicatedPath, 'utf8')).jobs.desktop;
  const workflow = parse(await readFile(path.join(path.dirname(dedicatedPath), 'native-qualification.yml'), 'utf8'));
  assert.deepEqual(Object.keys(workflow).sort(), ['jobs', 'name', 'on', 'permissions']);
  assert.equal(workflow.name, 'Mac native qualification');
  assert.deepEqual(workflow.on, {
    push: { tags: ['**'] }, workflow_dispatch: {},
  });
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.deepEqual(workflow.jobs, { native: {
    name: 'native-qualification',
    if: "${{ github.event_name != 'push' || github.event.deleted == false }}",
    'runs-on': product['runs-on'], 'timeout-minutes': product['timeout-minutes'], steps: product.steps,
  } });
});

test('concurrency cancels only superseded PRs and cannot coalesce pending pushes', async () => {
  const workflow = parse(await readFile(dedicatedPath, 'utf8'));
  assert.equal(workflow.concurrency.group, "${{ github.workflow }}-${{ github.event_name == 'pull_request' && github.event.pull_request.number || github.run_id }}");
  assert.equal(workflow.concurrency['cancel-in-progress'], "${{ github.event_name == 'pull_request' }}");
});

test('only the four short Linux jobs queue behind their counterparts without replacing pending checks', async () => {
  const { jobs } = parse(await readFile(dedicatedPath, 'utf8'));
  const queued = Object.keys(jobs).filter(id => jobs[id].concurrency).sort();
  assert.deepEqual(queued, ['hcp', 'identity', 'postgres', 'restart']);
  for (const id of queued) {
    assert.deepEqual(jobs[id].concurrency, { group: 'product-ci-' + id, queue: 'max', 'cancel-in-progress': false });
    assert.equal(jobs[id].needs, 'validation-selection');
  }
});

test('parallel file runners keep all cases and each SQLite process runs Jest in band', async () => {
  const scripts = async app => JSON.parse(await readFile(path.join(repositoryRoot, 'apps', app, 'package.json'), 'utf8')).scripts;
  const backend = await scripts('backend');
  for (const suite of ['local-model', 'local-mcp', 'local-ui']) {
    assert.equal(backend['test:' + suite], `node --unhandled-rejections=strict --test --test-concurrency=2 test/${suite}/*.test.mjs`);
  }
  assert.equal(backend['test:integration'], 'jest --selectProjects integration --runInBand');
  assert.equal(backend['test:local-database:tests-only'], 'jest --selectProjects local-database --runInBand');
  assert.equal((await scripts('desktop')).test, 'node --test --test-concurrency=2 test/*.test.mjs');
});

const boundaryRunner = 'node scripts/local-migration/ci-backend-pair.mjs';
const governanceRunner = 'node scripts/local-migration/ci-governance.mjs';
const setupWeb = lane => 'node scripts/local-migration/ci-frontend-overlap.mjs ' + lane;
const webSetupEnv = lane => ({
  CI_APT_RUNNER: '${{ runner.environment }}',
  WEB_PNPM_CACHE: ['browser', 'dashboard'].includes(lane) ? 'miss' : "${{ steps.downloads.outputs.cache-hit == 'true' && 'hit' || 'miss' }}",
  PLAYWRIGHT_BROWSERS_PATH: '${{ runner.temp }}/playwright',
  ...(['web', 'browser', 'demo'].includes(lane) && { LOCAL_UI_TEST_TIMING: '1', LOCAL_UI_TEST_PRESTART: '1' }),
});
const sqliteRunner = lane => 'node scripts/local-migration/ci-sqlite-suites.mjs ' + lane;
const portable = 'pnpm --filter desktop test';
const sqlite = lane => `CI_SQLITE_PARTITION=${lane} pnpm --filter backend test:local-database:tests-only --filter=../../scripts/local-migration/ci-sqlite-filter.cjs`;

for (const failure of ['none', 'test:local-model', 'test:local-mcp', 'both', 'interrupt']) {
  test('both isolated local backend suites are required and joined on ' + failure, { timeout: 5000 }, async () => {
    const { runBoundaries } = await import('./ci-backend-pair.mjs');
    const controller = new AbortController();
    const calls = [], release = Promise.withResolvers(), started = Promise.withResolvers();
    let done = false;
    const result = runBoundaries(controller.signal, async (argv, options) => {
      calls.push({ argv, ...options });
      if (calls.length === 2) started.resolve();
      if (argv[3] !== failure) await release.promise;
      options.signal.throwIfAborted();
      if ([argv[3], 'both'].includes(failure)) throw new Error(argv[3]);
    }, { DATABASE_URL: 'forbidden', MIGRATION_TEST_ADMIN_URL: 'forbidden',
      CR_DATABASE_EVIDENCE: 'forbidden', CI_SQLITE_PARTITION: 'other' }).finally(() => { done = true; });
    await started.promise;
    if (failure === 'interrupt') controller.abort(new Error('stop'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(done, false);
    assert.deepEqual(calls.map(c => c.argv.join(' ')), ['pnpm --filter backend test:local-model',
      'pnpm --filter backend test:local-mcp']);
    assert.notEqual(calls[0].env.TMPDIR, calls[1].env.TMPDIR);
    for (const { env, signal, echo, timeoutMs } of calls) {
      assert.equal(signal, controller.signal);
      assert.equal(echo, true);
      assert.equal(timeoutMs, 300000);
      assert.equal(env.DATABASE_URL ?? env.MIGRATION_TEST_ADMIN_URL ?? env.CR_DATABASE_EVIDENCE ?? env.CI_SQLITE_PARTITION, undefined);
      assert.equal(env.TMPDIR, env.TEMP);
      assert.equal(env.TMPDIR, env.TMP);
      assert.equal((await lstat(env.TMPDIR)).mode & 0o777, 0o700);
    }
    release.resolve();
    if (failure === 'none') await result;
    else await assert.rejects(result, error => {
      if (failure === 'interrupt') return error === controller.signal.reason;
      assert.deepEqual(error.errors.map(e => e.message), failure === 'both' ?
        ['test:local-model', 'test:local-mcp'] : [failure]);
      return true;
    });
    for (const { env } of calls) await assert.rejects(lstat(env.TMPDIR), { code: 'ENOENT' });
  });
}

for (const failure of ['none', 'backend', 'desktop', 'both', 'interrupt']) {
  test('governance and portable tests overlap and settle on ' + failure, { timeout: 5000 }, async () => {
    const { runGovernance } = await import('./ci-governance.mjs');
    const controller = new AbortController();
    const calls = [], release = Promise.withResolvers(), started = Promise.withResolvers();
    let done = false;
    const result = runGovernance(controller.signal, async (argv, options) => {
      calls.push({ argv, ...options });
      if (calls.length === 2) started.resolve();
      if (argv[2] !== failure) await release.promise;
      options.signal.throwIfAborted();
      if ([argv[2], 'both'].includes(failure)) throw new Error(argv[2]);
    }).finally(() => { done = true; });
    await started.promise;
    if (failure === 'interrupt') controller.abort(new Error('stop'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(done, false);
    const [backend, desktop] = calls;
    assert.equal('CI_SQLITE_PARTITION=' + backend.env.CI_SQLITE_PARTITION + ' ' + backend.argv.join(' '), sqlite('governance'));
    assert.equal(desktop.argv.join(' '), portable);
    assert.equal(desktop.env.CI_SQLITE_PARTITION, undefined);
    assert.deepEqual(calls.map(c => c.timeoutMs), [600000, 480000]);
    assert.notEqual(backend.env.TMPDIR, desktop.env.TMPDIR);
    for (const { env, signal, echo } of calls) {
      assert.equal(signal, controller.signal);
      assert.equal(echo, true);
      assert.equal(env.DATABASE_URL, undefined);
      assert.equal(env.MIGRATION_TEST_ADMIN_URL, undefined);
      assert.equal((await lstat(env.TMPDIR)).mode & 0o777, 0o700);
    }
    release.resolve();
    if (failure === 'none') await result;
    else await assert.rejects(result, error => {
      if (failure === 'interrupt') return error === controller.signal.reason;
      assert.deepEqual(error.errors.map(e => e.message), failure === 'both' ? ['backend', 'desktop'] : [failure]);
      return true;
    });
    for (const { env } of calls) await assert.rejects(lstat(env.TMPDIR), { code: 'ENOENT' });
  });
}

test('runtime jobs retain finite real suites, prepared builds and local-only environment', async () => {
  const { jobs } = parse(await readFile(dedicatedPath, 'utf8'));
  const commands = lane => jobs[lane].steps.flatMap(step => step.run?.trim().split('\n') ?? []);
  const build = 'pnpm --filter backend build';
  for (const lane of ['backend', 'sqlite', 'hcp', 'governance']) {
    const steps = jobs[lane].steps;
    assert.equal(jobs[lane]['runs-on'], 'ubuntu-latest');
    assert.equal(jobs[lane].services, undefined);
    assert.doesNotMatch(JSON.stringify(jobs[lane]), /DATABASE_URL|MIGRATION_TEST_ADMIN_URL/);
    assert.ok(!commands(lane).includes('pnpm --filter backend test:local-database'), 'no repeated pretest build');
    assert.ok(steps.every(step => !step.if));
    const prepared = ['pnpm install --frozen-lockfile', 'pnpm --filter backend prisma:generate', build];
    assert.deepEqual(commands(lane).filter(cmd => prepared.includes(cmd)), prepared);
    const suites = lane === 'backend'
      ? ['pnpm --filter backend test:unit', boundaryRunner, 'pnpm --filter backend test:local-ui']
      : [lane === 'governance' ? governanceRunner : sqliteRunner(lane)];
    assert.deepEqual(commands(lane).slice(commands(lane).indexOf(build) + 1), suites);
  }
  for (const lane of ['sqlite', 'hcp', 'governance']) {
    const command = lane === 'governance' ? governanceRunner : sqliteRunner(lane);
    assert.deepEqual(Object.keys(jobs).filter(id => commands(id).includes(command)), [lane]);
  }
  assert.deepEqual(jobs.backend.steps.at(-2), {
    name: 'Local model and MCP boundaries', run: boundaryRunner, 'timeout-minutes': 6,
  });
  assert.deepEqual(jobs.hcp.steps.slice(0, -1), jobs.sqlite.steps.slice(0, -1));
  assert.deepEqual(jobs.governance.steps.slice(0, -1), jobs.sqlite.steps.slice(0, -1));
  assert.deepEqual(Object.keys(jobs).flatMap(commands).filter(c => [portable, sqlite('governance'), sqlite('hcp'), sqlite('sqlite')].includes(c)), []);
  assert.deepEqual(jobs.sqlite.steps.at(-1), {
    name: 'SQLite persistence, workers and HCP OAuth', run: sqliteRunner('sqlite'), 'timeout-minutes': 10,
  });
  assert.deepEqual(jobs.hcp.steps.at(-1), {
    name: 'SQLite HCP boundary suites', run: sqliteRunner('hcp'), 'timeout-minutes': 10,
  });
  assert.deepEqual(jobs.governance.steps.at(-1), {
    name: 'SQLite governance, source and portable desktop contracts', run: governanceRunner, 'timeout-minutes': 11,
  });
  for (const lane of ['postgres', 'identity']) {
    assert.equal(jobs[lane]['runs-on'], 'ubuntu-latest');
    assert.deepEqual(jobs[lane].services, jobs.postgres.services);
    assert.ok(jobs[lane].steps.every(step => !step.if));
    const integration = jobs[lane].steps.filter(step => step.run?.includes('test:integration'));
    assert.equal(integration.length, 1);
    assert.equal(integration[0].run, `CI_POSTGRES_PARTITION=${lane} pnpm --filter backend test:integration --filter=../../scripts/local-migration/ci-postgres-filter.cjs`);
    const fixture = jobs[lane].steps.find(step => step.run === 'pnpm --filter backend exec prisma migrate deploy');
    assert.deepEqual(integration[0].env, { NODE_ENV: 'test', DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5433/context_router_test' });
    assert.equal(fixture.env.DATABASE_URL, integration[0].env.DATABASE_URL);
    const preparation = commands(lane).filter(cmd => cmd !== 'pnpm --filter backend typecheck:seed');
    assert.deepEqual(preparation.slice(0, preparation.indexOf(integration[0].run)).slice(-3),
      ['pnpm install --frozen-lockfile', 'pnpm --filter backend prisma:generate', fixture.run]);
  }
  for (const command of ['typecheck:seed', 'test:e2e:tests-only']) assert.ok(commands('postgres').includes('pnpm --filter backend ' + command));
  for (const scenario of ['samir-desai-i9-template-smoke', 'elena-marquez-i9-template-smoke']) assert.ok(commands('postgres').includes('pnpm eval:run --scenario ' + scenario));
  assert.equal(jobs.postgres.services.postgres.image, 'postgres:15-alpine');
  const scenario = jobs.postgres.steps.find(step => step.run?.includes('pnpm eval:run'));
  assert.equal(scenario.env.NODE_ENV, 'test');
  // The eval harness starts plain Node; unlike Jest it does not set NODE_ENV.
  await execFileAsync(process.execPath, ['-r', 'ts-node/register', 'test/setup/env.ts'], {
    cwd: path.join(repositoryRoot, 'apps/backend'), timeout: 30000,
    env: { ...process.env, ...scenario.env },
  });
  const browsers = '${{ runner.temp }}/playwright';
  const overlap = lane => ['web', 'browser', 'demo'].includes(lane);
  const web = lane => overlap(lane) ? 'node scripts/local-migration/ci-frontend-overlap.mjs ' + lane :
    'node scripts/local-migration/ci-frontend-pair.mjs ' + lane;
  const prepareWeb = 'bash scripts/local-migration/ci-prepare-web.sh';
  const installBrowserDeps = prepareWeb + ' dependencies';
  for (const lane of ['web', 'browser', 'dashboard', 'demo']) {
    const steps = jobs[lane].steps;
    assert.deepEqual(steps.filter(step => step.if).map(step => step.uses ?? step.run), lane === 'web'
      ? ['actions/cache/restore@v5', 'node scripts/local-migration/ci-web-store.mjs --publish', 'actions/cache/save@v5'] : []);
    assert.ok(!commands(lane).includes('pnpm --filter backend prisma:generate'), 'parallel setup owns Prisma');
    const builds = overlap(lane) ? [web(lane)] : [setupWeb(lane), web(lane)];
    assert.ok(!commands(lane).includes(build), 'web setup owns the backend build');
    assert.equal(jobs[lane]['runs-on'], 'ubuntu-latest');
    assert.ok(!commands(lane).includes(prepareWeb));
    assert.ok(!commands(lane).includes(installBrowserDeps));
    const setup = steps.find(step => step.run === setupWeb(lane));
    assert.equal(setup['timeout-minutes'], ['demo', 'browser'].includes(lane) ? 25 : 22);
    assert.deepEqual(setup.env, webSetupEnv(lane));
    assert.deepEqual(commands(lane).filter(command => builds.includes(command)), builds);
    assert.deepEqual(Object.keys(jobs).filter(id => commands(id).includes(web(lane))), [lane]);
    if (lane === 'web') assert.equal(steps.at(-5), setup);
    else if (overlap(lane)) assert.equal(steps.at(-2), setup);
    else assert.deepEqual(steps.find(step => step.run === web(lane)).env, {
      PLAYWRIGHT_BROWSERS_PATH: browsers, LOCAL_UI_TEST_TIMING: '1', LOCAL_UI_TEST_PRESTART: '1',
    });
  }
  const common = jobs.web.steps.filter(step =>
    step.name !== 'Bind tracked schema before generation' && step.name !== 'Prepare pnpm indexes for publication' &&
    step.uses !== 'actions/cache/save@v5').slice(0, -1);
  const uncached = common.filter(step => step.id !== 'downloads').map(step => step.run === setupWeb('web')
    ? { ...step, name: 'Install dependencies, generate Prisma, build both apps and install pinned Chromium',
        run: setupWeb('dashboard'), env: webSetupEnv('dashboard') } : step);
  assert.deepEqual(jobs.dashboard.steps.slice(0, -1), uncached);
  assert.equal(jobs.dashboard.steps.at(-1).run, web('dashboard'));
  assert.equal(jobs.dashboard.steps.at(-1)['timeout-minutes'], 16);
  for (const lane of ['browser', 'demo']) {
    const expected = lane === 'browser' ? uncached : common.map(step => {
      if (step.id !== 'downloads') return step;
      const { if: webOnly, ...restore } = step;
      assert.equal(webOnly, "github.event_name == 'push' && github.ref == 'refs/heads/main'");
      return restore;
    });
    assert.deepEqual(jobs[lane].steps.slice(0, -2), expected.slice(0, -2));
    assert.equal(jobs[lane].steps.at(-1), jobs.dashboard.steps.at(-2));
  }
  assert.equal(jobs.web.steps.at(-5).run, web('web'));
  assert.equal(jobs.web.steps.at(-5)['working-directory'], undefined);
  for (const lane of ['demo', 'browser']) assert.equal(jobs[lane].steps.at(-2)['working-directory'], undefined);
  const demoCommand = 'node --test --test-concurrency=2 examples/demo-10-2026/*.test.mjs';
  const historicalCommands = Object.keys(jobs).flatMap(commands).filter(cmd =>
    cmd.startsWith('node scripts/local-migration/ci-test-partitions.mjs ') ||
    cmd === web('web') || cmd === web('demo') ||
    cmd.startsWith('node scripts/local-migration/ci-frontend-pair.mjs ') || cmd.includes('examples/demo-10-2026/'));
  assert.deepEqual(historicalCommands.sort(), [web('demo'), web('web'), web('dashboard')].sort());
  const maintenance = parse(await readFile(ciPath, 'utf8'));
  const demo = maintenance.jobs['frontend-build'].steps.filter(step => step.run?.includes('examples/demo-10-2026/'));
  assert.deepEqual(demo.map(step => step.run), [demoCommand]);
  assert.equal(demo[0].if, undefined);
  const nativeInstall = "pnpm --filter context-router-monorepo --filter 'backend...' --filter 'desktop...' install --frozen-lockfile";
  assert.deepEqual(Object.keys(jobs).filter(id => commands(id).includes(nativeInstall)), ['desktop']);
  assert.deepEqual(commands('desktop').filter(cmd => cmd.includes('install --frozen-lockfile')), [nativeInstall]);
  for (const lane of ['backend', 'sqlite', 'hcp', 'governance']) {
    assert.ok(commands(lane).includes('pnpm install --frozen-lockfile'), lane);
  }
  assert.deepEqual(commands('desktop').slice(-3), [
    'pnpm --filter backend prisma:generate',
    'node scripts/local-migration/ci-build-desktop.mjs',
    'pnpm --filter desktop test:native',
  ]);
  assert.equal(jobs.desktop.steps.at(-2).name, 'Build native guardian and shell');
  assert.equal(jobs.desktop.steps.at(-2)['timeout-minutes'], 6);
  assert.equal(jobs.desktop['runs-on'], 'macos-15');
  assert.deepEqual(commands('packaging').slice(-4, -1), [
    'source scripts/local-migration/ci-packaging-scratch.sh', 'prepare_packaging_mount', 'pnpm migration:smoke:packaging',
  ]);
  assert.ok(commands('restart').includes('pnpm migration:smoke:restart'));
  assert.deepEqual(commands('restart').slice(-4, -1), [
    'source scripts/local-migration/ci-packaging-scratch.sh', 'prepare_restart_mount', 'pnpm migration:smoke:restart',
  ]);
  for (const lane of ['packaging', 'restart']) {
    const install = prepareWeb + ' smoke';
    const restart = lane === 'restart';
    const step = jobs[lane].steps.find(step => step.run?.split('\n').includes('pnpm migration:smoke:' + lane));
    assert.equal(step.env.PLAYWRIGHT_BROWSERS_PATH, '${{ runner.temp }}/playwright');
    assert.equal(step['timeout-minutes'], restart ? 31 : 35);
    assert.equal(step.if, undefined);
    assert.equal(step.env[restart ? 'CI_RESTART_INSTALL_CHROMIUM' : 'PACKAGING_RUNNER'], '${{ runner.environment }}');
    assert.ok(!commands(lane).includes(install));
    const seed = jobs[lane].steps.find(s => s.run === 'pnpm --filter backend exec prisma --version');
    assert.equal(seed['timeout-minutes'], 5);
    assert.equal(seed.if, undefined);
  }
  for (const lane of ['backend', 'sqlite', 'hcp', 'governance', 'web', 'browser', 'dashboard', 'demo', 'desktop', 'packaging', 'restart']) {
    assert.ok(commands(lane).includes('bash scripts/local-migration/ci-private-node.sh'));
  }
  for (const lane of ['packaging', 'restart']) {
    const all = commands(lane);
    const prerequisites = [installBrowserDeps, 'corepack prepare pnpm@10.25.0 --activate',
      'pnpm --filter backend exec prisma --version',
      'pnpm migration:smoke:' + lane];
    assert.deepEqual(all.filter(command => prerequisites.includes(command)), prerequisites);
    assert.equal(jobs[lane].services.postgres.image, 'postgres:15-alpine');
  }
  const bind = commands('web').findIndex(command => command.includes('git show HEAD:apps/backend/src/schema.gql'));
  assert.ok(bind >= 0 && bind < commands('web').indexOf(setupWeb('web')));
  const integrity = 'node scripts/local-migration/check-generated-integrity.mjs';
  assert.deepEqual(Object.keys(jobs).filter(lane => commands(lane).includes(integrity)), ['web']);
  assert.equal(jobs.web.steps.at(-1).run, integrity);
});

test('PR web builds use a fresh store while demo retains verified downloads and only main publishes', async () => {
  const { jobs } = parse(await readFile(dedicatedPath, 'utf8'));
  const cached = Object.entries(jobs).flatMap(([id, job]) => job.steps
    .filter(step => step.uses?.startsWith('actions/cache/')).map(step => [id, step]));
  assert.deepEqual(cached.map(([id, step]) => [id, step.uses]), [
    ['web', 'actions/cache/restore@v5'], ['web', 'actions/cache/save@v5'],
    ['demo', 'actions/cache/restore@v5'],
  ]);
  for (const lane of ['browser', 'dashboard']) {
    const step = jobs[lane].steps.find(step => step.run === setupWeb(lane));
    assert.equal(step.env.WEB_PNPM_CACHE, 'miss');
    assert.equal(step.if, undefined);
    assert.equal(step['continue-on-error'], undefined);
  }
  const downloads = cached[0][1];
  const mainOnly = "github.event_name == 'push' && github.ref == 'refs/heads/main'";
  assert.equal(downloads.if, mainOnly);
  assert.equal(downloads.id, 'downloads');
  assert.match(downloads.with.key, /^web-pnpm-v2-/);
  assert.deepEqual(Object.keys(downloads.with).sort(), ['key', 'path']);
  assert.equal(downloads.with.path, '${{ runner.temp }}/web-pnpm');
  assert.match(downloads.with.key, /runner.os.*runner.arch.*24.21.0.*10.25.0.*hashFiles.*pnpm-lock.yaml.*pnpm-workspace.yaml.*\.npmrc/);
  for (const [lane, step] of cached) {
    const steps = jobs[lane].steps;
    const install = steps.findIndex(s => s.run === setupWeb(lane));
    assert.deepEqual(steps[install].env, webSetupEnv(lane));
    assert.equal(steps[install].if, undefined);
    assert.equal(steps[install]['continue-on-error'], undefined);
    if (step.uses === 'actions/cache/restore@v5') {
      assert.ok(steps.indexOf(step) < install);
      const { if: condition, ...restore } = step;
      assert.equal(condition, lane === 'web' ? mainOnly : undefined);
      assert.deepEqual({ ...restore, if: mainOnly }, downloads);
      assert.equal(steps[install].env.WEB_PNPM_CACHE, "${{ steps.downloads.outputs.cache-hit == 'true' && 'hit' || 'miss' }}");
    } else {
      assert.equal(steps.indexOf(step), install + 3);
      assert.equal(steps[install + 2].run, 'node scripts/local-migration/ci-web-store.mjs --publish');
      assert.equal(steps[install + 2].if, step.if);
      assert.equal(step.if, "github.event_name == 'push' && github.ref == 'refs/heads/main' && steps.downloads.outputs.cache-hit != 'true'");
      assert.deepEqual(step.with, downloads.with);
    }
  }
  for (const lane of ['packaging', 'restart']) {
    assert.ok(!JSON.stringify(jobs[lane].steps).includes('WEB_PNPM_CACHE'));
  }
});

test('all six Chromium jobs keep their separate font cache and always run the installer', async () => {
  const { jobs } = parse(await readFile(dedicatedPath, 'utf8'));
  const lanes = ['web', 'browser', 'dashboard', 'demo', 'packaging', 'restart'];
  const cache = step => step.uses?.startsWith('actions/cache@');
  assert.deepEqual(Object.keys(jobs).filter(id => jobs[id].steps.some(cache)).sort(), lanes.sort());
  for (const lane of lanes) {
    const steps = jobs[lane].steps;
    const i = steps.findIndex(cache);
    assert.equal(steps[i].with.path, '${{ runner.temp }}/playwright-fonts');
    assert.equal(steps[i].with['restore-keys'], 'playwright-fonts-${{ runner.arch }}-${{ steps.fonts.outputs.image }}-');
    assert.match(steps[i].with.key, /runner.arch.*steps.fonts.outputs.image.*hashFiles.*pnpm-lock.yaml/);
    const prepare = 'bash scripts/local-migration/ci-prepare-web.sh';
    assert.equal(jobs[lane]['runs-on'], 'ubuntu-latest');
    assert.equal(steps[i - 1].id, 'fonts');
    assert.ok(steps[i - 1].run.includes('Acquire::Languages "none";'));
    assert.ok(steps[i - 1].run.includes('Acquire::IndexTargets::deb::Translations::DefaultEnabled "false";'));
    const smoke = ['restart', 'packaging'].includes(lane);
    const install = smoke ? 'pnpm migration:smoke:' + lane : setupWeb(lane);
    const save = 'node scripts/local-migration/ci-chromium-fonts.mjs save';
    const required = smoke ? [prepare + ' dependencies', install, save] : [install, save];
    assert.deepEqual(steps.flatMap(step => step.run?.split('\n') ?? []).filter(cmd => required.includes(cmd)), required);
    assert.equal(steps[i + 1].run, required[0]);
    assert.equal(steps[i + 1].env.CI_APT_RUNNER, '${{ runner.environment }}');
    assert.equal(steps[i + 1]['timeout-minutes'], smoke ? 11 : ['web', 'dashboard'].includes(lane) ? 22 : 25);
    const j = steps.findIndex(step => step.run?.split('\n').includes(install));
    assert.equal(steps[j + 1].run, save);
    for (const step of steps.slice(i, j + 2)) {
      if (step.uses !== 'actions/cache/save@v5' && step.run !== 'node scripts/local-migration/ci-web-store.mjs --publish') {
        assert.equal(step.if, undefined);
      }
    }
  }
});

test('packaging and restart initialize all private caches before tool setup', async t => {
  const { jobs } = parse(await readFile(dedicatedPath, 'utf8'));
  const helper = 'scripts/local-migration/ci-private-caches.sh';
  const run = 'bash ' + helper;
  assert.deepEqual(Object.keys(jobs).flatMap(id => jobs[id].steps.flatMap((step, index) =>
    step.run === run ? [[id, index, step.if, step['timeout-minutes']]] : [])),
  [['packaging', 1, undefined, 1], ['restart', 1, undefined, 1]]);
  const root = await mkdtemp(path.join(os.tmpdir(), 'private caches-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'env');
  const invoke = temp => execFileAsync('bash', [helper], {
    cwd: repositoryRoot, env: { RUNNER_TEMP: temp, GITHUB_ENV: file },
  });
  await writeFile(file, 'EXISTING=1\n');
  for (const bad of ['', 'relative', '/tmp\nEXTRA=value', '/tmp\r']) await assert.rejects(invoke(bad));
  await invoke(root);
  assert.equal(await readFile(file, 'utf8'), [
    'EXISTING=1', 'COREPACK_HOME=' + root + '/corepack', 'npm_config_store_dir=' + root + '/pnpm-store',
    'npm_config_cache=' + root + '/npm-cache', 'XDG_CACHE_HOME=' + root + '/xdg-cache',
    'PLAYWRIGHT_BROWSERS_PATH=' + root + '/playwright', '',
  ].join('\n'));
});

test('contracts always execute actual documentation consumers and gate behavior tests', async t => {
  const job = parse(await readFile(dedicatedPath, 'utf8')).jobs.contracts;
  assert.equal(job.if, undefined);
  const helper = 'scripts/local-migration/ci-contract-tests.sh';
  const runners = job.steps.filter(step => step.run === 'bash ' + helper);
  assert.equal(runners.length, 1);
  assert.equal(runners[0].if, undefined);
  assert.equal(runners[0]['timeout-minutes'], 5);
  const root = await mkdtemp(path.join(os.tmpdir(), 'contract-args-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'node'), '#!/bin/sh\nprintf "%s\\n" "$@"\nexit "$RESULT"\n', { mode: 0o755 });
  const invoke = RESULT => execFileAsync('bash', [helper], {
    cwd: repositoryRoot, env: { PATH: root + ':/usr/bin:/bin', RESULT },
  });
  const { stdout } = await invoke('0');
  assert.deepEqual(stdout.trimEnd().split('\n'), ['--test',
    'scripts/check-markdown-links.test.mjs',
    'scripts/print-repo-structure.test.mjs',
    'scripts/local-migration/check-contract-baseline.test.mjs',
    'scripts/local-migration/gate-runner.test.mjs',
    'scripts/local-migration/gate-phases.test.mjs',
    'scripts/local-migration/restart-smoke.test.mjs',
    'scripts/local-migration/test-database.test.mjs',
    'scripts/local-migration/web-support-smoke.test.mjs',
    'scripts/local-migration/eval-test-discovery.test.mjs',
    'scripts/local-migration/toolchain-contract.test.mjs',
    'scripts/local-migration/ci-path-filters.test.mjs',
    'scripts/local-migration/runtime-process.test.mjs',
    'scripts/local-migration/web-runtime-config.test.mjs',
    'scripts/local-migration/runtime-resources.test.mjs',
    'scripts/local-migration/packaging-smoke.test.mjs',
    'scripts/local-migration/local-database-smoke.test.mjs',
    'scripts/local-migration/local-model-smoke.test.mjs',
    'scripts/local-migration/local-mcp-smoke.test.mjs',
    'scripts/local-migration/local-ui-smoke.test.mjs',
  ]);
  await assert.rejects(invoke('37'), { code: 37 });
  const commands = job.steps.map(step => step.run ?? '').join('\n') + '\n' + stdout;
  for (const target of ['scripts/check-markdown-links.test.mjs', 'scripts/print-repo-structure.test.mjs',
    'scripts/local-migration/ci-path-filters.test.mjs', 'scripts/local-migration/check-contract-baseline.test.mjs',
    'scripts/local-migration/gate-phases.test.mjs', 'scripts/local-migration/gate-runner.test.mjs',
    'scripts/local-migration/check-nonruntime.mjs', 'scripts/check-markdown-links.mjs',
    'test/contracts/runtime-composition.spec.ts', 'scripts/local-migration/web-runtime-config.test.mjs', 'test/operator-docs.test.ts']) assert.ok(commands.includes(target), target);
  assert.doesNotMatch(commands, /pnpm --filter (?:backend|web) build/);
});

test('release-only Mac policy preserves every Linux decision and fails closed on bad policy or checkout', async () => {
  await policyFixture(async f => {
    await f.put('apps/desktop/native/menu.m');
    await f.commit();
    const normal = await f.detect();
    assert.equal(normal.lanes.desktop, true);
    f.environment.CI_MAC_SCHEDULE = 'release-only';
    const routine = await f.detect();
    assert.deepEqual(routine.lanes, { ...normal.lanes, desktop: false });
    assert.notEqual(routine.binding, normal.binding);
    assert.equal(routine.nativeReuse, null);
    const exported = { profile: routine.profile, binding: routine.binding, lanes: routine.lanes };
    const actual = { selection: 'success', contracts: 'success',
      ...Object.fromEntries(CI_LANES.map(k => [k, routine.lanes[k] ? 'success' : 'skipped'])) };
    validateSelectionResults(routine, exported, actual);
    for (const desktop of [undefined, 'success', 'cancelled', 'failure']) {
      assert.throws(() => validateSelectionResults(routine, exported, { ...actual, desktop }));
    }
    assert.throws(() => validateSelectionResults(routine, exported, { ...actual, governance: 'skipped' }));
    for (const invalid of ['daily', 'never', '']) {
      f.environment.CI_MAC_SCHEDULE = invalid;
      await assert.rejects(f.detect(), /classification/);
    }
    f.environment.CI_MAC_SCHEDULE = 'release-only';
    await f.put('dirty');
    await assert.rejects(f.detect(), /clean checkout/);
  });
});

test('selection CLI binds lane outputs and actual needs without exposing raw filenames', async () => {
  await policyFixture(async f => {
    await f.put('docs/current/bad\n::warning::injected.md'); await f.commit();
    const selection = await f.detect();
    const io = await mkdtemp(path.join(os.tmpdir(), 'ci-output-'));
    try {
      const eventPath = path.join(io, 'event.json'), output = path.join(io, 'output'), summary = path.join(io, 'summary');
      await writeFile(eventPath, JSON.stringify(f.event));
      const needs = { 'validation-selection': { result: 'success', outputs: { profile: selection.profile, lanes: JSON.stringify(selection.lanes), binding: selection.binding } }, contracts: { result: 'success' },
        tooling: { result: 'success', outputs: { eval: 'success', orchestrator: 'success', harbor: 'success' } },
        'tooling-selective': { result: 'skipped' },
        ...Object.fromEntries(CI_LANES.filter(lane => !['eval', 'orchestrator', 'harbor'].includes(lane))
          .map(lane => [lane, { result: selection.lanes[lane] ? 'success' : 'skipped' }])) };
      const run = (mode, extra = {}) => execFileAsync(process.execPath, [path.join(repositoryRoot, 'scripts/local-migration/ci-validation-policy.mjs'), mode], {
        cwd: f.cwd, timeout: 30000, encoding: 'utf8', env: { ...process.env, ...f.environment, GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, NEEDS_JSON: JSON.stringify(needs), ...extra },
      });
      assert.match((await run('--aggregate')).stdout, /Selected checks passed/);
      const exports = await readFile(output, 'utf8');
      assert.match(exports, /tooling=deferred/);
      assert.match(exports, /profile=full/); assert.ok(exports.includes('lanes=' + JSON.stringify(selection.lanes)));
      for (const result of ['failure', 'cancelled', 'skipped']) {
        for (const job of ['backend', 'sqlite', 'hcp', 'governance', 'postgres', 'identity', 'web', 'browser', 'dashboard', 'demo']) {
          const failed = { ...needs, [job]: { result } };
          await assert.rejects(run('--aggregate', { NEEDS_JSON: JSON.stringify(failed) }));
        }
      }
      await assert.rejects(run('--aggregate', { NEEDS_JSON: '{}' }));
      await assert.rejects(run('--select', { GITHUB_SHA: f.base }));
      assert.equal(await readFile(output, 'utf8'), exports, 'failure exports no success');
      f.environment.CI_MAC_SCHEDULE = 'release-only';
      const routine = await f.detect();
      const selected = { profile: routine.profile, lanes: JSON.stringify(routine.lanes), binding: routine.binding };
      const scheduled = { ...needs, desktop: { result: 'skipped' },
        'validation-selection': { result: 'success', outputs: selected } };
      const macPolicy = /Mac qualification runs only on tag pushes or manual dispatch/;
      assert.match((await run('--select')).stdout, macPolicy);
      assert.match((await run('--aggregate', { NEEDS_JSON: JSON.stringify(scheduled) })).stdout, macPolicy);
      await assert.rejects(run('--aggregate'), /mismatch/);
      for (const outcome of ['failure', 'cancelled']) {
        const bad = { ...scheduled, demo: { result: outcome }, '::private': { result: 'failure' } };
        await assert.rejects(run('--aggregate', { NEEDS_JSON: JSON.stringify(bad) }), error => {
          assert.ok(error.stderr.includes('::error title=Product CI check ' + outcome + '::demo reported ' + outcome));
          assert.doesNotMatch(error.stderr, /private|injected/);
          return true;
        });
      }
      assert.doesNotMatch(await readFile(summary, 'utf8'), /warning|injected|docs\/current/);
    } finally { await rm(io, { recursive: true, force: true }); }
  });
});

test('CLI rechecks a native skip, but API recovery cannot replace a scheduled Mac result', async () => {
  await policyFixture(async f => {
    await f.put('apps/desktop/native/menu.m');
    const checkout = await f.commit();
    const normal = await f.detect();
    const tree = await f.git('rev-parse', 'HEAD^{tree}');
    const data = nativeHistory({ base: f.base, head: 'b'.repeat(40), merge: 'c'.repeat(40), tree, checkout });
    const io = await mkdtemp(path.join(os.tmpdir(), 'ci-metadata-'));
    try {
      const mock = path.join(io, 'mock.mjs'), event = path.join(io, 'event.json'), output = path.join(io, 'output');
      await writeFile(event, JSON.stringify(f.event));
      await writeFile(mock, `
        const responses = ${JSON.stringify(githubFixture(data))};
        globalThis.fetch = async (url, options) => {
          const prefix = 'https://api.github.com/repos/owner/product/';
          if (!url.startsWith(prefix) || options.redirect !== 'error' ||
              options.headers.authorization !== 'Bearer fixture-token' || process.env.OFFLINE === '1')
            return new Response(null, {status: 403});
          return Response.json(responses[url.slice(prefix.length)]);
        };`);
      const run = (mode, offline, needs) => execFileAsync(process.execPath,
        ['--import', mock, path.join(repositoryRoot, 'scripts/local-migration/ci-validation-policy.mjs'), mode], {
          cwd: f.cwd, timeout: 30000, env: { PATH: process.env.PATH, ...f.environment, GITHUB_EVENT_PATH: event,
            GITHUB_REPOSITORY: 'owner/product', CI_NATIVE_TOKEN: 'fixture-token', OFFLINE: offline ? '1' : '0',
            GITHUB_OUTPUT: output, NEEDS_JSON: JSON.stringify(needs) },
        });
      for (const offline of [false, true]) {
        await writeFile(output, '');
        const { stdout } = await run('--select', offline);
        assert.doesNotMatch(stdout, /fixture-token/);
        const outputs = Object.fromEntries((await readFile(output, 'utf8')).trim().split('\n').map(line => line.split('=')));
        const lanes = JSON.parse(outputs.lanes);
        assert.deepEqual(lanes, { ...normal.lanes, desktop: offline });
        const needs = { 'validation-selection': { result: 'success', outputs }, contracts: { result: 'success' },
          tooling: { result: 'skipped' }, 'tooling-selective': { result: 'skipped' },
          ...Object.fromEntries(CI_LANES.filter(lane => !['eval', 'orchestrator', 'harbor'].includes(lane))
            .map(lane => [lane, { result: lanes[lane] ? 'success' : 'skipped' }])) };
        assert.equal(outputs.tooling, 'none');
        const verdict = await run('--aggregate', false, needs);
        if (offline) {
          needs.desktop.result = 'failure';
          await assert.rejects(run('--aggregate', false, needs), /mismatch/);
        } else {
          assert.match(verdict.stdout, /Native coverage from PR #42.*run 70, attempt 2, job 80/);
          await assert.rejects(run('--aggregate', true, needs), /mismatch/);
        }
      }
    } finally { await rm(io, { recursive: true, force: true }); }
  });
});

test('nonruntime checker actually compares the base and rejects changed documentation consumers', async () => {
  const scratch = await mkdtemp(path.join(os.tmpdir(), 'ci-doc-consumer-'));
  const checkout = path.join(scratch, 'repository');
  try {
    await execFileAsync('git', ['-c', 'core.hooksPath=/dev/null', 'clone', '--shared', '--no-hardlinks', '--quiet', repositoryRoot, checkout], { timeout: 30000 });
    for (const file of ['ci-validation-policy.mjs', 'ci-native-reuse.mjs', 'ci-qualification-run.mjs', 'check-nonruntime.mjs']) {
      await cp(path.join(repositoryRoot, 'scripts/local-migration', file), path.join(checkout, 'scripts/local-migration', file));
    }
    // The checker only reads dependencies; builds and package installs never run.
    await symlink(path.join(repositoryRoot, 'node_modules'), path.join(checkout, 'node_modules'));
    const base = (await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: checkout, encoding: 'utf8' })).stdout.trim();
    const run = extra => execFileAsync(process.execPath, ['scripts/local-migration/check-nonruntime.mjs'], {
      cwd: checkout, timeout: 30000, encoding: 'utf8',
      env: { ...process.env, MIGRATION_GATE_BASE_SHA: base, RUNNER_TEMP: scratch, ...extra },
    });
    assert.match((await run()).stdout, /baseComparison=performed/);
    await assert.rejects(run({ MIGRATION_GATE_BASE_SHA: '0'.repeat(40) }));
    const doc = path.join(checkout, 'docs/useful/AGENT_WORKFLOW.md');
    await writeFile(doc, (await readFile(doc, 'utf8')) + '\nCall `POST /api/preferences/analysis`.\n');
    await assert.rejects(run(), error => error.code === 1 && /contract reference/.test(error.stderr));
    // diff --check examines committed base-to-head changes and reports on stdout.
    await execFileAsync('git', ['restore', '--source', base, '--', 'docs/useful/AGENT_WORKFLOW.md'], { cwd: checkout });
    const guidance = path.join(checkout, 'AGENTS.md');
    await writeFile(guidance, (await readFile(guidance, 'utf8')) + '\nTrailing whitespace.  \n##[add-mask]review-fixture  \nCR\r::warning::review-fixture  \n');
    await execFileAsync('git', ['add', 'AGENTS.md'], { cwd: checkout });
    await execFileAsync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=CI Fixture', '-c', 'user.email=ci@example.invalid', 'commit', '-qm', 'whitespace fixture'], { cwd: checkout });
    await assert.rejects(run(), error => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /AGENTS\.md:\d+: trailing whitespace/);
      assert.doesNotMatch(error.stderr, /<Buffer|##\[/);
      assert.match(error.stderr, /# #\[add-mask\]review-fixture/);
      for (const line of error.stderr.split(/\r\n?|\n/).filter(line => line.length > 0)) assert.match(line, /^Nonruntime check failed: /);
      return true;
    });
  } finally { await rm(scratch, { recursive: true, force: true }); }
});

test('PostgreSQL health checks use the configured role and test database', async () => {
  for (const file of [dedicatedPath, ciPath]) {
    const {jobs} = parse(await readFile(file, 'utf8'));
    const servicesWithPostgres = Object.entries(jobs).filter(([, job]) => job.services?.postgres);
    assert.deepEqual(servicesWithPostgres.map(([id]) => id).sort(),
      file === dedicatedPath ? ['identity', 'packaging', 'postgres', 'restart'] : ['backend-tests']);
    for (const [, {services}] of servicesWithPostgres) {
      const pg = services.postgres;
      assert.equal(pg.options.trim(),
        `--health-cmd "pg_isready -h 127.0.0.1 -U ${pg.env.POSTGRES_USER} -d ${pg.env.POSTGRES_DB}" ` +
        '--health-interval 2s --health-timeout 5s --health-retries 25');
    }
  }
});
