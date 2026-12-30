import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import test from 'node:test';
import { observeRevocation } from './fixtures/model-revocation.cjs';

function workerStop(value = 1) {
  const stop = new Int32Array(new SharedArrayBuffer(4));
  Atomics.store(stop, 0, value);
  return stop.buffer;
}

test('worker exit can precede the parent abort notification or cancellation', async () => {
  for (const abortFirst of [false, true]) {
    const controller = new AbortController();
    const result = Promise.withResolvers();
    const observed = observeRevocation(controller.signal, result.promise, workerStop());
    let settled = false;
    observed.then(() => { settled = true; });
    const abort = () => controller.abort();
    const cancel = () => result.resolve(true);
    (abortFirst ? abort : cancel)();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false);
    (abortFirst ? cancel : abort)();
    assert.deepEqual(await observed, { aborted: true, cancelled: true });
  }
});

test('worker stop must already be published at exit and direct revocation stays synchronous', async () => {
  const controller = new AbortController();
  const direct = observeRevocation(controller.signal, Promise.resolve(true));
  controller.abort();
  assert.deepEqual(await direct, { aborted: false, cancelled: true });
  await assert.rejects(observeRevocation(controller.signal, Promise.resolve(true), workerStop(0)), /stop flag/);
  assert.deepEqual(await observeRevocation(controller.signal, Promise.resolve(false), workerStop()),
    { aborted: true, cancelled: false });
});

test('a missing abort or cancellation fails within the original shared deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const missing of ['abort', 'cancel']) {
    const controller = new AbortController();
    const result = Promise.withResolvers();
    const observed = observeRevocation(controller.signal, result.promise, workerStop());
    t.mock.timers.tick(1499);
    if (missing === 'abort') result.resolve(true);
    else controller.abort();
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(1);
    await assert.rejects(observed, /revocation deadline/);
    assert.deepEqual(getEventListeners(controller.signal, 'abort'), []);
  }
});
