const assert = require('node:assert/strict');
const { partition } = require('./ci-test-partitions.mjs');

module.exports = async function filter(files) {
  const lane = process.env.CI_POSTGRES_PARTITION;
  assert.ok(lane === 'postgres' || lane === 'identity');
  return { filtered: partition(files, lane).map(test => ({ test })) };
};
