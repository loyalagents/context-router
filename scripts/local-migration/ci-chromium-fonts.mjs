// An optional download cache. Playwright still runs apt-get update and installs
// its complete dependency set on every runner, even after a full cache hit.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const packages = ['fonts-ipafont-gothic', 'fonts-freefont-ttf', 'fonts-tlwg-loma-otf',
  'fonts-unifont', 'fonts-wqy-zenhei', 'xfonts-encodings', 'xfonts-cyrillic', 'xfonts-scalable'];
const aptArchives = '/var/cache/apt/archives';

function publishArchive(name, bytes, digest) {
  // Pass only verified bytes across the privilege boundary. Never let root
  // follow a cache path. Recheck the private copy before publishing it.
  execFileSync('sudo', ['-n', 'sh', '-ec', `
    cd /var/cache/apt/archives
    tmp=$(mktemp .playwright-font.XXXXXXXX)
    trap 'rm -f -- "$tmp"' EXIT
    cat > "$tmp"
    echo "$2  $tmp" | sha256sum --check --status
    chmod 644 "$tmp"
    mv -n -- "$tmp" "$1"
  `, 'publish-font', name, digest], { input: bytes, timeout: 5000, stdio: 'pipe' });
}

function aptIndex(timeout) {
  return execFileSync('apt-cache', ['--no-all-versions', 'show', ...packages],
    { encoding: 'utf8', timeout, killSignal: 'SIGKILL', stdio: 'pipe' });
}

export function syncFonts(mode, { cache, archives = aptArchives, metadata, publish = publishArchive, lookup = aptIndex }) {
  const save = mode === 'save';
  if (!save && mode !== 'restore') throw new Error('Unexpected Chromium font cache operation');
  const directory = fs.lstatSync(cache, { throwIfNoEntry: false });
  if (directory ? !directory.isDirectory() : !save) return 0;

  // The runner's authenticated APT index is the only source of package
  // versions, names and checksums. Never use metadata from a restored cache.
  // Only restore overlaps the frozen install. Save is on the critical path.
  const index = metadata ?? lookup(save ? 2000 : 5000);
  let count = 0;
  for (const record of index.trim().split(/\n\n+/)) {
    const fields = Object.fromEntries([...record.matchAll(/^([A-Za-z0-9-]+): (.+)$/gm)]
      .map(([, key, value]) => [key, value]));
    const { Package: pkg, Version: version, Architecture: arch, Size: size, SHA256: digest } = fields;
    if (!packages.includes(pkg) || arch !== 'all' || !/^[0-9][a-zA-Z0-9.+:~-]*$/.test(version) ||
        !/^[0-9a-f]{64}$/.test(digest) || !/^[1-9][0-9]*$/.test(size) || Number(size) > 32 * 1024 * 1024) continue;

    // APT escapes the epoch separator in its local archive name.
    const name = pkg + '_' + version.replaceAll(':', '%3a') + '_all.deb';
    const source = path.join(save ? archives : cache, name);
    let fd;
    try {
      fd = fs.openSync(source, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      const info = fs.fstatSync(fd);
      if (!info.isFile() || info.size !== Number(size)) continue;
      const bytes = fs.readFileSync(fd);
      if (createHash('sha256').update(bytes).digest('hex') !== digest) continue;
      if (save) {
        fs.mkdirSync(cache, { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(cache, name), bytes, { flag: 'wx', mode: 0o600 });
      } else {
        publish(name, bytes, digest);
      }
      count++;
    } catch {
      // Missing, unusable or already cached. Normal APT installation is mandatory.
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
  return count;
}

if (import.meta.main) {
  const mode = process.argv[2];
  try {
    const count = syncFonts(mode, { cache: path.join(process.env.RUNNER_TEMP, 'playwright-fonts') });
    console.log(`Chromium fonts ${mode}: ${count} verified archives`);
  } catch {
    console.log('Chromium font cache unavailable. Using normal APT installation.');
  }
}
