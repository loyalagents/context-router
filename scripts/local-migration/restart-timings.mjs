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

// runCommand prefixes stdout chunks and retains a bounded, redacted tail.
// Only forward complete known timing lines. Keep other child output private.
export function forwardRestartTimings(tail, write = output) {
  for (const row of (tail ?? "").split("\n")) {
    const line = row.replace(/^\[stdout\] /, "");
    const match = /^restart-timing: phase=([a-z0-9-]+) elapsedMs=\d{1,9}$/.exec(line);
    if ((match && phases.has(match[1])) ||
        /^chromium-apt: mirror=(?:azure|ec2|archive|security|mixed|unknown) indexMs=(?:\d{1,9}|-) indexKB=(?:\d{1,9}|-) installMs=(?:\d{1,9}|-) archiveMs=(?:\d{1,9}|-) archiveKB=(?:\d{1,9}|-)(?: unpackMs=(?:\d{1,9}|-) configureMs=(?:\d{1,9}|-) triggersMs=(?:\d{1,9}|-))?$/.test(line) ||
        /^chromium-install: depsMs=\d{1,9} downloadMs=\d{1,9} validationMs=\d{1,9} wallMs=\d{1,9}$/.test(line)) {
      try { write(line); } catch { return; }
    }
  }
}
