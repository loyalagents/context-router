import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { AppBinding } from "./app-enrollment";
import { REMOVAL_SCHEMA, removalEnabled } from "./logical-removal";
import { withConfirmations } from "./entry-state";
import { evaluateWrite, causalTransitions } from "./conflict-graph";
import { storedEntry, CommitOutcomeUncertain } from "./writes";
import {
  regular,
  pin,
  samePin,
  exists,
  syncDirectory,
  type FilePin,
} from "../filesystem/private-files";
import { inspectJournal, syncClosedFile } from "../storage/sqlite/sqlite-files";
import {
  APP_APPLICATION_ID,
  APP_SCHEMA,
  DATA_APPLICATION_ID,
  DATA_SCHEMA,
  createSchema,
  validateSchema,
} from "./schema";
import {
  ExperimentLease,
  DATA_FILE,
  createFile,
  driver,
  type ExperimentPaths,
  type Fault,
} from "./ownership";
import {
  syntheticFixtures,
  validateFixtures,
  type SyntheticFixture,
} from "./fixtures";
import {
  AuthorizationRepository,
  expireGrants,
  finishAppRequests,
  hash,
  type AuthorizationConfiguration,
} from "./authority";
import { AuthorityError } from "./policy";
import { UnrepresentableExport } from "./portability";
import { ReadResultError } from "./core-contract";
import { insertFixtures } from "./seed";

// Internal operator inspection only. No context-client, disclosure or management authorization API.
export interface StoredEntry {
  [key: string]: any;
  id: string;
  subject: any;
  content: any;
  record: any;
}
export interface AuditEvent {
  [key: string]: any;
  eventType: string;
  timestamp: string;
  data: any;
}
export interface ExperimentOptions {
  logicalRemoval?: boolean;
  clock?: () => number;
  fault?: Fault;
  fixtures?: SyntheticFixture[];
  pendingApproval?: boolean;
}
export interface ProfileIdentity {
  profile: string;
  store: string;
  subject: string;
  provider: string;
  root: string;
  authorization: string;
}
function profileIdentity(
  db: DatabaseSync,
  app: AppBinding,
  configuration: AuthorizationConfiguration,
  credential: string,
): ProfileIdentity {
  const row = db.prepare("SELECT * FROM store_metadata").get();
  const settings = db
    .prepare(
      "SELECT configuration,human_verifier,secrets FROM authorization_settings",
    )
    .get();
  const bootstrap = db
    .prepare("SELECT mode,state,authority_id FROM fixture_bootstrap")
    .get();
  const subjects = db
    .prepare(
      "SELECT client_id,pseudonym FROM client_subjects ORDER BY client_id",
    )
    .all();
  const secrets = settings && JSON.parse(String(settings.secrets));
  const key = secrets?.cursorKey;
  const expectedClients = configuration.clients.map((client) => client.id);
  if (bootstrap?.authority_id)
    expectedClients.push("urn:context-router:synthetic-initializer");
  if (
    settings?.configuration !== JSON.stringify(configuration) ||
    settings?.human_verifier !== hash(credential) ||
    typeof key !== "string" ||
    !/^[\w-]{32}$/.test(key) ||
    !secrets.protocol?.jwks?.keys?.[0]?.kid ||
    secrets.protocol?.cookies?.length !== 2 ||
    JSON.stringify(subjects.map((s) => s.client_id)) !==
      JSON.stringify(expectedClients.sort()) ||
    bootstrap?.mode !== "approved" ||
    bootstrap.state !== "closed"
  )
    throw new Error("Profile binding refused");
  app.read(db);
  return {
    profile: app.id,
    store: String(row.store_id),
    subject: String(row.subject_id),
    provider: String(row.provider_id),
    root: String(row.root_id),
    authorization: hash(
      JSON.stringify([settings.configuration, settings.secrets, subjects]),
    ),
  };
}
const uuid = () => `urn:uuid:${randomUUID()}`;
const timestamp = (clock: () => number): string => {
  const n = clock();
  if (!Number.isSafeInteger(n)) throw new Error("Invalid experiment clock");
  return new Date(n).toISOString();
};
function dataConnection(
  lease: ExperimentLease,
  removal = false,
  app = false,
): DatabaseSync {
  const file = path.join(lease.root.path, DATA_FILE);
  const expected = lease.dataPin();
  inspectJournal(file + "-journal");
  const db = driver(file);
  try {
    // Hold the app data file across the terminal prompt and publication.
    // A competing SQLite writer must not replace a staged bundle or settings.
    if (app) db.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT");
    validateSchema(
      db,
      app ? APP_APPLICATION_ID : DATA_APPLICATION_ID,
      app ? APP_SCHEMA : removal ? REMOVAL_SCHEMA : DATA_SCHEMA,
    );
    if (removal && db.prepare("SELECT 1 FROM removal_permit").get())
      throw new Error("Unexpected removal permit");
    const rows = db.prepare("SELECT * FROM store_metadata").all();
    if (
      rows.length !== 1 ||
      rows[0].root_id !== lease.rootId ||
      rows[0].store_id !== lease.state().store_id ||
      rows[0].initialization !== "complete"
    )
      throw new Error("HCP data identity refused");
    if (!samePin(regular(file), expected)) throw new Error("HCP data pin lost");
    // Complete native replay/cleanup durability before admitting a handle.
    // A directory descriptor cannot cancel SQLite's file locks.
    syncDirectory(lease.root);
    lease.assertHeld();
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}
function append(
  db: DatabaseSync,
  event: AuditEvent,
  fault?: Fault,
  acknowledgedAt?: string,
): void {
  fault?.("before-audit");
  db.prepare(
    "INSERT INTO audit_events(event_id,event,acknowledged_at) VALUES(?,?,?)",
  ).run(event.eventId, JSON.stringify(event), acknowledgedAt ?? null);
  // Credential saves do not change semantic state; restored values cannot revive reviews.
  if (
    /^(context\.(created|revised|recategorized|restricted|withdrawn|confirmed|expired|imported|logicalRemoval)|conflict\.|rule\.|directive\.)/.test(
      event.eventType,
    )
  )
    db.exec(
      "UPDATE authorization_settings SET policy_revision=policy_revision+1",
    );
}
function seed(
  db: DatabaseSync,
  rootId: string,
  storeId: string,
  fixtures: SyntheticFixture[],
  clock: () => number,
  fault?: Fault,
  pendingApproval = false,
): void {
  db.prepare("INSERT INTO store_metadata VALUES(1,?,?,?,?,'complete')").run(
    rootId,
    storeId,
    uuid(),
    uuid(),
  );
  db.prepare(
    "INSERT INTO fixture_bootstrap VALUES(1,?,?,?,NULL,NULL,NULL,NULL)",
  ).run(
    pendingApproval || !fixtures.length ? "approved" : "simulated",
    pendingApproval ? "pending" : "closed",
    JSON.stringify(fixtures),
  );
  if (!pendingApproval && fixtures.length)
    insertFixtures(db, fixtures, clock, (event) => append(db, event, fault));
}

export class SyntheticExperiment {
  #db: DatabaseSync;
  #lease: ExperimentLease;
  #filePin: FilePin;
  #closed = false;
  #failed = false;
  #clock: () => number;
  #fault?: Fault;
  // In-flight originals are ephemeral; durable retry receipts keep their separate epoch.
  #pendingWriteDisclosures = new Set<{
    invalidated: boolean;
    until: number;
    eligible: (db: DatabaseSync) => boolean;
  }>();
  readonly storeId: string;
  private constructor(
    db: DatabaseSync,
    lease: ExperimentLease,
    options: ExperimentOptions,
    private readonly app?: AppBinding,
  ) {
    this.#db = db;
    this.#lease = lease;
    this.#filePin = lease.dataPin();
    this.storeId = lease.state().store_id!;
    this.#clock = options.clock ?? Date.now;
    this.#fault = options.fault;
  }
  static create(
    paths: ExperimentPaths,
    options: ExperimentOptions = {},
  ): SyntheticExperiment {
    // Validate before creating a root or recording any fixture history.
    const fixtures = validateFixtures(options.fixtures ?? syntheticFixtures());
    return this.initialize(paths, options, fixtures);
  }
  // Only the app can start without a sample. No initializer grant or events
  // are fabricated, and the experiment and installed contracts stay strict.
  static createProfile(
    paths: ExperimentPaths,
    sample: SyntheticFixture[] | null,
    app: AppBinding,
  ) {
    const fixtures = sample === null ? [] : validateFixtures(sample);
    return this.initialize(
      paths,
      { pendingApproval: sample !== null },
      fixtures,
      app,
    );
  }
  private static initialize(
    paths: ExperimentPaths,
    options: ExperimentOptions,
    fixtures: SyntheticFixture[],
    app?: AppBinding,
  ) {
    const lease = ExperimentLease.acquire(
      paths,
      true,
      app ? "cr-hcp-app-v2" : undefined,
    );
    let db: DatabaseSync | undefined;
    try {
      if (
        lease.state().phase !== "empty" ||
        exists(path.join(paths.root, DATA_FILE))
      )
        throw new Error("HCP initialization requires empty owned store");
      lease.claim();
      const storeId = uuid();
      lease.transition("initializing", storeId, null);
      const file = path.join(paths.root, DATA_FILE);
      const filePin = createFile(file);
      syncDirectory(lease.root);
      lease.transition("initializing", storeId, filePin);
      options.fault?.("after-data-file");
      db = driver(file);
      db.exec("BEGIN IMMEDIATE");
      try {
        createSchema(
          db,
          app ? APP_APPLICATION_ID : DATA_APPLICATION_ID,
          app
            ? APP_SCHEMA
            : options.logicalRemoval
              ? REMOVAL_SCHEMA
              : DATA_SCHEMA,
        );
        seed(
          db,
          lease.rootId,
          storeId,
          fixtures,
          options.clock ?? Date.now,
          options.fault,
          options.pendingApproval,
        );
        app?.initialize(db);
        options.fault?.("before-commit");
        app?.checkOwner();
        lease.assertHeld();
        db.exec("COMMIT");
        options.fault?.("after-data-commit");
      } catch (e) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw e;
      }
      db.close();
      db = undefined;
      syncClosedFile(file);
      syncDirectory(lease.root);
      lease.transition("ready", storeId, filePin);
      db = dataConnection(lease, options.logicalRemoval, Boolean(app));
      const result = new SyntheticExperiment(db, lease, options, app);
      result.reconcile();
      return result;
    } catch (e) {
      if (db) db.close();
      lease.close();
      throw e;
    }
  }
  static open(
    paths: ExperimentPaths,
    options: ExperimentOptions = {},
  ): SyntheticExperiment {
    return this.reopen(paths, options);
  }
  profileIdentity(
    configuration: AuthorizationConfiguration,
    credential: string,
  ) {
    this.#assert();
    return profileIdentity(this.#db, this.app, configuration, credential);
  }
  static openProfile(
    paths: ExperimentPaths,
    identity: ProfileIdentity,
    configuration: AuthorizationConfiguration,
    credential: string,
    app: AppBinding,
  ) {
    return this.reopen(paths, {}, { identity, configuration, credential, app });
  }
  private static reopen(
    paths: ExperimentPaths,
    options: ExperimentOptions,
    profile?: {
      identity: ProfileIdentity;
      configuration: AuthorizationConfiguration;
      credential: string;
      app: AppBinding;
    },
  ) {
    const lease = ExperimentLease.acquire(
      paths,
      false,
      profile ? "cr-hcp-app-v2" : undefined,
    );
    let db: DatabaseSync | undefined;
    try {
      const state = lease.state();
      if (state.phase !== "ready" && state.phase !== "initializing")
        throw new Error("HCP store is not ready");
      db = dataConnection(lease, options.logicalRemoval, Boolean(profile));
      // Admission precedes claiming, expiry reconciliation and construction
      // of the authority, which could otherwise initialize missing settings.
      if (profile) {
        if (
          state.phase !== "ready" ||
          JSON.stringify(
            profileIdentity(
              db,
              profile.app,
              profile.configuration,
              profile.credential,
            ),
          ) !== JSON.stringify(profile.identity)
        )
          throw new Error("Profile binding refused");
        profile.app.checkOwner();
      }
      lease.claim();
      if (state.phase === "initializing") {
        // Complete transaction (including fixtures/audit) proved by its marker; no partial repair.
        db.close();
        db = undefined;
        syncClosedFile(path.join(paths.root, DATA_FILE));
        syncDirectory(lease.root);
        lease.transition("ready", state.store_id, lease.dataPin());
        db = dataConnection(lease, options.logicalRemoval);
      }
      const result = new SyntheticExperiment(db, lease, options, profile?.app);
      result.reconcile(); // No handle/read admission until overdue state AND audit commit.
      if (profile)
        result
          .authorization(profile.configuration, profile.credential)
          .endPreviousAppRun(profile.credential);
      return result;
    } catch (e) {
      if (db) db.close();
      lease.close();
      throw e;
    }
  }
  #assertOwner(): void {
    if (this.#closed) throw new Error("HCP store closed");
    this.app?.checkOwner();
    this.#lease.assertHeld();
    if (
      !samePin(
        regular(path.join(this.#lease.root.path, DATA_FILE)),
        this.#filePin,
      )
    )
      throw new Error("HCP data pin lost");
  }
  #assert(): void {
    if (this.#failed) throw new Error("HCP experiment admission closed");
    try {
      this.#assertOwner();
    } catch (e) {
      this.#failed = true;
      throw e;
    }
  }
  sweepExpiry(): void {
    this.reconcile();
  }
  private reconcile(): void {
    this.#assert();
    try {
      // A durable commit may cross another deadline (sleep or slow I/O).
      // Re-sample until no currently overdue entries remain before admission.
      for (;;) {
        const at = timestamp(this.#clock);
        const overdue = this.#db
          .prepare(
            `SELECT e.id,e.status,e.current_version,e.classification,v.valid_until
        FROM entries e JOIN entry_versions v ON e.id=v.entry_id AND e.current_version=v.version
        WHERE v.valid_until<=? AND e.status NOT IN ('expired','deleted','revoked') ORDER BY e.id`,
          )
          .all(Date.parse(at));
        const expiredGrants = Number(
          this.#db
            .prepare(
              "SELECT count(*) n FROM grants WHERE status='active' AND expires_at<=?",
            )
            .get(Date.parse(at)).n,
        );
        const expiredRequest =
          this.app &&
          this.#db
            .prepare(
              "SELECT 1 FROM consent_reviews WHERE consumed=0 AND expires_at<=? AND json_type(document,'$.app')='object' LIMIT 1",
            )
            .get(Date.parse(at));
        if (!overdue.length && !expiredGrants && !expiredRequest) return;
        this.#db.exec("BEGIN IMMEDIATE");
        const providerId = String(
          this.#db.prepare("SELECT provider_id FROM store_metadata").get()
            .provider_id,
        );
        for (const row of overdue) {
          const previous = storedEntry(this.#db, String(row.id));
          const relatedBefore = previous.record.relationships.map((r: any) => ({
            id: r.target,
            before: storedEntry(this.#db, r.target)?.record.status ?? null,
          }));
          this.#db
            .prepare("UPDATE entries SET status='expired' WHERE id=?")
            .run(row.id);
          const actor = { role: "hcp-provider", id: providerId };
          const graphChanges: any[] = [];
          evaluateWrite(
            this.#db,
            String(row.id),
            previous,
            Date.parse(at),
            actor,
            (change) => {
              if (!change.eventType) {
                graphChanges.push(change);
                return;
              }
              append(
                this.#db,
                {
                  eventId: uuid(),
                  eventType: change.eventType,
                  timestamp: at,
                  participants: {
                    initiator: actor,
                    provider: { id: providerId },
                  },
                  entryId: change.entryId,
                  relatedEntryId: change.relatedEntryId,
                  categories: [
                    ...new Set(
                      [change.entryId, change.relatedEntryId].flatMap(
                        (id) =>
                          storedEntry(this.#db, id)?.classification
                            .categories ?? [],
                      ),
                    ),
                  ],
                  grantId: null,
                  data: change.data,
                },
                this.#fault,
              );
            },
          );
          append(
            this.#db,
            {
              eventId: uuid(),
              eventType: "context.expired",
              timestamp: timestamp(this.#clock),
              participants: {
                initiator: { role: "hcp-provider", id: providerId },
                provider: { id: providerId },
              },
              entryId: row.id,
              relatedEntryId: null,
              categories: JSON.parse(String(row.classification)).categories,
              grantId: null,
              data: {
                version: row.current_version,
                validUntil: new Date(Number(row.valid_until)).toISOString(),
                previousStatus: row.status,
                status: "expired",
                relationships: {
                  before: previous.record.relationships,
                  after: storedEntry(this.#db, String(row.id)).record
                    .relationships,
                },
                relatedTransitions: [
                  ...relatedBefore.map((t: any) => ({
                    ...t,
                    after: storedEntry(this.#db, t.id)?.record.status ?? null,
                  })),
                  ...causalTransitions(graphChanges),
                ],
                graphChanges,
              },
            },
            this.#fault,
          );
        }
        if (expiredRequest)
          finishAppRequests(
            this.#db,
            Date.parse(at),
            (e) => append(this.#db, e, this.#fault),
            "expiry",
          );
        expireGrants(
          this.#db,
          Date.parse(at),
          () => Date.parse(timestamp(this.#clock)),
          (event) => append(this.#db, event, this.#fault),
        );
        this.#fault?.("before-commit");
        this.#assert();
        this.#db.exec("COMMIT");
        if (this.app) this.#assert();
        this.#fault?.("after-data-commit");
      }
    } catch (e) {
      this.#failed = true;
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      throw e;
    }
  }
  inspectEntries(): StoredEntry[] {
    this.reconcile();
    return this.#db
      .prepare(
        "SELECT e.*,v.document FROM entries e JOIN entry_versions v ON v.entry_id=e.id AND v.version=e.current_version ORDER BY e.id",
      )
      .all()
      .map((row) => this.assemble(row));
  }
  inspectEntry(id: string, version?: number): StoredEntry | undefined {
    this.reconcile();
    const row = this.#db
      .prepare(
        "SELECT e.*,v.document FROM entries e JOIN entry_versions v ON v.entry_id=e.id AND v.version=coalesce(?,e.current_version) WHERE e.id=?",
      )
      .get(version ?? null, id);
    return row ? this.assemble(row) : undefined;
  }
  private assemble(row: Record<string, any>): StoredEntry {
    const doc = JSON.parse(row.document);
    return withConfirmations(this.#db, {
      ...doc,
      subject: JSON.parse(row.subject),
      classification: JSON.parse(row.classification),
      record: { ...doc.record, status: row.status },
    });
  }
  inspectAudit(): AuditEvent[] {
    this.reconcile();
    return this.#db
      .prepare("SELECT event FROM audit_events ORDER BY sequence")
      .all()
      .map((r) => JSON.parse(String(r.event)));
  }
  authorization(
    configuration: AuthorizationConfiguration,
    humanCredential: string,
  ): AuthorizationRepository {
    // Method-only infrastructure boundary; no database handle reaches the HTTP composition.
    const endings: (() => void)[] = [];
    return new AuthorizationRepository(
      {
        app: this.app,
        logicalRemoval: removalEnabled(this.#db),
        onGrantEnd: (action) => endings.push(action),
        assertUnchangedOwner: () => {
          this.#assertOwner();
        },
        observeWriteDisclosure: (eligible, until) => {
          const decision = { eligible, until, invalidated: false };
          this.#pendingWriteDisclosures.add(decision);
          return {
            get invalidated() {
              return decision.invalidated;
            },
            release: () => this.#pendingWriteDisclosures.delete(decision),
          };
        },
        snapshot: (operation) => {
          this.#assert();
          return operation(this.#db);
        },
        read: (operation) => {
          this.reconcile();
          return operation(this.#db);
        },
        write: (operation, beforeCommit) => {
          this.reconcile();
          this.#db.exec("BEGIN IMMEDIATE");
          let commitAttempted = false,
            commitConfirmed = false;
          try {
            const result = operation(this.#db);
            if (result && typeof (result as any).then === "function")
              throw new Error("Asynchronous HCP transaction refused");
            this.#fault?.("before-commit");
            this.#assert();
            if (beforeCommit) this.#fault?.("before-authorized-commit");
            for (const end of endings) end();
            if (this.app) this.#assert();
            beforeCommit?.();
            commitAttempted = true;
            this.#db.exec("COMMIT");
            commitConfirmed = true;
            if (this.app) this.#assert();
            for (const decision of this.#pendingWriteDisclosures) {
              try {
                decision.invalidated ||=
                  this.#clock() >= decision.until ||
                  !decision.eligible(this.#db);
              } catch {
                decision.invalidated = true;
              }
              if (decision.invalidated)
                this.#pendingWriteDisclosures.delete(decision);
            }
            this.#fault?.("after-data-commit");
            return result;
          } catch (error) {
            if (
              !(error instanceof AuthorityError) &&
              !(error instanceof UnrepresentableExport) &&
              !(error instanceof ReadResultError)
            )
              this.#failed = true;
            let rolledBack = false;
            if (this.#db.isTransaction) {
              try {
                this.#db.exec("ROLLBACK");
                rolledBack = true;
              } catch {
                // A failed rollback can leave staged rows visible to snapshots
                // on this connection, including the notification worker.
                this.#failed = true;
                if (!commitAttempted) throw new Error("HCP rollback failed");
              }
            }
            // Any denied transaction can cross a deadline. Only after confirmed
            // rollback, commit overdue lifecycle work separately from the request.
            if (rolledBack && error instanceof AuthorityError) this.reconcile();
            if (commitAttempted && !commitConfirmed && !rolledBack)
              throw new CommitOutcomeUncertain(
                "Native commit outcome unresolved",
              );
            throw error;
          } finally {
            endings.length = 0;
          }
        },
        now: () => Date.parse(timestamp(this.#clock)),
        append: (db, event, acknowledgedAt) =>
          append(db, event, this.#fault, acknowledgedAt),
      },
      configuration,
      humanCredential,
    );
  }
  settings() {
    this.#assert();
    return {
      journalMode: this.#db.prepare("PRAGMA journal_mode").get().journal_mode,
      synchronous: this.#db.prepare("PRAGMA synchronous").get().synchronous,
      fullfsync: this.#db.prepare("PRAGMA fullfsync").get().fullfsync,
      foreignKeys: this.#db.prepare("PRAGMA foreign_keys").get().foreign_keys,
    };
  }
  close(): void {
    if (this.#closed) return;
    // Do not clear the lease unless closing the data connection succeeded.
    this.#db.close();
    this.#failed = true;
    this.#lease.close();
    this.#closed = true;
    for (const decision of this.#pendingWriteDisclosures)
      decision.invalidated = true;
    this.#pendingWriteDisclosures.clear();
  }
}

export function resetSyntheticStore(
  paths: ExperimentPaths,
  fault?: Fault,
): void {
  const lease = ExperimentLease.acquire(paths);
  try {
    const state = lease.state();
    const file = path.join(paths.root, DATA_FILE);
    if (state.phase === "empty") {
      if (exists(file) || exists(file + "-journal"))
        throw new Error("Unexpected empty-store data");
      return;
    }
    if (
      state.phase !== "ready" &&
      state.phase !== "resetting" &&
      state.phase !== "initializing"
    )
      throw new Error("HCP reset refused");
    if (exists(file)) {
      const p = lease.dataPin();
      const db = dataConnection(lease);
      db.close(); // Includes native journal recovery, then full admission.
      if (exists(file + "-journal"))
        throw new Error("Unexpected journal after closed recovery");
      lease.claim();
      lease.transition("resetting", state.store_id, p);
      fault?.("after-reset-intent");
      lease.assertHeld();
      if (!samePin(regular(file), p)) throw new Error("HCP reset pin lost");
      fs.unlinkSync(file);
      fault?.("after-reset-unlink");
      syncDirectory(lease.root);
    } else {
      if (
        state.phase !== "resetting" ||
        exists(file + "-journal") ||
        !state.store_id ||
        state.file_ino === null ||
        state.file_dev === null
      )
        throw new Error("Unproven missing data");
      syncDirectory(lease.root);
    }
    lease.claim();
    lease.transition("empty", null, null);
  } finally {
    lease.close();
  }
}
