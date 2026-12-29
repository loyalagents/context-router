// Optional, only on disposable hosted Ubuntu runners. APT remains responsible
// for the signed refresh, every package check and failover between mirrors.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';

const file = '/etc/apt/apt-mirrors.txt';
const digest = text => createHash('sha256').update(text).digest('hex');

// APT reads priorities independently of line order. Read the two archive
// priorities first, then swap just their tokens, preserving the security row.
export const swapArchivePriorities = `
  NR==FNR {
    if (index($1, "://archive.ubuntu.com/")) archive=$2
    if (index($1, ".archive.ubuntu.com/")) regional=$2
    next
  }
  index($1, "://archive.ubuntu.com/") { sub(/priority:[0-9]+/, regional) }
  index($1, ".archive.ubuntu.com/") { sub(/priority:[0-9]+/, archive) }
  { print }
`;

function prioritize(before, after) {
  // Never pass URLs, file names or replacement contents to root. Change only
  // the two archive priorities in the exact runner-owned list we measured.
  execFileSync('sudo', ['-n', 'sh', '-ec', `
    cd /etc/apt
    file=apt-mirrors.txt
    check() {
      test ! -L "$file" && test -f "$file" && test "$(stat -c %u:%a "$file")" = 0:644 &&
        echo "$1  $file" | sha256sum --check --status
    }
    check "$1"
    tmp=$(mktemp .playwright-mirrors.XXXXXXXX)
    trap 'rm -f -- "$tmp"' EXIT
    awk '${swapArchivePriorities}' "$file" "$file" > "$tmp"
    echo "$2  $tmp" | sha256sum --check --status
    chmod 644 "$tmp"
    check "$1"
    mv -T -- "$tmp" "$file"
  `, 'prefer-archive', digest(before), digest(after)], { timeout: 2000, stdio: 'pipe' });
}

export async function sampleIndex(url, signal, fetchImpl = fetch) {
  const start = performance.now();
  const response = await fetchImpl(url, { signal, redirect: 'error', credentials: 'omit' });
  if (response.status !== 200) throw new Error('Mirror unavailable');
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 512 * 1024) throw new Error('Unexpected index size');
  }
  if (size < 64 * 1024) throw new Error('Short index');
  return { size, ms: Math.round(performance.now() - start) };
}

export async function chooseMirror({
  environment = process.env, platform = process.platform, stat = lstatSync, read = readFileSync,
  probe = sampleIndex, publish = prioritize, timeout = AbortSignal.timeout,
} = {}) {
  if (platform !== 'linux' || environment.GITHUB_ACTIONS !== 'true' ||
      environment.CI_APT_RUNNER !== 'github-hosted') return 'disabled';
  const info = stat(file);
  if (!info.isFile() || info.uid !== 0 || (info.mode & 0o7777) !== 0o644 || info.size > 512) return 'unsupported-file';
  const codename = /^VERSION_CODENAME=(["']?)(noble|resolute)\1$/m.exec(read('/etc/os-release', 'utf8'))?.[2];
  if (!codename) return 'unsupported-image';
  const list = read(file, 'utf8');
  const lines = list.split('\n').filter(line => !/^[ \t]*$/.test(line));
  if (lines.length !== 3) return 'unsupported-count';
  const entries = lines.map(line => /^[ \t]*(https?:\/\/([a-z0-9.-]+)\.ubuntu\.com\/ubuntu\/?)[ \t]+priority:([0-9]{1,4})[ \t]*$/.exec(line));
  if (entries.some(entry => !entry)) return 'unsupported-format';
  const primary = entries.find(entry => /^(?:azure|[a-z]{2}-[a-z]+-[1-9]\.ec2)\.archive$/.test(entry[2]));
  const archive = entries.find(entry => entry[2] === 'archive');
  const security = entries.find(entry => entry[2] === 'security');
  if (!primary || !archive || !security) return 'unsupported-host';
  if (Number(primary[3]) >= Math.min(Number(archive[3]), Number(security[3]))) return 'unsupported-priority';

  const signal = timeout(3000);
  const [a, b] = await Promise.allSettled([primary, archive].map(entry =>
    probe(entry[1].replace(/\/$/, '') + '/dists/' + codename + '-updates/InRelease', signal)));
  const timing = result => result.status === 'fulfilled' ? result.value.ms : 'unavailable';
  const summary = ' primaryMs=' + timing(a) + ' archiveMs=' + timing(b);
  // Prefer stability for small differences or failed probes. A timed-out
  // primary and a fast complete alternative is also a decisive measurement.
  const faster = b.status === 'fulfilled' && (a.status === 'fulfilled'
    ? a.value.size === b.value.size && a.value.ms > Math.max(b.value.ms * 1.5, b.value.ms + 200)
    : signal.aborted && ['TimeoutError', 'AbortError'].includes(a.reason?.name) && b.value.ms < 1500);
  if (!faster) return 'default' + summary;
  const updated = list.split('\n').map(line => {
    if (line === primary[0]) return line.replace(/priority:\d+/, 'priority:' + archive[3]);
    if (line === archive[0]) return line.replace(/priority:\d+/, 'priority:' + primary[3]);
    return line;
  }).join('\n');
  try { publish(list, updated); }
  catch { return 'unchanged' + summary; }
  return 'archive' + summary;
}

if (import.meta.main) {
  const result = await chooseMirror().catch(() => 'unavailable');
  console.log('chromium-mirror: result=' + result);
}
