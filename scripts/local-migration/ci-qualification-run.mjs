// A draft can be marked ready at the same SHA. Exclude only one provably
// older preview. Callers must still verify every condition on the real run.
export async function qualificationRun(list, github, repository, head, pr) {
  const runs = list?.workflow_runs;
  if (!Array.isArray(runs) || list.total_count !== runs.length) return;
  if (runs.length === 1) return runs[0];
  if (runs.length !== 2 || !Number.isSafeInteger(pr) || pr <= 0) return;

  const ref = 'refs/pull/' + pr + '/merge';
  const preview = runs.find(run => run.display_title === 'Draft preview ' + ref);
  const current = runs.find(run => run.display_title === 'Product CI ' + ref);
  if (!preview || !current || preview.status !== 'completed' ||
      !runs.every(run => Number.isSafeInteger(run.id) && run.id > 0 &&
        Number.isSafeInteger(run.run_number) && run.run_number > 0 &&
        run.event === 'pull_request' && run.head_sha === head &&
        run.path === '.github/workflows/local-migration-baseline.yml' &&
        run.repository?.full_name === repository && run.head_repository?.full_name === repository) ||
      preview.id === current.id || preview.run_number >= current.run_number) return;

  const { jobs, total_count } = await github(`actions/runs/${preview.id}/jobs?filter=latest&per_page=100`);
  if (!Array.isArray(jobs) || jobs.length !== total_count ||
      jobs.some(job => job.run_id !== preview.id || job.head_sha !== head ||
        job.run_attempt !== preview.run_attempt || job.status !== 'completed' ||
        job.name === 'local-migration-baseline')) return;
  const native = jobs.filter(job => job.name === 'desktop-native');
  if (native.length !== 1 || native[0].conclusion !== 'skipped' ||
      jobs.filter(job => job.name === 'draft-linux-preview').length !== 1) return;
  return current;
}
