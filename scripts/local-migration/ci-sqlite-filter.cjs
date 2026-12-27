const assert = require('node:assert/strict');
const { partition } = require('./ci-test-partitions.mjs');

// Jest supplies the full discovery of its selected local-database project.
module.exports = async function filter(files) {
  const lane = process.env.CI_SQLITE_PARTITION;
  assert.ok(lane === 'sqlite' || lane === 'hcp' || lane === 'governance');
  return { filtered: partition(files, lane).map(test => ({ test })) };
};
