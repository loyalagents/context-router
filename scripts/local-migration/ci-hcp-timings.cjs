const { writeSync } = require('node:fs');
const path = require('node:path');

const suites = new Map(['mcp', 'oauth', 'read', 'write-http', 'writes'].map(name =>
  [path.resolve(__dirname, '../../apps/backend/test/local-database/hcp-experiment', name + '.spec.ts'), name]));

// Add per-file timing to Jest's normal reporter, without forwarding assertions,
// fixture paths or credentials. A closed diagnostics stream is not a test error.
module.exports = class HcpTimings {
  write(line) { writeSync(1, line); }
  onTestResult(_test, result) {
    const suite = suites.get(result.testFilePath);
    const ms = result.perfStats?.runtime;
    if (!suite || !Number.isSafeInteger(ms) || ms < 0 || ms > 999_999_999) return;
    try { this.write('hcp-timing: suite=' + suite + ' elapsedMs=' + ms + '\n'); }
    catch { /* Timings are optional. */ }
  }
};
