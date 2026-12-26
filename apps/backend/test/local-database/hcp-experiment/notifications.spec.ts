import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  generateKeyPairSync,
  randomBytes,
  createPublicKey,
  verify,
} from "node:crypto";
import { SyntheticExperiment } from "../../../src/infrastructure/hcp-experiment/store";
import {
  ACCESS_TYPE,
  PURPOSES,
} from "../../../src/infrastructure/hcp-experiment/policy";
const config = {
  issuer: "https://as.hcp.test:4443",
  resource: "https://as.hcp.test:4443",
  clients: ["a", "b"].map((id) => ({
    id,
    name: id,
    operator: { id: `https://example.test/${id}`, name: id },
    redirectUri: `https://client-${id}.hcp.test:4444/callback`,
    ...(id === "a"
      ? {
          notificationEndpoint: "https://client-a.hcp.test:4444/revocations",
          legalRetention: {
            record: "Synthetic chart",
            obligation: "Synthetic obligation",
            period: "7 years",
          },
        }
      : {}),
  })),
};
describe("C5 durable revocation outbox", () => {
  let sandbox: string,
    store: SyntheticExperiment,
    a: any,
    human: string,
    now: number,
    clockAtCommit: number | undefined;
  const paths = () => ({ sandbox, root: path.join(sandbox, "experiment") });
  beforeEach(() => {
    sandbox = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "hcp-c5-notify-")),
    );
    fs.chmodSync(sandbox, 0o700);
    now = Date.parse("2026-11-15T12:00:00Z");
    human = randomBytes(32).toString("base64url");
    clockAtCommit = undefined;
    store = SyntheticExperiment.create(paths(), {
      clock: () => now,
      pendingApproval: true,
      fault: (point) => {
        if (point === "before-commit" && clockAtCommit !== undefined) {
          now = clockAtCommit;
          clockAtCommit = undefined;
        }
      },
    });
  });
  function register(registration = config) {
    a = store.authorization(registration, human);
    const review = a.reviewBootstrap(human);
    a.approveBootstrap(human, review.reviewId, review.digest);
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    a.protocolSecrets(() => ({
      jwks: {
        keys: [
          {
            ...privateKey.export({ format: "jwk" }),
            kid: "fixture-key",
            alg: "RS256",
            use: "sig",
          },
        ],
      },
    }));
  }
  afterEach(() => {
    store.close();
    fs.rmSync(sandbox, { recursive: true });
  });
  function grant(clientId = "a", disclose = true) {
    const r = a.review(
      human,
      {
        interactionId: randomBytes(12).toString("hex"),
        clientId,
        resource: config.resource,
        access: [
          {
            type: ACCESS_TYPE,
            actions: ["read"],
            categories: ["general_preferences"],
            purposes: [PURPOSES[0]],
          },
        ],
      },
      {},
      "browser",
    );
    const g = a.approve(
        human,
        r.reviewId,
        r.csrf,
        "browser",
        "synthetic-test-driver",
      ),
      token = randomBytes(24).toString("base64url");
    a.protocolUpsert(
      "AccessToken",
      token,
      {
        jti: token,
        kind: "AccessToken",
        clientId,
        accountId: a.accountId(),
        grantId: g.grantId,
        rar: g.access,
        scope: g.scopes.join(" "),
        aud: config.resource,
        exp: now / 1000 + 3600,
      },
      3600,
    );
    if (disclose)
      a.releaseRead(
        a.prepareRead(token, "query", {
          query: "written notes",
          purpose: PURPOSES[0].code,
        }),
        () => {},
      );
    return { ...g, token };
  }
  const payloadOf = (s: string) =>
    JSON.parse(Buffer.from(s.split(".")[1], "base64url").toString());
  it("revokes immediately and signs each retry with the original event and fresh iat", () => {
    register();
    const g = grant();
    a.revoke(human, g.grantId);
    a.revoke(human, g.grantId);
    expect(() => a.ownGrant(g.grantId, "a")).toThrow();
    const first = a.prepareNotification();
    expect(first.grantId).toBe(g.grantId);
    const [header, payload, signature] = first.token.split(".");
    const material = a.protocolSecrets(() => {
      throw new Error("existing signing key required");
    });
    expect(
      verify(
        "RSA-SHA256",
        Buffer.from(`${header}.${payload}`),
        createPublicKey({ key: material.jwks.keys[0], format: "jwk" }),
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
    expect(
      JSON.parse(Buffer.from(payload, "base64url").toString()),
    ).toMatchObject({
      iss: config.issuer,
      aud: "a",
      events: {
        "https://hcp.example/spec/events/grant-revoked": { grantId: g.grantId },
      },
    });
    a.finishNotification(g.grantId, 503);
    expect(a.prepareNotification()).toBeUndefined();
    now += 48 * 3600_000;
    store.close();
    store = SyntheticExperiment.open(paths(), { clock: () => now });
    a = store.authorization(config, human);
    const retry = a.prepareNotification();
    expect(retry.token).not.toBe(first.token);
    expect(payloadOf(retry.token)).toEqual({
      ...payloadOf(first.token),
      iat: now / 1000,
    });
    const [h, p, s] = retry.token.split(".");
    expect(
      verify(
        "RSA-SHA256",
        Buffer.from(h + "." + p),
        createPublicKey({ key: material.jwks.keys[0], format: "jwk" }),
        Buffer.from(s, "base64url"),
      ),
    ).toBe(true);
    a.finishNotification(g.grantId, 202);
    const events = store
      .inspectAudit()
      .filter((e) => e.eventType === "revocation.notified");
    expect(events).toHaveLength(1);
    expect(events[0].data).toMatchObject({ outcome: "delivered", attempts: 2 });
    expect(a.prepareNotification()).toBeUndefined();
  });
  it("uses actual attempts after outages, waits 5/10/20/40 minutes and abandons after five attempts", () => {
    register();
    const g = grant();
    a.revoke(human, g.grantId);
    now += 2 * 86400_000;
    const initial = a.prepareNotification().token;
    for (const delay of [5, 10, 20, 40]) {
      expect(payloadOf(a.prepareNotification().token)).toEqual({
        ...payloadOf(initial),
        iat: now / 1000,
      });
      a.finishNotification(g.grantId, 0);
      expect(a.prepareNotification()).toBeUndefined();
      now += delay * 60_000 - 1;
      expect(a.prepareNotification()).toBeUndefined();
      now++;
    }
    expect(payloadOf(a.prepareNotification().token)).toEqual({
      ...payloadOf(initial),
      iat: now / 1000,
    });
    a.finishNotification(g.grantId, 503);
    expect(
      store.inspectAudit().find((e) => e.eventType === "revocation.notified")!
        .data,
    ).toMatchObject({ outcome: "abandoned", attempts: 5 });
  });
  it("isolates A1, A2 and B and retains the observed 202 cutoff across a late outcome commit", () => {
    register();
    const first = grant();
    const origin = now;
    now += 1000;
    const second = grant();
    const other = grant("b");
    a.revoke(human, first.grantId);
    const job = a.prepareNotification();
    const rev = store
      .inspectAudit()
      .find(
        (e) => e.grantId === first.grantId && e.eventType === "grant.revoked",
      )!;
    expect(
      payloadOf(job.token).events[
        "https://hcp.example/spec/events/grant-revoked"
      ].revokedAt,
    ).toBe(rev.timestamp);
    const clients = () => a.disclosures(human).clients;
    expect(clients().find((c) => c.client.id === "a").grants).toEqual([
      { grantId: first.grantId, status: "revoked", notification: "pending" },
      { grantId: second.grantId, status: "active", notification: "none" },
    ]);
    const observed = now + 2000;
    now += 4000000;
    a.finishNotification(first.grantId, 202, undefined, observed);
    a.finishNotification(first.grantId, 400);
    store.close();
    store = SyntheticExperiment.open(paths(), { clock: () => now });
    a = store.authorization(config, human);
    const cutoff = new Date(observed).toISOString();
    expect(a.lastPossibleCopyUseUntil(human, first.grantId)).toBe(cutoff);
    expect(
      a.disclosures(human, { to: new Date(origin).toISOString() }).clients[0]
        .usableUntil,
    ).toBe(cutoff);
    for (const g of [second, other])
      expect(a.lastPossibleCopyUseUntil(human, g.grantId)).toBe(
        new Date(origin + 1000 + 3600000).toISOString(),
      );
    expect(clients().find((c) => c.client.id === "a").usableUntil).toBe(
      new Date(origin + 1000 + 3600000).toISOString(),
    );
    const outcomes = store
      .inspectAudit()
      .filter((e) => e.eventType === "revocation.notified");
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].timestamp).toBe(new Date(now).toISOString());
    expect(outcomes[0].data).not.toHaveProperty("deliveredAt");
  });
  it("skips a mismatched registered destination with zero attempts and still serves another job", () => {
    const dual = structuredClone(config);
    dual.clients[1].notificationEndpoint = dual.clients[1].redirectUri.replace(
      "/callback",
      "/revocations",
    );
    register(dual);
    const first = grant();
    a.revoke(human, first.grantId);
    now += 1000;
    const second = grant("b");
    a.revoke(human, second.grantId);
    store.close();
    const db = new (require("node:sqlite").DatabaseSync)(
      path.join(paths().root, "entries.sqlite"),
    );
    try {
      const row = db
        .prepare("SELECT * FROM revocation_outbox WHERE grant_id=?")
        .get(first.grantId);
      row.endpoint = dual.clients[1].notificationEndpoint;
      db.prepare(
        "INSERT OR REPLACE INTO revocation_outbox VALUES(" +
          Object.keys(row)
            .map(() => "?")
            .join(",") +
          ")",
      ).run(...Object.values(row));
    } finally {
      db.close();
    }
    store = SyntheticExperiment.open(paths(), { clock: () => now });
    a = store.authorization(dual, human);
    const job = a.prepareNotification();
    expect(job.grantId).toBe(second.grantId);
    expect(job.clientId).toBe("b");
    expect(job.endpoint).toBe(dual.clients[1].notificationEndpoint);
    expect(a.copyStatus(human).get(first.grantId).deferred).toBe("destination");
    a.finishNotification(second.grantId, 202);
    expect(a.prepareNotification()).toBeUndefined();
    const check = new (require("node:sqlite").DatabaseSync)(
      path.join(paths().root, "entries.sqlite"),
      { readOnly: true },
    );
    try {
      expect(
        check
          .prepare("SELECT attempts FROM revocation_outbox WHERE grant_id=?")
          .get(first.grantId).attempts,
      ).toBe(0);
    } finally {
      check.close();
    }
  });
  it("does not notify without endpoint/copies, on self-relinquishment or expiry including repeated management revocation", () => {
    register();
    const empty = grant("a", false),
      noEndpoint = grant("b"),
      self = grant(),
      expired = grant();
    a.revoke(human, empty.grantId);
    a.revoke(human, noEndpoint.grantId);
    a.relinquish(self.token, self.grantId);
    now = Date.parse(expired.expiresAt);
    a.listGrants(human, "all");
    expect(a.prepareNotification()).toBeUndefined();
    a.revoke(human, expired.grantId);
    a.revoke(human, expired.grantId);
    expect(a.prepareNotification()).toBeUndefined();
    expect(a.listGrants(human, "expired").map((g) => g.grantId)).toEqual([
      expired.grantId,
    ]);
    expect(
      store
        .inspectAudit()
        .filter(
          (e) =>
            e.grantId === expired.grantId && e.eventType === "grant.revoked",
        ),
    ).toHaveLength(0);
  });
  it("preserves an active grant's terminal receiver error", () => {
    register();
    const g = grant();
    a.revoke(human, g.grantId);
    expect(a.prepareNotification().grantId).toBe(g.grantId);
    a.finishNotification(g.grantId, 400, "invalid_key");
    expect(
      store.inspectAudit().find((e) => e.eventType === "revocation.notified")!
        .data.error,
    ).toBe("invalid_key");
  });
  it("lets expiry win at commit without queuing a notice", () => {
    register();
    const g = grant();
    clockAtCommit = Date.parse(g.expiresAt);
    a.revoke(human, g.grantId);
    expect(a.listGrants(human, "expired")).toHaveLength(1);
    expect(a.prepareNotification()).toBeUndefined();
    expect(
      store
        .inspectAudit()
        .filter(
          (e) => e.grantId === g.grantId && e.eventType === "grant.revoked",
        ),
    ).toEqual([]);
  });
  it("does not commit human revocation or its outbox after session expiry before commit", () => {
    register();
    const g = grant(),
      begun = a.beginBrowserSession(),
      session = a.loginBrowser(begun.token, begun.csrf, human);
    clockAtCommit = now + 12 * 3600_000;
    expect(() => a.revoke(session.token, g.grantId)).toThrow();
    const observer = new (require("node:sqlite").DatabaseSync)(
      path.join(paths().root, "entries.sqlite"),
      { readOnly: true },
    );
    try {
      expect(
        observer.prepare("SELECT status FROM grants WHERE id=?").get(g.grantId)
          .status,
      ).toBe("expired");
      expect(
        observer
          .prepare(
            "SELECT count(*) n FROM audit_events WHERE json_extract(event,'$.eventType')='grant.expired' AND json_extract(event,'$.grantId')=?",
          )
          .get(g.grantId).n,
      ).toBe(1);
    } finally {
      observer.close();
    }
    expect(
      store
        .inspectAudit()
        .filter(
          (e) => e.grantId === g.grantId && e.eventType === "grant.revoked",
        ),
    ).toEqual([]);
    expect(a.prepareNotification()).toBeUndefined();
  });
  it("keeps local revocation usable when signing fails and defers without charging an attempt", () => {
    register();
    const g = grant();
    a.revoke(human, g.grantId);
    const signing = jest
      .spyOn(require("node:crypto"), "sign")
      .mockImplementationOnce(() => {
        throw new Error("synthetic signing failure");
      });
    try {
      expect(() => a.prepareNotification()).toThrow(
        "synthetic signing failure",
      );
    } finally {
      signing.mockRestore();
    }
    expect(
      a.listGrants(human, "all").find((g2) => g2.grantId === g.grantId).status,
    ).toBe("revoked");
    expect(a.prepareNotification()).toBeUndefined();
    store.close();
    store = SyntheticExperiment.open(paths(), { clock: () => now });
    a = store.authorization(config, human);
    const summary = () => a.copyStatus(human).get(g.grantId);
    expect(summary()).toMatchObject({
      deferred: "signing",
      notification: "pending",
    });
    const {
      grantList,
    } = require("../../../src/infrastructure/hcp-experiment/management-presentation");
    const page = grantList(
      a.listGrants(human, "all"),
      a.copyStatus(human),
      { events: [] },
      g.grantId,
      "csrf",
      "all",
    );
    expect(page).toContain("Pending. Signing failed locally.");
    expect(page).not.toContain("synthetic signing failure");
    now += 60000;
    expect(a.prepareNotification().grantId).toBe(g.grantId);
    a.finishNotification(g.grantId, 202);
    expect(summary().deferred).toBeUndefined();
    expect(
      store.inspectAudit().find((e) => e.eventType === "revocation.notified")!
        .data.attempts,
    ).toBe(1);
  });
  it.each([
    "https://outside.example/revocations",
    "http://client-a.hcp.test:4444/revocations",
    "https://client-a.hcp.test:4444/other",
    "https://client-a.hcp.test:4445/revocations",
  ])("rejects non-fixture notification endpoint %s", (endpoint) => {
    expect(() =>
      store.authorization(
        {
          ...config,
          clients: config.clients.map((c) =>
            c.id === "a" ? { ...c, notificationEndpoint: endpoint } : c,
          ),
        },
        human,
      ),
    ).toThrow();
  });
});
