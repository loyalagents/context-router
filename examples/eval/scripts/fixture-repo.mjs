import { cpSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// The test needs the entire tree before it can start. Copy synchronously in
// its test process to avoid a promise round trip per filesystem operation.
export async function copyEvalRepo(t, source, prefix) {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fixtures = 'examples/eval';
  const catalog = 'apps/backend/src/config/preferences.catalog.json';
  cpSync(path.join(source, fixtures), path.join(root, fixtures), { recursive: true });
  cpSync(path.join(source, catalog), path.join(root, catalog));
  return root;
}
