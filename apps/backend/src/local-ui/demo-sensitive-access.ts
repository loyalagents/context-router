import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { SqliteMcpCredentials } from '../infrastructure/storage/sqlite/sqlite-mcp-credentials';
import type { LocalMcpAuthoritySnapshot, LocalMcpCredential, LocalMcpClientSummary } from '../mcp/local/local-mcp-credentials';
import { permissionEvaluator, type EditableAuthority } from './local-ui-mcp-permissions';

const duration = 30 * 60 * 1000;
const opaque = () => randomBytes(16).toString('hex');
type Clocks = { elapsed(): number; wall(): number };
export type DemoSensitiveBinding = { principalId: string; storeId: string; installationId: string };
type Allowance = { id: string; requestedRevision: string; authorityRevision: string; generation: number; elapsedDeadline: number; wallDeadline: number };

/** Per-connection state, owned only by the verified managed-demo service. */
class ClientSensitiveAccess {
  private revision = opaque();
  private observedAuthority?: string;
  private allowance?: Allowance;
  constructor(
    private readonly credentials: SqliteMcpCredentials,
    private readonly principal: string,
    private readonly clientId: string,
    private readonly clocks: Clocks = { elapsed: () => performance.now(), wall: () => Date.now() },
  ) {}

  cancel(clientId: string): void {
    if (clientId !== this.clientId) return;
    this.allowance = undefined;
    this.revision = opaque();
  }
  private eligible(client: LocalMcpClientSummary): boolean {
    return client.policy.capabilities.some(capability => ['preferences:read', 'preferences:suggest', 'preferences:write'].includes(capability));
  }
  private lifted<T extends LocalMcpClientSummary>(client: T): T {
    return { ...client, temporarySensitiveRead: true };
  }
  private observe(snapshot: LocalMcpAuthoritySnapshot): Allowance | undefined {
    if (snapshot.client.id !== this.clientId) return;
    if (snapshot.status !== 'AVAILABLE') { this.cancel(this.clientId); this.observedAuthority = undefined; return; }
    if (this.observedAuthority !== snapshot.revision) {
      this.cancel(this.clientId);
      this.observedAuthority = snapshot.revision;
    }
    const grant = this.allowance, elapsed = this.clocks.elapsed(), wall = this.clocks.wall();
    if (grant && (snapshot.client.revoked || !this.eligible(snapshot.client) ||
        grant.authorityRevision !== snapshot.revision || grant.generation !== snapshot.client.generation ||
        !Number.isFinite(elapsed) || !Number.isFinite(wall) || elapsed >= grant.elapsedDeadline || wall >= grant.wallDeadline))
      this.cancel(this.clientId);
    return this.allowance;
  }
  private unavailable() {
    this.cancel(this.clientId); this.observedAuthority = undefined;
    return { available: false as const, state: 'unavailable' as const, canStart: false, revision: this.revision };
  }
  effectiveCredential(credential: LocalMcpCredential): LocalMcpCredential {
    if (credential.id !== this.clientId || credential.principalId !== this.principal) return credential;
    try {
      const snapshot = this.credentials.inspectForUi(this.clientId), grant = this.observe(snapshot);
      if (grant && credential.generation === snapshot.client.generation && !credential.revoked &&
          JSON.stringify(credential.policy) === JSON.stringify(snapshot.client.policy))
        return this.lifted(credential);
    } catch { this.unavailable(); }
    return credential;
  }
  project<T extends LocalMcpAuthoritySnapshot>(snapshot: T): T {
    return this.grantFor(snapshot)
      ? { ...snapshot, client: this.lifted(snapshot.client) }
      : snapshot;
  }
  activeFor(snapshot: LocalMcpAuthoritySnapshot): { expiresAt: string } | undefined {
    const grant = this.grantFor(snapshot);
    return grant ? { expiresAt: new Date(grant.wallDeadline).toISOString() } : undefined;
  }
  private grantFor(snapshot: LocalMcpAuthoritySnapshot): Allowance | undefined {
    if (snapshot.client.id !== this.clientId) return;
    // Inspection can yield before projecting. Only current authority may change
    // the allowance; an old read must neither use nor cancel a newer grant.
    // Card pages omit digests, so also compare their bounded authority content.
    try {
      const current = this.credentials.inspectForUi(this.clientId);
      const grant = this.observe(current);
      return snapshot.status === 'AVAILABLE' && current.status === 'AVAILABLE' &&
        (!snapshot.revision || snapshot.revision === current.revision) &&
        JSON.stringify([snapshot.client, snapshot.grants]) === JSON.stringify([current.client, current.grants])
        ? grant : undefined;
    } catch { this.unavailable(); return; }
  }
  async status() {
    let snapshot: EditableAuthority;
    try {
      const current = this.credentials.editorSnapshot(this.clientId);
      this.observe(current);
      if (current.status !== 'AVAILABLE' || current.catalogStatus !== 'AVAILABLE') return this.unavailable();
      snapshot = current;
    } catch { return this.unavailable(); }
    const fields = [...new Set(snapshot.catalog.filter(row => row.archivedAt === null && row.isSensitive).map(row => row.slug))];
    const evaluate = permissionEvaluator(snapshot, this.credentials, this.principal);
    const lifted = permissionEvaluator({ ...snapshot, client: this.lifted(snapshot.client) }, this.credentials, this.principal);
    let saved = 0, permitted = 0;
    for (const slug of fields) {
      if ((await evaluate(slug)).read) saved++;
      if ((await lifted(slug)).read) permitted++;
    }
    // Evaluation yields. Recheck authority before reporting or admitting a start;
    // another tab may have started/ended an allowance while it was running.
    let fresh: LocalMcpAuthoritySnapshot;
    try { fresh = this.credentials.inspectForUi(this.clientId); }
    catch { return this.unavailable(); }
    const grant = this.observe(fresh);
    if (fresh.status !== 'AVAILABLE') return this.unavailable();
    if (fresh.revision !== snapshot.revision) throw new ConflictException('Permissions changed. Refresh access status.');
    return {
      available: true as const, clientId: this.clientId, revision: this.revision,
      state: grant ? 'active' : saved && saved === fields.length ? 'saved' : saved ? 'partial' : 'blocked',
      canStart: !grant && !snapshot.client.revoked && this.eligible(snapshot.client) &&
        permitted > saved,
      ...(grant ? { allowanceId: grant.id, expiresAt: new Date(grant.wallDeadline).toISOString() } : {}),
    };
  }
  async start(revision: unknown, revalidate: () => void, record: RecordTransition) {
    if (typeof revision !== 'string' || !/^[a-f0-9]{32}$/.test(revision)) throw new BadRequestException('Invalid access revision');
    const status = await this.status();
    revalidate();
    const snapshot = this.credentials.inspectForUi(this.clientId), active = this.observe(snapshot);
    if (active && (revision === active.requestedRevision || revision === this.revision)) return this.status();
    if (revision !== this.revision || revision !== status.revision) throw new ConflictException('Access changed. Refresh before allowing.');
    if (!status.canStart || snapshot.status !== 'AVAILABLE' || snapshot.client.revoked || !this.eligible(snapshot.client))
      throw new BadRequestException('Saved permissions do not support temporary sensitive reads');
    this.allowance = { id: opaque(), requestedRevision: revision, authorityRevision: snapshot.revision,
      generation: snapshot.client.generation, elapsedDeadline: this.clocks.elapsed() + duration, wallDeadline: this.clocks.wall() + duration };
    this.revision = opaque();
    record({ clientId: this.clientId, action: 'temporary-sensitive-start', expiresAt: new Date(this.allowance.wallDeadline).toISOString() });
    return this.status();
  }
  async end(allowanceId: unknown, revalidate: () => void, record: RecordTransition) {
    if (typeof allowanceId !== 'string' || !/^[a-f0-9]{32}$/.test(allowanceId)) throw new BadRequestException('Invalid allowance');
    revalidate();
    if (!this.allowance || allowanceId !== this.allowance.id) throw new ConflictException('Access changed. Refresh before ending.');
    // Expired or invalidated authority is no longer an active allowance.
    const current = this.credentials.inspectForUi(this.clientId);
    if (!this.observe(current)) throw new ConflictException('Access changed. Refresh before ending.');
    this.cancel(this.clientId);
    record({ clientId: this.clientId, action: 'temporary-sensitive-end' });
    return this.status();
  }
}

export type SensitiveAccessTransition = { clientId: string; action: 'temporary-sensitive-start' | 'temporary-sensitive-end'; expiresAt?: string };
type RecordTransition = (event: SensitiveAccessTransition) => void;
/** In-memory read allowances for clients in this exact admitted demo store. */
export class DemoSensitiveAccess {
  private readonly clients = new Map<string, ClientSensitiveAccess>();
  constructor(private readonly credentials: SqliteMcpCredentials, private readonly principal: string,
    private readonly clocks: Clocks = { elapsed: () => performance.now(), wall: () => Date.now() }) {}
  private client(id: unknown): ClientSensitiveAccess {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(id)) throw new BadRequestException('Invalid client');
    if (!this.clients.has(id)) {
      // Only real clients from the bound store may allocate allowance state.
      this.credentials.inspectForUi(id);
      this.clients.set(id, new ClientSensitiveAccess(this.credentials, this.principal, id, this.clocks));
    }
    return this.clients.get(id)!;
  }
  cancel(id: string): void { this.clients.get(id)?.cancel(id); }
  effectiveCredential(credential: LocalMcpCredential): LocalMcpCredential {
    return this.clients.get(credential.id)?.effectiveCredential(credential) ?? credential;
  }
  project<T extends LocalMcpAuthoritySnapshot>(snapshot: T): T { return this.clients.get(snapshot.client.id)?.project(snapshot) ?? snapshot; }
  activeFor(snapshot: LocalMcpAuthoritySnapshot) { return this.clients.get(snapshot.client.id)?.activeFor(snapshot); }
  status(id: unknown) { return this.client(id).status(); }
  start(id: unknown, revision: unknown, revalidate: () => void, record: RecordTransition = () => {}) {
    return this.client(id).start(revision, revalidate, record);
  }
  end(id: unknown, allowanceId: unknown, revalidate: () => void, record: RecordTransition = () => {}) {
    return this.client(id).end(allowanceId, revalidate, record);
  }
}
