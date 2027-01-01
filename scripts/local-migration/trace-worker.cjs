// The pinned Next collector overrides nft's filesystem callbacks. Reuse
// only stable lookups in the disposable build's frozen pnpm virtual store.
// All app files, generated chunks, links and unresolved paths go to Next.
const { hash } = require('node:crypto');
const { lstat, realpath } = require('node:fs/promises');
const { createRequire, registerHooks } = require('node:module');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function cacheLookups(options, hits) {
  const base = path.resolve(options.base);
  const modules = path.join(base, 'node_modules');
  const virtualStore = path.join(modules, '.pnpm');
  const store = virtualStore + path.sep;
  const metadata = new Map();
  // Validate ancestors before inspecting a child. In particular, pnpm
  // workspace links can point back to generated files outside the store.
  function lookup(file) {
    if (!metadata.has(file)) {
      const parent = path.dirname(file);
      const result = (async () => {
        if (file === base) {
          if (await realpath(base) !== base) return;
        } else if (!(await lookup(parent))?.isDirectory()) return;
        const info = await lstat(file);
        if (info.isDirectory() || info.isFile()) return info;
      })().catch(() => undefined);
      metadata.set(file, result);
    }
    return metadata.get(file);
  }

  function cached(key) {
    const results = new Map();
    // An exact positive belongs only to this collector and this callback.
    // Never promote an ancestor readlink exception into a stat or file read.
    return async file => {
      if (hits && results.has(file)) {
        if (key === 'stat') hits.statHits++;
        else if (key === 'readlink') hits.readlinkHits++;
        else hits.packageHits++;
        return results.get(file);
      }
      // NFT walks up to these same three directories for every dependency.
      // Only reuse the nonlink answer. Root stats and contents can change.
      if (hits && key === 'readlink' && (file === base || file === modules || file === virtualStore)) {
        if (!(await lookup(file))?.isDirectory()) return options.readlink(file);
        results.set(file, null);
        hits.readlinkHits++;
        return null;
      }
      if (typeof file !== 'string' || !file.startsWith(store) || path.resolve(file) !== file ||
          /[\\/]\.(?:next|cache|prisma)(?:[\\/]|$)/.test(file) ||
          (key === 'readFile' && path.basename(file) !== 'package.json')) return options[key](file);
      const info = await lookup(file);
      if (!info || (key === 'readFile' && !info.isFile())) return options[key](file);
      // Only the pinned collector has known stat/readlink semantics. Its
      // callbacks return Stats and null respectively for a proven nonlink.
      if (hits && key === 'stat') { results.set(file, info); hits.statHits++; return info; }
      if (hits && key === 'readlink') { results.set(file, null); hits.readlinkHits++; return null; }
      if (results.has(file)) {
        if (hits) hits.packageHits++;
        return results.get(file);
      }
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

function traceFiles(hits, trace, chunks, options) {
  return trace(chunks, cacheLookups(options, hits));
}

function instrumentCollector(source) {
  if (hash('sha256', source) !== '6c864678ae2bbe463cd5e6a342cd4a5873acd081b6da41a035f381ef2ff376f3') {
    throw new Error('Review Next collector callbacks before changing the pinned build');
  }
  return source
    .replace('async function collectBuildTraces({', 'async function collectBuildTraces({ ciTraceHits,')
    .replace('(0, _nft.nodeFileTrace)(chunksToTrace, {',
      () => 'require(' + JSON.stringify(__filename) + ').traceFiles(ciTraceHits, _nft.nodeFileTrace, chunksToTrace, {');
}

// This module is the dedicated worker entry point. Do not preload hooks in
// the environment, the compiler, the dev server or any application process.
async function collectBuildTraces(options) {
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
  const ciTraceHits = { statHits: 0, readlinkHits: 0, packageHits: 0 };
  await collector.collectBuildTraces({ ...options, ciTraceHits });
  return ciTraceHits;
}

module.exports = { collectBuildTraces, cacheLookups, traceFiles, instrumentCollector };
