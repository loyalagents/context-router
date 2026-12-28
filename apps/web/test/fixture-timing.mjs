// Diagnostics only: no test names, paths, URLs, state or failure text.
export function createFixtureTiming({ enabled, model = false, demo = false, now = () => performance.now(), report }) {
  const noop = () => {};
  const disabled = { start: () => noop, setupComplete: noop, cleanupStarted: noop, finish: noop };
  if (!enabled) return disabled;
  const mode = demo ? model ? 'demo-model' : 'demo' : model ? 'model' : 'manual';
  const phases = {
    adminMs: null, seedMs: null, provisionMs: null, modelMs: null,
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
    start(phase) {
      if (!Object.hasOwn(phases, phase)) return noop;
      measured = true;
      const from = time();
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
