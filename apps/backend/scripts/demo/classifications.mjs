import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const bytes = await readFile(new URL('./classifications.json', import.meta.url));
export const classificationsSha256 = hash(bytes);
const manifest = JSON.parse(bytes);
if (manifest.version !== 1 || !Array.isArray(manifest.records)) throw new Error('Invalid demo classifications.');
const reviewed = new Map();
for (const record of manifest.records) {
  if (reviewed.has(record.id) || !['standard', 'sensitive'].includes(record.classification) ||
      !/^[a-f0-9]{64}$/.test(record.sourceRecordSha256)) throw new Error('Invalid demo classification record.');
  reviewed.set(record.id, record);
}

/** Standard is an explicit review of the complete record, including evidence. */
export function isReviewedSensitive(sourceRecord) {
  const record = reviewed.get(sourceRecord.id);
  return !record || record.classification !== 'standard' ||
    record.sourceRecordSha256 !== hash(JSON.stringify(sourceRecord));
}
