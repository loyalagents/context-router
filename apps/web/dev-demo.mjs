// Source-only React composition. No legacy dashboard, Nest, OAuth or MCP routes.
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { Server } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { samples } from '../desktop/src/profiles/samples.mjs';

const require = createRequire(import.meta.url);
const { openProfile } = require('../backend/dist/infrastructure/hcp-experiment/app-profiles.js');
const {
  createManagement,
  requestJson,
  RequestJsonError,
  AuthorityError,
} = require('../backend/dist/infrastructure/hcp-experiment/app-management.js');
const root = path.resolve(import.meta.dirname, '../..');

function selection() {
  const { values, tokens } = parseArgs({
    options: { profile: { type: 'string' }, 'reset-sample': { type: 'boolean' } },
    tokens: true,
  });
  const sample = [...samples, { id: 'empty', label: 'Empty' }].find(
    (s) => s.id === (values.profile ?? 'marina'),
  );
  if (
    !sample ||
    tokens.length !== Object.keys(values).length ||
    (values['reset-sample'] && (!values.profile || sample.id === 'empty'))
  )
    throw new Error('usage');
  return { sample, reset: values['reset-sample'] };
}

function accepted(req, origin) {
  const seen = new Set();
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const key = req.rawHeaders[i].toLowerCase();
    if (
      seen.has(key) ||
      key === 'forwarded' ||
      key.startsWith('x-forwarded-') ||
      key === 'authorization' ||
      key === 'proxy-authorization'
    )
      return false;
    seen.add(key);
  }
  return (
    req.headers.host === origin.slice('http://'.length) &&
    (!seen.has('origin') || req.headers.origin === origin) &&
    (!seen.has('sec-fetch-site') || ['none', 'same-origin'].includes(req.headers['sec-fetch-site']))
  );
}

// Next adds its own upgrade listener when it serves the first page. Filter
// upgrades before *any* listener runs and reap upgraded sockets on shutdown.
class DevelopmentServer extends Server {
  origin = '';
  sockets = new Set();
  emit(event, ...args) {
    if (event === 'upgrade' || event === 'connect') {
      const [req, socket] = args;
      if (
        event === 'connect' ||
        !this.origin ||
        req.method !== 'GET' ||
        req.url !== '/_next/webpack-hmr' ||
        req.headers.origin !== this.origin ||
        !accepted(req, this.origin) ||
        req.headers.upgrade?.toLowerCase() !== 'websocket'
      ) {
        socket.destroy();
        return true;
      }
    }
    return super.emit(event, ...args);
  }
}

function boundary(server, api, render) {
  return async (req, res) => {
    const refuse = (status) => {
      res.writeHead(status, { 'cache-control': 'no-store' });
      res.end();
    };
    const origin = server.origin;
    if (!origin || !accepted(req, origin)) return refuse(403);
    const action =
      /^\/manage\/app\/(instance|unlock|lock|session|entries|entry|activity|review|cancel|approve)$/.exec(
        req.url,
      )?.[1];
    if (action) {
      if (req.method !== 'POST' || req.headers.origin !== origin || req.headers.cookie !== undefined)
        return refuse(403);
      try {
        const body = await requestJson(req);
        if (server.origin !== origin || res.destroyed) return refuse(403);
        return api.handle(
          action,
          body,
          req.headers['x-cr-session'],
          req.headers['x-cr-csrf'],
          (bytes) => {
            res.writeHead(200, {
              'content-type': 'application/json',
              'x-content-type-options': 'nosniff',
              'cache-control': 'no-store',
            });
            res.end(bytes);
          },
        );
      } catch (error) {
        if (res.headersSent) return res.destroy();
        if (error instanceof RequestJsonError) return refuse(400);
        if (error instanceof AuthorityError)
          return refuse(error.kind === 'unauthenticated' ? 401 : error.kind === 'invalid' ? 422 : 409);
        return refuse(503);
      }
    }
    if (
      req.method !== 'GET' ||
      req.headers['x-cr-session'] !== undefined ||
      req.headers['x-cr-csrf'] !== undefined
    )
      return refuse(404);
    const url = req.url;
    const page = /^\/dashboard(?:\/history)?(?:\?_rsc=[a-zA-Z0-9_-]+)?$/.test(url);
    const asset =
      /^\/_next\/static\/(?:[a-zA-Z0-9_@.-]+\/)*[a-zA-Z0-9_@.-]+(?:\?[a-zA-Z0-9_=&.-]*)?$/.test(url) &&
      !url.includes('..');
    if (!page && !asset) return refuse(404);
    if (
      req.headers['x-middleware-subrequest'] ||
      req.headers['next-action'] ||
      req.headers['x-nextjs-data']
    )
      return refuse(403);
    delete req.headers.cookie;
    res.setHeader('referrer-policy', 'same-origin');
    res.setHeader(
      'content-security-policy',
      "default-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' " +
        origin.replace('http:', 'ws:') +
        "; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; worker-src 'none'",
    );
    try {
      await render(req, res);
    } catch {
      if (res.headersSent) res.destroy();
      else refuse(500);
    }
  };
}

async function run() {
  const { sample, reset } = selection();
  process.umask(0o077);
  process.env.NODE_ENV = 'development';
  process.env.NEXT_TELEMETRY_DISABLED = '1';
  // Next's dev hot reloader checks npm for upgrades even with telemetry off.
  globalThis.fetch = async () => {
    throw new Error('Offline development');
  };
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
  terminal.on('SIGINT', stop);
  terminal.on('close', stop);
  let profile, app, server;
  try {
    const ask = (text) =>
      terminal.question(text + '\n> ', {
        signal: AbortSignal.any([shutdown.signal, AbortSignal.timeout(300000)]),
      });
    profile = await openProfile(root, sample, ask, reset);
    if (shutdown.signal.aborted) return;
    const api = createManagement(profile);
    server = new DevelopmentServer({
      headersTimeout: 10000,
      requestTimeout: 15000,
      connectionsCheckingInterval: 1000,
    });
    server.maxHeadersCount = 0;
    server.maxConnections = 64;
    server.on('connection', (socket) => {
      server.sockets.add(socket);
      socket.once('close', () => server.sockets.delete(socket));
    });
    server.on('connect', () => {});
    server.on('upgrade', () => {});
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = server.address().port;
    const origin = 'http://127.0.0.1:' + port;
    const next = require('next');
    app = next({
      dev: true,
      dir: path.join(import.meta.dirname, 'contributor'),
      hostname: '127.0.0.1',
      port,
    });
    await app.prepare();
    if (shutdown.signal.aborted) return;
    server.on('request', boundary(server, api, app.getRequestHandler()));
    server.origin = origin;
    function unlock() {
      const file = path.join(root, '.cr-dev-demo', 'unlock-' + randomUUID() + '.txt');
      writeFileSync(file, api.issue() + '\n', { flag: 'wx', mode: 0o600 });
      console.log('Open ' + origin + '/dashboard\nUnlock file: ' + file);
    }
    console.log(
      sample.label +
        ' · Synthetic data only. Copy the code from the private file within five minutes. Type unlock for another code. Ctrl-C stops the app.',
    );
    unlock();
    terminal.on('line', (line) => {
      if (line === 'unlock' && !shutdown.signal.aborted) {
        try {
          unlock();
        } catch {
          process.exitCode = 1;
          stop();
        }
      }
    });
    await once(shutdown.signal, 'abort');
  } finally {
    terminal.close();
    let stopped;
    if (server) {
      server.origin = '';
      stopped = once(server, 'close');
      server.close();
      for (const socket of server.sockets) socket.destroy();
    }
    try {
      profile?.close();
    } finally {
      await Promise.all([stopped, app?.close()]);
    }
  }
}
// Next's development file watchers may keep the event loop alive after
// close. Exit only after the listener, store and Next cleanup have settled.
run()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch(() => {
    console.error(
      'Could not open the synthetic app. Use --profile marina|rowan|empty. Reset needs --profile marina|rowan and --reset-sample. Check the current owner and preserve the private directory.',
    );
    process.exit(1);
  });
