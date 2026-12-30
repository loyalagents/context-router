import { stripVTControlCharacters } from 'node:util';

// Next's dev compiler reports rounded durations. First navigation also
// includes serving the route and loading it in Chromium, so keep it separate.
export function contributorTiming({ enabled, restart, report, now = () => performance.now() }) {
  function time() {
    try { return enabled ? now() : undefined; } catch { return undefined; }
  }
  const start = time();
  const elapsed = from => {
    const ms = Math.round(time() - from);
    return Number.isSafeInteger(ms) && ms >= 0 ? ms : null;
  };
  let startupMs = null, firstRouteMs = null, restartMs = null;
  const phases = {
    navigationMs: null, peerPrepareMs: null, peerWaitMs: null, profileSwitchMs: null, browserLaunchMs: null,
    authenticationMs: null, contextRefreshMs: null, sessionRefreshMs: null, competingRefreshMs: null,
    focusRetryMs: null, sessionLossMs: null, tabPrepareMs: null, tabWaitMs: null, shutdownMs: null,
  };
  return {
    phase(key) {
      if (start === undefined || typeof key !== 'string' || !Object.hasOwn(phases, key)) return () => {};
      const from = time();
      return () => {
        const ms = elapsed(from);
        if (ms !== null) phases[key] = (phases[key] ?? 0) + ms;
      };
    },
    ready() { startupMs = elapsed(start); },
    firstRoute() {
      const from = time();
      return () => { firstRouteMs ??= elapsed(from); };
    },
    authenticated() { if (restart) restartMs = elapsed(start); },
    finish(output) {
      if (start === undefined) return;
      try {
        let compileMs = 0, compileCount = 0;
        for (const line of stripVTControlCharacters(output).split(/\r?\n/)) {
          const match = /^\s*(?:✓\s+)?Compiled(?: \/dashboard(?:\/(?:history|permissions|profiles|activity))?)? in (\d{1,6}(?:\.\d)?)(ms|s)(?: \(\d+ modules\))?\s*$/.exec(line);
          if (!match) continue;
          compileMs += Math.round(Number(match[1]) * (match[2] === 's' ? 1000 : 1));
          compileCount++;
        }
        report({ type: 'context-router.contributor-timing', version: 1, restart: !!restart,
          startupMs, firstRouteMs, compileCount, compileMs: compileCount ? compileMs : null, restartMs });
        if (Object.values(phases).some(ms => ms !== null))
          report({ type: 'context-router.contributor-phases', version: 1, restart: !!restart, ...phases });
      } catch { /* Optional diagnostics cannot change the outcome. */ }
    },
  };
}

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
      for (const key of ['adminMs', 'seedMs', 'modelMs']) {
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
