import { fixturePin, type InstalledSession } from "./installed";
import type {
  AppBinding,
  Enrollment,
  EnrollmentAction,
} from "./app-enrollment";
import { createProtocolMaterial } from "./protocol-material";
import { projectAppActivity } from "./app-activity";
import type { Category } from "./app-contract";
import {
  appVersions,
  enrolled,
  expectedAccess,
  pendingRequest,
  scope,
  verifyAppConsent,
  type AppRequest,
  type AppConsent,
  type Versions,
} from "./app-access";
import {
  effectivePurposes,
  knownPolicy,
  principalPolicy,
  samePurposes,
  ruleToken,
  policyState,
  initializePolicy,
  deprecate,
} from "./use-policy";
import {
  createHash,
  createHmac,
  createPrivateKey,
  sign,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { insertFixtures } from "./seed";
import { removalTarget, removeEntry, removed } from "./logical-removal";
import { assertReadResult, ReadResultError, validCore } from "./core-contract";
import * as conflicts from "./conflict-graph";
import { contradicts } from "./conflicts";
import { relationships, relationshipResolver } from "./relationships";
import { controlledProposal } from "./producer";
import {
  auditFilters,
  auditAssociations,
  dateTime,
  disclosureSummary,
  copyDeadline,
  type NoticeFacts,
  grantFacts,
  matchesAudit,
} from "./audit";
import {
  canonical,
  digest,
  exportDocument,
  exportOptions,
  importPreview,
  interpretImport,
} from "./portability";
import {
  applyMutation,
  canDiscloseMutation,
  COMPLETION_ONLY,
  invalidateResponses,
  mutationDocument,
  mutationPurpose,
  permissionRevision,
  storedEntry,
  WriteConflict,
  WriteUnresolved,
  CommitOutcomeUncertain,
  type WriteOperation,
} from "./writes";
import {
  readRequest,
  selectRead,
  readDirectives,
  validity,
  project,
  type ReadRequest,
} from "./disclosure";
import {
  ACCESS_TYPE,
  validCategories,
  CREDENTIAL_FAMILY_SECONDS,
  PURPOSES,
  AuthorityError,
  categories,
  denied,
  deniedCategories,
  evaluateEntry,
  invalid,
  keys,
  matchingDirectives,
  object,
  privateId,
  scopeAccess,
  strings,
  uri,
  purposeCode,
  validateAccess,
  validatePolicy,
  DEMO_SECONDS,
  localRegistration,
  demoClient,
  checkDemoAccess,
  clientDirectives,
} from "./policy";
export { ACCESS_TYPE, PURPOSES, AuthorityError } from "./policy";

export interface ClientRegistration {
  id: string;
  name: string;
  operator: { id: string; name: string };
  redirectUri: string;
  claims?: string[];
  notificationEndpoint?: string;
  legalRetention?: { record: string; obligation: string; period: string };
}
// Keep client projection separate from the management list at the type boundary.
interface ClientGrant {
  grantId: string;
  subject: { id: string };
  authorizingPrincipal: { id: string };
  requestingParty: { type: "person"; id: string; name: string };
  client: Pick<
    ClientRegistration,
    "id" | "name" | "operator" | "claims" | "legalRetention"
  >;
  status: "active";
  grantType: "temporary" | "persistent";
  access: {
    type: typeof ACCESS_TYPE;
    actions: ("read" | "write")[];
    categories: string[];
    purposes: { code: string; description: string }[];
    narrowedTo?: { entryIds: string[] };
  }[];
  scopes: string[];
  issuedAt: string;
  expiresAt: string | null;
}
interface OwnGrantResult {
  grant: ClientGrant;
  directives: ReturnType<typeof matchingDirectives>;
}
export interface AuthorizationConfiguration {
  issuer: string;
  resource: string;
  clients: ClientRegistration[];
  copyLifetimeMs?: number;
}
/** Infrastructure-only synchronous capability. It never leaves the experiment store. */
export interface AuthorityKernel {
  readonly app?: AppBinding;
  readonly logicalRemoval?: boolean;
  assertUnchangedOwner(): void;
  onGrantEnd(action: () => void): void;
  observeWriteDisclosure(
    eligible: (db: DatabaseSync) => boolean,
    until: number,
  ): { readonly invalidated: boolean; release(): void };
  snapshot<T>(operation: (db: DatabaseSync) => T): T;
  read<T>(operation: (db: DatabaseSync) => T): T;
  write<T>(operation: (db: DatabaseSync) => T, beforeCommit?: () => void): T;
  now(): number;
  append(db: DatabaseSync, event: any, acknowledgedAt?: string): void;
}
export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const random = () => randomBytes(24).toString("base64url");
export const BOOTSTRAP_NOTICE =
  "Approve these synthetic persona statements and the explicitly simulated lifecycle/version test setup. This is not Lucas's personal data.";
const uuid = () => `urn:uuid:${randomUUID()}`;
const iso = (n: number) => new Date(n).toISOString();
const parse = (value: any) => JSON.parse(String(value));
const grantExpiry = (grant: any): number =>
  grant.expiresAt === null ? Infinity : Date.parse(grant.expiresAt);
const credentialExpiry = (grant: any): number =>
  grant.expiresAt === null
    ? Date.parse(grant.issuedAt) + CREDENTIAL_FAMILY_SECONDS * 1000
    : Date.parse(grant.expiresAt);
const equal = (a: string, b: string) =>
  timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
const settings = (db: DatabaseSync): any =>
  db.prepare("SELECT * FROM authorization_settings").get();
// Consent depends on standing rules and directives, not the broader management
// review generation. Append-only events also detect a change later restored.
function consentPolicySequence(db: DatabaseSync): number {
  return Number(
    db
      .prepare(
        `SELECT coalesce(max(sequence),0) n FROM audit_events
    WHERE json_extract(event,'$.eventType') IN
      ('rule.set','rule.removed','directive.set','directive.removed')`,
      )
      .get().n,
  );
}
const metadata = (db: DatabaseSync): any =>
  db.prepare("SELECT * FROM store_metadata").get();
function assembled(row: any): any {
  return { ...parse(row.document), status: row.status };
}
function grantRow(db: DatabaseSync, id: string): any {
  return db.prepare("SELECT * FROM grants WHERE id=?").get(id);
}
function policies(db: DatabaseSync, kind: string): any[] {
  return db
    .prepare("SELECT document FROM policies WHERE kind=? ORDER BY id")
    .all(kind)
    .map((r) => parse(r.document));
}
// The database key stays usable for inspection and removal even when the
// policy document is not an object. Enforcement always reads the raw document.
function managementPolicy(kind: string, id: string, document: unknown): any {
  const policy = parse(document);
  return {
    ...(object(policy) ? policy : {}),
    [kind === "rules" ? "ruleId" : "directiveId"]: id,
  };
}
function managementPolicies(db: DatabaseSync, kind: string): any[] {
  return db
    .prepare("SELECT id,document FROM policies WHERE kind=? ORDER BY id")
    .all(kind)
    .map((row) => managementPolicy(kind, String(row.id), row.document));
}
function directiveSignature(grant: any, directives: any[]): string {
  const reached = [
    ...new Set<string>(grant.access.flatMap((d: any) => d.categories)),
  ];
  let applicable: any[];
  try {
    applicable = clientDirectives(
      grant.client.operator.id,
      reached,
      directives,
    );
  } catch (error) {
    if (!(error instanceof ReadResultError)) throw error;
    // Administrative repair must remain available. A change to uncertain
    // policy invalidates saved responses even when a selector was empty.
    return canonical({ unresolved: directives });
  }
  return canonical(
    [
      ...new Set(
        applicable.map(
          ({
            directiveId,
            createdAt,
            setBy,
            categories,
            operators,
            ...d
          }: any) =>
            canonical({
              ...d,
              // Matching has already resolved this operator. Only the selector's
              // intersection with this candidate/grant can change its applicable meaning.
              categories: reached.every(
                (c) => !categories || categories.includes(c),
              )
                ? null
                : reached.filter((c) => categories.includes(c)).sort(),
            }),
        ),
      ),
    ].sort(),
  );
}

function clientDocument(client: ClientRegistration) {
  return {
    id: client.id,
    name: client.name,
    operator: client.operator,
    ...(client.claims ? { claims: client.claims } : {}),
    ...(client.notificationEndpoint
      ? { notificationEndpoint: client.notificationEndpoint }
      : {}),
    ...(client.legalRetention ? { legalRetention: client.legalRetention } : {}),
  };
}
function event(
  db: DatabaseSync,
  eventType: string,
  now: number,
  grant: any,
  initiator: any,
  data: Record<string, any> = {},
): any {
  const meta = metadata(db);
  // Protocol filters use only membership recorded on this event.
  let recorded: string[] | undefined;
  if (
    grant &&
    (eventType.startsWith("grant.") || eventType === "revocation.notified")
  )
    recorded = grant.access.flatMap((d) => d.categories);
  else if (/^(rule|directive)\.(set|removed)$/.test(eventType)) {
    // Preserve damaged selectors in the removal record for inspection, but
    // never infer category membership from them or prevent administrative repair.
    if (validCategories(data.categories)) recorded = data.categories;
  } else if (eventType === "context.shared") recorded = data.possibleCategories;
  return {
    eventId: uuid(),
    eventType,
    timestamp: iso(now),
    participants: {
      initiator,
      provider: { id: meta.provider_id },
      // §3.9 also requires this correlation identifier on non-disclosure grant events.
      ...(grant
        ? {
            authorizingPrincipal: { id: meta.subject_id },
            requestingParty: { id: meta.subject_id },
            retrievalId: uuid(),
          }
        : {}),
      ...(initiator.role === "context-client"
        ? { clientOperator: grant.client.operator }
        : {}),
      ...(initiator.role === "management-client"
        ? { clientOperator: { id: "https://example.test/operators/synthetic" } }
        : {}),
    },
    entryId: null,
    relatedEntryId: null,
    grantId: grant?.grantId ?? null,
    ...(recorded?.length ? { categories: [...new Set(recorded)] } : {}),
    data: {
      ...data,
      ...(eventType === "grant.issued" ? { client: grant.client } : {}),
      ...(grant?.app
        ? { enrollmentId: grant.app.enrollment.enrollmentId }
        : {}),
    },
  };
}
// A pending app request has its own lifetime, independent of any shorter
// review or subsequent grant. Consume and explain its end atomically.
export function finishAppRequests(
  db: DatabaseSync,
  now: number,
  append: (event: any) => void,
  reason: "expiry" | "end",
  clientId?: string,
) {
  const pending = db
    .prepare(
      `SELECT id,document,expires_at,interaction_id FROM consent_reviews
    WHERE consumed=0 AND json_type(document,'$.app')='object' ORDER BY rowid`,
    )
    .all();
  for (const row of pending) {
    const request: AppRequest = parse(row.document).app;
    const { enrollment, category, reference, deadline } = request;
    if (clientId && enrollment.clientId !== clientId) continue;
    if (deadline !== row.expires_at || reference !== row.interaction_id)
      denied();
    const overdue = deadline <= now;
    if (!overdue && reason === "expiry") continue;
    db.prepare("UPDATE consent_reviews SET consumed=1 WHERE id=?").run(row.id);
    append(
      event(
        db,
        overdue ? "app.request-expired" : "app.request-ended",
        now,
        null,
        { role: "hcp-provider", id: metadata(db).provider_id },
        {
          clientId: enrollment.clientId,
          enrollmentId: enrollment.enrollmentId,
          category,
          requestId: hash(reference),
          expiresAt: iso(deadline),
        },
      ),
    );
  }
}

export function expireGrants(
  db: DatabaseSync,
  cutoff: number,
  clock: () => number,
  append: (event: any) => void,
): void {
  for (const row of db
    .prepare(
      "SELECT * FROM grants WHERE status='active' AND expires_at<=? ORDER BY id",
    )
    .all(cutoff)) {
    const grant = assembled(row);
    db.prepare("UPDATE grants SET status='expired' WHERE id=?").run(row.id);
    invalidateResponses(db, String(row.id));
    append(
      event(
        db,
        "grant.expired",
        clock(),
        grant,
        { role: "authorization-service", id: metadata(db).provider_id },
        { reason: "expiresAt", expiredAt: grant.expiresAt },
      ),
    );
  }
}

export class AuthorizationRepository {
  private readonly unresolvedWrites = new WeakMap<
    object,
    { authorityUntil: number; disclosureUntil: number }
  >();
  private readonly imports = new WeakMap<
    object,
    {
      original: boolean;
      credential: string;
      reviewUntil: number;
      reviewId: string;
    }
  >();
  private readonly writeConflicts = new WeakMap<
    object,
    {
      credential: string;
      grantId: string;
      binding: any;
      attempt: {
        operation: WriteOperation;
        input: any;
        entryId?: string;
        purpose: string;
        capacity: string;
        proposalId?: string;
      };
    }
  >();
  private readonly writes = new WeakMap<
    object,
    {
      credential: string;
      grantId: string;
      original: boolean;
      binding: any;
      response: { status: number; bytes: string };
      originalDisclosure?: { readonly invalidated: boolean; release(): void };
    }
  >();
  private readonly reads = new WeakMap<
    object,
    {
      credential: string;
      request: ReadRequest;
      revision: number;
      copyUntil: number;
      selected: string;
    }
  >();
  private readonly copyLifetimeMs: number;
  constructor(
    private readonly kernel: AuthorityKernel,
    readonly configuration: AuthorizationConfiguration,
    human: string,
  ) {
    keys(configuration, ["issuer", "resource", "clients", "copyLifetimeMs"]);
    this.copyLifetimeMs = configuration.copyLifetimeMs ?? 3600_000;
    if (
      !Number.isSafeInteger(this.copyLifetimeMs) ||
      this.copyLifetimeMs < 1 ||
      this.copyLifetimeMs > 3600_000
    )
      invalid();
    const issuer = new URL(configuration.issuer);
    const hostTrial = issuer.hostname === "localhost";
    if (kernel.logicalRemoval && hostTrial) invalid();
    if (
      issuer.protocol !== "https:" ||
      !["as.hcp.test", "localhost"].includes(issuer.hostname) ||
      issuer.origin !== configuration.issuer ||
      configuration.resource !== configuration.issuer ||
      !Array.isArray(configuration.clients) ||
      configuration.clients.length !== (hostTrial ? 1 : 2) ||
      typeof human !== "string" ||
      !/^[A-Za-z0-9_-]{43,}$/.test(human)
    )
      invalid();
    for (const client of configuration.clients) {
      keys(client, [
        "id",
        "name",
        "operator",
        "redirectUri",
        "claims",
        "notificationEndpoint",
        "legalRetention",
      ]);
      keys(client.operator, ["id", "name"]);
      if (
        !(hostTrial ? demoClient(client) : ["a", "b"].includes(client.id)) ||
        !client.name?.trim() ||
        !client.operator.name?.trim() ||
        !uri(client.operator.id)
      )
        invalid();
      const callback = new URL(client.redirectUri);
      const local = localRegistration(client.id);
      if (
        callback.protocol !== "https:" ||
        callback.hostname !==
          (hostTrial ? "127.0.0.1" : `client-${client.id}.hcp.test`) ||
        callback.username ||
        callback.password ||
        callback.hash ||
        callback.search
      )
        invalid();
      if (
        hostTrial &&
        (callback.pathname !== "/callback" ||
          !/^\d+$/.test(callback.port) ||
          Number(callback.port) < 1024 ||
          callback.port === issuer.port ||
          (local
            ? client.name !== local.name ||
              client.operator.id !== local.operator.id ||
              client.operator.name !== local.operator.name
            : client.name !== "Claude Code C7b synthetic trial" ||
              client.operator.id !== "https://www.anthropic.com" ||
              client.operator.name !== "Anthropic") ||
          client.notificationEndpoint !== undefined ||
          client.legalRetention !== undefined)
      )
        invalid();
      if (
        client.claims !== undefined &&
        (!strings(client.claims, 0) || client.claims.length)
      )
        invalid(); // no directive-following claims in this experiment
      if (
        client.notificationEndpoint !== undefined &&
        client.notificationEndpoint !== `${callback.origin}/revocations`
      )
        invalid();
      if (client.legalRetention !== undefined) {
        keys(client.legalRetention, ["record", "obligation", "period"]);
        for (const key of ["record", "obligation", "period"])
          if (
            typeof client.legalRetention[key] !== "string" ||
            !client.legalRetention[key].trim() ||
            client.legalRetention[key].length > 2048
          )
            invalid();
      }
    }
    if (
      new Set(configuration.clients.map((c) => c.id)).size !==
      (hostTrial ? 1 : 2)
    )
      invalid();
    this.configuration = structuredClone(configuration);
    const existing = kernel.read(settings);
    if (existing) {
      if (
        existing.configuration !== JSON.stringify(this.configuration) ||
        !equal(String(existing.human_verifier), hash(human))
      )
        denied();
    } else
      kernel.write((db) => {
        db.prepare("INSERT INTO authorization_settings VALUES(1,?,?,?,0)").run(
          JSON.stringify(this.configuration),
          hash(human),
          JSON.stringify({
            cursorKey: random(),
            ...(kernel.app ? { protocol: createProtocolMaterial() } : {}),
          }),
        );
        for (const client of this.configuration.clients)
          db.prepare("INSERT INTO client_subjects VALUES(?,?)").run(
            client.id,
            uuid(),
          );
      });
  }
  private installed?: InstalledSession;
  // On a verified app reopen, expire overdue grants first (kernel.write).
  // Retire all remaining grants, including interrupted person writes, before
  // admitting any new session. Retain the audit and mutation receipts.
  endPreviousAppRun(credential: string) {
    if (!this.kernel.app) denied();
    this.kernel.write((db) => {
      if (!equal(String(settings(db).human_verifier), hash(credential)))
        denied();
      for (const row of db
        .prepare("SELECT id FROM grants WHERE status='active'")
        .all())
        this.revokeIn(db, String(row.id), {
          role: "hcp-provider",
          id: metadata(db).provider_id,
        });
      finishAppRequests(
        db,
        this.kernel.now(),
        (e) => this.kernel.append(db, e),
        "end",
      );
      db.exec(`DELETE FROM human_sessions;
        DELETE FROM protocol_objects;
        UPDATE consent_reviews SET consumed=1 WHERE consumed=0;
        UPDATE management_reviews SET consumed=1 WHERE consumed=0;
        UPDATE person_write_capabilities SET consumed=1 WHERE consumed=0`);
    });
  }

  appEnrollments(credential: string): Enrollment[] {
    const app = this.kernel.app;
    if (!app) denied();
    return this.kernel.read((db) => {
      this.management(db, credential);
      return app.read(db);
    });
  }

  changeAppEnrollment(
    credential: string,
    expected: Enrollment,
    action: EnrollmentAction,
  ): Enrollment {
    const app = this.kernel.app;
    if (!app) denied();
    let until: number;
    return this.kernel.write(
      (db) => {
        until = this.management(db, credential);
        const next = app.next(db, expected, action);
        const { clientId, enrollmentId, revision, status } = next;
        const initiator = {
          role: "management-client",
          id: "urn:context-router:synthetic-management",
        };
        if (action === "block" || action === "disconnect") {
          finishAppRequests(
            db,
            this.kernel.now(),
            (e) => this.kernel.append(db, e),
            "end",
            clientId,
          );
          db.prepare(
            `UPDATE consent_reviews SET consumed=1
          WHERE consumed=0 AND json_extract(document,'$.client.id')=?`,
          ).run(clientId);
          for (const row of db
            .prepare(
              "SELECT id FROM grants WHERE status='active' AND client_id=?",
            )
            .all(clientId))
            this.revokeIn(db, String(row.id), initiator);
        }
        this.kernel.append(
          db,
          event(db, "app.enrollment", this.kernel.now(), null, initiator, {
            clientId,
            enrollmentId,
            revision,
            status,
            action,
          }),
        );
        app.seal(db);
        return next;
      },
      () => {
        if (this.kernel.now() >= until)
          throw new AuthorityError("unauthenticated");
      },
    );
  }

  // Only management can pair a simulated connector. Each returned capability
  // captures a verified enrollment, never a management secret. It cannot
  // pick another registration or follow a replacement generation.
  appConnector(credential: string, expected: Enrollment) {
    const app = this.kernel.app;
    if (!app) denied();
    const enrollment = this.kernel.read((db) => {
      this.management(db, credential);
      return enrolled(app, db, expected);
    });
    const { clientId, enrollmentId } = enrollment;
    const client = this.configuration.clients.find((c) => c.id === clientId);
    if (!client) denied();
    const resolve = (reference: string) =>
      this.kernel.read((db) => {
        enrolled(app, db, enrollment);
        if (typeof reference !== "string" || !reference) invalid();
        const row = db
          .prepare("SELECT * FROM consent_reviews WHERE interaction_id=?")
          .get(reference);
        const request: AppRequest = row && parse(row.document).app;
        if (
          !request ||
          request.enrollment.enrollmentId !== enrollmentId ||
          request.enrollment.revision !== enrollment.revision
        )
          denied();
        const grant = db
          .prepare(
            "SELECT id,status FROM grants WHERE client_id=? AND json_extract(document,'$.app.reference')=?",
          )
          .get(clientId, reference);
        if (grant?.status === "active")
          return {
            status: "approved",
            grant: this.active(db, String(grant.id), clientId),
          };
        if (grant) return { status: "ended", grant: undefined };
        if (row.consumed) {
          // A restart or switch ends a request without a person's decline.
          const closed = db
            .prepare(
              `SELECT json_extract(event,'$.eventType') AS outcome FROM audit_events
            WHERE json_extract(event,'$.data.requestId')=? AND json_extract(event,'$.data.enrollmentId')=?
            ORDER BY sequence DESC LIMIT 1`,
            )
            .get(hash(reference), enrollmentId);
          return {
            status:
              closed?.outcome === "app.declined"
                ? "declined"
                : closed?.outcome === "app.request-expired"
                  ? "expired"
                  : "ended",
            grant: undefined,
          };
        }
        return {
          status:
            Number(row.expires_at) <= this.kernel.now() ? "expired" : "pending",
          grant: undefined,
        };
      });
    return Object.freeze({
      request: (category: Category) => {
        scope(category);
        return this.kernel.write((db) => {
          enrolled(app, db, enrollment);
          const now = this.kernel.now();
          if (
            pendingRequest(db, clientId, now) ||
            db
              .prepare(
                "SELECT 1 FROM grants WHERE client_id=? AND status='active'",
              )
              .get(clientId)
          )
            denied();
          // Reconnecting and re-enrolling do not reset the registration limit.
          const count = db
            .prepare(
              `SELECT count(*) AS n FROM audit_events WHERE
            json_extract(event,'$.eventType')='app.requested' AND json_extract(event,'$.data.clientId')=?
            AND json_extract(event,'$.timestamp')>?`,
            )
            .get(clientId, iso(now - 60000));
          if (Number(count.n) >= 5) denied();
          const reference = random();
          const request: AppRequest = {
            reference,
            enrollment,
            category,
            deadline: now + 300000,
          };
          db.prepare(
            `INSERT INTO consent_reviews(id,interaction_id,binding_hash,csrf_hash,expires_at,document)
            VALUES(?,?,'','',?,?)`,
          ).run(
            random(),
            reference,
            request.deadline,
            JSON.stringify({ client: clientDocument(client), app: request }),
          );
          this.kernel.append(
            db,
            event(
              db,
              "app.requested",
              now,
              null,
              { role: "hcp-provider", id: metadata(db).provider_id },
              {
                clientId,
                enrollmentId,
                category,
                requestId: hash(reference),
                expiresAt: iso(request.deadline),
              },
            ),
          );
          return { reference, status: "pending" as const };
        });
      },
      status: (reference: string) => ({
        reference,
        status: resolve(reference).status,
      }),
      accessToken: (reference: string) => {
        const { grant } = resolve(reference);
        if (!grant) denied();
        const token = random(),
          exp = Math.floor(Date.parse(grant.expiresAt) / 1000);
        this.protocolUpsert(
          "AccessToken",
          token,
          {
            kind: "AccessToken",
            jti: token,
            clientId,
            accountId: this.accountId(),
            grantId: grant.grantId,
            rar: this.oauthGrant(grant.grantId, clientId).access,
            scope: grant.scopes.join(" "),
            aud: this.configuration.resource,
            exp,
          },
          900,
        );
        return token;
      },
    });
  }

  recordAppDenial(
    credential: string,
    expected: Enrollment,
    category: Category,
  ) {
    const app = this.kernel.app;
    if (!app) denied();
    scope(category);
    this.recordDenial((db) => {
      this.management(db, credential);
      return enrolled(app, db, expected);
    }, category);
  }
  // Share a rolling minute across every connection to each of the two
  // registered clients. Reconnect and re-enrollment cannot reset the bound.
  private readonly denialTimes = new Map<string, number[]>();
  private recordDenial(
    authorize: (db: DatabaseSync) => Enrollment,
    category?: Category,
  ) {
    const recorded = this.kernel.write((db) => {
      const { clientId, enrollmentId } = authorize(db);
      const now = this.kernel.now();
      const recent = (this.denialTimes.get(clientId) ?? []).filter(
        (at) => at > now - 60000,
      );
      if (recent.length >= 120) return;
      this.kernel.append(
        db,
        event(
          db,
          "app.read-denied",
          now,
          null,
          { role: "hcp-provider", id: metadata(db).provider_id },
          { clientId, enrollmentId, ...(category ? { category } : {}) },
        ),
      );
      return { clientId, times: [...recent, now] };
    });
    if (recorded) this.denialTimes.set(recorded.clientId, recorded.times);
  }
  private recordReadDenial(
    error: unknown,
    credential: string,
    request: ReadRequest,
  ) {
    if (
      !this.kernel.app ||
      !(error instanceof AuthorityError) ||
      error.kind !== "denied"
    )
      return;
    // Only a single explicit, recognized query category is safe to show.
    // Never resolve a refused reference outside its grant or log the inputs.
    const category =
      request.categories?.length === 1 ? request.categories[0] : undefined;
    this.recordDenial(
      (db) => {
        // Revalidate after rollback. A stale bearer cannot identify a later
        // enrollment, even if the same registration has access again.
        const { grant } = this.readAuthority(db, credential);
        if (!grant.app) denied();
        return grant.app.enrollment;
      },
      category === "general_preferences" || category === "work_context"
        ? category
        : undefined,
    );
  }
  appPending(credential: string, clientId: string) {
    const app = this.kernel.app;
    if (!app) denied();
    return this.kernel.read((db) => {
      this.management(db, credential);
      const request = pendingRequest(db, clientId, this.kernel.now());
      if (request) enrolled(app, db, request.enrollment);
      return request;
    });
  }
  declineAppAccess(credential: string, clientId: string, reference: string) {
    const app = this.kernel.app;
    if (!app) denied();
    let until: number;
    this.kernel.write(
      (db) => {
        until = this.management(db, credential);
        const now = this.kernel.now(),
          request = pendingRequest(db, clientId, now);
        if (!request || request.reference !== reference) denied();
        const { enrollmentId } = enrolled(app, db, request.enrollment);
        if (
          db
            .prepare(
              "UPDATE consent_reviews SET consumed=1 WHERE interaction_id=? AND consumed=0",
            )
            .run(reference).changes !== 1
        )
          denied();
        this.kernel.append(
          db,
          event(
            db,
            "app.declined",
            now,
            null,
            {
              role: "management-client",
              id: "urn:context-router:synthetic-management",
            },
            { clientId, enrollmentId, requestId: hash(reference) },
          ),
        );
      },
      () => {
        if (this.kernel.now() >= until) denied();
      },
    );
  }
  reviewAppAccess(
    credential: string,
    clientId: string,
    reference: string,
    entries: Versions,
    durationSeconds: number,
    binding: string,
  ) {
    const pending = this.appPending(credential, clientId);
    if (!pending || pending.reference !== reference) denied();
    if (
      !Number.isSafeInteger(durationSeconds) ||
      durationSeconds < 1 ||
      durationSeconds > 900
    )
      invalid();
    const versions = appVersions(entries);
    return this.reviewConsent(
      credential,
      {
        clientId,
        resource: this.configuration.resource,
        interactionId: reference,
        access: expectedAccess(pending.category),
      },
      { durationSeconds, entryIds: versions.map((e) => e.id) },
      binding,
      { ...pending, versions },
    );
  }
  bootstrapPin() {
    return this.kernel.read(fixturePin);
  }
  bindInstalled(session: InstalledSession) {
    if (this.installed || this.bootstrapPin() !== session.inventory) denied();
    this.installed = session;
  }
  installedCurrent(token: string, id: string) {
    if (!this.installed) denied();
    return this.kernel.read((db) => {
      const a = this.readAuthority(db, token);
      if (a.grant.grantId !== id) denied();
      if (
        deniedCategories(
          a.grant.client,
          ["general_preferences"],
          policies(db, "rules"),
          "review",
        ).length
      )
        denied();
      return Math.min(a.tokenUntil, grantExpiry(a.grant));
    });
  }
  private management(db: DatabaseSync, credential: string): number {
    if (typeof credential !== "string")
      throw new AuthorityError("unauthenticated");
    if (equal(String(settings(db).human_verifier), hash(credential)))
      return Infinity;
    const session = db
      .prepare("SELECT * FROM human_sessions WHERE id_hash=?")
      .get(hash(credential));
    if (
      !session?.authenticated ||
      Number(session.expires_at) <= this.kernel.now()
    )
      throw new AuthorityError("unauthenticated");
    return Number(session.expires_at);
  }
  private readonly removals = new WeakMap<
    object,
    {
      id: string;
      revision: number;
      verifier: string;
      started: number;
      until: number;
    }
  >();

  reviewLogicalRemoval(credential: string, id: string) {
    return this.kernel.read((db) => {
      const until = this.management(db, credential);
      if (this.installed || !this.kernel.logicalRemoval) denied();
      const row = removalTarget(db, id);
      const started = this.kernel.now();
      const ticket = Object.freeze({
        id,
        version: Number(row.current_version),
        scope: "synthetic-logical-only",
        expiresAt: iso(Math.min(until, started + 60_000)),
      });
      this.removals.set(ticket, {
        id,
        revision: Number(row.revision),
        verifier: hash(credential),
        started,
        until,
      });
      return ticket;
    });
  }

  confirmLogicalRemoval(credential: string, ticket: object) {
    const r = this.removals.get(ticket);
    this.removals.delete(ticket);
    if (!r) denied();
    let until = r.until;
    const fresh = () => {
      const now = this.kernel.now();
      if (
        !Number.isFinite(now) ||
        now < r.started ||
        now >= until ||
        now - r.started >= 60_000
      )
        denied();
    };
    this.kernel.write((db) => {
      until = Math.min(until, this.management(db, credential));
      if (!equal(hash(credential), r.verifier)) denied();
      const row = removalTarget(db, r.id);
      if (Number(row.revision) !== r.revision) denied();
      fresh();
      const redacted = removeEntry(db, r.id);
      const audit = event(
        db,
        "context.logicalRemoval",
        this.kernel.now(),
        null,
        {
          role: "management-client",
          id: "urn:context-router:synthetic-management",
        },
        { version: Number(row.current_version), redacted },
      );
      audit.entryId = r.id;
      audit.categories = parse(row.classification).categories;
      this.kernel.append(db, audit);
    }, fresh);
  }

  assertServing(): void {
    this.kernel.snapshot(() => undefined);
  }
  isManagement(credential: string): boolean {
    return this.kernel.snapshot((db) => {
      try {
        this.management(db, credential);
        return true;
      } catch (e) {
        if (e instanceof AuthorityError) return false;
        throw e;
      }
    });
  }
  accountId(): string {
    return this.kernel.read((db) => String(metadata(db).subject_id));
  }
  entryReadEnabled(): boolean {
    return this.kernel.read((db) => {
      const row = db.prepare("SELECT mode,state FROM fixture_bootstrap").get();
      return row.mode === "approved" && row.state === "closed";
    });
  }
  bootstrapPending(): boolean {
    return this.kernel.read(
      (db) =>
        db.prepare("SELECT state FROM fixture_bootstrap").get().state ===
        "pending",
    );
  }
  reviewBootstrap(credential: string): any {
    return this.kernel.write((db) => {
      this.management(db, credential);
      const row = db.prepare("SELECT * FROM fixture_bootstrap").get();
      if (row.mode !== "approved" || row.state !== "pending") denied();
      const reviewId = random(),
        digest = hash(String(row.bundle));
      db.prepare(
        "UPDATE fixture_bootstrap SET review_id=?,review_digest=?,review_expires=?",
      ).run(reviewId, digest, this.kernel.now() + 300_000);
      return {
        reviewId,
        digest,
        fixtures: parse(row.bundle),
        notice: BOOTSTRAP_NOTICE,
      };
    });
  }
  approveBootstrap(credential: string, reviewId: string, digest: string): void {
    this.kernel.write((db) => {
      this.management(db, credential);
      const row = db.prepare("SELECT * FROM fixture_bootstrap").get(),
        now = this.kernel.now();
      if (
        row.mode !== "approved" ||
        row.state !== "pending" ||
        !row.review_id ||
        row.review_id !== reviewId ||
        row.review_digest !== digest ||
        hash(String(row.bundle)) !== digest ||
        Number(row.review_expires) <= now
      )
        denied();
      const fixtures = parse(row.bundle),
        client = {
          id: "urn:context-router:synthetic-initializer",
          name: "Authenticated synthetic fixture initializer",
          operator: {
            id: "https://example.test/operators/synthetic",
            name: "Synthetic fixture operator",
          },
        };
      const pseudonym = { id: uuid() };
      const grant = {
        grantId: uuid(),
        subject: pseudonym,
        authorizingPrincipal: pseudonym,
        requestingParty: {
          type: "person",
          id: pseudonym.id,
          name: "Synthetic context subject",
        },
        client,
        access: [
          {
            type: ACCESS_TYPE,
            actions: ["write"],
            categories: [
              ...new Set(
                fixtures.flatMap((f: any) => f.classification.categories),
              ),
            ],
            purposes: [
              {
                code: "urn:context-router:purpose:synthetic-bootstrap",
                description:
                  "Initialize exactly the reviewed synthetic statements",
              },
            ],
          },
        ],
        scopes: [],
        grantType: "temporary",
        issuedAt: iso(now),
        expiresAt: iso(Number(row.review_expires)),
        status: "active",
      };
      db.prepare("INSERT INTO client_subjects VALUES(?,?)").run(
        client.id,
        pseudonym.id,
      );
      db.prepare("INSERT INTO grants VALUES(?,?,?,'active',?)").run(
        grant.grantId,
        client.id,
        row.review_expires,
        JSON.stringify(grant),
      );
      this.kernel.append(
        db,
        event(
          db,
          "grant.issued",
          now,
          grant,
          { role: "authorization-service", id: this.configuration.issuer },
          {
            access: grant.access,
            grantType: grant.grantType,
            expiresAt: grant.expiresAt,
            modality: "private-fixture-initializer",
            acr: "urn:context-router:acr:local-credential",
            fixtureDigest: digest,
          },
        ),
      );
      insertFixtures(
        db,
        fixtures,
        () => this.kernel.now(),
        (e) => this.kernel.append(db, e),
        { grant, at: now },
      );
      this.revokeIn(db, grant.grantId, {
        role: "management-client",
        id: client.id,
      });
      db.prepare(
        "UPDATE fixture_bootstrap SET state='closed',authority_id=?",
      ).run(grant.grantId);
    });
  }
  private newSession(
    db: DatabaseSync,
    authenticated: boolean,
    deadline = Infinity,
  ): any {
    const token = random(),
      csrf = random();
    const now = this.kernel.now();
    if (deadline <= now) throw new AuthorityError("unauthenticated");
    db.prepare("INSERT INTO human_sessions VALUES(?,?,?,?)").run(
      hash(token),
      csrf,
      Math.min(deadline, now + (authenticated ? 12 * 3600_000 : 600_000)),
      authenticated ? 1 : 0,
    );
    return { token, csrf, authenticated };
  }
  beginBrowserSession(): any {
    return this.kernel.write((db) => this.newSession(db, false));
  }
  browserSession(token: string, csrf?: string): any {
    return this.kernel.snapshot((db) => {
      const s: any =
        typeof token === "string" &&
        db
          .prepare("SELECT * FROM human_sessions WHERE id_hash=?")
          .get(hash(token));
      if (
        !s ||
        s.expires_at <= this.kernel.now() ||
        (csrf !== undefined && !equal(s.csrf, csrf))
      )
        denied();
      return { csrf: s.csrf, authenticated: !!s.authenticated };
    });
  }
  loginBrowser(
    token: string,
    csrf: string,
    credential: string,
    appDeadline?: number,
  ): any {
    // Provider transactions use this persisted deadline at admission and
    // commit. Rotating an app session must not extend management authority.
    if (
      appDeadline !== undefined &&
      (!this.kernel.app || !Number.isSafeInteger(appDeadline))
    )
      invalid();
    this.browserSession(token, csrf);
    return this.kernel.write((db) => {
      // Login accepts only the provisioned human credential, never another session/token.
      if (
        typeof credential !== "string" ||
        !equal(String(settings(db).human_verifier), hash(credential))
      )
        denied();
      const s: any = db
        .prepare("SELECT * FROM human_sessions WHERE id_hash=?")
        .get(hash(token));
      if (!s || s.expires_at <= this.kernel.now() || !equal(s.csrf, csrf))
        denied();
      db.prepare("DELETE FROM human_sessions WHERE id_hash=?").run(hash(token));
      return this.newSession(db, true, appDeadline);
    });
  }
  /** Keys and library objects are protocol processing state in the same owned store. */
  protocolSecrets(create: () => any): any {
    return this.kernel.write((db) => {
      const value = parse(settings(db).secrets);
      if (!value.protocol) {
        if (this.kernel.app) denied();
        value.protocol = create();
        db.prepare("UPDATE authorization_settings SET secrets=?").run(
          JSON.stringify(value),
        );
      }
      return value.protocol;
    });
  }
  private protocolBinding(
    db: DatabaseSync,
    model: string,
    id: string,
    p: any,
  ): void {
    if (
      ![
        "Grant",
        "AuthorizationCode",
        "AccessToken",
        "RefreshToken",
        "Session",
        "Interaction",
      ].includes(model) ||
      p.kind !== model ||
      p.jti !== id
    )
      invalid();
    if (
      !["Grant", "AuthorizationCode", "AccessToken", "RefreshToken"].includes(
        model,
      )
    )
      return;
    const g = this.active(db, model === "Grant" ? id : p.grantId, p.clientId);
    if (
      p.accountId !== metadata(db).subject_id ||
      p.clientId !== g.client.id ||
      !Number.isSafeInteger(p.exp) ||
      p.exp * 1000 > credentialExpiry(g)
    )
      denied();
    const details = this.publicGrant(db, g).access;
    if (JSON.stringify(p.rar) !== JSON.stringify(details)) denied();
    const scope = g.scopes.join(" ");
    if (model === "Grant") {
      if (
        JSON.stringify(p.resources) !==
          JSON.stringify({ [this.configuration.resource]: scope }) ||
        p.openid
      )
        denied();
    } else {
      if (p.scope !== scope) denied();
      if (model === "AuthorizationCode") {
        const resource =
          Array.isArray(p.resource) && p.resource.length === 1
            ? p.resource[0]
            : p.resource;
        if (
          resource !== this.configuration.resource ||
          p.redirectUri !==
            this.configuration.clients.find((c) => c.id === g.client.id)!
              .redirectUri ||
          p.codeChallengeMethod !== "S256" ||
          typeof p.codeChallenge !== "string" ||
          !/^[A-Za-z0-9_-]{43}$/.test(p.codeChallenge)
        )
          denied();
      } else if (model === "RefreshToken") {
        const resource =
          Array.isArray(p.resource) && p.resource.length === 1
            ? p.resource[0]
            : p.resource;
        if (
          g.grantType !== "persistent" ||
          resource !== this.configuration.resource
        )
          denied();
      } else if (
        p.aud !== this.configuration.resource ||
        p.exp * 1000 > this.kernel.now() + 3600_000
      )
        denied();
    }
  }
  protocolUpsert(
    model: string,
    id: string,
    payload: any,
    expiresIn: number,
  ): void {
    const guard = () => {
      if (model === "AccessToken" || model === "AuthorizationCode")
        this.installed?.issuance(payload.grantId, model === "AccessToken");
    };
    this.kernel.write((db) => {
      guard();
      this.protocolBinding(db, model, id, payload);
      if (!Number.isFinite(expiresIn) || expiresIn <= 0) denied();
      const expires = Math.min(
        this.kernel.now() + expiresIn * 1000,
        payload.exp * 1000,
      );
      if (!Number.isSafeInteger(expires) || expires <= this.kernel.now())
        denied();
      // Never revive consumed protocol state during an update.
      db.prepare(
        `INSERT INTO protocol_objects VALUES(?,?,?,?,?,NULL,?) ON CONFLICT(model,id_hash)
        DO UPDATE SET expires_at=excluded.expires_at, document=excluded.document, uid=excluded.uid`,
      ).run(
        model,
        hash(id),
        expires,
        model === "Grant" ? id : (payload.grantId ?? null),
        payload.uid ?? null,
        JSON.stringify(payload),
      );
    }, guard);
    if (model === "AuthorizationCode")
      this.installed?.review(iso(payload.exp * 1000));
    guard();
    // The durable write may cross an expiry boundary. No authority is released from an expired record.
    if (!this.protocolFind(model, id)) denied();
  }
  protocolFind(model: string, id: string, byUid = false): any {
    let knownToken = false;
    const found = this.kernel.read((db) => {
      const row: any = db
        .prepare(
          `SELECT * FROM protocol_objects WHERE model=? AND ${byUid ? "uid" : "id_hash"}=?`,
        )
        .get(model, byUid ? id : hash(id));
      if (!row) return undefined;
      knownToken = model === "AccessToken";
      if (row.expires_at <= this.kernel.now()) return undefined;
      const p = parse(row.document);
      try {
        this.protocolBinding(db, model, p.jti, p);
      } catch (e) {
        if (e instanceof AuthorityError) return undefined;
        throw e;
      }
      const result = {
        ...p,
        ...(row.consumed !== null ? { consumed: row.consumed } : {}),
      };
      // Binding can cross a deadline while resolving narrowed references.
      // The persisted token deadline is capped by both token and grant expiry.
      if (model === "AccessToken" && row.expires_at <= this.kernel.now())
        return undefined;
      return result;
    });
    // A lookup can be the first operation to observe expiry after admission.
    // Reconcile before reporting the refusal, including failed token bindings.
    if (!found && knownToken) this.kernel.read(() => undefined);
    return found;
  }
  protocolConsume(model: string, id: string): void {
    let grantId = "";
    const guard = () => {
      if (model === "AuthorizationCode")
        this.installed?.issuance(grantId, true);
    };
    const consumed = this.kernel.write((db) => {
      const row: any = db
        .prepare("SELECT * FROM protocol_objects WHERE model=? AND id_hash=?")
        .get(model, hash(id));
      if (!row || row.expires_at <= this.kernel.now()) denied();
      grantId = row.grant_id;
      guard();
      this.protocolBinding(db, model, id, parse(row.document));
      if (row.consumed !== null) {
        // Native callers may hold a pre-consumption snapshot. Commit the replay
        // revocation before reporting failure; throwing here would roll it back.
        this.revokeIn(db, row.grant_id, {
          role: "authorization-service",
          id: this.configuration.issuer,
        });
        db.prepare("DELETE FROM protocol_objects WHERE grant_id=?").run(
          row.grant_id,
        );
        return false;
      }
      const result = db
        .prepare(
          "UPDATE protocol_objects SET consumed=? WHERE model=? AND id_hash=? AND consumed IS NULL",
        )
        .run(Math.floor(this.kernel.now() / 1000), model, hash(id));
      if (result.changes !== 1) denied();
      return true;
    }, guard);
    if (!consumed) denied();
  }
  protocolDestroy(model: string, id: string): void {
    if (model === "Grant") {
      this.protocolRevoke(id);
      return;
    }
    this.kernel.write((db) => {
      const row = db
        .prepare(
          "SELECT consumed,grant_id FROM protocol_objects WHERE model=? AND id_hash=?",
        )
        .get(model, hash(id));
      // oidc-provider destroys a replayed refresh before its separate revoke call.
      // Deleting that evidence must therefore commit with the family revocation.
      if (model === "RefreshToken" && row?.consumed != null) {
        this.revokeIn(db, String(row.grant_id), {
          role: "authorization-service",
          id: this.configuration.issuer,
        });
        db.prepare("DELETE FROM protocol_objects WHERE grant_id=?").run(
          row.grant_id,
        );
      } else
        db.prepare(
          "DELETE FROM protocol_objects WHERE model=? AND id_hash=?",
        ).run(model, hash(id));
    });
  }
  protocolRevoke(id: string): void {
    this.kernel.write((db) => {
      if (grantRow(db, id))
        this.revokeIn(db, id, {
          role: "authorization-service",
          id: this.configuration.issuer,
        });
      db.prepare("DELETE FROM protocol_objects WHERE grant_id=?").run(id);
    });
  }
  private active(db: DatabaseSync, id: string, clientId?: string): any {
    const row = grantRow(db, id);
    if (
      !row ||
      row.status !== "active" ||
      (row.expires_at !== null && row.expires_at <= this.kernel.now()) ||
      (clientId !== undefined && row.client_id !== clientId)
    )
      denied();
    const grant = assembled(row);
    if (
      this.kernel.app &&
      this.configuration.clients.some((c) => c.id === row.client_id)
    ) {
      if (grant.client.id !== row.client_id || grant.grantId !== id) denied();
      verifyAppConsent(
        this.kernel.app,
        db,
        grant,
        policies(db, "rules"),
        this.kernel.now(),
      );
    }
    return grant;
  }
  private publicGrant(db: DatabaseSync, grant: ClientGrant): ClientGrant {
    // Validate and copy the complete restriction before substituting client
    // refs. An unknown restriction must fail closed, never disappear.
    const access: ClientGrant["access"] = validateAccess(grant.access);
    for (const detail of access) {
      if (!detail.narrowedTo) continue;
      detail.narrowedTo.entryIds = detail.narrowedTo.entryIds.map((id) => {
        const row = db
          .prepare("SELECT ref FROM grant_refs WHERE grant_id=? AND entry_id=?")
          .get(grant.grantId, id);
        if (typeof row?.ref !== "string") return denied();
        return row.ref;
      });
    }
    // The stored document also serves management and notification delivery.
    // Only project the fields this client is entitled to receive.
    const { client, requestingParty } = grant;
    const { operator, legalRetention } = client;
    return {
      grantId: grant.grantId,
      subject: { id: grant.subject.id },
      authorizingPrincipal: { id: grant.authorizingPrincipal.id },
      requestingParty: {
        type: requestingParty.type,
        id: requestingParty.id,
        name: requestingParty.name,
      },
      client: {
        id: client.id,
        name: client.name,
        operator: { id: operator.id, name: operator.name },
        ...(client.claims ? { claims: client.claims } : {}),
        ...(legalRetention
          ? {
              legalRetention: {
                record: legalRetention.record,
                obligation: legalRetention.obligation,
                period: legalRetention.period,
              },
            }
          : {}),
      },
      access,
      scopes: grant.scopes,
      grantType: grant.grantType,
      issuedAt: grant.issuedAt,
      expiresAt: grant.expiresAt,
      status: grant.status,
    };
  }
  // Recheck OIDC state inside the transaction that consumes consent.
  private consentDeadline(db: DatabaseSync, id: string, request?: any): number {
    const row = db
      .prepare(
        "SELECT expires_at,document FROM protocol_objects WHERE model='Interaction' AND id_hash=?",
      )
      .get(hash(id));
    if (!row) denied();
    const interaction = parse(row.document);
    if (
      interaction.jti !== id ||
      interaction.prompt?.name !== "consent" ||
      interaction.result ||
      !interaction.session?.uid
    )
      denied();
    const session = db
      .prepare(
        "SELECT expires_at,document FROM protocol_objects WHERE model='Session' AND uid=?",
      )
      .get(interaction.session.uid);
    if (
      !session ||
      parse(session.document).accountId !== interaction.session.accountId ||
      interaction.session.accountId !== metadata(db).subject_id
    )
      denied();
    const p = interaction.params;
    if (
      request &&
      (request.interactionId !== id ||
        request.clientId !== p.client_id ||
        request.resource !== p.resource ||
        (p.authorization_details
          ? canonical(request.access) !==
            canonical(JSON.parse(p.authorization_details))
          : request.scope !== p.scope))
    )
      denied();
    const deadline = Math.min(
      Number(row.expires_at),
      Number(session.expires_at),
    );
    if (!(deadline > this.kernel.now())) denied();
    return deadline;
  }
  consentDecided(id: string): boolean {
    return this.kernel.snapshot((db) =>
      Boolean(
        db
          .prepare(
            "SELECT 1 FROM consent_reviews WHERE interaction_id=? AND consumed=1",
          )
          .get(id),
      ),
    );
  }
  decline(credential: string, id: string): void {
    let until: number;
    this.kernel.write(
      (db) => {
        until = Math.min(
          this.management(db, credential),
          this.consentDeadline(db, id),
        );
        // Reserve the unique interaction even when decline precedes review.
        const decision = db
          .prepare(
            `INSERT INTO consent_reviews(id,interaction_id,binding_hash,csrf_hash,expires_at,consumed,document)
      VALUES(?,?, '', '',?,1,'{"declined":true}') ON CONFLICT(interaction_id) DO UPDATE SET consumed=1,document=excluded.document WHERE consumed=0`,
          )
          .run(random(), id, until);
        if (decision.changes !== 1) denied();
      },
      () => {
        if (this.kernel.now() >= until) denied();
      },
    );
  }
  review(
    credential: string,
    request: any,
    selection: any,
    binding: string,
  ): any {
    if (this.kernel.app) denied();
    return this.reviewConsent(credential, request, selection, binding);
  }
  private reviewConsent(
    credential: string,
    request: any,
    selection: any,
    binding: string,
    app?: AppConsent,
  ): any {
    keys(request, ["interactionId", "clientId", "resource", "access", "scope"]);
    keys(selection, ["durationSeconds", "purposes", "categories", "entryIds"]);
    if (
      typeof request.interactionId !== "string" ||
      !request.interactionId ||
      request.resource !== this.configuration.resource ||
      typeof binding !== "string" ||
      !binding
    )
      invalid();
    const client = this.configuration.clients.find(
      (c) => c.id === request.clientId,
    );
    if (!client) invalid();
    if (request.access !== undefined && request.scope !== undefined) invalid();
    const access =
      request.access !== undefined
        ? validateAccess(request.access)
        : scopeAccess(request.scope);
    checkDemoAccess(client, access, request.scope !== undefined);
    const demo = demoClient(client);
    const duration =
      selection.durationSeconds === undefined
        ? demo
          ? DEMO_SECONDS
          : 4 * 3600
        : selection.durationSeconds;
    if (demo && (duration > DEMO_SECONDS || selection.entryIds !== undefined))
      invalid();
    if (!Number.isSafeInteger(duration) || duration < 1 || duration > 86400)
      invalid();
    if (selection.categories !== undefined) {
      categories(selection.categories);
      if (
        selection.categories.some(
          (c: string) => !access.some((d) => d.categories.includes(c)),
        )
      )
        invalid();
    }
    if (selection.purposes !== undefined && !strings(selection.purposes))
      invalid();
    if (
      selection.entryIds !== undefined &&
      (!strings(selection.entryIds, 0) || !selection.entryIds.every(privateId))
    )
      invalid();
    return this.kernel.write((db) => {
      this.management(db, credential);
      if (this.kernel.app) {
        const pending = pendingRequest(db, client.id, this.kernel.now());
        if (
          !app ||
          !pending ||
          app.reference !== pending.reference ||
          pending.category !== app.category ||
          pending.enrollment.enrollmentId !== app.enrollment.enrollmentId
        )
          denied();
      }
      const prior = db
        .prepare("SELECT consumed FROM consent_reviews WHERE interaction_id=?")
        .get(request.interactionId);
      if (prior?.consumed) denied();
      const rules = policies(db, "rules"),
        exclusions: string[] = [],
        granted: any[] = [];
      for (const original of access) {
        const d = structuredClone(original);
        const selected = selection.categories
          ? d.categories.filter((c: string) => selection.categories.includes(c))
          : d.categories;
        const excluded = deniedCategories(
          clientDocument(client),
          selected,
          rules,
          "review",
        );
        exclusions.push(...excluded);
        d.categories = selected.filter((c: string) => !excluded.includes(c));
        if (!d.categories.length) continue;
        if (d.purposes === undefined) {
          if (
            !selection.purposes ||
            selection.purposes.some(
              (code: string) => !PURPOSES.some((p) => p.code === code),
            )
          )
            invalid();
          d.purposes = PURPOSES.filter((p) =>
            selection.purposes.includes(p.code),
          );
        } else if (selection.purposes) {
          if (
            selection.purposes.some(
              (code: string) => !d.purposes.some((p: any) => p.code === code),
            )
          )
            invalid();
          d.purposes = d.purposes.filter((p: any) =>
            selection.purposes.includes(p.code),
          );
        }
        if (selection.entryIds !== undefined) {
          if (
            d.narrowedTo &&
            selection.entryIds.some(
              (id: string) => !d.narrowedTo.entryIds.includes(id),
            )
          )
            invalid();
          d.narrowedTo = { entryIds: selection.entryIds };
        }
        if (d.narrowedTo)
          for (const id of d.narrowedTo.entryIds) {
            if (!db.prepare("SELECT id FROM entries WHERE id=?").get(id))
              invalid();
          }
        granted.push(d);
      }
      // Even fully denied requests get an explanatory view, but cannot be approved.
      if (granted.length) {
        validateAccess(granted);
        checkDemoAccess(client, granted);
        if (demo)
          clientDirectives(
            client.operator.id,
            granted[0].categories,
            policies(db, "directives"),
          );
      }
      const reviewId = random(),
        csrf = random(),
        now = this.kernel.now();
      const document = {
        client: clientDocument(client),
        access: granted,
        exclusions: [...new Set(exclusions)],
        expiresAt: iso(now + duration * 1000),
        grantType: "temporary",
        policySequence: consentPolicySequence(db),
        request: structuredClone(request),
        ...(app ? { app } : {}),
      };
      if (this.kernel.app)
        verifyAppConsent(this.kernel.app, db, document, rules, now);
      const reviewUntil = Math.min(
        now + 600_000,
        Date.parse(document.expiresAt),
        app?.deadline ?? Infinity,
      );
      db.prepare(
        "DELETE FROM consent_reviews WHERE interaction_id=? AND consumed=0",
      ).run(request.interactionId);
      db.prepare(
        "INSERT INTO consent_reviews(id,interaction_id,binding_hash,csrf_hash,expires_at,document) VALUES(?,?,?,?,?,?)",
      ).run(
        reviewId,
        request.interactionId,
        hash(binding),
        hash(csrf + JSON.stringify(document)),
        // The app keeps the original request open for a new selection.
        // The handle and provider approval also enforce document.expiresAt.
        app?.deadline ?? reviewUntil,
        JSON.stringify(document),
      );
      return {
        reviewId,
        csrf,
        ...document,
        ...(app ? { reviewExpiresAt: iso(reviewUntil) } : {}),
      };
    });
  }
  electPersistence(
    credential: string,
    reviewId: string,
    csrf: string,
    binding: string,
  ): any {
    let until = Infinity;
    return this.kernel.write(
      (db) => {
        until = this.management(db, credential);
        const row: any = db
          .prepare("SELECT * FROM consent_reviews WHERE id=?")
          .get(reviewId);
        if (
          !row ||
          row.consumed ||
          row.expires_at <= this.kernel.now() ||
          !equal(row.csrf_hash, hash(csrf + row.document)) ||
          !equal(row.binding_hash, hash(binding))
        )
          denied();
        until = Math.min(until, row.expires_at);
        const document = parse(row.document);
        if (this.kernel.app || demoClient(document.client)) denied();
        if (
          document.policySequence !== consentPolicySequence(db) ||
          document.grantType !== "temporary"
        )
          denied();
        document.grantType = "persistent";
        document.expiresAt = null;
        document.persistenceElection = "separate-affirmative-act";
        const nextCsrf = random();
        db.prepare(
          "UPDATE consent_reviews SET csrf_hash=?,document=? WHERE id=?",
        ).run(
          hash(nextCsrf + JSON.stringify(document)),
          JSON.stringify(document),
          reviewId,
        );
        return { reviewId, csrf: nextCsrf, ...document };
      },
      () => {
        if (this.kernel.now() >= until) denied();
      },
    );
  }
  approve(
    credential: string,
    reviewId: string,
    csrf: string,
    binding: string,
    modality: "browser" | "synthetic-test-driver" | "provider-app",
  ): any {
    if (Boolean(this.kernel.app) !== (modality === "provider-app")) denied();
    let until = Infinity;
    return this.kernel.write(
      (db) => {
        until = this.management(db, credential);
        const row: any = db
            .prepare("SELECT * FROM consent_reviews WHERE id=?")
            .get(reviewId),
          now = this.kernel.now();
        if (
          !row ||
          row.consumed ||
          row.expires_at <= now ||
          !equal(row.binding_hash, hash(binding)) ||
          !equal(row.csrf_hash, hash(csrf + row.document))
        )
          denied();
        until = Math.min(until, row.expires_at);
        const reviewed = parse(row.document);
        if (this.kernel.app) {
          const pending = pendingRequest(db, reviewed.client.id, now);
          if (
            !pending ||
            pending.reference !== row.interaction_id ||
            reviewed.app?.reference !== row.interaction_id ||
            db
              .prepare(
                "SELECT 1 FROM grants WHERE client_id=? AND status='active'",
              )
              .get(reviewed.client.id)
          )
            denied();
          verifyAppConsent(
            this.kernel.app,
            db,
            reviewed,
            policies(db, "rules"),
            now,
          );
        }
        if (this.installed) {
          this.installed.pending(row.interaction_id);
          this.installed.verify(db);
          if (
            db
              .prepare("SELECT 1 FROM grants WHERE status='active' LIMIT 1")
              .get()
          )
            denied();
        }
        if (reviewed.policySequence !== consentPolicySequence(db)) denied();
        const client = this.configuration.clients.find(
          (c) => c.id === reviewed.request.clientId,
        );
        if (
          !client ||
          canonical(clientDocument(client)) !== canonical(reviewed.client)
        )
          denied();
        if (modality === "browser")
          until = Math.min(
            until,
            this.consentDeadline(db, row.interaction_id, reviewed.request),
          );
        validateAccess(reviewed.access);
        checkDemoAccess(client, reviewed.access);
        const reached = reviewed.access.flatMap((d: any) => d.categories);
        if (
          deniedCategories(client, reached, policies(db, "rules"), "review")
            .length
        )
          denied();
        if (demoClient(client)) {
          if (
            reviewed.grantType !== "temporary" ||
            !(
              Date.parse(reviewed.expiresAt) > now &&
              Date.parse(reviewed.expiresAt) <= now + DEMO_SECONDS * 1000
            )
          )
            denied();
          clientDirectives(
            client.operator.id,
            reviewed.access[0].categories,
            policies(db, "directives"),
          );
        }
        if (reviewed.expiresAt !== null)
          until = Math.min(until, Date.parse(reviewed.expiresAt));
        const subject = {
          id: db
            .prepare("SELECT pseudonym FROM client_subjects WHERE client_id=?")
            .get(reviewed.client.id).pseudonym,
        };
        const grant = {
          grantId: uuid(),
          subject,
          authorizingPrincipal: subject,
          client: reviewed.client,
          requestingParty: {
            type: "person",
            id: subject.id,
            name: "Synthetic context subject",
          },
          access: reviewed.access,
          scopes: [
            ...new Set(
              reviewed.access.flatMap((d: any) =>
                d.categories.flatMap((c: string) =>
                  d.actions.map((action: string) => `hcp:${c}:${action}`),
                ),
              ),
            ),
          ],
          grantType: reviewed.grantType,
          issuedAt: iso(now),
          expiresAt: reviewed.expiresAt,
          ...(this.kernel.app ? { app: reviewed.app } : {}),
          status: "active",
        };
        db.prepare("INSERT INTO grants VALUES(?,?,?,'active',?)").run(
          grant.grantId,
          grant.client.id,
          grant.expiresAt === null ? null : Date.parse(grant.expiresAt),
          JSON.stringify(grant),
        );
        for (const id of new Set<string>(
          grant.access.flatMap((d: any) => d.narrowedTo?.entryIds ?? []),
        ))
          db.prepare("INSERT INTO grant_refs VALUES(?,?,?)").run(
            grant.grantId,
            id,
            "r_" + random(),
          );
        db.prepare("UPDATE consent_reviews SET consumed=1 WHERE id=?").run(
          reviewId,
        );
        this.kernel.append(
          db,
          event(
            db,
            "grant.issued",
            now,
            grant,
            { role: "authorization-service", id: this.configuration.issuer },
            {
              access: grant.access,
              grantType: grant.grantType,
              expiresAt: grant.expiresAt,
              modality,
              ...(this.kernel.app
                ? {
                    versions: reviewed.app.versions,
                    requestId: hash(row.interaction_id),
                  }
                : {}),
              ...(reviewed.persistenceElection
                ? { persistenceElection: reviewed.persistenceElection }
                : {}),
              acr: "urn:context-router:acr:local-credential",
            },
          ),
        );
        return grant;
      },
      () => {
        this.installed?.pending();
        if (this.kernel.now() >= until) denied();
      },
    );
  }
  listGrants(credential: string, status = "active"): any[] {
    if (!["all", "active", "expired", "revoked"].includes(status)) invalid();
    return this.kernel.read((db) => {
      this.management(db, credential);
      return db
        .prepare(
          "SELECT * FROM grants WHERE ?='all' OR status=? ORDER BY rowid",
        )
        .all(status, status)
        .map(assembled);
    });
  }
  oauthGrant(id: string, clientId: string): any {
    return this.kernel.read((db) =>
      this.publicGrant(db, this.active(db, id, clientId)),
    );
  }
  ownGrant(id: string, clientId: string): OwnGrantResult {
    return this.kernel.read((db) => {
      this.installed?.verify(db);
      const grant = this.active(db, id, clientId);
      const reached = grant.access.flatMap((d) => d.categories);
      deniedCategories(grant.client, reached, policies(db, "rules"), "review");
      const directives = clientDirectives(
        grant.client.operator.id,
        reached,
        policies(db, "directives"),
      );
      if (this.installed && directives.length) denied();
      return { grant: this.publicGrant(db, grant), directives };
    });
  }
  private readAuthority(
    db: DatabaseSync,
    credential: string,
  ): { grant: any; tokenUntil: number } {
    const bootstrap = db
      .prepare("SELECT mode,state FROM fixture_bootstrap")
      .get();
    if (bootstrap.mode !== "approved" || bootstrap.state !== "closed") denied();
    const result = this.bearerAuthority(db, credential);
    if (this.installed) {
      this.installed.verify(db);
      if (
        clientDirectives(
          result.grant.client.operator.id,
          ["general_preferences"],
          policies(db, "directives"),
        ).length
      )
        denied();
    }
    return result;
  }
  private bearerAuthority(
    db: DatabaseSync,
    credential: string,
  ): { grant: any; tokenUntil: number } {
    const row: any = db
      .prepare(
        "SELECT * FROM protocol_objects WHERE model='AccessToken' AND id_hash=?",
      )
      .get(hash(credential));
    if (!row || row.consumed !== null || row.expires_at <= this.kernel.now())
      throw new AuthorityError("unauthenticated");
    const token = parse(row.document);
    try {
      this.protocolBinding(db, "AccessToken", token.jti, token);
    } catch (error) {
      if (error instanceof AuthorityError)
        throw new AuthorityError("unauthenticated");
      throw error;
    }
    return {
      grant: this.active(db, token.grantId, token.clientId),
      tokenUntil: Math.min(Number(row.expires_at), token.exp * 1000),
    };
  }
  /** Commit before returning this private, one-use original-channel capability. */
  stageSyntheticProposal(
    credential: string,
    clientId: string,
    input: any,
  ): any {
    let until = Infinity;
    return this.kernel.write(
      (db) => {
        until = this.management(db, credential);
        if (!this.configuration.clients.some((c) => c.id === clientId))
          denied();
        const document = controlledProposal(input, this.kernel.now()),
          id = uuid();
        db.prepare(
          "INSERT INTO staged_proposals VALUES(?,?,?,'pending',NULL)",
        ).run(id, clientId, JSON.stringify(document));
        return { id, clientId, state: "pending", ...document };
      },
      () => {
        if (this.kernel.now() >= until) denied();
      },
    );
  }
  stagedProposals(credential: string): any[] {
    return this.kernel.read((db) => {
      this.management(db, credential);
      return db
        .prepare("SELECT * FROM staged_proposals ORDER BY id")
        .all()
        .map((row) => ({
          id: row.id,
          clientId: row.client_id,
          state: row.state,
          ...parse(row.document),
        }));
    });
  }
  declineSyntheticProposal(credential: string, id: string): void {
    let until = Infinity;
    this.kernel.write(
      (db) => {
        until = this.management(db, credential);
        if (
          !privateId(id) ||
          !db
            .prepare(
              "SELECT id FROM staged_proposals WHERE id=? AND state='pending'",
            )
            .get(id)
        )
          denied();
        db.prepare(
          "UPDATE staged_proposals SET state='declined' WHERE id=?",
        ).run(id);
      },
      () => {
        if (this.kernel.now() >= until) denied();
      },
    );
  }
  applySyntheticProposal(credential: string, id: string, key: string): object {
    if (!privateId(id) || typeof key !== "string" || !key) invalid();
    const input = this.kernel.read((db) => {
      const { grant } = this.readAuthority(db, credential);
      const proposal = db
        .prepare("SELECT * FROM staged_proposals WHERE id=?")
        .get(id);
      if (
        !proposal ||
        proposal.client_id !== grant.client.id ||
        proposal.state === "declined"
      )
        denied();
      return { ...parse(proposal.document).request, subject: grant.subject };
    });
    return this.commitMutation(
      credential,
      "create",
      input,
      JSON.stringify(input),
      key,
      undefined,
      undefined,
      id,
    );
  }
  commitWrite(
    credential: string,
    operation: WriteOperation,
    input: any,
    raw: string,
    key?: string,
    ref?: string,
  ): object {
    return this.commitMutation(credential, operation, input, raw, key, ref);
  }
  commitPersonWrite(
    credential: string,
    capability: string,
    operation: WriteOperation,
    input: any,
    raw: string,
    key?: string,
    entryId?: string,
  ): object {
    return this.commitMutation(
      credential,
      operation,
      input,
      raw,
      key,
      entryId,
      { idHash: hash(capability) },
    );
  }
  private commitMutation(
    credential: string,
    operation: WriteOperation,
    input: any,
    raw: string,
    key?: string,
    ref?: string,
    capability?: { idHash: string },
    proposalId?: string,
  ): object {
    if (
      !["create", "revise", "withdraw"].includes(operation) ||
      typeof raw !== "string" ||
      (key !== undefined &&
        (typeof key !== "string" || !/^[\x21-\x7e]{1,200}$/.test(key)))
    )
      invalid();
    try {
      const decoded = JSON.parse(raw);
      if (JSON.stringify(decoded) !== JSON.stringify(input)) invalid();
      input = decoded;
    } catch (error) {
      if (error instanceof SyntaxError) invalid();
      throw error;
    }
    let commitAuthorityUntil = Infinity,
      commitDisclosureUntil = Infinity,
      unresolvedProof:
        | { authorityUntil: number; disclosureUntil: number }
        | undefined,
      originalUntil = Infinity,
      originalDirectives = "";
    const scope = (grant: any, entry: any) => ({
      ...grant,
      access: grant.access.map((d: any) => ({
        ...d,
        categories: d.categories.filter((c: string) =>
          entry.classification.categories.includes(c),
        ),
      })),
    });
    let admittedFreshKey = false;
    let committed: any;
    try {
      committed = this.kernel.write(
        (db) => {
          const now = this.kernel.now();
          let grant: any, tokenUntil: number, cap: any;
          const capacity = capability === undefined ? "context" : "management";
          if (capability === undefined)
            ({ grant, tokenUntil } = this.readAuthority(db, credential));
          else {
            tokenUntil = this.management(db, credential);
            cap = db
              .prepare(
                "SELECT * FROM person_write_capabilities WHERE id_hash=?",
              )
              .get(capability.idHash);
            if (!cap) denied();
            grant = this.active(db, cap.grant_id);
          }
          const proposal: any =
            proposalId &&
            db
              .prepare("SELECT * FROM staged_proposals WHERE id=?")
              .get(proposalId);
          if (
            proposalId &&
            (!proposal ||
              proposal.client_id !== grant.client.id ||
              proposal.state === "declined" ||
              operation !== "create" ||
              JSON.stringify({
                ...parse(proposal.document).request,
                subject: grant.subject,
              }) !== raw)
          )
            denied();
          let current: any;
          if (operation !== "create") {
            const row =
              capacity === "management"
                ? { entry_id: ref }
                : db
                    .prepare(
                      "SELECT entry_id FROM grant_refs WHERE grant_id=? AND ref=?",
                    )
                    .get(grant.grantId, ref ?? "");
            if (!row) denied();
            current = storedEntry(db, String(row.entry_id));
            if (!current) denied();
          }
          const purpose = mutationPurpose(
            grant,
            input?.purpose,
            current?.classification ?? input?.classification,
            policies(db, "rules"),
            current,
          );
          const fingerprint = createHmac(
            "sha256",
            parse(settings(db).secrets).cursorKey,
          )
            .update(raw)
            .digest("hex");
          const keyHash =
            key === undefined
              ? undefined
              : createHmac("sha256", parse(settings(db).secrets).cursorKey)
                  .update(JSON.stringify([capacity, grant.client.id, key]))
                  .digest("hex");
          const target = operation === "create" ? "collection" : ref;
          if (cap) {
            const permitted = parse(cap.document);
            if (
              permitted.operation !== operation ||
              permitted.target !== target ||
              permitted.fingerprint !== fingerprint
            )
              denied();
          }
          const existing: any =
            keyHash &&
            db
              .prepare("SELECT * FROM mutation_receipts WHERE key_hash=?")
              .get(keyHash);
          if (existing) {
            if (existing.grant_id !== grant.grantId) denied();
            const binding = parse(existing.binding);
            if (existing.invalidated || !existing.response) denied();
            // Earlier receipt encodings cannot prove current recovery authority.
            // Deny without freeing the consumed key or closing unrelated admission.
            if (
              !object(binding) ||
              !["ordinary", "completion"].includes(binding.representation) ||
              !object(binding.relationshipInput?.record) ||
              !Array.isArray(binding.relationshipInput.record.relationships) ||
              !binding.relationshipInput.record.relationships.every(
                (r: any) =>
                  object(r) &&
                  [
                    "supersedes",
                    "contradicts",
                    "duplicates",
                    "derivedFrom",
                  ].includes(r.type) &&
                  typeof r.target === "string" &&
                  r.target.length > 0 &&
                  (r.proposal === undefined ||
                    (object(r.proposal) &&
                      typeof r.proposal.entry === "string" &&
                      r.proposal.entry.length > 0)),
              ) ||
              (binding.capacity === "context" &&
                binding.representation === "ordinary" &&
                !validCore(
                  "common.json#/$defs/classification",
                  binding.candidateClassification,
                ))
            )
              denied();
            const exact =
              binding.operation === operation &&
              binding.target === target &&
              binding.fingerprint === fingerprint &&
              (binding.proposalId ?? null) === (proposalId ?? null);
            this.writeRepresentation(
              db,
              credential,
              grant.grantId,
              binding,
              false,
              exact,
            );
            if (!exact) {
              this.validateWriteAttempt(
                db,
                grant,
                operation,
                input,
                current,
                purpose,
                capacity === "management",
                now,
                false,
              );
              if (proposal && proposal.state !== "pending") denied();
              const error = new WriteConflict("idempotency-conflict");
              this.writeConflicts.set(error, {
                credential,
                grantId: grant.grantId,
                binding,
                attempt: {
                  operation,
                  input,
                  entryId: current?.id,
                  purpose,
                  capacity,
                  proposalId,
                },
              });
              throw error;
            }
            const response = parse(existing.response);
            return {
              credential,
              grantId: grant.grantId,
              original: false,
              binding,
              response,
            };
          }
          if (cap?.consumed) denied();
          if (
            cap &&
            parse(cap.document).generation !== settings(db).policy_revision
          )
            denied();
          if (
            cap &&
            current &&
            parse(cap.document).snapshot !==
              this.confirmationSnapshot(db, current.id)
          )
            denied();
          if (proposal && proposal.state !== "pending") denied();
          const { document, assertions, disclosureUntil } =
            this.validateWriteAttempt(
              db,
              grant,
              operation,
              input,
              current,
              purpose,
              capacity === "management",
              now,
              true,
            );
          const relationshipTargetsBefore = [
            ...new Set<string>(
              [...assertions, ...(current?.record.relationships ?? [])].map(
                (r) => r.target,
              ),
            ),
          ].map((id) => ({
            id,
            before: storedEntry(db, id)?.record.status ?? null,
          }));
          applyMutation(db, operation, document, current);
          // Revoke in the mutation transaction, including a withdrawal
          // (which preserves the last version number). Never rebase consent.
          if (this.kernel.app && current) {
            for (const row of db
              .prepare(
                `SELECT g.id FROM grants g JOIN grant_refs r ON r.grant_id=g.id
              WHERE r.entry_id=? AND g.status='active' AND g.client_id IN ('a','b')`,
              )
              .all(current.id)) {
              this.revokeIn(db, String(row.id), {
                role: "hcp-provider",
                id: metadata(db).provider_id,
              });
            }
          }
          if (operation === "revise")
            this.invalidateEntryPermissions(db, current, document);
          const graphActor = {
            role: "hcp-provider",
            id: metadata(db).provider_id,
          };
          const graphChanges: any[] = [];
          const graphEmit = (change: any) => {
            if (change.eventType)
              this.appendConflict(db, change, now, graphActor, grant);
            else graphChanges.push(change);
          };
          const supersedes = new Set<string>(
            assertions
              .filter((r) => r.type === "supersedes")
              .map((r) => r.target),
          );
          conflicts.evaluateWrite(
            db,
            (document ?? current).id,
            current,
            now,
            graphActor,
            graphEmit,
            false,
            supersedes,
          );
          const assertionActor = {
            role:
              capacity === "management"
                ? "management-client"
                : "context-client",
            id: grant.client.id,
          };
          conflicts.assertRelationships(
            db,
            (document ?? current).id,
            assertions,
            now,
            assertionActor,
            (change) => {
              if (change.eventType)
                this.appendConflict(db, change, now, assertionActor, grant);
              else graphChanges.push(change);
            },
          );
          const written = storedEntry(db, (document ?? current).id);
          // Context peers already have grant-local refs. Management used stable
          // IDs, so index those write dependencies too for permanent invalidation.
          const track = db.prepare(
            "INSERT INTO grant_refs VALUES(?,?,?) ON CONFLICT(grant_id,entry_id) DO NOTHING",
          );
          track.run(grant.grantId, written.id, "r_" + random());
          if (capacity === "management")
            for (const id of supersedes)
              track.run(grant.grantId, id, "r_" + random());
          const resultRef = String(
            db
              .prepare(
                "SELECT ref FROM grant_refs WHERE grant_id=? AND entry_id=?",
              )
              .get(grant.grantId, written.id).ref,
          );
          const copyUntil = Math.min(
            now + this.copyLifetimeMs,
            written.assertion.validUntil == null
              ? Infinity
              : Date.parse(written.assertion.validUntil),
          );
          const ordinary =
            capacity === "management" ||
            canDiscloseMutation(
              grant,
              written,
              purpose,
              policies(db, "rules"),
              now,
              operation,
            );
          const response = {
            status: !ordinary || operation === "withdraw" ? 200 : 201,
            bytes: !ordinary
              ? COMPLETION_ONLY
              : JSON.stringify(
                  operation === "withdraw"
                    ? {
                        ...(capacity === "management"
                          ? { entryId: written.id }
                          : { ref: resultRef }),
                        status: "deleted",
                        timestamp: iso(now),
                      }
                    : capacity === "management"
                      ? written
                      : project(
                          {
                            entry: written,
                            current: written,
                            categories: written.classification.categories,
                          },
                          new Map([[written.id, resultRef]]),
                          copyUntil,
                        ),
                ),
          };
          const binding = {
            receiptKey: keyHash,
            operation,
            capacity,
            target,
            fingerprint,
            representation: ordinary ? "ordinary" : "completion",
            projectedPurposes:
              ordinary && capacity === "context" && operation !== "withdraw"
                ? effectivePurposes(written)
                : undefined,
            candidateClassification:
              ordinary && capacity === "context"
                ? {
                    categories: written.classification.categories,
                  }
                : undefined,
            relationshipInput: {
              record: {
                relationships: (operation === "withdraw"
                  ? []
                  : (input.record?.relationships ?? [])
                ).map((r: any) => ({
                  type: r.type,
                  target: r.target,
                  ...(r.proposal
                    ? { proposal: { entry: r.proposal.entry } }
                    : {}),
                })),
              },
            },
            entryId: written.id,
            version: written.record.version,
            purpose,
            copyUntil,
            permissionRevision: permissionRevision(db, grant.grantId),
            proposalId: proposalId ?? null,
          };
          const audit = event(
            db,
            operation === "create"
              ? "context.created"
              : operation === "revise"
                ? "context.revised"
                : "context.withdrawn",
            now,
            grant,
            {
              role:
                capacity === "management"
                  ? "management-client"
                  : "context-client",
              id: grant.client.id,
            },
            {
              version: written.record.version,
              ...(operation === "withdraw"
                ? {}
                : { usePolicy: written.usePolicy }),
              ...(supersedes.size ? { supersedes: [...supersedes] } : {}),
              ...(input.reason === undefined ? {} : { reason: input.reason }),
              previousStatus: current?.record.status ?? null,
              status:
                operation === "withdraw" ? "deleted" : written.record.status,
              release: "attempted",
              receipt: "unconfirmed",
              relationships: {
                before: current?.record.relationships ?? [],
                after: written.record.relationships,
              },
              relatedTransitions: [
                ...relationshipTargetsBefore.map((t) => ({
                  ...t,
                  after: storedEntry(db, t.id)?.record.status ?? null,
                })),
                ...conflicts.causalTransitions(graphChanges),
              ],
              graphChanges,
              ...(proposalId ? { stagedProposal: proposalId } : {}),
            },
          );
          audit.entryId = written.id;
          audit.categories = written.classification.categories;
          audit.purpose = purpose;
          if (
            operation !== "withdraw" &&
            written.assertion.declarationType === "model-inferred"
          )
            audit.participants.model = {
              id: written.record.provenance.assertedBy.id,
            };
          if (ordinary && operation !== "withdraw" && capacity === "context")
            audit.disclosed = [
              {
                entryId: written.id,
                version: written.record.version,
                useUntil: iso(copyUntil),
                categories: written.classification.categories,
              },
            ];
          this.kernel.append(db, audit);
          if (proposalId)
            db.prepare(
              "UPDATE staged_proposals SET state='applied',grant_id=? WHERE id=?",
            ).run(grant.grantId, proposalId);
          if (cap)
            db.prepare(
              "UPDATE person_write_capabilities SET consumed=1 WHERE id_hash=?",
            ).run(capability!.idHash);
          if (keyHash)
            db.prepare("INSERT INTO mutation_receipts VALUES(?,?,?,?,?,0)").run(
              keyHash,
              grant.client.id,
              grant.grantId,
              JSON.stringify(binding),
              JSON.stringify(response),
            );
          commitAuthorityUntil = Math.min(tokenUntil, grantExpiry(grant));
          commitDisclosureUntil = Math.min(
            disclosureUntil,
            operation !== "withdraw" && document.assertion.validUntil != null
              ? Date.parse(document.assertion.validUntil)
              : Infinity,
          );
          if (this.kernel.now() >= commitAuthorityUntil)
            throw new AuthorityError("unauthenticated");
          if (this.kernel.now() >= commitDisclosureUntil) denied();
          // An indeterminate native COMMIT must be safe in either possible state.
          // If current recovery authority cannot be proved, use generic unavailability.
          if (keyHash) {
            try {
              const prospective = this.writeRepresentation(
                db,
                credential,
                grant.grantId,
                binding,
                false,
              );
              unresolvedProof = {
                authorityUntil: Math.min(
                  commitAuthorityUntil,
                  prospective.authorityUntil,
                ),
                disclosureUntil: Math.min(
                  commitDisclosureUntil,
                  prospective.disclosureUntil,
                ),
              };
            } catch (error) {
              if (!(error instanceof AuthorityError)) throw error;
            }
          }
          admittedFreshKey = keyHash !== undefined;
          originalUntil = Math.min(
            tokenUntil,
            grantExpiry(grant),
            operation === "withdraw" ? Infinity : copyUntil,
          );
          originalDirectives = directiveSignature(
            scope(grant, written),
            policies(db, "directives"),
          );
          return {
            credential,
            grantId: grant.grantId,
            original: true,
            binding,
            response,
          };
        },
        () => {
          if (this.kernel.now() >= commitAuthorityUntil)
            throw new AuthorityError("unauthenticated");
          if (this.kernel.now() >= commitDisclosureUntil) denied();
        },
      );
    } catch (error) {
      // This synchronous owner has admitted the fresh key, but cannot establish
      // native COMMIT's outcome. No actor can change authority while it holds the
      // store; later calls cannot authorize through the failed store at all.
      if (
        error instanceof CommitOutcomeUncertain &&
        admittedFreshKey &&
        unresolvedProof
      ) {
        this.kernel.assertUnchangedOwner();
        const unresolved = new WriteUnresolved(
          "Idempotency outcome unresolved",
        );
        this.unresolvedWrites.set(unresolved, unresolvedProof);
        throw unresolved;
      }
      throw error;
    }
    const ticket = Object.freeze({});
    const originalDisclosure =
      committed.original &&
      committed.binding.capacity === "context" &&
      committed.binding.representation === "ordinary"
        ? this.kernel.observeWriteDisclosure((currentDb) => {
            const { grantId, binding } = committed;
            const grant = this.active(currentDb, grantId),
              current = storedEntry(currentDb, binding.entryId),
              selected = storedEntry(
                currentDb,
                binding.entryId,
                binding.version,
              );
            if (selected && binding.candidateClassification)
              selected.classification = binding.candidateClassification;
            return (
              !!current &&
              !!selected &&
              (binding.operation === "withdraw" ||
                samePurposes(
                  binding.projectedPurposes,
                  effectivePurposes(selected, current),
                )) &&
              [current, selected].every((entry) =>
                canDiscloseMutation(
                  grant,
                  entry,
                  binding.purpose,
                  policies(currentDb, "rules"),
                  this.kernel.now(),
                  binding.operation,
                ),
              ) &&
              [current, selected].every(
                (entry) =>
                  directiveSignature(
                    scope(grant, entry),
                    policies(currentDb, "directives"),
                  ) === originalDirectives,
              )
            );
          }, originalUntil)
        : undefined;
    this.writes.set(ticket, { ...committed, originalDisclosure });
    return ticket;
  }
  /** Read-only attempted-operation checks; historical conflicts never execute optimistic checks. */
  private validateWriteAttempt(
    db: DatabaseSync,
    grant: any,
    operation: WriteOperation,
    input: any,
    current: any,
    purpose: string,
    managed: boolean,
    now: number,
    checkVersion: boolean,
  ): { document: any; assertions: any[]; disclosureUntil: number } {
    if (
      current &&
      operation !== "withdraw" &&
      !["active", "conflicted", "expired", "deprecated"].includes(
        current.record.status,
      )
    )
      denied();
    if (
      !managed &&
      current &&
      operation === "revise" &&
      current.record.provenance.confirmations.at(-1)?.disposition === "rejected"
    )
      denied();
    const document = mutationDocument(
      db,
      grant,
      operation,
      input,
      now,
      current,
      managed,
    );
    if (
      checkVersion &&
      operation === "revise" &&
      input.expectedVersion !== current.record.version
    )
      throw new WriteConflict("version-conflict");
    const assertions =
      operation === "withdraw"
        ? []
        : relationships(
            db,
            grant,
            document,
            input,
            purpose,
            policies(db, "rules"),
            now,
            managed,
          );
    const disclosureUntil = managed
      ? Infinity
      : Math.min(
          ...assertions.map((r) => {
            if (r.type === "supersedes") return Infinity;
            const target = storedEntry(db, r.target);
            return target.assertion.validUntil == null
              ? Infinity
              : Date.parse(target.assertion.validUntil);
          }),
        );
    return { document, assertions, disclosureUntil };
  }
  private replayRelationships(
    db: DatabaseSync,
    grant: any,
    binding: any,
    now: number,
  ): number {
    if (binding.operation === "withdraw") return Infinity;
    const managed = binding.capacity === "management";
    // The input was validated before the original commit. Recheck current names
    // and authority without treating old deadlines or one-use effects as a new write.
    const document = storedEntry(db, binding.entryId, binding.version);
    if (!document) denied();
    const links: {
      type: string;
      target: string;
      proposal?: { entry: string };
    }[] = binding.relationshipInput.record.relationships;
    const replaced = new Set(
      links.filter((r) => r.type === "supersedes").map((r) => r.target),
    );
    const resolve = relationshipResolver(
      db,
      grant,
      document,
      binding.purpose,
      policies(db, "rules"),
      now,
      managed,
      replaced,
    );
    const targets = links.flatMap((item) => {
      const target = resolve(item.target, item.type);
      return [
        ...(item.type === "supersedes" ? [] : [target]),
        ...(item.proposal ? [resolve(item.proposal.entry)] : []),
      ];
    });
    return managed
      ? Infinity
      : Math.min(
          ...targets.map((target: any) => {
            return target.assertion.validUntil == null
              ? Infinity
              : Date.parse(target.assertion.validUntil);
          }),
        );
  }
  private writeRepresentation(
    db: DatabaseSync,
    credential: string,
    grantId: string,
    binding: any,
    original: boolean,
    allowCopyExpiry = false,
  ): { authorityUntil: number; disclosureUntil: number; copyUntil: number } {
    const managed = binding.capacity === "management";
    const { grant, tokenUntil } = managed
      ? {
          tokenUntil: this.management(db, credential),
          grant: original
            ? assembled(grantRow(db, grantId))
            : this.active(db, grantId),
        }
      : this.readAuthority(db, credential);
    const now = this.kernel.now();
    if (
      grant.grantId !== grantId ||
      (!original &&
        binding.receiptKey &&
        !db
          .prepare(
            "SELECT 1 FROM mutation_receipts WHERE key_hash=? AND invalidated=0",
          )
          .get(binding.receiptKey)) ||
      (!original &&
        permissionRevision(db, grantId) !== binding.permissionRevision)
    )
      denied();
    const current = storedEntry(db, binding.entryId),
      selected = storedEntry(db, binding.entryId, binding.version);
    if (!current || !selected) denied();
    if (binding.candidateClassification)
      selected.classification = binding.candidateClassification;
    const authorityUntil = Math.min(
      tokenUntil,
      managed && original ? Infinity : grantExpiry(grant),
    );
    const relatedUntil = !original
      ? this.replayRelationships(db, grant, binding, now)
      : Infinity;
    if (!original)
      mutationPurpose(
        grant,
        binding.purpose,
        current.classification,
        policies(db, "rules"),
        binding.operation === "create" ? undefined : current,
      );
    if (managed || binding.representation === "completion")
      return {
        authorityUntil,
        disclosureUntil: relatedUntil,
        copyUntil: Infinity,
      };
    if (binding.operation !== "withdraw") {
      if (
        !samePurposes(
          binding.projectedPurposes,
          effectivePurposes(selected, current),
        )
      )
        denied();
      for (const entry of [current, selected])
        if (
          !canDiscloseMutation(
            grant,
            entry,
            binding.purpose,
            policies(db, "rules"),
            now,
            binding.operation,
          )
        )
          denied();
      if (!allowCopyExpiry && binding.copyUntil <= now) denied();
      const covered = grant.access
        .filter(
          (d: any) =>
            d.actions.includes("read") &&
            d.purposes.some((p: any) => p.code === binding.purpose) &&
            (!d.narrowedTo || d.narrowedTo.entryIds.includes(binding.entryId)),
        )
        .flatMap((d: any) => d.categories);
      if (
        selected.classification.categories.some(
          (c: string) => !covered.includes(c),
        )
      )
        denied();
    } else {
      // The withdrawal acknowledgement describes a historical operation, not a context read.
      if (
        !canDiscloseMutation(
          grant,
          current,
          binding.purpose,
          policies(db, "rules"),
          now,
          "withdraw",
        )
      )
        denied();
    }
    return {
      authorityUntil,
      copyUntil:
        binding.operation !== "withdraw" ? binding.copyUntil : Infinity,
      disclosureUntil: Math.min(
        relatedUntil,
        ...(binding.operation === "withdraw"
          ? []
          : [current, selected].map((e) =>
              e.assertion.validUntil == null
                ? Infinity
                : Date.parse(e.assertion.validUntil),
            )),
        binding.operation !== "withdraw" && !allowCopyExpiry
          ? binding.copyUntil
          : Infinity,
      ),
    };
  }
  private checkWriteRelease(
    context: { credential: string; grantId: string; binding: any },
    original: boolean,
    attempted?: (db: DatabaseSync) => number,
    allowCopyExpiry = false,
  ): boolean {
    const deadlines = this.kernel.read((db) => {
      // Recheck after rendering, inside admission. No storage access may
      // follow the final sample of the authority and copy deadlines.
      if (this.kernel.logicalRemoval && removed(db, context.binding.entryId))
        denied();
      const result = this.writeRepresentation(
        db,
        context.credential,
        context.grantId,
        context.binding,
        original,
        allowCopyExpiry,
      );
      if (attempted)
        result.disclosureUntil = Math.min(
          result.disclosureUntil,
          attempted(db),
        );
      return result;
    });
    const now = this.kernel.now();
    if (now >= deadlines.authorityUntil)
      throw new AuthorityError("unauthenticated");
    if (now >= deadlines.disclosureUntil) denied();
    return allowCopyExpiry && now >= deadlines.copyUntil;
  }
  releaseWriteUnresolved(error: unknown): void {
    if (!(error instanceof WriteUnresolved)) return;
    const proof = this.unresolvedWrites.get(error);
    this.unresolvedWrites.delete(error);
    if (!proof) denied();
    this.kernel.assertUnchangedOwner();
    const now = this.kernel.now();
    if (now >= proof.authorityUntil)
      throw new AuthorityError("unauthenticated");
    if (now >= proof.disclosureUntil) denied();
  }
  /** A conflict also reveals a historical key, so authorize after its body is prepared. */
  releaseWriteConflict(error: unknown): void {
    if (
      !(error instanceof WriteConflict) ||
      error.conflict !== "idempotency-conflict"
    )
      return;
    const context = this.writeConflicts.get(error);
    this.writeConflicts.delete(error);
    if (!context) denied();
    this.checkWriteRelease(context, false, (db) => {
      const attempt = context.attempt,
        grant = this.active(db, context.grantId),
        current = attempt.entryId
          ? storedEntry(db, attempt.entryId)
          : undefined,
        managed = attempt.capacity === "management";
      if (attempt.entryId && !current) denied();
      const purpose = mutationPurpose(
        grant,
        attempt.input?.purpose,
        current?.classification ?? attempt.input.classification,
        policies(db, "rules"),
        current,
      );
      if (purpose !== attempt.purpose) denied();
      if (
        attempt.proposalId &&
        db
          .prepare("SELECT state FROM staged_proposals WHERE id=?")
          .get(attempt.proposalId)?.state !== "pending"
      )
        denied();
      return this.validateWriteAttempt(
        db,
        grant,
        attempt.operation,
        attempt.input,
        current,
        purpose,
        managed,
        this.kernel.now(),
        false,
      ).disclosureUntil;
    });
  }
  releaseWrite(
    ticket: object,
    handoff: (status: number, bytes: string) => void,
    render: (bytes: string) => string = (bytes) => bytes,
  ): void {
    const committed = this.writes.get(ticket);
    if (!committed) denied();
    this.writes.delete(ticket);
    // Prepare both presentations before the final authority check. The handoff
    // must not serialize/render protected data after that check (including HTML).
    try {
      // §5.6 preserves only the original channel's fact of commit. Never
      // present removed bytes to a renderer, even if the store is unavailable.
      const withhold = () => {
        if (!this.kernel.logicalRemoval) return false;
        try {
          return this.kernel.snapshot((db) =>
            removed(db, committed.binding.entryId),
          );
        } catch (error) {
          if (!committed.original) throw error;
          return true;
        }
      };
      if (withhold()) {
        if (!committed.original) denied();
        return handoff(200, render(COMPLETION_ONLY));
      }
      let bytes = render(committed.response.bytes),
        status = committed.response.status;
      const completion = render(COMPLETION_ONLY);
      try {
        if (committed.originalDisclosure?.invalidated) denied();
        const expiredCopy = this.checkWriteRelease(
          committed,
          committed.original,
          undefined,
          true,
        );
        if (expiredCopy) {
          bytes = completion;
          status = 200;
        }
      } catch (error) {
        if (!committed.original) throw error;
        bytes = completion;
        status = 200;
      }
      handoff(status, bytes);
    } finally {
      committed.originalDisclosure?.release();
    }
  }
  /** Private preparation ticket; HTTP may await here, but never inside releaseRead. */
  private readRevision(db: DatabaseSync, grant: any) {
    if (!this.kernel.app) return Number(settings(db).policy_revision);
    // App grants have a closed set of exact versions. Keep the fence on
    // governance, graph changes and those entries (even if later restored).
    // An unrelated person's edit must not cancel another enrollment's read.
    return Number(
      db
        .prepare(
          `SELECT coalesce(max(sequence),0) n FROM audit_events
      WHERE json_extract(event,'$.eventType') GLOB 'rule.*'
         OR json_extract(event,'$.eventType') GLOB 'directive.*'
         OR json_extract(event,'$.eventType') GLOB 'conflict.*'
         OR json_extract(event,'$.entryId') IN
           (SELECT entry_id FROM grant_refs WHERE grant_id=?)`,
        )
        .get(grant.grantId).n,
    );
  }
  prepareRead(
    credential: string,
    kind: "query" | "get",
    input: any,
    ref?: string,
  ): object {
    const request = readRequest(kind, input, ref);
    try {
      return this.kernel.read((db) => {
        const { grant } = this.readAuthority(db, credential),
          now = this.kernel.now();
        const selected = selectRead(
          db,
          grant,
          request,
          policies(db, "rules"),
          now,
        );
        const ticket = Object.freeze({});
        this.reads.set(ticket, {
          credential,
          request,
          revision: this.readRevision(db, grant),
          copyUntil: now + this.copyLifetimeMs,
          selected: JSON.stringify(
            selected.entries.map((e) => [e.entry.id, e.entry.record.version]),
          ),
        });
        return ticket;
      });
    } catch (error) {
      // The clock can also cross the token or grant deadline during selection.
      if (
        error instanceof AuthorityError &&
        !this.protocolFind("AccessToken", credential)
      )
        throw new AuthorityError("unauthenticated");
      this.recordReadDenial(error, credential, request);
      throw error;
    }
  }
  /** One owner + synchronous SQLite serializes authority changes through handoff.
   * Pre-serialize inside the transaction. After commit only clock comparisons and
   * the transport's synchronous end(bytes) are permitted; never await drain. */
  releaseRead(
    ticket: object,
    handoff: (bytes: string) => void,
    serialize: (result: any) => string = JSON.stringify,
  ): void {
    const pending = this.reads.get(ticket);
    // A callback can throw the same error type as a permission check. Only
    // the provider's own checks can generate an attributed refusal.
    let checking = true;
    try {
      const bytes = this.commitRead(ticket, (value) => {
        checking = false;
        const encoded = serialize(value);
        checking = true;
        return encoded;
      });
      checking = false;
      handoff(bytes);
    } catch (error) {
      // A failed disclosure can itself be the first access at the deadline.
      // Reconcile after rollback or withheld commit, before returning denial.
      if (error instanceof AuthorityError || error instanceof ReadResultError)
        this.kernel.read(() => undefined);
      if (pending && checking)
        this.recordReadDenial(error, pending.credential, pending.request);
      throw error;
    }
  }
  private commitRead(
    ticket: object,
    serialize: (result: any) => string,
  ): string {
    const prepared = this.reads.get(ticket);
    if (!prepared) denied();
    this.reads.delete(ticket);
    const result = this.kernel.write((db) => {
      const { grant, tokenUntil } = this.readAuthority(db, prepared.credential),
        now = this.kernel.now();
      if (
        this.readRevision(db, grant) !== prepared.revision ||
        prepared.copyUntil <= now
      )
        denied();
      const selected = selectRead(
        db,
        grant,
        prepared.request,
        policies(db, "rules"),
        now,
      );
      if (
        JSON.stringify(
          selected.entries.map((e) => [e.entry.id, e.entry.record.version]),
        ) !== prepared.selected
      )
        denied();
      const refs = new Map<string, string>();
      for (const item of selected.entries) {
        db.prepare(
          "INSERT INTO grant_refs VALUES(?,?,?) ON CONFLICT(grant_id,entry_id) DO NOTHING",
        ).run(grant.grantId, item.entry.id, "r_" + random());
        refs.set(
          item.entry.id,
          String(
            db
              .prepare(
                "SELECT ref FROM grant_refs WHERE grant_id=? AND entry_id=?",
              )
              .get(grant.grantId, item.entry.id).ref,
          ),
        );
      }
      const useUntil = selected.entries.map((e) =>
        Math.min(prepared.copyUntil, validity(e)),
      );
      const entries = selected.entries.map((e, i) =>
        project(e, refs, useUntil[i]),
      );
      const directives = readDirectives(
        grant,
        selected.entries,
        policies(db, "directives"),
      );
      const audit = event(
        db,
        "context.read",
        now,
        grant,
        { role: "context-client", id: grant.client.id },
        {
          release: "attempted",
          receipt: "unconfirmed",
          directives: directives.map((d) => d.directiveId),
          directiveDocuments: directives,
          ...(prepared.request.kind === "query"
            ? {
                categoriesSearched: selected.categories,
                maxEntries: prepared.request.maxEntries,
              }
            : {}),
        },
      );
      audit.purpose = prepared.request.purpose;
      if (prepared.request.purposeDescription !== undefined)
        audit.purposeDescription = prepared.request.purposeDescription;
      audit.disclosed = selected.entries.map((e, i) => ({
        entryId: e.entry.id,
        version: e.entry.record.version,
        useUntil: iso(useUntil[i]),
        // §8.2 records membership at disclosure, including on historical gets.
        // The client receives only the covered categories from project().
        categories: e.current.classification.categories,
      }));
      audit.categories = [
        ...new Set([
          ...(audit.data.categoriesSearched ?? []),
          ...audit.disclosed.flatMap((d) => d.categories),
        ]),
      ];
      const value = {
        ...(prepared.request.kind === "query"
          ? { entries, categoriesSearched: selected.categories }
          : { entry: entries[0] }),
        retrievalId: audit.participants.retrievalId,
        timestamp: iso(now),
        directives,
        minimization: {
          method: prepared.request.kind === "query" ? "lexical" : "none",
        },
      };
      assertReadResult(prepared.request.kind, value);
      const bytes = serialize(value);
      // The serializer is pure and synchronous. Validate the whole wire response
      // before appending the audit; a Promise must never escape into handoff.
      if (typeof bytes !== "string") throw new Error("Invalid read serializer");
      const authorityUntil = Math.min(tokenUntil, grantExpiry(grant)),
        copyUntil = Math.min(prepared.copyUntil, ...useUntil),
        serializedAt = this.kernel.now();
      if (serializedAt >= authorityUntil)
        throw new AuthorityError("unauthenticated");
      if (serializedAt >= copyUntil) denied();
      this.kernel.append(db, audit);
      return {
        bytes,
        authorityUntil,
        copyUntil,
      };
    });
    // A disk commit may cross a deadline. Its immutable attempted-read event stays
    // in history even when the successful response is withheld here.
    const now = this.kernel.now();
    if (now >= result.authorityUntil)
      throw new AuthorityError("unauthenticated");
    if (now >= result.copyUntil) denied();
    return result.bytes;
  }
  /** Internal eligibility only. C3 must add its audited transport release boundary. */
  allowsEntry(
    id: string,
    clientId: string,
    entryId: string,
    purpose: string,
  ): boolean {
    return this.kernel.read((db) => {
      let grant: any;
      try {
        grant = this.active(db, id, clientId);
      } catch (error) {
        if (error instanceof AuthorityError) return false;
        throw error;
      }
      const entry = storedEntry(db, entryId);
      if (!entry) return false;
      return evaluateEntry(
        grant,
        entry,
        purpose,
        policies(db, "rules"),
        this.kernel.now(),
      );
    });
  }
  private revokeIn(db: DatabaseSync, id: string, initiator: any): void {
    const row = grantRow(db, id);
    if (!row) denied();
    if (row.status !== "active") return;
    // Choose the terminal outcome after all other work in this transaction,
    // including changes to standing rules and credential replay handling.
    this.kernel.onGrantEnd(() => this.endGrant(db, id, initiator));
  }
  private endGrant(db: DatabaseSync, id: string, initiator: any): void {
    const row = grantRow(db, id);
    if (row.status !== "active") return;
    const now = this.kernel.now();
    if (row.expires_at !== null && now >= row.expires_at) {
      expireGrants(db, now, this.kernel.now, (e) => this.kernel.append(db, e));
      return;
    }
    db.prepare("UPDATE grants SET status='revoked' WHERE id=?").run(id);
    invalidateResponses(db, id);
    this.kernel.append(
      db,
      event(db, "grant.revoked", now, assembled(row), initiator),
    );
    const grant = assembled(row);
    if (
      initiator.role !== "context-client" &&
      grant.client.notificationEndpoint
    ) {
      const copies = db
        .prepare(
          `SELECT max(json_extract(d.value,'$.useUntil')) deadline FROM audit_events a,json_each(a.event,'$.disclosed') d WHERE json_extract(a.event,'$.grantId')=?`,
        )
        .get(id);
      if (typeof copies.deadline === "string")
        db.prepare(
          "INSERT INTO revocation_outbox(grant_id,client_id,endpoint,revoked_at,last_use_until,next_attempt,jti) VALUES(?,?,?,?,?,?,?)",
        ).run(
          id,
          grant.client.id,
          grant.client.notificationEndpoint,
          iso(now),
          copies.deadline,
          now,
          uuid(),
        );
    }
  }
  // A local refusal is not a delivery attempt. Back off so other jobs run.
  deferNotification(grantId: string, reason: "destination" | "signing"): void {
    this.kernel.write((db) => {
      db.prepare(
        "UPDATE revocation_outbox SET next_attempt=?,deferred=? WHERE grant_id=? AND state='pending'",
      ).run(this.kernel.now() + 60000, reason, grantId);
    });
  }
  notificationTime(): number {
    return this.kernel.now();
  }
  prepareNotification(): any {
    const candidates = this.kernel.snapshot((db) => {
      const due = db
        .prepare(
          `SELECT o.*,g.document,g.status FROM revocation_outbox o
       JOIN grants g ON o.grant_id=g.id WHERE o.state='pending' AND o.next_attempt<=?
       ORDER BY o.next_attempt,o.grant_id`,
        )
        .all(this.kernel.now());
      if (!due.length) return;
      const key = parse(settings(db).secrets).protocol?.jwks?.keys?.find(
        (k) => k.alg === "RS256" && k.d,
      );
      return { due, key };
    });
    if (!candidates) return;
    const { due, key } = candidates;
    for (const row of due) {
      const grant = parse(row.document);
      const client = this.configuration.clients.find(
        (c) => c.id === grant.client.id,
      );
      if (
        row.status !== "revoked" ||
        grant.grantId !== row.grant_id ||
        !client ||
        client.id !== row.client_id ||
        !client.notificationEndpoint ||
        client.notificationEndpoint !== row.endpoint ||
        grant.client.notificationEndpoint !== row.endpoint
      ) {
        this.deferNotification(String(row.grant_id), "destination");
        continue;
      }
      // Only the identity and revocation facts survive. Sign at dispatch.
      try {
        if (!key) denied();
        const header = Buffer.from(
          JSON.stringify({ alg: "RS256", typ: "secevent+jwt", kid: key.kid }),
        ).toString("base64url");
        const payload = Buffer.from(
          JSON.stringify({
            iss: this.configuration.issuer,
            aud: row.client_id,
            jti: row.jti,
            iat: Math.floor(this.kernel.now() / 1000),
            events: {
              "https://hcp.example/spec/events/grant-revoked": {
                grantId: row.grant_id,
                revokedAt: row.revoked_at,
              },
            },
          }),
        ).toString("base64url");
        const input = `${header}.${payload}`;
        const token = `${input}.${sign("RSA-SHA256", Buffer.from(input), createPrivateKey({ key, format: "jwk" })).toString("base64url")}`;
        return {
          grantId: row.grant_id,
          clientId: row.client_id,
          endpoint: row.endpoint,
          token,
        };
      } catch (error) {
        this.deferNotification(String(row.grant_id), "signing");
        throw error;
      }
    }
  }
  finishNotification(
    grantId: string,
    status: number,
    error?: string,
    observedAt = this.kernel.now(),
  ): void {
    this.kernel.write((db) => {
      const row = db
        .prepare(
          "SELECT * FROM revocation_outbox WHERE grant_id=? AND state='pending'",
        )
        .get(grantId);
      if (!row) return;
      const attempts = Number(row.attempts) + 1,
        outcome =
          status === 202
            ? "delivered"
            : status === 400 || attempts >= 5
              ? "abandoned"
              : "pending";
      db.prepare(
        "UPDATE revocation_outbox SET attempts=?,state=?,next_attempt=?,deferred=NULL WHERE grant_id=?",
      ).run(
        attempts,
        outcome,
        this.kernel.now() + 5 * 2 ** (attempts - 1) * 60_000,
        grantId,
      );
      if (outcome !== "pending")
        this.kernel.append(
          db,
          event(
            db,
            "revocation.notified",
            this.kernel.now(),
            assembled(grantRow(db, grantId)),
            { role: "hcp-provider", id: metadata(db).provider_id },
            {
              outcome,
              attempts,
              lastUseUntil: row.last_use_until,
              ...(status === 400 && error ? { error } : {}),
            },
          ),
          status === 202 ? iso(observedAt) : undefined,
        );
    });
  }
  revoke(credential: string, id: string, manual = false): void {
    let until = Infinity,
      wasActive = false;
    this.kernel.write(
      (db) => {
        until = this.management(db, credential);
        if (this.installed && manual)
          wasActive = grantRow(db, id)?.status === "active";
        this.revokeIn(db, id, {
          role: "management-client",
          id: "urn:context-router:synthetic-management",
        });
      },
      () => {
        if (this.kernel.now() >= until)
          throw new AuthorityError("unauthenticated");
      },
    );
    // Only credit this human action after commit, including expiry arbitration.
    if (wasActive) this.installed?.manualRevoke(id);
  }
  relinquish(credential: string, requestedId: string): void {
    let until: number;
    this.kernel.write(
      (db) => {
        const { grant, tokenUntil } = this.bearerAuthority(db, credential);
        if (grant.grantId !== requestedId) denied();
        until = Math.min(tokenUntil, grantExpiry(grant));
        this.revokeIn(db, requestedId, {
          role: "context-client",
          id: grant.client.id,
        });
      },
      () => {
        if (this.kernel.now() >= until)
          throw new AuthorityError("unauthenticated");
      },
    );
  }
  replacePolicy(credential: string, input: any): any {
    const next = validatePolicy(input);
    let until = Infinity;
    return this.kernel.write(
      (db) => {
        until = this.management(db, credential);
        const now = this.kernel.now(),
          initiator = {
            role: "management-client",
            id: "urn:context-router:synthetic-management",
          };
        const previousRules = policies(db, "rules");
        const previousDirectives = policies(db, "directives");
        for (const kind of ["rules", "directives"]) {
          for (const p of managementPolicies(db, kind))
            this.kernel.append(
              db,
              event(
                db,
                kind === "rules" ? "rule.removed" : "directive.removed",
                now,
                null,
                initiator,
                p,
              ),
            );
          db.prepare("DELETE FROM policies WHERE kind=?").run(kind);
          for (const p of next[kind]) {
            const id = uuid(),
              item = {
                ...p,
                ...(kind === "rules"
                  ? { ruleId: id, effect: "deny" }
                  : { directiveId: id }),
                setBy: "context-subject",
                createdAt: iso(now),
              };
            if (kind === "directives" && !validCore("directive.json", item))
              invalid();
            db.prepare("INSERT INTO policies VALUES(?,?,?)").run(
              id,
              kind,
              JSON.stringify(item),
            );
            this.kernel.append(
              db,
              event(
                db,
                kind === "rules" ? "rule.set" : "directive.set",
                now,
                null,
                initiator,
                item,
              ),
            );
          }
        }
        db.exec(
          "UPDATE authorization_settings SET policy_revision=policy_revision+1",
        );
        const rules = policies(db, "rules");
        this.policyEffects(db, previousRules, previousDirectives);
        return { rules, directives: policies(db, "directives") };
      },
      () => {
        if (this.kernel.now() >= until)
          throw new AuthorityError("unauthenticated");
      },
    );
  }
  private appendConflict(
    db: DatabaseSync,
    change: any,
    now: number,
    actor: any,
    grant: any = null,
  ): void {
    const audit = event(db, change.eventType, now, grant, actor, change.data);
    audit.entryId = change.entryId;
    audit.relatedEntryId = change.relatedEntryId;
    audit.categories = [
      ...new Set(
        [change.entryId, change.relatedEntryId].flatMap(
          (id) => storedEntry(db, id)?.classification.categories ?? [],
        ),
      ),
    ];
    this.kernel.append(db, audit);
  }
  private classificationInput(id: string, kind: string, input: any): void {
    if (!privateId(id) || !["categories", "purposes"].includes(kind)) invalid();
    keys(
      input,
      kind === "categories"
        ? ["expectedVersion", "categories"]
        : [
            "version",
            "rule",
            "expectedVersion",
            "expectedRuleToken",
            "permittedPurposes",
          ],
    );
    if (
      !Number.isSafeInteger(input.expectedVersion) ||
      input.expectedVersion < 1
    )
      invalid();
    if (kind === "categories") return categories(input.categories);
    if (
      !Number.isSafeInteger(input.version) ||
      input.version < 1 ||
      input.rule !== "principal" ||
      typeof input.expectedRuleToken !== "string" ||
      !input.expectedRuleToken ||
      (input.permittedPurposes !== null &&
        (!strings(input.permittedPurposes, 0) ||
          !input.permittedPurposes.every(purposeCode)))
    )
      invalid();
  }
  private principalView(db: DatabaseSync, id: string, version?: number) {
    if (
      !privateId(id) ||
      (version !== undefined && (!Number.isSafeInteger(version) || version < 1))
    )
      invalid();
    const latest = storedEntry(db, id);
    if (!latest) return denied();
    const selected = version ?? latest.record.version;
    const state = policyState(db, id, selected);
    if (!state) return denied();
    return {
      version: selected,
      latestVersion: latest.record.version,
      rule: state.policy.rules.principal ?? null,
      ruleToken: state.token,
    };
  }
  principalRule(credential: string, id: string, version?: number) {
    return this.kernel.read((db) => {
      this.management(db, credential);
      return this.principalView(db, id, version);
    });
  }
  editPrincipalRule(credential: string, id: string, input: any) {
    let until = Infinity;
    const result = this.kernel.write(
      (db) => {
        until = this.management(db, credential);
        return this.classificationIn(db, id, "purposes", input);
      },
      () => {
        if (this.kernel.now() >= until)
          throw new AuthorityError("unauthenticated");
      },
    );
    // A lost result has to be reconciled by a fresh read, never by replay.
    if (this.kernel.now() >= until) throw new AuthorityError("unauthenticated");
    return result;
  }
  private checkRuleGuards(db: DatabaseSync, id: string, input: any) {
    const view = this.principalView(db, id, input.version);
    if (
      view.latestVersion !== input.expectedVersion ||
      !equal(view.ruleToken, input.expectedRuleToken)
    )
      throw new WriteConflict("version-conflict");
    return view;
  }
  private updatePrincipal(db: DatabaseSync, id: string, input: any) {
    const view = this.checkRuleGuards(db, id, input);
    const selected = storedEntry(db, id, view.version);
    const from = view.rule?.permittedPurposes ?? null,
      to = input.permittedPurposes;
    if (samePurposes(from, to)) return view;
    const usePolicy = principalPolicy(to);
    db.prepare(
      "UPDATE version_policies SET document=?,principal_token=? WHERE entry_id=? AND version=?",
    ).run(JSON.stringify(usePolicy), ruleToken(), id, view.version);
    this.invalidateEntryPermissions(db, selected, { ...selected, usePolicy });
    const audit = event(
      db,
      "context.restricted",
      this.kernel.now(),
      null,
      {
        role: "management-client",
        id: "urn:context-router:synthetic-management",
      },
      { version: view.version, rule: "principal", from, to },
    );
    audit.entryId = id;
    audit.categories = selected.classification.categories;
    this.kernel.append(db, audit);
    return this.principalView(db, id, view.version);
  }
  private invalidateEntryPermissions(
    db: DatabaseSync,
    before: any,
    after: any,
  ): void {
    const latest = storedEntry(db, before.id);
    const historical =
      before.record.version === after.record.version &&
      latest.record.version !== after.record.version;
    const priorLimits = effectivePurposes(before, historical ? latest : before);
    const newLimits = effectivePurposes(after, historical ? latest : after);
    const categoriesChanged =
      canonical([...before.classification.categories].sort()) !==
      canonical([...after.classification.categories].sort());
    for (const row of db
      .prepare(
        "SELECT DISTINCT g.* FROM grants g JOIN grant_refs r ON r.grant_id=g.id WHERE r.entry_id=?",
      )
      .all(before.id)) {
      const grant = assembled(row);
      const reached = grant.access.filter(
        (d: any) =>
          (!d.narrowedTo || d.narrowedTo.entryIds.includes(before.id)) &&
          d.categories.some(
            (c: string) =>
              before.classification.categories.includes(c) ||
              after.classification.categories.includes(c),
          ),
      );
      if (!reached.length) continue;
      const purposes = [
        ...new Set<string>(
          reached
            .filter((d: any) => d.actions.includes("read"))
            .flatMap((d: any) => d.purposes.map((p: any) => p.code)),
        ),
      ];
      if (categoriesChanged) {
        invalidateResponses(db, grant.grantId);
        continue;
      }
      if (
        grant.client.id === "urn:context-router:synthetic-management" ||
        samePurposes(priorLimits, newLimits)
      )
        continue;
      const allows = (limits: string[] | null | undefined, p: string) =>
        limits === null || limits?.includes(p) === true;
      if (
        purposes.some((p) => allows(priorLimits, p) !== allows(newLimits, p))
      ) {
        invalidateResponses(db, grant.grantId);
        continue;
      }
      // A list can change in the serialized disclosure while all access rights
      // stay the same. Retire only copies whose actual projection changed.
      for (const receipt of db
        .prepare(
          "SELECT key_hash,binding FROM mutation_receipts WHERE grant_id=? AND invalidated=0 AND json_extract(binding,'$.entryId')=?",
        )
        .all(grant.grantId, before.id)) {
        const b = parse(receipt.binding);
        if (b.representation !== "ordinary" || b.operation === "withdraw")
          continue;
        const selected = storedEntry(db, b.entryId, b.version);
        if (
          !samePurposes(
            b.projectedPurposes,
            effectivePurposes(selected, latest),
          )
        )
          db.prepare(
            "UPDATE mutation_receipts SET invalidated=1,response=NULL WHERE key_hash=?",
          ).run(receipt.key_hash);
      }
    }
  }
  private classificationIn(
    db: DatabaseSync,
    id: string,
    kind: string,
    input: any,
  ): any {
    this.classificationInput(id, kind, input);
    if (kind === "purposes") return this.updatePrincipal(db, id, input);
    const current = storedEntry(db, id);
    if (!current) denied();
    if (current.record.version !== input.expectedVersion)
      throw new WriteConflict("version-conflict");
    const from = current.classification.categories,
      to = input.categories;
    const classification = { ...current.classification, categories: to };
    if (!validCore("common.json#/$defs/classification", classification))
      invalid();
    db.prepare("UPDATE entries SET classification=? WHERE id=?").run(
      JSON.stringify(classification),
      id,
    );
    const now = this.kernel.now(),
      actor = {
        role: "management-client",
        id: "urn:context-router:synthetic-management",
      };
    const graphChanges: any[] = [];
    if (kind === "categories")
      conflicts.evaluateWrite(
        db,
        id,
        current,
        now,
        actor,
        (change) => {
          if (change.eventType) this.appendConflict(db, change, now, actor);
          else graphChanges.push(change);
        },
        true,
      );
    // Classification governs historical representations too. Invalidate each affected
    // grant once; restoration must never restore its old response candidate.
    this.invalidateEntryPermissions(db, current, {
      ...current,
      classification,
    });
    const audit = event(db, "context.recategorized", now, null, actor, {
      from,
      to,
      graphChanges,
      relatedTransitions: conflicts.causalTransitions(graphChanges),
    });
    audit.entryId = id;
    audit.categories = [
      ...new Set([
        ...current.classification.categories,
        ...classification.categories,
      ]),
    ];
    this.kernel.append(db, audit);
    return storedEntry(db, id);
  }
  private classificationDeadline(
    db: DatabaseSync,
    id: string,
    kind: string,
    input: any,
  ): number {
    if (kind !== "categories") return Infinity;
    const entry = storedEntry(db, id);
    if (!entry) denied();
    const changed = {
      ...entry,
      classification: { ...entry.classification, categories: input.categories },
    };
    const peers = db
      .prepare("SELECT id FROM entries WHERE status IN ('active','conflicted')")
      .all()
      .map((row) => storedEntry(db, String(row.id)))
      .filter((other) => other.id === id || contradicts(changed, other));
    return Math.min(
      Infinity,
      ...[...peers, ...conflicts.snapshot(db, id).map((r) => r.peer)]
        .filter((e) => ["active", "conflicted"].includes(e.record.status))
        .map((e) =>
          e.assertion.validUntil == null
            ? Infinity
            : Date.parse(e.assertion.validUntil),
        ),
    );
  }
  editClassification(
    credential: string,
    id: string,
    kind: string,
    input: any,
  ): any {
    let until = Infinity,
      authorityUntil = Infinity;
    if (kind !== "categories") invalid();
    const committed = this.kernel.write(
      (db) => {
        authorityUntil = this.management(db, credential);
        this.classificationInput(id, kind, input);
        until = Math.min(
          authorityUntil,
          this.classificationDeadline(db, id, kind, input),
        );
        return this.classificationIn(db, id, kind, input);
      },
      () => {
        if (this.kernel.now() >= authorityUntil)
          throw new AuthorityError("unauthenticated");
        if (this.kernel.now() >= until) denied();
      },
    );
    return this.kernel.now() >= authorityUntil
      ? JSON.parse(COMPLETION_ONLY)
      : committed;
  }
  reviewClassification(
    credential: string,
    id: string,
    kind: string,
    input: any,
    binding: string,
  ): any {
    this.classificationInput(id, kind, input);
    if (typeof binding !== "string" || !binding) invalid();
    return this.kernel.write((db) => {
      this.management(db, credential);
      if (kind === "purposes") this.checkRuleGuards(db, id, input);
      const entry = storedEntry(
        db,
        id,
        kind === "purposes" ? input.version : undefined,
      );
      if (!entry) denied();
      if (
        kind === "categories" &&
        entry.record.version !== input.expectedVersion
      )
        throw new WriteConflict("version-conflict");
      const reviewId = random(),
        csrf = random(),
        expiresAt = this.kernel.now() + 600_000;
      db.prepare(
        "INSERT INTO management_reviews(id,binding_hash,csrf_hash,expires_at,document) VALUES(?,?,?,?,?)",
      ).run(
        reviewId,
        hash(binding),
        hash(csrf),
        expiresAt,
        JSON.stringify({
          kind: "classification",
          id,
          operation: kind,
          input,
          snapshot: this.confirmationSnapshot(db, id),
        }),
      );
      return {
        reviewId,
        csrf,
        entry,
        operation: kind,
        input,
        expiresAt: iso(expiresAt),
      };
    });
  }
  approveClassification(
    credential: string,
    reviewId: string,
    csrf: string,
    binding: string,
  ): any {
    let until = Infinity,
      authorityUntil = Infinity;
    const committed = this.kernel.write(
      (db) => {
        authorityUntil = until = this.management(db, credential);
        const row: any = db
          .prepare("SELECT * FROM management_reviews WHERE id=?")
          .get(reviewId);
        if (
          !row ||
          row.consumed ||
          row.expires_at <= this.kernel.now() ||
          !equal(row.csrf_hash, hash(csrf)) ||
          !equal(row.binding_hash, hash(binding))
        )
          denied();
        const reviewed = parse(row.document);
        if (
          reviewed.kind !== "classification" ||
          reviewed.snapshot !== this.confirmationSnapshot(db, reviewed.id)
        )
          denied();
        until = Math.min(
          until,
          Number(row.expires_at),
          this.classificationDeadline(
            db,
            reviewed.id,
            reviewed.operation,
            reviewed.input,
          ),
        );
        const result = this.classificationIn(
          db,
          reviewed.id,
          reviewed.operation,
          reviewed.input,
        );
        db.prepare("UPDATE management_reviews SET consumed=1 WHERE id=?").run(
          reviewId,
        );
        return reviewed.operation === "purposes"
          ? { id: reviewed.id, policyVersion: result.version }
          : { id: reviewed.id, classification: result.classification };
      },
      () => {
        if (this.kernel.now() >= until) denied();
      },
    );
    // Only a trusted review result controls the release mode. Sample once
    // so crossing the deadline cannot turn a rule edit into a write receipt.
    if (this.kernel.now() < authorityUntil) return committed;
    if ("policyVersion" in committed)
      throw new AuthorityError("unauthenticated");
    return JSON.parse(COMPLETION_ONLY);
  }
  listPolicy(credential: string, kind: string): any[] {
    if (!["rules", "directives"].includes(kind)) invalid();
    return this.kernel.read((db) => {
      this.management(db, credential);
      return managementPolicies(db, kind);
    });
  }
  private policyEffects(
    db: DatabaseSync,
    previousRules: any[],
    previousDirectives: any[],
  ): void {
    const rules = policies(db, "rules"),
      directives = policies(db, "directives"),
      now = this.kernel.now();
    for (const row of db
      .prepare("SELECT * FROM grants WHERE status='active'")
      .all()) {
      const grant = assembled(row);
      const reached = [
        ...new Set<string>(grant.access.flatMap((d: any) => d.categories)),
      ];
      const signature = (r: any[], d: any[]) =>
        JSON.stringify({
          denied: deniedCategories(grant.client, reached, r).sort(),
          directives: directiveSignature(grant, d),
        });
      // A known peer can be readable through one category while a rule on its
      // other category denies it. That change also invalidates retained results
      // which relied on the peer, even if the rule is subsequently removed.
      const readPurposes = [
        ...new Set<string>(
          grant.access
            .filter((d: any) => d.actions.includes("read"))
            .flatMap((d: any) => d.purposes.map((p: any) => p.code)),
        ),
      ];
      const referencedVisibilityChanged = () =>
        db
          .prepare("SELECT entry_id FROM grant_refs WHERE grant_id=?")
          .all(grant.grantId)
          .some((ref) => {
            const entry = storedEntry(db, String(ref.entry_id));
            return (
              entry &&
              readPurposes.some(
                (purpose) =>
                  evaluateEntry(grant, entry, purpose, previousRules, now) !==
                  evaluateEntry(grant, entry, purpose, rules, now),
              )
            );
          });
      if (
        signature(previousRules, previousDirectives) !==
          signature(rules, directives) ||
        referencedVisibilityChanged()
      )
        invalidateResponses(db, grant.grantId);
      if (
        deniedCategories(grant.client, reached, rules, "confirmed").length ===
        reached.length
      )
        this.revokeIn(db, grant.grantId, {
          role: "management-client",
          id: "urn:context-router:synthetic-management",
        });
    }
  }
  setPolicy(credential: string, kind: string, input: any): any {
    if (!["rules", "directives"].includes(kind)) invalid();
    validatePolicy({
      rules: kind === "rules" ? [input] : [],
      directives: kind === "directives" ? [input] : [],
    });
    let until = Infinity;
    return this.kernel.write(
      (db) => {
        until = this.management(db, credential);
        const previousRules = policies(db, "rules"),
          previousDirectives = policies(db, "directives");
        const id = uuid(),
          item = {
            ...input,
            ...(kind === "rules"
              ? { ruleId: id, effect: "deny" }
              : { directiveId: id }),
            setBy: "context-subject",
            createdAt: iso(this.kernel.now()),
          };
        if (kind === "directives" && !validCore("directive.json", item))
          invalid();
        db.prepare("INSERT INTO policies VALUES(?,?,?)").run(
          id,
          kind,
          JSON.stringify(item),
        );
        this.kernel.append(
          db,
          event(
            db,
            kind === "rules" ? "rule.set" : "directive.set",
            this.kernel.now(),
            null,
            {
              role: "management-client",
              id: "urn:context-router:synthetic-management",
            },
            item,
          ),
        );
        this.policyEffects(db, previousRules, previousDirectives);
        return item;
      },
      () => {
        if (this.kernel.now() >= until)
          throw new AuthorityError("unauthenticated");
      },
    );
  }
  removePolicy(credential: string, kind: string, id: string): void {
    if (!["rules", "directives"].includes(kind) || !privateId(id)) invalid();
    let until = Infinity;
    this.kernel.write(
      (db) => {
        until = this.management(db, credential);
        const row = db
          .prepare("SELECT document FROM policies WHERE id=? AND kind=?")
          .get(id, kind);
        if (!row) denied();
        const previousRules = policies(db, "rules"),
          previousDirectives = policies(db, "directives");
        db.prepare("DELETE FROM policies WHERE id=?").run(id);
        this.kernel.append(
          db,
          event(
            db,
            kind === "rules" ? "rule.removed" : "directive.removed",
            this.kernel.now(),
            null,
            {
              role: "management-client",
              id: "urn:context-router:synthetic-management",
            },
            managementPolicy(kind, id, row.document),
          ),
        );
        this.policyEffects(db, previousRules, previousDirectives);
      },
      () => {
        if (this.kernel.now() >= until)
          throw new AuthorityError("unauthenticated");
      },
    );
  }
  managementEntries(credential: string): any[] {
    return this.kernel.read((db) => {
      this.management(db, credential);
      return db
        .prepare("SELECT id FROM entries ORDER BY id")
        .all()
        .map((row) => storedEntry(db, String(row.id)));
    });
  }
  managementEntry(credential: string, id: string, version?: number): any {
    if (
      !privateId(id) ||
      (version !== undefined && (!Number.isSafeInteger(version) || version < 1))
    )
      invalid();
    return this.kernel.read((db) => {
      this.management(db, credential);
      const entry = storedEntry(db, id, version),
        current = storedEntry(db, id);
      if (!entry || !current) denied();
      return {
        entry,
        currentVersion: current.record.version,
        conflicts: conflicts.snapshot(db, id),
        versions: db
          .prepare(
            "SELECT version FROM entry_versions WHERE entry_id=? ORDER BY version",
          )
          .all(id)
          .map((row) => Number(row.version)),
        historyLabel:
          "Selected content version with current lifecycle and classification, and its own current use policy",
      };
    });
  }
  confirmEntry(credential: string, id: string, input: any): any {
    let authorityUntil = Infinity,
      entryUntil = Infinity;
    const committed = this.kernel.write(
      (db) => {
        authorityUntil = this.management(db, credential);
        entryUntil = this.confirmationDeadline(db, id);
        const result = this.confirmEntryIn(db, id, input);
        return result;
      },
      () => {
        if (this.kernel.now() >= authorityUntil)
          throw new AuthorityError("unauthenticated");
        if (this.kernel.now() >= entryUntil) denied();
      },
    );
    return this.kernel.now() >= authorityUntil
      ? JSON.parse(COMPLETION_ONLY)
      : committed;
  }
  private confirmationInput(id: string, input: any): void {
    keys(input, ["expectedVersion", "disposition"]);
    if (
      !privateId(id) ||
      !Number.isSafeInteger(input.expectedVersion) ||
      input.expectedVersion < 1 ||
      !["confirmed", "rejected"].includes(input.disposition)
    )
      invalid();
  }
  private requireConfirmationTarget(
    db: DatabaseSync,
    entry: any,
    disposition: string,
  ) {
    if (disposition === "rejected") {
      // Rejection resolves a quarantined statement. It is not a general write
      // authority for withdrawing unrelated or merely surfaced entries.
      if (
        entry.record.status !== "conflicted" ||
        !db
          .prepare(
            `SELECT 1 FROM quarantine_reasons q JOIN relations r ON q.relation_id=r.id
        WHERE q.entry_id=? AND r.type='contradicts' AND r.disposition IN ('open','held')`,
          )
          .get(entry.id)
      )
        denied();
    } else if (
      !["active", "conflicted", "deprecated"].includes(entry.record.status)
    )
      denied();
  }
  private confirmEntryIn(db: DatabaseSync, id: string, input: any): any {
    this.confirmationInput(id, input);
    const current = storedEntry(db, id);
    if (!current) denied();
    if (current.record.version !== input.expectedVersion)
      throw new WriteConflict("version-conflict");
    this.requireConfirmationTarget(db, current, input.disposition);
    const relatedBefore = current.record.relationships.map((r: any) => ({
      id: r.target,
      before: storedEntry(db, r.target)?.record.status ?? null,
    }));
    const now = this.kernel.now(),
      confirmation = {
        disposition: input.disposition,
        confirmedBy: { id: metadata(db).subject_id },
        confirmedAt: iso(now),
      };
    db.prepare(
      "INSERT INTO confirmations(entry_id,version,document) VALUES(?,?,?)",
    ).run(id, current.record.version, JSON.stringify(confirmation));
    const initiator = {
      role: "management-client",
      id: "urn:context-router:synthetic-management",
    };
    const graphChanges: any[] = [];
    conflicts.resolveEntry(
      db,
      id,
      input.disposition,
      now,
      initiator,
      (change) => {
        if (change.eventType) this.appendConflict(db, change, now, initiator);
        else graphChanges.push(change);
      },
      current,
    );
    const audit = event(db, "context.confirmed", now, null, initiator, {
      version: current.record.version,
      ...confirmation,
      previousStatus: current.record.status,
      status: storedEntry(db, id).record.status,
      relationships: {
        before: current.record.relationships,
        after: storedEntry(db, id).record.relationships,
      },
      relatedTransitions: [
        ...relatedBefore.map((t: any) => ({
          ...t,
          after: storedEntry(db, t.id)?.record.status ?? null,
        })),
        ...conflicts.causalTransitions(graphChanges),
      ],
      graphChanges,
    });
    audit.entryId = id;
    audit.categories = current.classification.categories;
    this.kernel.append(db, audit);
    return storedEntry(db, id);
  }
  private confirmationSnapshot(db: DatabaseSync, id: string): string {
    const current = storedEntry(db, id);
    if (!current) denied();
    return hash(
      JSON.stringify({
        entry: current,
        conflicts: conflicts.snapshot(db, id),
        generation: settings(db).policy_revision,
      }),
    );
  }
  private confirmationDeadline(db: DatabaseSync, id: string): number {
    const current = storedEntry(db, id);
    if (!current) denied();
    // A live peer expiring changes the reviewed graph. Already-expired retained
    // causes remain resolvable after reconciliation and must not block forever.
    return Math.min(
      Infinity,
      ...[current, ...conflicts.snapshot(db, id).map((r) => r.peer)]
        .filter((e) => ["active", "conflicted"].includes(e.record.status))
        .map((e) =>
          e.assertion.validUntil == null
            ? Infinity
            : Date.parse(e.assertion.validUntil),
        ),
    );
  }
  private personGrant(
    db: DatabaseSync,
    input: any,
    target: any,
    expiresAt: number,
    reviewedPurpose?: (typeof PURPOSES)[number],
  ): any {
    const subject = { id: metadata(db).subject_id };
    const categories =
      target?.classification.categories ?? input.classification?.categories;
    if (
      target &&
      (target.assertion.declarationType === "issuer-attested" ||
        target.content.profile !==
          "https://hcp.example/spec/profiles/general-context/2.0")
    )
      denied();
    if (!purposeCode(input?.purpose)) invalid();
    if (reviewedPurpose && input.purpose !== reviewedPurpose.code) denied();
    const purpose = PURPOSES.find((p) => p.code === input.purpose);
    // Exact person review covers each named peer and its current categories.
    // The stored review generation is checked again at approval and commit.
    const links = input.record?.relationships;
    if (links !== undefined && !Array.isArray(links)) invalid();
    const peers = [
      ...new Set<string>(
        (links ?? [])
          .filter((r: any) => r?.type === "supersedes")
          .map((r: any) => r.target),
      ),
    ].map((id) => {
      if (!privateId(id) || id === target?.id) return denied();
      const peer = storedEntry(db, id);
      if (!peer || !knownPolicy(peer.usePolicy)) return denied();
      return peer;
    });
    if (!purpose) denied();
    return {
      grantId: uuid(),
      subject,
      authorizingPrincipal: subject,
      requestingParty: {
        type: "person",
        id: subject.id,
        name: "Synthetic context subject",
      },
      client: {
        id: "urn:context-router:synthetic-management",
        name: "Synthetic person editor",
        operator: {
          id: "https://example.test/operators/synthetic",
          name: "Synthetic fixture operator",
        },
      },
      access: [
        {
          type: ACCESS_TYPE,
          actions: ["read", "write"],
          categories,
          purposes: [purpose],
          ...(target ? { narrowedTo: { entryIds: [target.id] } } : {}),
        },
        ...peers.map((peer) => ({
          type: ACCESS_TYPE,
          actions: ["read", "write"],
          categories: peer.classification.categories,
          purposes: [purpose],
          narrowedTo: { entryIds: [peer.id] },
        })),
      ],
      scopes: [
        ...new Set<string>([
          ...(categories ?? []),
          ...peers.flatMap((peer) => peer.classification.categories),
        ]),
      ].flatMap((c: string) =>
        ["read", "write"].map((action) => `hcp:${c}:${action}`),
      ),
      grantType: "temporary",
      issuedAt: iso(this.kernel.now()),
      expiresAt: iso(expiresAt),
      status: "active",
    };
  }
  reviewPersonWrite(
    credential: string,
    operation: WriteOperation,
    input: any,
    target: string | undefined,
    binding: string,
  ): any {
    if (
      !["create", "revise", "withdraw"].includes(operation) ||
      typeof binding !== "string" ||
      !binding ||
      (operation === "create" ? target !== undefined : !privateId(target))
    )
      invalid();
    return this.kernel.write((db) => {
      this.management(db, credential);
      const current = target ? storedEntry(db, target) : undefined;
      if (target && !current) denied();
      if (
        current &&
        (!["active", "conflicted", "expired", "deprecated"].includes(
          current.record.status,
        ) ||
          input.expectedVersion !== current.record.version)
      )
        denied();
      const expiresAt = this.kernel.now() + 600_000,
        grant = this.personGrant(db, input, current, expiresAt);
      const document = mutationDocument(
        db,
        grant,
        operation,
        input,
        this.kernel.now(),
        current,
        true,
      );
      const purpose = mutationPurpose(
        grant,
        input?.purpose,
        document?.classification ?? current.classification,
        policies(db, "rules"),
        current,
      );
      const reviewId = random(),
        csrf = random(),
        reviewed = {
          kind: "person-write",
          generation: settings(db).policy_revision,
          purpose: grant.access[0].purposes[0],
          operation,
          input,
          target: target ?? null,
          snapshot: target ? this.confirmationSnapshot(db, target) : null,
        };
      db.prepare(
        "INSERT INTO management_reviews(id,binding_hash,csrf_hash,expires_at,document,consumed) VALUES(?,?,?,?,?,0)",
      ).run(
        reviewId,
        hash(binding),
        hash(csrf),
        expiresAt,
        JSON.stringify(reviewed),
      );
      return {
        reviewId,
        csrf,
        request: structuredClone(input),
        operation,
        target,
        expiresAt: iso(expiresAt),
        purpose: structuredClone(grant.access[0].purposes[0]),
        access: structuredClone(grant.access),
      };
    });
  }
  approvePersonWrite(
    credential: string,
    reviewId: string,
    csrf: string,
    binding: string,
  ): string {
    let authorityUntil = Infinity,
      commitUntil = Infinity;
    return this.kernel.write(
      (db) => {
        authorityUntil = this.management(db, credential);
        const row: any = db
          .prepare("SELECT * FROM management_reviews WHERE id=?")
          .get(reviewId);
        if (
          !row ||
          row.consumed ||
          row.expires_at <= this.kernel.now() ||
          !equal(row.csrf_hash, hash(csrf)) ||
          !equal(row.binding_hash, hash(binding))
        )
          denied();
        const reviewed = parse(row.document);
        if (
          reviewed.kind !== "person-write" ||
          reviewed.generation !== settings(db).policy_revision ||
          (reviewed.target &&
            reviewed.snapshot !==
              this.confirmationSnapshot(db, reviewed.target))
        )
          denied();
        const current = reviewed.target
          ? storedEntry(db, reviewed.target)
          : undefined;
        const grant = this.personGrant(
          db,
          reviewed.input,
          current,
          Number(row.expires_at),
          reviewed.purpose,
        );
        const document = mutationDocument(
          db,
          grant,
          reviewed.operation,
          reviewed.input,
          this.kernel.now(),
          current,
          true,
        );
        commitUntil = Math.min(
          authorityUntil,
          Number(row.expires_at),
          document?.assertion.validUntil == null
            ? Infinity
            : Date.parse(document.assertion.validUntil),
        );
        const purpose = mutationPurpose(
          grant,
          reviewed.input?.purpose,
          document?.classification ?? current.classification,
          policies(db, "rules"),
          current,
        );
        db.prepare("INSERT INTO grants VALUES(?,?,?,'active',?)").run(
          grant.grantId,
          grant.client.id,
          row.expires_at,
          JSON.stringify(grant),
        );
        this.kernel.append(
          db,
          event(
            db,
            "grant.issued",
            this.kernel.now(),
            grant,
            { role: "management-client", id: grant.client.id },
            {
              access: grant.access,
              grantType: grant.grantType,
              expiresAt: grant.expiresAt,
              modality: "explicit-person-write-review",
              acr: "urn:context-router:acr:local-credential",
            },
          ),
        );
        const capability = random();
        const fingerprint = createHmac(
          "sha256",
          parse(settings(db).secrets).cursorKey,
        )
          .update(JSON.stringify(reviewed.input))
          .digest("hex");
        db.prepare("INSERT INTO person_write_capabilities VALUES(?,?,?,0)").run(
          hash(capability),
          grant.grantId,
          JSON.stringify({
            operation: reviewed.operation,
            target: reviewed.target ?? "collection",
            fingerprint,
            snapshot: reviewed.snapshot,
            generation: settings(db).policy_revision,
          }),
        );
        db.prepare(
          "UPDATE management_reviews SET consumed=1,approved_capability=? WHERE id=?",
        ).run(hash(capability), reviewId);
        return capability;
      },
      () => {
        if (this.kernel.now() >= authorityUntil)
          throw new AuthorityError("unauthenticated");
        if (this.kernel.now() >= commitUntil) denied();
      },
    );
  }
  commitReviewedPersonWrite(
    credential: string,
    reviewId: string,
    csrf: string,
    binding: string,
    key: string,
  ): object {
    const reviewed = this.kernel.read((db) => {
      this.management(db, credential);
      const row = db
        .prepare("SELECT * FROM management_reviews WHERE id=?")
        .get(reviewId);
      if (
        !row ||
        Number(row.expires_at) <= this.kernel.now() ||
        !equal(String(row.csrf_hash), hash(csrf)) ||
        !equal(String(row.binding_hash), hash(binding))
      )
        denied();
      const document = parse(row.document);
      if (document.kind !== "person-write") denied();
      return { ...document, approvedCapability: row.approved_capability };
    });
    const idHash =
      reviewed.approvedCapability ??
      hash(this.approvePersonWrite(credential, reviewId, csrf, binding));
    return this.commitMutation(
      credential,
      reviewed.operation,
      reviewed.input,
      JSON.stringify(reviewed.input),
      key,
      reviewed.target ?? undefined,
      { idHash },
    );
  }
  reviewConfirmation(
    credential: string,
    id: string,
    input: any,
    binding: string,
  ): any {
    this.confirmationInput(id, input);
    if (typeof binding !== "string" || !binding) invalid();
    return this.kernel.write((db) => {
      this.management(db, credential);
      const entry = storedEntry(db, id);
      if (!entry) denied();
      if (entry.record.version !== input.expectedVersion)
        throw new WriteConflict("version-conflict");
      this.requireConfirmationTarget(db, entry, input.disposition);
      const reviewId = random(),
        csrf = random(),
        expiresAt = this.kernel.now() + 600_000;
      const document = {
        kind: "confirmation",
        id,
        input,
        snapshot: this.confirmationSnapshot(db, id),
      };
      db.prepare(
        "INSERT INTO management_reviews(id,binding_hash,csrf_hash,expires_at,document,consumed) VALUES(?,?,?,?,?,0)",
      ).run(
        reviewId,
        hash(binding),
        hash(csrf),
        expiresAt,
        JSON.stringify(document),
      );
      return {
        reviewId,
        csrf,
        entry,
        conflicts: conflicts.snapshot(db, id),
        disposition: input.disposition,
        expiresAt: iso(expiresAt),
      };
    });
  }
  reviewKeepBoth(credential: string, relationId: string, binding: string): any {
    if (!privateId(relationId) || typeof binding !== "string" || !binding)
      invalid();
    return this.kernel.write((db) => {
      this.management(db, credential);
      const snapshot = conflicts.keepBothSnapshot(db, relationId);
      const reviewId = random(),
        csrf = random(),
        expiresAt = this.kernel.now() + 600_000;
      const document = {
        kind: "keep-both",
        generation: settings(db).policy_revision,
        relationId,
        snapshot: hash(JSON.stringify(snapshot)),
      };
      db.prepare(
        "INSERT INTO management_reviews(id,binding_hash,csrf_hash,expires_at,document,consumed) VALUES(?,?,?,?,?,0)",
      ).run(
        reviewId,
        hash(binding),
        hash(csrf),
        expiresAt,
        JSON.stringify(document),
      );
      return { reviewId, csrf, ...snapshot, expiresAt: iso(expiresAt) };
    });
  }
  approveKeepBoth(
    credential: string,
    reviewId: string,
    csrf: string,
    binding: string,
  ): any {
    let authorityUntil = Infinity,
      commitUntil = Infinity;
    const result = this.kernel.write(
      (db) => {
        authorityUntil = this.management(db, credential);
        const row: any = db
          .prepare("SELECT * FROM management_reviews WHERE id=?")
          .get(reviewId);
        if (
          !row ||
          row.consumed ||
          row.expires_at <= this.kernel.now() ||
          !equal(row.csrf_hash, hash(csrf)) ||
          !equal(row.binding_hash, hash(binding))
        )
          denied();
        const reviewed = parse(row.document);
        if (
          reviewed.kind !== "keep-both" ||
          reviewed.generation !== settings(db).policy_revision
        )
          denied();
        const snapshot = conflicts.keepBothSnapshot(db, reviewed.relationId);
        if (reviewed.snapshot !== hash(JSON.stringify(snapshot))) denied();
        const now = this.kernel.now(),
          actor = {
            role: "management-client",
            id: "urn:context-router:synthetic-management",
          };
        conflicts.dismiss(db, reviewed.relationId, now, actor, (change) =>
          this.appendConflict(db, change, now, actor),
        );
        db.prepare("UPDATE management_reviews SET consumed=1 WHERE id=?").run(
          reviewId,
        );
        commitUntil = Math.min(
          authorityUntil,
          Number(row.expires_at),
          ...[snapshot.entry, snapshot.conflict.peer].map((e) =>
            e.assertion.validUntil == null
              ? Infinity
              : Date.parse(e.assertion.validUntil),
          ),
        );
        return { id: snapshot.entry.id };
      },
      () => {
        if (this.kernel.now() >= authorityUntil)
          throw new AuthorityError("unauthenticated");
        if (this.kernel.now() >= commitUntil) denied();
      },
    );
    return this.kernel.now() >= authorityUntil
      ? JSON.parse(COMPLETION_ONLY)
      : result;
  }
  approveConfirmation(
    credential: string,
    reviewId: string,
    csrf: string,
    binding: string,
  ): any {
    let authorityUntil = Infinity,
      reviewUntil = Infinity,
      entryUntil = Infinity;
    const committed = this.kernel.write(
      (db) => {
        authorityUntil = this.management(db, credential);
        const row: any = db
          .prepare("SELECT * FROM management_reviews WHERE id=?")
          .get(reviewId);
        if (
          !row ||
          row.consumed ||
          row.expires_at <= this.kernel.now() ||
          !equal(row.csrf_hash, hash(csrf)) ||
          !equal(row.binding_hash, hash(binding))
        )
          denied();
        const reviewed = parse(row.document);
        if (
          reviewed.kind !== "confirmation" ||
          reviewed.snapshot !== this.confirmationSnapshot(db, reviewed.id)
        )
          denied();
        entryUntil = this.confirmationDeadline(db, reviewed.id);
        const result = this.confirmEntryIn(db, reviewed.id, reviewed.input);
        reviewUntil = Number(row.expires_at);
        db.prepare("UPDATE management_reviews SET consumed=1 WHERE id=?").run(
          reviewId,
        );
        return result;
      },
      () => {
        if (this.kernel.now() >= authorityUntil)
          throw new AuthorityError("unauthenticated");
        if (this.kernel.now() >= Math.min(reviewUntil, entryUntil)) denied();
      },
    );
    return this.kernel.now() >= authorityUntil
      ? JSON.parse(COMPLETION_ONLY)
      : committed;
  }
  exportContext(credential: string, input: any = {}): any {
    const options = exportOptions(input);
    let until = Infinity;
    const result = this.kernel.write(
      (db) => {
        until = this.management(db, credential);
        const document = exportDocument(db, options, this.kernel.now());
        this.kernel.append(
          db,
          event(
            db,
            "context.exported",
            this.kernel.now(),
            null,
            {
              role: "management-client",
              id: "urn:context-router:synthetic-management",
            },
            { options, parameters: input, release: "attempted" },
          ),
        );
        return document;
      },
      () => {
        if (this.kernel.now() >= until)
          throw new AuthorityError("unauthenticated");
      },
    );
    if (this.kernel.now() >= until) throw new AuthorityError("unauthenticated");
    return result;
  }
  exportAudit(credential: string, input: any = {}): any {
    const filter = auditFilters(input);
    let until = Infinity;
    const result = this.kernel.write(
      (db) => {
        until = this.management(db, credential);
        const events = this.auditEvents(db),
          grants = grantFacts(events),
          associations = auditAssociations(events, false);
        const selected = events.filter((e) =>
          matchesAudit(e, filter, grants, associations.get(e.eventId)),
        );
        this.kernel.append(
          db,
          event(
            db,
            "context.exported",
            this.kernel.now(),
            null,
            {
              role: "management-client",
              id: "urn:context-router:synthetic-management",
            },
            {
              options: { auditOnly: true, filters: filter },
              release: "attempted",
            },
          ),
        );
        return {
          "@context": ["https://hcp.example/contexts/v2"],
          type: "AuditLog",
          events: selected,
        };
      },
      () => {
        if (this.kernel.now() >= until)
          throw new AuthorityError("unauthenticated");
      },
    );
    if (this.kernel.now() >= until) throw new AuthorityError("unauthenticated");
    return result;
  }
  previewImport(credential: string, input: any): any {
    let until = Infinity;
    const result = this.kernel.snapshot((db) => {
      until = this.management(db, credential);
      return importPreview(interpretImport(db, input, this.kernel.now()));
    });
    if (this.kernel.now() >= until) denied();
    return result;
  }
  reviewImport(credential: string, input: any, binding: string): any {
    if (typeof binding !== "string" || !binding) invalid();
    let until = Infinity;
    const result = this.kernel.write(
      (db) => {
        until = this.management(db, credential);
        const interpretation = interpretImport(
          db,
          input,
          this.kernel.now(),
          (safe) => {
            input = safe;
          },
        );
        if (interpretation.blockedReview)
          return { blockers: interpretation.blockedReview };
        const preview = importPreview(interpretation);
        const reviewId = random(),
          csrf = random(),
          expiresAt = this.kernel.now() + 600_000;
        db.prepare(
          "INSERT INTO management_reviews(id,binding_hash,csrf_hash,expires_at,document) VALUES(?,?,?,?,?)",
        ).run(
          reviewId,
          hash(binding),
          hash(csrf),
          expiresAt,
          JSON.stringify({ kind: "import", input, preview }),
        );
        return { reviewId, csrf, expiresAt: iso(expiresAt), ...preview };
      },
      () => {
        if (this.kernel.now() >= until) denied();
      },
    );
    if (this.kernel.now() >= until) denied();
    return result;
  }
  applyImport(
    credential: string,
    reviewId: string,
    csrf: string,
    binding: string,
    subjects: any,
  ): any {
    let until = Infinity,
      authorityUntil = Infinity,
      reviewUntil = Infinity,
      original = false;
    const result = this.kernel.write(
      (db) => {
        authorityUntil = until = this.management(db, credential);
        const row: any = db
          .prepare("SELECT * FROM management_reviews WHERE id=?")
          .get(reviewId);
        if (
          !row ||
          row.expires_at <= this.kernel.now() ||
          !equal(row.csrf_hash, hash(csrf)) ||
          !equal(row.binding_hash, hash(binding))
        )
          denied();
        const reviewed = parse(row.document);
        if (
          reviewed.kind !== "import" ||
          !strings(subjects) ||
          canonical([...subjects].sort()) !==
            canonical(reviewed.preview.subjects)
        )
          denied();
        reviewUntil = Number(row.expires_at);
        until = Math.min(until, reviewUntil);
        if (row.consumed) return reviewed.result;
        const now = this.kernel.now(),
          interpreted = interpretImport(db, reviewed.input, now);
        if (
          interpreted.blockers.length ||
          canonical(importPreview(interpreted)) !== canonical(reviewed.preview)
        )
          denied();
        const participants = [
          ...interpreted.accepted.map((a) => a.current),
          ...interpreted.effects
            .flatMap((e) => e.entries)
            .map((id) => storedEntry(db, id))
            .filter(Boolean),
        ];
        until = Math.min(
          until,
          ...participants
            .filter(
              (e) =>
                ["active", "conflicted"].includes(e.record.status) &&
                e.assertion.validUntil != null,
            )
            .map((e) => Date.parse(e.assertion.validUntil)),
        );
        const previousRules = policies(db, "rules"),
          previousDirectives = policies(db, "directives"),
          actor = {
            role: "management-client",
            id: "urn:context-router:synthetic-management",
          };
        for (const p of interpreted.policyAdditions) {
          db.prepare("INSERT INTO policies VALUES(?,?,?)").run(
            p.id,
            p.kind,
            JSON.stringify(p.item),
          );
          this.kernel.append(
            db,
            event(
              db,
              p.kind === "rules" ? "rule.set" : "directive.set",
              now,
              null,
              actor,
              { ...p.item, importedFrom: interpreted.sourceProvider },
            ),
          );
        }
        this.policyEffects(db, previousRules, previousDirectives);
        for (const item of interpreted.accepted) {
          const e = item.entry;
          db.prepare("INSERT INTO entries VALUES(?,?,?,?,?)").run(
            e.id,
            JSON.stringify(e.subject),
            e.record.version,
            JSON.stringify(e.classification),
            item.current.record.status,
          );
          for (const version of [...item.history, item.source]) {
            const { usePolicy, ...source } = version;
            db.prepare("INSERT INTO entry_versions VALUES(?,?,?,?)").run(
              e.id,
              version.record.version,
              JSON.stringify(source),
              version.assertion.validUntil == null
                ? null
                : Date.parse(version.assertion.validUntil),
            );
            initializePolicy(db, e.id, version.record.version, usePolicy);
          }
          if (
            item.current.record.status === "deprecated" ||
            item.current.record.deprecated === true
          )
            deprecate(db, e.id);
          if (
            canonical(item.source.classification.categories) !==
            canonical(e.classification.categories)
          ) {
            const change = event(
              db,
              "context.recategorized",
              now,
              null,
              actor,
              {
                from: item.source.classification.categories,
                to: e.classification.categories,
                importedFrom: interpreted.sourceProvider,
              },
            );
            change.entryId = e.id;
            change.categories = [
              ...new Set([...change.data.from, ...change.data.to]),
            ];
            this.kernel.append(db, change);
          }
          if (item.current.record.status !== e.record.status) {
            const change = event(
              db,
              "context.expired",
              now,
              null,
              { role: "hcp-provider", id: metadata(db).provider_id },
              {
                version: e.record.version,
                previousStatus: e.record.status,
                status: item.current.record.status,
                validUntil: e.assertion.validUntil,
              },
            );
            change.entryId = e.id;
            change.categories = e.classification.categories;
            this.kernel.append(db, change);
          }
        }
        const graphChanges: any[] = [],
          provider = { role: "hcp-provider", id: metadata(db).provider_id };
        for (const item of [...interpreted.accepted].sort((a, b) =>
          a.entry.id.localeCompare(b.entry.id),
        ))
          conflicts.evaluateWrite(
            db,
            item.entry.id,
            undefined,
            now,
            provider,
            (change) => {
              if (change.eventType)
                this.appendConflict(db, change, now, provider);
              else graphChanges.push(change);
            },
          );
        const result = { outcomes: interpreted.outcomes, dryRun: false };
        const imported = event(db, "context.imported", now, null, actor, {
          ...result,
          association: {
            subjects,
            destination: interpreted.destination,
            assurance: "person-attested-for-this-bundle",
            digest: interpreted.digest,
          },
          graphChanges,
        });
        // Event-level union of accepted destination categories; outcomes retain
        // skipped/rejected IDs without claiming that those records were admitted.
        imported.categories = [
          ...new Set(
            interpreted.accepted.flatMap(
              (item) =>
                storedEntry(db, item.entry.id).classification.categories,
            ),
          ),
        ].sort();
        this.kernel.append(db, imported);
        db.prepare(
          "UPDATE management_reviews SET consumed=1,document=? WHERE id=?",
        ).run(JSON.stringify({ ...reviewed, result }), reviewId);
        original = true;
        until = Math.min(
          until,
          ...interpreted.accepted
            .filter(
              (a) =>
                ["active", "conflicted"].includes(a.current.record.status) &&
                a.current.assertion.validUntil != null,
            )
            .map((a) => Date.parse(a.current.assertion.validUntil)),
        );
        return result;
      },
      () => {
        if (this.kernel.now() >= authorityUntil)
          throw new AuthorityError("unauthenticated");
        if (this.kernel.now() >= until) denied();
      },
    );
    // Register only after durable return, privately bound to this request's authority.
    this.imports.set(result, { original, credential, reviewUntil, reviewId });
    return result;
  }
  releaseImport(result: object): boolean {
    const context = this.imports.get(result);
    this.imports.delete(result);
    if (!context) denied();
    try {
      return this.kernel.snapshot((db) => {
        const authorityUntil = this.management(db, context.credential);
        const retired =
          this.kernel.logicalRemoval &&
          !db
            .prepare(
              "SELECT 1 FROM management_reviews WHERE id=? AND consumed=1",
            )
            .get(context.reviewId);
        const now = this.kernel.now();
        if (now >= authorityUntil) throw new AuthorityError("unauthenticated");
        if (retired || (!context.original && now >= context.reviewUntil))
          denied();
        return true;
      });
    } catch (error) {
      // A known original commit survives loss of disclosure admission. A new
      // recovery request gets neither its representation nor that entitlement.
      if (!context.original) throw error;
      return false;
    }
  }
  private auditEvents(db: DatabaseSync): any[] {
    return db
      .prepare("SELECT event FROM audit_events ORDER BY sequence")
      .all()
      .map((row) => parse(row.event));
  }
  private noticeFacts(db: DatabaseSync): Map<string, NoticeFacts> {
    const notices = new Map<string, NoticeFacts>();
    for (const row of db
      .prepare("SELECT grant_id,state,deferred FROM revocation_outbox")
      .all()) {
      notices.set(String(row.grant_id), {
        notification: row.state as NoticeFacts["notification"],
        ...(row.deferred === "destination" || row.deferred === "signing"
          ? { deferred: row.deferred }
          : {}),
      });
    }
    for (const row of db
      .prepare(
        "SELECT json_extract(event,'$.grantId') id,acknowledged_at FROM audit_events WHERE acknowledged_at IS NOT NULL",
      )
      .all()) {
      notices.set(String(row.id), {
        notification: "delivered",
        acknowledgedAt: String(row.acknowledged_at),
      });
    }
    return notices;
  }
  disclosures(credential: string, input: any = {}): any {
    keys(input, ["client", "category", "from", "to"]);
    const filter = auditFilters(input);
    let until = Infinity;
    const result = this.kernel.read((db) => {
      until = this.management(db, credential);
      return disclosureSummary(
        this.auditEvents(db),
        filter,
        this.noticeFacts(db),
      );
    });
    if (this.kernel.now() >= until) throw new AuthorityError("unauthenticated");
    return result;
  }
  reportSharing(credential: string, input: any): void {
    keys(input, ["recipient", "refs", "purpose", "sharedAt"]);
    keys(input.recipient, ["domain", "name"]);
    if (
      !strings(input.refs) ||
      !uri(input.purpose) ||
      typeof input.recipient.name !== "string" ||
      !input.recipient.name.trim() ||
      input.recipient.name.length > 512 ||
      typeof input.recipient.domain !== "string" ||
      !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/i.test(
        input.recipient.domain,
      )
    )
      invalid();
    const sharedAt = dateTime(input.sharedAt);
    let until = Infinity;
    this.kernel.write(
      (db) => {
        const { grant, tokenUntil } = this.readAuthority(db, credential);
        until = Math.min(tokenUntil, grantExpiry(grant));
        const events = this.auditEvents(db),
          entries = input.refs.map((ref: string) => {
            const row = db
              .prepare(
                "SELECT entry_id FROM grant_refs WHERE grant_id=? AND ref=?",
              )
              .get(grant.grantId, ref);
            if (
              !row ||
              !events.some(
                (e) =>
                  e.grantId === grant.grantId &&
                  e.disclosed?.some((d: any) => d.entryId === row.entry_id),
              )
            )
              denied();
            return { id: row.entry_id };
          });
        const possibleCategories = [
          ...new Set(
            events
              .filter((e) => e.grantId === grant.grantId)
              .flatMap((e) =>
                (e.disclosed ?? [])
                  .filter((d: any) =>
                    entries.some((entry: any) => entry.id === d.entryId),
                  )
                  .flatMap((d: any) => d.categories ?? []),
              ),
          ),
        ].sort();
        this.kernel.append(
          db,
          event(
            db,
            "context.shared",
            this.kernel.now(),
            grant,
            { role: "context-client", id: grant.client.id },
            {
              recipient: input.recipient,
              entries,
              possibleCategories,
              purpose: input.purpose,
              sharedAt,
              permitted: false,
              report: "client-claimed",
            },
          ),
        );
      },
      () => {
        if (this.kernel.now() >= until) denied();
      },
    );
    // The prohibited report is durable. Throwing inside the transaction would erase it.
    denied();
  }
  audit(
    credential: string,
    options: any = {},
    view: "audit" | "grant-history" | `entry-history:${string}` = "audit",
  ): any {
    return this.auditPage(credential, options, view);
  }
  // The private dashboard needs the complete timeline in one response.
  // Project it here so raw records never leave the provider and public
  // audit pagination retains its own filters, associations and cursors.
  appActivity(credential: string) {
    if (!this.kernel.app) denied();
    return this.kernel.read((db) => {
      const until = this.management(db, credential);
      const timeline = projectAppActivity(
        this.configuration.clients,
        this.auditEvents(db),
      );
      // Losing the owned path during projection must close this activation
      // even if the original file reappears before the next request.
      this.assertServing();
      if (this.kernel.now() >= until)
        throw new AuthorityError("unauthenticated");
      return timeline;
    });
  }
  activity(credential: string, options: any = {}): any {
    return this.auditPage(credential, options, "activity");
  }
  private auditPage(credential: string, options: any, view: string): any {
    const activity = view === "activity";
    keys(options, [
      "limit",
      "cursor",
      "grantId",
      "entryId",
      "client",
      "category",
      "eventType",
      "from",
      "to",
      "eventId",
    ]);
    const { limit = 50, cursor: cursorToken, ...rawFilter } = options;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) invalid();
    const supplied = auditFilters(rawFilter);
    let until = Infinity;
    const result = this.kernel.write(
      (db) => {
        until = this.management(db, credential);
        let after = 0,
          maximum = Number(
            db
              .prepare("SELECT coalesce(max(sequence),0) n FROM audit_events")
              .get().n,
          ),
          filter = supplied;
        // Both the management bearer and rotated browser sessions represent
        // the one synthetic subject acting through the same management client.
        const meta = metadata(db);
        const caller = hash(
          canonical({
            provider: meta.provider_id,
            subject: meta.subject_id,
            principal: meta.subject_id,
            client: "urn:context-router:synthetic-management",
          }),
        );
        let traversal = random();
        if (cursorToken !== undefined) {
          if (
            typeof cursorToken !== "string" ||
            !/^[A-Za-z0-9_-]{43}$/.test(cursorToken)
          )
            invalid();
          const row = db
            .prepare(
              "SELECT * FROM audit_cursors WHERE id_hash=? AND expires_at>?",
            )
            .get(hash(cursorToken), this.kernel.now());
          if (!row) invalid();
          const cursor = parse(row.document);
          if (cursor.caller !== caller) denied();
          if (
            cursor.view !== view ||
            canonical(cursor.filter) !== canonical(supplied)
          )
            invalid();
          ({ after, maximum, filter, traversal } = cursor);
        }
        const snapshot = db
          .prepare(
            "SELECT sequence,event FROM audit_events WHERE sequence<=? ORDER BY sequence",
          )
          .all(maximum)
          .map((row) => ({
            sequence: Number(row.sequence),
            event: parse(row.event),
          }));
        const events = snapshot.map((r) => r.event),
          grants = grantFacts(events),
          associations = auditAssociations(events, activity);
        const rows = snapshot
          .filter(
            (r) =>
              r.sequence > after &&
              matchesAudit(
                r.event,
                filter,
                grants,
                associations.get(r.event.eventId),
                activity,
              ),
          )
          .slice(0, limit + 1);
        let nextCursor: string | null = null;
        if (rows.length > limit) {
          rows.pop();
          // Reuse a live page within this traversal. A different limit can
          // reach the same position after its old continuation has expired.
          const now = this.kernel.now();
          db.prepare("DELETE FROM audit_cursors WHERE expires_at<=?").run(now);
          const after = rows.at(-1)!.sequence;
          const prior = db
            .prepare(
              "SELECT document FROM audit_cursors WHERE json_extract(document,'$.traversal')=? AND json_extract(document,'$.after')=?",
            )
            .get(traversal, after);
          const continuation = JSON.stringify({
            nonce: prior ? parse(prior.document).nonce : random(),
            after,
            maximum,
            filter,
            view,
            caller,
            traversal,
          });
          nextCursor = createHmac(
            "sha256",
            parse(settings(db).secrets).cursorKey,
          )
            .update(continuation)
            .digest("base64url");
          db.prepare(
            "INSERT INTO audit_cursors VALUES(?,?,?) ON CONFLICT(id_hash) DO UPDATE SET expires_at=excluded.expires_at",
          ).run(hash(nextCursor), now + 600_000, continuation);
        }
        return {
          events: rows.map((r) => r.event),
          nextCursor,
          ...(activity
            ? {
                filters: filter,
                associations: rows.map((r) =>
                  associations.get(r.event.eventId),
                ),
              }
            : {}),
        };
      },
      () => {
        if (this.kernel.now() >= until)
          throw new AuthorityError("unauthenticated");
      },
    );
    if (this.kernel.now() >= until) throw new AuthorityError("unauthenticated");
    return result;
  }
  copyStatus(credential: string) {
    return this.kernel.read((db) => {
      this.management(db, credential);
      const notices = this.noticeFacts(db);
      const summaries = new Map<
        string,
        {
          deadline: string | null;
          notification: string;
          deferred?: NoticeFacts["deferred"];
        }
      >();
      for (const row of db
        .prepare(
          `SELECT json_extract(a.event,'$.grantId') grant_id, max(json_extract(d.value,'$.useUntil')) deadline
        FROM audit_events a,json_each(a.event,'$.disclosed') d
        WHERE json_extract(a.event,'$.eventType') IN ('context.read','context.created','context.revised')
        GROUP BY grant_id`,
        )
        .all()) {
        const id = String(row.grant_id),
          notice = notices.get(id);
        summaries.set(id, {
          deadline: copyDeadline(String(row.deadline), notice?.acknowledgedAt),
          notification: notice?.notification ?? "none",
          deferred: notice?.deferred,
        });
      }
      return summaries;
    });
  }
  lastPossibleCopyUseUntil(credential: string, grantId: string): string | null {
    return this.copyStatus(credential).get(grantId)?.deadline ?? null;
  }
}
