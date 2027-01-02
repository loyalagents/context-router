import { writeSync } from 'node:fs';
import path from 'node:path';
import { cpuSample, contentionTimings } from './build-diagnostics.mjs';

const output = line => writeSync(1, line);
const clock = () => performance.now();

// Measure two logical slots from the first launch through the last exit.
// Initial waits (e.g. for Next) and gaps between commands are separate
// from the unused tail. Never include diagnostic or historical cleanup.
export function workerTimes(group, now = clock, write = output) {
  const slots = [[], []];
  const time = () => {
    try { return Math.round(now()); }
    catch { return NaN; }
  };
  return {
    start(index) {
      const span = { start: time() };
      slots[index].push(span);
      return () => { span.end = time(); };
    },
    finish() {
      try {
        if (slots.some(slot => !slot.length || slot.some((s, i) =>
          !Number.isSafeInteger(s.start) || !Number.isSafeInteger(s.end) ||
          s.end < s.start || (i && s.start < slot[i - 1].end)))) return;
        const start = Math.min(...slots.map(slot => slot[0].start));
        const end = Math.max(...slots.map(slot => slot.at(-1).end));
        for (const [i, slot] of slots.entries()) {
          const startWaitMs = slot[0].start - start;
          const tailIdleMs = end - slot.at(-1).end;
          const busyMs = slot.reduce((sum, s) => sum + s.end - s.start, 0);
          const gapMs = end - start - startWaitMs - tailIdleMs - busyMs;
          if (![startWaitMs, busyMs, gapMs, tailIdleMs].every(n => Number.isSafeInteger(n) && n >= 0)) return;
          write(`frontend-worker: group=${group} slot=${i + 1} busyMs=${busyMs} startWaitMs=${startWaitMs} gapMs=${gapMs} tailIdleMs=${tailIdleMs}\n`);
        }
      } catch { /* Timing cannot affect the verdict. */ }
    },
  };
}

// Node 24 emits file-level dequeue/complete events in execution order,
// even when the standard reporter buffers test output in discovery order.
// Only explicit file arguments can supply labels, never test names or errors.
export async function reportFiles(events, files, group, write = output, now = clock) {
  const selected = new Set(files);
  const workers = workerTimes(group, now, write);
  const active = new Map();
  const free = [0, 1];
  for await (const event of events) {
    try {
      const { type, data } = event;
      if (data.nesting !== 0 || data.name !== data.file || !selected.has(data.file)) continue;
      const file = path.basename(data.file);
      if (!/^[a-z0-9.-]+\.test\.mjs$/.test(file)) continue;
      if (type === 'test:dequeue' && free.length && !active.has(file)) {
        const slot = free.shift();
        active.set(file, { slot, stop: workers.start(slot) });
      } else if (type === 'test:complete' && active.has(file)) {
        const { slot, stop } = active.get(file);
        stop();
        free.unshift(slot);
        active.delete(file);
        selected.delete(data.file);
        if (!Number.isFinite(data.details?.duration_ms)) continue;
        const elapsedMs = Math.round(data.details.duration_ms);
        if (Number.isSafeInteger(elapsedMs) && elapsedMs >= 0)
          write(`frontend-file: suite=${group} file=${file} elapsedMs=${elapsedMs}\n`);
      }
    } catch { /* Ignore malformed or unavailable diagnostics. */ }
  }
  if (!active.size && !selected.size) workers.finish();
}

// This is a second reporter. The normal spec output and exit status remain
// under the Node test runner's control.
export default async function* fileReporter(events) {
  const group = new URL(import.meta.url).searchParams.get('suite');
  await reportFiles(events, process.argv.slice(1), group);
}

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
      } else if (label.startsWith('file=')) {
        write(`dashboard-pressure: ${label} elapsedMs=${elapsed}${pressure}\n`);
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
