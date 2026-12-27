import assert from 'node:assert/strict';
import test from 'node:test';
import { baseline } from '../../backend/scripts/demo/domain.mjs';
import { hash } from '../../backend/scripts/demo/records.mjs';
import { seedIdentity } from '../../backend/scripts/demo/seed.mjs';
import { loadBrowserDemoSeed } from './demo-seed.mjs';

test('browser demos default to the verified historical import', async () => {
  const { plan, ...identity } = await loadBrowserDemoSeed();
  assert.deepEqual(identity, seedIdentity);
  assert.equal(plan.entries.length, 192);
  assert.equal(plan.skipped.length, 9);
});

test('compact UI seed keeps one verified entry per source and the same client policies', async () => {
  const full = await loadBrowserDemoSeed();
  const { plan, version, sha256 } = await loadBrowserDemoSeed({ compactDemo: true });
  assert.notEqual(version, full.version);
  assert.notEqual(sha256, full.sha256);
  assert.equal(sha256, hash(JSON.stringify(plan)));
  assert.equal(plan.demoProfile, full.plan.demoProfile);
  assert.equal(plan.dataset, full.plan.dataset);
  assert.deepEqual(plan.sources, full.plan.sources);
  assert.deepEqual(baseline(plan), baseline(full.plan));
  assert.equal(plan.total, 11);
  assert.equal(plan.entries.length, plan.total);
  assert.deepEqual(plan.skipped, []);
  for (const { file } of full.plan.sources) {
    const entries = plan.entries.filter(entry => entry.preference.evidence.file === file);
    assert.equal(entries.length, 1);
    assert.deepEqual(entries[0], full.plan.entries.find(entry => entry.definition.slug === entries[0].definition.slug));
  }
});
