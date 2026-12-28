import { randomBytes, randomUUID } from 'node:crypto';
import type { SqliteDatabase } from '../infrastructure/storage/sqlite/sqlite-database';
import { SqliteTemporarySharing, type SharingEvent } from '../infrastructure/storage/sqlite/sqlite-temporary-sharing';

type Witness = { key: string; current(): boolean };
type Peer = { open: boolean; last?: string };
type Selection = ReturnType<SqliteTemporarySharing['candidate']>;
type Permission = {
  id: string;
  peer: Peer;
  selection: Pick<Selection, 'row' | 'definition' | 'version'>;
  started: number;
  tick: number;
  stage: 'pending' | 'review' | 'active';
  code?: string;
  session?: Witness;
};

const lifetime = (p: Permission) => p.stage === 'active' ? 900_000 : 60_000;
const fields = (body: object, ...keys: string[]) =>
  Object.keys(body).length === keys.length + 1 && keys.every(key => Object.prototype.hasOwnProperty.call(body, key));

/** Single active synthetic connection per app. No persisted credential or
 * selector supplied by the assistant. An opaque permission ID groups events,
 * but can never activate or reconstruct a permission. */
export class TemporarySharing {
  private readonly store: SqliteTemporarySharing;
  private permission?: Permission;
  private removal?: {
    id: string; session: Witness; started: number; tick: number;
    selection: Permission['selection'];
  };
  private closed = false;
  private historyGap = false;

  constructor(database: SqliteDatabase, principal: string, private readonly now = Date.now) {
    this.store = new SqliteTemporarySharing(database, principal);
  }

  private locked<T>(work: () => T) {
    if (this.closed) throw new Error('Sharing closed');
    try {
      return this.store.locked(work);
    } catch (error) {
      // In particular, a failed revoke write MUST NOT restore approval.
      this.permission = undefined;
      this.removal = undefined;
      this.historyGap = true;
      throw error;
    }
  }

  private retire(event: SharingEvent) {
    const p = this.permission;
    this.permission = undefined;
    if (p) this.store.record(p.id, event);
  }

  private expired(p: Permission) {
    const elapsed = this.now() - p.started;
    return !Number.isFinite(elapsed) || elapsed < 0 || elapsed >= lifetime(p) ||
      performance.now() - p.tick >= lifetime(p) || !p.peer.open ||
      (p.session && !p.session.current());
  }

  private validate() {
    const p = this.permission;
    if (!p) return null;
    const row = this.store.candidate();
    if (!row || row.version !== p.selection.version ||
        row.row !== p.selection.row || row.definition !== p.selection.definition) {
      this.retire('changed');
    } else if (this.expired(p)) {
      this.retire('expired');
    } else return row;
    return null;
  }

  private reviewed(session: Witness) {
    const r = this.removal;
    if (!r || session.key !== r.session.key) return;
    const row = this.store.removalCandidate();
    const age = this.now() - r.started;
    if (!r.session.current() || !Number.isFinite(age) || age < 0 || age >= 60_000 ||
        performance.now() - r.tick >= 60_000 || !row || row.row !== r.selection.row ||
        row.definition !== r.selection.definition || row.version !== r.selection.version) {
      this.removal = undefined;
      return;
    }
    return { id: r.id, value: row.value, field: row.field, expires: r.started + 60_000 };
  }

  manage(body: Record<string, unknown>, session: Witness) {
    if (!session.current()) throw new Error('Session unavailable');
    const view = this.locked(() => {
      const row = this.validate();
      const p = this.permission;
      if (body.action === 'reviewRemoval' && fields(body)) {
        const candidate = this.store.removalCandidate();
        if (!candidate) return null;
        const { row, definition, version } = candidate;
        this.removal = { id: randomUUID(), session, started: this.now(), tick: performance.now(),
          selection: { row, definition, version } };
      } else if ((body.action === 'confirmRemoval' || body.action === 'cancelRemoval') && fields(body, 'id')) {
        const r = this.removal;
        if (!r || r.id !== body.id || !this.reviewed(session)) return null;
        this.removal = undefined;
        if (body.action === 'confirmRemoval') {
          this.retire(p?.stage === 'active' ? 'revoked' : 'declined');
          this.store.remove(this.store.removalCandidate());
          this.store.record(randomUUID(), 'removed');
          const age = this.now() - r.started;
          if (!session.current() || !r.session.current() || !Number.isFinite(age) || age < 0 || age >= 60_000 ||
              performance.now() - r.tick >= 60_000) throw new Error('Review expired');
        }
      } else if (body.action === 'review' && fields(body, 'code') && p?.stage === 'pending' &&
          typeof body.code === 'string' && body.code === p.code) {
        p.stage = 'review';
        p.code = undefined;
        p.session = session;
      } else if (body.action === 'approve' && fields(body, 'id') && p?.stage === 'review' &&
                 p.id === body.id && p.session.key === session.key) {
        this.store.record(p.id, 'approved');
        p.stage = 'active';
        p.started = this.now();
        p.tick = performance.now();
        p.session = session;
      } else if (body.action === 'revoke' && fields(body, 'id') && p && p.id === body.id) {
        this.retire(p.stage === 'active' ? 'revoked' : 'declined');
      } else if (body.action !== 'status' || !fields(body)) return null;

      const current = this.permission;
      return {
        stage: current?.stage ?? 'idle',
        id: current?.id,
        expires: current && current.started + lifetime(current),
        ...(current?.stage === 'review' && current.session.key === session.key ?
          { field: row.field, value: row.value } : {}),
        removal: this.reviewed(session),
        removed: this.store.wasRemoved(),
        historyGap: this.historyGap,
        activity: this.store.activity(),
      };
    });
    if (!view) throw new Error('Refresh the request');
    return view;
  }

  connect() {
    const peer: Peer = { open: true };
    return {
      request: () => {
        if (this.closed || !peer.open) return null;
        return this.locked(() => {
          this.validate();
          if (this.permission) return null;
          const candidate = this.store.candidate();
          if (!candidate) return null;
          const { row, definition, version } = candidate;
          const code = randomBytes(4).toString('hex').toUpperCase();
          peer.last = randomUUID();
          this.permission = {
            peer, code, id: peer.last, stage: 'pending', selection: { row, definition, version },
            started: this.now(), tick: performance.now(),
          };
          return code;
        });
      },
      deny: () => {
        if (peer.open && !this.closed)
          this.locked(() => this.store.record(peer.last ?? randomUUID(), 'denied'));
      },
      prepareRead: () => this.prepareRead(peer),
      close: () => {
        peer.open = false;
        if (this.permission?.peer === peer) this.locked(() => this.retire('disconnected'));
      },
    };
  }

  private prepareRead(peer: Peer) {
    const deny = () => false;
    if (this.closed || !peer.open) return deny;
    let admitted: Permission;
    try {
      admitted = this.locked(() => {
        this.validate();
        const p = this.permission;
        if (p?.stage !== 'active' || p.peer !== peer) {
          this.store.record(peer.last ?? randomUUID(), 'denied');
          return null;
        }
        this.store.record(p.id, 'admitted');
        return p;
      });
    } catch { return deny; }
    if (!admitted) return deny;

    // No value in the handler result. The adapter invokes this once at its
    // synchronous send boundary, after SDK scheduling and the admission commit.
    let consumed = false;
    return (send: (value: string) => void) => {
      if (consumed || this.closed) return false;
      consumed = true;
      return this.locked(() => {
        const row = this.validate();
        if (!row || this.permission !== admitted) {
          this.store.record(admitted.id, 'withheld');
          return false;
        }
        send(row.value);
        return true;
      });
    };
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.permission = undefined;
    this.removal = undefined;
    this.store.close();
  }
}

export type SyntheticConnector = (connect: () => ReturnType<TemporarySharing['connect']>) => void;
