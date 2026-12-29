import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { prepareWebStore } from './ci-web-store.mjs';

function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'web-store-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const store = path.join(temp, 'web-pnpm');
  const index = path.join(store, 'v10/index/00/package.json');
  const file = path.join(store, 'v10/files/00/content');
  for (const name of [index, file]) fs.mkdirSync(path.dirname(name), { recursive: true });
  const metadata = { files: { 'package.json': { integrity: 'sha512-test', checkedAt: Date.now() + 86400000 } } };
  fs.writeFileSync(index, JSON.stringify(metadata));
  fs.writeFileSync(file, 'download');
  return { temp, store, file, metadata, index };
}

test('a matching web store forces pnpm to recheck file digests even for unchanged timestamps', t => {
  const { temp, file, metadata, index } = fixture(t);
  assert.equal(prepareWebStore(temp, 'hit'), 1);
  assert.equal(fs.readFileSync(file, 'utf8'), 'download');
  delete metadata.files['package.json'].checkedAt;
  assert.deepEqual(JSON.parse(fs.readFileSync(index)), metadata);
});

test('non-exact or unusable web caches leave an empty private store for frozen installation', t => {
  for (const mode of ['miss', 'partial', 'malformed', 'link', 'effects', 'payload-link']) {
    const { temp, store, index, file, metadata } = fixture(t);
    const outside = path.join(temp, 'outside');
    fs.writeFileSync(outside, 'preserve');
    if (mode === 'malformed') fs.writeFileSync(index, '{');
    if (mode === 'effects') fs.writeFileSync(index, JSON.stringify({ ...metadata, sideEffects: { build: {} } }));
    if (mode === 'link' || mode === 'payload-link') {
      const victim = mode === 'link' ? index : file;
      fs.unlinkSync(victim);
      fs.symlinkSync(outside, victim);
    }
    assert.equal(prepareWebStore(temp, ['miss', 'partial'].includes(mode) ? mode : 'hit'), 0);
    assert.deepEqual(fs.readdirSync(store), []);
    assert.equal(fs.statSync(store).mode & 0o777, 0o700);
    assert.equal(fs.readFileSync(outside, 'utf8'), 'preserve');
  }
  assert.throws(() => prepareWebStore('', 'hit'));
  assert.throws(() => prepareWebStore('relative', 'miss'));
});
