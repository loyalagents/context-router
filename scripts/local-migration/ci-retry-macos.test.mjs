import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from 'yaml';
import { retryMac, githubClient, macNotice } from './ci-retry-macos.mjs';

const repository = 'owner/repo';
const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const historicalBase = 'e'.repeat(40);
const merge = 'd'.repeat(40);
const path = '.github/workflows/local-migration-baseline.yml';
const product = parse(await readFile(new URL('../../' + path, import.meta.url), 'utf8'));
const nightlyPath = '.github/workflows/native-qualification.yml';
const nightly = parse(await readFile(new URL('../../' + nightlyPath, import.meta.url), 'utf8'));
const retry = 'actions/jobs/10/rerun';

function fixture(event = 'pull_request', recordedBase = base) {
  const repo = { full_name: repository };
  const pr = { number: 23, state: 'open', draft: false, merge_commit_sha: merge,
    base: { repo, sha: recordedBase, ref: 'main' }, head: { repo, sha: head } };
  const run = {
    id: 42, workflow_id: 7, check_suite_id: 3, status: 'completed', conclusion: 'failure',
    run_attempt: 1, name: 'Product CI', path, repository: repo, head_repository: repo,
    head_sha: head, head_branch: event === 'push' ? 'main' : 'feature', event,
    pull_requests: event === 'push' ? [] : [structuredClone(pr)],
  };
  const jobs = Object.entries(product.jobs).map(([key, job], index) => ({
    name: key === 'local-migration-baseline' ? key : job.name ?? key, id: index + 20, run_id: 42, run_attempt: 1, head_sha: head,
    status: 'completed', conclusion: key === 'local-migration-baseline' ? 'failure' : 'success',
  }));
  const mac = jobs.find(job => job.name === 'desktop-native');
  jobs.find(job => job.name === 'tooling-selective').conclusion = 'skipped';
  const selection = jobs.find(job => job.name === 'validation-selection');
  const checkout = { name: `Check out ${merge} for refs/pull/23/merge`, status: 'completed', conclusion: 'success' };
  selection.steps = [checkout];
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
  const main = { ref: 'refs/heads/main', object: { type: 'commit', sha: base } };
  const workflow = { sha: 'c'.repeat(40) };
  const headWorkflow = { ...workflow };
  const commit = { sha: merge, parents: [{ sha: base }, { sha: head }] };
  const data = {
    'actions/runs/42/attempts/1/jobs?per_page=100': list,
    'check-runs/91': check, 'check-runs/91/annotations?per_page=100': notes,
    [`contents/${path}?ref=${head}`]: headWorkflow, [`contents/${path}?ref=${base}`]: { ...workflow },
    [`git/commits/${merge}`]: commit, [`contents/${path}?ref=${merge}`]: workflow,
    [`actions/workflows/local-migration-baseline.yml/runs?event=${event}&head_sha=${head}&per_page=2`]: runs,
    'actions/runs/42': latest, 'pulls/23': pr, 'commits/main': tip, 'git/ref/heads/main': main,
  };
  const calls = [];
  const writes = [];
  const github = async (endpoint, method = 'GET') => {
    calls.push([method, endpoint]);
    if (method !== 'GET') return writes.push([method, endpoint]);
    assert.ok(Object.hasOwn(data, endpoint), 'unexpected endpoint ' + endpoint);
    return data[endpoint];
  };
  const reasons = [];
  return { args: { run, github, repository, trustedSha: base, onReject: reason => reasons.push(reason) },
    run, list, mac, jobs, check, notes, pr, tip, main, latest, runs, workflow, writes, data,
    headWorkflow, selection, checkout, commit, reasons, calls };
}

test('retry runs only trusted pinned code and only the final verdict depends on native', async () => {
  const workflow = parse(await readFile(new URL('../../.github/workflows/retry-macos.yml', import.meta.url), 'utf8'));
  assert.deepEqual(workflow.on, { workflow_run: { workflows: [nightly.name], types: ['completed'] } });
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(Object.keys(workflow.jobs), ['retry', 'report']);
  const report = workflow.jobs.report;
  assert.deepEqual(report.permissions, { contents: 'read', actions: 'read', checks: 'read' });
  assert.deepEqual(report.steps.slice(0, 2), workflow.jobs.retry.steps.slice(0, 2));
  assert.equal(report.steps[2].run, 'node scripts/local-migration/ci-retry-macos.mjs --report');
  assert.doesNotMatch(report.if, /run_attempt/);
  assert.match(report.if, /conclusion != 'success'/);
  assert.equal(report.needs, undefined);
  assert.match(workflow.jobs.retry.if, /github.run_attempt == 1 && github.event.workflow_run.run_attempt == 1/);
  assert.match(workflow.jobs.retry.if, /name == 'Mac native qualification' && github.event.workflow_run.event == 'schedule'/);
  assert.deepEqual(Object.keys(nightly.jobs), ['native']);
  const { permissions, steps } = workflow.jobs.retry;
  assert.deepEqual(permissions, { actions: 'write', checks: 'read', contents: 'read' });
  assert.equal(steps.length, 3);
  assert.match(steps[0].uses, /^actions\/checkout@[a-f0-9]{40}$/);
  assert.deepEqual(steps[0].with, { ref: '${{ github.sha }}', 'persist-credentials': false,
    'sparse-checkout': 'scripts/local-migration/ci-retry-macos.mjs\nscripts/local-migration/ci-qualification-run.mjs', 'sparse-checkout-cone-mode': false });
  assert.match(steps[1].uses, /^actions\/setup-node@[a-f0-9]{40}$/);
  assert.deepEqual(steps[1].with, { 'node-version': '24.21.0' });
  assert.equal(steps[2].run, 'node scripts/local-migration/ci-retry-macos.mjs');
  const selection = product.jobs['validation-selection'].steps[0];
  assert.equal(selection.name, 'Check out ${{ github.sha }} for ${{ github.ref }}');
  assert.equal(selection.uses, 'actions/checkout@v4');
  assert.equal(selection.with.ref, '${{ github.sha }}');
  assert.deepEqual(steps[2].env, { GH_TOKEN: '${{ github.token }}' });
  assert.deepEqual(Object.keys(product.jobs).filter(key => [product.jobs[key].needs].flat().includes('desktop')), ['local-migration-baseline']);
});

test('Mac retry accepts an older, distinct Linux preview only with evidence of a skipped Mac', async () => {
  for (const conclusion of ['skipped', 'cancelled']) {
    const f = fixture();
    Object.assign(f.latest, { display_title: 'Product CI', run_number: 7 });
    f.runs.total_count++;
    f.runs.workflow_runs.push({ ...f.latest, display_title: 'Draft preview refs/pull/23/merge', id: 41, run_number: 6 });
    const read = f.args.github;
    f.args.github = async (endpoint, method) => endpoint === 'actions/runs/41/jobs?filter=latest&per_page=100'
      ? { total_count: 2, jobs: [{ ...f.mac, conclusion, run_id: 41 },
        { ...f.selection, run_id: 41, name: 'draft-linux-preview' }] } : read(endpoint, method);
    const expected = conclusion === 'skipped';
    assert.equal(await retryMac(f.args), expected);
    assert.deepEqual(f.writes, expected ? [['POST', retry]] : []);
  }
});

test('Mac retry compares the actual test merge even when the branch has an older workflow', async () => {
  const f = fixture();
  f.headWorkflow.sha = head;
  assert.equal(await retryMac(f.args), true);
  assert.deepEqual(f.writes, [['POST', retry]]);
  assert.deepEqual(f.reasons, []);
  const push = fixture('push');
  push.headWorkflow.sha = head;
  assert.equal(await retryMac(push.args), false);
  assert.deepEqual(push.writes, []);
  assert.deepEqual(push.reasons, ['workflow-changed']);
});

function scheduled(conclusion = 'cancelled') {
  const f = fixture('push');
  Object.assign(f.run, { name: nightly.name, path: nightlyPath, event: 'schedule', conclusion });
  Object.assign(f.latest, f.run);
  f.mac.name = f.check.name = nightly.jobs.native.name;
  Object.assign(f.list, { jobs: [f.mac], total_count: 1 });
  f.data[`contents/${nightlyPath}?ref=${head}`] = f.headWorkflow;
  f.data[`contents/${nightlyPath}?ref=${base}`] = f.workflow;
  f.data['actions/workflows/native-qualification.yml/runs?event=schedule&per_page=1'] = {
    total_count: 10, workflow_runs: [structuredClone(f.latest)],
  };
  return f;
}

test('only the latest nightly sample can retry once after confirmed hosted capacity loss', async () => {
  for (const conclusion of ['failure', 'cancelled']) {
    const f = scheduled(conclusion);
    assert.equal(await retryMac(f.args), true);
    assert.deepEqual(f.writes, [['POST', retry]]);
  }
  for (const change of [
    f => f.run.event = 'workflow_dispatch', f => f.run.event = 'push', f => f.run.event = 'pull_request',
    f => f.run.path = path, f => f.run.head_branch = 'release', f => f.run.run_attempt++,
    f => f.run.head_repository = { full_name: 'fork/repo' }, f => f.run.conclusion = 'success',
    f => f.list.total_count++, f => f.list.jobs.push(f.mac), f => f.mac.run_id++, f => f.mac.run_attempt++,
    f => f.mac.name = 'desktop-native', f => f.mac.conclusion = 'failure', f => f.mac.runner_id++,
    f => f.mac.runner_name = 'assigned', f => f.mac.steps.push({}), f => f.mac.labels = ['macos-26'],
    f => f.check.name = 'desktop-native', f => f.check.check_suite.id++, f => f.notes.pop(),
    f => f.notes[0].message = 'cancelled', f => f.headWorkflow.sha = head,
    f => f.data['actions/workflows/native-qualification.yml/runs?event=schedule&per_page=1'].workflow_runs[0].id++,
    f => f.latest.run_attempt++, f => f.latest.head_sha = base, f => f.latest.event = 'workflow_dispatch',
  ]) {
    const f = scheduled();
    change(f);
    assert.equal(await retryMac(f.args), false, String(change));
    assert.deepEqual(f.writes, []);
  }
});

test('Mac retry accepts an older recorded PR base when the tested merge still matches main and the PR head', async () => {
  const f = fixture('pull_request', historicalBase);
  assert.equal(await retryMac(f.args), true);
  assert.deepEqual(f.reasons, []);
  assert.deepEqual(f.writes, [['POST', retry]]);
  assert.deepEqual(f.calls.slice(-3), [['GET', 'pulls/23'], ['GET', 'git/ref/heads/main'], ['POST', retry]]);
});

test('Mac retry rejects stale merges even when the PR still points to the tested checkout', async () => {
  for (const [reason, mutate] of [
    // main advanced before workflow_run, with or without an older recorded PR base.
    ['merge-parents', f => f.commit.parents[0].sha = historicalBase],
    ['merge-parents', f => f.commit.parents[0].sha = '1'.repeat(40)],
    // main advanced while the retry workflow was checking the run.
    ['target-changed', f => f.main.object.sha = 'f'.repeat(40)],
    ['target-changed', f => f.main.ref = 'refs/tags/main'],
    ['target-changed', f => f.main.object.type = 'tag'],
    ['target-changed', f => delete f.main.object],
    ['target-changed', f => f.pr.base.sha = base],
    ['superseded', f => f.latest.pull_requests[0].base.sha = base],
    ['workflow-changed', f => f.workflow.sha = head],
  ]) {
    const f = fixture('pull_request', historicalBase);
    mutate(f);
    assert.equal(await retryMac(f.args), false, String(mutate));
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.reasons, [reason], String(mutate));
  }
});

test('Mac retry rejects ambiguous, forged or superseded merge evidence with fixed diagnostics', async () => {
  for (const [reason, mutate] of [
    ['pr-identity', f => f.run.pull_requests = []],
    ['pr-identity', f => f.run.pull_requests[0].head.sha = merge],
    ['pr-identity', f => delete f.run.pull_requests[0].base.sha],
    ['job-inventory', f => f.list.total_count++],
    ['job-outcomes', f => f.mac.conclusion = 'failure'],
    ['other-failure', f => f.jobs.find(job => job.name === 'backend-tests').conclusion = 'failure'],
    ['other-failure', f => f.jobs.find(job => job.name === 'tooling').conclusion = 'failure'],
    ['job-outcomes', f => f.jobs.find(job => job.name === 'tooling-selective').conclusion = 'success'],
    ['check-metadata', f => f.check.output.annotations_count++],
    ['ambiguous-run', f => f.runs.total_count++],
    ['target-changed', f => f.pr.draft = true],
    ['checkout', f => delete f.selection.steps],
    ['checkout', f => f.selection.steps.push(f.checkout)],
    ['checkout', f => f.checkout.name += ' private-untrusted-input'],
    ['checkout', f => f.checkout.name = f.checkout.name.replace('/23/', '/24/')],
    ['checkout', f => f.checkout.conclusion = 'skipped'],
    ['checkout', f => f.checkout.status = 'in_progress'],
    ['merge-parents', f => f.commit.sha = head],
    ['merge-parents', f => f.commit.parents.reverse()],
    ['merge-parents', f => f.commit.parents[0].sha = merge],
    ['merge-parents', f => f.commit.parents[1].sha = base],
    ['merge-parents', f => f.commit.parents.push({ sha: merge })],
    ['workflow-changed', f => f.workflow.sha = head],
    ['superseded', f => f.latest.pull_requests[0].number++],
    ['superseded', f => f.latest.pull_requests[0].head.sha = merge],
    ['superseded', f => f.latest.pull_requests[0].base.sha = merge],
    ['target-changed', f => f.pr.merge_commit_sha = head],
    ['target-changed', f => f.pr.merge_commit_sha = null],
    ['capacity-annotations', f => f.notes[0].message = 'private-untrusted-input'],
    ['runner-assigned', f => f.mac.runner_id = 22],
  ]) {
    const f = fixture();
    mutate(f);
    assert.equal(await retryMac(f.args), false, String(mutate));
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.reasons, [reason], String(mutate));
  }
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
    assert.equal(f.reasons.length, 1, String(change));
    assert.match(f.reasons[0], /^[a-z-]+$/);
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

test('read-only Mac notices distinguish acquisition, exhausted retry, real failure and unknown outcomes', async () => {
  for (const n of [1, 2]) {
    const f = scheduled();
    f.run.run_attempt = f.mac.run_attempt = n;
    f.data['actions/runs/42/attempts/' + n + '/jobs?per_page=100'] = f.list;
    assert.match(await macNotice(f.args), n === 1 ? /^::notice.*capacity/ : /^::notice.*capacity.*exhausted/);
    f.notes.pop();
    assert.match(await macNotice(f.args), /^::warning.*unverified/);
    f.mac.conclusion = 'failure';
    f.mac.runner_id = 123;
    f.mac.steps.push({ name: 'private' });
    const failed = await macNotice(f.args);
    assert.match(failed, /^::error.*failed/);
    assert.doesNotMatch(failed, /private/);
    f.mac.head_sha = base;
    assert.match(await macNotice(f.args), /^::warning.*unverified/);
    assert.deepEqual(f.writes, []);
  }
  const f = scheduled();
  assert.match(await macNotice({ ...f.args, github: async () => { throw new Error('private'); } }), /^::warning.*unverified/);
  assert.deepEqual(f.writes, []);
});
