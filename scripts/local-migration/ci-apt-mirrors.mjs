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

// Compare equal amounts of the same index, even if the mirrors are in
// different stages of publication. These bytes are never passed to APT.
const sampleBytes = 192 * 1024;
export async function sampleRange(url, signal, fetchImpl = fetch) {
  const start = performance.now();
  const range = '0-' + (sampleBytes - 1);
  const response = await fetchImpl(url, {
    signal, redirect: 'error', credentials: 'omit',
    headers: { Range: 'bytes=' + range, 'Accept-Encoding': 'identity' },
  });
  const match = /^bytes (\d+-\d+)\/(\d+)$/.exec(response.headers.get('content-range'));
  const total = Number(match?.[2]);
  if (response.status !== 206 || match?.[1] !== range || !Number.isSafeInteger(total) ||
      total < sampleBytes || response.headers.has('content-encoding')) {
    await response.body?.cancel();
    throw new Error('Unexpected index range');
  }
  let size = 0;
  const hash = createHash('sha256');
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > sampleBytes) throw new Error('Excess index bytes');
    hash.update(chunk);
  }
  if (size !== sampleBytes) throw new Error('Short index range');
  return { ms: Math.round(performance.now() - start), total, hash: hash.digest('hex') };
}

export async function chooseMirror({
  environment = process.env, platform = process.platform, stat = lstatSync, read = readFileSync,
  probe = sampleIndex, transfer = sampleRange, publish = prioritize, timeout = AbortSignal.timeout,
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
  const roots = [primary, archive].map(entry => entry[1].replace(/\/$/, '') + '/dists/' + codename);
  const [a, b] = await Promise.allSettled(roots.map(url => probe(url + '-updates/InRelease', signal)));
  const timing = result => result.status === 'fulfilled' ? result.value.ms : 'unavailable';
  let summary = ' primaryMs=' + timing(a) + ' archiveMs=' + timing(b);
  const clearWin = (regional, global) => regional.ms > Math.max(global.ms * 1.5, global.ms + 200);
  // Prefer stability for small differences or failed probes. A timed-out
  // primary and a fast complete alternative is also a decisive measurement.
  let faster = b.status === 'fulfilled' && (a.status === 'fulfilled'
    ? a.value.size === b.value.size && clearWin(a.value, b.value)
    : signal.aborted && ['TimeoutError', 'AbortError'].includes(a.reason?.name) && b.value.ms < 1500);
  // A slow InRelease with a sizeable lead but an inconclusive ratio can
  // hide a throughput problem. Spend only the remaining probe budget.
  if (!faster && !signal.aborted && a.status === 'fulfilled' && b.status === 'fulfilled' &&
      a.value.size === b.value.size && a.value.ms >= 500 && a.value.ms > b.value.ms + 200) {
    const [regional, global] = await Promise.allSettled(roots.map(url =>
      transfer(url + '-updates/main/binary-amd64/Packages.xz', signal)));
    const matched = regional.status === 'fulfilled' && global.status === 'fulfilled' &&
      regional.value.total === global.value.total && regional.value.hash === global.value.hash;
    summary += ' primaryRangeMs=' + timing(regional) + ' archiveRangeMs=' + timing(global) + ' matched=' + matched;
    faster = !signal.aborted && matched && clearWin(regional.value, global.value);
  }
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
