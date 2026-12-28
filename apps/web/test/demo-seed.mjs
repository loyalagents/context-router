import path from 'node:path';
import { hash } from '../../backend/scripts/demo/records.mjs';
import { loadBundledSeed } from '../../backend/scripts/demo/seed.mjs';

const source = path.resolve(import.meta.dirname, '../../../examples/demo-10-2026/001_user_001');

export async function loadBrowserDemoSeed({ sample = 'full' } = {}) {
  const seed = await loadBundledSeed(source);
  if (sample === 'full') return seed;
  if (!['categories', 'readable-work', 'refresh'].includes(sample)) throw new Error('Unknown browser demo sample');

  // Keep every category (and therefore every policy target), with the real
  // evidence and sensitivity of its first active entry. Never publish the
  // historical seed identity for this test-only import.
  const entries = seed.plan.sources.map(({ file }) => {
    const entry = seed.plan.entries.find(item => item.preference.evidence.file === file);
    if (!entry) throw new Error('Missing active browser demo category');
    return entry;
  });
  let version = 'browser-sample-v1';
  if (sample === 'readable-work' || sample === 'refresh') {
    // The first work record is sensitive. Keep it and add a real match the
    // reader can see, so a successful search must still report active results.
    const work = seed.plan.entries.find(({ definition }) =>
      definition.slug.startsWith('work.demo001.') && definition.isSensitive === false);
    if (!work || entries.includes(work)) throw new Error('Expected a distinct readable work record');
    entries.push(work);
    version = 'browser-sample-work-v1';
  }
  if (sample === 'refresh') {
    // The UI groups by category. Reversing the response must move the
    // initially selected Career row as well as the filtered Work rows.
    const career = seed.plan.entries.find(({ definition, preference }) =>
      definition.slug.startsWith('career.demo001.') && !definition.isSensitive &&
      /project/i.test(preference.value));
    if (!career || entries.includes(career)) throw new Error('Expected a distinct Career project record');
    entries.push(career);
    version = 'browser-sample-refresh-v1';
  }
  const plan = { ...seed.plan, entries, total: entries.length, skipped: [] };
  return { plan, version, sha256: hash(JSON.stringify(plan)) };
}
