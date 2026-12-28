import { randomUUID } from 'node:crypto';
import { SqliteConnection, SqliteDatabase } from './sqlite-database';

export type SharingEvent =
  | 'approved' | 'admitted' | 'denied' | 'revoked' | 'expired'
  | 'changed' | 'disconnected' | 'declined' | 'withheld';

const client = 'synthetic:temporary';
const field = 'response.format';

/** Only this handle writes the connector's content-free history. All other
 * writers change its data_version, including edit-and-undo in another process.
 * Never compare versions across handles or use them as persistent authority. */
export class SqliteTemporarySharing {
  private readonly c: SqliteConnection;
  constructor(database: SqliteDatabase, private readonly principal: string) {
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

  record(id: string, event: SharingEvent) {
    const denied = ['denied', 'withheld', 'declined'].includes(event);
    this.c.run(`INSERT INTO mcp_access_events
      (id,user_id,client_key,occurred_at,surface,operation_name,outcome,correlation_id,latency_ms)
      VALUES (?,?,?,?,'TOOLS_CALL',?,?,?,0)`,
      [randomUUID(), this.principal, client, Date.now(), 'temporary.' + event,
       denied ? 'DENY' : 'SUCCESS', id]);
  }

  activity() {
    return this.c.all(`SELECT occurred_at AS at, correlation_id AS id,
      substr(operation_name,11) AS event FROM mcp_access_events
      WHERE user_id=? AND client_key=? ORDER BY rowid DESC LIMIT 30`,
      [this.principal, client]);
  }
}
