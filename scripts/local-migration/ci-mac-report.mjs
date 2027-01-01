import { appendFile, readFile } from 'node:fs/promises';

const id = value => Number.isSafeInteger(value) && value > 0;
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) && !/^0+$/.test(value);

export function githubClient(repository, token, fetchImpl = fetch) {
  if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('Missing GitHub credentials');
  return async endpoint => {
    const response = await fetchImpl(`https://api.github.com/repos/${repository}/${endpoint}`, {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
    });
    if (!response.ok) throw new Error('GitHub metadata unavailable');
    return response.json();
  };
}

async function confirmedCapacity(github, repository, run, job) {
  if (job.conclusion !== 'cancelled' || !Array.isArray(job.labels) || job.labels.length !== 1 ||
      job.labels[0] !== 'macos-15' || job.runner_id !== 0 || job.runner_name !== '' ||
      !Array.isArray(job.steps) || job.steps.length !== 0) return false;

  // Extract a numeric ID only. Never follow URLs supplied by the run.
  const prefix = `https://api.github.com/repos/${repository}/check-runs/`;
  if (!job.check_run_url?.startsWith(prefix)) return false;
  const checkId = Number(job.check_run_url.slice(prefix.length));
  if (!id(checkId) || prefix + checkId !== job.check_run_url) return false;
  const endpoint = 'check-runs/' + checkId;
  const check = await github(endpoint);
  if (check.id !== checkId || check.check_suite?.id !== run.check_suite_id || check.app?.slug !== 'github-actions' ||
      check.name !== job.name || check.head_sha !== run.head_sha || check.status !== 'completed' ||
      check.conclusion !== 'cancelled' || check.output?.annotations_count !== 2) return false;
  const notes = await github(endpoint + '/annotations?per_page=100');
  return Array.isArray(notes) && notes.length === 2 && notes.every(note => note.path === '.github') &&
    notes.some(note => note.annotation_level === 'failure' &&
      note.message === 'The job was not acquired by Runner of type hosted even after multiple attempts') &&
    notes.some(note => note.annotation_level === 'notice' &&
      note.message === 'Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.');
}

// Never copy a job/step name, annotation text or exception into a workflow command or Markdown.
export async function macNotice({ repository, run, github }) {
  const unknown = '::warning title=Mac qualification unverified::Inspect the source run. Missing evidence cannot qualify a release.';
  try {
    if (!id(run.id) || !id(run.run_attempt) || !id(run.check_suite_id) || !sha(run.head_sha) ||
        run.name !== 'Mac native qualification' || run.path !== '.github/workflows/native-qualification.yml' ||
        run.status !== 'completed' || !['failure', 'cancelled', 'timed_out'].includes(run.conclusion) ||
        run.repository?.full_name !== repository || run.head_repository?.full_name !== repository ||
        !['push', 'workflow_dispatch'].includes(run.event)) return unknown;
    const { jobs, total_count } = await github(`actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
    if (!Array.isArray(jobs) || total_count !== 1 || jobs.length !== 1) return unknown;
    const [job] = jobs;
    if (!id(job.id) || job.run_id !== run.id || job.run_attempt !== run.run_attempt || job.head_sha !== run.head_sha ||
        job.status !== 'completed' || job.name !== 'native-qualification') return unknown;
    if (['failure', 'timed_out'].includes(job.conclusion) && id(job.runner_id) && Array.isArray(job.steps) && job.steps.length) {
      return '::error title=Mac qualification failed::A runner started. Inspect the failed build or fixture step before release.';
    }
    if (!await confirmedCapacity(github, repository, run, job)) return unknown;
    return '::notice title=Mac runner capacity::No runner was assigned. Native tests did not run. No automatic retry. Release qualification remains pending.';
  } catch { return unknown; }
}

if (import.meta.main) {
  const { GITHUB_EVENT_PATH, GITHUB_REPOSITORY: repository, GH_TOKEN, GITHUB_STEP_SUMMARY } = process.env;
  const { workflow_run: run } = JSON.parse(await readFile(GITHUB_EVENT_PATH, 'utf8'));
  const notice = await macNotice({ repository, run, github: githubClient(repository, GH_TOKEN) });
  console.log(notice);
  if (GITHUB_STEP_SUMMARY && id(run.id) && id(run.run_attempt)) {
    const link = `https://github.com/${repository}/actions/runs/${run.id}/attempts/${run.run_attempt}`;
    await appendFile(GITHUB_STEP_SUMMARY,
      `### ${notice.split('title=')[1].replace('::', '\n\n')}\n\n[Source run](${link})\n`);
  }
}
