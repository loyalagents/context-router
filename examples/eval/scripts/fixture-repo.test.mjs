import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { copyEvalRepo } from './fixture-repo.mjs';

test('eval copies include nested fixtures and the catalog without shared writable files', async t => {
  const source = await mkdtemp(path.join(os.tmpdir(), 'eval-copy-source-'));
  t.after(() => rm(source, { recursive: true, force: true }));
  const data = 'examples/eval/corpus/nested/sample.txt';
  const catalog = 'apps/backend/src/config/preferences.catalog.json';
  for (const file of [data, catalog]) {
    await mkdir(path.dirname(path.join(source, file)), { recursive: true });
    await writeFile(path.join(source, file), 'original', { mode: 0o600 });
  }
  await mkdir(path.join(source, 'examples/eval/empty'));
  const first = await copyEvalRepo(t, source, 'eval-first-');
  const second = await copyEvalRepo(t, source, 'eval-second-');
  assert.ok((await stat(path.join(first, 'examples/eval/empty'))).isDirectory());
  for (const file of [data, catalog]) {
    const target = path.join(first, file);
    assert.equal((await stat(target)).mode & 0o777, 0o600);
    assert.equal(await readFile(target, 'utf8'), 'original');
    await writeFile(target, 'modified');
    for (const root of [source, second]) {
      assert.equal(await readFile(path.join(root, file), 'utf8'), 'original');
    }
  }
  await rm(path.join(source, catalog));
  await assert.rejects(copyEvalRepo(t, source, 'eval-incomplete-'), { code: 'ENOENT' });
});
