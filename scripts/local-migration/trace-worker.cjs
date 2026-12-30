// The pinned Next collector overrides nft's filesystem callbacks. Reuse
// only stable lookups in the disposable build's frozen pnpm virtual store.
// All app files, generated chunks, links and unresolved paths go to Next.
const { hash } = require('node:crypto');
const { lstat } = require('node:fs/promises');
const { createRequire, registerHooks } = require('node:module');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function cacheLookups(options) {
  const base = path.resolve(options.base);
  const store = path.join(base, 'node_modules', '.pnpm') + path.sep;
  const kinds = new Map();
  // Validate ancestors before inspecting a child. In particular, pnpm
  // workspace links can point back to generated files outside the store.
  function kind(file) {
    if (file === base) return 'directory';
    if (!kinds.has(file)) {
      const parent = path.dirname(file);
      const result = Promise.resolve(kind(parent)).then(async type => {
        if (type !== 'directory') return;
        const info = await lstat(file);
        if (info.isDirectory()) return 'directory';
        if (info.isFile()) return 'file';
      }).catch(() => undefined);
      kinds.set(file, result);
    }
    return kinds.get(file);
  }

  function cached(key) {
    const results = new Map();
    return async file => {
      if (typeof file !== 'string' || !file.startsWith(store) || path.normalize(file) !== file ||
          file.includes('/.next/') || file.includes('/.cache/') || file.includes('/.prisma/') ||
          (key === 'readFile' && path.basename(file) !== 'package.json')) return options[key](file);
      if (results.has(file)) return results.get(file);
      const type = await kind(file);
      if (!type || (key === 'readFile' && type !== 'file')) return options[key](file);
      if (results.has(file)) return results.get(file);
      const pending = options[key](file);
      results.set(file, pending);
      try {
        const value = await pending;
        // A regular file or directory is known not to be a link. Next
        // represents that answer as null. Do not keep other miss sentinels.
        if (key !== 'readlink' && !value) results.delete(file);
        return value;
      } catch (error) {
        results.delete(file);
        throw error;
      }
    };
  }
  return { ...options, stat: cached('stat'), readlink: cached('readlink'), readFile: cached('readFile') };
}

function traceFiles(trace, chunks, options) {
  return trace(chunks, cacheLookups(options));
}

function instrumentCollector(source) {
  if (hash('sha256', source) !== '6c864678ae2bbe463cd5e6a342cd4a5873acd081b6da41a035f381ef2ff376f3') {
    throw new Error('Review Next collector callbacks before changing the pinned build');
  }
  return source.replace('(0, _nft.nodeFileTrace)(chunksToTrace, {',
    () => 'require(' + JSON.stringify(__filename) + ').traceFiles(_nft.nodeFileTrace, chunksToTrace, {');
}

// This module is the dedicated worker entry point. Do not preload hooks in
// the environment, the compiler, the dev server or any application process.
function collectBuildTraces(options) {
  const web = createRequire(path.resolve(__dirname, '../../apps/web/package.json'));
  const file = web.resolve('next/dist/build/collect-build-traces');
  const target = pathToFileURL(file).href;
  let loaded = false;
  const hook = registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (url !== target) return result;
      const source = instrumentCollector(Buffer.from(result.source).toString('utf8'));
      loaded = true;
      return { ...result, source };
    },
  });
  let collector;
  try { collector = web(file); }
  finally { hook.deregister(); }
  if (!loaded) throw new Error('Expected pinned Next trace collector');
  return collector.collectBuildTraces(options);
}

module.exports = { collectBuildTraces, cacheLookups, traceFiles, instrumentCollector };
