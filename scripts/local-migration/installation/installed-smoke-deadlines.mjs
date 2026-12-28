import assert from 'node:assert/strict';

// A full copy and seal verification can take over a minute. Each transition
// is allowed once, in order, and never extends the preceding deadline.
const stages = [
  ['staging', 180_000],
  ['functional', 360_000],
  ['replacement', 180_000],
  ['reinstall', 180_000],
];

export function installedSmokeDeadlines(now = () => performance.now()) {
  const records = [];
  let started, signal;

  function remaining(capMs = Infinity, at = now()) {
    const { name, limitMs } = records.at(-1);
    const left = limitMs - (at - started);
    // Synchronous child processes can prevent the timer from firing on time.
    if (left <= 0 || signal.aborted) {
      throw Error(`Installed smoke ${name} deadline exceeded (${limitMs} ms)`);
    }
    return Math.min(capMs, Math.ceil(left));
  }

  function begin(name) {
    const at = now();
    if (records.length) {
      remaining(Infinity, at);
      records.at(-1).elapsedMs = Math.round(at - started);
    }
    const [expected, limitMs] = stages[records.length] ?? [];
    assert.equal(name, expected, 'Unexpected installed smoke stage');
    started = at;
    signal = AbortSignal.timeout(limitMs);
    records.push({ name, limitMs });
  }

  begin('staging');
  return {
    begin,
    get signal() {
      return signal;
    },
    remaining(capMs) {
      return remaining(capMs);
    },
    check() {
      remaining();
    },
    // Never race an in-flight mutation against shutdown or retention.
    async run(operation) {
      remaining();
      const result = await operation();
      remaining();
      return result;
    },
    complete() {
      remaining();
      assert.equal(records.length, stages.length, 'Incomplete installed smoke');
    },
    timings() {
      return [
        ...records.slice(0, -1),
        { ...records.at(-1), elapsedMs: Math.round(now() - started) },
      ];
    },
  };
}
