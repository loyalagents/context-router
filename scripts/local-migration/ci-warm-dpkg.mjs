import fs from 'node:fs';
import path from 'node:path';

// Best effort page-cache warm-up only. Never invoke dpkg, take its lock,
// publish metadata, follow symlinks or elevate privileges. The shell also
// bounds a blocked filesystem read with a separate hard timeout.
export function warmLists(directory, owner, { files = 4096, entries = 20000,
  bytes = 16 * 1024 * 1024, ms = 3000 } = {}) {
  const deadline = performance.now() + ms;
  const trusted = stat => stat.uid === owner && !(stat.mode & 0o022);
  const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
  const scratch = Buffer.alloc(64 * 1024);
  const result = { files: 0, bytes: 0 };
  try {
    const info = fs.lstatSync(directory);
    if (!info.isDirectory() || !trusted(info)) return;
    const dir = fs.opendirSync(directory);
    try {
      while (entries-- > 0 && result.files < files && result.bytes < bytes && performance.now() < deadline) {
        const entry = dir.readSync();
        if (!entry) break;
        if (!entry.isFile() || !/^[a-z0-9][a-z0-9+.:-]*\.list$/.test(entry.name)) continue;
        const fd = fs.openSync(path.join(directory, entry.name), flags);
        try {
          const stat = fs.fstatSync(fd);
          if (!stat.isFile() || !trusted(stat) || stat.size > 1024 * 1024 || stat.size > bytes - result.bytes) continue;
          let offset = 0;
          while (offset < stat.size && performance.now() < deadline) {
            const read = fs.readSync(fd, scratch, 0, Math.min(scratch.length, stat.size - offset), offset);
            if (!read) break;
            offset += read;
            result.bytes += read;
          }
          if (offset === stat.size) result.files++;
        } finally { fs.closeSync(fd); }
      }
    } finally { dir.closeSync(); }
    return result;
  } catch { /* Leave all dependency checks to the regular installer. */ }
}

if (import.meta.main && process.platform === 'linux' && process.getuid() !== 0 &&
    process.env.GITHUB_ACTIONS === 'true' && process.env.CI_APT_RUNNER === 'github-hosted') {
  const start = performance.now();
  const read = warmLists('/var/lib/dpkg/info', 0);
  const elapsed = Math.round(performance.now() - start);
  console.log('dpkg-warm: files=' + (read?.files ?? '-') + ' bytes=' + (read?.bytes ?? '-') + ' elapsedMs=' + elapsed);
}
