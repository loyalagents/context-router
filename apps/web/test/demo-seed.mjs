import path from 'node:path';
import { hash } from '../../backend/scripts/demo/records.mjs';
import { loadBundledSeed } from '../../backend/scripts/demo/seed.mjs';

const source = path.resolve(import.meta.dirname, '../../../examples/demo-10-2026/001_user_001');

export async function loadBrowserDemoSeed({ compactDemo = false } = {}) {
  const seed = await loadBundledSeed(source);
  if (!compactDemo) return seed;

  // Keep every category (and therefore every policy target), with the real
  // evidence and sensitivity of its first active entry. Never publish the
  // historical seed identity for this test-only import.
  const entries = seed.plan.sources.map(({ file }) => {
    const entry = seed.plan.entries.find(item => item.preference.evidence.file === file);
    if (!entry) throw new Error('Missing active browser demo category');
    return entry;
  });
  const plan = { ...seed.plan, entries, total: entries.length, skipped: [] };
  return { plan, version: 'browser-sample-v1', sha256: hash(JSON.stringify(plan)) };
}
