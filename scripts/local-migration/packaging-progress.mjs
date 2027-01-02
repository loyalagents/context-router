import { writeSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { fileIoFields, overheadFields, readSizeFields, sealFields, transportFields, verifyFields } from './packaging-tree.mjs';
import { cpuFields, cpuModelPattern, nextFields, pressureFields, traceCacheFields, tracedNextFields, throttleFields, writeFields, writePhases } from './build-diagnostics.mjs';

export const PACKAGING_MILESTONES = Object.freeze([
  'context-prepared',
  'build-complete',
  'stage-sealed',
  'startup-probes-complete',
  'hosted-generation-1-complete',
  'hosted-generation-2-complete',
  'local-identity-complete',
  'local-database-complete',
  'local-model-complete',
  'local-mcp-complete',
  'local-ui-complete',
  'runtime-verified',
  'cleanup-started',
  'cleanup-complete',
  'finalization-complete',
  'failed',
]);

export const PACKAGING_TIMING_MAX_BYTES = 16_384;

export const PACKAGING_OPERATIONS = Object.freeze([
  'caller-snapshot', 'source-copy', 'dependency-clone', 'corepack-clone',
  'prisma-generate', 'backend-build', 'web-build', 'source-snapshot',
  'backend-deploy', 'local-ui-deploy', 'payload-copy', 'shared-file-exclusion',
  'native-inventory', 'stage-seal', 'stage-verify', 'source-verify', 'caller-verify',
]);

// Keep this optional record independent of the original operation inventory.
// Counts describe logical work, including files cloned by copy-on-write.
const filesystemFields = [
  'cloneWorkers', 'cloneFiles', 'cloneBytes', 'cloneFilesPerSecond',
  'stageFiles', 'stageBytes', 'stageFilesPerSecond', 'removalMs',
];
const filesystemPrefix = 'packaging-smoke: filesystem ';
const workerPrefix = 'packaging-smoke: workers ';
const verifyPrefix = 'packaging-smoke: verify ';
const readsPrefix = 'packaging-smoke: reads ';
const fileIoPrefix = 'packaging-smoke: file-io ';
const overheadPrefix = 'packaging-smoke: overhead ';
const manifestPrefix = 'packaging-smoke: manifest ';
const manifestFields = ['manifestReadMs', 'manifestParseMs', 'manifestHashMs', 'manifestCompareMs'];
const waitPrefix = 'packaging-smoke: verify-wait ';
const waitFields = ['treeWaitMs', 'manifestWaitMs'];
const transportPrefix = 'packaging-smoke: transport ';
const modelPrefix = 'packaging-smoke: cpu-model ';
const sealPrefix = 'packaging-smoke: seal ';
const workerFields = [
  'stageBackendMs', 'stageLocalUiMs', 'stageWebMs',
  'clone1Ms', 'clone2Ms', 'clone3Ms', 'clone4Ms',
  'caller1Ms', 'caller2Ms', 'auditMs', 'stageRootMs',
];
const validCount = value => Number.isSafeInteger(value) && value >= 0;

function parseNumericRecord(lines, prefix, names) {
  const rows = lines.filter(line => line.startsWith(prefix));
  if (rows.length !== 1) return;
  const fields = rows[0].slice(prefix.length).split(' ');
  if (fields.length !== names.length) return;
  const result = {};
  for (const [i, name] of names.entries()) {
    const field = fields[i];
    const value = Number(field.slice(name.length + 1));
    if (!validCount(value) || field !== `${name}=${value}`) return;
    result[name] = value;
  }
  return result;
}

const probeFields = ['startupMs', 'executionMs', 'shutdownMs', 'verificationMs'];
const probeLabels = [
  'identity-before', 'identity-after',
  ...['identity', 'database'].flatMap(suite => [1, 2, 3, 4].map(i => `${suite}-admin-${i}`)),
  ...['identity', 'database', 'model'].flatMap(suite => [1, 2].map(i => `${suite}-preview-${i}`)),
  'database-probe-1', 'database-probe-2', 'database-probe-3', 'model-admin-1',
  'model-probe-1', 'model-probe-2', 'model-after-1', 'model-after-2',
  ...['mcp', 'ui'].flatMap(suite => ['initialize', 'setup', 'revoke', 'recovery', 'server-1', 'server-2']
    .map(operation => `${suite}-${operation}`)),
  'ui-browser-1', 'ui-browser-2',
].map(label => 'local-' + label);
const probePrefix = name => `packaging-smoke: probe=${name} `;

const detailPrefix = name => 'packaging-smoke: detail=' + name + ' ';
const detailFields = new Map();
for (const generation of [1, 2]) {
  detailFields.set('local-ui-server-' + generation, ['nextPrepareMs', 'backendLoadMs', 'storeWaitMs', 'backendInitMs']);
  detailFields.set('local-ui-browser-' + generation, ['launchMs', 'cdpMs', 'waitMs']);
  detailFields.set('local-model-probe-' + generation, [
    'applicationMs', 'readinessMs', 'textMs', 'structuredMs', 'pdfRequestMs', 'unsupportedMs',
    'pdfParserMs', 'copyMs', 'copiedParseMs', 'missingWorkerMs',
  ]);
}

// A server can run a revocation command or a browser inside its execution
// interval. Charge that time only to the nested probe, including its recheck.
export function createPackagingProbeTimer({
  now = () => performance.now(),
  write = line => writeSync(process.stdout.fd, line),
} = {}) {
  const seen = new Set();
  let active, last = 0, failed = false;
  function tick() {
    try {
      const time = now();
      if (!Number.isFinite(time) || time < last || time > Number.MAX_SAFE_INTEGER) failed = true;
      if (!failed && active) active.totals[active.phase] += time - last;
      last = time;
    } catch { failed = true; }
  }
  return name => {
    if (failed || !probeLabels.includes(name) || seen.has(name)) return;
    seen.add(name);
    tick();
    const parent = active;
    let reported = false, finished = false;
    const probe = { totals: [0, 0, 0, 0], phase: 0 };
    active = probe;
    function advance(phase) {
      if (active !== probe) return;
      tick();
      probe.phase = phase;
    }
    return {
      // Optional child IPC is independent of the strict stdout evidence.
      // Never serialize arbitrary properties, identifiers or string values.
      detail(values) {
        const fields = detailFields.get(name);
        if (!fields || reported || finished || failed) return;
        try {
          if (Object.keys(values).length !== fields.length ||
              !fields.every(key => Object.hasOwn(values, key) && validCount(values[key]))) return;
          reported = true;
          write(detailPrefix(name) + fields.map(key => key + '=' + values[key]).join(' ') + '\n');
        } catch { /* Diagnostics never affect the smoke verdict. */ }
      },
      execution: () => advance(1),
      shutdown: () => advance(2),
      verification: () => advance(3),
      finish() {
        if (active !== probe) return;
        tick();
        finished = true;
        active = parent;
        if (failed) return;
        try {
          const fields = probeFields.map((key, i) => `${key}=${Math.round(probe.totals[i])}`);
          write(probePrefix(name) + fields.join(' ') + '\n');
        } catch { /* Optional timings never affect process cleanup or verification. */ }
      },
    };
  };
}

function filesystemLine(clone, inventory, totals, removalMs) {
  const rate = (files, { count, elapsedMs }) => elapsedMs ? Math.round(files * count * 1000 / elapsedMs) : 0;
  let stageFiles = 0, stageBytes = 0;
  for (const entry of inventory) {
    if (entry.type !== 'file') continue;
    if (!validCount(entry.size)) return;
    stageFiles++;
    stageBytes += entry.size;
  }
  const values = [
    clone.workers, clone.files, clone.bytes, rate(clone.files, totals.get('dependency-clone')),
    stageFiles, stageBytes, rate(stageFiles, totals.get('stage-verify')), removalMs,
  ];
  if (!values.every(validCount)) return;
  return filesystemPrefix + filesystemFields.map((name, i) => `${name}=${values[i]}`).join(' ') + '\n';
}

function parseOperationTimings(lines, unfinished, truncated) {
  const operations = [];
  let observed = unfinished.includes('packaging-smoke: operation');
  truncated ||= observed;
  let invalid = false;
  let terminal;
  let lastIndex = -1;
  for (const line of lines) {
    if (!line.includes('packaging-smoke: operation')) continue;
    observed = true;
    const marker = /^packaging-smoke: operations=(complete|partial)$/.exec(line);
    if (marker) {
      if (terminal) invalid = true;
      terminal = marker[1];
      continue;
    }
    const match = /^packaging-smoke: operation=([a-z0-9-]+) count=(0|[1-9][0-9]*) elapsedMs=(0|[1-9][0-9]*)$/.exec(line);
    const index = match ? PACKAGING_OPERATIONS.indexOf(match[1]) : -1;
    const count = match ? Number(match[2]) : NaN;
    const elapsedMs = match ? Number(match[3]) : NaN;
    if (terminal || index <= lastIndex || index < 0 || !Number.isSafeInteger(count) ||
        !Number.isSafeInteger(elapsedMs) || (count === 0 && elapsedMs !== 0)) {
      invalid = true;
      continue;
    }
    lastIndex = index;
    operations.push({ operation: PACKAGING_OPERATIONS[index], count, elapsedMs });
  }
  if (!observed) return undefined;
  const complete = !truncated && !invalid && terminal === 'complete' &&
    operations.length === PACKAGING_OPERATIONS.length;
  return {
    schemaVersion: 1, availability: complete ? 'complete' : 'partial', operations,
    ...(!complete && { reason: truncated ? 'truncated' : invalid ? 'invalid-sequence' :
      terminal === 'partial' ? 'collection-failed' : 'incomplete-sequence' }),
  };
}

/** Project diagnostics only. Capture completeness never attests smoke success. */
export function parsePackagingTimings(input, { truncated = false } = {}) {
  truncated ||= input.length > PACKAGING_TIMING_MAX_BYTES;
  // Normalize runCommand's stream labels before inspecting milestone lines.
  const text = input.subarray(0, PACKAGING_TIMING_MAX_BYTES).toString('utf8')
    .replace(/\[(?:stdout|stderr)\] /g, '');
  const lines = text.split('\n');
  const unfinished = lines.pop();
  const milestones = [];
  const seen = new Set();
  let invalid = false;
  let earlyFailure = false;
  let lastIndex = -1;
  let lastElapsed = 0;
  // Only an operation-prefixed record is separate detail. A malformed milestone
  // containing operation text must retain the legacy invalid/truncated result.
  if (unfinished.includes('milestone') && !unfinished.startsWith('packaging-smoke: operation')) truncated = true;
  for (const line of lines) {
    if (line.startsWith('packaging-smoke: operation')) continue;
    if (!line.includes('milestone')) continue;
    const match = /^packaging-smoke: milestone=([a-z0-9-]+) elapsedMs=(0|[1-9][0-9]*)$/.exec(line);
    const index = match ? PACKAGING_MILESTONES.indexOf(match[1]) : -1;
    const elapsedMs = match ? Number(match[2]) : NaN;
    if (index < 0 || seen.has(match[1]) || !Number.isSafeInteger(elapsedMs) ||
        elapsedMs < lastElapsed || (match[1] !== 'failed' && index <= lastIndex)) {
      invalid = true;
      continue;
    }
    const milestone = PACKAGING_MILESTONES[index];
    if (milestone === 'failed') earlyFailure ||= !seen.has('finalization-complete');
    else lastIndex = index;
    seen.add(milestone);
    lastElapsed = elapsedMs;
    milestones.push({ milestone, elapsedMs });
  }
  const complete = !truncated && !invalid && !earlyFailure &&
    PACKAGING_MILESTONES.every((name) => name === 'failed' || seen.has(name));
  const availability = complete ? 'complete' :
    (truncated || invalid || milestones.length) ? 'partial' : 'unavailable';
  const operationTimings = parseOperationTimings(lines, unfinished, truncated);
  const filesystem = !truncated && parseNumericRecord(lines, filesystemPrefix, filesystemFields);
  // Older captures included the coordinator in stageWebMs.
  const workerTimings = !truncated && (parseNumericRecord(lines, workerPrefix, workerFields) ??
    parseNumericRecord(lines, workerPrefix, workerFields.slice(0, -1)));
  const verifyTimings = !truncated && parseNumericRecord(lines, verifyPrefix, verifyFields);
  const readSizes = !truncated && parseNumericRecord(lines, readsPrefix, readSizeFields);
  const fileIoTimings = !truncated && parseNumericRecord(lines, fileIoPrefix, fileIoFields);
  const overheadTimings = !truncated && parseNumericRecord(lines, overheadPrefix, overheadFields);
  const manifestTimings = !truncated && parseNumericRecord(lines, manifestPrefix, manifestFields);
  const verificationWait = !truncated && parseNumericRecord(lines, waitPrefix, waitFields);
  const transportTimings = !truncated && parseNumericRecord(lines, transportPrefix, transportFields);
  const models = lines.filter(line => line.startsWith(modelPrefix));
  const cpuModel = !truncated && models.length === 1 && models[0].slice(modelPrefix.length);
  const sealTimings = !truncated && parseNumericRecord(lines, sealPrefix, sealFields);
  const cpu = !truncated && parseNumericRecord(lines, 'packaging-smoke: cpu ', cpuFields);
  const pressure = !truncated && parseNumericRecord(lines, 'packaging-smoke: pressure ', pressureFields);
  const throttle = !truncated && parseNumericRecord(lines, 'packaging-smoke: throttle ', throttleFields);
  const writes = {};
  if (!truncated) {
    for (const phase of writePhases) {
      const record = parseNumericRecord(lines, "packaging-smoke: writes-" + phase + " ", writeFields);
      if (record?.busyPermille <= 1000) writes[phase] = record;
    }
  }
  const nextBuild = !truncated && (parseNumericRecord(lines, 'packaging-smoke: next ', tracedNextFields) ??
    parseNumericRecord(lines, 'packaging-smoke: next ', nextFields));
  const probeTimings = {};
  if (!truncated) for (const name of probeLabels) {
    const row = parseNumericRecord(lines, probePrefix(name), probeFields);
    if (row) probeTimings[name] = row;
  }
  const probeDetails = {};
  if (!truncated) for (const [name, fields] of detailFields) {
    const row = parseNumericRecord(lines, detailPrefix(name), fields);
    if (row) probeDetails[name] = row;
  }
  const traceCache = !truncated && parseNumericRecord(lines, 'packaging-smoke: trace-cache ', traceCacheFields);
  return {
    schemaVersion: 1, availability, milestones,
    ...(!complete && { reason: truncated ? 'truncated' : invalid ? 'invalid-sequence' :
      earlyFailure ? 'failed-before-finalization' : milestones.length ? 'incomplete-sequence' : 'no-milestones' }),
    ...(operationTimings && { operationTimings }),
    ...(Object.keys(probeTimings).length && { probeTimings }),
    ...(Object.keys(probeDetails).length && { probeDetails }),
    ...(filesystem && { filesystem }),
    ...(workerTimings && { workerTimings }),
    ...(verifyTimings && { verifyTimings }),
    ...(readSizes && { readSizes }),
    ...(fileIoTimings && { fileIoTimings }),
    ...(overheadTimings && { overheadTimings }),
    ...(manifestTimings && { manifestTimings }),
    ...(verificationWait && { verificationWait }),
    ...(transportTimings && { transportTimings }),
    ...(cpuModel && cpuModelPattern.test(cpuModel) && { cpuModel }),
    ...(sealTimings && { sealTimings }),
    ...(cpu && cpu.availableCpus > 0 && cpu.buildBusyPermille <= 1000 &&
      cpu.verifyBusyPermille <= 1000 && { cpu }),
    ...(throttle && { throttle }),
    ...(pressure && { pressure }),
    ...(Object.keys(writes).length && { writes }),
    ...(nextBuild && { nextBuild }),
    ...(traceCache && { traceCache }),
  };
}

/** Constant-size diagnostics. Counts settled attempts, including failed operations. */
export function createPackagingOperationTimer({
  now = () => performance.now(),
  write = (line) => writeSync(process.stdout.fd, line),
} = {}) {
  const totals = new Map(PACKAGING_OPERATIONS.map((name) => [name, { count: 0, elapsedMs: 0 }]));
  const removal = { count: 0, elapsedMs: 0 };
  const workers = new Map(workerFields.map(name => [name, 0]));
  const seal = new Map();
  const details = [
    [verifyPrefix, verifyFields], [readsPrefix, readSizeFields], [fileIoPrefix, fileIoFields],
    [overheadPrefix, overheadFields], [manifestPrefix, manifestFields], [waitPrefix, waitFields], [transportPrefix, transportFields],
  ];
  const detailTotals = new Map();
  const detailKeys = new Set(details.flatMap(([, fields]) => fields));
  let failed = false;
  let finished = false;
  let active = 0;
  let lastNow = 0;
  const readClock = () => {
    try {
      const value = now();
      if (!Number.isFinite(value) || value < lastNow || value > Number.MAX_SAFE_INTEGER) {
        failed = true;
        return null;
      }
      lastNow = value;
      return value;
    } catch { failed = true; return null; }
  };
  readClock();
  return {
    recordWorker(name, ms) {
      if (finished || !Number.isFinite(ms) || ms < 0) return;
      if (sealFields.includes(name) && validCount(Math.round(ms))) seal.set(name, Math.round(ms));
      const group = detailKeys.has(name) ? detailTotals : workers;
      if (group === workers && !workers.has(name)) return;
      const total = (group.get(name) ?? 0) + ms;
      if (validCount(Math.round(total))) group.set(name, total);
    },
    async measure(name, operation) {
      const total = name === 'private-root-removal' ? removal : totals.get(name);
      if (!total || finished) failed = true;
      const startedAt = readClock();
      active++;
      try {
        return await operation();
      } finally {
        const endedAt = readClock();
        active--;
        if (total) {
          const count = total.count + 1;
          const elapsedMs = startedAt === null || endedAt === null ? null :
            total.elapsedMs + Math.floor(endedAt - startedAt);
          if (Number.isSafeInteger(count)) total.count = count;
          else failed = true;
          if (Number.isSafeInteger(elapsedMs) && elapsedMs >= 0) total.elapsedMs = elapsedMs;
          else failed = true;
        }
      }
    },
    finish(clone, inventory) {
      if (finished) return;
      finished = true;
      if (active) failed = true;
      for (const [name, { count, elapsedMs }] of totals) {
        try { write(`packaging-smoke: operation=${name} count=${count} elapsedMs=${elapsedMs}\n`); }
        catch { failed = true; }
      }
      try { write(`packaging-smoke: operations=${failed ? 'partial' : 'complete'}\n`); }
      catch { failed = true; }
      if (!failed && [...workers.values()].some(ms => ms > 0)) {
        try {
          write(workerPrefix + workerFields.map(name => `${name}=${Math.round(workers.get(name))}`).join(' ') + '\n');
        } catch { /* Optional worker details do not affect the filesystem record. */ }
      }
      for (const [prefix, fields] of details) {
        if (failed || !fields.every(name => detailTotals.has(name))) continue;
        try {
          write(prefix + fields.map(name => `${name}=${Math.round(detailTotals.get(name))}`).join(' ') + '\n');
        } catch { /* Each diagnostic record is optional. */ }
      }
      if (!failed && seal.size === sealFields.length) {
        try {
          write(sealPrefix + sealFields.map(name => `${name}=${seal.get(name)}`).join(' ') + '\n');
        } catch { /* Optional seal detail. */ }
      }
      if (!failed && inventory && removal.count === 1) {
        try {
          // Aggregate gate workspaces arrive pre-cloned.
          const line = filesystemLine(clone ?? { workers: 0, files: 0, bytes: 0 }, inventory, totals, removal.elapsedMs);
          if (line) write(line);
        } catch { /* Diagnostics must never affect the verdict. */ }
      }
    },
  };
}

/** Diagnostics only: at most sixteen bounded lines; never interrupt cleanup. */
export function createPackagingProgressReporter({
  now = () => performance.now(),
  // Tiny bounded diagnostics use the descriptor directly so pipe errors throw
  // inside the guard below instead of becoming asynchronous stream errors.
  write = (line) => writeSync(process.stdout.fd, line),
} = {}) {
  const startedAt = now();
  const seen = new Set();
  let lastElapsed = 0;
  return (milestone) => {
    if (!PACKAGING_MILESTONES.includes(milestone) || seen.has(milestone))
      return false;
    try {
      const elapsedMs = Math.floor(now() - startedAt);
      if (!Number.isSafeInteger(elapsedMs) || elapsedMs < lastElapsed)
        return false;
      lastElapsed = elapsedMs;
      seen.add(milestone);
      write(`packaging-smoke: milestone=${milestone} elapsedMs=${elapsedMs}\n`);
      return true;
    } catch {
      return false;
    }
  };
}
