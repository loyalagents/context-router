import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

const realNow = performance.now.bind(performance);
const watchdog = setTimeout;
const cancelWatchdog = clearTimeout;

// Both the standalone probe and the compiled backend use the same TLS protocol.
// Keep sockets real. Advance the client's timers only at observed protocol events.
export function registerModelTimingTests({ fixture, admission, chunk, terminal, send }) {
  function scenario(name, run) {
    test(name, { timeout: 5000 }, async t => {
      // A fractional real origin can make (now + 180) - now exceed 180.
      // Keep the mock clock on the same integer ticks as MockTimers.
      let now = 1000;
      t.mock.method(performance, 'now', () => now);
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const clock = {
        advance(ms) { now += ms; t.mock.timers.tick(ms); },
        // Model time spent in a callback while overdue timers cannot yet run.
        stall(ms) { now += ms; },
      };
      try { await run(t, clock); }
      finally { t.mock.timers.reset(); t.mock.restoreAll(); }
    });
  }

  function admit(res) {
    res.setHeader('content-type', 'text/event-stream');
    send(res, admission);
  }

  function finish(res) {
    send(res, chunk);
    send(res, terminal);
    res.end();
  }

  function pollAfterAdmission(clock) {
    return event => { if (event.admitted) clock.advance(20); };
  }

  scenario('deadline includes admission and leaves an unwitnessed dispatch latched', async (t, clock) => {
    const { client, state } = await fixture(t, async () => {});
    const deadline = performance.now() + 50;
    const progress = []; const writes = [];
    const call = client.complete('synthetic', { deadline,
      onProgress: event => progress.push(event),
      onWriteFinished: event => writes.push(event) });
    const rejected = assert.rejects(call, /^Error: Local model deadline$/);
    const guard = Promise.withResolvers();
    const timer = watchdog(() => guard.reject(new Error('fixture did not receive its initial request')), 1000);
    try { await Promise.race([state.completionReceived, guard.promise]); }
    finally { cancelWatchdog(timer); }
    clock.advance(51);
    await rejected;
    await client.settled();
    assert.equal(client.state, 'unavailable');
    assert.equal(state.completions, 1);
    assert.deepEqual(writes, [{ writeFinished: true, headersObserved: false, admitted: false }]);
    assert.deepEqual(progress, []);
    const requests = [...state.requests]; const evidence = client.controlEvidence;
    await assert.rejects(client.complete('second'), /^Error: Local model unavailable$/);
    assert.deepEqual(state.requests, requests);
    assert.deepEqual(client.controlEvidence, evidence);
  });

  scenario('pre-abort outstanding idle poll cannot count as post-abort settlement', async (t, clock) => {
    const abort = new AbortController();
    const { client, state } = await fixture(t, async (_, res) => {
      state.processing = true;
      admit(res);
    });
    let statusCount = 0;
    let stale;
    state.statusHook = async (_, res) => {
      if (++statusCount !== 2) return false;
      stale = res;
      abort.abort();
      return true;
    };
    await assert.rejects(client.complete('synthetic', {
      signal: abort.signal, onProgress: pollAfterAdmission(clock),
    }), /Local model cancelled/);
    assert.equal(client.state, 'cancel-pending');
    stale.end(JSON.stringify([{ id: 0, id_task: 42, is_processing: false }]));
    // A fresh poll must observe the busy slot before settlement expires.
    while (!client.controlEvidence.records.some(r => r.phase === 'settlement' && r.event === 'busy')) {
      assert.equal(client.state, 'cancel-pending');
      t.signal.throwIfAborted();
      await setImmediate();
    }
    clock.advance(180);
    await client.settled();
    assert.equal(client.state, 'unavailable');
    assert.ok(statusCount >= 3);
  });

  scenario('late terminal callback cannot publish success before an overdue timer runs', async (t, clock) => {
    const { client } = await fixture(t, async (_, res) => { admit(res); finish(res); });
    let sawTerminal = false;
    await assert.rejects(client.complete('synthetic', { deadline: performance.now() + 80,
      onProgress(event) {
        if (event.terminal) { sawTerminal = true; clock.stall(85); }
      },
    }), /Local model deadline/);
    await client.settled();
    assert.equal(sawTerminal, true);
    assert.equal(client.state, 'ready');
  });

  scenario('successful terminal result survives intentional cleanup of an outstanding status poll', async (t, clock) => {
    let completionResponse;
    const { client, state } = await fixture(t, async (_, res) => {
      completionResponse = res;
      admit(res);
    });
    let statuses = 0;
    state.statusHook = async () => {
      if (++statuses !== 2) return false;
      finish(completionResponse);
      return true;
    };
    assert.equal((await client.complete('synthetic', { onProgress: pollAfterAdmission(clock) })).text, 'ok');
    assert.equal(client.state, 'ready');
    assert.equal(statuses, 2);
  });

  scenario('active control polling uses its full readiness budget', async (t, clock) => {
    let completionResponse;
    const { client, state } = await fixture(t, async (_, res) => {
      completionResponse = res;
      admit(res);
    }, { statusTimeoutMs: 1000 });
    let statuses = 0;
    state.statusHook = async (_, res) => {
      if (++statuses !== 2) return false;
      clock.advance(650);
      res.end(JSON.stringify([{ id: 0, is_processing: true }]));
      return true;
    };
    const call = client.complete('synthetic', { onProgress: pollAfterAdmission(clock) });
    // Sending a response does not mean the client has accepted the delayed poll.
    while (!client.controlEvidence.records.some(r => r.phase === 'active' && r.event === 'busy')) {
      assert.equal(client.state, 'active');
      t.signal.throwIfAborted();
      await setImmediate();
    }
    finish(completionResponse);
    assert.equal((await call).text, 'ok');
    assert.equal(client.state, 'ready');
    assert.equal(statuses, 2);
  });

  scenario('fresh idle response beyond 500ms recovers within the original settlement deadline', async (t, clock) => {
    const abort = new AbortController();
    const { client, state } = await fixture(t, async (_, res) => admit(res),
      { statusTimeoutMs: 1500, settleMs: 1200 });
    let count = 0;
    state.statusHook = async (_, res) => {
      if (++count === 1) return false;
      clock.advance(650);
      res.end(JSON.stringify([{ id: 0, is_processing: false }]));
      return true;
    };
    await assert.rejects(client.complete('synthetic', { signal: abort.signal,
      onProgress: event => { if (event.admitted) abort.abort(); } }), /Local model cancelled/);
    await client.settled();
    assert.equal(client.state, 'ready');
    assert.equal(state.controlSockets.size, 1);
    assert.equal(count, 2);
  });

  scenario('event-loop delay after abort cannot restart the settlement deadline', async (t, clock) => {
    const abort = new AbortController();
    const { client, state } = await fixture(t, async (_, res) => admit(res));
    await assert.rejects(client.complete('synthetic', { signal: abort.signal,
      onProgress: event => { if (event.admitted) { abort.abort(); clock.stall(200); } } }), /Local model cancelled/);
    await client.settled();
    assert.equal(client.state, 'unavailable');
    assert.equal(state.requests.filter(path => path === '/slots').length, 1);
  });

  scenario('pre-abort poll drainage consumes the original settlement window and never becomes its witness', async (t, clock) => {
    const abort = new AbortController();
    const { client, state } = await fixture(t, async (_, res) => admit(res),
      { statusTimeoutMs: 1500, settleMs: 180 });
    const guard = Promise.withResolvers();
    let count = 0, started, held, timer;
    state.statusHook = async (_, response) => {
      if (++count !== 2) return false;
      held = response;
      started = realNow();
      timer = watchdog(() => guard.reject(new Error('poll drainage stalled after abort')), 500);
      abort.abort();
      return true; // Leave the active poll outstanding through the settlement deadline.
    };
    try {
      const cancelled = assert.rejects(client.complete('synthetic', {
        signal: abort.signal, onProgress: pollAfterAdmission(clock),
      }), /Local model cancelled/);
      await Promise.race([cancelled, guard.promise]);
      assert.equal(client.state, 'cancel-pending');
      clock.advance(179);
      assert.ok(!client.controlEvidence.records.some(r => r.event === 'deadline'));
      clock.advance(1);
      assert.ok(client.controlEvidence.records.some(r => r.phase === 'settlement' && r.event === 'deadline'));
      await Promise.race([client.settled(), guard.promise]);
      assert.ok(client.controlEvidence.records.some(r => r.phase === 'settlement' && r.event === 'deadline'));
      assert.equal(client.state, 'unavailable');
      assert.equal(count, 2);
      assert.ok(realNow() - started < 500, 'drain must be bounded by settlement, not the old request timeout');
    } finally {
      cancelWatchdog(timer);
      // Release the deliberately unanswered poll before fixture teardown
      // awaits client.close(), including on a broken deadline assertion.
      held?.destroy();
    }
  });

  scenario('control evidence distinguishes a settlement timeout without retaining response or credential data', async (t, clock) => {
    const abort = new AbortController();
    const { client, state, credentials } = await fixture(t, async (_, res) => admit(res),
      { statusTimeoutMs: 50, settleMs: 180 });
    const outstanding = Promise.withResolvers();
    let count = 0;
    state.statusHook = async () => {
      if (++count === 1) return false;
      outstanding.resolve();
      return true;
    };
    await assert.rejects(client.complete('PRIVATE_PROMPT', { signal: abort.signal,
      onProgress: event => { if (event.admitted) abort.abort(); } }), /Local model cancelled/);
    await outstanding.promise;
    clock.advance(50);
    await client.settled();
    const evidence = client.controlEvidence;
    assert.equal(evidence.state, 'unavailable');
    assert.equal(evidence.overflow, false);
    assert.ok(evidence.records.some(r => r.phase === 'settlement' && r.event === 'timeout'));
    assert.ok(evidence.records.some(r => r.event === 'close'));
    const encoded = JSON.stringify(evidence);
    for (const secret of ['PRIVATE_PROMPT', credentials.apiKey, '/slots', 'authorization']) assert.ok(!encoded.includes(secret));
  });
}
