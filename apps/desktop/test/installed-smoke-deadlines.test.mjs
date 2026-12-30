import assert from 'node:assert/strict';
import test from 'node:test';
import { installedSmokeDeadlines } from '../../../scripts/local-migration/installation/installed-smoke-deadlines.mjs';

function fixture() {
  let elapsed = 0;
  const deadlines = installedSmokeDeadlines(() => elapsed);
  return {
    deadlines,
    tick: (ms) => {
      elapsed += ms;
    },
  };
}

test('slow functional checks and replacement leave the entire reinstall budget', () => {
  const { deadlines, tick } = fixture();
  tick(56_000);
  deadlines.begin('functional');
  const functional = deadlines.signal;
  tick(299_254);
  deadlines.begin('replacement');
  assert.notEqual(deadlines.signal, functional);
  tick(92_138);
  deadlines.begin('reinstall');
  assert.equal(deadlines.remaining(), 180_000);
  tick(61_431);
  deadlines.complete();
  assert.deepEqual(deadlines.timings(), [
    { name: 'staging', limitMs: 180_000, elapsedMs: 56_000 },
    { name: 'functional', limitMs: 360_000, elapsedMs: 299_254 },
    { name: 'replacement', limitMs: 180_000, elapsedMs: 92_138 },
    { name: 'reinstall', limitMs: 180_000, elapsedMs: 61_431 },
  ]);
});

test('no reset, skip or late transition can grant a new budget', () => {
  const { deadlines, tick } = fixture();
  assert.throws(() => deadlines.begin('replacement'));
  assert.throws(() => deadlines.complete());
  tick(179_999);
  assert.throws(() => deadlines.begin('staging'));
  assert.equal(deadlines.remaining(), 1);
  tick(1);
  assert.throws(() => deadlines.begin('functional'), /staging deadline/);
  assert.equal(deadlines.timings().length, 1);
});

test('only the active abort signal can end the current stage', (t) => {
  const timers = [];
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    const controller = new AbortController();
    timers.push({ controller, ms });
    return controller.signal;
  });
  const { deadlines } = fixture();
  deadlines.begin('functional');
  timers[0].controller.abort();
  assert.equal(deadlines.remaining(), 360_000);
  assert.deepEqual(
    timers.map(({ ms }) => ms),
    [180_000, 360_000],
  );
  timers[1].controller.abort();
  assert.throws(() => deadlines.begin('replacement'), /functional deadline/);
});

test('short operation caps still apply and synchronous work cannot outlive a stage unnoticed', () => {
  const { deadlines, tick } = fixture();
  deadlines.begin('functional');
  assert.equal(deadlines.remaining(20_000), 20_000);
  tick(359_999.5);
  assert.equal(deadlines.remaining(20_000), 1);
  tick(1);
  // No event loop turn for an abort timer during a synchronous command.
  assert.equal(deadlines.signal.aborted, false);
  assert.throws(() => deadlines.check(), /functional deadline/);
  assert.throws(() => deadlines.begin('replacement'), /functional deadline/);
});

test('a late copy settles before failure and no follow-up mutation starts', async () => {
  const { deadlines, tick } = fixture();
  deadlines.begin('functional');
  deadlines.begin('replacement');
  const copy = Promise.withResolvers();
  const events = [];
  const pending = deadlines
    .run(async () => {
      await copy.promise;
      events.push('copy settled');
    })
    .catch((error) => {
      events.push('failed');
      throw error;
    });
  tick(180_001);
  await Promise.resolve();
  assert.deepEqual(events, []);
  copy.resolve();
  await assert.rejects(pending, /replacement deadline/);
  await assert.rejects(
    deadlines.run(() => events.push('remove')),
    /replacement deadline/,
  );
  assert.deepEqual(events, ['copy settled', 'failed']);
});

test('a buffered event or late shutdown cannot make a timed-out reinstall pass', async () => {
  const { deadlines, tick } = fixture();
  deadlines.begin('functional');
  deadlines.begin('replacement');
  deadlines.begin('reinstall');
  const event = deadlines.run(() => Promise.resolve('ready'));
  tick(180_000);
  await assert.rejects(event, /reinstall deadline/);
  assert.throws(() => deadlines.complete(), /reinstall deadline/);
});

for (const [name, limit] of [
  ['browser', 10_000],
  ['guardian', 125_000],
]) {
  test(`${name} readiness respects its own limit even on a delayed wake`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    for (const late of [false, true]) {
      const { deadlines, tick } = fixture();
      deadlines.begin('functional');
      let ready;
      const result = deadlines.waitFor(limit, name, () => ready);
      tick(late ? limit : limit - 1);
      ready = 'ready';
      t.mock.timers.tick(20);
      if (late) await assert.rejects(result, new RegExp(name + ' deadline'));
      else assert.equal(await result, 'ready');
    }
  });
}

test('the stage can expire before a readiness limit', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { deadlines, tick } = fixture();
  deadlines.begin('functional');
  tick(359_990);
  let ready;
  const result = deadlines.waitFor(10_000, 'browser', () => ready);
  tick(10);
  ready = 'ready';
  t.mock.timers.tick(20);
  await assert.rejects(result, /functional deadline/);
});

test('a failing operation preserves its own error and stage timing', async () => {
  const { deadlines, tick } = fixture();
  const failure = Error('artifact mismatch');
  await assert.rejects(
    deadlines.run(async () => {
      tick(185_000);
      throw failure;
    }),
    (error) => error === failure,
  );
  assert.deepEqual(deadlines.timings(), [
    { name: 'staging', limitMs: 180_000, elapsedMs: 185_000 },
  ]);
});
