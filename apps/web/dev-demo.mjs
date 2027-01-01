// Source-only React composition. No legacy dashboard, Nest, OAuth or MCP routes.
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { Server } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { samples } from '../../scripts/hcp/profile-samples.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '../..');

const messages = {
  usage:
    'Usage: pnpm dev:demo [--profile marina|rowan|empty]. Reset requires --profile marina|rowan and --reset-sample.',
  build:
    'Could not load the provider build. Complete contributor setup and run pnpm dev:demo from the repository root.',
  checkout:
    'Cannot verify this checkout. Use a path you own with no symlinks or directories writable by your group or others.',
  busy: 'This checkout is busy. Stop the other demo in its terminal before trying again.',
  incomplete: 'The private directory is incomplete. Preserve it and its journals for investigation.',
  'missing-sample':
    'There is no sample to reset. Start the selected profile without --reset-sample first.',
  cancelled: 'Cancelled. The selected profile is unchanged.',
  timeout: 'Review timed out. Run the command again and respond within five minutes.',
  refused:
    'Cannot verify the private profile. Check for another running demo and preserve the directory and journals for investigation.',
  development:
    'Could not start the development server. Check contributor setup and local loopback access.',
  shutdown: 'Could not confirm shutdown. Check the running process and preserve the private directory.',
};

class StartupError extends Error {
  constructor(reason) {
    super(messages[reason]);
    this.reason = reason;
  }
}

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

function boundary(server, api, render, { requestJson, RequestJsonError, AuthorityError }) {
  return async (req, res) => {
    const refuse = (status) => {
      res.writeHead(status, { 'cache-control': 'no-store' });
      res.end();
    };
    const origin = server.origin;
    if (!origin || !accepted(req, origin)) return refuse(403);
    const action =
      /^\/manage\/app\/(instance|unlock|lock|session|entries|entry|activity|review|reviewCreate|reviewWithdraw|cancel|approve|connections|connection|simulateRequest|reviewAccess|approveAccess|cancelAccess|simulateRead|profiles|reviewProfile|approveProfile|cancelProfile)$/.exec(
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
    const page = /^\/dashboard(?:\/(?:history|permissions|profiles))?(?:\?_rsc=[a-zA-Z0-9_-]+)?$/.test(url);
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
  let options, profiles, management;
  try {
    options = selection();
  } catch {
    throw new StartupError('usage');
  }
  const { sample, reset } = options;
  try {
    profiles = require('../backend/dist/infrastructure/hcp-experiment/app-profiles.js');
    if (profiles.APP_DIRECTORY !== '.cr-dev-demo-v2') throw new StartupError('build');
    management = require('../backend/dist/infrastructure/hcp-experiment/app-management.js');
  } catch {
    throw new StartupError('build');
  }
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
    const ask = async (text) => {
      const timeout = AbortSignal.timeout(300000);
      try {
        return await terminal.question(text + '\n> ', {
          signal: AbortSignal.any([shutdown.signal, timeout]),
        });
      } catch (error) {
        if (timeout.aborted) throw new StartupError('timeout');
        if (shutdown.signal.aborted) throw new StartupError('cancelled');
        throw error;
      }
    };
    try {
      profile = await profiles.openProfile(root, sample, ask, reset);
    } catch (error) {
      if (error instanceof StartupError) throw error;
      throw new StartupError(error instanceof profiles.ProfileStartError ? error.reason : 'refused');
    }
    if (shutdown.signal.aborted) return;
    const api = management.createManagement(profile, Date.now, samples);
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
    server.on('request', boundary(server, api, app.getRequestHandler(), management));
    server.origin = origin;
    function unlock() {
      const file = path.join(root, profiles.APP_DIRECTORY, 'unlock-' + randomUUID() + '.txt');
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
          console.error('Could not issue a new code. Preserve the private directory for investigation.');
          process.exitCode = 1;
          stop();
        }
      }
    });
    await once(shutdown.signal, 'abort');
  } finally {
    try {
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
    } catch {
      throw new StartupError('shutdown');
    }
  }
}
// Next's development file watchers may keep the event loop alive after
// close. Exit only after the listener, store and Next cleanup have settled.
run()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((error) => {
    const reason = error instanceof StartupError ? error.reason : 'development';
    console.error(messages[reason]);
    process.exit(reason === 'cancelled' ? 0 : 1);
  });
