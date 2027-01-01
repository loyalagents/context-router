import test from 'node:test';
import assert from 'node:assert/strict';
import { categoryTarget, fieldAccess, returnedMemories, scopeTargets, summarizeCategory } from '../components/local/access-levels.ts';

const row = (read, suggest, write, sensitive = false) => fieldAccess({ read, suggest, write, sensitive });
test('a level never exceeds the authority the server returned', () => {
  assert.equal(row(true, true, true).level, 'Write');
  assert.equal(row(true, true, false).level, 'Suggest');
  assert.equal(row(true, false, false).level, 'Read');
  assert.equal(row(false, true, true).level, 'Blocked');
});
test('category summaries distinguish uniform, mixed and unconfirmed access', () => {
  assert.deepEqual(summarizeCategory([row(true, true, true), row(true, true, true)]), { level: 'Write', partial: false, label: 'Write', detail: 'All 2' });
  assert.deepEqual(summarizeCategory([row(false, false, false, true)]), { level: 'Blocked', partial: false, label: 'Blocked', detail: 'All 1 · all sensitive' });
  assert.deepEqual(summarizeCategory([row(true, false, false), row(false, false, false, true)]), { level: 'Read', partial: true, label: 'Partial read', detail: '1 read, 1 blocked' });
  assert.equal(summarizeCategory([row(true, false, false), undefined]).level, 'Unknown');
  assert.equal(summarizeCategory([]).level, 'Unknown');
});
test('a category offers the narrowest prefix for its memories and never reaches another category', () => {
  const field = (slug, category) => ({ slug, category });
  const fields = [field('health.demo.a', 'health'), field('health.demo.b', 'health'), field('health.builtin', 'health'), field('work.a', 'work')];
  assert.equal(categoryTarget('health', ['health.demo.a', 'health.demo.b'], fields), 'health.demo.*');
  assert.equal(categoryTarget('health', ['health.demo.a', 'health.builtin'], fields), 'health.*');
  assert.equal(categoryTarget('health', ['health.demo.a'], [...fields, field('health.demo.c', 'other')]), undefined);
  assert.equal(categoryTarget('health', ['health.a', 'fitness.a'], fields), undefined);
  assert.equal(categoryTarget('plain', ['plain'], fields), undefined);
  assert.equal(categoryTarget('empty', [], fields), undefined);
});

test('choosing Blocked undoes scope the draft added but never removes saved scope', () => {
  const added = scopeTargets(['work.*'], ['work.*'], 'health.*', 1);
  assert.deepEqual(added, ['work.*', 'health.*']);
  assert.deepEqual(scopeTargets(added, ['work.*'], 'health.*', 0), ['work.*']);
  assert.deepEqual(scopeTargets(added, added, 'health.*', 0), added);
  const covered = ['*'];
  assert.equal(scopeTargets(covered, covered, 'health.*', 2), covered);
});
test('a search that returns only suggestions is not reported as empty', () => {
  assert.equal(returnedMemories('searchPreferences', { activeCount: 0, suggestedCount: 2 }), 2);
  assert.equal(returnedMemories('smartSearchPreferences', { matchedActiveCount: 1, matchedSuggestedCount: 1 }), 2);
  assert.equal(returnedMemories('searchPreferences', { activeCount: 0 }), 0);
  assert.equal(returnedMemories('searchPreferences', {}), null);
  assert.equal(returnedMemories('mutatePreferences', { activeCount: 1 }), null);
});
