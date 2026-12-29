// Optional, only on disposable hosted Ubuntu runners. APT remains responsible
// for the signed refresh, every package check and failover between mirrors.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';

const file = '/etc/apt/apt-mirrors.txt';
const digest = text => createHash('sha256').update(text).digest('hex');

function prioritize(before, after) {
  // Never pass URLs, file names or replacement contents to root. Change only
  // the first two priorities in the exact runner-owned list we measured.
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
    awk 'NR==1 { first=$0; p=$2; next }
         NR==2 { sub(/priority:[0-9]+/, $2, first); print first; sub(/priority:[0-9]+/, p) }
         { print }' "$file" > "$tmp"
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
  if (!info.isFile() || info.uid !== 0 || (info.mode & 0o7777) !== 0o644 || info.size > 512) return 'unsupported';
  const codename = /^VERSION_CODENAME=(noble|resolute)$/m.exec(read('/etc/os-release', 'utf8'))?.[1];
  const list = read(file, 'utf8');
  const lines = list.trimEnd().split('\n');
  const entries = lines.map(line => /^(http:\/\/([a-z0-9.-]+)\.ubuntu\.com\/ubuntu\/?)[ \t]+priority:([0-9])[ \t]*$/.exec(line));
  if (!codename || entries.length !== 3 || entries.some(entry => !entry)) return 'unsupported';
  const [primary, archive, security] = entries;
  if (!/^(?:azure|[a-z]{2}-[a-z]+-[1-9]\.ec2)\.archive$/.test(primary[2]) ||
      archive[2] !== 'archive' || security[2] !== 'security' ||
      !(primary[3] < archive[3] && archive[3] < security[3])) return 'unsupported';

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
  const updated = list.replace(/priority:([0-9])/g, (token, value) => {
    if (value === primary[3]) return 'priority:' + archive[3];
    if (value === archive[3]) return 'priority:' + primary[3];
    return token;
  });
  try { publish(list, updated); }
  catch { return 'unchanged' + summary; }
  return 'archive' + summary;
}

if (import.meta.main) {
  const result = await chooseMirror().catch(() => 'unavailable');
  console.log('chromium-mirror: result=' + result);
}
