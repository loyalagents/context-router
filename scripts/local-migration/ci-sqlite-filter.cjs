const assert = require('node:assert/strict');
const { basename, resolve } = require('node:path');
const { partition } = require('./ci-test-partitions.mjs');

// Jest supplies the full discovery of its selected local-database project.
module.exports = async function filter(files) {
  const lane = process.env.CI_SQLITE_PARTITION;
  if (lane === 'sqlite-files' || lane === 'sqlite-rest') {
    const workers = partition(files, 'sqlite');
    const pinned = ['bootstrap', 'backup'].map(name =>
      resolve(__dirname, '../../apps/backend/test/local-database', name + '.spec.ts'));
    assert.ok(pinned.every(file => workers.includes(file)) && workers.length > pinned.length);
    const selected = lane === 'sqlite-files' ? pinned : workers.filter(file => !pinned.includes(file));
    return { filtered: selected.map(test => ({ test })) };
  }
  if (['hcp-writes', 'hcp-write-http', 'hcp-read', 'hcp-oauth', 'hcp-serial'].includes(lane)) {
    // Always check the complete discovery before dividing the HCP partition.
    const wrappers = partition(files, 'hcp');
    const group = file => {
      switch (basename(file)) {
        case 'writes.spec.ts': return 'hcp-writes';
        case 'write-http.spec.ts': return 'hcp-write-http';
        case 'read.spec.ts': return 'hcp-read';
        case 'oauth.spec.ts': return 'hcp-oauth';
        default: return 'hcp-serial';
      }
    };
    const selected = wrappers.filter(file => group(file) === lane);
    assert.ok(lane === 'hcp-serial' ? selected.length > 0 : selected.length === 1);
    return { filtered: selected.map(test => ({ test })) };
  }
  assert.ok(lane === 'sqlite' || lane === 'hcp' || lane === 'governance');
  return { filtered: partition(files, lane).map(test => ({ test })) };
};
