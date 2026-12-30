// The contributor process only listens. Make legacy services unavailable
// even on a development machine where one is already running.
require('./deny-egress.cjs');
require('node:net').Socket.prototype.connect = function () {
  process.stderr.write('CONTRIBUTOR_FORBIDDEN_EGRESS\n');
  throw new Error('Contributor tests forbid outgoing connections');
};
