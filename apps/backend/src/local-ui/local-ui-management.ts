import { SessionPermissionActivity, permissionChanges, type PermissionChange, type PermissionActivity } from './session-permission-activity';
import { setImmediate as yieldToRequests } from 'node:timers/promises';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { SqliteMcpCredentials } from '../infrastructure/storage/sqlite/sqlite-mcp-credentials';
import { McpAuthorizationService } from '../mcp/auth/mcp-authorization.service';
import { LocalMcpAuthGuard } from '../mcp/local/local-mcp-auth.guard';
import { PermissionGrantService } from '../modules/permission-grant/permission-grant.service';
import { validLocalMcpTarget, validateLocalMcpPolicy, validateLocalMcpGrantEdits, requireSensitiveRestrictionField, type LocalMcpAuthoritySnapshot } from '../mcp/local/local-mcp-credentials';
import { isSensitiveReadRestricted } from '../mcp/types/mcp-authorization.types';
import type { DemoMcpExchanges } from '../mcp/local/demo-mcp-exchanges';
import type { DemoSensitiveAccess, SensitiveAccessTransition } from './demo-sensitive-access';
import { requireEditable, summarizePermissions, previewPermissions } from './local-ui-mcp-permissions';

/** Browser administration reads one bounded SQLite snapshot, then uses MCP's evaluator. */
export class LocalUiManagement {
  private readonly activity = new SessionPermissionActivity();
  private recordChange(id: string, action: PermissionActivity['action'], changes: () => PermissionChange[], expiresAt?: string) {
    // A presentation failure must never turn a committed authority change into an error.
    try { return this.activity.record(id, action, changes(), expiresAt); } catch { return null; }
  }
  constructor(
    private readonly credentials: SqliteMcpCredentials,
    private readonly principalId: string,
    private readonly sensitiveAccess?: DemoSensitiveAccess,
    private readonly exchanges?: DemoMcpExchanges,
  ) {}
  private allowUnderMaximum(
    snapshot: Extract<LocalMcpAuthoritySnapshot, { status: 'AVAILABLE' }>,
    target: string,
    action: string,
  ): boolean {
    const authorization = new McpAuthorizationService(
      new PermissionGrantService({
        findMatchingGrants: async () => [],
        findByUserClientAction: async () => [],
      }),
    );
    const context = new LocalMcpAuthGuard(this.credentials).context({
      ...snapshot.client,
      principalId: this.principalId,
    });
    const grantClient = {
      ...context.client,
      policy: { ...context.client.policy, localTargets: [target] },
    };
    // For exact/prefix/universal patterns, their representatives include an intersection
    // whenever one exists. Both memberships and capability chains use the MCP evaluator.
    const candidates = [target, ...snapshot.client.policy.targets].map(
      (rule) =>
        rule === '*'
          ? '_authority_probe.value'
          : rule.endsWith('.*')
            ? `${rule.slice(0, -1)}_authority_probe`
            : rule,
    );
    const access = {
      resource: 'preferences' as const,
      action: action.toLowerCase() as 'read' | 'suggest' | 'write' | 'define',
    };
    if (!['READ', 'SUGGEST', 'WRITE', 'DEFINE'].includes(action)) return false;
    if (
      !target.includes('*') &&
      isSensitiveReadRestricted(context.client, target) &&
      snapshot.definitions.some(
        (definition) => definition.slug === target && definition.isSensitive,
      )
    )
      return false;
    return candidates.some(
      (slug) =>
        authorization.canAccess(context.client, access, context.grants, {
          slug,
        }) &&
        authorization.canAccess(grantClient, access, context.grants, { slug }),
    );
  }

  async handle(route: string, body: Record<string, unknown>, revalidate: () => void = () => {}): Promise<unknown> {
    const keys = Object.keys(body).sort().join(',');
    const id = body.id;
    const invalid = () => {
      throw new BadRequestException('Local MCP administration rejected');
    };
    if (route === '/api/local/mcp/exchange') {
      if (keys !== 'clientKey,correlationId' || typeof body.clientKey !== 'string' ||
          !/^local:[A-Za-z0-9_-]{22}$/.test(body.clientKey) || typeof body.correlationId !== 'string' ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(body.correlationId)) return invalid();
      return this.exchanges?.read(body.clientKey, body.correlationId) ?? { available: false, reason: 'unavailable' };
    }
    if (route.startsWith('/api/local/mcp/sensitive-access/')) {
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(id)) return invalid();
      if (route.endsWith('/status') && keys === 'id') return this.sensitiveAccess?.status(id) ?? { available: false, state: 'unavailable', canStart: false };
      if (!this.sensitiveAccess) return invalid();
      const record = (event: SensitiveAccessTransition) => this.recordChange(event.clientId, event.action, () => [{
        kind: 'sensitive', action: 'READ',
        before: event.action === 'temporary-sensitive-start' ? 'Saved permissions' : 'Temporary sensitive reads',
        after: event.action === 'temporary-sensitive-start' ? 'Sensitive reads allowed for 30 minutes within saved scope' : 'Saved permissions',
      }], event.expiresAt);
      if (route.endsWith('/start') && keys === 'id,revision') return this.sensitiveAccess.start(id, body.revision, revalidate, record);
      if (route.endsWith('/end') && keys === 'allowanceId,id') return this.sensitiveAccess.end(id, body.allowanceId, revalidate, record);
      return invalid();
    }
    if (route === '/api/local/mcp/changes') {
      if (keys !== '') return invalid();
      return this.activity.read();
    }
    if (route === '/api/local/mcp/changes/clear') {
      if (keys !== 'sessionId,throughSequence') return invalid();
      revalidate();
      return this.activity.clear(body.sessionId, body.throughSequence);
    }
    if (route === '/api/local/mcp/list') {
      if (keys !== '' && (keys !== 'after' || typeof body.after !== 'string'))
        invalid();
      const page = this.credentials.cardSnapshots(
        body.after as string | undefined,
      );
      const items = [];
      for (const snapshot of page.items) {
        await yieldToRequests();
        const summary =
          snapshot.status === 'AVAILABLE' &&
          snapshot.catalogStatus === 'AVAILABLE'
            ? await summarizePermissions(
                this.sensitiveAccess?.project(snapshot) ?? snapshot,
                this.credentials,
                this.principalId,
              )
            : null;
        items.push({
          ...snapshot.client,
          ruleCount:
            snapshot.status === 'AVAILABLE' ? snapshot.grants.length : null,
          // The card already carries policy.targets. Do not duplicate up to 64
          // maximal targets per client inside the bounded 32-client response.
          summary: summary && {
            level: summary.level,
            total: summary.total,
            counts: summary.counts,
            ruleCount: summary.ruleCount,
          },
          temporarySensitiveAccess: this.sensitiveAccess?.activeFor(snapshot),
        });
      }
      const result = { nextCursor: page.nextCursor, items };
      if (Buffer.byteLength(JSON.stringify(result)) > 512 * 1024)
        return invalid();
      return result;
    }
    if (route === '/api/local/mcp/labels') {
      if (keys !== 'ids') return invalid();
      return this.credentials.labelsForUi(body.ids as string[]);
    }
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(id))
      return invalid();
    if (route === '/api/local/mcp/inspect') {
      if (keys !== 'id' && keys !== 'id,targets') invalid();
      const targets = body.targets === undefined ? [] : body.targets;
      const editor = this.credentials.editorSnapshot(id, targets as string[]);
      const { catalog: _catalog, ...snapshot } = { catalog: undefined, ...editor };
      const summary = editor.status === 'AVAILABLE' && editor.catalogStatus === 'AVAILABLE' ? await summarizePermissions(editor, this.credentials, this.principalId) : undefined;
      if (snapshot.status !== 'AVAILABLE') return snapshot;
      const grants = new PermissionGrantService({
        findMatchingGrants: async (_user, _client, action, prefixes) =>
          snapshot.grants.filter(
            (grant) =>
              grant.action === action && prefixes.includes(grant.target),
          ),
        findByUserClientAction: async (_user, _client, action) =>
          snapshot.grants.filter((grant) => grant.action === action),
      });
      const authorization = new McpAuthorizationService(grants, {
        getAll: async () => snapshot.definitions,
        getDefinitionById: async () => null, // No value/archived-definition claims are made by this projection.
      });
      const context = new LocalMcpAuthGuard(this.credentials).context({
        ...(this.sensitiveAccess?.project(snapshot) ?? snapshot).client,
        principalId: this.principalId,
      });
      const effective = await Promise.all(
        (targets as string[]).map(async (target) => {
          const allowed = async (
            action: 'read' | 'suggest' | 'write' | 'define',
          ) =>
            !snapshot.client.revoked &&
            authorization.canAccessTarget(
              context.client,
              { resource: 'preferences', action },
              context.grants,
              this.principalId,
              { slug: target },
            );
          return {
            target,
            knownDefinition: snapshot.definitions.some(
              (definition) => definition.slug === target,
            ),
            sensitive: snapshot.definitions.some(
              (definition) =>
                definition.slug === target && definition.isSensitive,
            ),
            read: await allowed('read'),
            suggest: await allowed('suggest'),
            write: await allowed('write'),
            define: await allowed('define'),
          };
        }),
      );
      const result = { ...snapshot, effective, summary, temporarySensitiveAccess: this.sensitiveAccess?.activeFor(snapshot) };
      return Buffer.byteLength(JSON.stringify(result)) <= 256 * 1024
        ? result
        : { status: 'AUTHORITY_UNAVAILABLE', client: snapshot.client, adminRevision: snapshot.adminRevision };
    }
    if (route === '/api/local/mcp/targets') {
      if (
        keys !== 'id,query' ||
        typeof body.query !== 'string' ||
        body.query.length > 128
      )
        return invalid();
      const snapshot = this.credentials.editorSnapshot(id);
      requireEditable(snapshot);
      const query = body.query.toLowerCase();
      const categories = new Set<string>();
      for (const field of snapshot.catalog.filter(
        (row) => row.archivedAt === null,
      )) {
        for (
          let at = field.slug.indexOf('.');
          at >= 0 && at + 2 <= 128;
          at = field.slug.indexOf('.', at + 1)
        ) {
          const prefix = field.slug.slice(0, at) + '.*';
          if (validLocalMcpTarget(prefix)) categories.add(prefix);
        }
      }
      const items = [
        {
          kind: 'category',
          target: '*',
          name: 'All fields (including future fields)',
        },
        ...[...categories].sort().map((target) => ({
          kind: 'category',
          target,
          name:
            target.slice(0, -2).replace(/[._]/g, ' ') + ' — prefix ' + target,
        })),
        ...snapshot.catalog
          .filter(
            (row) =>
              row.archivedAt === null &&
              (row.slug + ' ' + (row.displayName ?? ''))
                .toLowerCase()
                .includes(query),
          )
          .map((row) => ({
            kind: 'field',
            ...(validLocalMcpTarget(row.slug) ? { target: row.slug } : {}),
            selectable: validLocalMcpTarget(row.slug),
            displaySlug: row.slug.slice(0, 128),
            displaySlugTruncated: row.slug.length > 128,
            name: row.displayName ?? row.slug.slice(0, 128),
            nameTruncated:
              row.displayName === null
                ? row.slug.length > 128
                : row.displayNameTruncated,
            namespace: row.namespace,
            sensitive: row.isSensitive,
          })),
      ].filter(
        (item) =>
          item.kind === 'field' ||
          ((item.target ?? '') + ' ' + item.name).toLowerCase().includes(query),
      );
      const result = {
        revision: snapshot.revision,
        catalogRevision: snapshot.catalogRevision,
        items: items.slice(0, 32),
        hasMore: items.length > 32,
      };
      if (Buffer.byteLength(JSON.stringify(result)) > 256 * 1024)
        return invalid();
      return result;
    }
    if (route === '/api/local/mcp/preview' || route === '/api/local/mcp/save') {
      const saving = route.endsWith('/save');
      if (
        keys !==
          (saving
            ? 'catalogRevision,edits,generation,id,policy,previewKey,revision'
            : 'catalogRevision,edits,generation,id,policy,revision') ||
        !Number.isSafeInteger(body.generation) ||
        Number(body.generation) < 1 ||
        typeof body.revision !== 'string' ||
        !/^[a-f0-9]{64}$/.test(body.revision) ||
        typeof body.catalogRevision !== 'string' ||
        !/^[a-f0-9]{64}$/.test(body.catalogRevision) ||
        (saving &&
          (typeof body.previewKey !== 'string' ||
            !/^[a-f0-9]{64}$/.test(body.previewKey)))
      )
        return invalid();
      const policy = validateLocalMcpPolicy(body.policy),
        edits = validateLocalMcpGrantEdits(body.edits);
      const snapshot = this.credentials.editorSnapshot(id);
      requireEditable(snapshot);
      requireSensitiveRestrictionField(snapshot.client.policy, policy);
      if (
        snapshot.revision !== body.revision ||
        snapshot.client.generation !== body.generation ||
        snapshot.catalogRevision !== body.catalogRevision
      )
        throw new ConflictException('Authority changed. Reload before editing.');
      const proposed = {
        ...snapshot,
        client: { ...snapshot.client, policy },
        definitions: snapshot.catalog.filter((row) => row.archivedAt === null),
      };
      for (const edit of edits) {
        const unchanged = snapshot.grants.some(
          (grant) =>
            grant.target === edit.target &&
            grant.action === edit.action &&
            grant.effect === edit.effect,
        );
        if (
          edit.effect === 'ALLOW' &&
          !unchanged &&
          !this.allowUnderMaximum(proposed, edit.target, edit.action)
        )
          throw new BadRequestException('ALLOW exceeds proposed maximum');
      }
      const preview = await previewPermissions(
        snapshot,
        policy,
        edits,
        this.credentials,
        this.principalId,
      );
      if (Buffer.byteLength(JSON.stringify(preview)) > 256 * 1024) return invalid();
      if (!saving) return preview;
      if (body.previewKey !== preview.previewKey)
        throw new ConflictException(
          'Preview changed. Preview again before saving.',
        );
      try {
        const result = this.credentials.savePermissions(
          id,
          policy,
          edits,
          {
            generation: body.generation as number,
            revision: body.revision,
            catalogRevision: body.catalogRevision,
          },
          () => { revalidate(); this.sensitiveAccess?.cancel(id); },
        );
        return { changed: true, ...result, changeId: this.recordChange(id, 'save', () => permissionChanges(snapshot.client.policy, policy, snapshot.grants, edits)) };
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === 'Local MCP administration conflict'
        )
          throw new ConflictException(
            'Authority changed. Reload before editing.',
          );
        throw error;
      }
    }
    if (!Number.isSafeInteger(body.generation) || Number(body.generation) < 1)
      invalid();
    try {
      if (route === '/api/local/mcp/rename' && keys === 'expectedLabel,generation,id,label') {
        revalidate(); this.sensitiveAccess?.cancel(id);
        return { client: this.credentials.rename(id, body.label as string, {
          label: body.expectedLabel as string, generation: body.generation as number,
        }) };
      }
      if (route === '/api/local/mcp/revoke' && (keys === 'generation,id' || keys === 'generation,id,revision')) {
        if (body.revision !== undefined && (typeof body.revision !== 'string' || !/^[a-f0-9]{64}$/.test(body.revision))) return invalid();
        revalidate(); this.sensitiveAccess?.cancel(id);
        const client = this.credentials.revoke(id, body.generation as number, body.revision as string | undefined);
        // Revoke increments generation only for a real transition; no catalog read is needed.
        this.recordChange(id, 'revoke', () => client.generation === Number(body.generation) + 1
          ? [{kind:'connection', before:'Active', after:'Revoked'}] : []);
        return { client };
      }
      if (
        route === '/api/local/mcp/grant' &&
        keys === 'action,effect,generation,id,revision,target'
      ) {
        if (
          typeof body.revision !== 'string' ||
          !/^[a-f0-9]{64}$/.test(body.revision) ||
          typeof body.target !== 'string' ||
          typeof body.action !== 'string' ||
          typeof body.effect !== 'string'
        )
          return invalid();
        const target = body.target,
          action = body.action;
        const before = this.credentials.inspectForUi(id);
        revalidate(); this.sensitiveAccess?.cancel(id);
        this.credentials.grant(
          id,
          target,
          action,
          body.effect,
          { generation: body.generation as number, revision: body.revision },
          (snapshot) => this.allowUnderMaximum(snapshot, target, action),
        );
        this.recordChange(id, 'grant', () => before.status === 'AVAILABLE'
          ? permissionChanges(before.client.policy, before.client.policy, before.grants, validateLocalMcpGrantEdits([{target,action,effect:body.effect}])) : []);
        return { changed: true };
      }
      return invalid();
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === 'Local MCP ALLOW exceeds maximum'
      )
        return { changed: false, reason: 'OUTSIDE_MAXIMUM' };
      if (
        error instanceof Error &&
        error.message === 'Local MCP administration conflict'
      )
        throw new ConflictException(
          'Authority changed. Reload before editing.',
        );
      throw error;
    }
  }
}
