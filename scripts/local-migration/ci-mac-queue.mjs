import { appendFileSync } from 'node:fs';
import { githubReader } from './ci-native-reuse.mjs';

function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value.replace('Z', '.000Z') ? ms / 1000 : NaN;
}

function timing(jobs, run, attempt, name, label) {
  const matches = jobs.filter(job => job.name === name);
  const [job] = matches;
  if (matches.length !== 1 || job.run_id !== run || job.run_attempt !== attempt ||
      job.status !== 'completed') return 'status=unavailable';
  if (job.conclusion === 'skipped') return 'status=skipped';
  if (job.labels?.length !== 1 || job.labels[0] !== label || !Array.isArray(job.steps)) return 'status=unavailable';

  const created = timestamp(job.created_at);
  const completed = timestamp(job.completed_at);
  // GitHub can set started_at to created_at even when no machine ever ran the job.
  if (job.runner_id === 0 && job.steps.length === 0 && job.conclusion === 'cancelled' && completed >= created) {
    return `status=unassigned elapsedSeconds=${completed - created}`;
  }
  const started = timestamp(job.started_at);
  if (!Number.isSafeInteger(job.runner_id) || job.runner_id <= 0 || !job.steps.length ||
      !(created <= started && started <= completed)) return 'status=unavailable';
  return `status=assigned queueSeconds=${started - created} executionSeconds=${completed - started}`;
}

// Only fixed names go into the summary. The aggregate itself is still running.
const linuxJobs = [
  'validation-selection', 'contracts', 'backend-tests', 'sqlite-tests', 'sqlite-hcp-tests',
  'sqlite-governance-tests', 'postgres-tests', 'postgres-identity-tests', 'frontend-build',
  'frontend-browser-tests', 'frontend-dashboard-tests', 'frontend-demo-tests',
  'packaging-qualification', 'restart-smoke', 'tooling', 'tooling-selective',
];

export async function queueLines(env, read = githubReader(env.GITHUB_REPOSITORY, env.CI_TIMING_TOKEN)) {
  const run = Number(env.GITHUB_RUN_ID), attempt = Number(env.GITHUB_RUN_ATTEMPT);
  const trial = env.GITHUB_WORKFLOW === 'Mac runner trial';
  const unavailable = ['mac-queue status=unavailable'];
  if (env.GITHUB_WORKFLOW === 'Product CI') unavailable.push('linux-queue status=unavailable');
  const comparison = env.CI_TRIAL_RUNNER;
  if (trial && !['macos-26', 'macos-15-xlarge'].includes(comparison)) return ['mac-queue status=unavailable'];
  if (!read || (!trial && env.GITHUB_WORKFLOW !== 'Product CI') ||
      ![run, attempt].every(id => Number.isSafeInteger(id) && id > 0)) return unavailable;
  try {
    const { total_count, jobs } = await read(`actions/runs/${run}/attempts/${attempt}/jobs?per_page=100`);
    if (!Array.isArray(jobs) || total_count !== jobs.length) return unavailable;
    const lines = (trial ? ['macos-15', comparison] : ['macos-15']).map(label => {
      const name = trial ? 'trial-' + label : 'desktop-native';
      return `mac-queue attempt=${attempt} runner=${label} ` + timing(jobs, run, attempt, name, label);
    });
    if (!trial) for (const name of linuxJobs) {
      lines.push(`linux-queue attempt=${attempt} job=${name} ` + timing(jobs, run, attempt, name, 'ubuntu-latest'));
    }
    return lines;
  } catch { return unavailable; }
}

if (import.meta.main) {
  const lines = await queueLines(process.env);
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.map(line => '    ' + line + '\n').join(''));
  }
}
