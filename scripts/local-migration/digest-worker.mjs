// Observability must not change worker success or interrupt sibling cleanup.
export function recordWorkerTime(record, name, elapsedMs) {
  try { record?.(name, elapsedMs); }
  catch { /* Optional diagnostics. */ }
}

// Cleanup must never race a worker that still has files open. A message alone
// is insufficient, including if cancellation arrives between message and exit.
export function waitForWorkerResult(worker, label, valid, signal) {
  return new Promise((resolve, reject) => {
    let result, failure, received = false;
    const stop = () => { void worker.terminate(); };
    worker.on("message", (value) => {
      if (received || !valid(value)) failure ??= new Error(`invalid ${label}`);
      received = true;
      result = value;
    });
    worker.on("messageerror", (error) => { failure ??= error ?? new Error(`invalid ${label}`); });
    worker.once("error", (error) => { failure ??= error; });
    worker.once("exit", (code) => {
      signal?.removeEventListener("abort", stop);
      if (signal?.aborted) reject(signal.reason ?? new Error(`${label} aborted`));
      else if (failure) reject(failure);
      else if (code !== 0 || !received) reject(new Error(`worker failed to produce a ${label}`));
      else resolve(result);
    });
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, { once: true });
  });
}

export function isDigest(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

export function waitForDigest(worker, label, signal) {
  return waitForWorkerResult(worker, label + " digest", isDigest, signal);
}
