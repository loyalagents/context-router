import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fixture as modelFixture } from '../local-model/fixtures/session-fixture.mjs';
const require = createRequire(import.meta.url);
require('reflect-metadata');

test('temporary sensitive access is unavailable in ordinary local mode and remains behind UI authentication', async t => {
  const f = await fixture(t);
  const route = '/api/local/mcp/sensitive-access/status';
  assert.equal((await f.request(route)).status, 401);
  const { token } = await f.unlock();
  const result = await f.request(route, { token, body: { id: 'b'.repeat(22) } });
  assert.equal(result.status, 200); assert.equal(JSON.parse(result.text).available, false);
  assert.notEqual((await f.request('/api/local/mcp/sensitive-access/start', { token, body: { revision: 'a'.repeat(32) } })).status, 200);
});
const {
  createLocalUiApplication,
} = require('../../dist/bootstrap/local-ui.js');
const {
  SqliteDatabase,
} = require('../../dist/infrastructure/storage/sqlite/sqlite-database.js');
const {
  SqliteMcpCredentials,
} = require('../../dist/infrastructure/storage/sqlite/sqlite-mcp-credentials.js');

async function fixture(t, options = {}) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'cr-ui-http-')),
  );
  fs.chmodSync(root, 0o700);
  const configuration = {
    kind: 'sqlite',
    databaseRoot: path.join(root, 'data'),
    stateRoot: path.join(root, 'identity'),
  };
  const initialized = spawnSync(
    process.execPath,
    [path.resolve('dist/local-identity.js'), 'initialize'],
    {
      env: {
        LOCAL_DATABASE_ROOT: configuration.databaseRoot,
        LOCAL_IDENTITY_STATE_ROOT: configuration.stateRoot,
      },
      encoding: 'utf8',
      timeout: 10000,
    },
  );
  assert.equal(initialized.status, 0, initialized.stderr);
  const identity = JSON.parse(
    fs.readFileSync(path.join(configuration.stateRoot, 'identity.json')),
  );
  const db = SqliteDatabase.open({
    databaseRoot: configuration.databaseRoot,
    identityRoot: configuration.stateRoot,
  });
  const credentials = new SqliteMcpCredentials(db, identity.principalId);
  credentials.upgrade();
  if (!options.empty) credentials.provision('synthetic-client', path.join(root, 'mcp.token'));
  const mcpToken = options.empty ? undefined : fs.readFileSync(path.join(root, 'mcp.token'), 'utf8').trim();
  const exports = path.join(root, 'exports');
  fs.mkdirSync(exports, { mode: 0o700 });
  let runtime;
  t.after(async () => {
    await runtime?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const { healthFixture = false, empty, ...applicationOptions } = options;
  const admission = require('../../dist/infrastructure/managed/managed-admission.js');
  const originalApplication = admission.managedApplication, originalCapability = admission.managedCapability;
  let demoSensitive;
  if (healthFixture) {
    // Native admission alone is simulated. Identity, policy, HTTP, sessions and MCP are real.
    const cap = { mode: 'demo', role: 'application', storeId: 'b'.repeat(32), installationId: 'a'.repeat(32), generation: 'c'.repeat(32) };
    admission.managedApplication = () => true; admission.managedCapability = () => cap;
    demoSensitive = { principalId: identity.principalId, storeId: cap.storeId, installationId: cap.installationId };
  }
  try { runtime = await createLocalUiApplication(configuration, {
    port: 0,
    mcpPort: 0,
    exportRoot: exports,
    webHandler: async (req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end('<main>Inert synthetic shell</main>');
    },
    demoSensitive, ...applicationOptions,
  }); } finally { admission.managedApplication = originalApplication; admission.managedCapability = originalCapability; }
  const origin = `http://127.0.0.1:${runtime.port}`;
  async function request(
    route,
    {
      method = 'POST',
      token,
      body = {},
      headers = {},
      port = runtime.port,
      rawBody,
      chunked = false,
    } = {},
  ) {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: route,
          method,
          headers: {
            origin,
            'content-type': 'application/json',
            'x-context-router-ui': '1',
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...headers,
          },
        },
        (res) => {
          let text = '';
          res.on('data', (chunk) => {
            text += chunk;
          });
          res.on('end', () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              text,
              json: () => JSON.parse(text),
            }),
          );
        },
      );
      req.on('error', reject);
      const payload =
        method === 'GET' ? undefined : (rawBody ?? JSON.stringify(body));
      if (chunked && payload !== undefined) {
        // write(), rather than end(payload), deliberately omits Content-Length.
        req.write(payload);
        req.end();
      } else req.end(payload);
    });
  }
  async function unlock() {
    const delivery = runtime.issueUnlock();
    const bootstrap = fs.readFileSync(delivery.path, 'utf8').trim();
    const result = await request('/api/local/unlock', { body: { bootstrap } });
    assert.equal(result.status, 200, result.text);
    return { token: result.json().token, bootstrap };
  }
  return {
    root,
    configuration,
    runtime,
    origin,
    identity,
    mcpToken,
    request,
    unlock,
  };
}
const me = { query: '{ me { userId } }' };

test('sensitive UI allowance changes real same-session MCP reads, summaries and End without persisting authority', async t => {
  const f = await fixture(t, { healthFixture: true }), { token } = await f.unlock();
  const store = f.runtime.credentials, id = store.authenticate(f.mcpToken).id;
  // Use the real writer credential to create values through MCP.
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const client = new Client({ name: 'synthetic-health', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${f.runtime.mcpPort}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${f.mcpToken}` } } }));
  t.after(() => client.close());
  store.permissions(id, { capabilities: ['preferences:write', 'preferences:define'], targets: ['*'], allowSensitive: true });
  for (const [slug, sensitive] of [['health.demo001.routine', false], ['health.demo001.private', true], ['home.demo001.private', true], ['finance.demo001.private', true]]) {
    assert.ok(!(await client.callTool({ name: 'mutatePreferences', arguments: { operation: 'CREATE_DEFINITION', definition: { slug, description: 'Synthetic health test', valueType: 'STRING', scope: 'GLOBAL', isSensitive: sensitive } } })).isError);
    assert.ok(!(await client.callTool({ name: 'mutatePreferences', arguments: { operation: 'SET_PREFERENCE', preference: { slug, value: JSON.stringify(slug + '-canary') } } })).isError);
  }
  const policy = { capabilities: ['preferences:write', 'preferences:define'], targets: ['health.demo001.*', 'home.demo001.*'], allowSensitive: false };
  store.permissions(id, policy);
  const call = async (route, body = {}) => {
    const response = await f.request('/api/local/mcp/' + route, { token, body: route.startsWith('sensitive-access/') ? { id, ...body } : body }); assert.equal(response.status, 200, response.text); return response.json();
  };
  const search = async () => (await client.callTool({ name: 'searchPreferences', arguments: {} })).structuredContent;
  assert.equal((await search()).active.count, 1);
  const before = await call('sensitive-access/status');
  for (const headers of [{ origin: 'http://attacker.invalid' }, { 'x-context-router-ui': '0' }])
    assert.notEqual((await f.request('/api/local/mcp/sensitive-access/start', { token, body: { id, revision: before.revision }, headers })).status, 200);
  assert.notEqual((await f.request('/api/local/mcp/sensitive-access/start', { token, body: { id, revision: before.revision, duration: 1 } })).status, 200);
  const active = await call('sensitive-access/start', { revision: before.revision });
  assert.equal(active.state, 'active'); assert.equal((await search()).active.count, 3);
  const inspected = await call('inspect', { id, targets: ['health.demo001.private'] });
  assert.equal(inspected.effective[0].read, true); assert.deepEqual(inspected.client.policy, policy);
  assert.equal(inspected.summary.counts.write, 1); // Saved summary stays saved.
  const effectiveSummary = (await call('list')).items.find(row => row.id === id).summary;
  assert.equal(effectiveSummary.counts.read, 2); assert.equal(effectiveSummary.counts.write, 1);
  assert.deepEqual(store.authenticate(f.mcpToken).policy, policy);
  assert.equal((await client.callTool({ name: 'mutatePreferences', arguments: { operation: 'SET_PREFERENCE', preference: { slug: 'health.demo001.private', value: '"denied"' } } })).isError, true);
  // IDs come from owner inspection; no mutation can use the temporary read allowance.
  const catalog = store.editorSnapshot(id).catalog;
  const secret = catalog.find(row => row.slug === 'health.demo001.private');
  for (const [operation, payload] of [
    ['SUGGEST_PREFERENCE', {preference:{slug:secret.slug,value:'"denied"',confidence:0.9}}],
    ['CREATE_DEFINITION', {definition:{slug:'health.demo001.new',description:'Denied',scope:'GLOBAL',valueType:'STRING',isSensitive:true}}],
    ['UPDATE_DEFINITION', {definition:{id:secret.id,isSensitive:false}}],
    ['UPDATE_DEFINITION', {definition:{id:catalog.find(row=>row.slug==='health.demo001.routine').id,isSensitive:true}}],
    ['ARCHIVE_DEFINITION', {definition:{id:secret.id}}],
    ['DELETE_PREFERENCE', {preference:{id:(await search()).active.preferences.find(row=>row.slug===secret.slug).id}}],
  ]) assert.equal((await client.callTool({name:'mutatePreferences',arguments:{operation,...payload}})).isError, true, operation);
  assert.notEqual((await client.callTool({name:'mutatePreferences',arguments:{operation:'SET_PREFERENCE',preference:{slug:'health.demo001.routine',value:'"standard stays writable"'}}})).isError, true);
  const changes = await call('changes');
  assert.equal(changes.items.length, 1); assert.equal(changes.items[0].action, 'temporary-sensitive-start');
  assert.equal(changes.items[0].clientKey, `local:${id}`); assert.equal(changes.items[0].expiresAt, active.expiresAt);
  await call('sensitive-access/start', {revision: before.revision});
  assert.equal((await call('changes')).items.length, 1);
  const ended = await call('sensitive-access/end', { allowanceId: active.allowanceId });
  assert.equal(ended.state, 'blocked');
  assert.equal((await call('changes')).items[0].action, 'temporary-sensitive-end'); assert.equal((await search()).active.count, 1);
  assert.notEqual((await f.request('/api/local/mcp/sensitive-access/start', { token, body: { id, revision: before.revision } })).status, 200);
  await call('sensitive-access/start', { revision: ended.revision });
  const saved = await call('inspect', { id });
  const body = { id, generation: saved.client.generation, revision: saved.revision, catalogRevision: saved.catalogRevision, policy, edits: [] };
  const preview = await call('preview', body);
  await call('save', { ...body, previewKey: preview.previewKey });
  assert.equal((await call('sensitive-access/status')).state, 'blocked');
  assert.equal((await search()).active.count, 1);
  for (const body of [{}, {id:'invalid'}, {id:'z'.repeat(22)}, {id,temporarySensitiveRead:true}])
    assert.notEqual((await f.request('/api/local/mcp/sensitive-access/status', {token,body})).status, 200);
  assert.notEqual((await f.request('/api/local/mcp/health-access/start', {token,body:{revision:ended.revision}})).status, 200);
  // An archived sensitive value under a now-Standard slug stays protected from deletion.
  store.permissions(id, {...policy, allowSensitive:true});
  const mutation = async (operation, payload) => client.callTool({name:'mutatePreferences',arguments:{operation,...payload}});
  const archivedSlug = 'health.demo001.archived';
  const created = await mutation('CREATE_DEFINITION', {definition:{slug:archivedSlug,description:'Archived fixture',scope:'GLOBAL',valueType:'STRING',isSensitive:true}});
  const definitionId = JSON.parse(created.content[0].text).definition.id;
  const inserted = await mutation('SET_PREFERENCE', {preference:{slug:archivedSlug,value:'"archived sensitive canary"'}});
  const valueId = JSON.parse(inserted.content[0].text).preference.id;
  assert.notEqual((await mutation('ARCHIVE_DEFINITION',{definition:{id:definitionId}})).isError, true);
  assert.notEqual((await mutation('CREATE_DEFINITION',{definition:{slug:archivedSlug,description:'Current Standard fixture',scope:'GLOBAL',valueType:'STRING',isSensitive:false}})).isError, true);
  store.permissions(id, policy);
  assert.ok(!JSON.stringify(await search()).includes('archived sensitive canary'));
  const freshStatus = await call('sensitive-access/status');
  await call('sensitive-access/start', {revision:freshStatus.revision});
  assert.ok(JSON.stringify(await search()).includes('archived sensitive canary'));
  assert.equal((await mutation('DELETE_PREFERENCE',{preference:{id:valueId}})).isError, true);
});

test('session observation is non-renewing, returns no model data and never probes AI', async (t) => {
  const f = await configuredFixture(t);
  const { LocalUiSessions } = require('../../dist/local-ui/local-ui-sessions.js');
  const { AI_TEXT_GENERATOR_PORT } = require('../../dist/domains/shared/ports/ai.tokens.js');
  const sessions = f.runtime.application.get(LocalUiSessions);
  let now = 1000, probes = 0;
  sessions.now = () => now;
  const ai = f.runtime.application.get(AI_TEXT_GENERATOR_PORT);
  ai.getStatus = async () => { probes++; throw new Error('No model probe permitted'); };
  const { token } = await f.unlock();
  for (let i = 0; i < 3; i++) {
    now += 1000;
    const response = await f.request('/api/local/session', { token });
    assert.equal(response.status, 200, response.text);
    assert.deepEqual(response.json(), { remainingMilliseconds: 8 * 60 * 60 * 1000 - (i + 1) * 1000 });
    assert.match(response.headers['cache-control'], /no-store/);
    assert.equal(response.headers['set-cookie'], undefined);
  }
  assert.equal(probes, 0);
  assert.deepEqual(f.peer.state.calls, []);
  now += 8 * 60 * 60 * 1000;
  assert.equal((await f.request('/api/local/session', { token })).status, 401);
});

test('session observation enforces exact body and browser route authority', async (t) => {
  const f = await fixture(t);
  const { token, bootstrap } = await f.unlock();
  assert.equal((await f.request('/api/local/session', { token, chunked: true })).status, 200);
  for (const wrong of [undefined, f.identity.credential, f.mcpToken, bootstrap])
    assert.equal((await f.request('/api/local/session', { token: wrong })).status, 401);
  for (const body of [{ probe: true }, [], null, 'session'])
    assert.equal((await f.request('/api/local/session', { token, body })).status, 400);
  for (const headers of [{ origin: 'http://attacker.invalid' }, { host: 'attacker.invalid' }, { 'x-context-router-ui': '0' }])
    assert.notEqual((await f.request('/api/local/session', { token, headers })).status, 200);
  assert.notEqual((await f.request('/api/local/session', { token, method: 'GET' })).status, 200);
  assert.equal((await f.request('/api/local/session', { token, headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await f.request('/api/local/session', { token, chunked: true, rawBody: ' '.repeat(256 * 1024) + '{}' })).status, 413);
  assert.equal((await f.request('/api/local/logout', { token })).status, 200);
  assert.equal((await f.request('/api/local/session', { token })).status, 401);
});

for (const outcome of ['logout', 'expiry']) test(`session observation rejects ${outcome} during a delayed body`, { timeout: 10000 }, async (t) => {
  const f = await fixture(t);
  const { LocalUiSessions } = require('../../dist/local-ui/local-ui-sessions.js');
  const sessions = f.runtime.application.get(LocalUiSessions);
  let now = 0;
  sessions.now = () => now;
  const { token } = await f.unlock();
  assert.equal((await f.request('/api/local/session', { token })).status, 200);
  let entered;
  const tracked = new Promise(resolve => { entered = resolve; });
  const track = sessions.track.bind(sessions);
  sessions.track = (...args) => { const release = track(...args); entered(); return release; };
  let request;
  const result = new Promise((resolve, reject) => {
    request = http.request(f.origin + '/api/local/session', { method: 'POST', headers: {
      origin: f.origin, authorization: `Bearer ${token}`, 'x-context-router-ui': '1', 'content-type': 'application/json',
    } }, res => { res.resume(); res.once('end', () => resolve(res.statusCode)); });
    request.on('error', reject);
    request.write('{');
  });
  t.after(() => request.destroy());
  await tracked;
  if (outcome === 'logout') sessions.logout(token);
  else now = 8 * 60 * 60 * 1000;
  request.end('}');
  assert.equal(await result, 401);
});

test('chunked bodies enforce actual route limits before use cases and release admission capacity', async (t) => {
  const f = await configuredFixture(t);
  const { token } = await f.unlock();
  const {
    DocumentAnalysisService,
  } = require('../../dist/modules/preferences/document-analysis/document-analysis.service.js');
  const {
    FormFillService,
  } = require('../../dist/modules/preferences/form-fill/form-fill.service.js');
  const {
    LocalUiManagement,
  } = require('../../dist/local-ui/local-ui-management.js');
  const {
    AI_TEXT_GENERATOR_PORT,
  } = require('../../dist/domains/shared/ports/ai.tokens.js');
  let controlCalls = 0;
  const status = f.runtime.application.get(AI_TEXT_GENERATOR_PORT);
  for (const [owner, method] of [
    [f.runtime.sessions, 'exchange'],
    [f.runtime.sessions, 'logout'],
    [status, 'getStatus'],
    [LocalUiManagement.prototype, 'handle'],
  ]) {
    const original = owner[method];
    owner[method] = function (...args) {
      controlCalls++;
      return original.apply(this, args);
    };
    t.after(() => {
      owner[method] = original;
    });
  }
  let uploadCalls = 0;
  f.runtime.application.get(DocumentAnalysisService).analyzeDocument =
    async () => {
      uploadCalls++;
      return { status: 'success' };
    };
  f.runtime.application.get(FormFillService).fillPdfForm = async () => {
    uploadCalls++;
    return { status: 'success' };
  };
  const delivery = f.runtime.issueUnlock();
  const bootstrap = fs.readFileSync(delivery.path, 'utf8').trim();
  const cases = [
    ['/api/local/unlock', JSON.stringify({ bootstrap }), 4096],
    ['/api/local/capabilities', '{}', 256 * 1024],
    ['/api/local/mcp/list', '{}', 256 * 1024],
    [
      '/graphql',
      JSON.stringify({
        query:
          'mutation { setPreference(input:{slug:"profile.first_name",value:"oversize-canary"}) { id } }',
      }),
      256 * 1024,
    ],
    ...['/api/preferences/analysis', '/api/form-fill/pdf'].map((route) => [
      route,
      '',
      10 * 1024 * 1024 + 64 * 1024,
    ]),
    ['/api/local/logout', '{}', 4096],
  ];
  for (const [route, json, limit] of cases) {
    await t.test(route, async () => {
      const upload =
        route === '/api/preferences/analysis' || route === '/api/form-fill/pdf';
      const result = await f.request(route, {
        token,
        chunked: true,
        rawBody: upload
          ? 'x'.repeat(limit + 1) +
            '\r\n--limit-boundary\r\nContent-Disposition: form-data; name="file"; filename="test.txt"\r\nContent-Type: text/plain\r\n\r\nsynthetic\r\n--limit-boundary--\r\n'
          : json + ' '.repeat(limit),
        headers: upload
          ? { 'content-type': 'multipart/form-data; boundary=limit-boundary' }
          : {},
      });
      assert.equal(result.status, 413, route);
      assert.equal(
        controlCalls,
        0,
        'no unlock, logout, capability or MCP handler entered',
      );
      assert.equal(uploadCalls, 0, 'no upload use case entered');
    });
  }
  assert.equal(uploadCalls, 0);
  // A rejected logout did not consume this session; an oversized mutation did not run.
  const preferences = await f.request('/graphql', {
    token,
    body: { query: '{ activePreferences { value } }' },
    chunked: true,
  });
  assert.equal(preferences.status, 200);
  assert.deepEqual(preferences.json().data.activePreferences, []);
  // Exceed each pool's capacity cumulatively, proving rejected requests release it.
  for (const [route, count, limit, body] of [
    ['/api/local/unlock', 9, 4096, { bootstrap }],
    ['/api/local/logout', 9, 4096, {}],
    ['/api/local/mcp/list', 33, 256 * 1024, {}],
  ])
    for (let i = 0; i < count; i++)
      assert.equal(
        (
          await f.request(route, {
            token,
            chunked: true,
            rawBody: JSON.stringify(body) + ' '.repeat(limit),
          })
        ).status,
        413,
      );
  assert.equal(
    (
      await f.request('/api/local/unlock', {
        body: { bootstrap },
        chunked: true,
      })
    ).status,
    200,
  );
  for (const route of [
    '/api/local/capabilities',
    '/api/local/mcp/list',
    '/api/local/logout',
  ])
    assert.equal(
      (await f.request(route, { token, chunked: true })).status,
      200,
    );
});

test('local multipart parsing bounds fields and parts while accepting supported chunked uploads', async (t) => {
  const f = await configuredFixture(t);
  const { token } = await f.unlock();
  const {
    DocumentAnalysisService,
  } = require('../../dist/modules/preferences/document-analysis/document-analysis.service.js');
  const {
    FormFillService,
  } = require('../../dist/modules/preferences/form-fill/form-fill.service.js');
  const { PDFDocument } = require('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const pdfBytes = Buffer.from(await pdf.save());
  let calls = 0;
  f.runtime.application.get(DocumentAnalysisService).analyzeDocument =
    async () => {
      calls++;
      return { status: 'success' };
    };
  f.runtime.application.get(FormFillService).fillPdfForm = async () => {
    calls++;
    return { status: 'success' };
  };
  const field = (name, value) =>
    Buffer.from(
      `--bounded-parts\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
    );
  for (const route of ['/api/preferences/analysis', '/api/form-fill/pdf']) {
    const formFill = route === '/api/form-fill/pdf';
    const file = Buffer.concat([
      Buffer.from(
        `--bounded-parts\r\nContent-Disposition: form-data; name="file"; filename="synthetic.${formFill ? 'pdf' : 'txt'}"\r\nContent-Type: ${formFill ? 'application/pdf' : 'text/plain'}\r\n\r\n`,
      ),
      formFill ? pdfBytes : Buffer.from('synthetic upload'),
      Buffer.from('\r\n'),
    ]);
    const send = (parts) =>
      f.request(route, {
        token,
        chunked: true,
        headers: {
          'content-type': 'multipart/form-data; boundary=bounded-parts',
        },
        rawBody: Buffer.concat([
          ...parts,
          Buffer.from('--bounded-parts--\r\n'),
        ]),
      });
    const policies = field('fieldPolicies', '{"schemaVersion":2,"fields":[]}');
    const before = calls;
    for (const parts of [
      [file, field('extra', 'one'), field('extra', 'two')],
      [
        file,
        field(
          'fieldPolicies',
          '{"schemaVersion":2,"fields":[]}' + ' '.repeat(64 * 1024 + 1),
        ),
      ],
      [file, file],
    ]) {
      const response = await send(parts);
      assert.ok(
        [400, 413].includes(response.status),
        `${route}: ${response.status}`,
      );
      assert.equal(calls, before);
    }
    assert.equal(
      (await send(formFill ? [policies, file] : [file])).status,
      201,
    );
    assert.equal(calls, before + 1);
  }
});
async function configuredFixture(t) {
  const cleanups = [];
  t.after(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
  });
  const owner = { after: (cleanup) => cleanups.push(cleanup) };
  const peer = await modelFixture(owner);
  return { ...(await fixture(owner, { model: peer.config })), peer };
}

test('one local runtime unlocks browser APIs, exposes inert shells and rejects every other authority', async (t) => {
  const f = await fixture(t);
  const shell = await f.request('/dashboard', { method: 'GET' });
  assert.equal(shell.status, 200);
  assert.match(shell.text, /Inert synthetic shell/);
  assert.equal(shell.text.includes(f.identity.principalId), false);
  assert.equal(shell.headers['set-cookie'], undefined);
  const { token, bootstrap } = await f.unlock();
  assert.match(token, /^cr_ui_session_[A-Za-z0-9_-]{43}$/);
  assert.equal(
    (await f.request('/api/local/unlock', { body: { bootstrap } })).status,
    401,
  );
  const own = await f.request('/graphql', { token, body: me });
  assert.equal(own.status, 200, own.text);
  assert.equal(own.json().data.me.userId, f.identity.principalId);
  assert.equal(own.headers['set-cookie'], undefined);
  assert.match(own.headers['cache-control'], /no-store/);
  for (const wrong of [
    undefined,
    f.identity.credential,
    f.mcpToken,
    bootstrap,
  ]) {
    assert.equal(
      (await f.request('/graphql', { token: wrong, body: me })).status,
      401,
    );
  }
  const cookie = await f.request('/graphql', {
    headers: { cookie: `session=${token}` },
    body: me,
  });
  assert.equal(cookie.status, 401);
  const browserAtMcp = await f.request('/mcp', {
    port: f.runtime.mcpPort,
    token,
    body: { jsonrpc: '2.0', id: 1, method: 'initialize' },
  });
  assert.notEqual(browserAtMcp.status, 200);
  assert.equal((await f.request('/api/local/logout', { token })).status, 200);
  assert.equal((await f.request('/graphql', { token, body: me })).status, 401);
});

test('canonical route, Host, Origin and duplicate-header admission fail before body use', async (t) => {
  const f = await fixture(t);
  const { token } = await f.unlock();
  for (const headers of [
    { host: 'localhost:' + f.runtime.port },
    { host: 'attacker.invalid' },
    { origin: 'null' },
    { origin: 'http://127.0.0.1:1' },
    { origin: '' },
    { authorization: [`Bearer ${token}`, `Bearer ${token}`] },
    { origin: [f.origin, f.origin] },
    { cookie: 'ignored=true', authorization: '' },
  ])
    assert.notEqual(
      (await f.request('/graphql', { token, body: me, headers })).status,
      200,
    );
  for (const route of [
    '/graphql?x=1',
    '/%67raphql',
    '//graphql',
    '/graphql/',
    '/api/debug/token',
    '/api/chat',
    '/auth/login',
    '/oauth/register',
    '/health',
    '/mcp',
  ]) {
    assert.notEqual(
      (await f.request(route, { token, body: me })).status,
      200,
      route,
    );
  }
  assert.notEqual(
    (await f.request('/graphql', { method: 'GET', token })).status,
    200,
  );
  assert.notEqual(
    (await f.request('/graphql', { method: 'OPTIONS', token })).status,
    200,
  );
  const tooLarge = await f.request('/graphql', {
    token,
    body: { query: 'x'.repeat(256 * 1024) },
  });
  assert.equal(tooLarge.status, 413);
});

test('raw upgrade and CONNECT close even when the web handler has installed an upgrade listener', async (t) => {
  const f = await fixture(t);
  await f.request('/dashboard', { method: 'GET' });
  let forwarded = false;
  f.runtime.server.on('upgrade', () => {
    forwarded = true;
  });
  f.runtime.server.on('connect', () => {
    forwarded = true;
  });
  for (const firstLine of [
    'GET /dashboard HTTP/1.1',
    'CONNECT 127.0.0.1:1 HTTP/1.1',
  ]) {
    await new Promise((resolve, reject) => {
      const socket = net.connect(f.runtime.port, '127.0.0.1');
      socket.setTimeout(1000, () => {
        socket.destroy();
        reject(new Error('Unsupported socket stayed open'));
      });
      socket.on('error', reject);
      socket.on('close', resolve);
      socket.on('connect', () =>
        socket.write(
          `${firstLine}\r\nHost: 127.0.0.1:${f.runtime.port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
        ),
      );
    });
  }
  assert.equal(forwarded, false);
});

test('unsafe unlock roots fail before application readiness', async (t) => {
  await assert.rejects(
    fixture(t, { exportRoot: '/' }),
    /Local UI startup failed/,
  );
});

test('incomplete unauthenticated unlock traffic cannot consume authenticated logout capacity', async (t) => {
  const f = await fixture(t);
  const { token } = await f.unlock();
  const held = [];
  t.after(() => held.forEach((req) => req.destroy()));
  const signal = AbortSignal.timeout(5000);
  for (let i = 0; i < 8; i++) {
    const arrived = once(f.runtime.server, 'request', { signal });
    const req = http.request(f.origin + '/api/local/unlock', {
      method: 'POST',
      headers: {
        origin: f.origin,
        'x-context-router-ui': '1',
        'content-type': 'application/json',
        'content-length': '100',
      },
    });
    req.on('error', () => {});
    req.write('{');
    held.push(req);
    await arrived;
  }
  // A ninth unlock must be refused while all eight incomplete bodies are held.
  assert.equal((await f.request('/api/local/unlock')).status, 429);
  assert.equal((await f.request('/api/local/logout', { token })).status, 200);
  assert.equal((await f.request('/graphql', { token, body: me })).status, 401);
});

test('multipart bytes survive asynchronous authentication and logout during parsing blocks use-case entry', { timeout: 10000 }, async (t) => {
  const f = await configuredFixture(t);
  const { token } = await f.unlock();
  const { UserService } = require('../../dist/modules/user/user.service.js');
  const {
    DocumentAnalysisService,
  } = require('../../dist/modules/preferences/document-analysis/document-analysis.service.js');
  const users = f.runtime.application.get(UserService),
    original = users.findOne.bind(users);
  let guarded;
  users.findOne = async (...args) => {
    guarded?.();
    await new Promise((resolve) => setTimeout(resolve, 25));
    return original(...args);
  };
  const service = f.runtime.application.get(DocumentAnalysisService);
  const calls = [];
  service.analyzeDocument = async (...args) => {
    calls.push(args);
    return { status: 'success' };
  };
  const boundary = 'synthetic-boundary';
  const first = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="synthetic.txt"\r\nContent-Type: text/plain\r\n\r\n`;
  const last = `\r\n--${boundary}--\r\n`;
  const content = first + 'same-packet-canary' + last;
  function upload() {
    let request;
    const response = new Promise((resolve, reject) => {
      request = http.request(
        f.origin + '/api/preferences/analysis',
        {
          method: 'POST',
          headers: {
            origin: f.origin,
            'x-context-router-ui': '1',
            authorization: `Bearer ${token}`,
            'content-type': `multipart/form-data; boundary=${boundary}`,
            'content-length': Buffer.byteLength(content),
          },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        },
      );
      request.on('error', reject);
    });
    return { request, response };
  }
  const full = upload();
  full.request.end(content);
  assert.equal(await full.response, 201);
  assert.equal(calls[0][1].toString(), 'same-packet-canary');
  const didGuard = new Promise((resolve) => {
    guarded = resolve;
  });
  // Observe Multer parsing the file headers while the rest of its body is held.
  const parsing = new Promise((resolve) => {
    f.runtime.server.prependOnceListener('request', (req) => {
      const pipe = req.pipe;
      req.pipe = function (parser, ...args) {
        parser.once('file', resolve);
        return pipe.call(this, parser, ...args);
      };
    });
  });
  const partial = upload();
  const prefix = first + 'same-';
  partial.request.write(prefix);
  await didGuard;
  assert.equal(await parsing, 'file');
  assert.equal((await f.request('/api/local/logout', { token })).status, 200);
  partial.request.end(content.slice(prefix.length));
  assert.equal(await partial.response, 401);
  assert.equal(calls.length, 1);
});

test('browser MCP administration uses exact instances, complete authority and generation-bound mutations', async (t) => {
  const f = await fixture(t);
  const { token } = await f.unlock();
  const clients = await f.request('/api/local/mcp/list', { token });
  assert.equal(clients.status, 200, clients.text);
  const client = clients.json().items[0];
  const second = f.runtime.credentials.provision(
    client.label,
    path.join(f.root, 'second.token'),
  );
  f.runtime.credentials.permissions(client.id, {
    capabilities: ['preferences:write', 'preferences:define'],
    targets: ['profile.*'],
    allowSensitive: false,
  });
  const inspect = async (id = client.id) =>
    f.request('/api/local/mcp/inspect', {
      token,
      body: {
        id,
        targets: ['profile.first_name', 'profile.email', 'other.value'],
      },
    });
  let response = await inspect();
  assert.equal(response.status, 200, response.text);
  let snapshot = response.json();
  assert.equal(
    snapshot.effective.find((x) => x.target === 'profile.first_name').write,
    true,
  );
  assert.equal(
    snapshot.effective.find((x) => x.target === 'other.value').read,
    false,
  );
  assert.equal(
    snapshot.effective.find((x) => x.target === 'profile.email').read,
    false,
  );
  const edit = (body) =>
    f.request('/api/local/mcp/grant', {
      token,
      body: {
        id: client.id,
        generation: snapshot.client.generation,
        revision: snapshot.revision,
        ...body,
      },
    });
  assert.equal(
    (await edit({ target: 'profile.*', action: 'READ', effect: 'DENY' }))
      .status,
    200,
  );
  assert.equal(
    (
      await edit({
        target: 'profile.first_name',
        action: 'READ',
        effect: 'ALLOW',
      })
    ).status,
    409,
  );
  snapshot = (await inspect()).json();
  assert.equal(
    snapshot.effective.find((x) => x.target === 'profile.first_name').write,
    false,
  );
  assert.equal(
    (
      await edit({
        target: 'profile.first_name',
        action: 'READ',
        effect: 'ALLOW',
      })
    ).status,
    200,
  );
  snapshot = (await inspect()).json();
  assert.equal(
    snapshot.effective.find((x) => x.target === 'profile.first_name').write,
    true,
  );
  assert.equal((await inspect(second.id)).json().grants.length, 0);
  assert.equal(
    (
      await f.request('/api/local/mcp/grant', {
        token,
        body: { id: client.id, policy: {} },
      })
    ).status,
    400,
  );
  assert.equal(
    (await f.request('/api/local/mcp/issue', { token })).status,
    404,
  );
  const revoked = await f.request('/api/local/mcp/revoke', {
    token,
    body: { id: client.id, generation: snapshot.client.generation },
  });
  assert.equal(revoked.status, 200, revoked.text);
  assert.equal(f.runtime.credentials.authenticate(f.mcpToken), null);
  snapshot = (await inspect()).json();
  assert.equal(
    snapshot.effective.every(
      (x) => !x.read && !x.suggest && !x.write && !x.define,
    ),
    true,
  );
});

test('reviewed apply GraphQL reports conflicts per item while the legacy apply remains an upsert', async (t) => {
  const f = await fixture(t);
  const { token } = await f.unlock();
  const query = async (query, variables) =>
    (await f.request('/graphql', { token, body: { query, variables } })).json();
  const catalog = await query('{ preferenceCatalog { id slug } }');
  const definitionId = catalog.data.preferenceCatalog.find(
    (d) => d.slug === 'profile.first_name',
  ).id;
  const input = {
    suggestionId: 'item-1',
    definitionId,
    slug: 'profile.first_name',
    operation: 'CREATE',
    newValue: 'Reviewed',
    confidence: 0.9,
  };
  const mutation =
    'mutation($input:[ApplyPreferenceSuggestionV2Input!]!){applyPreferenceSuggestionsV2(analysisId:"synthetic",input:$input){schemaVersion results {suggestionId status preference {id value}}}}';
  const first = await query(mutation, { input: [input] });
  assert.equal(first.errors, undefined, JSON.stringify(first.errors));
  assert.equal(
    first.data.applyPreferenceSuggestionsV2.results[0].status,
    'APPLIED',
  );
  const repeat = await query(mutation, { input: [input] });
  assert.equal(
    repeat.data.applyPreferenceSuggestionsV2.results[0].status,
    'CONFLICT',
  );
  const legacy = await query(
    'mutation { applyPreferenceSuggestions(analysisId:"legacy",input:[{suggestionId:"legacy",slug:"profile.first_name",operation:CREATE,newValue:"Legacy replacement",confidence:0.9}]) { value } }',
  );
  assert.equal(
    legacy.data.applyPreferenceSuggestions[0].value,
    'Legacy replacement',
  );
});

test('capabilities report selected upload intersections and client deadlines only shorten the bound', async (t) => {
  const f = await fixture(t);
  const { token } = await f.unlock();
  const response = await f.request('/api/local/capabilities', { token });
  assert.deepEqual(response.json().operations.analysis.mimeTypes, []);
  assert.deepEqual(response.json().operations.formFill.mimeTypes, []);
  assert.equal(response.json().operations.search, false);
  for (const timeout of ['0', '180001', '-1', 'NaN', '1.5', ['100', '100']])
    assert.equal(
      (
        await f.request('/graphql', {
          token,
          body: me,
          headers: { 'x-context-router-timeout-ms': timeout },
        })
      ).status,
      400,
    );
  const {
    AI_TEXT_GENERATOR_PORT,
  } = require('../../dist/domains/shared/ports/ai.tokens.js');
  const ai = f.runtime.application.get(AI_TEXT_GENERATOR_PORT);
  let release;
  ai.getStatus = () =>
    new Promise((resolve) => {
      release = () => resolve({ state: 'unavailable', configured: false });
    });
  const delayed = await f.request('/api/local/capabilities', {
    token,
    headers: { 'x-context-router-timeout-ms': '20' },
  });
  assert.equal(delayed.status, 504);
  release();
});

for (const operation of ['smart-search', 'legacy-logout', 'legacy-deadline'])
  test(
    `UI and MCP share controls/admission for ${operation}`,
    { timeout: 20000 },
    async (t) => {
      const f = await configuredFixture(t);
      const { token } = await f.unlock();
      const {
        AI_TEXT_GENERATOR_PORT,
        AI_STRUCTURED_OUTPUT_PORT,
      } = require('../../dist/domains/shared/ports/ai.tokens.js');
      const ai = f.runtime.application.get(AI_STRUCTURED_OUTPUT_PORT);
      assert.equal(ai, f.runtime.application.get(AI_TEXT_GENERATOR_PORT));
      const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
      const {
        StreamableHTTPClientTransport,
      } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
      const client = new Client({ name: 'synthetic-peer', version: '1' });
      t.after(() => client.close());
      const instance = f.runtime.credentials.list()[0];
      f.runtime.credentials.permissions(instance.id, {
        capabilities: ['preferences:read'],
        targets: ['profile.*'],
        allowSensitive: false,
      });
      await client.connect(
        new StreamableHTTPClientTransport(
          new URL(`http://127.0.0.1:${f.runtime.mcpPort}/mcp`),
          {
            requestInit: { headers: { authorization: `Bearer ${f.mcpToken}` } },
          },
        ),
      );
      let observed;
      const method =
        operation === 'smart-search' ? 'generateStructured' : 'generateText';
      const generate = ai[method].bind(ai);
      ai[method] = (...args) => {
        observed = args[operation === 'smart-search' ? 2 : 1];
        return generate(...args);
      };
      const search = {
        query:
          operation === 'smart-search'
            ? '{ smartSearchPreferences(input:{query:"Synthetic"}) { queryInterpretation } }'
            : '{ askVertexAI(message:"Synthetic") }',
      };
      f.peer.state.reply = JSON.stringify({
        relevantReferences: [],
        queryInterpretation: 'Synthetic',
      });
      const complete = await f.request('/graphql', {
        token,
        body: search,
        headers: { 'x-context-router-timeout-ms': '10000' },
      });
      assert.equal(complete.json().errors, undefined, complete.text);
      assert.equal(
        operation === 'smart-search'
          ? complete.json().data.smartSearchPreferences.queryInterpretation
          : JSON.parse(complete.json().data.askVertexAI).queryInterpretation,
        'Synthetic',
      );
      assert.ok(observed.signal instanceof AbortSignal);
      assert.equal(
        observed.signal.aborted,
        false,
        'normal body/response completion does not cancel the model',
      );
      assert.ok(observed.deadline <= performance.now() + 10000);
      let entered;
      const atCompletion = new Promise((resolve) => {
        entered = resolve;
      });
      let held = false;
      f.peer.state.hook = (req, res) => {
        if (req.url === '/completion') {
          held = true;
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write(
            'data: ' +
              JSON.stringify({
                index: 0,
                stop: false,
                content: '',
                tokens_predicted: 0,
                tokens_evaluated: 10,
                prompt_progress: {
                  total: 10,
                  cache: 0,
                  processed: 0,
                  time_ms: 0,
                },
              }) +
              '\n\n',
          );
          entered();
          return true;
        }
        if (req.url === '/slots') {
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify([{ id: 0, is_processing: held }]));
          return true;
        }
        return false;
      };
      let browserExecution, admittedAt;
      if (operation === 'legacy-deadline') {
        const { UI_EXECUTION } = require('../../dist/local-ui/local-ui-request.js');
        f.runtime.server.once('request', (req) => {
          browserExecution = req[UI_EXECUTION];
          admittedAt = performance.now();
        });
      }
      const requestedAt = performance.now();
      const running = f.request('/graphql', {
        token,
        body: search,
        headers: {
          'x-context-router-timeout-ms':
            operation === 'legacy-deadline' ? '1500' : '10000',
        },
      }).then((response) => ({ response, stoppedAt: performance.now() }));
      await atCompletion;
      const runningOptions = observed;
      const busy = await client.callTool({
        name: 'smartSearchPreferences',
        arguments: { query: 'Concurrent' },
      });
      assert.match(JSON.stringify(busy), /busy/i);
      const manual = await client.callTool({
        name: 'searchPreferences',
        arguments: {},
      });
      assert.equal(manual.isError, undefined);
      if (operation !== 'legacy-deadline')
        assert.equal(
          (await f.request('/api/local/logout', { token })).status,
          200,
        );
      const { response: stopped, stoppedAt } = await running;
      if (operation === 'legacy-deadline') {
        assert.ok(
          stopped.status === 504 || stopped.json().errors?.length,
          'deadline never publishes generated text',
        );
        // Verify the admitted budget independently of response timing.
        assert.ok(browserExecution, 'browser request has execution controls');
        assert.ok(browserExecution.deadline >= requestedAt + 1500);
        assert.ok(browserExecution.deadline <= admittedAt + 1500);
        assert.equal(
          runningOptions.deadline,
          browserExecution.deadline,
          'same shortened budget reaches the model',
        );
        assert.equal(runningOptions.signal, browserExecution.signal);
        // Allow timer granularity, but still catch substantially early failures.
        // Record arrival above so intervening MCP calls cannot hide an early stop.
        const earlyTimerToleranceMs = 25;
        assert.ok(
          stoppedAt >= browserExecution.deadline - earlyTimerToleranceMs,
          'held request must run to within 25 ms of its deadline',
        );
      } else {
        assert.ok(stopped.json().errors?.length);
        assert.equal(runningOptions.signal.aborted, true);
      }
      await ai.settled();
      assert.equal((await ai.getStatus()).state, 'unavailable');
      assert.match(
        JSON.stringify(
          await client.callTool({
            name: 'smartSearchPreferences',
            arguments: { query: 'After cancellation' },
          }),
        ),
        /unavailable/i,
      );
      assert.equal(
        f.peer.state.completionBodies.length,
        1,
        'only the initial completed inference plus the separately held completion reached the fixture',
      );
    },
  );

test('me is retained and user(id) is deprecated while its self-only compatibility behavior remains', async (t) => {
  const f = await fixture(t);
  const { token } = await f.unlock();
  const own = await f.request('/graphql', {
    token,
    body: {
      query: 'query($id:ID!){ me { userId } user(id:$id){ userId } }',
      variables: { id: f.identity.principalId },
    },
  });
  assert.equal(own.json().errors, undefined, own.text);
  assert.equal(own.json().data.me.userId, own.json().data.user.userId);
  const other = await f.request('/graphql', {
    token,
    body: { query: '{ user(id:"foreign"){ userId } }' },
  });
  assert.ok(other.json().errors?.length);
  const { GraphQLSchemaHost } = require('@nestjs/graphql');
  const fields = f.runtime.application
    .get(GraphQLSchemaHost)
    .schema.getQueryType()
    .getFields();
  assert.equal(
    fields.user.deprecationReason,
    'Use me for the authenticated account. Retained during the LM-008 compatibility window.',
  );
  assert.equal(fields.me.deprecationReason, undefined);
});

test('rename and label routes require browser authority, exact envelopes and preserve token identity', async (t) => {
  const f = await fixture(t), {token} = await f.unlock();
  const client = f.runtime.credentials.list()[0];
  const rename = {id:client.id,label:'Browser name',expectedLabel:client.label,generation:client.generation};
  const labels = {ids:[client.id]};
  for (const [route, body] of [['/api/local/mcp/rename',rename], ['/api/local/mcp/labels',labels]]) {
    for (const otherToken of [undefined, f.mcpToken, f.identity.credential])
      assert.equal((await f.request(route,{token:otherToken,body})).status,401);
    for (const headers of [{origin:'https://evil.test'}, {host:'localhost'}, {'x-context-router-ui':'0'}])
      assert.equal((await f.request(route,{token,body,headers})).status,403);
    assert.equal((await f.request(route,{token,body,method:'GET'})).status,405);
    assert.equal((await f.request(route,{token,body,headers:{'content-type':'text/plain'}})).status,415);
    for (const invalid of [{}, {...body,extra:true}, [], null])
      assert.equal((await f.request(route,{token,body:invalid})).status,400);
    assert.equal((await f.request(route,{token,chunked:true,rawBody:JSON.stringify(body)+' '.repeat(256*1024)})).status,413);
    assert.equal((await f.request(route+'?unexpected=1',{token,body})).status,404);
  }
  for (const extra of [{label:''}, {label:'x'.repeat(65)}, {label:'x\ny'}, {expectedLabel:null}, {expectedLabel:'x'.repeat(65)}, {generation:0}, {id:'Z'.repeat(22)}])
    assert.equal((await f.request('/api/local/mcp/rename',{token,body:{...rename,...extra}})).status,400);
  for (const ids of [[],[client.id,client.id],Array.from({length:101}, (_,i)=>String(i).padStart(22,'A')),['bad']])
    assert.equal((await f.request('/api/local/mcp/labels',{token,body:{ids}})).status,400);
  const renamed = await f.request('/api/local/mcp/rename',{token,body:rename});
  assert.equal(renamed.status,200,renamed.text);
  assert.deepEqual(renamed.json(),{client:{id:client.id,label:'Browser name',generation:1}});
  assert.equal((await f.request('/api/local/mcp/rename',{token,body:rename})).status,409);
  assert.equal(f.runtime.credentials.authenticate(f.mcpToken).generation,1);
  const names=await f.request('/api/local/mcp/labels',{token,body:{ids:[client.id,'Z'.repeat(22)]}});
  assert.equal(names.status,200,names.text);
  assert.deepEqual(names.json(),{items:[{id:client.id,label:'Browser name'}]});
  for (const key of ['secret_digest','policy','grants','generation','cr_mcp_']) assert.equal(names.text.includes(key),false);
  await f.request('/api/local/logout',{token});
  assert.equal((await f.request('/api/local/mcp/labels',{token,body:labels})).status,401);
  assert.equal((await f.request('/api/local/mcp/rename',{token,body:{...rename,expectedLabel:'Browser name'}})).status,401);
});

test('runtime presentation is authenticated and source launches do not claim native controls', async t => {
  const f=await fixture(t);
  assert.equal((await f.request('/api/local/capabilities')).status,401);
  const {token}=await f.unlock();
  const result=await f.request('/api/local/capabilities',{token});
  assert.deepEqual(result.json().runtime,{mode:'personal',launcher:'terminal'});
  assert.equal((await f.request('/api/local/capabilities',{token,body:{mode:'demo'}})).status,400);
});

test('permissions endpoints are strict human-only local browser administration and return commit revision',async t=>{
  const f=await fixture(t),{token}=await f.unlock();
  const clients=(await f.request('/api/local/mcp/list',{token})).json().items;
  const id=clients[0].id;
  const inspect=(await f.request('/api/local/mcp/inspect',{token,body:{id}})).json();
  const body={id,generation:1,revision:inspect.revision,catalogRevision:inspect.catalogRevision,policy:{capabilities:['preferences:write'],targets:['profile.*'],allowSensitive:false},edits:[]};
  for(const route of ['/api/local/mcp/targets','/api/local/mcp/preview','/api/local/mcp/save']){
    for(const wrong of [undefined,f.identity.credential,f.mcpToken])assert.equal((await f.request(route,{token:wrong,body})).status,401);
    assert.equal((await f.request(route,{token,method:'GET'})).status,405);
    assert.equal((await f.request(route,{token,body,headers:{origin:'http://attacker.invalid'}})).status,403);
    assert.equal((await f.request(route,{token,body,headers:{'x-context-router-ui':'0'}})).status,403);
    assert.equal((await f.request(route,{token,body,headers:{'content-type':'text/plain'}})).status,415);
    assert.equal((await f.request(route,{token,body:{...body,principalId:f.identity.principalId}})).status,400);
    assert.equal((await f.request(route,{token,body:{blob:'x'.repeat(256*1024)}})).status,413);
  }
  const preview=await f.request('/api/local/mcp/preview',{token,body});assert.equal(preview.status,200,preview.text);
  assert.equal((await f.request('/api/local/mcp/save',{token,body:{...body,previewKey:'0'.repeat(64)}})).status,409);
  const saved=await f.request('/api/local/mcp/save',{token,body:{...body,previewKey:preview.json().previewKey}});
  assert.equal(saved.status,200,saved.text);assert.equal(saved.json().changed,true);assert.match(saved.json().revision,/^[a-f0-9]{64}$/);
  assert.equal((await f.request('/api/local/mcp/save',{token,body:{...body,previewKey:preview.json().previewKey}})).status,409);
  for(const mutation of ['setPermissionGrant(input: {clientKey: "local:'+id+'", target: "*", action: READ, effect: ALLOW}) { id }','removePermissionGrant(clientKey: "local:'+id+'", target: "*", action: READ)']){
    const response=await f.request('/graphql',{token,body:{query:'mutation { '+mutation+' }'}});assert.ok(response.json().errors);
  }
});

for(const mode of ['logout','expiry','replacement'])test(`browser ${mode} during detached Save preflight cannot commit`,async t=>{
  const f=await fixture(t),{token}=await f.unlock();
  const id=(await f.request('/api/local/mcp/list',{token})).json().items[0].id;
  const state=(await f.request('/api/local/mcp/inspect',{token,body:{id}})).json();
  const body={id,generation:1,revision:state.revision,catalogRevision:state.catalogRevision,policy:{capabilities:['preferences:write'],targets:['*'],allowSensitive:true},edits:[{target:'*',action:'WRITE',effect:'DENY'}]};
  const preview=(await f.request('/api/local/mcp/preview',{token,body})).json();
  const {McpAuthorizationService}=require('../../dist/mcp/auth/mcp-authorization.service.js');
  const {LocalUiSessions}=require('../../dist/local-ui/local-ui-sessions.js');
  const sessions=f.runtime.application.get(LocalUiSessions);
  const original=McpAuthorizationService.prototype.canAccessTarget;
  let entered,release;const barrier=new Promise(r=>{entered=r;}),resume=new Promise(r=>{release=r;});
  McpAuthorizationService.prototype.canAccessTarget=async function(...args){entered();await resume;return original.apply(this,args);};
  try{
    const response=f.request('/api/local/mcp/save',{token,body:{...body,previewKey:preview.previewKey}});
    await barrier;
    if(mode==='logout')sessions.logout(token);
    else if(mode==='expiry')sessions.now=()=>Date.now()+9*60*60*1000;
    else sessions.close();
    release();assert.equal((await response).status,401);
  }finally{release();McpAuthorizationService.prototype.canAccessTarget=original;}
  const db=SqliteDatabase.open({databaseRoot:f.configuration.databaseRoot,identityRoot:f.configuration.stateRoot});
  const store=new SqliteMcpCredentials(db,f.identity.principalId);
  assert.deepEqual(store.authenticate(f.mcpToken).policy,state.client.policy);
  assert.equal(store.inspectForUi(id).grants.length,0);
});

test(
  'socket disconnect during detached Save preflight settles without writing policy or grants',
  { timeout: 15000 },
  async (t) => {
    const f = await fixture(t),
      { token } = await f.unlock();
    const id = (await f.request('/api/local/mcp/list', { token })).json()
      .items[0].id;
    const state = (
      await f.request('/api/local/mcp/inspect', { token, body: { id } })
    ).json();
    const body = {
      id,
      generation: state.client.generation,
      revision: state.revision,
      catalogRevision: state.catalogRevision,
      policy: {
        capabilities: ['preferences:write'],
        targets: ['*'],
        allowSensitive: true,
      },
      edits: [{ target: '*', action: 'WRITE', effect: 'DENY' }],
    };
    const preview = (
      await f.request('/api/local/mcp/preview', { token, body })
    ).json();
    const {
      McpAuthorizationService,
    } = require('../../dist/mcp/auth/mcp-authorization.service.js');
    const {
      LocalUiManagement,
    } = require('../../dist/local-ui/local-ui-management.js');
    const {
      LocalUiSessions,
    } = require('../../dist/local-ui/local-ui-sessions.js');
    const sessions = f.runtime.application.get(LocalUiSessions),
      track = sessions.track.bind(sessions);
    let entered, release, settled, aborted;
    const enteredPromise = new Promise((r) => (entered = r)),
      resume = new Promise((r) => (release = r)),
      settledPromise = new Promise((r) => (settled = r)),
      abortedPromise = new Promise((r) => (aborted = r));
    const original = McpAuthorizationService.prototype.canAccessTarget,
      handle = LocalUiManagement.prototype.handle;
    sessions.track = (...args) => {
      args[1].signal.addEventListener('abort', aborted, { once: true });
      return track(...args);
    };
    McpAuthorizationService.prototype.canAccessTarget = async function (
      ...args
    ) {
      entered();
      await resume;
      return original.apply(this, args);
    };
    LocalUiManagement.prototype.handle = async function (route, ...args) {
      try {
        return await handle.call(this, route, ...args);
      } finally {
        if (route === '/api/local/mcp/save') settled();
      }
    };
    const request = http.request({
      hostname: '127.0.0.1',
      port: f.runtime.port,
      path: '/api/local/mcp/save',
      method: 'POST',
      headers: {
        origin: f.origin,
        'content-type': 'application/json',
        'x-context-router-ui': '1',
        authorization: `Bearer ${token}`,
      },
    });
    request.on('error', () => {});
    try {
      request.end(JSON.stringify({ ...body, previewKey: preview.previewKey }));
      await enteredPromise;
      request.destroy();
      await abortedPromise;
      release();
      await settledPromise;
      const db = SqliteDatabase.open({
          databaseRoot: f.configuration.databaseRoot,
          identityRoot: f.configuration.stateRoot,
        }),
        store = new SqliteMcpCredentials(db, f.identity.principalId);
      assert.deepEqual(
        store.authenticate(f.mcpToken).policy,
        state.client.policy,
      );
      assert.equal(store.inspectForUi(id).revision, state.revision);
      assert.equal(store.inspectForUi(id).grants.length, 0);
    } finally {
      request.destroy();
      release();
      McpAuthorizationService.prototype.canAccessTarget = original;
      LocalUiManagement.prototype.handle = handle;
      sessions.track = track;
    }
  },
);

test("browser Save immediately bounds local smart-search context and results on an existing MCP session", async (t) => {
  const f = await configuredFixture(t);
  const { token } = await f.unlock();
  const id = f.runtime.credentials.list()[0].id;
  const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
  const {
    StreamableHTTPClientTransport,
  } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
  const {
    PreferenceDefinitionRepository,
  } = require("../../dist/modules/preferences/preference-definition/preference-definition.repository.js");
  const { localSearchReply } = await import(
    "../local-model/fixtures/search-reply.mjs"
  );
  const maximum = (
    capabilities,
    targets = ["integration.*"],
    allowSensitive = false,
  ) => ({ capabilities, targets, allowSensitive });
  async function save(policy, edits = []) {
    const inspected = await f.request("/api/local/mcp/inspect", {
      token,
      body: { id },
    });
    assert.equal(inspected.status, 200, inspected.text);
    const state = inspected.json();
    const body = {
      id,
      generation: state.client.generation,
      revision: state.revision,
      catalogRevision: state.catalogRevision,
      policy,
      edits,
    };
    const preview = await f.request("/api/local/mcp/preview", { token, body });
    assert.equal(preview.status, 200, preview.text);
    const saved = await f.request("/api/local/mcp/save", {
      token,
      body: { ...body, previewKey: preview.json().previewKey },
    });
    assert.equal(saved.status, 200, saved.text);
    assert.match(saved.json().revision, /^[a-f0-9]{64}$/);
  }
  await save(
    maximum(
      ["preferences:write", "preferences:define"],
      ["integration.*"],
      true,
    ),
  );
  const client = new Client({
    name: "permissions-search-integration",
    version: "1",
  });
  t.after(() => client.close());
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${f.runtime.mcpPort}/mcp`),
      {
        requestInit: { headers: { authorization: `Bearer ${f.mcpToken}` } },
      },
    ),
  );
  const provenanceIds = [id, f.identity.principalId];
  async function mutate(operation, payload) {
    const result = await client.callTool({
      name: "mutatePreferences",
      arguments: { operation, ...payload },
    });
    assert.equal(result.isError === true, false, JSON.stringify(result));
    return JSON.parse(result.content[0].text);
  }
  async function define(slug, isSensitive = false) {
    const result = await mutate("CREATE_DEFINITION", {
      definition: {
        slug,
        description: "Synthetic integration field",
        valueType: "STRING",
        scope: "GLOBAL",
        isSensitive,
      },
    });
    provenanceIds.push(result.definition.id);
    return result.definition;
  }
  async function value(slug, marker) {
    const result = await mutate("SET_PREFERENCE", {
      preference: {
        slug,
        value: JSON.stringify(marker),
        evidence: { note: "EVIDENCE_ONLY_CANARY" },
      },
    });
    provenanceIds.push(result.preference.id, result.audit.correlationId);
  }
  const markers = {
    "integration.public": "PUBLIC_VALUE_CANARY",
    "integration.denied": "GRANT_VALUE_CANARY",
    "integration.outside": "SCOPE_VALUE_CANARY",
    "integration.secret": "SENSITIVE_VALUE_CANARY",
    "integration.archived": "ARCHIVED_VALUE_CANARY",
    "integration.collision": "COLLISION_VALUE_CANARY",
  };
  for (const slug of [
    "integration.public",
    "integration.denied",
    "integration.outside",
    "integration.secret",
  ]) {
    await define(slug, slug === "integration.secret");
    await value(slug, markers[slug]);
  }
  const archived = await define("integration.archived", true);
  await value(archived.slug, markers[archived.slug]);
  await mutate("SUGGEST_PREFERENCE", {
    preference: {
      slug: archived.slug,
      value: '"ARCHIVED_SUGGESTION_CANARY"',
      confidence: 0.8,
      evidence: { note: "SUGGESTION_EVIDENCE_CANARY" },
    },
  });
  await mutate("ARCHIVE_DEFINITION", { definition: { id: archived.id } });
  await define(archived.slug);
  const definitions = f.runtime.application.get(PreferenceDefinitionRepository);
  const global = await definitions.create({
    slug: "integration.collision",
    description: "Global sensitive field",
    valueType: "STRING",
    scope: "GLOBAL",
    isSensitive: true,
  });
  provenanceIds.push(global.id);
  await value(global.slug, markers[global.slug]);
  await definitions.create({
    slug: global.slug,
    description: "Personal nonsensitive field",
    valueType: "STRING",
    scope: "GLOBAL",
    ownerUserId: f.identity.principalId,
  });
  const prompts = [];
  f.peer.state.hook = async (request, _response, body) => {
    if (request.url === "/completion") {
      const prompt = JSON.parse(body).prompt;
      prompts.push(prompt);
      f.peer.state.reply = JSON.stringify(
        localSearchReply(prompt, Object.keys(markers)),
      );
    }
    return false;
  };
  async function search(
    expectedSlugs,
    { blocked = false, archivedSuggestion = false } = {},
  ) {
    const before = prompts.length;
    const result = await client.callTool({
      name: "smartSearchPreferences",
      arguments: {
        query: "Synthetic integration query",
        includeSuggestions: true,
      },
    });
    if (blocked) {
      assert.equal(result.isError, true, JSON.stringify(result));
      assert.equal(
        prompts.length,
        before,
        "blocked maximum cannot send model context",
      );
      return;
    }
    assert.equal(result.isError === true, false, JSON.stringify(result));
    assert.equal(
      prompts.length,
      before + 1,
      "one inference per completed request",
    );
    const prompt = prompts.at(-1),
      output = JSON.stringify(result.structuredContent);
    for (const [slug, marker] of Object.entries(markers)) {
      assert.equal(
        prompt.includes(marker),
        expectedSlugs.includes(slug),
        `model context: ${slug}`,
      );
      assert.equal(
        output.includes(marker),
        expectedSlugs.includes(slug),
        `returned data: ${slug}`,
      );
    }
    assert.equal(
      prompt.includes("ARCHIVED_SUGGESTION_CANARY"),
      archivedSuggestion,
    );
    assert.equal(
      output.includes("ARCHIVED_SUGGESTION_CANARY"),
      archivedSuggestion,
    );
    for (const marker of [
      "EVIDENCE_ONLY_CANARY",
      "SUGGESTION_EVIDENCE_CANARY",
      ...provenanceIds.filter(Boolean),
    ]) {
      assert.equal(
        prompt.includes(marker),
        false,
        "model context excludes evidence and persisted attribution/identity",
      );
    }
  }
  // Keep the authenticated SDK session: every subsequent request must use the latest Save.
  await save(maximum([]));
  await search([], { blocked: true });
  await save(maximum(["preferences:read"], ["integration.*"], true));
  await search(Object.keys(markers), { archivedSuggestion: true });
  await save(maximum(["preferences:read"]));
  await search([
    "integration.public",
    "integration.denied",
    "integration.outside",
  ]);
  await save(maximum(["preferences:read"], ["integration.public"]));
  await search(["integration.public"]);
  await save(maximum(["preferences:read"]), [
    { target: "integration.*", action: "READ", effect: "DENY" },
    { target: "integration.public", action: "READ", effect: "ALLOW" },
  ]);
  await search(["integration.public"]);
  await save(maximum(["preferences:read"]), [
    { target: "integration.public", action: "READ", effect: "DENY" },
  ]);
  await search([]);
});

test('demo native actions require injected capability, session, origin and exact body',async t=>{
  let opens=0;const demoClaude={status:async()=>({available:true,state:'idle'}),open:async change=>{opens++;return {state:change?'choosing-project':'checking'};}};
  const f=await fixture(t,{demoClaude});const delivery=f.runtime.issueUnlock();
  const token=(await f.request('/api/local/unlock',{body:{bootstrap:fs.readFileSync(delivery.path,'utf8').trim()}})).json().token;
  assert.equal((await f.request('/api/local/demo/claude/open',{body:{chooseProject:false}})).status,401);
  assert.equal((await f.request('/api/local/demo/claude/open',{token,headers:{origin:'http://evil.test'},body:{chooseProject:false}})).status,403);
  assert.equal((await f.request('/api/local/demo/claude/open',{token,body:{chooseProject:false,project:'/untrusted'}})).status,400);
  assert.equal(opens,0);
  assert.equal((await f.request('/api/local/demo/claude/status',{token})).json().available,true);
  assert.equal((await f.request('/api/local/demo/claude/open',{token,body:{chooseProject:false}})).status,200);assert.equal(opens,1);
  const noNative=await fixture(t);const unlock=noNative.runtime.issueUnlock();const other=(await noNative.request('/api/local/unlock',{body:{bootstrap:fs.readFileSync(unlock.path,'utf8').trim()}})).json().token;
  assert.equal((await noNative.request('/api/local/demo/claude/status',{token:other})).json().available,false);
  assert.equal((await noNative.request('/api/local/demo/claude/open',{token:other,body:{chooseProject:false}})).status,503);
});

test('Codex demo native actions require injected capability, session, origin and exact body',async t=>{
  let opens=0;const demoCodex={status:async()=>({available:true,state:'idle'}),open:async change=>{opens++;return {state:change?'choosing-project':'checking'};}};
  const f=await fixture(t,{demoCodex});const delivery=f.runtime.issueUnlock();
  const token=(await f.request('/api/local/unlock',{body:{bootstrap:fs.readFileSync(delivery.path,'utf8').trim()}})).json().token;
  assert.equal((await f.request('/api/local/demo/codex/open',{body:{chooseProject:false}})).status,401);
  assert.equal((await f.request('/api/local/demo/codex/open',{token,headers:{origin:'http://evil.test'},body:{chooseProject:false}})).status,403);
  assert.equal((await f.request('/api/local/demo/codex/open',{token,body:{chooseProject:false,project:'/untrusted'}})).status,400);
  assert.equal(opens,0);
  assert.equal((await f.request('/api/local/demo/codex/status',{token})).json().available,true);
  assert.equal((await f.request('/api/local/demo/codex/open',{token,body:{chooseProject:false}})).status,200);assert.equal(opens,1);
  const noNative=await fixture(t);const unlock=noNative.runtime.issueUnlock();const other=(await noNative.request('/api/local/unlock',{body:{bootstrap:fs.readFileSync(unlock.path,'utf8').trim()}})).json().token;
  assert.equal((await noNative.request('/api/local/demo/codex/status',{token:other})).json().available,false);
  assert.equal((await noNative.request('/api/local/demo/codex/open',{token:other,body:{chooseProject:false}})).status,503);
});

test('session permission activity uses strict browser auth and session-bound clearing',async t=>{
 const f=await fixture(t),{token}=await f.unlock();
 const read='/api/local/mcp/changes',clear='/api/local/mcp/changes/clear';
 const page=(await f.request(read,{token})).json();assert.equal(page.items.length,0);assert.match(page.sessionId,/^[a-f0-9]{32}$/);
 for(const route of [read,clear]){
  for(const wrong of [undefined,f.identity.credential,f.mcpToken])assert.equal((await f.request(route,{token:wrong})).status,401);
  assert.equal((await f.request(route,{token,method:'GET'})).status,405);
  assert.equal((await f.request(route,{token,headers:{origin:'http://attacker.invalid'}})).status,403);
  assert.equal((await f.request(route,{token,body:{principalId:f.identity.principalId}})).status,400);
 }
 assert.equal((await f.request(clear,{token,body:{sessionId:'0'.repeat(32),throughSequence:0}})).status,409);
 assert.equal((await f.request(clear,{token,body:{sessionId:page.sessionId,throughSequence:0}})).status,200);
});


test('demo request details match actual MCP wire bodies and remain private, session-bound and history-bound', async t => {
  const f = await fixture(t,{healthFixture:true}), {token}=await f.unlock();
  const store=f.runtime.credentials, clientId=store.authenticate(f.mcpToken).id, clientKey=`local:${clientId}`;
  store.permissions(clientId,{capabilities:['preferences:write','preferences:define'],targets:['*'],allowSensitive:true});
  let session, sequence=0;
  const raw=async(method,params,id=++sequence) => {
    const request={jsonrpc:'2.0',...(id===null?{}:{id}),method,...(params?{params}:{})};
    const response=await fetch(`http://127.0.0.1:${f.runtime.mcpPort}/mcp`,{method:'POST',headers:{authorization:`Bearer ${f.mcpToken}`,accept:'application/json, text/event-stream','content-type':'application/json',...(session?{'mcp-session-id':session,'mcp-protocol-version':'2025-11-25'}:{})},body:JSON.stringify(request)});
    if(method==='initialize')session=response.headers.get('mcp-session-id');
    return {request,response:response.status===202?null:await response.json()};
  };
  await raw('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'demo capture fixture',version:'1'}});
  await raw('notifications/initialized',{},null);
  const history=async()=>{
    const result=await f.request('/graphql',{token,body:{query:'query { mcpAccessHistory(input:{first:100}) { items { clientKey correlationId operationName requestMetadata responseMetadata errorMetadata } } }'}});
    return result.json().data.mcpAccessHistory.items;
  };
  const details=async(row,auth=token,extra={})=>f.request('/api/local/mcp/exchange',{token:auth,body:{clientKey:row.clientKey,correlationId:row.correlationId,...extra}});
  const verify=async(wire)=>{
    const row=(await history())[0]; assert.ok(row,JSON.stringify(wire)); const result=await details(row);
    assert.equal(result.status,200,result.text);
    const pair=result.json();assert.equal(pair.available,true);
    assert.deepEqual(JSON.parse(pair.request),wire.request);
    assert.deepEqual(JSON.parse(pair.response),wire.response);
    assert.ok(!JSON.stringify(pair).includes(f.mcpToken));assert.ok(!JSON.stringify(pair).includes(session));
    assert.equal(row.requestMetadata,null);assert.ok(!JSON.stringify(row).includes('capture-canary'));
    return row;
  };
  await verify(await raw('tools/call',{name:'mutatePreferences',arguments:{operation:'CREATE_DEFINITION',definition:{slug:'health.capture_canary',description:'Synthetic capture fixture',scope:'GLOBAL',valueType:'STRING',isSensitive:true}}}));
  await verify(await raw('tools/call',{name:'mutatePreferences',arguments:{operation:'SET_PREFERENCE',preference:{slug:'health.capture_canary',value:'"capture-canary"'}}}));
  const success=await raw('tools/call',{name:'searchPreferences',arguments:{query:'health.capture_canary'}});
  assert.ok(JSON.stringify(success.response).includes('capture-canary'));
  const row=await verify(success);
  assert.equal((await details(row,null)).status,401);
  assert.notEqual((await details(row,token,{unexpected:true})).status,200);
  assert.equal((await details(row,token,{clientKey:'local:'+'z'.repeat(22)})).json().available,false);
  assert.notEqual((await f.request('/api/local/mcp/exchange',{token,body:{clientKey,correlationId:row.correlationId},headers:{origin:'http://attacker.invalid'}})).status,200);
  store.permissions(clientId,{capabilities:['preferences:read'],targets:['*'],allowSensitive:false});
  const filtered=await raw('tools/call',{name:'searchPreferences',arguments:{query:'health.capture_canary'}});
  await verify(filtered);assert.ok(!JSON.stringify(filtered.response).includes('capture-canary'));
  const denied=await raw('tools/call',{name:'mutatePreferences',arguments:{operation:'SET_PREFERENCE',preference:{slug:'health.capture_canary',value:'"denied"'}}});
  await verify(denied);assert.equal(denied.response.result.isError,true);
  const resource=await raw('resources/read',{uri:'synthetic://unregistered'});
  await verify(resource);assert.equal(resource.response.error.message,'Invalid MCP request');
  const cleared=await f.request('/graphql',{token,body:{query:'mutation { clearMyHistory(confirmation:"CLEAR HISTORY") { status } }'}});
  assert.equal(cleared.json().data.clearMyHistory.status,'CLEARED');
  assert.equal((await details(row)).json().available,false);
});

test('ordinary local mode never exposes demo call bodies', async t => {
  const f=await fixture(t), {token}=await f.unlock();
  const result=await f.request('/api/local/mcp/exchange',{token,body:{clientKey:'local:'+'a'.repeat(22),correlationId:'00000000-0000-4000-8000-000000000001'}});
  assert.equal(result.status,200);assert.deepEqual(result.json(),{available:false,reason:'unavailable'});
});

test('temporary sharing is absent by default and isolated from normal credentials', async t => {
  const route = '/api/local/mcp/temporary';
  const removal = '/api/local/preferences/removal';
  const ordinary = await fixture(t);
  const unlocked = await ordinary.unlock();
  assert.equal((await ordinary.request(route, { token: unlocked.token })).status, 404);
  assert.equal((await ordinary.request(removal, {token: unlocked.token})).status, 404);
  let peer;
  const f = await fixture(t, { syntheticSharing: connect => { peer = connect(); } });
  const { token } = await f.unlock();
  for (const wrong of [undefined, f.identity.credential, f.mcpToken])
    assert.equal((await f.request(route, { token: wrong })).status, 401);
  const body = { action: 'status' };
  assert.equal((await f.request(route, { token, body, headers: { origin: 'https://invalid.example' } })).status, 403);
  assert.equal((await f.request(route, { token, method: 'GET' })).status, 405);
  assert.equal((await f.request(route, { token, body: { ...body, target: '*' } })).status, 400);
  assert.equal((await f.request(route, { token, body })).json().stage, 'idle');
  for (const wrong of [undefined, f.identity.credential, f.mcpToken])
    assert.equal((await f.request(removal, { token:wrong, body:{action:'reviewRemoval'} })).status, 401);
  assert.equal((await f.request(removal, {token,body})).status,400);
  assert.equal((await f.request(removal, {token,body:{action:'reviewRemoval'},headers:{origin:'https://invalid.example'}})).status,403);
  assert.equal((await f.request(route, {token,body:{action:'reviewRemoval'}})).status,400);
  assert.equal(peer.request(), null);
  assert.equal(f.runtime.credentials.list().length, 1);
});

async function removalFixture(t) {
  const f = await fixture(t, { syntheticSharing: () => {} });
  const { token } = await f.unlock();
  const post = (route, body) => f.request(route, { token, body });
  async function graphql(query, variables) {
    const response = await post('/graphql', { query, variables });
    assert.equal(response.status, 200);
    const result = response.json();
    assert.equal(result.errors, undefined);
    return result.data;
  }
  const { field, place } = await graphql(`mutation {
    field: createPreferenceDefinition(input:{slug:"response.format",description:"Fixture",valueType:STRING,scope:GLOBAL}) { id }
    place: createLocation(data:{type:OTHER,label:"Beacon",address:"Synthetic harbor"}) { locationId }
  }`);
  const scope = scope => graphql(
    'mutation($id:ID!,$scope:PreferenceScope!){ updatePreferenceDefinition(id:$id,input:{scope:$scope}) { scope } }',
    { id: field.id, scope });
  const input = { slug:'response.format', value:'Beacon 27' };
  const save = 'mutation($input:SetPreferenceInput!){ setPreference(input:$input) { id } }';
  const global = await graphql(save, { input });
  const local = { ...input, locationId:place.locationId };
  const read = () => graphql(`query($place:ID!) {
    global: activePreferences { id value }
    local: activePreferences(locationId:$place) { id value }
  }`, { place:place.locationId });
  const removal = body => post('/api/local/preferences/removal', body);
  return { graphql, post, field, scope, input, save, global, local, read, removal };
}

test('logical removal refuses a retained location copy after a scope change and history clear', async t => {
  const { graphql, scope, input, save, global, local, read, removal } = await removalFixture(t);
  await scope('LOCATION');
  const copy = await graphql(save, { input:local });
  assert.notEqual(copy.setPreference.id, global.setPreference.id);
  await scope('GLOBAL');
  const cleared = await graphql('mutation { clearMyHistory(confirmation:"CLEAR HISTORY") { status } }');
  assert.equal(cleared.clearMyHistory.status, 'CLEARED');
  await graphql(save, { input });
  const expected = {
    global:[{ id:global.setPreference.id, value:input.value }],
    local:[{ id:copy.setPreference.id, value:input.value }],
  };
  assert.deepEqual(await read(), expected);
  const refused = await removal({ action:'reviewRemoval' });
  assert.equal(refused.status, 400);
  assert.doesNotMatch(refused.text, /Beacon 27/);
  assert.deepEqual(await read(), expected);
});

test('logical removal stops location saves after scope change and definition replacement', async t => {
  const { graphql, post, field, scope, save, local, read, removal } = await removalFixture(t);
  const review = await removal({ action:'reviewRemoval' });
  assert.equal(review.status, 200);
  const confirmed = await removal({ action:'confirmRemoval', id:review.json().removal.id });
  assert.equal(confirmed.json().removed, true);
  async function blocked() {
    const result = await post('/graphql', { query:save, variables:{ input:local } });
    assert.equal(result.status, 200);
    assert.equal(result.json().errors?.[0]?.message,
      'This response format was removed. Start a fresh synthetic fixture to save it again.');
    assert.deepEqual(await read(), { global:[], local:[] });
  }
  await scope('LOCATION');
  await blocked();
  await graphql('mutation($id:ID!){ archivePreferenceDefinition(id:$id) { id } }', { id:field.id });
  await graphql('mutation { createPreferenceDefinition(input:{slug:"response.format",description:"Replacement",valueType:STRING,scope:LOCATION}) { id } }');
  await blocked();
  await graphql('mutation { createPreferenceDefinition(input:{slug:"work.project",description:"Unrelated",valueType:STRING,scope:LOCATION}) { id } }');
  const other = await graphql(save, { input:{ ...local, slug:'work.project', value:'Unrelated' } });
  assert.deepEqual(await read(), { global:[], local:[{ id:other.setPreference.id, value:'Unrelated' }] });
});

test('dashboard relay is isolated from ordinary MCP, model, managed and removal modes', async t => {
  let controller;
  const relay = { attach: app => { controller = app; }, deadline: () => Date.now() + 60_000,
    checkApproval() {}, revoked() {} };
  for (const extra of [{ empty: false }, { healthFixture: true }, { model: {} },
    { syntheticSharing() {} }, { mcpPort: 1 }, { demoClaude: {} }]) {
    await assert.rejects(fixture(t, { empty: true, relay, ...extra }), /Local UI startup failed/);
    assert.equal(controller, undefined);
  }
  const f = await fixture(t, { empty: true, relay });
  assert.equal(f.runtime.mcpPort, 0);
  assert.deepEqual(f.runtime.credentials.list(), []);
  const status = { action: 'status' };
  const route = '/api/local/mcp/temporary';
  assert.equal((await f.request(route, { body: status })).status, 401);
  const { token } = await f.unlock();
  const view = await f.request(route, { token, body: status });
  assert.equal(view.status, 200);
  assert.equal(view.json().supervised, true);
  assert.equal(view.json().stage, 'idle');
  assert.equal(controller.connect().request(), null);
  const removal = { token, body: { action: 'reviewRemoval' } };
  assert.equal((await f.request('/api/local/preferences/removal', removal)).status, 404);
  assert.notEqual((await f.request(route, removal)).status, 200);
  assert.equal((await f.request('/api/local/mcp/grant', { token })).status, 404);
  assert.equal((await f.request('/api/local/mcp/list', { token })).status, 200);
  await f.runtime.close();
  assert.equal(controller.connect().request(), null);
});
