import { randomUUID } from 'node:crypto';
import { TemporarySharing } from '../../../dist/local-ui/temporary-sharing.js';
import {
  SqliteConnection,
  reserveSqliteOwner,
} from '../../../dist/infrastructure/storage/sqlite/sqlite-database.js';
import { syncDirectory } from '../../../dist/infrastructure/storage/sqlite/sqlite-files.js';
import { owned, requireProof, validate } from './store.mjs';
export { createProfile } from './store.mjs';

// The controller runs this check after its existing writes and before COMMIT.
// The extra marker must commit in that same transaction, never as a repair.
class RecoveryConnection extends SqliteConnection {
  assertTransactionHealthy() {
    if (this.intent) {
      const { operation, current } = this.intent;
      requireProof(
        this.run(
          `UPDATE recovery_profile SET operation=? WHERE operation IS NULL
        AND EXISTS(SELECT 1 FROM synthetic_removals WHERE preference='selected')`,
          [operation],
        ).changes === 1,
      );
      this.intent = undefined;
      current();
    }
    super.assertTransactionHealthy();
  }
}

function finalize(owner, db, fault) {
  const state = owner.state();
  requireProof(state.phase === 'pending');
  validate(db, owner.p, state);
  syncDirectory(owner.p.data);
  owner.update("phase='removed'");
  fault('finalized');
}

// The only admission path. Synchronous callbacks, one controller, no workers,
// no raw database, reset or clear-history capability. No permission survives
// teardown, including a one-use handoff queued by the caller.
export function session(profile, work, { fault = () => {}, clock = Date.now } = {}) {
  return owned(profile, true, (owner) => {
    const { p, state, check } = owner;
    const db = owner.source();
    const c = new RecoveryConnection(db, p.data, p.dataPin, reserveSqliteOwner(), true);
    let sharing,
      open = true,
      review;
    try {
      if (state().phase === 'pending') finalize(owner, db, fault);
      sharing = new TemporarySharing(
        { paths: { syntheticRemoval: true }, connect: () => c },
        p.principal,
        clock,
      );
      const peer = sharing.connect();
      function admitted() {
        requireProof(open);
        check();
      }
      const manage = (body, human) => {
        admitted();
        return sharing.manage(body, human);
      };
      const status = (human) => manage({ action: 'status' }, human);
      const app = {
        status,
        request() {
          admitted();
          return peer.request();
        },
        approve(human, code) {
          const { id } = manage({ action: 'review', code }, human);
          manage({ action: 'approve', id }, human);
        },
        prepareRead() {
          admitted();
          const send = peer.prepareRead();
          return (callback) => {
            if (!open) return false;
            admitted();
            return send(callback);
          };
        },
        review(human) {
          const tick = performance.now();
          const result = manage({ action: 'reviewRemoval' }, human).removal;
          review = { id: result.id, human, tick, expires: result.expires };
          return result;
        },
        confirm(human, id) {
          requireProof(
            review &&
              review.human.key === human.key &&
              review.id === id &&
              status(human).removal?.id === id &&
              state().phase === 'original',
          );
          const ticket = review;
          review = undefined;
          open = false; // Fence queued callbacks even if the intent write fails.
          fault('before-intent');
          const operation = randomUUID();
          owner.update("phase='pending',operation=?,seal=NULL", operation);
          fault('pending');
          c.intent = {
            operation,
            current() {
              fault('before-commit');
              check();
              const now = clock();
              requireProof(
                human.current() &&
                  ticket.human.current() &&
                  now >= ticket.expires - 60000 &&
                  now < ticket.expires &&
                  performance.now() - ticket.tick < 60000,
              );
            },
          };
          const result = sharing.manage({ action: 'confirmRemoval', id }, human);
          requireProof(result.removed && !c.inTransaction);
          fault('committed');
          finalize(owner, db, fault);
          open = true;
        },
      };
      const result = work(app);
      requireProof(!result?.then);
      return result;
    } finally {
      open = false;
      if (sharing) sharing.close();
      else c.close();
    }
  });
}
