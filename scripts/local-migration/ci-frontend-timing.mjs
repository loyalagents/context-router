import { writeSync } from 'node:fs';
import { cpuSample, contentionTimings } from './build-diagnostics.mjs';

const output = line => writeSync(1, line);
const clock = () => performance.now();

// Each window samples the same host and cgroup. Overlapping windows are
// useful for locating contention but must never be summed as CPU time.
export function startFrontendTiming(label, now = clock, sample = cpuSample, write = output) {
  let start, before;
  try { start = now(); before = sample(); }
  catch { return () => {}; }
  return () => {
    try {
      const elapsed = Math.round(now() - start);
      if (!Number.isSafeInteger(elapsed) || elapsed < 0) return;
      const pressure = contentionTimings(before, sample());
      if (label.startsWith('suite=') || label.startsWith('setup=')) {
        write(`frontend-timing: ${label} elapsedMs=${elapsed}\nfrontend-pressure: ${label}${pressure}\n`);
      } else {
        write(`historical-fixture: ${label} elapsedMs=${elapsed}${pressure}\n`);
      }
    } catch { /* Optional diagnostics must not affect test outcomes. */ }
  };
}

// Only test-file constants enter a record. Never inspect arguments, results
// or errors from the real import, home or verification functions.
export function timedHistorical(suite, phase, task, enabled = process.env.CR_HISTORICAL_TIMING === '1', write = output) {
  if (!enabled) return task;
  return async (...args) => {
    const finish = startFrontendTiming(`fixture=${suite} phase=${phase}`, clock, cpuSample, write);
    try { return await task(...args); }
    finally { finish(); }
  };
}
