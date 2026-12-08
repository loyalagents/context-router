import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

/** Parse a reviewed classification manifest into a map keyed by source record ID. */
export function parseClassifications(bytes) {
  let manifest;
  try { manifest = JSON.parse(bytes); } catch { throw new Error('Invalid demo classifications.'); }
  if (manifest === null || typeof manifest !== 'object' || manifest.version !== 1 || !Array.isArray(manifest.records))
    throw new Error('Invalid demo classifications.');
  const reviewed = new Map();
  for (const record of manifest.records) {
    if (record === null || typeof record !== 'object' || reviewed.has(record.id) ||
        !['standard', 'sensitive'].includes(record.classification) ||
        !/^[a-f0-9]{64}$/.test(record.sourceRecordSha256)) throw new Error('Invalid demo classification record.');
    reviewed.set(record.id, record);
  }
  return reviewed;
}

const bytes = await readFile(new URL('./classifications.json', import.meta.url));
export const classificationsSha256 = hash(bytes);
export const bundledClassifications = parseClassifications(bytes);

/** Standard is an explicit review of the complete record, including evidence. */
export function isReviewedSensitive(sourceRecord, reviewed = bundledClassifications) {
  const record = reviewed.get(sourceRecord.id);
  return !record || record.classification !== 'standard' ||
    record.sourceRecordSha256 !== hash(JSON.stringify(sourceRecord));
}
