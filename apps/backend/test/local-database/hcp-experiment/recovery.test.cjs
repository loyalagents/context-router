const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fixture, OAuthDriver, inputs } = require("./authorization-fixture.cjs");
const {
  ACCESS_TYPE,
  PURPOSES,
} = require("../../../dist/infrastructure/hcp-experiment/policy.js");

test("SIGKILL/reap preserves consent session, code, distinct A1/A2 authority, tokens and revoke", async (t) => {
  const f = await fixture(t, { childProcess: true }),
    a1 = new OAuthDriver(f, "a");
  await a1.begin();
  await a1.login();
  await a1.review();
  await f.restart();
  assert.equal((await f.management("/v2/grants")).json.grants.length, 0);
  await a1.capture(await a1.approve());
  await f.restart();
  const a2 = new OAuthDriver(f, "a");
  a2.jar = new Map(a1.jar);
  await a2.begin({
    patch: {
      authorization_details: JSON.stringify([
        {
          type: ACCESS_TYPE,
          actions: ["read"],
          categories: ["work_context"],
          purposes: [PURPOSES[1]],
        },
      ]),
    },
  });
  assert.equal(a2.stage, "consent");
  const second = await a2.consentAndExchange();
  assert.equal(second.status, 200);
  const first = await a1.exchange();
  assert.equal(first.status, 200);
  const own1 = (await f.context("/v2/grants", first.json.access_token)).json
    .grant;
  const own2 = (await f.context("/v2/grants", second.json.access_token)).json
    .grant;
  assert.notEqual(own1.grantId, own2.grantId);
  assert.deepEqual(own1.access[0].categories, ["general_preferences"]);
  assert.deepEqual(own2.access[0].categories, ["work_context"]);
  assert.equal(own1.access[0].purposes[0].code, PURPOSES[0].code);
  assert.equal(own2.access[0].purposes[0].code, PURPOSES[1].code);
  const b = new OAuthDriver(f, "b");
  await b.begin();
  await b.login();
  const third = await b.consentAndExchange();
  assert.equal(third.status, 200);
  await f.restart();
  assert.deepEqual(
    (await f.context("/v2/grants", first.json.access_token)).json.grant,
    own1,
  );
  assert.equal(
    (await f.management(`/v2/grants/${own1.grantId}`, { method: "DELETE" }))
      .status,
    204,
  );
  await f.restart();
  assert.equal(
    (await f.context("/v2/grants", first.json.access_token)).status,
    401,
  );
  assert.equal(
    (await f.context("/v2/grants", second.json.access_token)).status,
    200,
  );
  assert.equal(
    (await f.context("/v2/grants", third.json.access_token)).status,
    200,
  );
  assert.equal((await a2.exchange()).status, 400);
  await f.restart();
  assert.equal(
    (await f.context("/v2/grants", second.json.access_token)).status,
    401,
  );
  assert.equal(
    (await f.context("/v2/grants", third.json.access_token)).status,
    200,
  );
});

for (const point of ["before-audit", "before-commit", "after-data-commit"])
  test(`grant approval process loss at ${point} preserves atomic truthful authority`, async (t) => {
    const f = await fixture(t, { childProcess: true }),
      a = new OAuthDriver(f, "a");
    await a.begin();
    await a.login();
    const csrf = inputs(a.page.text).csrf;
    await a.review();
    await f.arm({ point, operation: "approve", action: "pause" });
    const response = a.approve().then(
      () => false,
      () => true,
    );
    assert.equal(await f.boundary(), point);
    await f.kill();
    assert.equal(await response, true);
    await f.restart();
    const committed = point === "after-data-commit" ? 1 : 0;
    assert.equal(
      (await f.management("/v2/grants?status=all")).json.grants.length,
      committed,
    );
    assert.equal(
      (await f.management("/v2/audit")).json.events.filter(
        (e) => e.eventType === "grant.issued",
      ).length,
      committed,
    );
    if (committed) {
      const before = (await f.management("/v2/grants?status=all")).json.grants;
      const declined = await a.request(a.interactionPath + "/decline", {
        method: "POST",
        headers: { origin: f.issuer },
        form: { csrf },
      });
      assert.equal(declined.status, 403);
      assert.deepEqual(
        (await f.management("/v2/grants?status=all")).json.grants,
        before,
      );
    }
    const retry = await a.approve();
    assert.equal(retry.status, committed ? 403 : 200);
    if (committed) await assertNoDecisionReplay(a);
    assert.equal(
      (await f.management("/v2/grants?status=all")).json.grants.length,
      1,
    );
  });

test("token commit interrupted before reply never supplies unrecorded authority and consumed code survives", async (t) => {
  const f = await fixture(t, { childProcess: true }),
    a = new OAuthDriver(f, "a");
  await a.begin();
  await a.login();
  await a.consent();
  await f.arm({
    point: "after-data-commit",
    operation: "protocolUpsert:AccessToken",
    action: "pause",
  });
  const exchange = a.exchange().then(
    () => false,
    () => true,
  );
  assert.equal(await f.boundary(), "after-data-commit");
  await f.kill();
  assert.equal(await exchange, true);
  await f.restart();
  assert.equal((await f.management("/v2/grants")).json.grants.length, 1);
  assert.equal(
    (await f.management("/v2/audit")).json.events.filter(
      (e) => e.eventType === "grant.issued",
    ).length,
    1,
  );
  assert.equal((await a.exchange()).status, 400);
  assert.equal((await f.management("/v2/grants")).json.grants.length, 0);
});

for (const duration of [60, 14400])
  test(`time crossing ${duration === 60 ? "grant" : "token"} deadline during token commit suppresses release`, async (t) => {
    const f = await fixture(t, { childProcess: true }),
      a = new OAuthDriver(f, "a"),
      now = Date.now();
    await f.clock(now);
    await a.begin();
    await a.login();
    await a.consent({ durationSeconds: String(duration) });
    await f.arm({
      point: "after-data-commit",
      operation: "protocolUpsert:AccessToken",
      action: "advance",
      now: now + Math.min(duration, 3600) * 1000,
    });
    const result = await a.exchange();
    assert.ok(result.status >= 400);
    assert.equal(result.json.access_token, undefined);
    const grants = (await f.management("/v2/grants?status=all")).json.grants;
    assert.equal(grants.length, 1);
    assert.equal(grants[0].status, duration === 60 ? "expired" : "active");
  });

test("48h process dormancy reconciles once with effective deadlines, failure refusal and revoked precedence", async (t) => {
  const f = await fixture(t, { childProcess: true }),
    a = new OAuthDriver(f, "a"),
    now = Date.now();
  await f.clock(now);
  await a.begin();
  await a.login();
  const first = await a.consentAndExchange({ durationSeconds: "60" });
  const old = (await f.context("/v2/grants", first.json.access_token)).json
    .grant;
  assert.equal(
    (await f.management(`/v2/grants/${old.grantId}`, { method: "DELETE" }))
      .status,
    204,
  );
  await a.begin();
  const second = await a.consentAndExchange({ durationSeconds: "60" });
  const deadline = (await f.context("/v2/grants", second.json.access_token))
    .json.grant.expiresAt;
  const later = now + 48 * 3600_000;
  await assert.rejects(
    f.restart({
      now: later,
      barrier: { point: "before-audit", action: "throw" },
    }),
  );
  await f.restart({ now: later });
  assert.equal(
    (await f.context("/v2/grants", second.json.access_token)).status,
    401,
  );
  const audit = (await f.management("/v2/audit")).json.events;
  const events = audit.filter((e) => e.eventType === "grant.expired");
  assert.equal(events.length, 1);
  assert.equal(events[0].timestamp, new Date(later).toISOString());
  assert.equal(events[0].data.expiredAt, deadline);
  assert.equal(
    (await f.management("/v2/grants?status=all")).json.grants.find(
      (g) => g.grantId === old.grantId,
    ).status,
    "revoked",
  );
  await f.restart({ now: later });
  assert.deepEqual((await f.management("/v2/audit")).json.events, audit);
});

test("a paused own-grant recipient does not hold up durable revoke or later admission", async (t) => {
  const f = await fixture(t, { childProcess: true }),
    a = new OAuthDriver(f, "a");
  await a.begin();
  await a.login();
  const token = await a.consentAndExchange();
  const id = (await f.context("/v2/grants", token.json.access_token)).json.grant
    .grantId;
  assert.equal(
    (
      await f.management("/experiment/policy", {
        method: "PUT",
        json: {
          rules: [],
          directives: Array.from({ length: 100 }, () => ({
            action: "share",
            effect: "deny",
            text: "Synthetic directive. ".repeat(9),
          })),
        },
      })
    ).status,
    200,
  );
  const https = require("node:https");
  let request, response;
  try {
    await new Promise((resolve, reject) => {
      request = https.get(
        f.issuer + "/v2/grants",
        {
          ca: f.tls.ca,
          agent: false,
          headers: { authorization: `Bearer ${token.json.access_token}` },
          lookup: (_h, options, cb) =>
            options.all
              ? cb(null, [{ address: "127.0.0.1", family: 4 }])
              : cb(null, "127.0.0.1", 4),
        },
        (res) => {
          response = res;
          res.pause();
          assert.equal(res.statusCode, 200);
          resolve();
        },
      );
      request.on("error", () =>
        reject(new Error("Owned slow recipient failed")),
      );
    });
    let timer;
    try {
      const revoke = await Promise.race([
        f.management(`/v2/grants/${id}`, { method: "DELETE" }),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Revoke waited for a paused recipient")),
            3000,
          );
        }),
      ]);
      assert.equal(revoke.status, 204);
    } finally {
      clearTimeout(timer);
    }
    assert.equal(
      (await f.context("/v2/grants", token.json.access_token)).status,
      401,
    );
    const history = (await f.management("/v2/audit", { headers: {} })).json;
    // The history is paginated; its first page must never invent a disclosure event.
    assert.equal(
      history.events.some((e) => e.eventType === "context.read"),
      false,
    );
  } finally {
    response?.destroy();
    request?.destroy();
  }
});

function assertDurableExpiry(f, grant, expired) {
  const db = new (require("node:sqlite").DatabaseSync)(
    require("node:path").join(f.sandbox, "experiment", "entries.sqlite"),
    { readOnly: true },
  );
  try {
    assert.equal(
      db.prepare("SELECT status FROM grants WHERE id=?").get(grant.grantId)
        .status,
      expired ? "expired" : "active",
    );
    const events = db
      .prepare(
        "SELECT event FROM audit_events WHERE json_extract(event,'$.eventType')='grant.expired' AND json_extract(event,'$.grantId')=?",
      )
      .all(grant.grantId);
    assert.equal(events.length, expired ? 1 : 0);
    if (expired)
      assert.equal(JSON.parse(events[0].event).data.expiredAt, grant.expiresAt);
  } finally {
    db.close();
  }
}
for (const [operation, point, duration, skip = 0] of [
  ["protocolFind:AccessToken", "after-operation", 60],
  ["ownGrant", "after-operation", 60],
  ["ownGrant", "during-management-serialization", 60],
  ["ownGrant", "during-management-serialization", 14400],
  ["protocolFind:AccessToken", "after-binding", 60],
  ["protocolFind:AccessToken", "after-binding", 60, 1],
  ["protocolFind:AccessToken", "after-binding", 14400, 1],
])
  test(`own-grant expiry at ${operation} ${point} (grant ${duration}s, skip ${skip}) is invalid evidence and releases no grant`, async (t) => {
    const f = await fixture(t, { childProcess: true }),
      a = new OAuthDriver(f, "a"),
      now = Date.now();
    await f.clock(now);
    await a.begin();
    await a.login();
    const token = await a.consentAndExchange({
      durationSeconds: String(duration),
    });
    assert.equal(token.status, 200);
    const credential = token.json.access_token;
    const own = (await f.context("/v2/grants", credential)).json;
    await f.arm({
      operation,
      point,
      // Skip one lookup to target the final release check.
      skip,
      action: "advance",
      now: now + Math.min(duration, 3600) * 1000,
    });
    const result = await f.context("/v2/grants", token.json.access_token);
    assert.equal(result.status, 401);
    assert.equal(
      result.json.type,
      "https://hcp.example/problems/invalid-token",
    );
    assert.deepEqual(Object.keys(result.json).sort(), [
      "detail",
      "status",
      "title",
      "type",
    ]);
    assert.equal(result.text.includes(credential), false);
    assert.equal(result.text.includes(own.grant.grantId), false);
    assert.equal(result.headers["content-type"], "application/problem+json");
    assert.equal(result.headers["hcp-version"], "2.0-draft-4");
    assert.match(result.headers["www-authenticate"], /^Bearer /);
    assertDurableExpiry(f, own.grant, duration === 60);
  });

for (const transport of ["HTTP", "MCP"])
  test(
    "C8b first denial during read preparation reconciles grant expiry via " +
      transport,
    async (t) => {
      const f = await fixture(t, { childProcess: true, approveFixtures: true }),
        d = new OAuthDriver(f, "a"),
        now = Date.now();
      await f.clock(now);
      await d.begin();
      await d.login();
      const token = (await d.consentAndExchange({ durationSeconds: "60" })).json
        .access_token;
      const grant = (await f.context("/v2/grants", token)).json.grant;
      await f.arm({
        operation: "prepareRead",
        point: "after-binding",
        action: "advance",
        now: now + 60000,
      });
      const result =
        transport === "HTTP"
          ? await require("./read-helpers.cjs").query(f, token)
          : await require("./mcp-helpers.cjs").mcpQuery(f, token);
      assert.equal(result.status, 401);
      assertDurableExpiry(f, grant, true);
    },
  );

for (const point of ["after-operation", "before-commit"])
  test(
    "C8b token expiry " +
      point +
      " prevents relinquishment of a still active grant",
    async (t) => {
      const f = await fixture(t, { childProcess: true }),
        d = new OAuthDriver(f, "a"),
        now = Date.now();
      await f.clock(now);
      await d.begin();
      await d.login();
      const token = (await d.consentAndExchange()).json.access_token;
      const grant = (await f.context("/v2/grants", token)).json.grant;
      const route = "/v2/grants/" + grant.grantId;
      await f.arm({
        operation:
          point === "after-operation"
            ? "protocolFind:AccessToken"
            : "relinquish",
        point,
        action: "advance",
        now: now + 3600000,
      });
      assert.equal(
        (await f.context(route, token, { method: "DELETE" })).status,
        401,
      );
      await f.restart({ now: now + 3600000 });
      assert.equal(
        (await f.management("/v2/grants")).json.grants[0].grantId,
        grant.grantId,
      );
      assert.equal(
        (await f.management("/v2/audit?eventType=grant.revoked")).json.events
          .length,
        0,
      );
    },
  );
for (const fail of [false, true])
  test(
    "C8b scheduled expiry without requests " +
      (fail ? "closes service on failed audit" : "persists while idle"),
    async (t) => {
      t.mock.timers.enable({ apis: ["setInterval"] });
      const { DatabaseSync } = require("node:sqlite");
      const {
        syntheticFixtures,
      } = require("../../../dist/infrastructure/hcp-experiment/fixtures.js");
      const fixtures = syntheticFixtures();
      let now = Date.now(),
        failed = false,
        armed = false;
      fixtures[0].versions.at(-1).assertion.validUntil = new Date(
        now + 60000,
      ).toISOString();
      const f = await fixture(t, {
        fixtures,
        approveFixtures: true,
        clock: () => now,
        fault: (p) => {
          if (armed && p === "before-audit") {
            armed = false;
            if (!fail) {
              now += 3000;
              return;
            }
            failed = true;
            throw Error("expiry failure");
          }
        },
      });
      const d = new OAuthDriver(f, "a");
      await d.begin();
      await d.login();
      const r = await d.consentAndExchange({ durationSeconds: "60" });
      assert.equal(r.status, 200);
      const g = (await f.management("/v2/grants")).json.grants[0];
      armed = true;
      now += 3600000;
      if (fail) {
        const held = await require("./mcp-helpers.cjs").rpc(
          f,
          undefined,
          "server/discover",
          {},
          {
            headers: { expect: "100-continue" },
            holdBody: async () => {
              t.mock.timers.tick(3600000);
            },
          },
        );
        assert.equal(held.status, 503);
        assert.equal(failed, true);
        for (const route of [
          "/.well-known/oauth-protected-resource",
          "/experiment/capabilities",
          "/v2/grants",
        ]) {
          const response = await f.management(route);
          assert.equal(response.status, 503);
          if (route === "/v2/grants")
            assert.equal(response.headers["hcp-version"], "2.0-draft-4");
        }
        assert.equal(
          (
            await require("./mcp-helpers.cjs").rpc(
              f,
              undefined,
              "server/discover",
            )
          ).status,
          503,
        );
      } else {
        t.mock.timers.tick(3600000);
        const db = new DatabaseSync(
          require("node:path").join(f.sandbox, "experiment", "entries.sqlite"),
          { readOnly: true },
        );
        try {
          assert.equal(
            db.prepare("SELECT status FROM grants WHERE id=?").get(g.grantId)
              .status,
            "expired",
          );
          const rows = db
            .prepare(
              "SELECT event FROM audit_events WHERE json_extract(event,'$.eventType') IN ('context.expired','grant.expired')",
            )
            .all()
            .map((r) => JSON.parse(r.event));
          assert.equal(rows.length, 2);
          assert.equal(
            rows.find((e) => e.grantId === g.grantId).data.expiredAt,
            g.expiresAt,
          );
          const entry = rows.find((e) => e.eventType === "context.expired");
          assert.equal(entry.timestamp, new Date(now - 3000).toISOString());
          assert.equal(
            entry.data.validUntil,
            fixtures[0].versions.at(-1).assertion.validUntil,
          );
          assert.equal(
            rows.find((e) => e.grantId === g.grantId).timestamp,
            new Date(now).toISOString(),
          );
        } finally {
          db.close();
        }
      }
    },
  );

test("C8b approval body crossing interaction expiry cannot spend a still-valid review", async (t) => {
  const f = await fixture(t, { childProcess: true }),
    d = new OAuthDriver(f, "a"),
    now = Date.now();
  await f.clock(now);
  await d.begin();
  await d.login();
  await f.clock(now + 60000);
  await d.review();
  const r = await d.request(d.interactionPath + "/approve", {
    method: "POST",
    form: d.reviewed,
    headers: { origin: f.issuer, expect: "100-continue" },
    holdBody: () => f.clock(now + 610000),
  });
  assert.ok(r.status >= 400 && r.status < 500);
  await f.restart({ now: now + 610000 });
  assert.deepEqual(
    (await f.management("/v2/grants?status=all")).json.grants,
    [],
  );
});

test("C8b decline survives process loss before the callback", async (t) => {
  const f = await fixture(t, { childProcess: true }),
    d = new OAuthDriver(f, "a");
  await d.begin();
  await d.login();
  const csrf = require("./authorization-fixture.cjs").inputs(d.page.text).csrf;
  await d.review();
  await f.arm({
    operation: "decline",
    point: "after-data-commit",
    action: "pause",
  });
  const result = d
    .request(d.interactionPath + "/decline", {
      method: "POST",
      form: { csrf },
      headers: { origin: f.issuer },
    })
    .then(
      () => false,
      () => true,
    );
  assert.equal(await f.boundary(), "after-data-commit");
  await f.kill();
  assert.equal(await result, true);
  await f.restart();
  assert.equal((await d.approve()).status, 403);
  const review = await d.request(d.interactionPath + "/review", {
    method: "POST",
    form: { csrf },
    headers: { origin: f.issuer },
  });
  assert.equal(review.status, 403);
  await assertNoDecisionReplay(d);
  assert.deepEqual(
    (await f.management("/v2/grants?status=all")).json.grants,
    [],
  );
});

test("C8b interaction expires inside approval while the later review remains valid", async (t) => {
  const f = await fixture(t, { childProcess: true }),
    d = new OAuthDriver(f, "a"),
    now = Date.now();
  await f.clock(now);
  await d.begin();
  await d.login();
  await f.clock(now + 60000);
  await d.review();
  await f.arm({
    operation: "approve",
    point: "before-authorized-commit",
    action: "advance",
    now: now + 610000,
  });
  assert.equal((await d.approve()).status, 403);
  await f.restart({ now: now + 610000 });
  assert.deepEqual(
    (await f.management("/v2/grants?status=all")).json.grants,
    [],
  );
  assert.deepEqual(
    (await f.management("/v2/audit?eventType=grant.issued")).json.events,
    [],
  );
});

for (const operation of ["commitWrite", "reportSharing"])
  test(
    "C8b rolls back " +
      operation +
      " and records expiry at the authorization boundary",
    async (t) => {
      const {
        authorize,
        detail,
        query,
        purpose,
      } = require("./read-helpers.cjs");
      const f = await fixture(t, { childProcess: true, approveFixtures: true });
      await f.clock(Date.now());
      const token = await authorize(
        f,
        "a",
        [
          detail(["general_preferences"], undefined, {
            actions: ["read", "write"],
          }),
        ],
        { durationSeconds: "60" },
      );
      const grant = (await f.context("/v2/grants", token)).json.grant;
      const write = operation === "commitWrite";
      const json = write
        ? {
            purpose,
            schema: "https://hcp.example/spec/entry/2.0-draft-4",
            subject: grant.subject,
            content: {
              profile: "https://hcp.example/spec/profiles/general-context/2.0",
              value: "Expiring synthetic write",
            },
            classification: { categories: ["general_preferences"] },
            assertion: { declarationType: "person-declared" },
            record: { provenance: { source: "person-input" } },
          }
        : {
            recipient: {
              domain: "recipient.example",
              name: "Synthetic recipient",
            },
            refs: [(await query(f, token)).json.entries[0].ref],
            purpose,
            sharedAt: grant.issuedAt,
          };
      const events = async () =>
        (
          await f.management(
            "/v2/audit?eventType=" +
              (write ? "context.created" : "context.shared"),
          )
        ).json.events;
      const before = await events();
      const deadline = Date.parse(grant.expiresAt);
      await f.arm({
        operation,
        point: "before-authorized-commit",
        action: "advance",
        now: deadline,
      });
      const response = await f.context(
        write ? "/v2/entries" : "/v2/shares",
        token,
        {
          method: "POST",
          json,
          ...(write ? { headers: { "idempotency-key": "at-expiry" } } : {}),
        },
      );
      assert.equal(response.status, write ? 401 : 403);
      assertDurableExpiry(f, grant, true);
      assert.deepEqual(await events(), before);
      await f.restart({ now: deadline + 1000 });
      assertDurableExpiry(f, grant, true);
      assert.deepEqual(await events(), before);
    },
  );

async function assertNoDecisionReplay(driver) {
  const resume = driver.interactionPath.replace("/interaction/", "/auth/");
  const result = await driver.request(resume);
  assert.equal(result.status, 403);
  assert.equal(result.headers.location, undefined);
  assert.equal(inputs(result.text).code, undefined);
  driver.jar.delete("__Host-hcp-human");
  const login = await driver.request("/manage");
  const reauthenticate = await driver.request(
    driver.interactionPath + "/login",
    {
      method: "POST",
      headers: { origin: driver.f.issuer },
      form: { csrf: inputs(login.text).csrf, credential: driver.f.human },
    },
  );
  assert.equal(reauthenticate.status, 403);
  assert.equal((await driver.request(driver.interactionPath)).status, 403);
}
