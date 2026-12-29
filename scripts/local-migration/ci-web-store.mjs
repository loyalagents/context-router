import fs from 'node:fs';
import path from 'node:path';

// Only main publishes this cache. The pinned v10 store indexes its downloads
// separately from installed modules. Remove the timestamp shortcut once before
// publishing. Restores must validate every index without trusting its mtime.
function requireDirectory(dir) {
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('Invalid cache directory');
}

function checkStore(store, publishing) {
  const root = path.join(store, 'v10');
  requireDirectory(store);
  requireDirectory(root);
  let packages = 0;
  for (const type of ['files', 'index']) {
    const dir = path.join(root, type);
    requireDirectory(dir);
    for (const shard of fs.readdirSync(dir)) {
      const folder = path.join(dir, shard);
      requireDirectory(folder);
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        if (!entry.isFile()) throw new Error('Unexpected store entry');
        if (type !== 'index') continue;
        const file = path.join(folder, entry.name);
        const stat = fs.lstatSync(file);
        if (stat.nlink !== 1 || stat.size > 32 * 1024 * 1024) throw new Error('Invalid index');
        const record = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (record.sideEffects) throw new Error('Unexpected cached build products');
        for (const info of Object.values(record.files)) {
          if (!info.integrity) throw new Error('Missing integrity');
          if (publishing) delete info.checkedAt;
          else if (Object.hasOwn(info, 'checkedAt')) throw new Error('Unexpected cached timestamp');
        }
        if (publishing) fs.writeFileSync(file, JSON.stringify(record));
        packages++;
      }
    }
  }
  if (!packages) throw new Error('Empty cache');
  return packages;
}

export function prepareWebStore(temp, match) {
  if (!path.isAbsolute(temp)) throw new Error('Expected absolute runner temp');
  const store = path.join(temp, 'web-pnpm');
  if (match === 'publish') return checkStore(store, true);
  if (match === 'hit') {
    try { return checkStore(store, false); }
    catch { /* A malformed download cache is a miss. */ }
  }
  // Quarantine partial restores, including any prefix match. Never follow
  // links or reuse these bytes while filling a new cache.
  if (fs.lstatSync(store, { throwIfNoEntry: false })) {
    const unused = fs.mkdtempSync(path.join(temp, 'unused-pnpm-'));
    fs.renameSync(store, path.join(unused, 'store'));
  }
  fs.mkdirSync(store, { mode: 0o700 });
  return 0;
}

if (import.meta.main) {
  const mode = process.argv[2] === '--publish' ? 'publish' : process.env.WEB_PNPM_CACHE;
  const count = prepareWebStore(process.env.RUNNER_TEMP, mode);
  console.log('Web pnpm package indexes for integrity verification: ' + count);
}
