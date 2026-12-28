import assert from 'node:assert/strict';

// These browsers see private URLs, credentials and form values. Report progress
// directly, even if a later hang prevents the test runner printing its summary.
export function declineCheck({ signal, installed, callbackCount,
  report = row => process.stderr.write(JSON.stringify(row) + '\n') }) {
  const start = performance.now();
  const state = {
    clicked: false, redirected: installed ? null : false, refused: false,
    helperClosed: false, browserClosed: false,
  };
  let phase = 'browser';
  function diagnostic() {
    try {
      report({ type: 'context-router.hcp-decline-failure', version: 1, installed,
        phase, elapsedMs: Math.round(performance.now() - start), callbacks: callbackCount(), ...state });
    } catch { /* Reporting must never interfere with cleanup or the original verdict. */ }
  }
  signal.addEventListener('abort', diagnostic, { once: true });
  return {
    signingIn() { phase = 'sign-in'; },
    async deliver(page, wait, redirect) {
      phase = 'decline';
      let timer;
      // The deadline includes the click's navigation wait. All observations
      // must finish, even if the helper delivers its refusal before the click.
      const timeout = 5000;
      try {
        await Promise.race([
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('Missing decline')), timeout);
          }),
          Promise.all([
            assert.rejects(wait, /authorization refused \(access_denied\)/)
              .then(() => { state.refused = true; }),
            installed ? undefined : page.waitForURL(redirect, { timeout })
              .then(() => { state.redirected = true; }),
            page.getByRole('button', { name: 'Decline', exact: true }).click({ timeout })
              .then(() => { state.clicked = true; }),
          ]),
        ]);
        phase = 'verify';
      } finally {
        clearTimeout(timer);
      }
    },
    failure() {
      diagnostic();
      // Never echo Playwright call logs, the response body or assertion diffs.
      return new Error('HCP decline check failed during ' + phase);
    },
    async close(flow, browser) {
      phase = 'cleanup';
      try {
        await closeAuthorization(flow, browser, state);
      } catch {
        throw this.failure();
      } finally {
        signal.removeEventListener('abort', diagnostic);
      }
    },
  };
}

export async function closeAuthorization(flow, browser, state = {}) {
  const results = await Promise.allSettled([
    (async () => { await flow.close(); state.helperClosed = true; })(),
    (async () => { await browser?.close(); state.browserClosed = true; })(),
  ]);
  if (results.some(result => result.status === 'rejected'))
    throw new Error('HCP authorization cleanup failed');
}
