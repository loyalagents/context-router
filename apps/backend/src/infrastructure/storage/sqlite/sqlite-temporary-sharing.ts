import { randomUUID } from 'node:crypto';
import { SYNTHETIC_REMOVAL_SCHEMA } from './sqlite-schema';
import { SqliteConnection, SqliteDatabase } from './sqlite-database';

export type SharingEvent =
  | 'approved' | 'admitted' | 'denied' | 'revoked' | 'expired'
  | 'changed' | 'disconnected' | 'declined' | 'withheld' | 'scope' | 'preference-revoked';

const client = 'synthetic:temporary';
const field = 'response.format';

/** Only this handle writes the connector's content-free history. All other
 * writers change its data_version, including edit-and-undo in another process.
 * Never compare versions across handles or use them as persistent authority. */
export class SqliteTemporarySharing {
  private readonly c: SqliteConnection;
  readonly removalEnabled: boolean;
  constructor(database: SqliteDatabase, private readonly principal: string) {
    this.removalEnabled = database.paths.syntheticRemoval === true;
    this.c = database.connect();
  }

  close() { this.c.close(); }

  // All callers are synchronous. Hold the write reservation through handoff.
  locked<T>(work: () => T): T {
    this.c.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.c.assertTransactionHealthy();
      this.c.exec('COMMIT');
      return result;
    } finally {
      if (this.c.inTransaction) this.c.exec('ROLLBACK');
    }
  }

  candidate() {
    const row = this.c.get(`SELECT p.id, p.definition_id, p.value
      FROM user_preferences p JOIN preference_definitions d ON p.definition_id=d.id
      WHERE p.user_id=? AND d.owner_user_id=? AND d.namespace=? AND d.slug=?
        AND d.scope='GLOBAL' AND d.archived_at IS NULL AND d.is_sensitive=0
        AND d.value_type='STRING' AND p.status='ACTIVE' AND p.context_key='GLOBAL'
        AND p.location_id IS NULL AND p.source_type='USER' AND p.last_actor_type='USER'
        AND p.last_actor_client_key IS NULL AND p.last_origin='GRAPHQL'
        AND length(CAST(p.value AS BLOB)) <= 4096`,
      [this.principal, this.principal, 'USER:' + this.principal, field]);
    if (!row) return null;
    const value: unknown = JSON.parse(row.value);
    const version = this.c.get('PRAGMA data_version')?.data_version;
    if (!Number.isSafeInteger(version)) throw new Error('Version unavailable');
    if (typeof value !== 'string' || !value.trim() || value.length > 512 ||
        /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)) return null;
    return { field, row: row.id as string, definition: row.definition_id as string,
      version: version as number, value };
  }

  wasRemoved() {
    return this.removalEnabled && !!this.c.get("SELECT 1 FROM sqlite_schema WHERE name='synthetic_removals'");
  }

  removalCandidate() {
    if (!this.removalEnabled || this.wasRemoved() || this.c.get('PRAGMA user_version')?.user_version !== 2)
      return null;
    const row = this.candidate();
    // Scope changes leave location rows in place even after history is cleared.
    // Only the reviewed global row may exist under this personal definition.
    if (!row || this.c.get(`SELECT 1 FROM user_preferences WHERE user_id=? AND
        definition_id=? AND (id<>? OR evidence IS NOT NULL)`,
        [this.principal, row.definition, row.row]) ||
        this.c.get(`SELECT 1 FROM preference_audit_events WHERE user_id=? AND target_type='PREFERENCE'
          AND target_id=? AND (event_type<>'PREFERENCE_SET' OR origin<>'GRAPHQL' OR actor_type<>'USER')`,
          [this.principal, row.row])) return null;
    // Deleting a value or archiving its definition lets a later save use
    // new IDs. Refuse ambiguous history rather than clearing other rows by
    // slug. A live, system-defined neighbor is independently attributable.
    if (this.c.get(`SELECT 1 FROM preference_definitions
        WHERE namespace=? AND slug=? AND id<>?`,
        ['USER:' + this.principal, field, row.definition]) ||
        this.c.get(`SELECT 1 FROM preference_audit_events a
          WHERE a.user_id=? AND a.target_type='PREFERENCE' AND a.subject_slug=?
            AND a.target_id<>? AND NOT EXISTS (
              SELECT 1 FROM user_preferences p JOIN preference_definitions d ON d.id=p.definition_id
              WHERE p.id=a.target_id AND p.user_id=a.user_id AND d.slug=a.subject_slug
                AND d.namespace='GLOBAL' AND d.owner_user_id IS NULL)`,
          [this.principal, field, row.row])) return null;
    return row;
  }

  remove(row: ReturnType<SqliteTemporarySharing['candidate']>) {
    if (!this.removalEnabled || !this.c.inTransaction) throw new Error('Removal unavailable');
    for (const sql of SYNTHETIC_REMOVAL_SCHEMA) this.c.exec(sql);
    const audit = randomUUID();
    this.c.run('INSERT INTO synthetic_removals VALUES(1,?,?,?,?)', [this.principal, row.definition, row.row, audit]);
    this.c.run(`UPDATE preference_audit_events SET before_state=NULL,after_state=NULL,metadata=NULL
      WHERE user_id=? AND target_type='PREFERENCE' AND target_id=?`, [this.principal, row.row]);
    if (this.c.run(`DELETE FROM user_preferences WHERE id=? AND definition_id=? AND user_id=?
        AND context_key='GLOBAL'`, [row.row, row.definition, this.principal]).changes !== 1)
      throw new Error('Removal unavailable');
    // This is a person using the review workflow. No MCP call occurred.
    this.c.run(`INSERT INTO preference_audit_events
      (id,user_id,subject_slug,occurred_at,target_type,target_id,event_type,actor_type,origin,correlation_id)
      VALUES (?,?,?,?,'PREFERENCE',?,'PREFERENCE_DELETED','USER','WORKFLOW',?)`,
      [audit, this.principal, field, Date.now(), row.row, randomUUID()]);
  }

  record(id: string, event: SharingEvent) {
    const denied = ['denied', 'withheld', 'declined', 'scope', 'preference-revoked'].includes(event);
    this.c.run(`INSERT INTO mcp_access_events
      (id,user_id,client_key,occurred_at,surface,operation_name,outcome,correlation_id,latency_ms)
      VALUES (?,?,?,?,'TOOLS_CALL',?,?,?,0)`,
      [randomUUID(), this.principal, client, Date.now(), 'temporary.' + event,
       denied ? 'DENY' : 'SUCCESS', id]);
  }

  activity() {
    const events = this.c.all(`SELECT occurred_at AS at, correlation_id AS id,
      substr(operation_name,11) AS event FROM mcp_access_events
      WHERE user_id=? AND client_key=? ORDER BY rowid DESC LIMIT 30`,
      [this.principal, client]);
    if (this.wasRemoved()) {
      const audit = this.c.get(`SELECT a.occurred_at AS at, a.correlation_id AS id, 'removed' AS event
        FROM preference_audit_events a JOIN synthetic_removals r ON r.audit_id=a.id
        WHERE a.user_id=? AND a.target_id=r.preference AND a.event_type='PREFERENCE_DELETED'`,
        [this.principal]);
      if (audit) events.unshift(audit);
      events.sort((a,b) => b.at - a.at);
    }
    return events.slice(0,30);
  }
}
