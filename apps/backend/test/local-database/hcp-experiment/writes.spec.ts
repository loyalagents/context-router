import { initializePolicy } from "../../../src/infrastructure/hcp-experiment/use-policy";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { spawnSync } from "node:child_process";
import {
  resetSyntheticStore,
  SyntheticExperiment,
} from "../../../src/infrastructure/hcp-experiment/store";
import {
  ACCESS_TYPE,
  PURPOSES,
  AuthorityError,
} from "../../../src/infrastructure/hcp-experiment/policy";
import { project } from "../../../src/infrastructure/hcp-experiment/disclosure";

const start = Date.parse("2026-11-13T12:00:00Z");
const config = {
  issuer: "https://as.hcp.test:4443",
  resource: "https://as.hcp.test:4443",
  copyLifetimeMs: 1000,
  clients: ["a", "b"].map((id) => ({
    id,
    name: `Synthetic ${id}`,
    operator: {
      id: `https://example.test/operator/${id}`,
      name: `Synthetic operator ${id}`,
    },
    redirectUri: `https://client-${id}.hcp.test:4444/callback`,
  })),
};
const detail = (actions = ["read", "write"], extra = {}) => ({
  type: ACCESS_TYPE,
  actions,
  categories: ["general_preferences"],
  purposes: [PURPOSES[0]],
  ...extra,
});

describe("C4 durable person writes and original completion", () => {
  let sandbox: string, store: SyntheticExperiment, authority: any;
  let now: number,
    human: string,
    failAt: string | undefined,
    clockAtCommit: number | undefined,
    clockAtBeforeCommit: number | undefined,
    clockBeforeCommit: number | undefined;
  const paths = () => ({ sandbox, root: path.join(sandbox, "experiment") });
  const options = () => ({
    clock: () => now,
    pendingApproval: true,
    fault: (point: string) => {
      if (point === failAt) throw new Error("synthetic failure");
      if (point === "before-commit" && clockAtBeforeCommit !== undefined) {
        now = clockAtBeforeCommit;
        clockAtBeforeCommit = undefined;
      }
      if (
        point === "before-authorized-commit" &&
        clockBeforeCommit !== undefined
      ) {
        now = clockBeforeCommit;
        clockBeforeCommit = undefined;
      }
      if (point === "after-data-commit" && clockAtCommit !== undefined) {
        now = clockAtCommit;
        clockAtCommit = undefined;
      }
    },
  });
  beforeEach(() => {
    sandbox = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "hcp-c4-write-")),
    );
    fs.chmodSync(sandbox, 0o700);
    now = start;
    failAt = undefined;
    clockAtCommit = undefined;
    clockAtBeforeCommit = undefined;
    clockBeforeCommit = undefined;
    human = randomBytes(32).toString("base64url");
    store = SyntheticExperiment.create(paths(), options());
    authority = store.authorization(config, human);
    const r = authority.reviewBootstrap(human);
    authority.approveBootstrap(human, r.reviewId, r.digest);
  });
  afterEach(() => {
    store.close();
    fs.rmSync(sandbox, { recursive: true });
  });
  function reopen() {
    store.close();
    store = SyntheticExperiment.open(paths(), options());
    authority = store.authorization(config, human);
  }
  function tokenFor(grant: any, seconds = 3600) {
    const token = randomBytes(32).toString("base64url");
    authority.protocolUpsert(
      "AccessToken",
      token,
      {
        kind: "AccessToken",
        jti: token,
        clientId: grant.client.id,
        accountId: authority.accountId(),
        grantId: grant.grantId,
        rar: authority.ownGrant(grant.grantId, grant.client.id).grant.access,
        scope: grant.scopes.join(" "),
        aud: config.resource,
        exp: Math.floor(now / 1000) + seconds,
      },
      seconds,
    );
    return token;
  }
  function issue(clientId = "a", access = [detail()], durationSeconds = 14400) {
    const r = authority.review(
      human,
      {
        interactionId: randomBytes(16).toString("hex"),
        clientId,
        resource: config.resource,
        access,
      },
      { durationSeconds },
      "browser",
    );
    const grant = authority.approve(
      human,
      r.reviewId,
      r.csrf,
      "browser",
      "synthetic-test-driver",
    );
    return { grant, token: tokenFor(grant, Math.min(durationSeconds, 3600)) };
  }
  const input = (grant: any, extra = {}) => ({
    purpose:
      grant.access?.find((d: any) => d.actions.includes("write"))?.purposes[0]
        .code ?? PURPOSES[0].code,
    schema: "https://hcp.example/spec/entry/2.0-draft-4",
    subject: grant.subject,
    content: {
      profile: "https://hcp.example/spec/profiles/general-context/2.0",
      value: "private C4 statement",
    },
    classification: { categories: ["general_preferences"] },
    assertion: { declarationType: "person-declared" },
    record: { provenance: { source: "person-input" } },
    ...extra,
  });
  it("Draft 4 separates edits from use, and never resurrects a narrowed response", () => {
    const { grant, token } = issue();
    const body = {
      ...input(grant),
      narrowPurposes: PURPOSES.map((p) => p.code),
    };
    const created = release(commit(token, body, "create-limited"));
    const id = store
      .inspectAudit()
      .find(
        (e) => e.grantId === grant.grantId && e.eventType === "context.created",
      )!.entryId;
    expect(created.body).not.toHaveProperty("usePolicy");
    expect(created.body.classification.permittedPurposes).toEqual(
      body.narrowPurposes,
    );
    const queued = commit(token, body, "create-limited");
    const revise = {
      purpose: body.purpose,
      expectedVersion: 1,
      reason: "Correct",
      content: { ...body.content, value: "updated" },
      record: body.record,
      narrowPurposes: [],
    };
    const completed = release(
      commit(token, revise, "correct", "revise", created.body.ref),
    );
    expect(completed).toMatchObject({
      status: 200,
      body: { outcome: "committed", representation: "not-included" },
    });
    expect(
      store.inspectEntry(id, 1)!.usePolicy.rules.principal.permittedPurposes,
    ).toEqual(body.narrowPurposes);
    expect(
      store.inspectEntry(id)!.usePolicy.rules.principal.permittedPurposes,
    ).toEqual([]);
    expect(store.inspectEntry(id)!).not.toHaveProperty("narrowPurposes");
    expect(() => release(queued)).toThrow(AuthorityError);
    expect(
      release(commit(token, revise, "correct", "revise", created.body.ref)),
    ).toEqual(completed);
    const withdrawal = { purpose: body.purpose, reason: "Withdraw" };
    const withdrawn = release(
      commit(token, withdrawal, "withdraw", "withdraw", created.body.ref),
    );
    expect(withdrawn.body.outcome).toBe("committed");
    reopen();
    expect(
      release(
        commit(token, withdrawal, "withdraw", "withdraw", created.body.ref),
      ),
    ).toEqual(withdrawn);
    expect(store.inspectEntry(id)!.record.status).toBe("deleted");
    expect(
      store
        .inspectAudit()
        .filter((e) => e.entryId === id && e.eventType === "context.revised"),
    ).toHaveLength(1);
  });
  it("Draft 4 edits only the selected principal rule with durable ABA and latest-version guards", () => {
    const e = store.inspectEntries().find((e) => e.record.version === 2)!;
    const before = store.inspectEntry(e.id, 1)!;
    const read = () => authority.principalRule(human, e.id, 1);
    const change = (view: any, permittedPurposes: string[] | null) =>
      authority.editPrincipalRule(human, e.id, {
        version: 1,
        rule: "principal",
        expectedVersion: view.latestVersion,
        expectedRuleToken: view.ruleToken,
        permittedPurposes,
      });
    const original = read();
    expect(Object.keys(original).sort()).toEqual([
      "latestVersion",
      "rule",
      "ruleToken",
      "version",
    ]);
    const absent = change(original, null);
    expect(absent.rule).toBeNull();
    const denied = change(absent, []);
    expect(denied.rule).toEqual({ permittedPurposes: [] });
    expect(change(denied, null).ruleToken).not.toEqual(absent.ruleToken);
    reopen();
    expect(() => change(absent, [])).toThrow(/version-conflict/);
    expect(() => change({ ...read(), latestVersion: 1 }, [])).toThrow(
      /version-conflict/,
    );
    expect(store.inspectEntry(e.id)).toEqual(e);
    expect(store.inspectEntry(e.id, 1)).toEqual({
      ...before,
      usePolicy: { rules: {} },
    });
    expect(
      store
        .inspectAudit()
        .filter((e) => e.eventType === "context.restricted")
        .at(-1)!.data,
    ).toMatchObject({ version: 1, rule: "principal", from: [], to: null });
  });
  it("Draft 4 rejects closed policy and retired write inputs, preserving domain data", () => {
    const { grant, token } = issue();
    const base = input(grant);
    const domain = {
      ...base.content,
      value: { permittedPurposes: null, usePolicy: { private: true } },
    };
    for (const extra of [
      { schema: "https://hcp.example/spec/entry/2.0" },
      { usePolicy: { rules: {} } },
      { narrowPurposes: null },
      { narrowPurposes: [base.purpose, base.purpose] },
      { assertion: { ...base.assertion, permittedPurposes: null } },
      { record: { ...base.record, deprecated: false } },
      { issuerPurposes: [] },
    ])
      expect(() => commit(token, input(grant, extra))).toThrow(
        new AuthorityError("invalid"),
      );
    expect(
      release(commit(token, input(grant, { content: domain }))).body.content,
    ).toEqual(domain);
  });
  it("Draft 4 intersects every replacement target at commit and retains masked deprecation", () => {
    const { grant, token } = issue();
    const targets = [...PURPOSES].map((p, i) => {
      const body = input(grant, {
        content: { ...input(grant).content, value: "target" + i },
        narrowPurposes: [p.code],
      });
      release(commit(token, body));
      return store
        .inspectEntries()
        .find((e) => e.content.value === "target" + i)!;
    });
    const replacement = input(
      { subject: { id: authority.accountId() } },
      {
        record: {
          provenance: { source: "person-input" },
          relationships: targets.map((t) => ({
            type: "supersedes",
            target: t.id,
          })),
        },
      },
    );
    const review = authority.reviewPersonWrite(
      human,
      "create",
      replacement,
      undefined,
      "browser",
    );
    const result = release(
      authority.commitReviewedPersonWrite(
        human,
        review.reviewId,
        review.csrf,
        "browser",
        "replace",
      ),
    );
    expect(result.body.usePolicy.rules.principal.permittedPurposes).toEqual([]);
    const audit = store
      .inspectAudit()
      .find(
        (e) =>
          e.entryId === result.body.id && e.eventType === "context.created",
      )!;
    expect(audit.data.supersedes).toEqual(targets.map((t) => t.id));
    expect(audit.data.usePolicy).toEqual(result.body.usePolicy);
    for (const target of targets) {
      expect(store.inspectEntry(target.id)!.record.status).toBe("deprecated");
      expect(
        authority.confirmEntry(human, target.id, {
          expectedVersion: 1,
          disposition: "confirmed",
        }).record.status,
      ).toBe("deprecated");
    }
    reopen();
    expect(store.inspectEntry(targets[0].id)!.record.status).toBe("deprecated");
  });
  it("permanently retires a reviewed replacement receipt after a peer loses category coverage", () => {
    const { grant, token } = issue();
    const body = input(grant);
    release(commit(token, body));
    const peer = store
      .inspectEntries()
      .find((e) => e.content.value === body.content.value)!;
    const review = authority.reviewPersonWrite(
      human,
      "create",
      input(
        { subject: { id: authority.accountId() } },
        {
          content: { ...body.content, value: "Reviewed replacement" },
          record: {
            ...body.record,
            relationships: [{ type: "supersedes", target: peer.id }],
          },
        },
      ),
      undefined,
      "browser",
    );
    const attempt = () =>
      authority.commitReviewedPersonWrite(
        human,
        review.reviewId,
        review.csrf,
        "browser",
        "reviewed-replacement",
      );
    const first = release(attempt());
    expect(first.status).toBe(201);
    setPrincipal(peer.id, []);
    expect(release(attempt())).toEqual(first);
    const prepared = attempt();
    const change = (category: string) =>
      authority.editClassification(human, peer.id, "categories", {
        expectedVersion: 1,
        categories: [category],
      });
    change("work_context");
    expect(attempt).toThrow(new AuthorityError("denied"));
    change("general_preferences");
    expect(() => release(prepared)).toThrow(new AuthorityError("denied"));
    reopen();
    expect(attempt).toThrow(new AuthorityError("denied"));
  });
  it("keeps an unrelated conflict quarantined when the asserted replacement pair is settled", () => {
    const a = issue();
    const first = release(commit(a.token, modelInput(a.grant, "email", "one")));
    const another = modelInput(a.grant, "different", "two");
    another.content.value = "Independent statement" as any;
    const other = release(commit(a.token, another));
    const next = modelInput(a.grant, "phone", "three");
    const result = release(
      commit(a.token, {
        ...next,
        record: {
          ...next.record,
          relationships: [
            { type: "supersedes", target: first.body.ref },
            { type: "contradicts", target: other.body.ref },
          ],
        },
      }),
    );
    expect(result.body).toEqual({
      outcome: "committed",
      representation: "not-included",
    });
    const retained = store
      .inspectEntries()
      .filter((e) => e.record.provenance.authorizedUnder === a.grant.grantId);
    expect(retained.map((e) => e.record.status).sort()).toEqual([
      "conflicted",
      "conflicted",
      "deprecated",
    ]);
  });
  it("Draft 4 permits informational links but refuses partial-category replacements atomically", () => {
    const full = issue("a", [
      detail(["read", "write"], {
        categories: ["general_preferences", "work_context"],
      }),
    ]);
    const partial = issue("b");
    const target = input(full.grant, {
      classification: { categories: ["general_preferences", "work_context"] },
      content: { ...input(full.grant).content, value: "crosscategory" },
    });
    release(commit(full.token, target));
    let ref: string | undefined;
    authority.releaseRead(
      authority.prepareRead(partial.token, "query", {
        query: "crosscategory",
        purpose: target.purpose,
      }),
      (bytes: string) => {
        ref = JSON.parse(bytes).entries[0].ref;
      },
    );
    const request = (type: string) =>
      input(partial.grant, {
        record: {
          provenance: { source: "person-input" },
          relationships: [{ type, target: ref }],
        },
      });
    const before = store.inspectAudit();
    expect(() =>
      commit(partial.token, request("supersedes"), "replace"),
    ).toThrow(new AuthorityError("denied"));
    expect(store.inspectAudit()).toEqual(before);
    expect(
      release(commit(partial.token, request("derivedFrom"), "replace")).status,
    ).toBe(201);
  });
  it("C8 follow-up: obsolete receipts deny recovery without closing admission or freeing the key", () => {
    const { grant, token } = issue();
    const body = input(grant);
    release(commit(token, body, "obsolete-receipt"));
    store.close();
    const db = new DatabaseSync(path.join(paths().root, "entries.sqlite"));
    try {
      const row = db
        .prepare("SELECT key_hash,binding FROM mutation_receipts")
        .get()!;
      const binding = JSON.parse(String(row.binding));
      delete binding.relationshipInput;
      delete binding.representation;
      delete binding.candidateClassification;
      binding.resultStatus = "active";
      binding.causalSequence = 0;
      // Manufacture an earlier on-disk encoding only in this disposable fixture;
      // restore the exact production trigger before normal store admission.
      const trigger = db
        .prepare(
          "SELECT sql FROM sqlite_schema WHERE name='receipt_binding_immutable'",
        )
        .get()!;
      db.exec("BEGIN; DROP TRIGGER receipt_binding_immutable");
      db.prepare("UPDATE mutation_receipts SET binding=? WHERE key_hash=?").run(
        JSON.stringify(binding),
        row.key_hash,
      );
      db.exec(String(trigger.sql));
      db.exec("COMMIT");
    } finally {
      db.close();
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      reopen();
      const before = store.inspectAudit();
      for (const request of [body, { ...body, extension: "different request" }])
        expect(() => commit(token, request, "obsolete-receipt")).toThrow(
          new AuthorityError("denied"),
        );
      expect(store.inspectAudit()).toEqual(before);
      expect(authority.managementEntries(human).entries).toBeDefined();
      expect(
        release(
          commit(
            token,
            input(grant, {
              content: {
                ...body.content,
                value: `Unrelated current write ${attempt}`,
              },
            }),
            `current-${attempt}`,
          ),
        ).status,
      ).toBe(201);
    }
    expect(
      store
        .inspectEntries()
        .filter((e) => e.content.value === body.content.value),
    ).toHaveLength(1);
  });

  it("C8 review: relationship expiry at the last commit check rolls back without closing admission", () => {
    const { grant, token } = issue();
    const body = input(grant);
    const peer = release(
      commit(
        token,
        input(grant, {
          assertion: {
            declarationType: "person-declared",
            validUntil: new Date(start + 1000).toISOString(),
          },
        }),
      ),
    );
    const request = input(grant, {
      content: { ...body.content, value: "Derived after peer expiry" },
      record: {
        ...body.record,
        relationships: [{ type: "derivedFrom", target: peer.body.ref }],
      },
    });
    clockBeforeCommit = start + 1000;
    expect(() => commit(token, request, "expired-peer")).toThrow(
      new AuthorityError("denied"),
    );
    expect(
      store
        .inspectEntries()
        .some((e) => e.content.value === request.content.value),
    ).toBe(false);
    expect(release(commit(token, body)).status).toBe(201);
  });

  it.each([{ relationships: "extension text" }, 7])(
    "C8 review: withdrawal record extension %j cannot poison admission",
    (record) => {
      const { grant, token } = issue();
      const created = release(commit(token, input(grant)));
      const request = { purpose: PURPOSES[0].code, reason: "Withdraw", record };
      const result = release(
        commit(
          token,
          request,
          "withdraw-extension",
          "withdraw",
          created.body.ref,
        ),
      );
      expect(result.status).toBe(200);
      expect(
        release(
          commit(
            token,
            request,
            "withdraw-extension",
            "withdraw",
            created.body.ref,
          ),
        ),
      ).toEqual(result);
      expect(release(commit(token, input(grant))).status).toBe(201);
    },
  );

  it.each([undefined, "held-original"])(
    "C8 review: historical candidate categories remain protected (%s)",
    (key) => {
      const { grant, token } = issue("a", [
        detail(["read", "write"], {
          categories: ["general_preferences", "work_context"],
        }),
      ]);
      const ticket = commit(token, input(grant), key);
      const entry = store
        .inspectEntries()
        .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!;
      authority.editClassification(human, entry.id, "categories", {
        expectedVersion: 1,
        categories: ["work_context"],
      });
      authority.replacePolicy(human, {
        rules: [
          {
            operators: [config.clients[0].operator.id],
            categories: ["general_preferences"],
          },
        ],
        directives: [],
      });
      expect(release(ticket)).toMatchObject({
        status: 200,
        body: { outcome: "committed", representation: "not-included" },
      });
    },
  );

  it.each(["categories", "operators"])(
    "C8 review: changing irrelevant %s selectors preserves an original and retained result",
    (selector) => {
      const { grant, token } = issue();
      const narrow = {
        action: "urn:example:action:a",
        effect: "deny",
        text: "A",
        categories: ["general_preferences"],
        operators: [config.clients[0].operator.id],
      };
      const broad = {
        ...narrow,
        [selector]:
          selector === "categories"
            ? ["general_preferences", "work_context"]
            : config.clients.map((c) => c.operator.id),
      };
      authority.replacePolicy(human, { rules: [], directives: [narrow] });
      const body = input(grant),
        original = release(commit(token, body, "effective-directive"));
      for (const directive of [broad, narrow]) {
        const pending = commit(token, body);
        authority.replacePolicy(human, { rules: [], directives: [directive] });
        expect(release(pending).status).toBe(201);
        expect(release(commit(token, body, "effective-directive"))).toEqual(
          original,
        );
      }
    },
  );

  it("C8 review: a historical reference outside current grant reach does not discard new retained results", () => {
    const { grant, token } = issue();
    const body = input(grant);
    release(commit(token, body, "old-reachable"));
    const entry = store
      .inspectEntries()
      .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!;
    authority.editClassification(human, entry.id, "categories", {
      expectedVersion: 1,
      categories: ["work_context"],
    });
    expect(() => commit(token, body, "old-reachable")).toThrow(AuthorityError);
    const newer = input(grant, {
      content: { ...body.content, value: "Still reachable" },
    });
    const expected = release(commit(token, newer, "new-reachable"));
    authority.editPrincipalRule(human, entry.id, {
      version: 1,
      rule: "principal",
      expectedRuleToken: authority.principalRule(human, entry.id).ruleToken,
      expectedVersion: 1,
      permittedPurposes: [],
    });
    reopen();
    expect(release(commit(token, newer, "new-reachable"))).toEqual(expected);
    expect(() => commit(token, body, "old-reachable")).toThrow(AuthorityError);
  });

  it.each(["none", "broad", "before", "after"])(
    "C8 recheck: recategorization observes destination directives (%s)",
    (timing) => {
      const { grant, token } = issue("a", [
        detail(["read", "write"], {
          categories: ["general_preferences", "work_context"],
        }),
      ]);
      const directive = {
        action: "urn:example:action:a",
        effect: "ask-first",
        text: "Confirm the action",
        categories:
          timing === "broad"
            ? ["general_preferences", "work_context"]
            : ["work_context"],
      };
      if (["before", "broad"].includes(timing))
        authority.replacePolicy(human, { rules: [], directives: [directive] });
      const ticket = commit(token, input(grant));
      const entry = store
        .inspectEntries()
        .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!;
      authority.editClassification(human, entry.id, "categories", {
        expectedVersion: 1,
        categories: ["work_context"],
      });
      if (timing === "after")
        authority.replacePolicy(human, { rules: [], directives: [directive] });
      expect(release(ticket).status).toBe(
        ["none", "broad"].includes(timing) ? 201 : 200,
      );
    },
  );

  it("C8 requires explicit purpose on every context write before any effect", () => {
    const { grant, token } = issue();
    const body = input(grant, { purpose: PURPOSES[0].code });
    const created = release(commit(token, body));
    const before = store.inspectAudit();
    for (const operation of ["create", "revise", "withdraw"] as const) {
      const request: any =
        operation === "create"
          ? { ...body }
          : operation === "revise"
            ? {
                purpose: PURPOSES[0].code,
                expectedVersion: 1,
                reason: "update",
                content: body.content,
                assertion: body.assertion,
                record: body.record,
              }
            : { purpose: PURPOSES[0].code, reason: "withdraw" };
      for (const purpose of [undefined, null, "", "not a URI"]) {
        const missing = { ...request, purpose };
        if (purpose === undefined) delete missing.purpose;
        expect(() =>
          commit(
            token,
            missing,
            undefined,
            operation,
            operation === "create" ? undefined : created.body.ref,
          ),
        ).toThrow(new AuthorityError("invalid"));
      }
    }
    expect(store.inspectAudit()).toEqual(before);
  });

  it("C8 authorizes the named write purpose and keeps it out of stored metadata", () => {
    const { grant, token } = issue("a", [
      detail(["read"], { purposes: [PURPOSES[0]] }),
      detail(["read", "write"], { purposes: [PURPOSES[1]] }),
    ]);
    const before = store.inspectAudit();
    expect(() =>
      commit(token, input(grant, { purpose: PURPOSES[0].code })),
    ).toThrow(new AuthorityError("denied"));
    expect(store.inspectAudit()).toEqual(before);
    const body = input(grant, {
      purpose: PURPOSES[1].code,
      extension: "retained",
    });
    const result = release(commit(token, body, "named-purpose"));
    expect(result.status).toBe(201);
    const entry = store
      .inspectEntries()
      .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!;
    expect(entry).not.toHaveProperty("purpose");
    expect(entry).toHaveProperty("extension", "retained");
    expect(
      store
        .inspectAudit()
        .find(
          (e) =>
            e.eventType === "context.created" && e.grantId === grant.grantId,
        )?.purpose,
    ).toBe(PURPOSES[1].code);
  });

  it("C8 person review binds the explicitly selected purpose rather than choosing one", () => {
    const { grant } = issue();
    const body: any = input(grant, {
      purpose: PURPOSES[1].code,
      subject: { id: authority.accountId() },
    });
    const review = authority.reviewPersonWrite(
      human,
      "create",
      body,
      undefined,
      "browser",
    );
    expect(review.purpose).toEqual(PURPOSES[1]);
    const capability = authority.approvePersonWrite(
      human,
      review.reviewId,
      review.csrf,
      "browser",
    );
    const changed = { ...body, purpose: PURPOSES[0].code };
    expect(() =>
      authority.commitPersonWrite(
        human,
        capability,
        "create",
        changed,
        JSON.stringify(changed),
        "person-purpose",
      ),
    ).toThrow(AuthorityError);
    const result = release(
      authority.commitPersonWrite(
        human,
        capability,
        "create",
        body,
        JSON.stringify(body),
        "person-purpose",
      ),
    );
    expect(result.body).not.toHaveProperty("purpose");
    expect(
      store
        .inspectAudit()
        .find(
          (e) =>
            e.eventType === "context.created" && e.entryId === result.body.id,
        )?.purpose,
    ).toBe(PURPOSES[1].code);
  });

  it.each([
    { permittedPurposes: [] },
    { permittedPurposes: [PURPOSES[1].code] },
  ])(
    "C8 freezes completion when a create cannot disclose for its named purpose (%j)",
    ({ permittedPurposes }) => {
      const { grant, token } = issue();
      const body = input(grant, {
        assertion: { declarationType: "person-declared" },
        narrowPurposes: permittedPurposes,
      });
      const before = store.inspectEntries().length;
      const result = release(commit(token, body, "no-use"));
      expect(result).toMatchObject({
        status: 200,
        body: { outcome: "committed", representation: "not-included" },
      });
      expect(Object.keys(result.body)).toHaveLength(2);
      const audit = store
        .inspectAudit()
        .find(
          (e) =>
            e.eventType === "context.created" && e.grantId === grant.grantId,
        )!;
      expect(audit.disclosed).toBeUndefined();
      expect(
        authority.lastPossibleCopyUseUntil(human, grant.grantId),
      ).toBeNull();
      reopen();
      expect(release(commit(token, body, "no-use"))).toEqual(result);
      expect(store.inspectEntries()).toHaveLength(before + 1);
      expect(
        store
          .inspectAudit()
          .filter(
            (e) =>
              e.eventType === "context.created" && e.grantId === grant.grantId,
          ),
      ).toHaveLength(1);
    },
  );

  it("C8 management create with no future uses retains its independently authorized result", () => {
    const { grant } = issue();
    const body = input(grant, {
      subject: { id: authority.accountId() },
      assertion: { declarationType: "person-declared" },
      narrowPurposes: [],
    });
    const review = authority.reviewPersonWrite(
      human,
      "create",
      body,
      undefined,
      "browser",
    );
    const result = release(
      authority.commitReviewedPersonWrite(
        human,
        review.reviewId,
        review.csrf,
        "browser",
        "managed-no-use",
      ),
    );
    expect(result.status).toBe(201);
    expect(result.body.id).toMatch(/^urn:uuid:/);
    expect(result.body.usePolicy.rules.principal.permittedPurposes).toEqual([]);
    expect(result.body).not.toHaveProperty("useUntil");
    expect(result.body).not.toHaveProperty("purpose");
  });

  it("C8 exact copy-only expiry returns completion across restart while mismatches deny", () => {
    const { grant, token } = issue();
    const body = input(grant);
    const first = release(commit(token, body, "copy-only"));
    expect(first.status).toBe(201);
    now += 1000;
    reopen();
    const before = store.inspectAudit();
    expect(release(commit(token, body, "copy-only"))).toMatchObject({
      status: 200,
      body: { outcome: "committed", representation: "not-included" },
    });
    expect(() =>
      commit(token, { ...body, extension: true }, "copy-only"),
    ).toThrow(new AuthorityError("denied"));
    expect(store.inspectAudit()).toEqual(before);
    const current = store
      .inspectEntries()
      .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!;
    personWithdraw(current.id);
    expect(() => commit(token, body, "copy-only")).toThrow(AuthorityError);
  });

  it.each([undefined, "held-key"])(
    "C8 preserves an unaffected original across a different category's rule change (key=%s)",
    (key) => {
      const { grant, token } = issue("a", [
        detail(["read", "write"], {
          categories: ["general_preferences", "work_context"],
        }),
      ]);
      const body = input(grant),
        ticket = commit(token, body, key);
      const otherAuthority = store.authorization(config, human);
      otherAuthority.replacePolicy(human, {
        rules: [
          {
            operators: [config.clients[0].operator.id],
            categories: ["work_context"],
          },
        ],
        directives: [],
      });
      otherAuthority.replacePolicy(human, { rules: [], directives: [] });
      expect(release(ticket)).toMatchObject({
        status: 201,
        body: { content: body.content },
      });
      if (key) expect(() => commit(token, body, key)).toThrow(AuthorityError);
    },
  );

  it.each(["admission", "handoff"])(
    "C8 authorizes historical relationship targets on a changed-key conflict at %s",
    (boundary) => {
      const { grant, token } = issue();
      const body = input(grant);
      const target = release(commit(token, body));
      const id = store
        .inspectEntries()
        .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!.id;
      const request = input(grant, {
        content: { ...body.content, value: "Derived" },
        record: {
          ...body.record,
          relationships: [{ type: "derivedFrom", target: target.body.ref }],
        },
      });
      release(commit(token, request, "historical-peer"));
      const changed = { ...request, record: body.record };
      const attempt = () => commit(token, changed, "historical-peer");
      let conflict: unknown;
      try {
        attempt();
      } catch (e) {
        conflict = e;
      }
      expect((conflict as Error).message).toBe("idempotency-conflict");
      personWithdraw(id);
      if (boundary === "admission")
        expect(attempt).toThrow(new AuthorityError("denied"));
      else
        expect(() => authority.releaseWriteConflict(conflict)).toThrow(
          new AuthorityError("denied"),
        );
    },
  );

  it("C8 person context-write review obeys applicable standing rules", () => {
    const { grant } = issue();
    const body = input(grant, { subject: { id: authority.accountId() } });
    authority.replacePolicy(human, {
      rules: [
        {
          operators: ["https://example.test/operators/synthetic"],
          categories: ["general_preferences"],
        },
      ],
      directives: [],
    });
    const before = store.inspectAudit();
    expect(() =>
      authority.reviewPersonWrite(human, "create", body, undefined, "browser"),
    ).toThrow(new AuthorityError("denied"));
    expect(store.inspectAudit()).toEqual(before);
    expect(authority.managementEntries(human).entries).toBeDefined();
  });

  it("C8 equivalent directive replacement preserves original and retained responses", () => {
    const { grant, token } = issue();
    const directives = [
      {
        action: "urn:example:action:a",
        effect: "deny",
        text: "A",
        categories: ["general_preferences", "work_context"],
      },
      {
        action: "urn:example:action:b",
        effect: "ask-first",
        text: "B",
        operators: [
          config.clients[0].operator.id,
          config.clients[1].operator.id,
        ],
      },
    ];
    authority.replacePolicy(human, { rules: [], directives });
    const body = input(grant),
      original = release(commit(token, body, "directive-noop")),
      pending = commit(token, body);
    authority.replacePolicy(human, {
      directives: directives
        .slice()
        .reverse()
        .map((d) => ({
          ...d,
          ...(d.categories
            ? { categories: d.categories.slice().reverse() }
            : {}),
          ...(d.operators ? { operators: d.operators.slice().reverse() } : {}),
        })),
      rules: [],
    });
    expect(release(pending).status).toBe(201);
    expect(release(commit(token, body, "directive-noop"))).toEqual(original);
  });

  it.each(["general_preferences", "work_context"])(
    "C8 tracks original permissions through deny/restore during rendering (%s)",
    (category) => {
      const { grant, token } = issue("a", [
        detail(["read", "write"], {
          categories: ["general_preferences", "work_context"],
        }),
      ]);
      const body = input(grant),
        ticket = commit(token, body);
      let changed = false,
        result: any;
      authority.releaseWrite(
        ticket,
        (status: number, bytes: string) => {
          result = { status, body: JSON.parse(bytes) };
        },
        (bytes: string) => {
          if (!changed) {
            changed = true;
            authority.replacePolicy(human, {
              rules: [
                {
                  operators: [config.clients[0].operator.id],
                  categories: [category],
                },
              ],
              directives: [],
            });
            authority.replacePolicy(human, { rules: [], directives: [] });
          }
          return bytes;
        },
      );
      expect(result.status).toBe(
        category === "general_preferences" ? 200 : 201,
      );
      if (category === "general_preferences")
        expect(result.body).toEqual({
          outcome: "committed",
          representation: "not-included",
        });
      else expect(result.body.content).toEqual(body.content);
    },
  );

  it("C8 original management disclosure survives execution-grant revocation while retry does not", () => {
    const { grant } = issue();
    const body = input(grant, { subject: { id: authority.accountId() } });
    const review = authority.reviewPersonWrite(
      human,
      "create",
      body,
      undefined,
      "browser",
    );
    const ticket = authority.commitReviewedPersonWrite(
      human,
      review.reviewId,
      review.csrf,
      "browser",
      "management-original",
    );
    authority.replacePolicy(human, {
      rules: [
        {
          operators: ["https://example.test/operators/synthetic"],
          categories: ["general_preferences"],
        },
      ],
      directives: [],
    });
    expect(release(ticket)).toMatchObject({
      status: 201,
      body: { content: body.content },
    });
    expect(() =>
      authority.commitReviewedPersonWrite(
        human,
        review.reviewId,
        review.csrf,
        "browser",
        "management-original",
      ),
    ).toThrow(AuthorityError);
  });

  it("refuses non-Core and provider-owned person writes and classification reviews without issuing review authority", () => {
    const { grant } = issue();
    const personInput = (extra = {}) =>
      input(grant, { subject: { id: authority.accountId() }, ...extra });
    expect(
      authority.reviewPersonWrite(
        human,
        "create",
        personInput(),
        undefined,
        "browser",
      ).reviewId,
    ).toBeTruthy();
    const before = store.inspectAudit();
    for (const extra of [
      { evidence: [{ role: "supports" }] },
      { assertion: { declarationType: "person-declared", basis: { task: 7 } } },
      { content: { ...input(grant).content, language: 7 } },
      ...[5, null, [], ["/credentialSubject/forged"]].map((revealed) => ({
        evidence: [{ role: "supports", type: "urn:example:opaque", revealed }],
      })),
    ])
      expect(() =>
        authority.reviewPersonWrite(
          human,
          "create",
          personInput(extra),
          undefined,
          "browser",
        ),
      ).toThrow();
    const entry = store.inspectEntries()[0];
    expect(() =>
      authority.reviewClassification(
        human,
        entry.id,
        "purposes",
        {
          expectedVersion: entry.record.version,
          permittedPurposes: [PURPOSES[0].code, "x:"],
        },
        "browser",
      ),
    ).toThrow();
    expect(store.inspectAudit()).toEqual(before);
    expect(authority.isManagement(human)).toBe(true);
  });
  function commit(
    token: string,
    body: any,
    key?: string,
    operation = "create",
    ref?: string,
    raw = JSON.stringify(body),
  ) {
    return authority.commitWrite(token, operation, body, raw, key, ref);
  }
  function release(ticket: object) {
    let result: any;
    authority.releaseWrite(ticket, (status: number, bytes: string) => {
      result = { status, body: JSON.parse(bytes), bytes };
    });
    return result;
  }
  function modelInput(grant: any, value: string, model = "one") {
    return input(grant, {
      content: {
        ...input(grant).content,
        value: {
          type: "urn:context-router:exclusive-fact:v1",
          slot: "contact",
          setting: "work",
          value,
        },
      },
      assertion: { declarationType: "model-inferred", confidence: "high" },
      record: {
        provenance: {
          assertedBy: { id: `https://example.test/models/${model}/1` },
          source: "External synthetic assertion; no model run",
        },
      },
    });
  }

  it.each(["confirmed", "rejected"])(
    "records hidden conflict candidates before human %s and keeps contradictory inferences unreadable after reopen",
    (disposition) => {
      const a = issue();
      const personBody = modelInput(a.grant, "email");
      personBody.assertion = { declarationType: "person-declared" };
      personBody.record = { provenance: { source: "person-input" } };
      release(commit(a.token, personBody));
      const person = store
        .inspectEntries()
        .find((e) => e.content.value?.value === "email")!;
      release(commit(a.token, modelInput(a.grant, "phone", "one")));
      const review = authority.reviewConfirmation(
        human,
        person.id,
        { expectedVersion: 1, disposition },
        "browser",
      );
      release(commit(a.token, modelInput(a.grant, "fax", "two")));
      expect(() =>
        authority.approveConfirmation(
          human,
          review.reviewId,
          review.csrf,
          "browser",
        ),
      ).toThrow(AuthorityError);
      const fax = store
        .inspectEntries()
        .find((e) => e.content.value?.value === "fax")!;
      expect(fax.record.status).toBe("conflicted");
      expect(authority.managementEntry(human, fax.id).conflicts).toHaveLength(
        2,
      );
      reopen();
      const fresh = authority.reviewConfirmation(
        human,
        person.id,
        { expectedVersion: 1, disposition },
        "browser",
      );
      expect(fresh.conflicts).toHaveLength(2);
      authority.approveConfirmation(
        human,
        fresh.reviewId,
        fresh.csrf,
        "browser",
      );
      reopen();
      expect(store.inspectEntry(person.id)!.record.status).toBe(
        disposition === "confirmed" ? "active" : "deleted",
      );
      for (const value of ["phone", "fax"]) {
        const entry = store
          .inspectEntries()
          .find((e) => e.content.value?.value === value)!;
        expect(entry.record.status).toBe("conflicted");
        const read = authority.prepareRead(a.token, "query", {
          query: value,
          purpose: PURPOSES[0].code,
        });
        authority.releaseRead(read, (bytes: string) =>
          expect(JSON.parse(bytes).entries).toEqual([]),
        );
      }
    },
  );

  it("rolls back new quarantined-candidate edges with their mutation and audit", () => {
    const a = issue();
    const personBody = modelInput(a.grant, "email");
    personBody.assertion = { declarationType: "person-declared" };
    personBody.record = { provenance: { source: "person-input" } };
    release(commit(a.token, personBody));
    release(commit(a.token, modelInput(a.grant, "phone", "one")));
    const before = store.inspectEntries(),
      events = store.inspectAudit();
    failAt = "before-audit";
    expect(() =>
      commit(a.token, modelInput(a.grant, "fax", "two"), "third"),
    ).toThrow("synthetic failure");
    failAt = undefined;
    reopen();
    expect(store.inspectEntries()).toEqual(before);
    expect(store.inspectAudit()).toEqual(events);
    release(commit(a.token, modelInput(a.grant, "fax", "two"), "third"));
    expect(
      store.inspectEntries().find((e) => e.content.value?.value === "fax")!
        .record.status,
    ).toBe("conflicted");
  });

  it("preserves the same model's quarantined earlier inference and surfaces the new conflict", () => {
    const a = issue();
    const personBody = modelInput(a.grant, "email");
    personBody.assertion = { declarationType: "person-declared" };
    personBody.record = { provenance: { source: "person-input" } };
    release(commit(a.token, personBody));
    release(commit(a.token, modelInput(a.grant, "phone", "same")));
    release(commit(a.token, modelInput(a.grant, "fax", "same")));
    const old = store
      .inspectEntries()
      .find((e) => e.content.value?.value === "phone")!;
    const fresh = store
      .inspectEntries()
      .find((e) => e.content.value?.value === "fax")!;
    expect(old.record.status).toBe("conflicted");
    expect(fresh.record.status).toBe("conflicted");
    reopen();
    expect(store.inspectEntry(old.id)!.record.status).toBe("conflicted");
    expect(store.inspectEntry(fresh.id)!.record.status).toBe("conflicted");
  });

  it.each(["create", "revise"])(
    "freezes a supported permitted purpose in a reviewed person %s",
    (operation) => {
      const a = issue("a", [
        detail(["read", "write"], { purposes: [PURPOSES[1]] }),
      ]);
      const body = input(a.grant, {
        assertion: { declarationType: "person-declared" },
        narrowPurposes: [PURPOSES[1].code],
      });
      let target: string | undefined;
      if (operation === "revise") {
        release(commit(a.token, body));
        target = store
          .inspectEntries()
          .find(
            (e) => e.record.provenance.authorizedUnder === a.grant.grantId,
          )!.id;
      }
      const request =
        operation === "create"
          ? { ...body, subject: { id: authority.accountId() } }
          : {
              purpose: body.purpose,
              expectedVersion: 1,
              reason: "Person correction",
              content: { ...body.content, value: "Updated work statement" },
              assertion: body.assertion,
              record: body.record,
            };
      const review = authority.reviewPersonWrite(
        human,
        operation,
        request,
        target,
        "browser",
      );
      expect(review.purpose).toEqual(PURPOSES[1]);
      reopen();
      const capability = authority.approvePersonWrite(
        human,
        review.reviewId,
        review.csrf,
        "browser",
      );
      const result = release(
        authority.commitPersonWrite(
          human,
          capability,
          operation,
          request,
          JSON.stringify(request),
          "purpose-edit",
          target,
        ),
      );
      expect(result.status).toBe(201);
      const written = store.inspectEntry(result.body.id)!;
      const grant = authority.ownGrant(
        written.record.provenance.authorizedUnder,
        "urn:context-router:synthetic-management",
      ).grant;
      expect(grant.access[0].purposes).toEqual([PURPOSES[1]]);
      expect(written.usePolicy.rules.principal.permittedPurposes).toEqual([
        PURPOSES[1].code,
      ]);
    },
  );

  it("allows reviewed narrowing to an empty or disjoint future-use set", () => {
    const a = issue("a", [
      detail(["read", "write"], { purposes: [PURPOSES[1]] }),
    ]);
    const body = input(a.grant, {
      assertion: { declarationType: "person-declared" },
      narrowPurposes: [PURPOSES[1].code],
    });
    release(commit(a.token, body));
    const entry = store
      .inspectEntries()
      .find((e) => e.record.provenance.authorizedUnder === a.grant.grantId)!;
    for (const permittedPurposes of [[], ["urn:example:unsupported-purpose"]]) {
      const request = {
        purpose: body.purpose,
        expectedVersion: 1,
        reason: "Person correction",
        content: body.content,
        assertion: { declarationType: "person-declared" },
        narrowPurposes: permittedPurposes,
        record: body.record,
      };
      expect(
        authority.reviewPersonWrite(
          human,
          "revise",
          request,
          entry.id,
          "browser",
        ).request,
      ).toEqual(request);
      expect(authority.managementEntry(human, entry.id).currentVersion).toBe(1);
    }
  });

  it("allows a new execution purpose under reviewed authority and intersects disjoint future uses", () => {
    const a = issue("a", [
      detail(["read", "write"], { purposes: [PURPOSES[1]] }),
    ]);
    const body = input(a.grant, {
      assertion: { declarationType: "person-declared" },
      narrowPurposes: [PURPOSES[1].code],
    });
    const result = release(commit(a.token, body));
    const entry = store
      .inspectEntries()
      .find((e) => e.record.provenance.authorizedUnder === a.grant.grantId)!;
    const request = {
      purpose: PURPOSES[0].code,
      expectedVersion: 1,
      reason: "Person correction",
      content: body.content,
      assertion: { declarationType: "person-declared" },
      narrowPurposes: [PURPOSES[0].code],
      record: body.record,
    };
    expect(() =>
      commit(a.token, request, "context-correction", "revise", result.body.ref),
    ).toThrow();
    const review = authority.reviewPersonWrite(
      human,
      "revise",
      request,
      entry.id,
      "browser",
    );
    expect(review.purpose).toEqual(PURPOSES[0]);
    const ticket = authority.commitReviewedPersonWrite(
      human,
      review.reviewId,
      review.csrf,
      "browser",
      "person-correction",
    );
    expect(
      release(ticket).body.usePolicy.rules.principal.permittedPurposes,
    ).toEqual([]);
    expect(
      store.inspectEntry(entry.id, 1)!.usePolicy.rules.principal
        .permittedPurposes,
    ).toEqual([PURPOSES[1].code]);
  });
  it("carries current principal restriction through an otherwise authorized correction", () => {
    const a = issue(),
      body = input(a.grant),
      result = release(commit(a.token, body));
    const e = store
      .inspectEntries()
      .find((e) => e.record.provenance.authorizedUnder === a.grant.grantId)!;
    authority.editPrincipalRule(human, e.id, {
      version: 1,
      rule: "principal",
      expectedRuleToken: authority.principalRule(human, e.id).ruleToken,
      expectedVersion: 1,
      permittedPurposes: [PURPOSES[1].code],
    });
    const request = {
      purpose: body.purpose,
      expectedVersion: 1,
      reason: "Correction",
      content: body.content,
      assertion: { declarationType: "person-declared" },
      narrowPurposes: [PURPOSES[0].code],
      record: body.record,
    };
    const review = authority.reviewPersonWrite(
      human,
      "revise",
      request,
      e.id,
      "browser",
    );
    const corrected = release(
      authority.commitReviewedPersonWrite(
        human,
        review.reviewId,
        review.csrf,
        "browser",
        "person-narrow",
      ),
    );
    expect(corrected.body.usePolicy.rules.principal.permittedPurposes).toEqual(
      [],
    );
    expect(store.inspectEntry(e.id)!.record.version).toBe(2);
  });

  it.each(["issuer-attested", "credential-profile"])(
    "refuses an otherwise valid person correction of retained %s content",
    (kind) => {
      const a = issue("a", [
        detail(["read", "write"], { purposes: [PURPOSES[1]] }),
      ]);
      const body = input(a.grant, {
        assertion: { declarationType: "person-declared" },
        narrowPurposes: [PURPOSES[1].code],
      });
      release(commit(a.token, body));
      const original = store
        .inspectEntries()
        .find((e) => e.record.provenance.authorizedUnder === a.grant.grantId)!;
      const request = {
        purpose: "https://example.test/purpose/synthetic-review",
        expectedVersion: 1,
        reason: "Exact person correction under a new purpose",
        content: { ...body.content, value: "Corrected person statement" },
        assertion: { declarationType: "person-declared" },
        narrowPurposes: [PURPOSES[0].code],
        record: body.record,
      };
      // The same request is reviewable for a retained General Context person entry.
      expect(
        authority.reviewPersonWrite(
          human,
          "revise",
          request,
          original.id,
          "browser",
        ).reviewId,
      ).toEqual(expect.any(String));
      const retained: any = structuredClone(original);
      retained.id = `urn:uuid:${randomUUID()}`;
      if (kind === "issuer-attested") {
        retained.assertion.declarationType = "issuer-attested";
        retained.record.provenance.assertedBy = {
          id: "https://issuer.example.test",
          assurance: "cryptographically-verified",
        };
      } else {
        retained.content = {
          profile: "https://hcp.example/spec/profiles/credential/2.0",
          value: { type: "SyntheticCredential", credential: "fixture-only" },
        };
      }
      // Public admission deliberately excludes these records. Insert a controlled
      // retained fixture to exercise the person-editor guard, without changing any
      // existing immutable assertion, schema trigger, or production admission path.
      store.close();
      const fixtureDb = new DatabaseSync(
        path.join(paths().root, "entries.sqlite"),
      );
      try {
        fixtureDb.exec("PRAGMA foreign_keys=ON; BEGIN");
        fixtureDb
          .prepare(
            "INSERT INTO entries(id,subject,current_version,classification,status) VALUES(?,?,?,?,?)",
          )
          .run(
            retained.id,
            JSON.stringify(retained.subject),
            1,
            JSON.stringify(retained.classification),
            retained.record.status,
          );
        fixtureDb
          .prepare(
            "INSERT INTO entry_versions(entry_id,version,document,valid_until) VALUES(?,?,?,?)",
          )
          .run(retained.id, 1, JSON.stringify(retained), null);
        initializePolicy(fixtureDb, retained.id, 1, retained.usePolicy);
        fixtureDb.exec("COMMIT");
      } finally {
        fixtureDb.close();
      }
      reopen();
      const entries = store.inspectEntries(),
        audit = store.inspectAudit();
      const grants = authority.listGrants(human, "all");
      expect(() =>
        authority.reviewPersonWrite(
          human,
          "revise",
          request,
          retained.id,
          "browser",
        ),
      ).toThrow(AuthorityError);
      expect(store.inspectEntries()).toEqual(entries);
      expect(store.inspectEntry(retained.id, 2)).toBeUndefined();
      expect(store.inspectAudit()).toEqual(audit);
      expect(authority.listGrants(human, "all")).toEqual(grants);
    },
  );

  it("records unverified model provenance and confidence, then edits it only through an approved person assertion", () => {
    const a = issue(),
      body = modelInput(a.grant, "email");
    for (const confidence of [undefined, "certain", 0.9]) {
      const bad = structuredClone(body);
      (bad.assertion as any).confidence = confidence;
      expect(() => commit(a.token, bad)).toThrow(AuthorityError);
    }
    const created = release(commit(a.token, body));
    expect(created.body.assertion).toMatchObject({
      declarationType: "model-inferred",
      confidence: "high",
    });
    const entry = store
      .inspectEntries()
      .find((e) => e.assertion.declarationType === "model-inferred")!;
    expect(entry.record.provenance.assertedBy).toEqual({
      id: "https://example.test/models/one/1",
      assurance: "unverified",
    });
    const request = {
      purpose: "https://example.test/purpose/synthetic-review",
      expectedVersion: 1,
      reason: "I am replacing the inference with my statement",
      content: { ...body.content, value: "I prefer email at work" },
      assertion: { declarationType: "person-declared" },
      record: { provenance: { source: "person-input" } },
    };
    const reviewed = authority.reviewPersonWrite(
      human,
      "revise",
      request,
      entry.id,
      "browser",
    );
    const capability = authority.approvePersonWrite(
      human,
      reviewed.reviewId,
      reviewed.csrf,
      "browser",
    );
    release(
      authority.commitPersonWrite(
        human,
        capability,
        "revise",
        request,
        JSON.stringify(request),
        "person-edit",
        entry.id,
      ),
    );
    expect(store.inspectEntry(entry.id)!.record.provenance.assertedBy).toEqual({
      id: authority.accountId(),
      assurance: "authenticated",
    });
    expect(store.inspectEntry(entry.id, 1)!.assertion.declarationType).toBe(
      "model-inferred",
    );
    expect(
      store.inspectEntry(entry.id)!.record.provenance.confirmations,
    ).toEqual([]);
  });

  it.each([false, true])(
    "settles repeated same-model client contradictions in the write transaction (detector=%s)",
    (detected) => {
      const a = issue(),
        old = modelInput(a.grant, "email"),
        next = modelInput(a.grant, "phone");
      if (!detected) {
        old.content.value = "Opaque email claim" as any;
        next.content.value = "Opaque phone claim" as any;
      }
      const first = release(commit(a.token, old));
      const relationships = [
        { type: "contradicts", target: first.body.ref },
        { type: "supersedes", target: first.body.ref },
        {
          type: "contradicts",
          target: first.body.ref,
          extension: "second independent assertion",
        },
      ];
      release(
        commit(a.token, { ...next, record: { ...next.record, relationships } }),
      );
      const entries = store
        .inspectEntries()
        .filter((e) => e.assertion.declarationType === "model-inferred");
      expect(entries.map((e) => e.record.status).sort()).toEqual([
        "active",
        "deprecated",
      ]);
      for (const entry of entries)
        expect(authority.managementEntry(human, entry.id).conflicts).toEqual(
          [],
        );
      expect(
        store
          .inspectAudit()
          .filter(
            (e) =>
              e.eventType === "conflict.resolved" &&
              e.data.transition === "superseded",
          ),
      ).toHaveLength(detected ? 3 : 2);
      const events = store
        .inspectAudit()
        .filter((e) =>
          ["conflict.detected", "conflict.resolved"].includes(e.eventType),
        );
      for (const event of events) {
        expect(event.data.after.map((v: any) => v.status)).not.toContain(
          "conflicted",
        );
        if (event.eventType === "conflict.resolved")
          expect(event.data.after.map((v: any) => v.status).sort()).toEqual([
            "active",
            "deprecated",
          ]);
      }
    },
  );

  it("keeps a quarantined create completion-only on its original response and exact recovery", () => {
    const a = issue();
    const person = input(
      { subject: { id: authority.accountId() } },
      { content: modelInput(a.grant, "email").content },
    );
    const review = authority.reviewPersonWrite(
      human,
      "create",
      person,
      undefined,
      "browser",
    );
    const capability = authority.approvePersonWrite(
      human,
      review.reviewId,
      review.csrf,
      "browser",
    );
    release(
      authority.commitPersonWrite(
        human,
        capability,
        "create",
        person,
        JSON.stringify(person),
        "person",
      ),
    );
    const body = modelInput(a.grant, "phone");
    const result = release(commit(a.token, body, "model"));
    expect(result).toMatchObject({
      status: 200,
      body: { outcome: "committed", representation: "not-included" },
    });
    const entry = store
      .inspectEntries()
      .find((e) => e.assertion.declarationType === "model-inferred")!;
    expect(entry.record.status).toBe("conflicted");
    expect(release(commit(a.token, body, "model"))).toEqual(result);
    expect(() =>
      authority.prepareRead(
        a.token,
        "get",
        { purpose: PURPOSES[0].code },
        "r_undisclosed",
      ),
    ).toThrow(AuthorityError);
    const another = modelInput(a.grant, "letter", "two"),
      ticket = commit(a.token, another, "second-model");
    const second = store
      .inspectEntries()
      .find(
        (e) =>
          e.record.provenance.assertedBy.id ===
          "https://example.test/models/two/1",
      )!;
    const personRead = authority.prepareRead(a.token, "query", {
      query: "email",
      purpose: PURPOSES[0].code,
    });
    let personRef: string;
    authority.releaseRead(personRead, (bytes: string) => {
      personRef = JSON.parse(bytes).entries[0].ref;
    });
    release(
      commit(
        a.token,
        {
          purpose: "https://example.test/purpose/synthetic-review",
          reason: "Person statement withdrawn",
        },
        undefined,
        "withdraw",
        personRef!,
      ),
    );
    // Same content version and same conflicted status, but a later causal change.
    expect(store.inspectEntry(second.id)!.record.version).toBe(1);
    expect(store.inspectEntry(second.id)!.record.status).toBe("conflicted");
    expect(release(ticket).body).toEqual({
      outcome: "committed",
      representation: "not-included",
    });
    reopen();
    expect(store.inspectEntry(entry.id)!.record.status).toBe("conflicted");
  });

  it("withholds an earlier prepared active result when a later write quarantines that version", () => {
    const a = issue(),
      body = modelInput(a.grant, "email");
    const ticket = commit(a.token, body);
    release(
      commit(
        a.token,
        input(a.grant, { content: modelInput(a.grant, "phone").content }),
      ),
    );
    expect(release(ticket).body).toEqual({
      outcome: "committed",
      representation: "not-included",
    });
  });

  it.each(["expiry", "rejection"])(
    "invalidates own-quarantine release when opponent %s changes its retained cause",
    (change) => {
      const a = issue();
      const person = input(
        { subject: { id: authority.accountId() } },
        {
          content: modelInput(a.grant, "email").content,
          assertion: {
            declarationType: "person-declared",
            ...(change === "expiry"
              ? { validUntil: new Date(now + 100).toISOString() }
              : {}),
          },
        },
      );
      const review = authority.reviewPersonWrite(
        human,
        "create",
        person,
        undefined,
        "browser",
      );
      const capability = authority.approvePersonWrite(
        human,
        review.reviewId,
        review.csrf,
        "browser",
      );
      const created = release(
        authority.commitPersonWrite(
          human,
          capability,
          "create",
          person,
          JSON.stringify(person),
          "person-cause",
        ),
      );
      const ticket = commit(a.token, modelInput(a.grant, "phone"));
      if (change === "expiry") now += 100;
      else personWithdraw(created.body.id);
      expect(release(ticket).body).toEqual({
        outcome: "committed",
        representation: "not-included",
      });
    },
  );

  it.each(["supersedes", "acceptance"])(
    "invalidates an indirectly affected original ticket after %s deprecates its opponent",
    (action) => {
      const a = issue();
      const author = (body: any, key: string) => {
        const review = authority.reviewPersonWrite(
          human,
          "create",
          body,
          undefined,
          "browser",
        );
        const capability = authority.approvePersonWrite(
          human,
          review.reviewId,
          review.csrf,
          "browser",
        );
        return release(
          authority.commitPersonWrite(
            human,
            capability,
            "create",
            body,
            JSON.stringify(body),
            key,
          ),
        );
      };
      const person = author(
        input(
          { subject: { id: authority.accountId() } },
          { content: modelInput(a.grant, "email").content },
        ),
        "opponent",
      );
      const pending = commit(a.token, modelInput(a.grant, "phone"));
      if (action === "supersedes")
        author(
          input(
            { subject: { id: authority.accountId() } },
            {
              content: {
                ...input(a.grant).content,
                value: "I am replacing the old statement",
              },
              record: {
                provenance: { source: "person-input" },
                relationships: [{ type: "supersedes", target: person.body.id }],
              },
            },
          ),
          "replacement",
        );
      else {
        release(commit(a.token, modelInput(a.grant, "letter", "two")));
        const alternative = store
          .inspectEntries()
          .find(
            (e) =>
              e.record.provenance.assertedBy.id ===
              "https://example.test/models/two/1",
          )!;
        authority.confirmEntry(human, alternative.id, {
          expectedVersion: 1,
          disposition: "confirmed",
        });
      }
      expect(store.inspectEntry(person.body.id)!.record.status).toBe(
        "deprecated",
      );
      expect(release(pending).body).toEqual({
        outcome: "committed",
        representation: "not-included",
      });
    },
  );

  it("reconciles expiry with the graph and records both lifecycle and no-status conflict history", () => {
    const a = issue();
    const first: any = input(a.grant, {
      content: modelInput(a.grant, "email").content,
      assertion: {
        declarationType: "person-declared",
        validUntil: new Date(now + 500).toISOString(),
      },
    });
    release(commit(a.token, first));
    release(
      commit(
        a.token,
        input(a.grant, { content: modelInput(a.grant, "phone").content }),
      ),
    );
    const expiring = store
      .inspectEntries()
      .find((e) => e.assertion.validUntil === first.assertion.validUntil)!;
    now += 500;
    const history = authority.audit(human, { entryId: expiring.id }).events;
    expect(history.some((e: any) => e.eventType === "context.expired")).toBe(
      true,
    );
    expect(
      history.some(
        (e: any) =>
          e.eventType === "conflict.resolved" && e.data.transition === "ended",
      ),
    ).toBe(true);
    expect(authority.managementEntry(human, expiring.id).conflicts).toEqual([]);
  });

  it("keeps controlled producer proposals private until an atomic apply under current write authority", () => {
    const a = issue(),
      b = issue("b"),
      readOnly = issue("a", [detail(["read"])]);
    const fields = {
      purpose: "https://example.test/purpose/synthetic-review",
      content: modelInput(a.grant, "email").content,
      classification: { categories: ["general_preferences"] },
      confidence: "medium",
    };
    const beforeEntries = store.inspectEntries().length,
      beforeAudit = store.inspectAudit().length;
    const staged = authority.stageSyntheticProposal(human, "a", fields);
    expect(store.inspectEntries()).toHaveLength(beforeEntries);
    expect(store.inspectAudit()).toHaveLength(beforeAudit);
    expect(authority.stagedProposals(human)).toHaveLength(1);
    expect(() => authority.stagedProposals(a.token)).toThrow(AuthorityError);
    expect(() =>
      authority.applySyntheticProposal(b.token, staged.id, "apply"),
    ).toThrow(AuthorityError);
    expect(() =>
      authority.applySyntheticProposal(readOnly.token, staged.id, "apply"),
    ).toThrow(AuthorityError);
    expect(() =>
      authority.stageSyntheticProposal(human, "a", {
        ...fields,
        source: "forged",
        model: "forged",
      }),
    ).toThrow(AuthorityError);
    const query = authority.prepareRead(a.token, "query", {
      query: "contact work email",
      purpose: PURPOSES[0].code,
    });
    let disclosed: any;
    authority.releaseRead(query, (bytes: string) => {
      disclosed = JSON.parse(bytes);
    });
    expect(disclosed.entries).toEqual([]);
    failAt = "before-audit";
    expect(() =>
      authority.applySyntheticProposal(a.token, staged.id, "apply"),
    ).toThrow();
    failAt = undefined;
    reopen();
    expect(authority.stagedProposals(human)[0].state).toBe("pending");
    expect(store.inspectEntries()).toHaveLength(beforeEntries);
    const applied = release(
      authority.applySyntheticProposal(a.token, staged.id, "apply"),
    );
    expect(applied.body.assertion.confidence).toBe("medium");
    const written = store
      .inspectEntries()
      .find((e) => e.assertion.declarationType === "model-inferred")!;
    expect(written.record.provenance).toMatchObject({
      assertedBy: {
        id: "urn:context-router:controlled-synthetic-model:v1",
        assurance: "unverified",
      },
      source: "urn:context-router:controlled-synthetic-source:v1",
      fixture: { simulated: true, modelExecuted: false, producerVersion: "1" },
    });
    expect(written.record.provenance.authorizedUnder).toBe(a.grant.grantId);
    reopen();
    expect(
      release(authority.applySyntheticProposal(a.token, staged.id, "apply"))
        .bytes,
    ).toBe(applied.bytes);
    expect(() =>
      authority.applySyntheticProposal(a.token, staged.id, "new-key"),
    ).toThrow(AuthorityError);
    expect(store.inspectEntries()).toHaveLength(beforeEntries + 1);
    const declined = authority.stageSyntheticProposal(human, "a", fields);
    authority.declineSyntheticProposal(human, declined.id);
    expect(() =>
      authority.applySyntheticProposal(a.token, declined.id, "declined"),
    ).toThrow(AuthorityError);
    const revoked = authority.stageSyntheticProposal(human, "a", fields);
    authority.revoke(human, a.grant.grantId);
    expect(() =>
      authority.applySyntheticProposal(a.token, revoked.id, "revoked"),
    ).toThrow(AuthorityError);
    expect(store.inspectEntries()).toHaveLength(beforeEntries + 1);
  });

  it("authorizes relationship refs in the same grant and records provider-owned attribution", () => {
    const a = issue(),
      otherGrant = issue(),
      b = issue("b");
    const target = release(commit(a.token, input(a.grant))).body.ref;
    const body: any = input(a.grant, {
      record: {
        provenance: { source: "person-input" },
        relationships: [
          { type: "contradicts", target, extension: "preserved" },
        ],
      },
    });
    const result = release(commit(a.token, body));
    const sources = store
      .inspectEntries()
      .filter((e) =>
        e.record.relationships.some((r: any) => r.extension === "preserved"),
      );
    expect(sources).toHaveLength(2);
    expect(sources[0].record.relationships[0]).toMatchObject({
      type: "contradicts",
      assertedBy: { role: "context-client", id: "a" },
      recordedAt: new Date(now).toISOString(),
    });
    expect(result.body.relationships).toEqual([]); // Target is not in this response.
    for (const credential of [otherGrant.token, b.token])
      expect(() => commit(credential, body)).toThrow(AuthorityError);
    for (const owned of ["assertedBy", "recordedAt"]) {
      const forged = structuredClone(body);
      (forged.record.relationships[0] as any)[owned] = "forged";
      expect(() => commit(a.token, forged)).toThrow(AuthorityError);
    }
    const source = sources[0];
    expect(
      authority
        .audit(human, { entryId: source.id })
        .events.some((e: any) => e.eventType === "conflict.detected"),
    ).toBe(true);
  });

  it("permits revision of a deprecated entry and authorizes replacement independently of asserter", () => {
    const a = issue();
    const first = release(commit(a.token, input(a.grant))).body;
    const original = store
      .inspectEntries()
      .find((e) => e.content.value === "private C4 statement")!;
    const superseding = input(a.grant, {
      content: { ...input(a.grant).content, value: "replacement statement" },
      record: {
        provenance: { source: "person-input" },
        relationships: [{ type: "supersedes", target: first.ref }],
      },
    });
    release(commit(a.token, superseding));
    expect(store.inspectEntry(original.id)!.record.status).toBe("deprecated");
    const targetHistory = authority.audit(human, {
      entryId: original.id,
    }).events;
    expect(
      targetHistory.some((e: any) =>
        e.data.relatedTransitions?.some(
          (t: any) =>
            t.id === original.id &&
            t.before === "active" &&
            t.after === "deprecated",
        ),
      ),
    ).toBe(true);
    const revision = {
      purpose: "https://example.test/purpose/synthetic-review",
      expectedVersion: 1,
      reason: "new statement",
      content: {
        ...input(a.grant).content,
        value: "new assertion after deprecation",
      },
      record: { provenance: { source: "person-input" } },
    };
    expect(
      release(commit(a.token, revision, undefined, "revise", first.ref)).status,
    ).toBe(201);
    expect(store.inspectEntry(original.id)!.record.status).toBe("active");
    const b = issue("b");
    const read = authority.prepareRead(b.token, "query", {
      query: "new assertion after deprecation",
      purpose: PURPOSES[0].code,
    });
    let ref: string;
    authority.releaseRead(read, (bytes: string) => {
      ref = JSON.parse(bytes).entries[0].ref;
    });
    release(
      commit(
        b.token,
        input(b.grant, {
          record: {
            provenance: { source: "person-input" },
            relationships: [{ type: "supersedes", target: ref! }],
          },
        }),
      ),
    );
    expect(store.inspectEntry(original.id)!.record.status).toBe("deprecated");
  });

  it("settles a revised dismissed contradiction without ever quarantining the explicit replacement", () => {
    const a = issue();
    const person = (value: string) =>
      input(a.grant, { content: modelInput(a.grant, value).content });
    const first = release(commit(a.token, person("email")));
    const peer = release(commit(a.token, person("phone")));
    const byValue = (value: string) =>
      store.inspectEntries().find((e) => e.content.value?.value === value)!;
    const left = byValue("email"),
      right = byValue("phone");
    for (const e of [left, right])
      authority.confirmEntry(human, e.id, {
        expectedVersion: 1,
        disposition: "confirmed",
      });
    const relation = authority.managementEntry(human, left.id).conflicts[0];
    const choice = authority.reviewKeepBoth(human, relation.id, "browser");
    authority.approveKeepBoth(human, choice.reviewId, choice.csrf, "browser");
    const before = store.inspectAudit().length;
    const weak = modelInput(a.grant, "mail");
    release(
      commit(
        a.token,
        {
          purpose: weak.purpose,
          reason: "Replace prior contact preference",
          expectedVersion: 1,
          content: weak.content,
          assertion: weak.assertion,
          record: {
            ...weak.record,
            relationships: [{ type: "supersedes", target: peer.body.ref }],
          },
        },
        "dismissed-replacement",
        "revise",
        first.body.ref,
      ),
    );
    const events = store
      .inspectAudit()
      .slice(before)
      .filter((e) => e.eventType.startsWith("conflict."));
    expect(events.map((e) => e.eventType)).toEqual([
      "conflict.detected",
      "conflict.resolved",
    ]);
    for (const e of events)
      expect(e.data.after.map((v: any) => v.status)).not.toContain(
        "conflicted",
      );
    expect(events[1].data.transition).toBe("superseded");
    expect(store.inspectEntry(left.id)!.record.status).toBe("active");
    expect(store.inspectEntry(right.id)!.record.status).toBe("deprecated");
    expect(authority.managementEntry(human, left.id).conflicts).toEqual([]);
  });
  it("reviews every conflict peer and refuses stale same-version standing before keeping both", () => {
    const a = issue();
    const typed = (value: string) =>
      input(a.grant, {
        content: {
          ...input(a.grant).content,
          value: {
            type: "urn:context-router:exclusive-fact:v1",
            slot: "contact",
            setting: "work",
            value,
          },
        },
      });
    release(commit(a.token, typed("email")));
    release(commit(a.token, typed("phone")));
    const entries = store
      .inspectEntries()
      .filter(
        (e) =>
          typeof e.content.value === "object" &&
          (e.content.value as any).type ===
            "urn:context-router:exclusive-fact:v1",
      );
    const [left, right] = entries;
    const page = authority.managementEntry(human, left.id);
    expect(page.conflicts).toHaveLength(1);
    expect(page.conflicts[0].peer.id).toBe(right.id);
    const confirmation = authority.reviewConfirmation(
      human,
      left.id,
      { expectedVersion: 1, disposition: "confirmed" },
      "browser",
    );
    expect(confirmation.conflicts[0].peer.id).toBe(right.id);
    const keep = authority.reviewKeepBoth(
      human,
      page.conflicts[0].id,
      "browser",
    );
    authority.confirmEntry(human, right.id, {
      expectedVersion: 1,
      disposition: "confirmed",
    });
    expect(() =>
      authority.approveConfirmation(
        human,
        confirmation.reviewId,
        confirmation.csrf,
        "browser",
      ),
    ).toThrow(AuthorityError);
    expect(() =>
      authority.approveKeepBoth(human, keep.reviewId, keep.csrf, "browser"),
    ).toThrow(AuthorityError);
    const fresh = authority.reviewKeepBoth(
      human,
      page.conflicts[0].id,
      "browser",
    );
    authority.approveKeepBoth(human, fresh.reviewId, fresh.csrf, "browser");
    expect(authority.managementEntry(human, left.id).conflicts).toEqual([]);
    expect(store.inspectEntry(left.id)!.record.relationships).toHaveLength(1);
    expect(store.inspectEntry(right.id)!.record.version).toBe(1);
    reopen();
    expect(authority.managementEntry(human, left.id).conflicts).toEqual([]);
  });

  it("commits one create, immutable revision and withdrawal with truthful provenance and stable grant ref", () => {
    const { grant, token } = issue();
    const before = store.inspectEntries().length;
    const create = release(commit(token, input(grant)));
    expect(create.status).toBe(201);
    expect(create.body).toMatchObject({
      ref: expect.stringMatching(/^r_/),
      version: 1,
      content: input(grant).content,
      standing: { assurance: "unverified", confirmed: false },
    });
    expect(create.body.id).toBeUndefined();
    expect(create.body.record).toBeUndefined();
    expect(authority.lastPossibleCopyUseUntil(human, grant.grantId)).toBe(
      create.body.useUntil,
    );
    const entry = store
      .inspectEntries()
      .find((e) => e.content.value === "private C4 statement")!;
    expect(store.inspectEntries()).toHaveLength(before + 1);
    expect(entry.record.provenance).toMatchObject({
      authorizedUnder: grant.grantId,
      submittedByClient: grant.client,
      assertedBy: { assurance: "unverified" },
      confirmations: [],
    });
    const revision = {
      purpose: "https://example.test/purpose/synthetic-review",
      expectedVersion: 1,
      content: { ...input(grant).content, value: "revised" },
      reason: "person corrected statement",
      record: { provenance: { source: "person-input" } },
    };
    const revised = release(
      commit(token, revision, undefined, "revise", create.body.ref),
    );
    expect(revised.body).toMatchObject({
      ref: create.body.ref,
      version: 2,
      content: revision.content,
    });
    expect(store.inspectEntry(entry.id, 1)!.content.value).toBe(
      "private C4 statement",
    );
    expect(() =>
      commit(token, revision, undefined, "revise", create.body.ref),
    ).toThrow(/conflict/i);
    const deleted = release(
      commit(
        token,
        {
          purpose: "https://example.test/purpose/synthetic-review",
          reason: "withdraw",
        },
        "withdraw-key",
        "withdraw",
        create.body.ref,
      ),
    );
    expect(deleted.body).toMatchObject({
      ref: create.body.ref,
      status: "deleted",
    });
    expect(() =>
      commit(
        token,
        { ...revision, expectedVersion: 2 },
        undefined,
        "revise",
        create.body.ref,
      ),
    ).toThrow(AuthorityError);
    reopen();
    expect(store.inspectEntry(entry.id)!.record.status).toBe("deleted");
    expect(store.inspectEntry(entry.id, 1)!.content.value).toBe(
      "private C4 statement",
    );
  });

  it("old read authority, another grant's ref and login alone cannot mutate", () => {
    const read = issue("a", [detail(["read"])]),
      write = issue(),
      other = issue();
    const before = store.inspectEntries().length;
    expect(() => commit(read.token, input(read.grant))).toThrow(AuthorityError);
    expect(() => commit(human, input(write.grant))).toThrow(AuthorityError);
    const created = release(commit(write.token, input(write.grant)));
    expect(() =>
      commit(
        other.token,
        {
          purpose: "https://example.test/purpose/synthetic-review",
          reason: "foreign ref",
        },
        undefined,
        "withdraw",
        created.body.ref,
      ),
    ).toThrow(AuthorityError);
    expect(store.inspectEntries()).toHaveLength(before + 1);
  });

  it("retains a candidate for exact keyed retry across lost reply and restart without a second event", () => {
    const { grant, token } = issue();
    const body = input(grant);
    const first = commit(token, body, "key");
    const expected = release(first);
    const events = store.inspectAudit();
    reopen();
    expect(release(commit(token, body, "key"))).toEqual(expected);
    expect(store.inspectAudit()).toEqual(events);
    expect(() => commit(token, { ...body, extension: true }, "key")).toThrow(
      /idempotency-conflict/,
    );
    expect(() =>
      commit(
        token,
        body,
        "key",
        "create",
        undefined,
        JSON.stringify(body) + " ",
      ),
    ).toThrow(/idempotency-conflict/);
    const other = issue();
    expect(() => commit(other.token, input(other.grant), "key")).toThrow(
      AuthorityError,
    );
  });

  it("returns only known completion after revoke, while a later retry is denied and remains consumed", () => {
    const { grant, token } = issue();
    const body = input(grant);
    const ticket = commit(token, body, "revoked");
    authority.revoke(human, grant.grantId);
    expect(release(ticket)).toMatchObject({
      status: 200,
      body: { outcome: "committed", representation: "not-included" },
    });
    expect(() => commit(token, body, "revoked")).toThrow(AuthorityError);
    reopen();
    expect(() => commit(token, body, "revoked")).toThrow(AuthorityError);
    expect(
      store
        .inspectEntries()
        .filter((e) => e.content.value === "private C4 statement"),
    ).toHaveLength(1);
  });

  it("sticky partial-policy invalidation survives narrowing, restoration and restart while another client stays eligible", () => {
    const a = issue("a", [
      detail(["read", "write"], {
        categories: ["general_preferences", "work_context"],
      }),
    ]);
    const b = issue("b");
    const body = input(a.grant),
      otherBody = input(b.grant);
    const prepared = commit(a.token, body, "policy");
    const unaffected = release(commit(b.token, otherBody, "policy"));
    authority.replacePolicy(human, {
      rules: [
        {
          operators: [config.clients[0].operator.id],
          categories: ["general_preferences"],
        },
      ],
      directives: [],
    });
    authority.replacePolicy(human, { rules: [], directives: [] });
    expect(release(prepared).body).toEqual({
      outcome: "committed",
      representation: "not-included",
    });
    store.close();
    const inspection = new DatabaseSync(
      path.join(paths().root, "entries.sqlite"),
      { readOnly: true },
    );
    try {
      const affected = inspection
        .prepare("SELECT * FROM mutation_receipts WHERE grant_id=?")
        .get(a.grant.grantId)!;
      expect(affected.invalidated).toBe(1);
      expect(affected.response).toBeNull();
      expect(String(affected.binding)).not.toContain(body.content.value);
      expect(String(affected.binding)).not.toContain(a.token);
      expect(
        inspection
          .prepare("SELECT response FROM mutation_receipts WHERE grant_id=?")
          .get(b.grant.grantId)!.response,
      ).not.toBeNull();
    } finally {
      inspection.close();
    }
    reopen();
    expect(() => commit(a.token, body, "policy")).toThrow(AuthorityError);
    expect(release(commit(b.token, otherBody, "policy"))).toEqual(unaffected);
  });

  describe("synthetic logical removal", () => {
    const target = () => ({ sandbox, root: path.join(sandbox, "removal") });
    const opts = () => ({ ...options(), logicalRemoval: true });
    const secret = "unique-erasure-canary";
    beforeEach(() => {
      store.close();
      store = SyntheticExperiment.create(target(), opts());
      authority = store.authorization(config, human);
      const r = authority.reviewBootstrap(human);
      authority.approveBootstrap(human, r.reviewId, r.digest);
    });
    function seed() {
      const { grant, token } = issue();
      const body = input(grant);
      body.content.value = secret;
      const created = release(commit(token, body, "key-canary"));
      const id = store
        .inspectAudit()
        .find(
          (e) =>
            e.grantId === grant.grantId && e.eventType === "context.created",
        )!.entryId;
      return { token, body, id, ref: created.body.ref, created };
    }
    function openAgain() {
      store.close();
      store = SyntheticExperiment.open(target(), opts());
      authority = store.authorization(config, human);
    }
    const completion =
      '{"outcome":"committed","representation":"not-included"}';
    // Cross a deadline during a SQLite lookup without a wall-clock sleep.
    // Scope the spy to one synchronous release.
    function delayQuery(
      matches: (sql: string) => boolean,
      deadline: number,
      work: () => void,
    ) {
      const prepare = DatabaseSync.prototype.prepare;
      const spy = jest
        .spyOn(DatabaseSync.prototype, "prepare")
        .mockImplementation(function (this: DatabaseSync, sql: string) {
          if (matches(sql)) now = deadline;
          return prepare.call(this, sql);
        });
      try {
        work();
        expect(now).toBe(deadline);
      } finally {
        spy.mockRestore();
      }
    }
    it.each([false, true])(
      "checks the copy deadline after the final removal lookup (retry=%s)",
      (retry) => {
        const { grant, token } = issue();
        const body = input(grant);
        let ticket = commit(token, body, "slow-lookup");
        if (retry) {
          expect(release(ticket).body.ref).toBeDefined();
          ticket = commit(token, body, "slow-lookup");
        }
        const send = jest.fn();
        // The first lookup precedes rendering. Only delay the final lookup.
        let rendered = false;
        delayQuery(
          (sql) => rendered && /FROM erased_entries WHERE/.test(sql),
          start + config.copyLifetimeMs,
          () => {
            authority.releaseWrite(ticket, send, (bytes: string) => {
              rendered = true;
              return bytes;
            });
            expect(send.mock.calls).toEqual([[200, completion]]);
          },
        );
      },
    );
    it("samples import session and recovery deadlines after checking the consumed review", () => {
      const anonymous = authority.beginBrowserSession();
      const { token } = authority.loginBrowser(
        anonymous.token,
        anonymous.csrf,
        human,
      );
      const review = authority.reviewImport(
        token,
        { export: authority.exportContext(human) },
        "browser",
      );
      const apply = () =>
        authority.applyImport(
          token,
          review.reviewId,
          review.csrf,
          "browser",
          review.subjects,
        );
      const original = apply(),
        retry = apply();
      const query = (sql: string) => /FROM management_reviews WHERE/.test(sql);
      delayQuery(query, Date.parse(review.expiresAt), () => {
        expect(() => authority.releaseImport(retry)).toThrow(AuthorityError);
      });
      delayQuery(query, start + 12 * 3600_000, () => {
        expect(authority.releaseImport(original)).toBe(false);
      });
    });
    it("rechecks logical removal during rendering of an original create", () => {
      const { grant, token } = issue();
      const body = input(grant);
      body.content.value = secret;
      const queued = commit(token, body);
      const id = store
        .inspectAudit()
        .find(
          (e) =>
            e.eventType === "context.created" && e.grantId === grant.grantId,
        )!.entryId;
      const ticket = authority.reviewLogicalRemoval(human, id);
      const send = jest.fn();
      let first = true;
      authority.releaseWrite(queued, send, (bytes: string) => {
        if (first) {
          first = false;
          authority.confirmLogicalRemoval(human, ticket);
        }
        return "rendered:" + bytes;
      });
      expect(store.inspectEntry(id)).toBeFalsy();
      expect(send.mock.calls).toEqual([[200, "rendered:" + completion]]);
    });
    it.each(["audit", "delegations"])(
      "reports unsupported %s without saving a review after logical removal",
      (source) => {
        const { id } = seed();
        const bundle = authority.exportContext(human, { include: "versions" });
        bundle[source] = [{ reason: secret }];
        authority.confirmLogicalRemoval(
          human,
          authority.reviewLogicalRemoval(human, id),
        );
        const blockers = [
          source === "audit"
            ? "source audit is unsupported"
            : "source delegations are unsupported",
        ];
        for (const value of [bundle, JSON.stringify(bundle)]) {
          expect(
            authority.reviewImport(human, { export: value }, "browser"),
          ).toEqual({ blockers });
        }
        const db = new DatabaseSync(
          path.join(target().root, "entries.sqlite"),
          { readOnly: true },
        );
        try {
          expect(
            db.prepare("SELECT count(*) AS n FROM management_reviews").get()?.n,
          ).toBe(0);
        } finally {
          db.close();
        }
      },
    );
    it("retires delayed representations, history and replay while preserving neighbors across reopen", () => {
      const { token, body, id, ref } = seed();
      const correction = {
        purpose: body.purpose,
        expectedVersion: 1,
        reason: secret + "-reason",
        content: { ...body.content, value: secret + "-new" },
        record: body.record,
      };
      const queued = commit(token, correction, "key-revise", "revise", ref);
      const retry = commit(token, correction, "key-revise", "revise", ref);
      const bundle = authority.exportContext(human, { include: "versions" });
      const other = bundle.entries.find((e: any) => e.id !== id);
      const review = () =>
        authority.reviewImport(human, { export: bundle }, "browser");
      const apply = (r: any) =>
        authority.applyImport(human, r.reviewId, r.csrf, "browser", r.subjects);
      const retire = withdrawalAttempt(id, 2);
      const old = review();
      const imported = apply(old);
      const pending = review();
      const read = authority.prepareRead(
        token,
        "get",
        { purpose: body.purpose },
        ref,
      );
      const ticket = authority.reviewLogicalRemoval(human, id);
      expect(() =>
        authority.confirmLogicalRemoval(human, { ...ticket }),
      ).toThrow(AuthorityError);
      authority.confirmLogicalRemoval(human, ticket);
      const original = jest.fn(),
        present = jest.fn((bytes: string) => bytes);
      authority.releaseWrite(queued, original, present);
      expect(present.mock.calls).toEqual([[completion]]);
      expect(original.mock.calls).toEqual([[200, completion]]);
      const send = jest.fn(),
        render = jest.fn();
      for (const ticket of [queued, retry])
        expect(() => authority.releaseWrite(ticket, send, render)).toThrow(
          AuthorityError,
        );
      expect(render).not.toHaveBeenCalled();
      expect(retire).toThrow(AuthorityError);
      expect(() => authority.releaseRead(read, send)).toThrow(AuthorityError);
      expect(send).not.toHaveBeenCalled();
      expect(authority.releaseImport(imported)).toBe(false);
      for (const r of [pending, old])
        expect(() => apply(r)).toThrow(AuthorityError);
      expect(() => authority.confirmLogicalRemoval(human, ticket)).toThrow(
        AuthorityError,
      );
      expect(store.inspectEntry(id)).toBeFalsy();
      expect(store.inspectEntry(other.id)).toEqual(other);
      const audit = store.inspectAudit();
      const revision = audit.find(
        (e) => e.eventType === "context.revised" && e.entryId === id,
      )!;
      expect(
        audit.find((e) => e.eventType === "context.logicalRemoval")?.data
          .redacted,
      ).toContain(revision.eventId);
      expect(
        audit.find((e) => e.eventType === "context.revised" && e.entryId === id)
          ?.data.reason,
      ).toBe("redacted on hard deletion");
      expect(
        audit.some(
          (e) => e.eventType === "context.logicalRemoval" && e.entryId === id,
        ),
      ).toBe(true);
      expect(
        JSON.stringify(
          authority.exportContext(human, { include: "versions,audit" }),
        ),
      ).not.toContain(secret);
      openAgain();
      expect(() => commit(token, body, "key-canary")).toThrow(AuthorityError);
      expect(() =>
        commit(
          token,
          { ...body, content: { ...body.content, value: "different" } },
          "key-canary",
        ),
      ).toThrow(AuthorityError);
      expect(() =>
        commit(token, correction, "key-revise", "revise", ref),
      ).toThrow(AuthorityError);
      const restore = structuredClone(bundle);
      const sibling = restore.entries.find(
        (e: any) => e.record.status === "active" && e.id !== id,
      );
      sibling.id = "urn:uuid:" + randomUUID();
      sibling.record.version = 1;
      sibling.content.value = "unaffected newcomer";
      restore.entries = [
        restore.entries.find((e: any) => e.id === id),
        sibling,
      ];
      restore.versions = restore.versions.filter((v: any) => v.id === id);
      restore.entries[0].subject.id = "urn:example:erased-current";
      restore.versions[0].subject.id = "urn:example:erased-history";
      const mixed = authority.reviewImport(
        human,
        { export: JSON.stringify(restore) },
        "browser",
      );
      expect(mixed.subjects).toEqual(
        expect.arrayContaining([
          "urn:example:erased-current",
          "urn:example:erased-history",
        ]),
      );
      expect(() => apply({ ...mixed, subjects: [restore.subject.id] })).toThrow(
        AuthorityError,
      );
      expect(mixed.outcomes).toContainEqual(
        expect.objectContaining({ id, outcome: "rejected" }),
      );
      expect(apply(mixed).outcomes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id, outcome: "rejected" }),
          { id: sibling.id, outcome: "imported" },
        ]),
      );
      expect(store.inspectEntry(sibling.id)!.content.value).toBe(
        "unaffected newcomer",
      );
      expect(store.inspectEntry(id)).toBeFalsy();
      store.close();
      const db = new DatabaseSync(path.join(target().root, "entries.sqlite"), {
        readOnly: true,
      });
      try {
        for (const { name } of db
          .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
          .all())
          expect(
            JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all()),
          ).not.toContain(secret);
      } finally {
        db.close();
      }
    });
    it.each(["before-authorized-commit", "after-data-commit"])(
      "recovers the pinned removal transaction after SIGKILL at %s",
      (point) => {
        const { id, token, body, created } = seed();
        const other = {
          ...body,
          content: { ...body.content, value: "independent" },
        };
        const retryOther = () => release(commit(token, other, "unrelated"));
        const receipt = retryOther();
        const original = store.inspectEntry(id);
        const bundle = authority.exportContext(human, { include: "versions" });
        const sibling = bundle.entries.find(
          (e: any) => e.id !== id && e.record.status === "active",
        );
        const neighbor = structuredClone(sibling);
        const prior = authority.reviewLogicalRemoval(human, id);
        store.close();
        const child = spawnSync(
          process.execPath,
          [path.join(__dirname, "remove-child.cjs")],
          {
            env: {},
            input: JSON.stringify({
              paths: target(),
              now,
              config,
              human,
              id,
              point,
            }),
            encoding: "utf8",
            timeout: 10000,
          },
        );
        expect(child.error).toBeUndefined();
        expect(child.stdout).toBe(point);
        expect(child.signal).toBe("SIGKILL");
        // spawnSync has reaped the original owner. No journal manipulation.
        openAgain();
        expect(() => authority.confirmLogicalRemoval(human, prior)).toThrow(
          AuthorityError,
        );
        const removals = () =>
          store
            .inspectAudit()
            .filter(
              (e) =>
                e.eventType === "context.logicalRemoval" && e.entryId === id,
            );
        expect(store.inspectEntry(neighbor.id)).toEqual(neighbor);
        expect(retryOther()).toEqual(receipt);
        if (point === "before-authorized-commit") {
          expect(store.inspectEntry(id)).toEqual(original);
          expect(removals()).toHaveLength(0);
          const entries = store.inspectEntries();
          const audit = store.inspectAudit();
          expect(release(commit(token, body, "key-canary"))).toEqual(created);
          expect(store.inspectEntries()).toEqual(entries);
          expect(store.inspectAudit()).toEqual(audit);
          return;
        }
        const checkRemoved = () => {
          expect(store.inspectEntry(id)).toBeFalsy();
          expect(removals()).toHaveLength(1);
          expect(() => commit(token, body, "key-canary")).toThrow(
            AuthorityError,
          );
          expect(() => commit(token, other, "key-canary")).toThrow(
            AuthorityError,
          );
          expect(
            JSON.stringify(
              authority.exportContext(human, { include: "versions,audit" }),
            ),
          ).not.toContain(secret);
        };
        checkRemoved();
        sibling.id = "urn:uuid:" + randomUUID();
        sibling.record.version = 1;
        sibling.content.value = "new arrival";
        bundle.entries = [
          bundle.entries.find((e: any) => e.id === id),
          sibling,
        ];
        bundle.versions = bundle.versions.filter((v: any) => v.id === id);
        const mixed = authority.reviewImport(
          human,
          { export: bundle },
          "browser",
        );
        const applied = authority.applyImport(
          human,
          mixed.reviewId,
          mixed.csrf,
          "browser",
          mixed.subjects,
        );
        expect(applied.outcomes).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id, outcome: "rejected" }),
            { id: sibling.id, outcome: "imported" },
          ]),
        );
        openAgain();
        expect(store.inspectEntry(sibling.id)!.content.value).toBe(
          "new arrival",
        );
        checkRemoved();
      },
    );

    it("keeps extended stores outside ordinary reset and refuses moved or substituted files", () => {
      const { id } = seed();
      authority.confirmLogicalRemoval(
        human,
        authority.reviewLogicalRemoval(human, id),
      );
      store.close();
      expect(() => resetSyntheticStore(target())).toThrow(
        /schema admission refused/,
      );
      const moved = path.join(sandbox, "moved");
      fs.renameSync(target().root, moved);
      expect(() =>
        SyntheticExperiment.open({ sandbox, root: moved }, opts()),
      ).toThrow();
      fs.renameSync(moved, target().root);
      openAgain();
      expect(store.inspectEntry(id)).toBeFalsy();
      store.close();
      const file = path.join(target().root, "entries.sqlite");
      const saved = path.join(sandbox, "original");
      fs.renameSync(file, saved);
      fs.copyFileSync(saved, file);
      expect(() => SyntheticExperiment.open(target(), opts())).toThrow(
        /ownership refused/,
      );
    });

    it("preserves policy and category history plus independent reviewed retries", () => {
      const { id } = seed();
      const person = authority.reviewPersonWrite(
        human,
        "create",
        input({ subject: { id: authority.accountId() } }),
        undefined,
        "browser",
      );
      const attempt = () =>
        release(
          authority.commitReviewedPersonWrite(
            human,
            person.reviewId,
            person.csrf,
            "browser",
            "separate",
          ),
        );
      const expected = attempt();
      setPrincipal(id, []);
      authority.editClassification(human, id, "categories", {
        expectedVersion: 1,
        categories: ["work_context"],
      });
      const facts = () =>
        store
          .inspectAudit()
          .filter(
            (e) =>
              e.entryId === id &&
              [
                "context.created",
                "context.restricted",
                "context.recategorized",
              ].includes(e.eventType),
          )
          .map((e) => ({
            id: e.eventId,
            version: e.data.version,
            from: e.data.from,
            to: e.data.to,
            rule: e.data.rule,
            usePolicy: e.data.usePolicy,
          }));
      const before = facts();
      expect(before).toHaveLength(3);
      authority.confirmLogicalRemoval(
        human,
        authority.reviewLogicalRemoval(human, id),
      );
      openAgain();
      expect(facts()).toEqual(before);
      expect(attempt()).toEqual(expected);
    });
    it("refuses a live narrowed grant without breaking its other reference", () => {
      const { id } = seed();
      const other = store
        .inspectEntries()
        .find(
          (e) =>
            e.id !== id &&
            e.record.status === "active" &&
            e.classification.categories.includes("general_preferences"),
        )!;
      const n = issue("b", [
        detail(["read"], { narrowedTo: { entryIds: [id, other.id] } }),
      ]);
      const projection = () => authority.ownGrant(n.grant.grantId, "b");
      const before = projection();
      expect(() => authority.reviewLogicalRemoval(human, id)).toThrow(
        AuthorityError,
      );
      openAgain();
      expect(projection()).toEqual(before);
      authority.revoke(human, n.grant.grantId);
      authority.confirmLogicalRemoval(
        human,
        authority.reviewLogicalRemoval(human, id),
      );
      expect(store.inspectEntry(other.id)).toEqual(other);
    });
    it("witnesses edits, invalidates across repositories, and preserves unrelated receipts", () => {
      const { token, body, id, ref } = seed();
      const other = {
        ...body,
        content: { ...body.content, value: "independent" },
      };
      const first = release(commit(token, other, "unrelated"));
      const stale = authority.reviewLogicalRemoval(human, id);
      const queued = commit(
        token,
        { purpose: body.purpose, expectedVersion: 1, reason: secret },
        "withdraw-canary",
        "withdraw",
        ref,
      );
      expect(() => authority.confirmLogicalRemoval(human, stale)).toThrow(
        AuthorityError,
      );
      const second = store.authorization(config, human);
      second.confirmLogicalRemoval(
        human,
        second.reviewLogicalRemoval(human, id),
      );
      expect(release(queued)).toEqual({
        status: 200,
        bytes: completion,
        body: JSON.parse(completion),
      });
      expect(release(commit(token, other, "unrelated"))).toEqual(first);
      expect(JSON.stringify(store.inspectAudit())).not.toContain(secret);
      const issued = store.inspectAudit().find((e) => e.data?.fixtureDigest);
      expect(issued).toBeDefined();
      const fixtureId = store
        .inspectAudit()
        .find((e) => e.data?.fixture)?.entryId;
      authority.confirmLogicalRemoval(
        human,
        authority.reviewLogicalRemoval(human, fixtureId),
      );
      openAgain();
      expect(store.inspectEntry(fixtureId)).toBeFalsy();
      expect(store.inspectAudit().some((e) => e.data?.fixtureDigest)).toBe(
        false,
      );
      store.close();
      expect(() => SyntheticExperiment.open(target(), options())).toThrow();
      const db = new DatabaseSync(path.join(target().root, "entries.sqlite"));
      try {
        expect(
          db.prepare("SELECT bundle FROM fixture_bootstrap").get()?.bundle,
        ).toBe("[]");
        expect(db.prepare("SELECT * FROM removal_permit").all()).toHaveLength(
          0,
        );
        expect(() => db.exec("UPDATE audit_events SET event='{}'")).toThrow();
        expect(() =>
          db.exec("UPDATE mutation_receipts SET binding='{}'"),
        ).toThrow();
        expect(() => db.exec("DELETE FROM erased_entries")).toThrow();
        expect(() => db.exec("DELETE FROM entry_versions")).toThrow();
        const rows = db
          .prepare(
            "SELECT binding,response FROM mutation_receipts WHERE invalidated=1",
          )
          .all();
        expect(rows.length).toBeGreaterThan(0);
        for (const row of rows) {
          expect(row.response).toBeNull();
          expect(Object.keys(JSON.parse(String(row.binding))).sort()).toEqual([
            "committed",
            "entryId",
            "operation",
            "target",
          ]);
        }
      } finally {
        db.close();
      }
    });
    it("refuses to remove an entry with an unclassifiable receipt", () => {
      const { id } = seed();
      store.close();
      const db = new DatabaseSync(path.join(target().root, "entries.sqlite"));
      try {
        const trigger = db
          .prepare(
            "SELECT sql FROM sqlite_schema WHERE name='receipt_binding_immutable'",
          )
          .get()!;
        db.exec(
          "BEGIN; DROP TRIGGER receipt_binding_immutable; UPDATE mutation_receipts SET binding=json_remove(binding,'$.entryId')",
        );
        db.exec(String(trigger.sql));
        db.exec("COMMIT");
      } finally {
        db.close();
      }
      openAgain();
      expect(() => authority.reviewLogicalRemoval(human, id)).toThrow(
        AuthorityError,
      );
      expect(store.inspectEntry(id)!.content.value).toBe(secret);
    });
    it("requires fresh human confirmation and rolls back a failure before audit", () => {
      const { token, id } = seed();
      expect(() => authority.reviewLogicalRemoval(token, id)).toThrow(
        AuthorityError,
      );
      const review = () => authority.reviewLogicalRemoval(human, id);
      const stale = review();
      now += 60_000;
      expect(() => authority.confirmLogicalRemoval(human, stale)).toThrow(
        AuthorityError,
      );
      const nearExpiry = review();
      clockBeforeCommit = now + 60_000;
      expect(() => authority.confirmLogicalRemoval(human, nearExpiry)).toThrow(
        AuthorityError,
      );
      expect(store.inspectEntry(id)!.content.value).toBe(secret);
      const fresh = review();
      failAt = "before-audit";
      expect(() => authority.confirmLogicalRemoval(human, fresh)).toThrow();
      failAt = undefined;
      openAgain();
      expect(store.inspectEntry(id)!.content.value).toBe(secret);
      expect(
        store
          .inspectAudit()
          .some((e) => e.eventType === "context.logicalRemoval"),
      ).toBe(false);
    });
  });
  function personWithdraw(id: string, expectedVersion = 1) {
    return withdrawalAttempt(id, expectedVersion)();
  }
  function withdrawalAttempt(id: string, expectedVersion = 1) {
    const review = authority.reviewPersonWrite(
      human,
      "withdraw",
      {
        purpose: PURPOSES[0].code,
        reason: "Withdraw selected entry",
        expectedVersion,
      },
      id,
      "browser",
    );
    expect(review.access[0].narrowedTo).toEqual({ entryIds: [id] });
    return () =>
      release(
        authority.commitReviewedPersonWrite(
          human,
          review.reviewId,
          review.csrf,
          "browser",
          "person-withdraw-" + id,
        ),
      );
  }
  it("requires an explicit reviewed write grant to withdraw outside a conflict, including entries blocked for every use", () => {
    const a = issue(),
      body = input(a.grant, { narrowPurposes: [] });
    release(commit(a.token, body));
    const e = store
      .inspectEntries()
      .find(
        (entry) => entry.record.provenance.authorizedUnder === a.grant.grantId,
      )!;
    for (const action of ["reviewConfirmation", "confirmEntry"])
      expect(() =>
        authority[action](
          human,
          e.id,
          { expectedVersion: 1, disposition: "rejected" },
          "browser",
        ),
      ).toThrow(AuthorityError);
    expect(store.inspectEntry(e.id)!.record.status).toBe("active");
    const withdraw = withdrawalAttempt(e.id);
    const original = withdraw();
    expect(original.body).toEqual({
      entryId: e.id,
      status: "deleted",
      timestamp: expect.any(String),
    });
    expect(original.body).not.toHaveProperty("ref");
    reopen();
    expect(withdraw()).toEqual(original);
    expect(
      store.inspectAudit().filter((e) => e.eventType === "context.withdrawn"),
    ).toHaveLength(1);
    expect(store.inspectEntry(e.id)!.record.provenance.confirmations).toEqual(
      [],
    );
    const withdrawal = store
      .inspectAudit()
      .find((x) => x.eventType === "context.withdrawn" && x.entryId === e.id)!;
    expect(withdrawal.purpose).toBe(PURPOSES[0].code);
    expect(withdrawal.grantId).toEqual(expect.any(String));
  });
  it.each([1, 2])(
    "refuses a prepared historical read after metadata-only rule change and restoration on version %i",
    (version) => {
      const { token, grant } = issue(),
        allowed = [PURPOSES[0].code, PURPOSES[1].code];
      const body = input(grant, { narrowPurposes: allowed });
      const { ref } = release(commit(token, body)).body;
      const id = store
        .inspectEntries()
        .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!.id;
      release(
        commit(
          token,
          {
            purpose: body.purpose,
            expectedVersion: 1,
            reason: "Correct",
            content: body.content,
            record: body.record,
          },
          "newer",
          "revise",
          ref,
        ),
      );
      const update = (permittedPurposes: string[]) => {
        const old = authority.principalRule(human, id, version);
        authority.editPrincipalRule(human, id, {
          version,
          expectedVersion: 2,
          rule: "principal",
          expectedRuleToken: old.ruleToken,
          permittedPurposes,
        });
      };
      const prepare = () =>
        authority.prepareRead(
          token,
          "get",
          { version: 1, purpose: body.purpose },
          ref,
        );
      const noChange = prepare();
      update([...allowed].reverse());
      let read: any;
      authority.releaseRead(noChange, (bytes: string) => {
        read = JSON.parse(bytes);
      });
      expect(read.entry.classification.permittedPurposes).toEqual(allowed);
      const stale = prepare();
      update(allowed.slice(0, 1));
      update(allowed);
      const delivered = jest.fn();
      expect(() => authority.releaseRead(stale, delivered)).toThrow(
        AuthorityError,
      );
      expect(delivered).not.toHaveBeenCalled();
      authority.releaseRead(prepare(), delivered);
      expect(delivered).toHaveBeenCalledTimes(1);
    },
  );
  it("invalidates changed projection bytes even when the requested purpose stays allowed", () => {
    const a = issue("a"),
      allowed = [PURPOSES[0].code, PURPOSES[1].code],
      body = input(a.grant, { narrowPurposes: allowed });
    const prepared = commit(a.token, body, "projection"),
      entry = store
        .inspectEntries()
        .find((e) => e.record.provenance.authorizedUnder === a.grant.grantId)!;
    const update = (permittedPurposes: string[]) => {
      const view = authority.principalRule(human, entry.id);
      return authority.editPrincipalRule(human, entry.id, {
        version: 1,
        rule: "principal",
        expectedVersion: 1,
        expectedRuleToken: view.ruleToken,
        permittedPurposes,
      });
    };
    const prior = authority.principalRule(human, entry.id);
    expect(update([...allowed].reverse())).toEqual(prior);
    expect(
      release(commit(a.token, body, "projection")).body.classification
        .permittedPurposes,
    ).toEqual(allowed);
    const replay = commit(a.token, body, "projection");
    update(allowed.slice(0, 1));
    update(allowed);
    expect(release(prepared).body).toEqual({
      outcome: "committed",
      representation: "not-included",
    });
    expect(() => release(replay)).toThrow(AuthorityError);
    reopen();
    expect(() => commit(a.token, body, "projection")).toThrow(AuthorityError);
  });
  it("keeps per-version policy invalidation after restoration and restart without affecting another purpose", () => {
    const a = issue("a", [
        detail(["read", "write"], { purposes: [PURPOSES[1]] }),
      ]),
      b = issue("b"),
      body = input(a.grant),
      otherBody = input(b.grant),
      original = commit(a.token, body, "assertion-purpose"),
      unaffected = release(commit(b.token, otherBody, "assertion-purpose"));
    const entry = store
      .inspectEntries()
      .find((e) => e.record.provenance.authorizedUnder === a.grant.grantId)!;
    // Give B a reference to the same entry, so it is an actual unaffected context.
    const read = authority.prepareRead(b.token, "query", {
      query: "private C4 statement",
      purpose: PURPOSES[0].code,
    });
    authority.releaseRead(read, () => {});
    const preparedReplay = commit(a.token, body, "assertion-purpose");
    for (const permittedPurposes of [[PURPOSES[0].code], null]) {
      const v = authority.principalRule(human, entry.id);
      authority.editPrincipalRule(human, entry.id, {
        version: 1,
        expectedVersion: 1,
        rule: "principal",
        expectedRuleToken: v.ruleToken,
        permittedPurposes,
      });
    }
    expect(release(original).body).toEqual({
      outcome: "committed",
      representation: "not-included",
    });
    expect(() => release(preparedReplay)).toThrow(new AuthorityError("denied"));
    reopen();
    const audit = store.inspectAudit();
    expect(() => commit(a.token, body, "assertion-purpose")).toThrow(
      new AuthorityError("denied"),
    );
    expect(release(commit(b.token, otherBody, "assertion-purpose"))).toEqual(
      unaffected,
    );
    expect(store.inspectAudit()).toEqual(audit);
  });

  it.each(["categories", "purposes"])(
    "preserves replay across equivalent %s updates",
    (kind) => {
      const { grant, token } = issue("a", [
        detail(["read", "write"], {
          categories: ["general_preferences", "work_context"],
        }),
      ]);
      const body = input(grant, {
        classification: { categories: ["general_preferences", "work_context"] },
      });
      const original = release(commit(token, body, "unchanged"));
      const entry = store
        .inspectEntries()
        .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!;
      if (kind === "categories")
        authority.editClassification(human, entry.id, kind, {
          expectedVersion: 1,
          categories: ["work_context", "general_preferences"],
        });
      else
        authority.editPrincipalRule(human, entry.id, {
          expectedVersion: 1,
          version: 1,
          rule: "principal",
          expectedRuleToken: authority.principalRule(human, entry.id).ruleToken,
          permittedPurposes: null,
        });
      reopen();
      expect(release(commit(token, body, "unchanged"))).toEqual(original);
    },
  );

  it.each(["copy", "token"])(
    "classifies a %s deadline crossing at the last replay handoff",
    (deadline) => {
      const { grant } = issue();
      const token = tokenFor(grant, deadline === "token" ? 1 : 3600),
        body = input(grant);
      release(commit(token, body, "boundary"));
      const ticket = commit(token, body, "boundary");
      const representation = authority.writeRepresentation.bind(authority);
      authority.writeRepresentation = (...args: any[]) => {
        const result = representation(...args);
        now = start + 1000;
        return result;
      };
      if (deadline === "token")
        expect(() => release(ticket)).toThrow(
          new AuthorityError("unauthenticated"),
        );
      else
        expect(release(ticket)).toMatchObject({
          status: 200,
          body: { outcome: "committed", representation: "not-included" },
        });
    },
  );

  it.each(
    ["revise", "relationship"].flatMap((kind) =>
      ["person-withdrawn", "deleted"].flatMap((state) =>
        ["admission", "handoff"].map((boundary) => ({ kind, state, boundary })),
      ),
    ),
  )(
    "checks the attempted $kind target when $state at conflict $boundary",
    ({ kind, state, boundary }) => {
      const { grant, token } = issue(),
        body = input(grant);
      release(commit(token, body, "historical-key"));
      const target = release(
        commit(
          token,
          input(grant, {
            content: { ...body.content, value: "Other synthetic target" },
          }),
          "target-key",
        ),
      );
      const id = store
        .inspectEntries()
        .find((e) => e.content.value === "Other synthetic target")!.id;
      const request =
        kind === "revise"
          ? {
              purpose: body.purpose,
              expectedVersion: 1,
              content: body.content,
              reason: "Correction",
              record: body.record,
            }
          : {
              ...body,
              record: {
                ...body.record,
                relationships: [
                  { type: "derivedFrom", target: target.body.ref },
                ],
              },
            };
      const attempt = () =>
        commit(
          token,
          request,
          "historical-key",
          kind === "revise" ? "revise" : "create",
          kind === "revise" ? target.body.ref : undefined,
        );
      const conflict = () => {
        try {
          attempt();
        } catch (error) {
          return error;
        }
        throw new Error("Expected a historical conflict");
      };
      const live = conflict();
      expect((live as Error).message).toBe("idempotency-conflict");
      expect(() => authority.releaseWriteConflict(live)).not.toThrow();
      const prepared = boundary === "handoff" ? conflict() : undefined;
      if (state === "person-withdrawn") personWithdraw(id);
      else
        release(
          commit(
            token,
            {
              purpose: "https://example.test/purpose/synthetic-review",
              reason: "Withdraw target",
            },
            "withdraw-target",
            "withdraw",
            target.body.ref,
          ),
        );
      const audit = store.inspectAudit();
      if (boundary === "admission")
        expect(attempt).toThrow(new AuthorityError("denied"));
      else
        expect(() => authority.releaseWriteConflict(prepared)).toThrow(
          new AuthorityError("denied"),
        );
      expect(store.inspectAudit()).toEqual(audit);
    },
  );

  it.each(
    ["person-withdrawn", "deleted"].flatMap((state) =>
      ["admission", "handoff"].map((boundary) => ({ state, boundary })),
    ),
  )(
    "checks an exact retry's related target when $state at $boundary",
    ({ state, boundary }) => {
      const { grant, token } = issue(),
        body = input(grant);
      const target = release(commit(token, body, "related-target"));
      const id = store
        .inspectEntries()
        .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!.id;
      const request = input(grant, {
        content: { ...body.content, value: "Derived synthetic statement" },
        record: {
          ...body.record,
          relationships: [{ type: "derivedFrom", target: target.body.ref }],
        },
      });
      const original = release(commit(token, request, "exact-related"));
      expect(release(commit(token, request, "exact-related"))).toEqual(
        original,
      );
      const prepared =
        boundary === "handoff"
          ? commit(token, request, "exact-related")
          : undefined;
      if (state === "person-withdrawn") personWithdraw(id);
      else
        release(
          commit(
            token,
            {
              purpose: "https://example.test/purpose/synthetic-review",
              reason: "Withdraw target",
            },
            "withdraw-related",
            "withdraw",
            target.body.ref,
          ),
        );
      const audit = store.inspectAudit();
      if (prepared)
        expect(() => release(prepared)).toThrow(new AuthorityError("denied"));
      reopen();
      expect(() => commit(token, request, "exact-related")).toThrow(
        new AuthorityError("denied"),
      );
      expect(store.inspectAudit()).toEqual(audit);
    },
  );

  function setPrincipal(id: string, permittedPurposes: string[] | null) {
    const view = authority.principalRule(human, id);
    authority.editPrincipalRule(human, id, {
      version: view.version,
      expectedVersion: view.latestVersion,
      expectedRuleToken: view.ruleToken,
      rule: "principal",
      permittedPurposes,
    });
  }

  it("replaces a use-blocked target without disclosing it or relaxing other links", () => {
    const { grant, token } = issue();
    const body = input(grant);
    const target = release(commit(token, body));
    const id = store
      .inspectEntries()
      .find((e) => e.content.value === body.content.value)!.id;
    const inherited = [PURPOSES[1].code];
    setPrincipal(id, inherited);
    const other = issue("b");
    const replace = { type: "supersedes", target: target.body.ref };
    const request = (relationships: any[]) =>
      input(grant, {
        content: { ...body.content, value: "Restricted replacement" },
        record: { ...body.record, relationships },
      });
    const audit = store.inspectAudit();
    for (const links of [
      [{ ...replace, type: "derivedFrom" }],
      [replace, { ...replace, type: "contradicts" }],
      [{ ...replace, target: id }],
    ])
      expect(() => commit(token, request(links), "restricted")).toThrow(
        new AuthorityError("denied"),
      );
    expect(() =>
      commit(other.token, {
        ...request([replace]),
        subject: other.grant.subject,
      }),
    ).toThrow(new AuthorityError("denied"));
    expect(store.inspectAudit()).toEqual(audit);
    const attempt = () =>
      release(commit(token, request([replace]), "restricted"));
    const result = attempt();
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      outcome: "committed",
      representation: "not-included",
    });
    reopen();
    expect(attempt()).toEqual(result);
    expect(store.inspectEntry(id)!.record.status).toBe("deprecated");
    const replacements = store
      .inspectEntries()
      .filter((e) => e.content.value === "Restricted replacement");
    expect(replacements).toHaveLength(1);
    expect(replacements[0].usePolicy.rules.principal.permittedPurposes).toEqual(
      inherited,
    );
    expect(
      store.inspectAudit().filter((e) => e.data.supersedes?.includes(id)),
    ).toHaveLength(1);
  });

  it("requires known peer policy for new inheritance without recomputing a committed replacement", () => {
    const { grant, token } = issue();
    const body = input(grant);
    const target = release(commit(token, body)).body.ref;
    const peer = store
      .inspectEntries()
      .find((e) => e.content.value === body.content.value)!;
    const request = input(grant, {
      content: { ...body.content, value: "Originally unrestricted" },
      record: {
        ...body.record,
        relationships: [{ type: "supersedes", target }],
      },
    });
    const first = release(commit(token, request, "original"));
    expect(first.status).toBe(201);
    store.close();
    const db = new DatabaseSync(path.join(paths().root, "entries.sqlite"));
    try {
      expect(
        db
          .prepare(
            "DELETE FROM version_policies WHERE entry_id=? AND version=1",
          )
          .run(peer.id).changes,
      ).toBe(1);
    } finally {
      db.close();
    }
    reopen();
    const before = store.inspectAudit();
    expect(() => commit(token, request, "fresh")).toThrow(
      new AuthorityError("denied"),
    );
    expect(release(commit(token, request, "original"))).toEqual(first);
    expect(store.inspectAudit()).toEqual(before);
  });

  it.each(["deprecated", "expired", "conflicted", "deleted"])(
    "checks a retained %s target separately from disclosure on replacement",
    (state) => {
      const { grant, token } = issue();
      const body = input(grant);
      const target = release(
        commit(token, {
          ...(state === "conflicted" ? modelInput(grant, "email") : body),
          narrowPurposes: [body.purpose],
          ...(state === "expired"
            ? {
                assertion: {
                  ...body.assertion,
                  validUntil: new Date(start + 1000).toISOString(),
                },
              }
            : {}),
        }),
      );
      const id = store
        .inspectEntries()
        .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!.id;
      const linked = (type: string, value: string) =>
        input(grant, {
          content: { ...body.content, value },
          record: {
            ...body.record,
            relationships: [{ type, target: target.body.ref }],
          },
        });
      if (state === "expired") now += 1000;
      else if (state === "deleted") personWithdraw(id);
      else if (state === "conflicted")
        release(commit(token, modelInput(grant, "phone", "two")));
      else release(commit(token, linked("supersedes", "Earlier peer")));
      expect(store.inspectEntry(id)!.record.status).toBe(state);
      const attempt = () =>
        commit(
          token,
          linked("supersedes", "Fresh replacement"),
          "replace-held",
        );
      if (state === "deleted") {
        expect(attempt).toThrow(new AuthorityError("denied"));
        return;
      }
      const result = release(attempt());
      expect(result.body.classification.permittedPurposes).toEqual([
        body.purpose,
      ]);
      reopen();
      expect(release(attempt())).toEqual(result);
      if (state === "expired")
        expect(store.inspectEntry(id)!.record.deprecated).toBe(true);
      else expect(store.inspectEntry(id)!.record.status).toBe("deprecated");
    },
  );

  it.each([false, true])(
    "keeps informational expiry on a replacement only when also cited (mixed=%s)",
    (mixed) => {
      const { grant, token } = issue();
      const body = input(grant);
      const peer = release(
        commit(
          token,
          input(grant, {
            assertion: {
              ...body.assertion,
              validUntil: new Date(start + 500).toISOString(),
            },
          }),
        ),
      );
      const target = peer.body.ref;
      const request = input(grant, {
        content: { ...body.content, value: "Time-limited peer" },
        record: {
          ...body.record,
          relationships: [
            ...(mixed ? [{ type: "derivedFrom", target }] : []),
            { type: "supersedes", target },
          ],
        },
      });
      const attempt = () => commit(token, request, "expiry");
      if (!mixed) clockBeforeCommit = start + 500;
      const first = release(attempt());
      expect(first.status).toBe(201);
      expect(release(attempt())).toEqual(first);
      if (mixed) {
        const prepared = attempt();
        now = start + 500;
        expect(() => release(prepared)).toThrow(new AuthorityError("denied"));
        expect(attempt).toThrow(new AuthorityError("denied"));
      }
    },
  );

  it.each([false, true])(
    "does not excuse a later version's deprecation for an informational link (mixed=%s)",
    (mixed) => {
      const { grant, token } = issue();
      const body = input(grant);
      const target = release(commit(token, body)).body.ref;
      const replacement = (value: string, cite: boolean) =>
        input(grant, {
          content: { ...body.content, value },
          record: {
            ...body.record,
            relationships: [
              { type: "supersedes", target },
              ...(cite ? [{ type: "derivedFrom", target }] : []),
            ],
          },
        });
      const original = replacement("Replaces version one", mixed);
      const attempt = () => commit(token, original, "earlier");
      const changed = () => commit(token, body, "earlier");
      const first = release(attempt());
      expect(first.status).toBe(201);
      expect(release(attempt())).toEqual(first);
      release(
        commit(
          token,
          {
            purpose: body.purpose,
            expectedVersion: 1,
            reason: "New statement",
            content: { ...body.content, value: "Version two" },
            record: body.record,
          },
          undefined,
          "revise",
          target,
        ),
      );
      const prepared = attempt();
      expect(changed).toThrow("idempotency-conflict");
      release(commit(token, replacement("Replaces version two", false)));
      if (mixed)
        expect(() => release(prepared)).toThrow(new AuthorityError("denied"));
      else expect(release(prepared)).toEqual(first);
      reopen();
      if (mixed) {
        expect(attempt).toThrow(new AuthorityError("denied"));
        expect(changed).toThrow(new AuthorityError("denied"));
      } else {
        expect(release(attempt())).toEqual(first);
        expect(changed).toThrow("idempotency-conflict");
      }
    },
  );

  it("recovers a committed replacement until current target authority is lost", () => {
    const { grant, token } = issue(),
      body = input(grant);
    const target = release(commit(token, body, "superseded-target"));
    const request = input(grant, {
      content: { ...body.content, value: "Replacement synthetic statement" },
      record: {
        ...body.record,
        relationships: [{ type: "supersedes", target: target.body.ref }],
      },
    });
    const attempt = () => commit(token, request, "exact-supersedes");
    const changed = () => commit(token, body, "exact-supersedes");
    const original = release(attempt());
    expect(original.status).toBe(201);
    const audit = store.inspectAudit();
    reopen();
    expect(release(attempt())).toEqual(original);
    expect(changed).toThrow("idempotency-conflict");
    expect(store.inspectAudit()).toEqual(audit);
    const queued = attempt();
    const id = store
      .inspectEntries()
      .find((e) => e.content.value === body.content.value)!.id;
    authority.editClassification(human, id, "categories", {
      expectedVersion: 1,
      categories: ["work_context"],
    });
    expect(() => release(queued)).toThrow(new AuthorityError("denied"));
    expect(changed).toThrow(new AuthorityError("denied"));
    expect(attempt).toThrow(new AuthorityError("denied"));
  });

  it.each([false, true])(
    "checks withdrawal permission without projecting a list (loss=%s)",
    (loss) => {
      const { grant, token } = issue();
      const body = input(grant);
      const first = release(commit(token, body));
      const id = store
        .inspectEntries()
        .find((e) => e.content.value === body.content.value)!.id;
      const attempt = () =>
        commit(
          token,
          { purpose: body.purpose, reason: "Withdraw" },
          "withdraw-list",
          "withdraw",
          first.body.ref,
        );
      const ticket = attempt();
      if (loss) setPrincipal(id, []);
      setPrincipal(id, [body.purpose]);
      const result = release(ticket);
      reopen();
      if (loss) {
        expect(result.body).toEqual({
          outcome: "committed",
          representation: "not-included",
        });
        expect(attempt).toThrow(new AuthorityError("denied"));
      } else {
        expect(result.body).toEqual({
          ref: first.body.ref,
          status: "deleted",
          timestamp: new Date(start).toISOString(),
        });
        expect(release(attempt())).toEqual(result);
      }
    },
  );

  it("authorizes the original receipt before revealing a changed-body key conflict", () => {
    const a = issue("a", [
      detail(["read", "write"], {
        categories: ["general_preferences", "work_context"],
      }),
    ]);
    const body = input(a.grant),
      changed = input(a.grant, {
        classification: { categories: ["work_context"] },
      });
    release(commit(a.token, body, "receipt"));
    expect(() => commit(a.token, changed, "receipt")).toThrow(
      "idempotency-conflict",
    );
    authority.replacePolicy(human, {
      rules: [
        {
          operators: [config.clients[0].operator.id],
          categories: ["general_preferences"],
        },
      ],
      directives: [],
    });
    expect(() => commit(a.token, changed, "receipt")).toThrow(
      new AuthorityError("denied"),
    );
    authority.replacePolicy(human, { rules: [], directives: [] });
    reopen();
    expect(() => commit(a.token, changed, "receipt")).toThrow(
      new AuthorityError("denied"),
    );
    // Lifecycle denial is independent of sticky permission invalidation.
    const fresh = release(commit(a.token, body, "lifecycle"));
    release(
      commit(
        a.token,
        { purpose: PURPOSES[0].code, expectedVersion: 1, reason: "withdraw" },
        undefined,
        "withdraw",
        fresh.body.ref,
      ),
    );
    expect(() => commit(a.token, changed, "lifecycle")).toThrow(
      new AuthorityError("denied"),
    );
  });

  it("token and copy expiry yield minimal success; a fresh token cannot extend the original copy", () => {
    const { grant } = issue();
    const token = tokenFor(grant, 1),
      body = input(grant);
    const prepared = commit(token, body, "expired-token");
    now += 1000;
    expect(release(prepared).body).toEqual({
      outcome: "committed",
      representation: "not-included",
    });
    reopen();
    const fresh = tokenFor(grant);
    expect(release(commit(fresh, body, "expired-token"))).toMatchObject({
      status: 200,
      body: { outcome: "committed", representation: "not-included" },
    });
  });

  it("replays a still-live candidate under a refreshed unchanged grant after original minimal completion", () => {
    const { grant } = issue();
    now += 500;
    const token = tokenFor(grant, 1),
      body = input(grant),
      before = store.inspectEntries().length;
    const prepared = commit(token, body, "short-token-live-copy");
    now += 500; // Token expires at the second boundary; the copy has 500 ms left.
    expect(release(prepared).body).toEqual({
      outcome: "committed",
      representation: "not-included",
    });
    reopen();
    const fresh = tokenFor(grant),
      events = store.inspectAudit(),
      replay = release(commit(fresh, body, "short-token-live-copy"));
    expect(replay.status).toBe(201);
    expect(replay.body.content).toEqual(body.content);
    expect(replay.body.useUntil).toBe(new Date(start + 1500).toISOString());
    expect(replay.body.ref).toMatch(/^r_/);
    expect(replay.body.id).toBeUndefined();
    expect(store.inspectEntries()).toHaveLength(before + 1);
    expect(store.inspectAudit()).toEqual(events);
    now += 500;
    expect(release(commit(fresh, body, "short-token-live-copy"))).toMatchObject(
      {
        status: 200,
        body: { outcome: "committed", representation: "not-included" },
      },
    );
    expect(store.inspectAudit()).toEqual(events);
  });

  it.each(["before-commit", "after-data-commit"])(
    "does not falsely acknowledge uncertain %s; retry recovers exactly one mutation",
    (point) => {
      const { grant, token } = issue();
      const body = input(grant);
      const before = store.inspectEntries().length;
      failAt = point;
      expect(() => commit(token, body, "failure")).toThrow();
      failAt = undefined;
      reopen();
      expect(store.inspectEntries()).toHaveLength(
        before + (point === "after-data-commit" ? 1 : 0),
      );
      expect(release(commit(token, body, "failure")).body.content).toEqual(
        body.content,
      );
      expect(store.inspectEntries()).toHaveLength(before + 1);
    },
  );

  it("checks token expiry at the last cancellable boundary, but truthfully acknowledges a known commit crossing expiry", () => {
    const { grant } = issue();
    const token = tokenFor(grant, 1),
      body = input(grant);
    const before = store.inspectEntries().length;
    clockBeforeCommit = start + 1000;
    expect(() => commit(token, body, "pre-expiry")).toThrow(AuthorityError);
    expect(store.inspectEntries()).toHaveLength(before);
    const fresh = tokenFor(grant, 1);
    clockAtCommit = now + 1000;
    const known = commit(fresh, body, "slow-commit");
    expect(release(known).body).toEqual({
      outcome: "committed",
      representation: "not-included",
    });
    expect(store.inspectEntries()).toHaveLength(before + 1);
  });

  it("expired original copies use minimal original and exact retry replies without repeating the write", () => {
    const { grant, token } = issue();
    const body = input(grant);
    // Copy deadline is shorter than the still-valid token/grant; isolate this release gate.
    const ticket = commit(token, body, "copy");
    now += 1000;
    expect(release(ticket).body).toEqual({
      outcome: "committed",
      representation: "not-included",
    });
    reopen();
    const events = store.inspectAudit();
    expect(release(commit(tokenFor(grant), body, "copy"))).toMatchObject({
      status: 200,
      body: { outcome: "committed", representation: "not-included" },
    });
    expect(store.inspectAudit()).toEqual(events);
  });
  it("checks the original copy deadline again when releasing an already prepared retry", () => {
    const { grant, token } = issue(),
      body = input(grant);
    release(commit(token, body, "retry-copy"));
    now += 500;
    const prepared = commit(token, body, "retry-copy"),
      events = store.inspectAudit();
    now += 500;
    expect(release(prepared)).toMatchObject({
      status: 200,
      body: { outcome: "committed", representation: "not-included" },
    });
    expect(store.inspectAudit()).toEqual(events);
  });

  it("valid revision of expired content is allowed while deleted content cannot revive", () => {
    const { grant, token } = issue();
    const body = input(grant, {
      assertion: {
        declarationType: "person-declared",
        validUntil: new Date(now + 1000).toISOString(),
      },
    });
    const first = release(commit(token, body));
    now += 1000;
    expect(() => commit(token, body)).toThrow();
    const revised = release(
      commit(
        token,
        {
          purpose: body.purpose,
          expectedVersion: 1,
          reason: "fresh statement",
          content: body.content,
          assertion: { declarationType: "person-declared" },
          record: body.record,
        },
        undefined,
        "revise",
        first.body.ref,
      ),
    );
    expect(revised.body.version).toBe(2);
    expect(revised.body.assertion.validUntil).toBeUndefined();
  });

  it("preserves extensions but rejects provider-owned authority and writes outside all category/purpose/reach bounds", () => {
    const { grant, token } = issue();
    const base = input(grant);
    const before = store.inspectEntries().length;
    for (const body of [
      {
        ...base,
        classification: { categories: ["general_preferences", "work_context"] },
      },
      { ...base, purpose: PURPOSES[1].code },
      { ...base, record: { ...base.record, version: 8 } },
      {
        ...base,
        record: {
          provenance: {
            ...base.record.provenance,
            authorizedUnder: grant.grantId,
          },
        },
      },
      {
        ...base,
        record: {
          provenance: {
            ...base.record.provenance,
            assertedBy: { id: grant.subject.id, assurance: "authenticated" },
          },
        },
      },
      {
        ...base,
        classification: {
          ...base.classification,
          permittedPurposes: [PURPOSES[0].code],
        },
      },
      { ...base, record: { ...base.record, conversion: { from: "forged" } } },
    ])
      expect(() => commit(token, body, "invalid")).toThrow();
    expect(store.inspectEntries()).toHaveLength(before);
    const extension = { nested: [null, true, 7, "7", { unknown: "kept" }] };
    const good = {
      ...base,
      extension,
      subject: { ...base.subject, extension },
      content: { ...base.content, extension },
      assertion: { ...base.assertion, extension },
      evidence: [{ role: "supports", type: "urn:example:opaque", extension }],
      record: {
        ...base.record,
        extension,
        provenance: {
          ...base.record.provenance,
          assertedBy: { id: base.subject.id, extension },
        },
      },
    };
    const result = release(commit(token, good, "invalid"));
    expect(result.body.content.extension).toEqual(extension);
    const entry = store
      .inspectEntries()
      .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!;
    expect(entry.extension).toEqual(extension);
    expect(entry.record.extension).toEqual(extension);
    expect(entry.subject.extension).toEqual(extension);
    expect(entry.record.provenance.assertedBy.extension).toEqual(extension);
    const narrowed = issue("a", [
      detail(["read", "write"], { narrowedTo: { entryIds: [entry.id] } }),
    ]);
    expect(() => commit(narrowed.token, input(narrowed.grant))).toThrow(
      AuthorityError,
    );
  });

  it("retains version-bound confirmation history without changing assertion, assurance or immutable content", () => {
    const { grant, token } = issue();
    const body = input(grant);
    const created = release(commit(token, body));
    const entry = store
      .inspectEntries()
      .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!;
    expect(() =>
      authority.confirmEntry(token, entry.id, {
        expectedVersion: 1,
        disposition: "confirmed",
      }),
    ).toThrow(AuthorityError);
    const before = authority.managementEntry(human, entry.id);
    authority.confirmEntry(human, entry.id, {
      expectedVersion: 1,
      disposition: "confirmed",
    });
    const confirmed = authority.managementEntry(human, entry.id);
    expect(confirmed.entry.record.version).toBe(1);
    expect(confirmed.entry.record.provenance.assertedBy).toEqual(
      before.entry.record.provenance.assertedBy,
    );
    expect(confirmed.entry.record.provenance.confirmations).toEqual([
      {
        disposition: "confirmed",
        confirmedBy: { id: entry.subject.id },
        confirmedAt: new Date(now).toISOString(),
      },
    ]);
    expect(confirmed.entry.assertion).toEqual(before.entry.assertion);
    const revised = release(
      commit(
        token,
        {
          purpose: body.purpose,
          expectedVersion: 1,
          reason: "new wording",
          content: body.content,
          record: body.record,
        },
        undefined,
        "revise",
        created.body.ref,
      ),
    );
    expect(revised.body.standing.confirmed).toBe(false);
    const historical = authority.managementEntry(human, entry.id, 1);
    expect(historical.entry.record.provenance.confirmations).toHaveLength(1);
    expect(historical.currentVersion).toBe(2);
    expect(() =>
      authority.confirmEntry(human, entry.id, {
        expectedVersion: 1,
        disposition: "rejected",
      }),
    ).toThrow(/version-conflict/);
    authority.confirmEntry(human, entry.id, {
      expectedVersion: 2,
      disposition: "confirmed",
    });
    expect(() =>
      authority.confirmEntry(human, entry.id, {
        expectedVersion: 2,
        disposition: "rejected",
      }),
    ).toThrow(AuthorityError);
    personWithdraw(entry.id, 2);
    reopen();
    const rejected = authority.managementEntry(human, entry.id);
    expect(rejected.entry.record.status).toBe("deleted");
    expect(
      rejected.entry.record.provenance.confirmations.map(
        (c: any) => c.disposition,
      ),
    ).toEqual(["confirmed"]);
    expect(
      project(
        { entry: rejected.entry, categories: ["general_preferences"] },
        new Map([[entry.id, created.body.ref]]),
        now + 1000,
      ).standing.confirmed,
    ).toBe(true);
    expect(() =>
      authority.confirmEntry(human, entry.id, {
        expectedVersion: 2,
        disposition: "confirmed",
      }),
    ).toThrow(AuthorityError);
    const history = authority.audit(human, { entryId: entry.id, limit: 2 });
    expect(history.events).toHaveLength(2);
    expect(history.nextCursor).not.toBeNull();
    expect(() =>
      authority.audit(human, {
        entryId: "urn:uuid:00000000-0000-4000-8000-000000000000",
        cursor: history.nextCursor,
      }),
    ).toThrow();
    expect(
      authority
        .audit(human, { entryId: entry.id, limit: 100 })
        .events.filter((e: any) => e.eventType === "context.confirmed"),
    ).toHaveLength(2);
  });

  it("rolls back a failed confirmation audit and keeps lifecycle and endorsements together on reopen", () => {
    const { grant, token } = issue();
    release(commit(token, input(grant)));
    const entry = store
      .inspectEntries()
      .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!;
    failAt = "before-commit";
    expect(() =>
      authority.confirmEntry(human, entry.id, {
        expectedVersion: 1,
        disposition: "confirmed",
      }),
    ).toThrow();
    failAt = undefined;
    reopen();
    const retained = authority.managementEntry(human, entry.id).entry;
    expect(retained.record.status).toBe("active");
    expect(retained.record.provenance.confirmations).toEqual([]);
  });

  it("rejects credential-content/provider-owned evidence and unsupported General Context values without consuming keys", () => {
    const { grant, token } = issue();
    const body = input(grant);
    const before = store.inspectEntries().length;
    const unsupported: any[] = [
      ...[null, false, 42, ["not a top-level object"]].map((value) => ({
        ...body,
        content: { ...body.content, value },
      })),
      ...[5, null, [], ["/credentialSubject/forged"]].map((revealed) => ({
        ...body,
        evidence: [{ role: "supports", type: "urn:example:opaque", revealed }],
      })),
      {
        ...body,
        evidence: [
          {
            id: "urn:evidence:test",
            type: "urn:example:credential",
            role: "content",
            credential: { opaque: true },
          },
        ],
      },
    ];
    for (const value of unsupported)
      expect(() => commit(token, value, "validation")).toThrow(AuthorityError);
    expect(store.inspectEntries()).toHaveLength(before);
    const valid = release(commit(token, body, "validation"));
    expect(valid.body.version).toBe(1);
    const revision = {
      purpose: body.purpose,
      expectedVersion: 1,
      reason: "new wording",
      content: body.content,
      record: body.record,
      evidence: unsupported.at(-1)!.evidence,
    };
    expect(() =>
      commit(token, revision, "revision-validation", "revise", valid.body.ref),
    ).toThrow(AuthorityError);
    expect(
      release(
        commit(
          token,
          {
            ...revision,
            evidence: [
              { type: "urn:example:opaque", role: "supports", extension: true },
            ],
          },
          "revision-validation",
          "revise",
          valid.body.ref,
        ),
      ).body.version,
    ).toBe(2);
  });

  it("binds human confirmation review to browser, action, expiry and unchanged version/state", () => {
    const { grant, token } = issue();
    release(commit(token, input(grant)));
    const entry = store
      .inspectEntries()
      .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!;
    const inputValue = { expectedVersion: 1, disposition: "confirmed" };
    const reviewed = authority.reviewConfirmation(
      human,
      entry.id,
      inputValue,
      "browser",
    );
    expect(() =>
      authority.approveConfirmation(
        human,
        reviewed.reviewId,
        reviewed.csrf,
        "other-browser",
      ),
    ).toThrow(AuthorityError);
    expect(() =>
      authority.approveConfirmation(
        human,
        reviewed.reviewId,
        "wrong",
        "browser",
      ),
    ).toThrow(AuthorityError);
    authority.confirmEntry(human, entry.id, inputValue);
    expect(() =>
      authority.approveConfirmation(
        human,
        reviewed.reviewId,
        reviewed.csrf,
        "browser",
      ),
    ).toThrow(AuthorityError);
    const fresh = authority.reviewConfirmation(
      human,
      entry.id,
      inputValue,
      "browser",
    );
    authority.approveConfirmation(human, fresh.reviewId, fresh.csrf, "browser");
    expect(() =>
      authority.approveConfirmation(
        human,
        fresh.reviewId,
        fresh.csrf,
        "browser",
      ),
    ).toThrow(AuthorityError);
    const expired = authority.reviewConfirmation(
      human,
      entry.id,
      inputValue,
      "browser",
    );
    now += 600_000;
    expect(() =>
      authority.approveConfirmation(
        human,
        expired.reviewId,
        expired.csrf,
        "browser",
      ),
    ).toThrow(AuthorityError);
  });

  it("keeps known completion when later representation reconciliation fails, while the store remains closed", () => {
    const { grant, token } = issue("a", [detail()], 1);
    const body = input(grant);
    const ticket = commit(token, body, "known");
    now += 1000;
    failAt = "before-commit";
    expect(release(ticket).body).toEqual({
      outcome: "committed",
      representation: "not-included",
    });
    expect(() => commit(token, body, "known")).toThrow();
    failAt = undefined;
    reopen();
    expect(
      store
        .inspectEntries()
        .filter((e) => e.record.provenance.authorizedUnder === grant.grantId),
    ).toHaveLength(1);
    expect(() => commit(token, body, "known")).toThrow(AuthorityError);
  });

  it("replays a historical confidence proposal after a readable target changes asserter", () => {
    const { grant, token } = issue(),
      body = input(grant);
    const target = release(commit(token, body, "proposal-target"));
    const id = store
      .inspectEntries()
      .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!.id;
    const request = input(
      { subject: { id: authority.accountId() } },
      {
        content: { ...body.content, value: "Historical person statement" },
        record: {
          ...body.record,
          relationships: [
            {
              type: "contradicts",
              target: id,
              proposal: {
                act: "reject",
                entry: id,
                rationale: "Synthetic historical comparison",
                weighed: ["confidence"],
              },
            },
          ],
        },
      },
    );
    const review = authority.reviewPersonWrite(
      human,
      "create",
      request,
      undefined,
      "browser",
    );
    const capability = authority.approvePersonWrite(
      human,
      review.reviewId,
      review.csrf,
      "browser",
    );
    const retry = () =>
      authority.commitPersonWrite(
        human,
        capability,
        "create",
        request,
        JSON.stringify(request),
        "historical-proposal",
      );
    const original = release(retry());
    const revised = modelInput(grant, "unrelated target", "two");
    release(
      commit(
        token,
        {
          purpose: "https://example.test/purpose/synthetic-review",
          expectedVersion: 1,
          reason: "New model assertion",
          content: revised.content,
          assertion: revised.assertion,
          record: revised.record,
        },
        "new-asserter",
        "revise",
        target.body.ref,
      ),
    );
    expect(
      authority.managementEntry(human, id).entry.record.provenance.assertedBy
        .id,
    ).not.toBe(original.body.record.provenance.assertedBy.id);
    const audit = store.inspectAudit();
    expect(release(retry())).toEqual(original);
    expect(store.inspectAudit()).toEqual(audit);
  });

  it("retains authorized management recovery after assertion expiry and one-use approval consumption", () => {
    const request = input(
      { subject: { id: authority.accountId() } },
      {
        assertion: {
          declarationType: "person-declared",
          validUntil: new Date(start + 1000).toISOString(),
        },
      },
    );
    const review = authority.reviewPersonWrite(
      human,
      "create",
      request,
      undefined,
      "browser",
    );
    const capability = authority.approvePersonWrite(
      human,
      review.reviewId,
      review.csrf,
      "browser",
    );
    const retry = () =>
      authority.commitPersonWrite(
        human,
        capability,
        "create",
        request,
        JSON.stringify(request),
        "management-expired-assertion",
      );
    const original = release(retry());
    now = start + 1000;
    reopen();
    const audit = store.inspectAudit();
    expect(release(retry())).toEqual(original);
    expect(store.inspectAudit()).toEqual(audit);
    expect(store.inspectEntry(original.body.id)!.record.status).toBe("expired");
  });

  it("requires an exact affirmative person-write review; one-use capability preserves only same-key recovery", () => {
    const request = input({ subject: { id: authority.accountId() } });
    const before = store.inspectEntries().length;
    const reviewed = authority.reviewPersonWrite(
      human,
      "create",
      request,
      undefined,
      "browser",
    );
    expect(store.inspectEntries()).toHaveLength(before);
    expect(() =>
      authority.approvePersonWrite(
        human,
        reviewed.reviewId,
        reviewed.csrf,
        "another-browser",
      ),
    ).toThrow(AuthorityError);
    const capability = authority.approvePersonWrite(
      human,
      reviewed.reviewId,
      reviewed.csrf,
      "browser",
    );
    const raw = JSON.stringify(request);
    expect(() =>
      authority.commitPersonWrite(
        human,
        capability,
        "create",
        { ...request, content: { ...request.content, value: "not approved" } },
        raw,
        "person",
      ),
    ).toThrow(AuthorityError);
    expect(() =>
      authority.commitPersonWrite(
        human,
        capability,
        "create",
        { ...request, extension: true },
        JSON.stringify({ ...request, extension: true }),
        "person",
      ),
    ).toThrow(AuthorityError);
    const first = release(
      authority.commitPersonWrite(
        human,
        capability,
        "create",
        request,
        raw,
        "person",
      ),
    );
    expect(first.body.record.provenance.assertedBy).toEqual({
      id: authority.accountId(),
      assurance: "authenticated",
    });
    expect(first.body.record.provenance.confirmations).toEqual([]);
    const grant = authority
      .listGrants(human)
      .find(
        (g: any) => g.grantId === first.body.record.provenance.authorizedUnder,
      );
    expect(grant.status).toBe("active");
    authority.replacePolicy(human, {
      rules: [{ requires: ["urn:example:required-client-claim"] }],
      directives: [],
    });
    expect(
      authority
        .listGrants(human, "all")
        .find((g: any) => g.grantId === grant.grantId).status,
    ).toBe("revoked");
    expect(() =>
      authority.commitPersonWrite(
        human,
        capability,
        "create",
        request,
        raw,
        "another-key",
      ),
    ).toThrow(AuthorityError);
    reopen();
    expect(() =>
      authority.commitPersonWrite(
        human,
        capability,
        "create",
        request,
        raw,
        "person",
      ),
    ).toThrow(AuthorityError);
    expect(
      authority.managementEntry(human, first.body.id).entry.content,
    ).toEqual(request.content);
    expect(store.inspectEntries()).toHaveLength(before + 1);
    authority.revoke(human, grant.grantId);
    expect(() =>
      authority.commitPersonWrite(
        human,
        capability,
        "create",
        request,
        raw,
        "person",
      ),
    ).toThrow(AuthorityError);
  });

  it.each([false, true])(
    "refuses confirmation when a live conflict peer expires before final commit (browser=%s)",
    (browser) => {
      const a = issue();
      const person = input(
        { subject: { id: authority.accountId() } },
        {
          content: modelInput(a.grant, "email").content,
          assertion: {
            declarationType: "person-declared",
            validUntil: new Date(start + 1000).toISOString(),
          },
        },
      );
      const review = authority.reviewPersonWrite(
        human,
        "create",
        person,
        undefined,
        "browser",
      );
      const capability = authority.approvePersonWrite(
        human,
        review.reviewId,
        review.csrf,
        "browser",
      );
      release(
        authority.commitPersonWrite(
          human,
          capability,
          "create",
          person,
          JSON.stringify(person),
          "person",
        ),
      );
      release(commit(a.token, modelInput(a.grant, "phone")));
      const entry = store
        .inspectEntries()
        .find((e) => e.assertion.declarationType === "model-inferred")!;
      const command = { expectedVersion: 1, disposition: "confirmed" };
      const reviewed = browser
        ? authority.reviewConfirmation(human, entry.id, command, "browser")
        : undefined;
      clockBeforeCommit = start + 1000;
      expect(() =>
        browser
          ? authority.approveConfirmation(
              human,
              reviewed.reviewId,
              reviewed.csrf,
              "browser",
            )
          : authority.confirmEntry(human, entry.id, command),
      ).toThrow(AuthorityError);
      expect(
        store.inspectEntry(entry.id)!.record.provenance.confirmations,
      ).toEqual([]);
      expect(store.inspectEntry(entry.id)!.record.status).toBe("conflicted");
      // After reconciliation, the person can still resolve the retained quarantine.
      authority.confirmEntry(human, entry.id, command);
      expect(store.inspectEntry(entry.id)!.record.status).toBe("active");
    },
  );

  it("does not issue a person-write capability after its exact review expires before commit", () => {
    const request = input({ subject: { id: authority.accountId() } });
    const review = authority.reviewPersonWrite(
      human,
      "create",
      request,
      undefined,
      "browser",
    );
    const before = store
      .inspectAudit()
      .filter((e) => e.eventType === "grant.issued").length;
    clockAtBeforeCommit = start + 600_000;
    expect(() =>
      authority.approvePersonWrite(
        human,
        review.reviewId,
        review.csrf,
        "browser",
      ),
    ).toThrow(AuthorityError);
    reopen();
    expect(
      store.inspectAudit().filter((e) => e.eventType === "grant.issued"),
    ).toHaveLength(before);
  });

  it("rejects a supplied noncanonical context without reserving the write key", () => {
    const a = issue(),
      body = input(a.grant);
    for (const context of [
      "bogus",
      ["https://invalid.example/context"],
      [],
      null,
    ])
      expect(() =>
        commit(a.token, { ...body, "@context": context }, "context"),
      ).toThrow(AuthorityError);
    const created = release(
      commit(
        a.token,
        { ...body, "@context": ["https://hcp.example/contexts/v2"] },
        "context",
      ),
    );
    const revised = {
      purpose: body.purpose,
      expectedVersion: 1,
      reason: "context correction",
      content: body.content,
      assertion: body.assertion,
      record: body.record,
    };
    expect(() =>
      commit(
        a.token,
        { ...revised, "@context": ["https://invalid.example/context"] },
        "context-revision",
        "revise",
        created.body.ref,
      ),
    ).toThrow(AuthorityError);
    release(
      commit(
        a.token,
        { ...revised, "@context": ["https://hcp.example/contexts/v2"] },
        "context-revision",
        "revise",
        created.body.ref,
      ),
    );
    expect(
      store
        .inspectEntries()
        .find((e) => e.record.provenance.authorizedUnder === a.grant.grantId)![
        "@context"
      ],
    ).toEqual(["https://hcp.example/contexts/v2"]);
  });

  it.each(["unchanged", "confirmation", "peer"])(
    "reuses a failed person approval only while its reviewed state is unchanged (%s)",
    (change) => {
      const a = issue();
      const body = input(a.grant, {
        content: modelInput(a.grant, "email").content,
      });
      release(commit(a.token, body));
      const entry = store
        .inspectEntries()
        .find((e) => e.record.provenance.authorizedUnder === a.grant.grantId)!;
      const request = {
        purpose: "https://example.test/purpose/synthetic-review",
        expectedVersion: 1,
        reason: "My reviewed edit",
        content: { ...body.content, value: "My new statement" },
        assertion: { declarationType: "person-declared" },
        record: { provenance: { source: "person-input" } },
      };
      const review = authority.reviewPersonWrite(
        human,
        "revise",
        request,
        entry.id,
        "browser",
      );
      authority.approvePersonWrite(
        human,
        review.reviewId,
        review.csrf,
        "browser",
      );
      failAt = "before-commit";
      expect(() =>
        authority.commitReviewedPersonWrite(
          human,
          review.reviewId,
          review.csrf,
          "browser",
          "reviewed-edit",
        ),
      ).toThrow();
      failAt = undefined;
      reopen();
      if (change === "confirmation")
        authority.confirmEntry(human, entry.id, {
          expectedVersion: 1,
          disposition: "confirmed",
        });
      if (change === "peer")
        release(
          commit(
            a.token,
            input(a.grant, { content: modelInput(a.grant, "phone").content }),
          ),
        );
      const retry = () =>
        authority.commitReviewedPersonWrite(
          human,
          review.reviewId,
          review.csrf,
          "browser",
          "reviewed-edit",
        );
      if (change === "unchanged") {
        const result = release(retry());
        expect(release(retry())).toEqual(result);
        expect(store.inspectEntry(entry.id)!.record.version).toBe(2);
      } else {
        expect(retry).toThrow(AuthorityError);
        expect(store.inspectEntry(entry.id)!.record.version).toBe(1);
      }
    },
  );

  it("guards confirmation review/session deadlines before commit and withholds representation after known commit expiry", () => {
    const { grant, token } = issue();
    release(commit(token, input(grant)));
    const entry = store
      .inspectEntries()
      .find((e) => e.record.provenance.authorizedUnder === grant.grantId)!;
    const command = { expectedVersion: 1, disposition: "confirmed" };
    const review = authority.reviewConfirmation(
      human,
      entry.id,
      command,
      "browser",
    );
    clockBeforeCommit = start + 600_000;
    expect(() =>
      authority.approveConfirmation(
        human,
        review.reviewId,
        review.csrf,
        "browser",
      ),
    ).toThrow(AuthorityError);
    expect(
      authority.managementEntry(human, entry.id).entry.record.provenance
        .confirmations,
    ).toEqual([]);
    const anonymous = authority.beginBrowserSession();
    const session = authority.loginBrowser(
      anonymous.token,
      anonymous.csrf,
      human,
    );
    const expiry = now + 12 * 3600_000;
    clockBeforeCommit = expiry;
    expect(() =>
      authority.confirmEntry(session.token, entry.id, command),
    ).toThrow(AuthorityError);
    expect(
      authority.managementEntry(human, entry.id).entry.record.provenance
        .confirmations,
    ).toEqual([]);
    const nextAnonymous = authority.beginBrowserSession();
    const next = authority.loginBrowser(
      nextAnonymous.token,
      nextAnonymous.csrf,
      human,
    );
    clockAtCommit = now + 12 * 3600_000;
    expect(authority.confirmEntry(next.token, entry.id, command)).toEqual({
      outcome: "committed",
      representation: "not-included",
    });
    expect(
      authority.managementEntry(human, entry.id).entry.record.provenance
        .confirmations,
    ).toHaveLength(1);
  });
});
