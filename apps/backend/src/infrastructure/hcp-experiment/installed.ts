/** In-memory controls owned by one installed generation. No wire option enables this mode. */
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { denied } from "./policy";
import type { AuthorizationRepository } from "./authority";

// Pin immutable records at the approved bootstrap, including all private fields,
// historical versions, entry memberships, policy tokens and client identities.
// Mutable grants, protocol objects, cursors, audit and leases remain provider-owned.
export function fixturePin(db: DatabaseSync): string {
  const tables = [
    "store_metadata",
    "fixture_bootstrap",
    "entries",
    "entry_versions",
    "version_policies",
    "retained_deprecations",
    "confirmations",
    "relations",
    "quarantine_reasons",
    "client_subjects",
  ];
  const rows = tables.map((table) =>
    db.prepare("SELECT * FROM " + table + " ORDER BY rowid").all(),
  );
  if (rows[2].length !== 2 || rows[3].length !== 2 || rows[4].length !== 2)
    denied();
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

type Admission = (
  credential: string,
  name?: string,
  args?: unknown,
) => () => void;
export class InstalledSession {
  constructor(
    readonly inventory: string,
    readonly expires: number,
  ) {}
  private expected?: URL;
  private started = false;
  private closed = false;
  private deadline = 0;
  private stepEnd = Infinity;
  private interaction?: string;
  private resumes = new Set<string>();
  private admission?: Admission;
  guardReads(admission: Admission) {
    if (this.admission) denied();
    this.admission = admission;
  }
  admitRead(token: string, name?: string, args?: unknown) {
    return this.admission?.(token, name, args);
  }
  issuance(grant: string, exchange: boolean) {
    this.pending();
    if (
      !this.approved ||
      grant !== this.approved.grantId ||
      this.exchanging !== exchange
    )
      denied();
  }
  private exchanging = false;
  private authority?: AuthorizationRepository;
  private credential = "";
  approved?: any;
  revoked?: string;
  onRevoke?: () => void;
  attach(authority: AuthorizationRepository, human: string) {
    if (this.authority) denied();
    this.authority = authority;
    this.credential = human;
    authority.bindInstalled(this);
  }
  verify(db: DatabaseSync) {
    if (Date.now() >= this.expires || fixturePin(db) !== this.inventory)
      denied();
  }
  begin(url: string) {
    if (
      this.expected ||
      this.closed ||
      !this.authority ||
      this.authority.listGrants(this.credential).length
    )
      denied();
    this.expected = new URL(url);
    this.deadline = Date.now() + 21 * 60_000;
  }
  pending(uid?: string) {
    if (
      !this.started ||
      this.closed ||
      Date.now() >= Math.min(this.deadline, this.stepEnd, this.expires) ||
      (uid !== undefined && this.interaction !== uid)
    )
      denied();
  }
  waiting() {
    return (
      !this.closed &&
      Date.now() < Math.min(this.expires, this.stepEnd, this.deadline)
    );
  }
  isLogin(uid: string) {
    try {
      this.pending(uid);
      return true;
    } catch {
      return false;
    }
  }
  cancel() {
    this.closed = true;
  }
  allow(method: string, raw: string, url: URL) {
    if (raw !== url.pathname + url.search || Date.now() >= this.expires)
      denied();
    const route = url.pathname;
    if (method === "GET") {
      if (route === "/auth") {
        if (
          this.started ||
          this.closed ||
          this.expected?.href !== url.href ||
          Date.now() >= this.deadline
        )
          denied();
        this.started = true;
        return;
      }
      if (route.startsWith("/auth/")) {
        const uid = route.slice(6);
        this.pending(uid);
        if (this.resumes.has(uid)) denied();
        this.resumes.add(uid);
        return;
      }
      if (
        [
          "/.well-known/oauth-authorization-server",
          "/.well-known/oauth-protected-resource",
          "/jwks",
          "/experiment/capabilities",
          "/manage",
          "/manage/entries",
          "/manage/policy",
          "/manage/audit",
          "/manage/disclosures",
          "/v2/grants",
          "/v2/audit",
        ].includes(route) ||
        /^\/v2\/entries\/[^/]+$/.test(route)
      )
        return;
    }
    if (method === "POST") {
      if (route === "/token") {
        this.pending();
        if (!this.approved || this.exchanging) denied();
        this.exchanging = true;
        return;
      }
      if (
        [
          "/manage/login",
          "/manage/revoke",
          "/manage/policy",
          "/v2/entries/query",
        ].includes(route)
      )
        return;
    }
    if (
      method === "DELETE" &&
      /^\/v2\/grants\/urn:uuid:[a-f0-9-]+$/.test(decodeURI(route))
    )
      return;
    if (
      (method === "POST" || method === "GET") &&
      route.startsWith("/interaction/")
    ) {
      this.pending();
      if (route.endsWith("/persist")) denied();
      return;
    }
    denied();
  }
  review(expiry: string) {
    this.stepEnd = Math.min(this.stepEnd, Date.parse(expiry));
  }
  bind(uid: string, state: string, until: number) {
    this.pending();
    if (
      this.approved ||
      state !== this.expected?.searchParams.get("state") ||
      (this.interaction &&
        this.interaction !== uid &&
        !this.resumes.has(this.interaction))
    )
      denied();
    if (!Number.isFinite(until) || until <= Date.now()) denied();
    if (this.interaction !== uid) this.stepEnd = until;
    this.interaction = uid;
  }
  current(token: string) {
    if (!this.approved || this.closed || !this.authority) denied();
    return this.authority.installedCurrent(token, this.approved.grantId);
  }
  manualRevoke(grantId: string) {
    if (
      this.approved?.grantId === grantId &&
      this.authority
        ?.listGrants(this.credential, "revoked")
        .some((g) => g.grantId === grantId)
    ) {
      this.revoked = grantId;
      this.onRevoke?.();
    }
  }
}
