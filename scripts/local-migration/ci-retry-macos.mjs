import { qualificationRun } from './ci-qualification-run.mjs';
import { appendFile, readFile } from 'node:fs/promises';

const workflow = 'local-migration-baseline.yml';
const path = '.github/workflows/' + workflow;
const nightlyWorkflow = 'native-qualification.yml';
const nightlyPath = '.github/workflows/' + nightlyWorkflow;
const id = value => Number.isSafeInteger(value) && value > 0;
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) && !/^0+$/.test(value);

export function githubClient(repository, token, fetchImpl = fetch) {
  if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('Missing GitHub credentials');
  return async (endpoint, method = 'GET') => {
    const response = await fetchImpl(`https://api.github.com/repos/${repository}/${endpoint}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
    });
    if (method === 'POST' ? response.status !== 201 : !response.ok) {
      throw new Error(`GitHub ${method} failed (${response.status})`);
    }
    if (method === 'GET') return response.json();
  };
}

function runRejection(run, repository) {
  if (!id(run?.id) || !id(run.workflow_id) || !id(run.check_suite_id) || !sha(run.head_sha) ||
      run.run_attempt !== 1 || run.status !== 'completed' ||
      run.repository?.full_name !== repository || run.head_repository?.full_name !== repository) return 'ineligible-run';
  if (run.event === 'schedule') {
    return run.name === 'Mac native qualification' && run.path === nightlyPath && run.head_branch === 'main' &&
      ['cancelled', 'failure'].includes(run.conclusion) ? null : 'ineligible-run';
  }
  if (run.name !== 'Product CI' || run.path !== path || run.conclusion !== 'failure') return 'ineligible-run';
  if (run.event === 'push' && run.head_branch === 'main') return null;
  if (run.event !== 'pull_request') return 'ineligible-run';
  const prs = run.pull_requests;
  if (!Array.isArray(prs) || prs.length !== 1 || !id(prs[0]?.number) ||
      !sha(prs[0].base?.sha) || prs[0].head?.sha !== run.head_sha) return 'pr-identity';
  return null;
}

// Fail closed if the workflow changes its job inventory. The fixture test
// derives the expected successful case directly from the Product CI YAML.
const expectedJobs = new Set([
  'contracts', 'validation-selection', 'backend-tests', 'sqlite-tests', 'sqlite-hcp-tests', 'sqlite-governance-tests',
  'postgres-tests', 'postgres-identity-tests', 'frontend-build', 'frontend-browser-tests', 'frontend-dashboard-tests', 'frontend-demo-tests', 'desktop-native',
  'packaging-qualification', 'tooling', 'tooling-selective', 'restart-smoke', 'local-migration-baseline',
]);

function unassignedMac({ jobs, total_count }, run) {
  if (!Array.isArray(jobs) || jobs.length !== total_count || total_count !== expectedJobs.size ||
      new Set(jobs.map(job => job.name)).size !== total_count ||
      new Set(jobs.map(job => job.id)).size !== total_count ||
      jobs.some(job => !expectedJobs.has(job.name) || !id(job.id) || job.run_id !== run.id || job.run_attempt !== 1 ||
        job.head_sha !== run.head_sha || job.status !== 'completed')) return { reason: 'job-inventory' };
  const results = new Map(jobs.map(job => [job.name, job.conclusion]));
  if (results.get('contracts') !== 'success' || results.get('validation-selection') !== 'success' ||
      results.get('local-migration-baseline') !== 'failure' || results.get('desktop-native') !== 'cancelled') {
    return { reason: 'job-outcomes' };
  }
  results.delete('desktop-native');
  results.delete('local-migration-baseline');
  if (![...results.values()].every(result => ['success', 'skipped'].includes(result))) return { reason: 'other-failure' };
  if (results.get('tooling') === 'success' && results.get('tooling-selective') === 'success') return { reason: 'job-outcomes' };
  const mac = jobs.find(job => job.name === 'desktop-native');
  return unassigned(mac);
}

function unassigned(mac) {
  if (Array.isArray(mac.labels) && mac.labels.length === 1 && mac.labels[0] === 'macos-15' && mac.runner_id === 0 &&
      mac.runner_name === '' && Array.isArray(mac.steps) && mac.steps.length === 0) return { mac };
  return { reason: 'runner-assigned' };
}

function unassignedNightly({ jobs, total_count }, run) {
  if (total_count !== 1 || !Array.isArray(jobs) || jobs.length !== 1) return { reason: 'job-inventory' };
  const [mac] = jobs;
  if (!id(mac?.id) || mac.name !== 'native-qualification' || mac.run_id !== run.id ||
      mac.run_attempt !== 1 || mac.head_sha !== run.head_sha || mac.status !== 'completed' ||
      mac.conclusion !== 'cancelled') return { reason: 'job-outcomes' };
  return unassigned(mac);
}

async function capacityRejection(github, repository, run, mac) {
  // Extract a numeric ID only. Never follow URLs supplied by the run.
  const prefix = `https://api.github.com/repos/${repository}/check-runs/`;
  if (!mac.check_run_url?.startsWith(prefix)) return 'check-url';
  const checkId = Number(mac.check_run_url.slice(prefix.length));
  if (!id(checkId) || prefix + checkId !== mac.check_run_url) return 'check-url';
  const endpoint = 'check-runs/' + checkId;
  const check = await github(endpoint);
  if (check.id !== checkId || check.check_suite?.id !== run.check_suite_id || check.app?.slug !== 'github-actions' ||
      check.name !== mac.name || check.head_sha !== run.head_sha || check.status !== 'completed' ||
      check.conclusion !== 'cancelled' || check.output?.annotations_count !== 2) return 'check-metadata';
  const notes = await github(endpoint + '/annotations?per_page=100');
  const confirmed = Array.isArray(notes) && notes.length === 2 && notes.every(note => note.path === '.github') &&
    notes.some(note => note.annotation_level === 'failure' &&
      note.message === 'The job was not acquired by Runner of type hosted even after multiple attempts') &&
    notes.some(note => note.annotation_level === 'notice' &&
      note.message === 'Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.');
  return confirmed ? null : 'capacity-annotations';
}

// The run's head is the branch tip. Selection records the merge actually
// tested even if no Mac ever started. Treat this name as an untrusted hint.
function selectedMerge(jobs, number) {
  const steps = jobs.find(job => job.name === 'validation-selection')?.steps;
  if (!Array.isArray(steps)) return;
  const checkouts = steps.filter(step => step.name?.startsWith('Check out '));
  if (checkouts.length !== 1) return;
  const [step] = checkouts;
  const match = /^Check out ([a-f0-9]{40}) for refs\/pull\/(\d+)\/merge$/.exec(step.name);
  if (step.status === 'completed' && step.conclusion === 'success' &&
      match?.[2] === String(number) && sha(match[1])) return match[1];
}

async function currentTarget(github, repository, run, tested) {
  if (run.event === 'push') return (await github('commits/main')).sha === run.head_sha;
  const [original] = run.pull_requests;
  const pr = await github('pulls/' + original.number);
  return pr.number === original.number && pr.state === 'open' && pr.draft === false && pr.base?.ref === 'main' &&
    pr.base.repo?.full_name === repository && pr.head?.repo?.full_name === repository &&
    pr.head.sha === run.head_sha && original.head?.sha === run.head_sha &&
    sha(pr.base.sha) && pr.base.sha === original.base?.sha && pr.merge_commit_sha === tested;
}

export async function retryMac({ repository, trustedSha, run, github, onReject }) {
  // Emit only fixed reasons. Never log step names, annotations or payloads.
  const reject = reason => { onReject?.(reason); return false; };
  if (!sha(trustedSha)) return reject('trusted-sha');
  const ineligible = runRejection(run, repository);
  if (ineligible) return reject(ineligible);
  const attempt = await github(`actions/runs/${run.id}/attempts/1/jobs?per_page=100`);
  const nightly = run.event === 'schedule';
  const { mac, reason } = nightly ? unassignedNightly(attempt, run) : unassignedMac(attempt, run);
  if (!mac) return reject(reason);
  const failure = await capacityRejection(github, repository, run, mac);
  if (failure) return reject(failure);

  let tested = run.head_sha;
  const pr = run.event === 'pull_request' && run.pull_requests[0];
  if (pr) {
    tested = selectedMerge(attempt.jobs, pr.number);
    if (!tested) return reject('checkout');
    const commit = await github('git/commits/' + tested);
    // The recorded PR base can predate the tested merge. Check it for consistency
    // across reads and use workflow_run's pinned main to verify the first parent.
    if (commit.sha !== tested || !Array.isArray(commit.parents) || commit.parents.length !== 2 ||
        commit.parents[0]?.sha !== trustedSha || commit.parents[1]?.sha !== run.head_sha) {
      return reject('merge-parents');
    }
  }

  // GitHub reruns dependents too. Only the reviewed graphs are eligible.
  // runRejection has bound the workflow path to the event.
  const trusted = await github(`contents/${run.path}?ref=${trustedSha}`);
  const candidate = await github(`contents/${run.path}?ref=${tested}`);
  if (!sha(trusted.sha) || trusted.sha !== candidate.sha) return reject('workflow-changed');

  if (nightly) {
    // A newer main push does not supersede the scheduled sample. A newer
    // schedule does, even when both schedules refer to the same commit.
    const runs = await github(`actions/workflows/${nightlyWorkflow}/runs?event=schedule&per_page=1`);
    const [current] = Array.isArray(runs.workflow_runs) ? runs.workflow_runs : [];
    if (runs.workflow_runs?.length !== 1 || !id(runs.total_count) || runRejection(current, repository) ||
        current.event !== 'schedule' || current.id !== run.id || current.head_sha !== run.head_sha ||
        current.workflow_id !== run.workflow_id || current.check_suite_id !== run.check_suite_id) return reject('ambiguous-run');
  } else {
    // A stale PR retry could cancel a newer run in the same concurrency group.
    const runs = await github(`actions/workflows/${workflow}/runs?event=${run.event}&head_sha=${run.head_sha}&per_page=2`);
    const qualified = await qualificationRun(runs, github, repository, run.head_sha, pr?.number);
    if (qualified?.id !== run.id) return reject('ambiguous-run');
  }
  const latest = await github('actions/runs/' + run.id);
  if (runRejection(latest, repository) || latest.id !== run.id || latest.workflow_id !== run.workflow_id ||
      latest.check_suite_id !== run.check_suite_id || latest.event !== run.event || latest.head_sha !== run.head_sha ||
      (pr && (latest.pull_requests[0].number !== pr.number ||
        latest.pull_requests[0].base?.sha !== pr.base.sha))) return reject('superseded');
  if (!nightly && !await currentTarget(github, repository, run, tested)) return reject('target-changed');
  if (pr) {
    // The PR's merge pointer can lag a main push while this workflow is running.
    const main = await github('git/ref/heads/main');
    if (main?.ref !== 'refs/heads/main' || main.object?.type !== 'commit' ||
        main.object.sha !== trustedSha) return reject('target-changed');
  }

  await github(`actions/jobs/${mac.id}/rerun`, 'POST');
  return true;
}

// The reporting job has read-only permissions. Never copy a job/step name,
// annotation text or exception into a workflow command or Markdown.
export async function macNotice({ repository, run, github }) {
  const unknown = '::warning title=Mac qualification unverified::Inspect the source run. Missing evidence cannot qualify a release.';
  try {
    if (!id(run.id) || !id(run.run_attempt) || !id(run.check_suite_id) || !sha(run.head_sha) ||
        run.name !== 'Mac native qualification' || run.path !== nightlyPath || run.status !== 'completed' ||
        run.repository?.full_name !== repository || run.head_repository?.full_name !== repository ||
        !['schedule', 'push', 'workflow_dispatch'].includes(run.event)) return unknown;
    const { jobs, total_count } = await github(`actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
    if (!Array.isArray(jobs) || total_count !== 1 || jobs.length !== 1) return unknown;
    const [job] = jobs;
    if (!id(job.id) || job.run_id !== run.id || job.run_attempt !== run.run_attempt || job.head_sha !== run.head_sha ||
        job.status !== 'completed' || job.name !== 'native-qualification') return unknown;
    if (['failure', 'timed_out'].includes(job.conclusion) && id(job.runner_id) && Array.isArray(job.steps) && job.steps.length) {
      return '::error title=Mac qualification failed::A runner started. Inspect the failed build or fixture step before release.';
    }
    if (job.conclusion !== 'cancelled' || !unassigned(job).mac ||
        await capacityRejection(github, repository, run, job)) return unknown;
    const next = run.event !== 'schedule' ? 'No automatic retry for release or manual runs.'
      : run.run_attempt > 1 ? 'Automatic retry exhausted.' : 'Only the guarded nightly retry is eligible.';
    return '::notice title=Mac runner capacity::No runner was assigned. Native tests did not run. ' + next;
  } catch { return unknown; }
}

if (import.meta.main) {
  const { GITHUB_EVENT_PATH, GITHUB_REPOSITORY: repository, GITHUB_SHA: trustedSha, GH_TOKEN } = process.env;
  const { workflow_run: run } = JSON.parse(await readFile(GITHUB_EVENT_PATH, 'utf8'));
  const github = githubClient(repository, GH_TOKEN);
  if (process.argv[2] === '--report') {
    const notice = await macNotice({ repository, run, github });
    console.log(notice);
    if (process.env.GITHUB_STEP_SUMMARY && id(run.id) && id(run.run_attempt)) {
      const link = `https://github.com/${repository}/actions/runs/${run.id}/attempts/${run.run_attempt}`;
      await appendFile(process.env.GITHUB_STEP_SUMMARY,
        `### ${notice.split('title=')[1].replace('::', '\n\n')}\n\n[Source run](${link})\n`);
    }
  } else if (process.argv.length === 2 && run.event === 'schedule') {
    const sent = await retryMac({ repository, trustedSha, run, github,
      onReject: reason => console.log(`Mac retry declined (${reason}).`) });
    if (sent) console.log('Requested one nightly native-qualification retry.');
  } else throw new Error('Invalid Mac reporting or retry invocation');
}
