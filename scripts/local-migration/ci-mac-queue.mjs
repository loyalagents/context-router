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

const positive = value => Number.isSafeInteger(value) && value > 0;
const missing = 'linux-concurrency status=unavailable';

// Count only assigned Ubuntu jobs. Job intervals are half-open, so handing a
// runner to another job at the same timestamp never adds a phantom runner.
function interval(job, run, attempt, until) {
  if (job.run_id !== run || job.run_attempt !== attempt ||
      job.labels?.length !== 1 || job.labels[0] !== 'ubuntu-latest' ||
      !positive(job.runner_id) || !Array.isArray(job.steps) || !job.steps.length) return;
  const created = timestamp(job.created_at), start = timestamp(job.started_at);
  const end = job.status === 'in_progress' ? until :
    job.status === 'completed' ? timestamp(job.completed_at) : NaN;
  if (created <= start && start <= end) return { created, start, end };
}

function summarize(own, others, from, until) {
  const changes = new Map();
  function add(start, end, field) {
    start = Math.max(from, start);
    end = Math.min(until, end);
    if (start >= end) return;
    for (const time of [start, end]) {
      if (!changes.has(time)) changes.set(time, { own: 0, other: 0, waiting: 0 });
      changes.get(time)[field] += time === start ? 1 : -1;
    }
  }
  for (const job of own) {
    add(job.created, job.start, 'waiting');
    add(job.start, job.end, 'own');
  }
  for (const job of others) add(job.start, job.end, 'other');
  let active = 0, other = 0, waiting = 0, previous = from;
  let peak = 0, peakOther = 0, at20Seconds = 0, queuedAt20Seconds = 0;
  for (const [time, change] of [...changes].sort(([a], [b]) => a - b)) {
    if (active + other >= 20) {
      at20Seconds += time - previous;
      if (waiting) queuedAt20Seconds += time - previous;
    }
    active += change.own;
    other += change.other;
    waiting += change.waiting;
    peak = Math.max(peak, active + other);
    peakOther = Math.max(peakOther, other);
    previous = time;
  }
  return `peak=${peak} peakOther=${peakOther} at20Seconds=${at20Seconds} queuedAt20Seconds=${queuedAt20Seconds}`;
}

// Repository sample, not organization billing data. One page plus at most
// six parallel attempt reads keeps even timeouts inside the reporting step.
async function linuxConcurrency(jobs, run, attempt, read) {
  try {
    const selected = jobs.filter(job => linuxJobs.includes(job.name) && job.conclusion !== 'skipped');
    if (new Set(selected.map(job => job.name)).size !== selected.length) return missing;
    const own = selected.map(job => interval(job, run, attempt)).filter(Boolean);
    if (!own.length) return missing;
    const from = Math.min(...own.map(job => job.created)), until = Math.max(...own.map(job => job.end));
    const iso = seconds => new Date(seconds * 1000).toISOString().replace('.000Z', 'Z');
    const range = encodeURIComponent(iso(from - 6 * 3600) + '..' + iso(until));
    const page = await read('actions/runs?per_page=100&created=' + range);
    if (!Array.isArray(page.workflow_runs) || !Number.isSafeInteger(page.total_count)) return missing;
    let partial = own.length !== selected.length || attempt > 1 || page.total_count !== page.workflow_runs.length;
    const candidates = new Map();
    for (const item of page.workflow_runs) {
      if (item?.id === run) continue;
      const created = timestamp(item?.created_at), updated = timestamp(item?.updated_at);
      if (!positive(item?.id) || !positive(item.run_attempt) || !(created <= updated)) {
        partial = true;
        continue;
      }
      if (created >= until || (item.status === 'completed' && updated <= from)) continue;
      if (item.run_attempt > 1 || candidates.has(item.id)) partial = true;
      candidates.set(item.id, item.run_attempt);
    }
    if (candidates.size > 6) partial = true;
    let runs = 0;
    const others = [];
    await Promise.all([...candidates].slice(0, 6).map(async ([id, number]) => {
      try {
        const result = await read(`actions/runs/${id}/attempts/${number}/jobs?per_page=100`);
        if (!Array.isArray(result.jobs) || result.total_count !== result.jobs.length) {
          partial = true;
          return;
        }
        const overlapping = [];
        for (const job of result.jobs) {
          if (job.run_id !== id || job.run_attempt !== number) { partial = true; continue; }
          if (!job.labels?.includes('ubuntu-latest') || job.conclusion === 'skipped' ||
              job.status === 'queued' || job.runner_id === 0) continue;
          const sample = interval(job, id, number, until);
          if (!sample) partial = true;
          else if (sample.end > from && sample.start < until && sample.end > sample.start) overlapping.push(sample);
        }
        if (overlapping.length) runs++;
        others.push(...overlapping);
      } catch { partial = true; }
    }));
    return `linux-concurrency status=${partial ? 'partial' : 'sampled'} otherRuns=${runs} otherJobs=${others.length} ` +
      summarize(own, others, from, until);
  } catch { return missing; }
}

export async function queueLines(env, read = githubReader(env.GITHUB_REPOSITORY, env.CI_TIMING_TOKEN)) {
  const run = Number(env.GITHUB_RUN_ID), attempt = Number(env.GITHUB_RUN_ATTEMPT);
  const trial = env.GITHUB_WORKFLOW === 'Mac runner trial';
  const unavailable = ['mac-queue status=unavailable'];
  if (env.GITHUB_WORKFLOW === 'Product CI') unavailable.push('linux-queue status=unavailable', missing);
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
    if (!trial) lines.push(await linuxConcurrency(jobs, run, attempt, read));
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
