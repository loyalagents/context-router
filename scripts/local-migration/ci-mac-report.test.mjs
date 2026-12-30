import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from 'yaml';
import { githubClient, macNotice } from './ci-mac-report.mjs';

const repository = 'owner/repo';
const head = 'a'.repeat(40);
const path = '.github/workflows/native-qualification.yml';
const qualification = parse(await readFile(new URL('../../' + path, import.meta.url), 'utf8'));

test('only a read-only Linux report follows unsuccessful tag and manual Mac qualification', async () => {
  const workflow = parse(await readFile(new URL('../../.github/workflows/mac-qualification-report.yml', import.meta.url), 'utf8'));
  assert.deepEqual(workflow.on, { workflow_run: { workflows: [qualification.name], types: ['completed'] } });
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(Object.keys(workflow.jobs), ['report']);
  const { report } = workflow.jobs;
  assert.equal(report['runs-on'], 'ubuntu-latest');
  assert.deepEqual(report.permissions, { contents: 'read', actions: 'read', checks: 'read' });
  assert.equal(report.if, "github.event.workflow_run.head_repository.full_name == github.repository && " +
    "(github.event.workflow_run.event == 'push' || github.event.workflow_run.event == 'workflow_dispatch') && " +
    "github.event.workflow_run.conclusion != 'success'");
  const { steps } = report;
  assert.equal(steps.length, 3);
  assert.match(steps[0].uses, /^actions\/checkout@[a-f0-9]{40}$/);
  assert.deepEqual(steps[0].with, { ref: '${{ github.sha }}', 'persist-credentials': false,
    'sparse-checkout': 'scripts/local-migration/ci-mac-report.mjs', 'sparse-checkout-cone-mode': false });
  assert.match(steps[1].uses, /^actions\/setup-node@[a-f0-9]{40}$/);
  assert.deepEqual(steps[1].with, { 'node-version': '24.21.0' });
  assert.equal(steps[2].run, 'node scripts/local-migration/ci-mac-report.mjs');
  assert.deepEqual(steps[2].env, { GH_TOKEN: '${{ github.token }}' });
  await assert.rejects(readFile(new URL('../../.github/workflows/retry-macos.yml', import.meta.url)), { code: 'ENOENT' });
});

function fixture(event = 'push', attempt = 1) {
  const run = {
    id: 42, check_suite_id: 3, status: 'completed', conclusion: 'failure',
    run_attempt: attempt, name: qualification.name, path, head_sha: head, event,
    repository: { full_name: repository }, head_repository: { full_name: repository },
  };
  const job = { id: 10, name: qualification.jobs.native.name, run_id: 42, run_attempt: attempt, head_sha: head,
    status: 'completed', labels: ['macos-15'], conclusion: 'cancelled', steps: [],
    runner_id: 0, runner_name: '', check_run_url: 'https://api.github.com/repos/owner/repo/check-runs/91' };
  const check = { id: 91, name: job.name, app: { slug: 'github-actions' }, head_sha: head, check_suite: { id: 3 },
    status: 'completed', conclusion: 'cancelled', output: { annotations_count: 2 } };
  const notes = [
    { path: '.github', annotation_level: 'failure', message: 'The job was not acquired by Runner of type hosted even after multiple attempts' },
    { path: '.github', annotation_level: 'notice', message: 'Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.' },
  ];
  const list = { total_count: 1, jobs: [job] };
  const data = {
    [`actions/runs/42/attempts/${attempt}/jobs?per_page=100`]: list,
    'check-runs/91': check, 'check-runs/91/annotations?per_page=100': notes,
  };
  const calls = [];
  const github = async (endpoint, method = 'GET') => {
    calls.push([method, endpoint]);
    return data[endpoint];
  };
  return { args: { run, github, repository }, run, job, check, notes, list, calls };
}

test('capacity requires matching GitHub evidence on the exact attempt and never requests another run', async () => {
  for (const event of ['push', 'workflow_dispatch']) {
    for (const attempt of [1, 2]) {
      const f = fixture(event, attempt);
      if (attempt === 2) f.run.conclusion = 'cancelled';
      assert.match(await macNotice(f.args), /^::notice.*capacity.*Native tests did not run.*No automatic retry/);
      assert.deepEqual(f.calls, [
        ['GET', `actions/runs/42/attempts/${attempt}/jobs?per_page=100`],
        ['GET', 'check-runs/91'], ['GET', 'check-runs/91/annotations?per_page=100'],
      ]);
    }
  }
});

test('a failed build or timeout after assignment stays an error without echoing untrusted steps', async () => {
  for (const conclusion of ['failure', 'timed_out']) {
    const f = fixture('workflow_dispatch');
    Object.assign(f.job, { conclusion, runner_id: 123, steps: [{ name: '::private' }] });
    const notice = await macNotice(f.args);
    assert.match(notice, /^::error.*failed/);
    assert.doesNotMatch(notice, /private/);
    assert.deepEqual(f.calls, [['GET', 'actions/runs/42/attempts/1/jobs?per_page=100']]);
  }
});

test('unrelated, scheduled or foreign runs cannot trigger even a metadata read', async () => {
  for (const change of [
    f => f.run.event = 'schedule', f => f.run.event = 'pull_request', f => f.run.conclusion = 'success',
    f => f.run.name = 'Product CI', f => f.run.path += '.old', f => f.run.status = 'queued',
    f => f.run.repository.full_name = 'other/repo', f => f.run.head_repository.full_name = 'fork/repo',
    f => f.run.id = -1, f => f.run.run_attempt = 0, f => f.run.head_sha = 'invalid',
  ]) {
    const f = fixture();
    change(f);
    assert.match(await macNotice(f.args), /^::warning.*unverified/, String(change));
    assert.deepEqual(f.calls, [], String(change));
  }
});

test('ambiguous, incomplete or conflicting evidence cannot produce a capacity notice', async () => {
  for (const change of [
    f => f.list.total_count++, f => f.list.jobs.push(f.job), f => f.job.name = 'desktop-native',
    f => f.job.run_id++, f => f.job.run_attempt++, f => f.job.head_sha = 'b'.repeat(40), f => f.job.id = -1,
    f => f.job.conclusion = 'failure', f => f.job.runner_id++, f => f.job.runner_name = 'runner',
    f => f.job.steps.push({ name: 'Set up job' }), f => f.job.labels = ['self-hosted'],
    f => f.job.check_run_url = 'https://example.org/check-runs/91', f => f.check.id++,
    f => f.check.name = 'desktop-native', f => f.check.check_suite.id++, f => f.check.app.slug = 'other',
    f => f.check.head_sha = 'b'.repeat(40), f => f.check.conclusion = 'success',
    f => f.check.output.annotations_count++, f => f.notes.pop(), f => f.notes.push(f.notes[0]),
    f => f.notes[0].message += ' extra', f => f.notes[1].annotation_level = 'failure',
    f => f.notes[0].path = 'other',
  ]) {
    const f = fixture();
    change(f);
    assert.match(await macNotice(f.args), /^::warning.*unverified/, String(change));
    assert.ok(f.calls.every(([method]) => method === 'GET'));
  }
});

test('API failures produce a fixed warning without redirects, writes or token disclosure', async () => {
  const calls = [];
  const github = githubClient(repository, 'private-token', async (url, options) => {
    calls.push([url, options.method, options.redirect]);
    return new Response('private-token', { status: 403 });
  });
  const notice = await macNotice({ ...fixture().args, github });
  assert.match(notice, /^::warning.*unverified/);
  assert.doesNotMatch(notice, /private-token/);
  assert.deepEqual(calls, [['https://api.github.com/repos/owner/repo/actions/runs/42/attempts/1/jobs?per_page=100', 'GET', 'error']]);
});
