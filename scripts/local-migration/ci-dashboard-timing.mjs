// File reporters receive buffered test output. Sample inside the actual
// test process so overlapping files can't shift these host pressure windows.
import { beforeEach, afterEach } from 'node:test';
import path from 'node:path';
import { startFrontendTiming } from './ci-frontend-timing.mjs';

const file = path.basename(process.argv[1] ?? '');
const selected = ['demo', 'demo-launch', 'profile-switch', 'session', 'uncertain-refresh'];
if (selected.some(name => file === name + '-browser.test.mjs')) {
  let ordinal = 0;
  const pending = new WeakMap();
  beforeEach(t => {
    // Report a fixed file label and ordinal only, never titles or errors.
    pending.set(t, startFrontendTiming('file=' + file + ' case=' + ++ordinal,
      undefined, undefined, line => t.diagnostic(line.trimEnd())));
  });
  afterEach(t => pending.get(t)?.());
}
