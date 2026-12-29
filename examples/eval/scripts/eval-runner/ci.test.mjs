import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from 'yaml';

const workflow = new URL('../../../../.github/workflows/ci.yml', import.meta.url);
const { jobs } = parse(await readFile(workflow, 'utf8'));
const backend = jobs['backend-tests'];
const backendChanged = "needs.changes.outputs.backend == 'true'";

test('backend and eval changes select the database job, but only backend changes select Jest', () => {
  const filter = jobs.changes.steps.find((step) => step.id === 'filter');
  const paths = parse(filter.with.filters);
  assert.ok(paths.backend.includes('apps/backend/**'));
  assert.ok(paths.eval_fixtures.includes('examples/eval/**'));
  assert.equal(jobs.changes.outputs.backend, '${{ steps.filter.outputs.backend }}');
  assert.equal(jobs.changes.outputs.eval_fixtures, '${{ steps.filter.outputs.eval_fixtures }}');
  assert.equal(backend.if, `${backendChanged} || needs.changes.outputs.eval_fixtures == 'true'`);

  for (const command of ['pnpm test:unit', 'pnpm test:integration', 'pnpm test:e2e:tests-only']) {
    assert.equal(backend.steps.find((step) => step.run === command)?.if, backendChanged, command);
  }
});

test('hosted CI compares both I-9 snapshots in sequence on the migrated test database', () => {
  const { steps } = backend;
  const generate = steps.find((step) => step.run === 'pnpm prisma:generate');
  const migrate = steps.find((step) => step.run === 'npx prisma migrate deploy');
  const e2e = steps.find((step) => step.run === 'pnpm test:e2e:tests-only');
  const smoke = steps.find((step) => step.run?.includes('pnpm eval:run'));
  assert.ok(generate && migrate && e2e && smoke);
  assert.ok(steps.indexOf(generate) < steps.indexOf(migrate));
  assert.ok(steps.indexOf(migrate) < steps.indexOf(e2e));
  assert.ok(steps.indexOf(e2e) < steps.indexOf(smoke));
  assert.equal(generate.if, undefined);
  assert.equal(migrate.if, undefined);
  assert.equal(smoke.if, undefined);
  assert.ok(!smoke['continue-on-error']);
  assert.equal(smoke.shell, 'bash');
  assert.equal(smoke['working-directory'], '.');
  assert.equal(smoke.env.NODE_ENV, 'test');
  assert.equal(smoke.env.DATABASE_URL, migrate.env.DATABASE_URL);
  const target = new URL(smoke.env.DATABASE_URL);
  assert.equal(target.host, '127.0.0.1:5433');
  assert.equal(target.pathname, '/context_router_test');
  assert.deepEqual(smoke.run.trim().split('\n'), [
    'pnpm eval:run --scenario elena-marquez-i9-template-smoke',
    'pnpm eval:run --scenario samir-desai-i9-template-smoke',
  ]);
});
