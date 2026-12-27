import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from 'yaml';
import { retryMac, githubClient } from './ci-retry-macos.mjs';

const repository = 'owner/repo';
const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const path = '.github/workflows/local-migration-baseline.yml';
const product = parse(await readFile(new URL('../../' + path, import.meta.url), 'utf8'));
const retry = 'actions/jobs/10/rerun';

function fixture(event = 'pull_request') {
  const repo = { full_name: repository };
  const pr = { number: 23, state: 'open', base: { repo, sha: base, ref: 'main' }, head: { repo, sha: head } };
  const run = {
    id: 42, workflow_id: 7, check_suite_id: 3, status: 'completed', conclusion: 'failure',
    run_attempt: 1, name: 'Product CI', path, repository: repo, head_repository: repo,
    head_sha: head, head_branch: event === 'push' ? 'main' : 'feature', event,
    pull_requests: event === 'push' ? [] : [structuredClone(pr)],
  };
  const jobs = Object.entries(product.jobs).map(([key, job], index) => ({
    name: job.name ?? key, id: index + 20, run_id: 42, run_attempt: 1, head_sha: head,
    status: 'completed', conclusion: key === 'local-migration-baseline' ? 'failure' : 'success',
  }));
  const mac = jobs.find(job => job.name === 'desktop-native');
  Object.assign(mac, { id: 10, labels: ['macos-15'], conclusion: 'cancelled', steps: [],
    runner_id: 0, runner_name: '', check_run_url: 'https://api.github.com/repos/owner/repo/check-runs/91' });
  const check = { id: 91, name: mac.name, app: { slug: 'github-actions' }, head_sha: head, check_suite: { id: 3 },
    status: 'completed', conclusion: 'cancelled', output: { annotations_count: 2 } };
  const notes = [
    { path: '.github', annotation_level: 'failure', message: 'The job was not acquired by Runner of type hosted even after multiple attempts' },
    { path: '.github', annotation_level: 'notice', message: 'Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.' },
  ];
  const list = { total_count: jobs.length, jobs };
  const latest = structuredClone(run);
  const runs = { total_count: 1, workflow_runs: [latest] };
  const tip = { sha: head };
  const workflow = { sha: 'c'.repeat(40) };
  const data = {
    'actions/runs/42/attempts/1/jobs?per_page=100': list,
    'check-runs/91': check, 'check-runs/91/annotations?per_page=100': notes,
    [`contents/${path}?ref=${head}`]: workflow, [`contents/${path}?ref=${base}`]: { ...workflow },
    [`actions/workflows/local-migration-baseline.yml/runs?event=${event}&head_sha=${head}&per_page=2`]: runs,
    'actions/runs/42': latest, 'pulls/23': pr, 'commits/main': tip,
  };
  const writes = [];
  const github = async (endpoint, method = 'GET') => {
    if (method !== 'GET') return writes.push([method, endpoint]);
    assert.ok(Object.hasOwn(data, endpoint), 'unexpected endpoint ' + endpoint);
    return data[endpoint];
  };
  return { args: { run, github, repository, trustedSha: base }, run, list, mac, jobs, check, notes, pr, tip, latest, runs, workflow, writes };
}

test('retry runs only trusted pinned code and only the final verdict depends on native', async () => {
  const workflow = parse(await readFile(new URL('../../.github/workflows/retry-macos.yml', import.meta.url), 'utf8'));
  assert.deepEqual(workflow.on, { workflow_run: { workflows: [product.name], types: ['completed'] } });
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(Object.keys(workflow.jobs), ['retry']);
  const { permissions, steps } = workflow.jobs.retry;
  assert.deepEqual(permissions, { actions: 'write', checks: 'read', contents: 'read', 'pull-requests': 'read' });
  assert.equal(steps.length, 3);
  assert.match(steps[0].uses, /^actions\/checkout@[a-f0-9]{40}$/);
  assert.deepEqual(steps[0].with, { ref: '${{ github.sha }}', 'persist-credentials': false,
    'sparse-checkout': 'scripts/local-migration/ci-retry-macos.mjs', 'sparse-checkout-cone-mode': false });
  assert.match(steps[1].uses, /^actions\/setup-node@[a-f0-9]{40}$/);
  assert.deepEqual(steps[1].with, { 'node-version': '24.21.0' });
  assert.equal(steps[2].run, 'node scripts/local-migration/ci-retry-macos.mjs');
  assert.deepEqual(steps[2].env, { GH_TOKEN: '${{ github.token }}' });
  assert.deepEqual(Object.keys(product.jobs).filter(key => [product.jobs[key].needs].flat().includes('desktop')), ['local-migration-baseline']);
});

test('only the unassigned capacity cancellation requests one job rerun on a current PR or main', async () => {
  for (const event of ['push', 'pull_request']) {
    const f = fixture(event);
    f.jobs.find(job => job.name === 'restart-smoke').conclusion = 'skipped';
    f.notes.reverse();
    await retryMac(f.args);
    assert.deepEqual(f.writes, [['POST', retry]]);
  }
});

test('manual cancellations, actual failures, forks, incomplete evidence and superseded attempts never retry', async () => {
  for (const change of [
    f => f.run.run_attempt++, f => f.run.conclusion = 'cancelled', f => f.run.event = 'workflow_dispatch',
    f => f.run.path += '.old', f => f.run.name = 'Other', f => f.run.head_repository = { full_name: 'fork/repo' },
    f => f.run.pull_requests = [], f => f.pr.state = 'closed', f => f.pr.head.sha = base, f => f.pr.base.sha = head,
    f => f.pr.head.repo = { full_name: 'fork/repo' }, f => f.workflow.sha = head,
    f => f.runs.total_count++, f => f.latest.id++, f => f.latest.run_attempt++, f => f.latest.status = 'in_progress',
    f => f.latest.workflow_id++, f => f.latest.head_sha = base, f => f.list.total_count++,
    f => { f.jobs.splice(3, 1); f.list.total_count--; }, f => f.jobs[3].name = 'unexpected',
    f => f.jobs[0].conclusion = 'failure', f => f.jobs[0].name = f.mac.name,
    f => f.jobs.at(-1).conclusion = 'success', f => f.jobs[0].conclusion = 'skipped',
    f => f.mac.run_attempt++, f => f.mac.run_id++, f => f.mac.head_sha = base, f => f.mac.id = -1,
    f => f.mac.conclusion = 'failure', f => f.mac.runner_id = 55, f => f.mac.runner_name = 'runner',
    f => f.mac.steps.push({ name: 'Set up job' }), f => f.mac.labels = ['self-hosted'],
    f => f.mac.check_run_url = 'https://example.org/check-runs/91', f => f.check.id++,
    f => f.check.check_suite.id++, f => f.check.app.slug = 'other', f => f.check.head_sha = base,
    f => f.check.output.annotations_count++, f => f.notes.pop(), f => f.notes.push(f.notes[0]),
    f => f.notes[0].message += ' extra', f => f.notes[1].annotation_level = 'failure',
  ]) {
    const f = fixture();
    change(f);
    await retryMac(f.args);
    assert.deepEqual(f.writes, [], String(change));
  }
  for (const change of [f => f.tip.sha = base, f => f.run.head_branch = 'other']) {
    const f = fixture('push');
    change(f);
    await retryMac(f.args);
    assert.deepEqual(f.writes, []);
  }
});

test('API errors fail visibly without repeating the POST or exposing the token', async () => {
  const calls = [];
  const github = githubClient(repository, 'private-token', async (url, options) => {
    calls.push([url, options.method, options.redirect]);
    return new Response('private-token', { status: 403 });
  });
  await assert.rejects(github(retry, 'POST'), { message: 'GitHub POST failed (403)' });
  assert.deepEqual(calls, [['https://api.github.com/repos/owner/repo/' + retry, 'POST', 'error']]);
});
