import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { backend, configuration } from '../../../examples/demo-10-2026/runtime.mjs';
import { connect, call } from '../../backend/scripts/demo/mcp-import.mjs';
import { loadBundledSeed } from '../../backend/scripts/demo/seed.mjs';
const corpus = fileURLToPath(new URL('../../../examples/demo-10-2026/001_user_001', import.meta.url));

test('bundled sensitive profile marks all health Sensitive and preserves other reviewed labels', async () => {
  const { baseline } = await import('../../backend/scripts/demo/domain.mjs');
  const { loadDemoPlan } = await import('../../backend/scripts/demo/records.mjs');
  const seed = await loadBundledSeed(corpus), legacy = await loadDemoPlan(corpus);
  assert.equal(seed.plan.demoProfile, 'sensitive-v1');
  assert.equal(seed.plan.total, 201); assert.equal(seed.plan.entries.length, 192);
  assert.equal(seed.plan.entries.filter(e => !e.definition.isSensitive).length, 87);
  assert.equal(seed.plan.entries.filter(e => e.definition.isSensitive).length, 105);
  assert.equal(seed.plan.entries.filter(e => e.definition.slug.startsWith('health.') && e.definition.isSensitive).length, 25);
  for (let i = 0; i < legacy.entries.length; i++) {
    const expected = structuredClone(legacy.entries[i]);
    if (expected.definition.slug.startsWith('health.')) expected.definition.isSensitive = true;
    assert.deepEqual(seed.plan.entries[i], expected);
  }
  assert.equal(legacy.demoProfile, undefined);
  assert.deepEqual(seed.plan.sources, legacy.sources);
  for (const role of ['agentA','agentB','agentC']) assert.equal(baseline(seed.plan)[role].policy.allowSensitive, false);
  assert.ok(baseline(seed.plan).agentB.policy.targets.includes('health.demo001.*'));
  assert.deepEqual(baseline(seed.plan).agentB.grants, []);
  assert.deepEqual(baseline({...legacy,demoProfile:'health-v1'}).agentB.policy.sensitiveReadDeniedTargets, ['health.demo001.*']);
  assert.equal(baseline(legacy).agentA.policy.allowSensitive, true);
  assert.throws(() => baseline({ ...seed.plan, demoProfile: 'unknown' }));
});

test('shared managed seed uses real MCP, revokes importer, preserves edits on reopen and rejects old tokens in a fresh store', async t => {
  const { seedDemo, readDemoGeneration, readDemoSensitiveBinding, verifyDemoBaseline } = await import('../../backend/scripts/demo/domain.mjs');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cr-managed-demo-source-'))), b = backend();
  const seed = await loadBundledSeed(corpus), installationId = 'a'.repeat(32);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  async function prepare(name) {
    const store = path.join(root, name), directory = path.join(root, `${name}-evidence`);
    await fs.mkdir(store, { mode: 0o700 }); await fs.mkdir(directory, { mode: 0o700 }); await fs.mkdir(path.join(directory, 'exports'), { mode: 0o700 });
    const config = configuration(store), identity = b.createSqliteIdentityRuntime(config, true);
    await identity.service.initialize();
    const ready = await identity.service.verifyReadyState();
    new b.SqliteMcpCredentials(identity.database, ready.state.principalId).upgrade();
    const receipt = await seedDemo({ configuration: config, directory, seed, storeId: name.padEnd(32, '0'), installationId });
    return { config, directory, receipt };
  }
  const one = await prepare('b');
  assert.deepEqual(await readDemoSensitiveBinding({ ...one, installationId, storeId: one.receipt.storeId }), {
    principalId: one.receipt.principalId, storeId: one.receipt.storeId, installationId,
  });
  await assert.rejects(readDemoSensitiveBinding({ ...one, installationId: 'd'.repeat(32) }));
  const seededIdentity = b.createSqliteIdentityRuntime(one.config);
  const seededState = await seededIdentity.service.verifyReadyState();
  const seededClients = new b.SqliteMcpCredentials(seededIdentity.database, seededState.state.principalId).list();
  assert.equal(seededClients.find(client => client.id === one.receipt.clients.agentB).label, 'Claude Code — reader');
  assert.equal(seededClients.find(client => client.id === one.receipt.clients.agentA).label, 'Codex — writer');
  assert.equal((await verifyDemoBaseline(one)).active, 192);
  let runtime = await b.createLocalMcpApplication(one.config, { port: 0 }), a, reader;
  try {
    a = await connect(runtime.port, path.join(one.directory, 'exports/agent-a.token'));
    reader = await connect(runtime.port, path.join(one.directory, 'exports/agent-b.token'));
    const supplemented = seed.plan.entries.filter(e => e.preference.evidence.sourceRecord.provenance.source === 'synthetic-i9-demo');
    assert.equal(supplemented.length, 6);
    for (const entry of supplemented) {
      const found = await call(reader, 'searchPreferences', { query: entry.definition.slug });
      assert.equal(found.active.count, 0);
    }
    assert.equal((await call(reader, 'searchPreferences', { query: 'health.demo001.' })).active.count, 0);
    assert.equal((await call(reader, 'searchPreferences', { query: 'finance.demo001.' })).active.count, 0);
    let visible = 0;
    for (const source of seed.plan.sources) visible += (await call(reader, 'searchPreferences', { query: source.file.slice(0, -6) + '.demo001.' })).active.count;
    assert.equal(visible, 87); // Individual searches have an intentional 100-result cap.
    const credentials = new b.SqliteMcpCredentials(seededIdentity.database, seededState.state.principalId);
    const authority = credentials.inspectForUi(one.receipt.clients.agentB);
    credentials.permissions(one.receipt.clients.agentB, { ...authority.client.policy, allowSensitive: false });
    let standardVisible = 0;
    for (const source of seed.plan.sources) standardVisible += (await call(reader, 'searchPreferences', { query: source.file.slice(0, -6) + '.demo001.' })).active.count;
    assert.equal(standardVisible, 87);
    assert.equal((await call(reader, 'searchPreferences', { query: 'home.demo001.memory_7345a4d3d9334175ae5a91b647f56953' })).active.count, 1);
    assert.equal((await call(reader, 'searchPreferences', { query: 'home.demo001.memory_1519761cd72343c8ab2bdc7a99c8ac22' })).active.count, 0);
    credentials.permissions(one.receipt.clients.agentB, authority.client.policy);
    assert.deepEqual(credentials.inspectForUi(one.receipt.clients.agentB).grants, authority.grants);
    credentials.permissions(one.receipt.clients.agentA, { ...credentials.inspectForUi(one.receipt.clients.agentA).client.policy, allowSensitive: true });
    const slug = 'home.demo001.presenter_note';
    await call(a, 'mutatePreferences', { operation: 'CREATE_DEFINITION', definition: { slug, displayName: 'Presenter note', description: 'Explicit rehearsal addition', valueType: 'STRING', scope: 'GLOBAL', isSensitive: true } });
    await call(a, 'mutatePreferences', { operation: 'SET_PREFERENCE', preference: { slug, value: JSON.stringify('explicit rehearsal note') } });
    const fresh = await call(reader, 'searchPreferences', { query: slug });
    assert.equal(fresh.active.count, 0);
    credentials.permissions(one.receipt.clients.agentA, { ...credentials.inspectForUi(one.receipt.clients.agentA).client.policy, allowSensitive: false });
    await assert.rejects(connect(runtime.port, path.join(one.directory, 'exports/importer.token')));
  } finally { await a?.close(); await reader?.close(); await runtime.close(); }
  await b.waitForNativeOwners?.();
  assert.deepEqual(await readDemoGeneration({ ...one, installationId }), one.receipt);
  await assert.rejects(verifyDemoBaseline(one), /membership/);
  const two = await prepare('c');
  runtime = await b.createLocalMcpApplication(two.config, { port: 0 });
  try { await assert.rejects(connect(runtime.port, path.join(one.directory, 'exports/agent-a.token'))); }
  finally { await runtime.close(); }
});

test('orderly seed cancellation settles one entry, revokes importer and retains a non-publishable candidate',async t=>{
 const {seedDemo}=await import('../../backend/scripts/demo/domain.mjs');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'cr-demo-cancel-'))),b=backend();t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const directory=path.join(root,'evidence');await fs.mkdir(directory,{mode:0o700});await fs.mkdir(path.join(directory,'exports'),{mode:0o700});
 const config=configuration(root),identity=b.createSqliteIdentityRuntime(config,true);await identity.service.initialize();const ready=await identity.service.verifyReadyState();new b.SqliteMcpCredentials(identity.database,ready.state.principalId).upgrade();
 const controller=new AbortController();let completed=0;
 await assert.rejects(seedDemo({configuration:config,directory,seed:await loadBundledSeed(corpus),storeId:'c'.repeat(32),installationId:'a'.repeat(32)},{signal:controller.signal,onProgress:progress=>{completed=progress.completed;controller.abort();}}),/never be replayed/);
 assert.equal(completed,1);await assert.rejects(fs.access(path.join(directory,'generation.json')));
 const failed=JSON.parse(await fs.readFile(path.join(directory,'failed.json')));assert.equal(failed.importerRevoked,true);assert.equal(failed.partialStateRetained,true);
 const reopened=b.createSqliteIdentityRuntime(config),state=await reopened.service.verifyReadyState();const clients=new b.SqliteMcpCredentials(reopened.database,state.state.principalId).list();assert.equal(clients.length,1);assert.equal(clients[0].revoked,true);await b.waitForNativeOwners();
});
