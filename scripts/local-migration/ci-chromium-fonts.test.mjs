import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { syncFonts } from './ci-chromium-fonts.mjs';

const data = Buffer.from('ubuntu font archive');
const sha = createHash('sha256').update(data).digest('hex');
const name = 'fonts-unifont_1%3a16.0.04-1build1_all.deb';
const record = `Package: fonts-unifont
Version: 1:16.0.04-1build1
Architecture: all
Size: ${data.length}
SHA256: ${sha}
`;

function fixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'ci-fonts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cache = path.join(root, 'cache'), archives = path.join(root, 'apt');
  mkdirSync(archives);
  const published = [];
  const sync = (mode, metadata = record) => syncFonts(mode, {
    cache, archives, metadata, publish: (file, bytes) => published.push([file, bytes]),
  });
  return { root, cache, archives, sync, published };
}

test('a cold font cache stores only verified archives and restores exact APT epoch names', t => {
  const { archives, cache, sync, published } = fixture(t);
  assert.equal(sync('restore'), 0);
  writeFileSync(path.join(archives, name), data);
  writeFileSync(path.join(archives, 'other.deb'), data);
  assert.equal(sync('save'), 1);
  assert.deepEqual(readFileSync(path.join(cache, name)), data);
  assert.equal(sync('restore'), 1);
  assert.deepEqual(published, [[name, data]]);
});

test('X font archives require the same architecture and authenticated digest as other fonts', t => {
  const { archives, sync, published } = fixture(t);
  for (const pkg of ['xfonts-encodings', 'xfonts-cyrillic', 'xfonts-scalable']) {
    const file = name.replace('fonts-unifont', pkg);
    const metadata = record.replace('fonts-unifont', pkg);
    writeFileSync(path.join(archives, file), data);
    assert.equal(sync('save', metadata), 1);
    assert.equal(sync('restore', metadata.replace('all', 'amd64')), 0);
    assert.equal(sync('restore', metadata.replace(sha, '0'.repeat(64))), 0);
    assert.equal(sync('restore', metadata), 1);
    assert.deepEqual(published.pop(), [file, data]);
  }
  assert.equal(sync('save', record.replace('fonts-unifont', 'xfonts-utils')), 0);
});

test('cache misses, bad metadata, unrelated packages and corrupt archives never reach APT', t => {
  const { archives, cache, sync, published } = fixture(t);
  writeFileSync(path.join(archives, name), Buffer.alloc(data.length));
  assert.equal(sync('save'), 0);
  mkdirSync(cache, { recursive: true });
  const file = path.join(cache, name);
  writeFileSync(file, data);
  for (const invalid of ['', record.replace('16.0', '17.0'), record.replace(sha, '0'.repeat(64)),
    record.replace('all', 'amd64'), record.replace('1:16', '../16'), record.replace('SHA256:', 'MD5sum:')]) {
    assert.equal(sync('restore', invalid), 0);
  }
  writeFileSync(path.join(cache, name.replace('fonts-unifont', 'unrelated')), data);
  assert.equal(sync('restore', record.replace('fonts-unifont', 'unrelated')), 0);
  for (const bytes of [Buffer.alloc(data.length), data.subarray(1)]) {
    writeFileSync(file, bytes);
    assert.equal(sync('restore'), 0);
  }
  assert.deepEqual(published, []);
});

test('a symlinked archive or cache directory cannot redirect cache reads or writes', t => {
  const { archives, cache, sync, published } = fixture(t);
  const archive = path.join(archives, name);
  writeFileSync(archive, data);
  mkdirSync(cache);
  symlinkSync(archive, path.join(cache, name));
  assert.equal(sync('restore'), 0);
  assert.equal(sync('save'), 0);
  rmSync(cache, { recursive: true });
  symlinkSync(archives, cache);
  assert.equal(sync('restore'), 0);
  assert.equal(sync('save'), 0);
  assert.deepEqual(published, []);
  assert.deepEqual(readFileSync(archive), data);
});

test('only the overlapping restore gets extra time to verify APT metadata', t => {
  const { cache, archives } = fixture(t);
  mkdirSync(cache);
  const timeouts = [];
  for (const mode of ['restore', 'save']) {
    assert.equal(syncFonts(mode, { cache, archives, lookup: timeout => {
      timeouts.push(timeout);
      return '';
    } }), 0);
  }
  assert.deepEqual(timeouts, [10_000, 2000]);
});

test('a stalled optional APT index query falls back to the mandatory installer', async t => {
  const { root } = fixture(t);
  mkdirSync(path.join(root, 'playwright-fonts'));
  writeFileSync(path.join(root, 'apt-cache'), '#!/bin/sh\nexec sleep 30\n', { mode: 0o700 });
  const { stdout } = await promisify(execFile)(process.execPath,
    [path.join(import.meta.dirname, 'ci-chromium-fonts.mjs'), 'restore'], {
      env: { RUNNER_TEMP: root, PATH: root + ':/usr/bin:/bin' }, timeout: 15000,
    });
  assert.match(stdout, /chromium-fonts: mode=restore result=timeout verified=0 metadataMs=\d+ missing=0 invalid=0 errors=0 wallMs=\d+/);
  assert.match(stdout, /Chromium font cache unavailable.*normal APT installation/);
});
