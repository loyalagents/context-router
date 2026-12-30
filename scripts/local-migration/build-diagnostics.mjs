import { constants, readFileSync, writeSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { availableParallelism, cpus } from 'node:os';
import path from 'node:path';

export const cpuFields = ['availableCpus', 'buildBusyPermille', 'verifyBusyPermille', 'verifyCpuMs'];
export const pressureFields = ['buildPressureMs', 'verifyPressureMs'];
export const throttleFields = ['buildPeriods', 'buildThrottled', 'buildThrottledUs',
  'verifyPeriods', 'verifyThrottled', 'verifyThrottledUs'];
export const nextFields = ['nextMs', 'serverMs', 'edgeMs', 'clientMs', 'lintMs', 'typesMs',
  'staticMs', 'postStaticMs', 'standaloneMs'];
export const tracedNextFields = [...nextFields, 'traceCollectionMs', 'traceWaitMs'];
export const webpackFields = ['serverCompileMs', 'serverCloseMs', 'edgeCompileMs', 'edgeCloseMs',
  'clientCompileMs', 'clientCloseMs'];
export const fileTraceFields = ['pluginMs', 'collectMs', 'assetsMs', 'entries'];
export const traceWorkerFields = ['traceWorkMs', 'shutdownMs'];
export const traceCacheFields = ['statHits', 'readlinkHits', 'packageHits'];

const output = line => writeSync(process.stdout.fd, line);

// Project known CPU families and model numbers only. Never forward raw host strings.
export const cpuModelPattern = /^(?:AMD-EPYC-[A-Z0-9]{4,6}|Intel-Xeon-(?:[A-Z]\d-)?\d{4,5}[A-Z]{0,2}(?:-v\d)?|Apple-M\d{1,2}(?:-Pro|-Max|-Ultra)?|unknown)$/;

export function reportCpuModel(sample = cpus, write = output, label = 'packaging-smoke') {
  try {
    const raw = sample()[0]?.model ?? '';
    const amd = /^AMD EPYC ([A-Z0-9]{4,6})\b/.exec(raw);
    const intel = /^Intel\(R\) Xeon\(R\) (?:CPU |Platinum |Gold |Silver |Bronze )?((?:[A-Z]\d-)?\d{4,5}[A-Z]{0,2}(?: v\d)?)\b/.exec(raw);
    const apple = /^Apple M\d{1,2}(?: Pro| Max| Ultra)?$/.exec(raw);
    const model = amd ? 'AMD-EPYC-' + amd[1] : intel ? 'Intel-Xeon-' + intel[1].replace(' ', '-') :
      apple ? raw.replaceAll(' ', '-') : 'unknown';
    if (cpuModelPattern.test(model)) write(label + ': cpu-model ' + model + '\n');
  } catch { /* Optional host diagnostic. */ }
}

function report(write, label, fields, values) {
  if (!values.every(value => Number.isSafeInteger(value) && value >= 0)) return;
  write(label + ' ' + fields.map((field, i) => field + '=' + values[i]).join(' ') + '\n');
}

// Host utilization includes child builds and other activity. Process time
// covers the verification coordinator and its threads, excluding children.
function sampleCpu() {
  const { user, system } = process.cpuUsage();
  let total = 0, idle = 0;
  for (const { times } of cpus()) {
    idle += times.idle;
    total += times.idle + times.user + times.nice + times.sys + times.irq;
  }
  return { total, idle, cpu: user + system };
}

// Linux accounts writes by this process (including threads and waited-for
// children). write_bytes is storage charged by the kernel, not fsync evidence.
// Process CPU excludes child commands. Host busy time includes them.
export const writePhases = ["clone", "deploy", "remove"];
export const writeFields = ["wallMs", "busyPermille", "processCpuMs", "logicalBytes", "storageBytes"];

function sampleWrites() {
  if (process.platform !== "linux") return;
  const io = readFileSync("/proc/self/io", "utf8");
  return { ...sampleCpu(), now: performance.now(),
    logical: Number(/^wchar: (\d+)$/m.exec(io)?.[1]),
    storage: Number(/^write_bytes: (\d+)$/m.exec(io)?.[1]) };
}

export async function measureWrites(phase, operation, sample = sampleWrites, write = output) {
  let before;
  try { before = sample(); } catch { /* Optional counters. */ }
  try {
    return await operation();
  } finally {
    if (before && writePhases.includes(phase)) {
      try {
        const after = sample();
        const delta = key => after[key] - before[key];
        const total = delta("total"), idle = delta("idle");
        if (total > 0 && idle >= 0 && idle <= total) {
          report(write, "packaging-smoke: writes-" + phase, writeFields,
            [Math.round(delta("now")), Math.round(1000 * (total - idle) / total),
              Math.round(delta("cpu") / 1000), delta("logical"), delta("storage")]);
        }
      } catch { /* A failed sample or sink never masks an operation or cleanup failure. */ }
    }
  }
}

// Read the process's own unified cgroup, not the runner root. Never publish
// its path. Missing controllers, legacy hierarchies and resets are not zeros.
export function readCpuThrottle(read = readFileSync) {
  try {
    const groups = read('/proc/self/cgroup', 'utf8').split('\n').filter(line => line.startsWith('0::'));
    if (groups.length !== 1) return;
    const group = groups[0].slice(3);
    if (!group.startsWith('/') || group.split('/').includes('..')) return;
    const stat = read(path.join('/sys/fs/cgroup', group, 'cpu.stat'), 'utf8');
    const counters = [];
    for (const key of ['nr_periods', 'nr_throttled', 'throttled_usec']) {
      const matches = stat.split('\n').filter(line => line.startsWith(key + ' '));
      const value = matches[0]?.slice(key.length + 1);
      if (matches.length !== 1 || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) return;
      counters.push(Number(value));
    }
    return { group, counters };
  } catch { /* Optional kernel counters. */ }
}

// Host CPU pressure and cgroup throttling overlap. Neither is process CPU time.
export function cpuSample(read = readFileSync) {
  const throttle = readCpuThrottle(read);
  let pressure;
  try {
    const match = /^some .* total=(\d+)$/m.exec(read('/proc/pressure/cpu', 'utf8'));
    if (match) pressure = Number(match[1]);
  } catch { /* PSI can be disabled. */ }
  return { pressure, throttle };
}

export function contentionTimings(before, after) {
  const delta = (a, b) => {
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b < a) return '-';
    const ms = Math.round((b - a) / 1000);
    return ms <= 999_999_999 ? ms : '-';
  };
  const a = before.throttle, b = after.throttle;
  const throttled = a && b && a.group === b.group ? delta(a.counters[2], b.counters[2]) : '-';
  return ' cpuPressureMs=' + delta(before.pressure, after.pressure) + ' throttledMs=' + throttled;
}

function samplePackagingCpu() {
  return { ...sampleCpu(), ...(process.platform === 'linux' && cpuSample()) };
}

export function createCpuMonitor(sample = samplePackagingCpu) {
  const build = { total: 0, idle: 0, cpu: 0 };
  const verify = { ...build };
  const throttling = { build: [0, 0, 0], verify: [0, 0, 0] };
  const pressure = { build: 0, verify: 0 };
  let missingPressure = false;
  let group, unavailable = false;
  let failed = false;
  function read() {
    try { return sample(); } catch { failed = true; }
  }
  const busy = slot => Math.round(1000 * (slot.total - slot.idle) / slot.total);
  return {
    begin(phase) {
      const slot = phase === 'build' ? build : verify;
      const start = read();
      return () => {
        const end = read();
        if (!start || !end) return;
        for (const key of ['total', 'idle', 'cpu']) {
          const delta = end[key] - start[key];
          if (delta < 0) failed = true;
          slot[key] += delta;
        }
        // Sum microseconds over the same disjoint windows as CPU time.
        // PSI availability is independent from cgroup throttling.
        if (Number.isSafeInteger(start.pressure) && start.pressure >= 0 &&
            Number.isSafeInteger(end.pressure) && end.pressure >= start.pressure) {
          pressure[phase] += end.pressure - start.pressure;
          if (!Number.isSafeInteger(pressure[phase])) missingPressure = true;
        } else missingPressure = true;
        group ??= start.throttle?.group;
        if (!group || start.throttle?.group !== group || end.throttle?.group !== group) {
          unavailable = true;
          return;
        }
        for (const [i, value] of end.throttle.counters.entries()) {
          const delta = value - start.throttle.counters[i];
          if (delta < 0) unavailable = true;
          throttling[phase][i] += delta;
        }
      };
    },
    report(write = output) {
      if (failed) return;
      try {
        report(write, 'packaging-smoke: cpu', cpuFields,
          [availableParallelism(), busy(build), busy(verify), Math.round(verify.cpu / 1000)]);
        if (group && !unavailable) report(write, 'packaging-smoke: throttle', throttleFields,
          [...throttling.build, ...throttling.verify]);
        if (!missingPressure && build.total && verify.total) report(write, 'packaging-smoke: pressure', pressureFields,
          [Math.round(pressure.build / 1000), Math.round(pressure.verify / 1000)]);
      } catch { /* CPU counters and the log sink are optional. */ }
    },
  };
}

const traceLimit = 8 * 1024 * 1024;

// Next emits newline-separated arrays. Anchor each phase to the last build
// and its direct children before inspecting any compiler details.
function reportPhases(text, write, label) {
  const spans = text.trim().split('\n').flatMap(line => JSON.parse(line));
  const build = spans.findLast(span => span.name === 'next-build');
  if (!build?.traceId || !Number.isSafeInteger(build.id)) return;
  const children = spans.filter(span => span.traceId === build.traceId && span.parentId === build.id);
  const phases = ['worker-main-server', 'worker-main-edge-server', 'worker-main-client',
    'verify-and-lint', 'verify-typescript-setup', 'static-generation', 'write-standalone-directory'];
  const unique = matches => matches.length === 1 ? matches[0] : undefined;
  const select = name => unique(children.filter(span => span.name === name));
  const selected = phases.map(select);
  const end = span => span.timestamp + span.duration;
  const inside = (span, parent) => span && Number.isSafeInteger(span.timestamp) && span.timestamp >= 0 &&
      Number.isSafeInteger(span.duration) && span.duration >= 0 && Number.isSafeInteger(end(span)) &&
      span.timestamp >= parent.timestamp && end(span) <= end(parent);
  const valid = span => inside(span, build);
  if (![build, ...selected].every(valid)) return;
  const standalone = selected.pop();
  const postStatic = standalone.timestamp - end(selected.at(-1));
  if (postStatic < 0) return;
  const values = [build.duration, ...selected.map(span => span.duration), postStatic, standalone.duration];
  const traces = ['ci-trace-collection', 'ci-trace-wait'].map(select);
  if (traces.every(valid)) values.push(...traces.map(span => span.duration));
  const ms = duration => Math.round(duration / 1000);
  report(write, label, values.length === nextFields.length ? nextFields : tracedNextFields, values.map(ms));

  // Parallel workers can reuse span IDs. Match compiler and time window,
  // never IDs alone. Close includes any pending filesystem cache flush.
  const within = (parent, name, compiler) => unique(spans.filter(span =>
    span.traceId === build.traceId && span.name === name && inside(span, parent) &&
    (!compiler || span.tags?.name === compiler)));
  const webpack = ['server', 'edge-server', 'client'].flatMap((compiler, index) =>
    ['webpack-compilation', 'webpack-close'].map(name => within(selected[index], name, compiler)));
  if (webpack.every(Boolean)) report(write, label.replace('next', 'webpack'), webpackFields,
    webpack.map(span => ms(span.duration)));

  const files = ['node-file-trace-plugin', 'collect-traced-files', 'create-trace-assets']
    .map(name => within(selected[0], name));
  const count = files[0]?.tags?.traceEntryCount;
  if (files.every(Boolean) && typeof count === 'string' && /^[0-9]{1,9}$/.test(count)) {
    report(write, label.replace('next', 'file-trace'), fileTraceFields,
      [...files.map(span => ms(span.duration)), Number(count)]);
  }
  const shutdown = select('ci-trace-shutdown');
  if (traces.every(valid) && inside(shutdown, traces[0])) {
    report(write, label.replace('next', 'trace-worker'), traceWorkerFields,
      [ms(shutdown.timestamp - traces[0].timestamp), ms(shutdown.duration)]);
    const hits = traceCacheFields.map(key => traces[0].tags?.[key]);
    if (hits.every(value => typeof value === 'string' && /^[0-9]{1,9}$/.test(value))) {
      report(write, label.replace('next', 'trace-cache'), traceCacheFields, hits.map(Number));
    }
  }
}

export async function reportNextBuild(nextRoot, write = output, label = 'packaging-smoke: next') {
  try {
    const file = await open(path.join(nextRoot, 'trace'),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size <= 0 || info.size > traceLimit) return;
      const bytes = Buffer.alloc(info.size);
      const { bytesRead } = await file.read(bytes);
      if (bytesRead !== bytes.length || (await file.stat()).size !== info.size) return;
      reportPhases(bytes.toString('utf8'), write, label);
    } finally {
      await file.close();
    }
  } catch { /* A missing or malformed diagnostic cannot change build success. */ }
}

if (import.meta.main) {
  await reportNextBuild(path.resolve('apps/web/.next'), output, 'frontend-build: next');
}
