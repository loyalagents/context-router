const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createPublicKey, verify } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const path = require("node:path");
const fs = require("node:fs"),
  { execFileSync } = require("node:child_process");
const { fixture, OAuthDriver, inputs } = require("./authorization-fixture.cjs");
const { authorize, query } = require("./read-helpers.cjs");
const waitFor = async (predicate) => {
  for (let n = 0; n < 60; n++) {
    const value = await predicate();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("Notification fixture timed out");
};
for (const [operation, point] of [
  ["prepareNotification", "after-operation"],
  ["finishNotification", "before-audit"],
  ["finishNotification", "before-commit"],
])
  test(`C5 notification ${operation} ${point} crash preserves revocation and uncertain-attempt accounting`, async (t) => {
    const f = await fixture(t, {
        approveFixtures: true,
        childProcess: true,
        notifications: true,
      }),
      token = await authorize(f);
    await query(f, token);
    const id = (await f.context("/v2/grants", token)).json.grant.grantId,
      audit = (await f.management("/v2/audit?eventType=context.read")).json
        .events;
    const lastUseUntil = audit
      .flatMap((e) => e.disclosed)
      .map((d) => d.useUntil)
      .sort()
      .at(-1);
    await f.arm({ operation, point, action: "block" });
    const stopped = f.boundary();
    if (operation === "prepareNotification") {
      // Let the one-second worker poll an empty queue before the grant ends.
      const early = await Promise.race([
        stopped,
        new Promise((resolve) => setTimeout(resolve, 1200)),
      ]);
      if (early) await f.kill();
      assert.equal(early, undefined);
    }
    await f.management(`/v2/grants/${id}`, { method: "DELETE" });
    assert.equal(await stopped, point);
    await f.kill();
    const priorToken = f.notificationRequests[0]?.token;
    const restartAt = Date.now() + 60000;
    await f.restart({ now: restartAt });
    const event = await waitFor(
      async () =>
        (await f.management("/v2/audit?eventType=revocation.notified")).json
          ?.events[0],
    );
    assert.equal(event.data.attempts, 1);
    assert.equal(event.data.lastUseUntil, lastUseUntil);
    assert.equal((await f.context("/v2/grants", token)).status, 401);
    if (priorToken) {
      assert.equal(f.notificationRequests.length, 2);
      const unpack = (t) =>
        JSON.parse(Buffer.from(t.split(".")[1], "base64url"));
      assert.deepEqual(unpack(f.notificationRequests[1].token), {
        ...unpack(priorToken),
        iat: Math.floor(restartAt / 1000),
      });
      assert.equal(f.notificationHandled.size, 1);
    }
  });
test("C5 a stalled receiver never delays a later human revocation", async (t) => {
  const f = await fixture(t, {
      approveFixtures: true,
      notifications: true,
      notificationStatuses: [503],
      notificationBody: "stalled",
    }),
    one = await authorize(f),
    two = await authorize(f);
  await query(f, one);
  await query(f, two);
  const ids = await Promise.all(
    [one, two].map(
      async (token) =>
        (await f.context("/v2/grants", token)).json.grant.grantId,
    ),
  );
  await f.management(`/v2/grants/${ids[0]}`, { method: "DELETE" });
  await waitFor(() => f.notificationRequests.length === 1);
  const before = Date.now();
  assert.equal(
    (await f.management(`/v2/grants/${ids[1]}`, { method: "DELETE" })).status,
    204,
  );
  assert.ok(Date.now() - before < 2000);
  assert.equal((await f.context("/v2/grants", two)).status, 401);
});
for (const failure of ["untrusted-ca", "wrong-hostname", "redirect"])
  test(`C5 notification transport rejects ${failure} without following another destination`, async (t) => {
    const f = await fixture(t, {
        approveFixtures: true,
        notifications: true,
        ...(failure === "untrusted-ca"
          ? { notificationCa: Buffer.from("untrusted fixture CA") }
          : {}),
        ...(failure === "redirect" ? { notificationStatuses: [302] } : {}),
      }),
      token = await authorize(f);
    await query(f, token);
    if (failure === "wrong-hostname") {
      const dir = path.join(f.sandbox, "tls");
      fs.writeFileSync(
        path.join(dir, "wrong.ext"),
        "basicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:wrong.hcp.test\n",
      );
      execFileSync(
        "openssl",
        [
          "x509",
          "-req",
          "-in",
          "leaf.csr",
          "-CA",
          "ca.pem",
          "-CAkey",
          "ca.key",
          "-CAcreateserial",
          "-days",
          "2",
          "-sha256",
          "-extfile",
          "wrong.ext",
          "-out",
          "wrong.pem",
        ],
        { cwd: dir, stdio: "ignore" },
      );
      f.notificationTls({
        key: f.tls.key,
        cert: fs.readFileSync(path.join(dir, "wrong.pem")),
      });
    }
    const id = (await f.context("/v2/grants", token)).json.grant.grantId;
    await f.management(`/v2/grants/${id}`, { method: "DELETE" });
    await waitFor(() => {
      const db = new DatabaseSync(
        path.join(f.sandbox, "experiment", "entries.sqlite"),
        { readOnly: true },
      );
      try {
        return (
          db
            .prepare("SELECT attempts FROM revocation_outbox WHERE grant_id=?")
            .get(id)?.attempts === 1
        );
      } finally {
        db.close();
      }
    });
    assert.equal(f.notificationRequests.length, failure === "redirect" ? 1 : 0);
    assert.deepEqual(
      (await f.management("/v2/audit?eventType=revocation.notified")).json
        .events,
      [],
    );
    assert.equal((await f.context("/v2/grants", token)).status, 401);
  });
for (const status of [202, 400])
  for (const notificationBody of ["oversized", "stalled"])
    test(`C5 terminal ${status} remains terminal with ${notificationBody} response body`, async (t) => {
      const f = await fixture(t, {
        approveFixtures: true,
        notifications: true,
        notificationStatuses: [status],
        notificationBody,
      });
      const token = await authorize(f);
      await query(f, token);
      const id = (await f.context("/v2/grants", token)).json.grant.grantId;
      await f.management(`/v2/grants/${id}`, { method: "DELETE" });
      const event = await waitFor(
        async () =>
          (await f.management("/v2/audit?eventType=revocation.notified")).json
            ?.events[0],
      );
      assert.equal(
        event.data.outcome,
        status === 202 ? "delivered" : "abandoned",
      );
      assert.equal(event.data.attempts, 1);
      assert.equal(event.data.error, undefined);
    });
for (const strict of [false, true])
  test(`C8b signs a fresh retry after 48h, receiver checks age ${strict}`, async (t) => {
    const f = await fixture(t, {
      approveFixtures: true,
      childProcess: true,
      notifications: true,
      notificationStatuses: [503, 202],
      notificationStrictAge: strict,
    });
    const token = await authorize(f);
    await query(f, token);
    const grant = (await f.context("/v2/grants", token)).json.grant;
    assert.equal(grant.client.legalRetention.period, "7 years");
    assert.equal(Object.hasOwn(grant.client, "notificationEndpoint"), false);
    const stored = (await f.management("/v2/grants")).json.grants.find(
      (g) => g.grantId === grant.grantId,
    );
    assert.equal(
      stored.client.notificationEndpoint,
      f.clients[0].notificationEndpoint,
    );
    await f.arm({
      operation: "finishNotification",
      point: "after-operation",
      action: "observe",
    });
    assert.equal(
      (await f.management(`/v2/grants/${grant.grantId}`, { method: "DELETE" }))
        .status,
      204,
    );
    assert.equal((await f.context("/v2/grants", token)).status, 401);
    await waitFor(() => f.notificationRequests.length === 1);
    const first = f.notificationRequests[0],
      [h, p, signature] = first.token.split("."),
      header = JSON.parse(Buffer.from(h, "base64url")),
      payload = JSON.parse(Buffer.from(p, "base64url"));
    assert.equal(first.headers["content-type"], "application/secevent+jwt");
    const key = (await f.request("/jwks")).json.keys.find(
      (key) => key.kid === header.kid,
    );
    assert.ok(
      verify(
        "RSA-SHA256",
        Buffer.from(`${h}.${p}`),
        createPublicKey({ key, format: "jwk" }),
        Buffer.from(signature, "base64url"),
      ),
    );
    const pending = (await f.management("/v2/disclosures")).json.clients[0];
    assert.equal(pending.notification, undefined);
    assert.equal(pending.pendingNotifications, undefined);
    assert.deepEqual(pending.grants, [
      { grantId: grant.grantId, status: "revoked", notification: "pending" },
    ]);
    // The receiver sees the POST before the worker commits the failed attempt.
    assert.equal(await f.boundary(), "after-operation");
    const later = Date.now() + 48 * 3600_000;
    f.notificationClock(later);
    await f.restart({ now: later });
    await waitFor(() => f.notificationRequests.length === 2);
    const [rh, rp, rs] = f.notificationRequests[1].token.split(".");
    assert.deepEqual(JSON.parse(Buffer.from(rp, "base64url")), {
      ...payload,
      iat: Math.floor(later / 1000),
    });
    assert.ok(
      verify(
        "RSA-SHA256",
        Buffer.from(rh + "." + rp),
        createPublicKey({ key, format: "jwk" }),
        Buffer.from(rs, "base64url"),
      ),
    );
    const event = await waitFor(
      async () =>
        (await f.management("/v2/audit?eventType=revocation.notified")).json
          ?.events[0],
    );
    assert.equal(event.data.outcome, "delivered");
    const resolved = (await f.management("/v2/disclosures")).json.clients[0];
    assert.equal(resolved.grants[0].notification, "delivered");
    assert.equal(resolved.usableUntil, pending.usableUntil);
    assert.equal(event.data.attempts, 2);
    assert.equal(
      payload.events["https://hcp.example/spec/events/grant-revoked"].grantId,
      grant.grantId,
    );
  });

test("C8b process loss after staging revocation and its notice rolls back both", async (t) => {
  const f = await fixture(t, {
    childProcess: true,
    approveFixtures: true,
    notifications: true,
  });
  const token = await authorize(f);
  assert.ok((await query(f, token)).json.entries.length);
  const { grantId } = (await f.context("/v2/grants", token)).json.grant;
  const revoke = () =>
    f.management("/v2/grants/" + grantId, { method: "DELETE" });
  const state = () => {
    const db = new DatabaseSync(
      path.join(f.sandbox, "experiment", "entries.sqlite"),
      { readOnly: true },
    );
    try {
      return [
        db.prepare("SELECT status FROM grants WHERE id=?").get(grantId).status,
        db
          .prepare(
            "SELECT count(*) n FROM audit_events WHERE json_extract(event,'$.eventType')='grant.revoked' AND json_extract(event,'$.grantId')=?",
          )
          .get(grantId).n,
        db
          .prepare("SELECT count(*) n FROM revocation_outbox WHERE grant_id=?")
          .get(grantId).n,
      ];
    } finally {
      db.close();
    }
  };
  await f.arm({
    operation: "revoke",
    point: "before-revocation-commit",
    action: "block",
  });
  const pending = revoke().then(
    () => false,
    () => true,
  );
  assert.equal(await f.boundary(), "before-revocation-commit");
  await f.kill();
  assert.equal(await pending, true);
  await f.restart();
  assert.deepEqual(state(), ["active", 0, 0]);
  assert.equal((await f.context("/v2/grants", token)).status, 200);
  assert.equal(f.notificationRequests.length, 0);
  assert.equal((await revoke()).status, 204);
  await waitFor(
    async () =>
      (await f.management("/v2/audit?eventType=revocation.notified")).json
        .events.length === 1,
  );
  assert.deepEqual(state(), ["revoked", 1, 1]);
  assert.equal(f.notificationRequests.length, 1);
  assert.equal((await query(f, token)).status, 401);
});

test("C8b worker preserves the observed 202 cutoff when recording the outcome late", async (t) => {
  const now = Date.now(),
    observed = now + 2000,
    late = now + 4000000;
  const f = await fixture(t, {
    childProcess: true,
    approveFixtures: true,
    notifications: true,
    notificationResponseAt: observed,
  });
  await f.clock(now);
  const token = await authorize(f);
  assert.ok((await query(f, token)).json.entries.length);
  const { grantId } = (await f.context("/v2/grants", token)).json.grant;
  const summary = async () =>
    (await f.management("/v2/disclosures")).json.clients[0];
  const originalDeadline = (await summary()).usableUntil;
  assert.ok(
    observed < Date.parse(originalDeadline) &&
      Date.parse(originalDeadline) < late,
  );
  await f.clock(now + 1000);
  await f.arm({
    operation: "finishNotification",
    point: "before-operation",
    action: "advance",
    now: late,
  });
  assert.equal(
    (await f.management("/v2/grants/" + grantId, { method: "DELETE" })).status,
    204,
  );
  const event = await waitFor(
    async () =>
      (await f.management("/v2/audit?eventType=revocation.notified")).json
        .events[0],
  );
  assert.equal(event.grantId, grantId);
  assert.equal(event.data.outcome, "delivered");
  assert.equal(event.data.lastUseUntil, originalDeadline);
  assert.equal(event.timestamp, new Date(late).toISOString());
  assert.equal((await summary()).usableUntil, new Date(observed).toISOString());
  await f.restart({ now: late });
  assert.equal((await summary()).usableUntil, new Date(observed).toISOString());
  assert.equal(f.notificationRequests.length, 1);
});

test("C8b failed rollback after a staged notice closes service until reopen", async (t) => {
  const f = await fixture(t, {
    childProcess: true,
    approveFixtures: true,
    notifications: true,
  });
  const browser = new OAuthDriver(f, "a"),
    deadline = Date.now() + 12 * 3600_000;
  await f.clock(deadline - 12 * 3600_000);
  const login = await browser.request("/manage");
  await browser.request("/manage/login", {
    method: "POST",
    headers: { origin: f.issuer },
    form: { csrf: inputs(login.text).csrf, credential: f.human },
  });
  await f.clock(deadline - 5000);
  const token = await authorize(f);
  const { grantId } = (await f.context("/v2/grants", token)).json.grant;
  assert.ok((await query(f, token)).json.entries.length);
  const revocations = async () =>
    (await f.management("/v2/audit?eventType=grant.revoked")).json.events;
  const before = await revocations();
  const csrf = inputs((await browser.request("/manage")).text).csrf;
  await f.arm({
    operation: "revoke",
    point: "before-authorized-commit",
    action: "advance",
    now: deadline,
    nextFault: {
      operation: "revoke",
      point: "before-rollback",
      action: "throw",
    },
  });
  const response = await browser.request("/manage/revoke", {
    method: "POST",
    headers: { origin: f.issuer },
    form: { csrf, grantId },
  });
  await new Promise((resolve) => setTimeout(resolve, 1300));
  assert.equal(f.notificationRequests.length, 0);
  assert.equal(response.status, 503);
  assert.equal((await f.management("/v2/grants")).status, 503);
  await f.restart({ now: deadline });
  assert.equal((await f.context("/v2/grants", token)).status, 200);
  assert.deepEqual(await revocations(), before);
  assert.equal(
    (await f.management("/v2/grants/" + grantId, { method: "DELETE" })).status,
    204,
  );
  await waitFor(
    async () =>
      (await f.management("/v2/audit?eventType=revocation.notified")).json
        .events.length === 1,
  );
  assert.equal(f.notificationRequests.length, 1);
});
