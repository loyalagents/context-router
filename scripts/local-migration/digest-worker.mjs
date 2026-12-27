// Cleanup must never race a worker that still has files open. A message alone
// is insufficient, including if cancellation arrives between message and exit.
export function waitForDigest(worker, label, signal) {
  return new Promise((resolve, reject) => {
    let digest, failure;
    const stop = () => { void worker.terminate(); };
    worker.on("message", (value) => {
      if (digest !== undefined || typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) {
        failure = new Error(`invalid ${label} digest`);
      }
      digest = value;
    });
    worker.once("error", (error) => { failure = error; });
    worker.once("exit", (code) => {
      signal?.removeEventListener("abort", stop);
      if (signal?.aborted) reject(signal.reason ?? new Error(`${label} hashing aborted`));
      else if (failure) reject(failure);
      else if (code !== 0 || !digest) reject(new Error(`worker failed to produce a ${label} digest`));
      else resolve(digest);
    });
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, { once: true });
  });
}
