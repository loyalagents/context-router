// Diagnostics only: no test names, paths, URLs, state or failure text.
export function createFixtureTiming({ enabled, model = false, demo = false, now = () => performance.now(), report }) {
  const noop = () => {};
  const disabled = { recordStartup: noop, recordSeed: noop, start: () => noop, setupComplete: noop, cleanupStarted: noop, finish: noop };
  if (!enabled) return disabled;
  const mode = demo ? model ? 'demo-model' : 'demo' : model ? 'model' : 'manual';
  const phases = {
    ...(demo && { seedWaitMs: null }),
    adminMs: null, adminWaitMs: null, seedMs: null, provisionMs: null, modelMs: null,
    prestartMs: null, nextPrepareMs: null, backendLoadMs: null, storeWaitMs: null, backendInitMs: null,
    uiReadyMs: null, chromiumMs: null, pageMs: null, finalizeMs: null, rolesMs: null,
  };
  function time() {
    try { return now(); } catch { return undefined; }
  }
  const started = time();
  if (started === undefined) return disabled;
  let setupEnded, cleanupBegan, finished = false, measured = false;
  const elapsed = (from, to) => from === undefined || to === undefined
    ? null : Math.max(0, Math.round(to - from));
  return {
    recordSeed(row) {
      for (const key of ['adminMs', 'seedMs']) {
        if (Number.isSafeInteger(row?.[key]) && row[key] >= 0) phases[key] = row[key];
      }
    },
    recordStartup(raw) {
      try {
        const row = JSON.parse(raw);
        const keys = ['nextPrepareMs', 'backendLoadMs', 'storeWaitMs', 'backendInitMs'];
        if (!keys.every(key => Number.isSafeInteger(row[key]) && row[key] >= 0)) return;
        for (const key of keys) phases[key] = row[key];
      } catch { /* A missing or truncated diagnostic leaves unknown durations. */ }
    },
    start(phase, launched) {
      if (!Object.hasOwn(phases, phase)) return noop;
      measured = true;
      const from = launched ?? time();
      if (phase === 'uiReadyMs' && launched !== undefined) phases.prestartMs = elapsed(from, started);
      return () => { phases[phase] = elapsed(from, time()); };
    },
    setupComplete() { setupEnded = time(); },
    cleanupStarted() { cleanupBegan = time(); },
    finish() {
      if (finished) return;
      finished = true;
      const ended = time();
      try {
        report({ type: 'context-router.browser-fixture-timing', version: 1,
          mode, setupMs: elapsed(started, setupEnded ?? cleanupBegan ?? ended),
          bodyMs: elapsed(setupEnded, cleanupBegan ?? ended),
          cleanupMs: elapsed(cleanupBegan, ended) });
        if (measured) report({ type: 'context-router.browser-fixture-startup', version: 1, mode, ...phases });
      } catch { /* Optional reporting must not change test or teardown outcomes. */ }
    },
  };
}
