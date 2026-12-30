// Worker exit proves publication of the stop flag. Atomics.waitAsync delivers
// the parent's abort separately. A direct revoke must still abort synchronously.
exports.observeRevocation = async function observeRevocation(signal, result, workerStop) {
  if (workerStop !== undefined && Atomics.load(new Int32Array(workerStop), 0) !== 1) {
    throw new Error('Worker exited without publishing the stop flag');
  }
  let timer, onAbort;
  const abort = workerStop === undefined || signal.aborted ? signal.aborted :
    new Promise(resolve => {
      onAbort = () => resolve(signal.aborted);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  try {
    const [aborted, cancelled] = await Promise.race([
      Promise.all([abort, result]),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Model revocation deadline exceeded')), 1500);
      }),
    ]);
    return { aborted, cancelled };
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
};
