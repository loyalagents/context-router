import { qualificationRun } from './ci-qualification-run.mjs';

// Read only GitHub's own PR, workflow, job and Git metadata. Never download
// artifacts or parse logs produced by PR code. The caller verifies local Git.
export function githubReader(repository, token) {
  if (!token || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) return undefined;
  return async endpoint => {
    const response = await fetch(`https://api.github.com/repos/${repository}/${endpoint}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
      redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('GitHub metadata unavailable');
    return response.json();
  };
}

const id = value => Number.isSafeInteger(value) && value > 0;
const passed = item => item.status === 'completed' && item.conclusion === 'success';

export async function verifiedNativePass({ repository, checkout, base, tree, github }) {
  try {
    // Restrict reuse to one merged PR from this repository. Multiple results
    // or attempts with no clear latest successful job require a fresh Mac.
    const pulls = await github(`commits/${checkout}/pulls?per_page=2`);
    if (!Array.isArray(pulls) || pulls.length !== 1) return null;
    const [pr] = pulls;
    if (!id(pr.number) || pr.state !== 'closed' || typeof pr.merged_at !== 'string' ||
        !Number.isFinite(Date.parse(pr.merged_at)) || pr.merge_commit_sha !== checkout ||
        pr.base.ref !== 'main' || pr.base.sha !== base || pr.base.repo.full_name !== repository ||
        pr.head.repo.full_name !== repository || typeof pr.head.sha !== 'string' ||
        !/^[a-f0-9]{40}$/.test(pr.head.sha) || /^0+$/.test(pr.head.sha)) return null;
    const head = pr.head.sha;
    const runs = await github(`actions/workflows/local-migration-baseline.yml/runs?event=pull_request&head_sha=${head}&per_page=2`);
    const run = await qualificationRun(runs, github, repository, head, pr.number);
    if (!run) return null;
    if (!id(run.id) || !id(run.run_attempt) || !passed(run) || run.event !== 'pull_request' ||
        run.path !== '.github/workflows/local-migration-baseline.yml' || run.head_sha !== head ||
        run.repository.full_name !== repository || run.head_repository.full_name !== repository) return null;

    const jobs = await github(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
    if (jobs.total_count !== jobs.jobs.length) return null;
    const native = jobs.jobs.filter(job => job.name === 'desktop-native');
    if (native.length !== 1) return null;
    const [job] = native;
    if (!id(job.id) || !passed(job) || job.run_id !== run.id || job.run_attempt !== run.run_attempt ||
        job.head_sha !== head || job.labels.length !== 1 || job.labels[0] !== 'macos-15') return null;
    for (const name of ['Assert supported native architecture', 'Build native guardian and shell', 'Headless native fixtures']) {
      const steps = job.steps.filter(step => step.name === name);
      if (steps.length !== 1 || !passed(steps[0])) return null;
    }
    // The run's head_sha identifies the branch tip. The checkout step records
    // the actual github.sha (GitHub's temporary merge) and its PR ref.
    const checkouts = job.steps.filter(step => step.name.startsWith('Check out '));
    if (checkouts.length !== 1 || !passed(checkouts[0])) return null;
    const match = /^Check out ([a-f0-9]{40}) for refs\/pull\/(\d+)\/merge$/.exec(checkouts[0].name);
    if (!match || match[2] !== String(pr.number)) return null;
    const merge = match[1];
    const commit = await github(`git/commits/${merge}`);
    if (commit.sha !== merge || commit.parents.length !== 2 || commit.parents[0].sha !== base ||
        commit.parents[1].sha !== head || commit.tree.sha !== tree) return null;
    return { pr: pr.number, head, merge, tree, run: run.id, attempt: run.run_attempt, job: job.id };
  } catch {
    // A timeout, missing metadata or unexpected response cannot grant a skip.
    return null;
  }
}
