import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from 'yaml';
import { queueLines } from './ci-mac-queue.mjs';

const macQueueLines = async (...args) => (await queueLines(...args)).filter(line => line.startsWith('mac-queue '));

const env = { GITHUB_RUN_ID: '23', GITHUB_RUN_ATTEMPT: '2', GITHUB_WORKFLOW: 'Product CI' };
const job = {
  run_id: 23, run_attempt: 2, name: 'desktop-native', labels: ['macos-15'], runner_id: 12,
  steps: [{}], status: 'completed', conclusion: 'success',
  created_at: '2026-05-01T11:50:00Z', started_at: '2026-05-01T11:50:09Z', completed_at: '2026-05-01T12:05:01Z',
};
const read = (...jobs) => async endpoint => {
  assert.equal(endpoint, 'actions/runs/23/attempts/2/jobs?per_page=100');
  return { jobs, total_count: jobs.length };
};
const prefix = 'mac-queue attempt=2 runner=macos-15 ';

test('Linux diagnostics cover all aggregate dependencies and distinguish waiting, skipped and stale jobs', async () => {
  const { jobs } = parse(await readFile(new URL('../../.github/workflows/local-migration-baseline.yml', import.meta.url), 'utf8'));
  const names = jobs['local-migration-baseline'].needs.filter(id => jobs[id]['runs-on'] === 'ubuntu-latest')
    .map(id => jobs[id].name ?? id);
  const linux = names.map(name => ({ ...job, name, labels: ['ubuntu-latest'] }));
  const lines = await queueLines(env, read(job, ...linux));
  assert.deepEqual(lines.slice(1).sort(), names.map(name =>
    'linux-queue attempt=2 job=' + name + ' status=assigned queueSeconds=9 executionSeconds=892').sort());
  const sample = { ...job, name: 'tooling', labels: ['ubuntu-latest'] };
  for (const [extra, expected] of [
    [{ conclusion: 'skipped', labels: [] }, 'skipped'],
    [{ conclusion: 'cancelled', runner_id: 0, steps: [] }, 'unassigned elapsedSeconds=901'],
    [{ run_attempt: 1 }, 'unavailable'], [{ labels: ['macos-15'] }, 'unavailable'],
    [{ started_at: job.completed_at, completed_at: job.created_at }, 'unavailable'],
  ]) {
    const rows = await queueLines(env, read({ ...sample, ...extra }, { ...job, name: '::warning::private' }));
    assert.ok(rows.includes('linux-queue attempt=2 job=tooling status=' + expected));
    assert.doesNotMatch(rows.join('\n'), /private/);
  }
  for (const load of [read(), read(sample, sample), async () => { throw new Error('private'); }]) {
    const rows = await queueLines(env, load);
    assert.ok(rows.some(line => line.startsWith('linux-queue ') && line.endsWith('status=unavailable')));
  }
});

test('Mac timings separate scheduled, unassigned and skipped jobs in the current attempt', async () => {
  for (const conclusion of ['success', 'failure', 'cancelled']) {
    assert.deepEqual(await macQueueLines(env, read({ ...job, conclusion })),
      [prefix + 'status=assigned queueSeconds=9 executionSeconds=892']);
  }
  assert.deepEqual(await macQueueLines(env, read({
    ...job, runner_id: 0, steps: [], conclusion: 'cancelled', started_at: job.created_at,
  })), [prefix + 'status=unassigned elapsedSeconds=901']);
  assert.deepEqual(await macQueueLines(env, read({ ...job, conclusion: 'skipped', labels: [] })),
    [prefix + 'status=skipped']);
});

test('missing, ambiguous, stale or invalid metadata never counts as a queue sample or exposes details', async () => {
  for (const load of [read(), read(job, job), async () => { throw new Error('private'); },
    async () => ({ total_count: 101, jobs: [job] }),
    ...[{ run_id: 24 }, { run_attempt: 1 }, { labels: ['macos-15-xlarge'] }, { status: 'queued' },
      { created_at: null }, { started_at: '2026-02-30T12:00:00Z' }, { started_at: 'private' },
      { completed_at: job.created_at }, { runner_id: 0 }, { steps: [] }].map(extra => read({ ...job, ...extra }))]) {
    assert.match((await macQueueLines(env, load))[0], /^(?:mac-queue |mac-queue attempt=2 runner=macos-15 )status=unavailable$/);
  }
  let calls = 0;
  await macQueueLines({ ...env, GITHUB_RUN_ID: '../' }, () => calls++);
  assert.equal(calls, 0);
});

test('Mac trial runs identical native steps and restricts explicit paid opt-in to main', async () => {
  const workflow = async file => parse(await readFile(new URL('../../.github/workflows/' + file, import.meta.url), 'utf8'));
  const product = await workflow('local-migration-baseline.yml');
  const trial = await workflow('mac-runner-trial.yml');
  assert.deepEqual(Object.keys(trial.on), ['workflow_dispatch']);
  const { confirm, comparison } = trial.on.workflow_dispatch.inputs;
  assert.equal(comparison.type, 'choice');
  assert.equal(comparison.required, true);
  assert.equal(comparison.default, 'macos-26');
  assert.deepEqual(comparison.options, ['macos-26', 'macos-15-xlarge']);
  assert.equal(confirm.type, 'boolean');
  assert.equal(confirm.default, false);
  assert.equal(confirm.required, true);
  assert.deepEqual(trial.permissions, { contents: 'read' });
  const { compare, timings } = trial.jobs;
  const guard = "inputs.confirm && github.ref_type == 'branch' && (inputs.comparison == 'macos-26' || (inputs.comparison == 'macos-15-xlarge' && github.ref == 'refs/heads/main'))";
  assert.equal(compare.if, "${{ " + guard + " }}");
  const runner = ['macos-15', '${{ inputs.comparison }}'];
  assert.deepEqual(compare.strategy, { 'fail-fast': false, matrix: { runner } });
  assert.equal(compare['runs-on'], '${{ matrix.runner }}');
  assert.equal(compare.name, 'trial-${{ matrix.runner }}');
  // Both the app build and native fixtures invoke clang, on both runners.
  assert.deepEqual(compare.env, { MACOSX_DEPLOYMENT_TARGET: '15.1.1' });
  assert.equal(product.jobs.desktop['runs-on'], runner[0]);
  assert.equal(compare['timeout-minutes'], product.jobs.desktop['timeout-minutes']);
  assert.deepEqual(compare.steps, product.jobs.desktop.steps);
  assert.equal(timings.needs, 'compare');
  assert.equal(timings.if, "${{ always() && " + guard + " }}");
  assert.deepEqual(timings.permissions, { contents: 'read', actions: 'read' });
  const report = product.jobs['local-migration-baseline'].steps.at(-2);
  assert.deepEqual(timings.steps.at(-1), {
    ...report, name: 'Report Mac queue and execution times', env: { ...report.env, CI_TRIAL_RUNNER: '${{ inputs.comparison }}' },
  });
  assert.equal(report.run, "node scripts/local-migration/ci-mac-queue.mjs || echo 'mac-queue status=unavailable'");
  assert.deepEqual(report.env, { CI_TIMING_TOKEN: '${{ github.token }}' });
  for (const label of comparison.options) {
    const labels = ['macos-15', label];
    assert.deepEqual(await queueLines({ ...env, GITHUB_WORKFLOW: trial.name, CI_TRIAL_RUNNER: label },
      read(...labels.map(name => ({ ...job, name: 'trial-' + name, labels: [name] })))),
    labels.map(name => 'mac-queue attempt=2 runner=' + name + ' status=assigned queueSeconds=9 executionSeconds=892'));
  }
  assert.deepEqual(await macQueueLines({ ...env, GITHUB_WORKFLOW: trial.name, CI_TRIAL_RUNNER: 'untrusted' },
    read(job)), ['mac-queue status=unavailable']);
});
