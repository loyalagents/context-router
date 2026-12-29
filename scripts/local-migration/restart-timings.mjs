import { writeSync } from "node:fs";

const phases = new Set([
  "workspace", "dependency-clone", "chromium", "browser-check", "smoke",
  "database-setup", "prisma-generate", "migrations", "catalog-seed-1", "catalog-seed-2", "catalog-snapshot",
  "backend-build", "web-build", "tls", "web-support", "hosted-1", "hosted-2",
  "local-identity", "local-database", "local-model", "local-mcp", "local-ui",
  "runtime-cleanup", "caller-verify", "workspace-remove",
]);

const output = line => writeSync(process.stdout.fd, line + "\n");

// Independent intervals can overlap. Diagnostics never decide the smoke verdict.
export function restartTimer(write = output, now = () => performance.now()) {
  return phase => {
    let start;
    try { start = now(); } catch { return () => {}; }
    return () => {
      try {
        const elapsed = Math.round(now() - start);
        if (phases.has(phase) && Number.isSafeInteger(elapsed) && elapsed >= 0) {
          write(`restart-timing: phase=${phase} elapsedMs=${elapsed}`);
        }
      } catch { /* A closed pipe must not interrupt cleanup. */ }
    };
  };
}

// Allow only complete tuples, including the older installer summaries.
const metrics = keys => keys.split(' ').map(key => ' ' + key + '=(?:[0-9]{1,9}|-)').join('');
const archive = metrics('indexMs indexKB installMs archiveMs archiveKB');
const aptPhases = metrics('unpackMs configureMs triggersMs');
const detail = metrics('dpkgReadMs libcMs manDbMs fontconfigMs otherTriggerMs');
const aptLine = new RegExp('^chromium-apt: mirror=(?:azure|ec2|archive|security|mixed|unknown)' +
  archive + '(?:' + aptPhases + '(?:' + detail + ')?)?$');
const installLine = new RegExp('^chromium-install: depsMs=[0-9]{1,9} downloadMs=[0-9]{1,9} validationMs=[0-9]{1,9} wallMs=[0-9]{1,9}' +
  '(?:' + metrics('cpuPressureMs throttledMs') + ')?$');

// runCommand prefixes stdout chunks and retains a bounded, redacted tail.
// Only forward complete known timing lines. Keep other child output private.
export function forwardRestartTimings(tail, write = output) {
  for (const row of (tail ?? "").split("\n")) {
    const line = row.replace(/^\[stdout\] /, "");
    const match = /^restart-timing: phase=([a-z0-9-]+) elapsedMs=\d{1,9}$/.exec(line);
    if ((match && phases.has(match[1])) ||
        aptLine.test(line) || installLine.test(line)) {
      try { write(line); } catch { return; }
    }
  }
}
