import { hash } from 'node:crypto';
import { createRequire, registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { traceCacheFields } from './build-diagnostics.mjs';

export function webBuildEnvironment(env, disposable) {
  const result = { ...env };
  delete result.CR_CI_WEBPACK_CACHE;
  if (disposable) result.CR_CI_WEBPACK_CACHE = 'memory';
  return result;
}

// Next 15.5.7 leaves a parallel tracing worker until process exit. Await the
// same shutdown used for its other workers, including on trace failure.
// A workspace patch would leak the source path into pnpm deploy metadata.
export function withTraceShutdown(source, reuse = false) {
  const call = 'buildTracesPromise = buildTraceWorker.collectBuildTraces(';
  const start = source.indexOf(call);
  const end = source.indexOf('}).catch((err)=>{', start);
  if (start < 0 || source.lastIndexOf(call) !== start || end < 0 ||
      hash('sha256', source) !== '326e61e25cd3db708a31abc4e4d1f51a249c4a5b3ead7aceffdd2f332565341c') {
    throw new Error('Review the Next tracing worker lifecycle before changing the pinned build');
  }
  // The worker runs alongside other build phases. Measure both its full
  // lifetime through shutdown and the wait on the build's critical path.
  const shutdown = ".finally(()=>nextBuildSpan.traceChild('ci-trace-shutdown').traceAsyncFn(()=>buildTraceWorker.end())))";
  // Next ignores the worker return value. Attach only the fixed counters to
  // this collection span and always preserve the worker shutdown and rejection.
  const counts = reuse ? `.then(hits=>{
    try {
      for (const key of ${JSON.stringify(traceCacheFields)}) span.setAttribute(key, String(hits[key]));
    } catch { /* Optional diagnostics. */ }
  })` : '';
  const fixed = (source.slice(0, end + 2) + counts + shutdown + source.slice(end + 2))
    .replace(call, `buildTracesPromise = nextBuildSpan.traceChild('ci-trace-collection').traceAsyncFn((${reuse ? 'span' : ''})=>buildTraceWorker.collectBuildTraces(`)
    .replace('await buildTracesPromise;', "await nextBuildSpan.traceChild('ci-trace-wait').traceAsyncFn(()=>buildTracesPromise);");
  if (!reuse) return fixed;
  const worker = fileURLToPath(new URL('./trace-worker.cjs', import.meta.url));
  return fixed.replace("require.resolve('./collect-build-traces')", () => JSON.stringify(worker));
}

if (import.meta.main) {
  const web = createRequire(new URL('../../apps/web/package.json', import.meta.url));
  const cli = web.resolve('next/dist/bin/next');
  const build = pathToFileURL(web.resolve('next/dist/build')).href;
  // The CLI loads the compiler asynchronously. Refuse success if an upgrade
  // changed the entry point and our hook never ran.
  const missing = code => {
    if (code === 0) {
      console.error('Next build did not load the expected tracing worker lifecycle fix');
      process.exitCode = 1;
    }
  };
  process.once('exit', missing);
  const hook = registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (url !== build) return result;
      const reuse = ['1', 'true'].includes(process.env.CI) && process.env.NODE_ENV === 'production' &&
        process.env.CR_CI_WEBPACK_CACHE === 'memory';
      const source = withTraceShutdown(Buffer.from(result.source).toString('utf8'), reuse);
      hook.deregister();
      process.off('exit', missing);
      return { ...result, source };
    },
  });
  // Invoke the real CLI in this process. No loader options reach child processes.
  process.argv.splice(1, 1, cli, 'build');
  web(cli);
}
