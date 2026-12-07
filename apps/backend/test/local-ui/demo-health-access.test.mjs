import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
require('reflect-metadata');
const { DemoSensitiveAccess } = require('../../dist/local-ui/demo-sensitive-access.js');
const { LocalMcpAuthGuard } = require('../../dist/mcp/local/local-mcp-auth.guard.js');

function fixture() {
  const principal = 'p'.repeat(43), id = 'b'.repeat(22);
  let elapsed = 0, wall = 1700000000000, unavailable = false;
  const client = { id, label: 'Claude', generation: 1, revoked: false, policy: {
    capabilities: ['preferences:read'], targets: ['health.demo001.*', 'home.demo001.*'],
    allowSensitive: false,
  } };
  const catalog = ['health.demo001.routine', 'health.demo001.private', 'health.demo001.other', 'home.demo001.private', 'finance.demo001.private'].map((slug, i) => ({
    id: String(i), slug, namespace: 'USER', ownerUserId: principal, isSensitive: i !== 0,
    archivedAt: null, displayName: null, displayNameTruncated: false,
  }));
  const snapshot = { status: 'AVAILABLE', catalogStatus: 'AVAILABLE', client, grants: [], catalog,
    definitions: catalog, revision: 'a'.repeat(64), adminRevision: 'a'.repeat(64), catalogRevision: 'c'.repeat(64) };
  const credentials = {
    inspectForUi: (selected) => { if (selected !== id || unavailable) throw Error('unavailable'); return structuredClone(snapshot); },
    editorSnapshot: (selected) => { if (selected !== id || unavailable) throw Error('unavailable'); return structuredClone(snapshot); },
  };
  const clocks = { elapsed: () => elapsed, wall: () => wall };
  const service = new DemoSensitiveAccess(credentials, principal, clocks);
  const credential = () => ({ ...structuredClone(client), principalId: principal });
  return { service, snapshot, client, credential, credentials, principal, id, clocks,
    advance: (ms) => { elapsed += ms; wall += ms; },
    wall: (ms) => { wall += ms; }, unavailable: () => { unavailable = true; },
    change: () => { snapshot.revision = (snapshot.revision[0] === 'a' ? 'd' : 'a').repeat(64); },
  };
}
test('30-minute allowance is connection-bound, ephemeral and visible to fresh contexts in the same session', async () => {
  const f = fixture(), baseline = structuredClone(f.client.policy);
  const guard = new LocalMcpAuthGuard(f.credentials, credential => f.service.effectiveCredential(credential));
  assert.equal(guard.context(f.credential()).client.temporarySensitiveRead, undefined);
  const blocked = await f.service.status(f.id); assert.equal(blocked.state, 'blocked'); assert.equal(blocked.canStart, true);
  let revalidated = 0;
  const active = await f.service.start(f.id, blocked.revision, () => revalidated++);
  assert.equal(active.state, 'active'); assert.equal(revalidated, 1);
  assert.equal(Date.parse(active.expiresAt) - f.clocks.wall(), 1800000);
  assert.equal(guard.context(f.credential()).client.temporarySensitiveRead, true);
  for (const foreign of [{ ...f.credential(), id: 'c'.repeat(22) }, { ...f.credential(), principalId: 'q'.repeat(43) }])
    assert.deepEqual(f.service.effectiveCredential(foreign), foreign);
  assert.deepEqual(f.client.policy, baseline);
  const restarted = new DemoSensitiveAccess(f.credentials, f.principal, f.clocks);
  assert.equal((await restarted.status(f.id)).state, 'blocked');
  f.advance(1799999); assert.equal((await f.service.status(f.id)).state, 'active');
  f.advance(1); assert.equal((await f.service.status(f.id)).state, 'blocked');
  assert.equal(guard.context(f.credential()).client.temporarySensitiveRead, undefined);
  await assert.rejects(f.service.start(f.id, blocked.revision, () => {}));
});
test('duplicate/concurrent starts do not extend; stale end cannot cancel a newer allowance', async () => {
  const f = fixture(), status = await f.service.status(f.id);
  const [a, b] = await Promise.all([f.service.start(f.id, status.revision, () => {}), f.service.start(f.id, status.revision, () => {})]);
  assert.equal(a.allowanceId, b.allowanceId); assert.equal(a.expiresAt, b.expiresAt);
  f.advance(5000);
  assert.equal((await f.service.start(f.id, status.revision, () => {})).expiresAt, a.expiresAt);
  await f.service.end(f.id, a.allowanceId, () => {});
  await assert.rejects(f.service.start(f.id, status.revision, () => {}));
  const fresh = await f.service.status(f.id), next = await f.service.start(f.id, fresh.revision, () => {});
  await assert.rejects(f.service.end(f.id, a.allowanceId, () => {}));
  assert.equal((await f.service.status(f.id)).allowanceId, next.allowanceId);
  await assert.rejects(f.service.end(f.id, next.allowanceId, () => { throw Error('session expired'); }));
  assert.equal((await f.service.status(f.id)).state, 'active');
});
test('stale inspection projections cannot cancel a newer allowance', async () => {
  const f = fixture(), stale = structuredClone(f.snapshot);
  f.client.label = 'Renamed'; f.change();
  const before = await f.service.status(f.id), active = await f.service.start(f.id, before.revision, () => {});
  // An inspect request captured the old authority, then yielded while computing
  // its summary. A different tab granted access against the new authority.
  assert.equal(f.service.project(stale).client.temporarySensitiveRead, undefined);
  assert.equal(f.service.activeFor(stale), undefined);
  assert.equal((await f.service.status(f.id)).allowanceId, active.allowanceId);
  assert.equal(f.service.project(f.snapshot).client.temporarySensitiveRead, true);
  assert.equal(f.service.activeFor(f.snapshot).expiresAt, active.expiresAt);
  const staleCard = { ...stale, revision: '' };
  assert.equal(f.service.activeFor(staleCard), undefined);
  assert.equal((await f.service.status(f.id)).allowanceId, active.allowanceId);
});
test('global flags, targets, explicit denies, revoked/rotated clients and authority failure stay authoritative', async () => {
  for (const mutate of [
    f => { f.client.policy.allowSensitive = true; },
    f => { f.client.policy.targets = ['home.demo001.*']; },
    f => { f.snapshot.grants = [{ id: 'deny', target: 'health.demo001.*', action: 'READ', effect: 'DENY' }]; },
    f => { f.client.revoked = true; }, f => { f.client.generation++; },
    f => { f.client.label = 'Renamed'; }, f => { f.client.policy.capabilities = ['preferences:write']; },
    f => { f.unavailable(); },
  ]) {
    const f = fixture(), before = await f.service.status(f.id); await f.service.start(f.id, before.revision, () => {});
    mutate(f); f.change();
    const credential = f.credential();
    assert.deepEqual(f.service.effectiveCredential(credential).policy, credential.policy);
    assert.notEqual((await f.service.status(f.id)).state, 'active');
  }
});
test('status reports actual saved, partial, blocked and unavailable authority instead of guessing from a flag', async () => {
  const f = fixture(); f.client.policy.allowSensitive = true; f.change();
  assert.equal((await f.service.status(f.id)).state, 'partial');
  assert.equal((await f.service.status(f.id)).canStart, false);
  f.snapshot.grants = [{ id: 'deny', target: 'health.demo001.private', action: 'READ', effect: 'DENY' }]; f.change();
  assert.equal((await f.service.status(f.id)).state, 'partial');
  f.client.policy.allowSensitive = false; f.change();
  assert.equal((await f.service.status(f.id)).state, 'blocked');
  assert.equal((await f.service.status(f.id)).canStart, true);
  f.unavailable(); assert.equal((await f.service.status(f.id)).state, 'unavailable');
});
test('server clocks, revalidation and explicit cancellation govern the allowance', async () => {
  for (const forward of [false, true]) {
    const f = fixture(), before = await f.service.status(f.id);
    await assert.rejects(f.service.start(f.id, before.revision, () => { throw Error('session expired'); }));
    assert.equal((await f.service.status(f.id)).state, 'blocked');
    await f.service.start(f.id, before.revision, () => {});
    if (forward) f.wall(1800000); else { f.wall(-3600000); f.advance(1800000); }
    assert.equal((await f.service.status(f.id)).state, 'blocked');
  }
  const f = fixture(), before = await f.service.status(f.id); await f.service.start(f.id, before.revision, () => {});
  f.service.cancel('c'.repeat(22)); assert.equal((await f.service.status(f.id)).state, 'active');
  f.service.cancel(f.id); assert.equal((await f.service.status(f.id)).state, 'blocked');
});

test('temporary reads retain saved mutation restrictions and independent agents', async () => {
  const f = fixture();
  f.client.policy.capabilities = ['preferences:write', 'preferences:define'];
  const other = structuredClone(f.snapshot); other.client.id = 'c'.repeat(22);
  const firstInspect = f.credentials.inspectForUi, firstEditor = f.credentials.editorSnapshot;
  f.credentials.inspectForUi = id => id === other.client.id ? structuredClone(other) : firstInspect(id);
  f.credentials.editorSnapshot = id => id === other.client.id ? structuredClone(other) : firstEditor(id);
  const before = await f.service.status(f.id), peerBefore = await f.service.status(other.client.id);
  await assert.rejects(f.service.start(other.client.id, before.revision, () => {}));
  await f.service.start(f.id, before.revision, () => {});
  assert.equal((await f.service.status(other.client.id)).state, 'blocked');
  const { permissionEvaluator } = require('../../dist/local-ui/local-ui-mcp-permissions.js');
  const evaluate = permissionEvaluator(f.service.project(f.snapshot), f.credentials, f.principal);
  assert.deepEqual(await evaluate('health.demo001.private'), {read:true, suggest:false, write:false, define:false});
  assert.deepEqual(await evaluate('health.demo001.routine'), {read:true, suggest:true, write:true, define:true});
  assert.deepEqual(await evaluate('finance.demo001.private'), {read:false, suggest:false, write:false, define:false});
  const peer = await f.service.start(other.client.id, peerBefore.revision, () => {});
  await assert.rejects(f.service.end(f.id, peer.allowanceId, () => {}));
  assert.equal((await f.service.status(f.id)).state, 'active');
  assert.equal((await f.service.status(other.client.id)).state, 'active');
});

test('audit records committed transitions once even when status response fails', async () => {
  const f = fixture(), events = [], before = await f.service.status(f.id);
  const record = event => events.push(event);
  const active = await f.service.start(f.id, before.revision, () => {}, record);
  await f.service.start(f.id, before.revision, () => {}, record);
  assert.equal(events.length, 1); assert.equal(events[0].action, 'temporary-sensitive-start');
  assert.equal(events[0].expiresAt, active.expiresAt);
  await assert.rejects(f.service.end(f.id, 'e'.repeat(32), () => {}, record));
  assert.equal(events.length, 1);
  await f.service.end(f.id, active.allowanceId, () => {}, record);
  assert.equal(events.length, 2); assert.equal(events[1].action, 'temporary-sensitive-end');
  const status = await f.service.status(f.id);
  await f.service.start(f.id, status.revision, () => {}, event => { events.push(event); f.unavailable(); });
  assert.equal(events.length, 3, 'committed transition survives a failed response read');
});
