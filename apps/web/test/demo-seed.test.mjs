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
  const { plan, version, sha256 } = await loadBrowserDemoSeed({ sample: 'categories' });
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

test('category seed supports sensitive work edits and leaves the two new demo fields undefined', async () => {
  const { plan } = await loadBrowserDemoSeed({ sample: 'categories' });
  const work = plan.entries.find(entry => entry.definition.slug.startsWith('work.demo001.'));
  assert.equal(work.definition.isSensitive, true);
  assert.equal(work.definition.valueType, 'STRING');
  assert.equal(typeof work.preference.value, 'string');
  for (const slug of ['home.demo001.renamed_note', 'work.demo001.polish_sensitive']) {
    assert.ok(!plan.entries.some(entry => entry.definition.slug === slug));
  }
});

test('readable work sample adds one verified non-sensitive work record without changing client policies', async () => {
  const full = await loadBrowserDemoSeed();
  const categories = await loadBrowserDemoSeed({ sample: 'categories' });
  const { plan, version, sha256 } = await loadBrowserDemoSeed({ sample: 'readable-work' });
  for (const seed of [full, categories]) {
    assert.notEqual(version, seed.version);
    assert.notEqual(sha256, seed.sha256);
    assert.deepEqual(baseline(plan), baseline(seed.plan));
  }
  assert.equal(sha256, hash(JSON.stringify(plan)));
  assert.equal(plan.total, 12);
  const work = plan.entries.at(-1);
  assert.deepEqual(plan, { ...categories.plan, entries: [...categories.plan.entries, work], total: 12 });
  assert.match(work.definition.slug, /^work\.demo001\./);
  assert.equal(work.definition.isSensitive, false);
  assert.ok(!categories.plan.entries.some(e => e.definition.slug === work.definition.slug));
  assert.deepEqual(work, full.plan.entries.find(e => e.definition.slug === work.definition.slug));
  await assert.rejects(loadBrowserDemoSeed({ sample: 'unknown' }), /Unknown browser demo sample/);
});
