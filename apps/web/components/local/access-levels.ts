/** Pure summaries of the server's per-field authority. No access rule is decided here. */
export type AccessLevel = 'Blocked' | 'Read' | 'Suggest' | 'Write';
export type FieldAccess = { level: AccessLevel; sensitive: boolean };
export type Authority = { read: boolean; suggest: boolean; write: boolean; sensitive: boolean };
const order: AccessLevel[] = ['Write', 'Suggest', 'Read', 'Blocked'];

export const fieldAccess = (row: Authority): FieldAccess => ({
  // Suggest and Write include Read in the server's evaluator; never show more than it grants.
  level: !row.read ? 'Blocked' : row.write ? 'Write' : row.suggest ? 'Suggest' : 'Read',
  sensitive: row.sensitive,
});

export type CategorySummary = { level: AccessLevel | 'Unknown'; partial: boolean; label: string; detail: string };
export function summarizeCategory(rows: (FieldAccess | undefined)[]): CategorySummary {
  if (!rows.length || rows.some(row => !row)) return { level: 'Unknown', partial: false, label: 'Unknown', detail: 'Access unavailable' };
  const known = rows as FieldAccess[], total = known.length;
  const count = (level: AccessLevel) => known.filter(row => row.level === level).length;
  const level = order.find(value => count(value))!;
  const blocked = known.filter(row => row.level === 'Blocked');
  const why = blocked.length && blocked.every(row => row.sensitive) ? ' · all sensitive' : '';
  if (count(level) === total) return { level, partial: false, label: level, detail: `All ${total}${level === 'Blocked' ? why : ''}` };
  return { level, partial: true, label: `Partial ${level.toLowerCase()}`, detail: order.filter(value => count(value)).map(value => `${count(value)} ${value.toLowerCase()}`).join(', ') };
}

/** The narrowest rule prefix covering this category's saved memories, unless it would reach another category. */
export function categoryTarget(category: string, saved: string[], fields: { slug: string; category: string }[]): string | undefined {
  const members = saved.map(slug => slug.split('.').slice(0, -1));
  if (!members.length) return undefined;
  let shared = members[0];
  for (const parts of members) { let at = 0; while (at < shared.length && shared[at] === parts[at]) at++; shared = shared.slice(0, at); }
  const prefix = shared.join('.') + '.';
  if (!shared.length || fields.some(field => field.category !== category && field.slug.startsWith(prefix))) return undefined;
  return `${prefix}*`;
}

/** Draft scope after a category level choice. Blocked drops a prefix that only the draft added. */
export function scopeTargets(draft: string[], saved: string[], target: string, rank: number) {
  const covered = draft.some(row => row === '*' || row === target || (row.endsWith('.*') && target.startsWith(row.slice(0, -1))));
  if (rank > 0) return covered ? draft : [...draft, target];
  return saved.includes(target) ? draft : draft.filter(row => row !== target);
}

/** Memories (saved or suggested) in a logged search response; null when not recorded. */
export function returnedMemories(operation: string, metadata: unknown): number | null {
  const keys = operation === 'searchPreferences' ? ['activeCount', 'suggestedCount'] : operation === 'smartSearchPreferences' ? ['matchedActiveCount', 'matchedSuggestedCount'] : [];
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const counts = keys.map(key => (metadata as Record<string, unknown>)[key]);
  const valid = (count: unknown): count is number => typeof count === 'number' && Number.isInteger(count) && count >= 0;
  return valid(counts[0]) ? counts.filter(valid).reduce((sum, count) => sum + count, 0) : null;
}
