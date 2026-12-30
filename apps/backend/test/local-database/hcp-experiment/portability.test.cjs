const { validCandidate } = require("./candidate-contract.cjs");
const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  { randomUUID } = require("node:crypto");
const { fixture } = require("./authorization-fixture.cjs");
const { authorize, query, get } = require("./read-helpers.cjs");
const { transfer } = require("./portability-transfer.cjs");
const { once } = require("node:events");
const { existsSync } = require("node:fs");

test("a refused same-port restart reaps the child before rejecting and leaves teardown usable", async (t) => {
  const blocker = require("node:net").createServer();
  const callbacks = t.mock.method(require("node:https"), "createServer");
  let cleanup, f;
  try {
    f = await fixture({ after(fn) { cleanup = fn; } }, { childProcess: true });
    const callback = callbacks.mock.calls[0].result;
    assert.ok(callback.listening);
    await f.kill();
    blocker.listen(Number(new URL(f.issuer).port), "127.0.0.1");
    await once(blocker, "listening");
    const launches = t.mock.method(require("node:child_process").ChildProcess.prototype, "spawn");
    const error = await f.restart().then(() => assert.fail("restart must fail"), e => e);
    assert.equal(launches.mock.calls.length, 1);
    const child = launches.mock.calls[0].this;
    assert.ok(child.exitCode !== null || child.signalCode !== null, "failed child still running");
    assert.equal(error.message, "C2 child command refused: restart (EADDRINUSE)");
    await cleanup();
    assert.equal(callback.listening, false);
    assert.equal(existsSync(f.sandbox), false);
    assert.ok(blocker.listening);
  } finally {
    // A regression in the fixture must fail this case without hanging the suite.
    await f?.kill();
    if (blocker.listening) await new Promise(resolve => blocker.close(resolve));
    const callback = callbacks.mock.calls[0]?.result;
    if (callback?.listening) await new Promise(resolve => callback.close(resolve));
  }
});

test("callback teardown preserves a close failure and retains the uncertain sandbox", async (t) => {
  const callbacks = t.mock.method(require("node:https"), "createServer");
  const failure = new Error("simulated close failure");
  let cleanup, refuse = true;
  t.mock.method(require("./authorization-child.cjs"), "childServer", async () => ({
    async close() { if (refuse) throw failure; },
  }));
  const f = await fixture({ after(fn) { cleanup = fn; } }, { childProcess: true });
  const callback = callbacks.mock.calls[0].result;
  try {
    assert.ok(callback.listening);
    await assert.rejects(cleanup(), error => error === failure);
    assert.equal(callback.listening, false);
    assert.ok(existsSync(f.sandbox));
    // Only the fixture removes its own sandbox, after confirmed shutdown.
    refuse = false;
    await cleanup();
    assert.equal(existsSync(f.sandbox), false);
  } finally {
    if (callback.listening) await new Promise(resolve => callback.close(resolve));
  }
});

test("logical removal reports import blockers without offering approval in JSON or HTML", async (t) => {
  const { OAuthDriver, inputs } = require("./authorization-fixture.cjs");
  const {
    SyntheticExperiment,
  } = require("../../../dist/infrastructure/hcp-experiment/store.js");
  // Observe the fixture's real repository without exposing a removal route.
  const auth = t.mock.method(SyntheticExperiment.prototype, "authorization");
  const f = await fixture(t, { approveFixtures: true, logicalRemoval: true });
  const repository = auth.mock.calls[0].result;
  auth.mock.restore();
  const bundle = (await f.management("/v2/export")).json;
  const { id } = bundle.entries.find((e) => e.record.status === "active");
  repository.confirmLogicalRemoval(
    f.human,
    repository.reviewLogicalRemoval(f.human, id),
  );
  bundle.audit = [{ reason: "DO-NOT-RETURN" }];
  bundle.delegations = [{ reason: "DO-NOT-RETURN" }];
  const source = JSON.stringify(bundle);
  const blockers = [
    "source audit is unsupported",
    "source delegations are unsupported",
  ];
  const json = await f.management("/experiment/import/review", {
    method: "POST",
    json: { export: source },
  });
  assert.equal(json.status, 200);
  assert.deepEqual(json.json, { blockers });
  const d = new OAuthDriver(f, "a");
  await d.begin();
  await d.login();
  const page = await d.request("/manage/import");
  const result = await d.request("/manage/import", {
    method: "POST",
    headers: { origin: f.issuer },
    form: {
      csrf: inputs(page.text).csrf,
      action: "review",
      source,
      mapping: "{}",
    },
  });
  assert.equal(result.status, 200);
  for (const blocker of blockers) assert.ok(result.text.includes(blocker));
  assert.doesNotMatch(
    result.text,
    /DO-NOT-RETURN|reviewId|reviewCsrf|\/manage\/import\/approve|Apply reviewed import/,
  );
});

for (const point of ["before-audit", "before-commit", "after-data-commit"])
  test(`C5 import ${point} crash preserves atomic outcomes and exact-review recovery`, async (t) => {
    const f = await fixture(t, { approveFixtures: true, childProcess: true }),
      { entry, decision } = await transfer(f);
    await f.arm({ operation: "applyImport", point, action: "block" });
    const pending = f
      .management("/v2/import", { method: "POST", json: decision })
      .catch(() => null);
    await f.boundary();
    await f.kill();
    await pending;
    await f.restart();
    const result = await f.management("/v2/import", {
      method: "POST",
      json: decision,
    });
    assert.equal(result.status, 200);
    validCandidate("operations/import-result.json", result.json);
    assert.equal(result.json.outcomes[0].outcome, "imported");
    assert.equal(
      (await f.management("/v2/export")).json.entries.filter(
        (e) => e.id === entry.id,
      ).length,
      1,
    );
    assert.equal(
      (await f.management("/v2/audit?eventType=context.imported")).json.events
        .length,
      1,
    );
  });
test("C5 export cannot succeed when its required audit append fails", async (t) => {
  const f = await fixture(t, { approveFixtures: true, childProcess: true });
  await f.arm({
    operation: "exportContext",
    point: "before-audit",
    action: "throw",
  });
  const result = await f.management("/v2/export");
  assert.notEqual(result.status, 200);
  await f.restart();
  assert.deepEqual(
    (await f.management("/v2/audit?eventType=context.exported")).json.events,
    [],
  );
});
test("C5 rejected current imports never enter authorized query/get while deleted source remains retained", async (t) => {
  const f = await fixture(t, { approveFixtures: true, childProcess: true });
  const bundle = (await f.management("/v2/export")).json,
    entry = structuredClone(
      bundle.entries.find((e) => e.record.status === "active"),
    );
  entry.id = `urn:uuid:${randomUUID()}`;
  entry.subject.id = bundle.subject.id = "urn:foreign:rejected-subject";
  entry.content.value = "private rejected transfer sentinel";
  entry.classification.categories = ["general_preferences"];
  entry.record.version = 1;
  entry.record.relationships = [];
  entry.record.provenance.confirmations = [
    {
      disposition: "rejected",
      confirmedBy: { id: entry.subject.id },
      confirmedAt: new Date().toISOString(),
    },
  ];
  const deleted = structuredClone(entry);
  deleted.id = `urn:uuid:${randomUUID()}`;
  deleted.record.status = "deleted";
  bundle.entries = [entry, deleted];
  const raw = JSON.stringify(bundle);
  const preview = await f.management("/v2/import?dryRun=true", {
    method: "POST",
    json: { export: raw },
  });
  const review = (
    await f.management("/experiment/import/review", {
      method: "POST",
      json: { export: raw },
    })
  ).json;
  const result = await f.management("/v2/import", {
    method: "POST",
    json: {
      reviewId: review.reviewId,
      csrf: review.csrf,
      subjects: review.subjects,
    },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.json.outcomes, preview.json.outcomes);
  const token = await authorize(f);
  const found = await query(f, token, {
    query: "private rejected transfer sentinel",
  });
  assert.equal(found.status, 200);
  assert.deepEqual(found.json.entries, []);
  assert.doesNotMatch(found.text, /private rejected transfer sentinel/);
  // A real authorized query/get control distinguishes non-disclosure from a broken grant.
  const readable = await query(f, token);
  assert.equal((await get(f, token, readable.json.entries[0].ref)).status, 200);
  for (const id of [entry.id, deleted.id]) {
    const denied = await get(f, token, id);
    assert.equal(denied.status, 403);
    assert.doesNotMatch(denied.text, /private rejected transfer sentinel/);
  }
  assert.equal(preview.json.outcomes[0].outcome, "rejected");
  assert.equal(preview.json.outcomes[1].outcome, "imported");
  await f.restart();
  const exported = (await f.management("/v2/export")).json.entries;
  assert.equal(
    exported.some((e) => e.id === entry.id),
    false,
  );
  assert.deepEqual(
    exported.find((e) => e.id === deleted.id),
    deleted,
  );
  assert.equal(JSON.stringify(bundle), raw);
});
test("C5 exact raw history retries and re-exported history remain duplicates after restart", async (t) => {
  const started = performance.now();
  let phase = "start", status;
  t.after(() => {
    if (t.passed) return;
    // Fixed stage labels and numeric observations only. Never log an export,
    // request, response body, credential or child stderr.
    t.diagnostic(
      `hcp-failure: case=history-retry phase=${phase} status=${status ?? "-"} elapsedMs=${Math.round(performance.now() - started)}`,
    );
  });
  const f = await fixture(t, { approveFixtures: true, childProcess: true });
  async function request(stage, route, options) {
    phase = stage;
    status = undefined;
    const response = await f.management(route, options);
    if (Number.isInteger(response.status)) status = response.status;
    assert.equal(status, 200);
    return response;
  }
  const bundle = (await request("export", "/v2/export")).json,
    entry = structuredClone(
      bundle.entries.find((e) => e.record.status === "active"),
    );
  entry.id = `urn:uuid:${randomUUID()}`;
  entry.subject.id = bundle.subject.id = "urn:foreign:versioned-subject";
  entry.record.relationships = [];
  entry.record.version = 1;
  entry.classification.categories = ["general_preferences"];
  entry.usePolicy.rules.principal.permittedPurposes = ["urn:purpose:previous"];
  const previous = structuredClone(entry);
  previous.content.value = "previous private wording";
  entry.record.version = 2;
  entry.classification.categories = ["work_context"];
  entry.usePolicy.rules.principal.permittedPurposes = ["urn:purpose:current"];
  bundle.entries = [entry];
  bundle.versions = [previous];
  const raw = JSON.stringify(bundle);
  const apply = async (stage, source) => {
    const review = (
      await request(stage + "-review", "/experiment/import/review", {
        method: "POST",
        json: { export: source },
      })
    ).json;
    assert.ok(typeof review?.reviewId === "string" && review.reviewId.length > 0);
    const result = await request(stage + "-apply", "/v2/import", {
      method: "POST",
      json: {
        reviewId: review.reviewId,
        csrf: review.csrf,
        subjects: review.subjects,
      },
    });
    return result.json;
  };
  assert.equal((await apply("initial", raw)).outcomes[0].outcome, "imported");
  phase = "restart";
  status = undefined;
  await f.restart();
  assert.equal((await apply("retry", raw)).outcomes[0].outcome, "skipped");
  const exported = (await request("re-export", "/v2/export?include=versions")).json;
  exported.entries = exported.entries.filter((e) => e.id === entry.id);
  exported.versions = exported.versions.filter((e) => e.id === entry.id);
  assert.equal(exported.entries.length, 1);
  assert.equal(exported.versions.length, 1);
  assert.deepEqual(exported.versions[0].classification, entry.classification);
  assert.equal(
    (await apply("re-exported", JSON.stringify(exported))).outcomes[0].outcome,
    "skipped",
  );
});
for (const browser of [false, true])
  for (const point of [
    "during-management-serialization",
    ...(browser ? ["during-management-page-render"] : []),
  ])
    for (const mode of [
      "session",
      "review",
      "original-review",
      ...(point === "during-management-page-render" ? ["adjacent-clock"] : []),
    ])
      test(`C8 ${browser ? "browser" : "API"} import ${mode} expiry at ${point}`, async (t) => {
        const { OAuthDriver, inputs } = require("./authorization-fixture.cjs");
        const f = await fixture(t, {
            approveFixtures: true,
            childProcess: true,
          }),
          d = new OAuthDriver(f, "a");
        await d.begin();
        await d.login();
        const session = d.jar.get("__Host-hcp-human"),
          { entry } = await transfer(f),
          bundle = (await f.management("/v2/export")).json;
        bundle.entries = [entry];
        let decision;
        if (browser) {
          const page = await d.request("/manage/import");
          const reviewed = await d.request("/manage/import", {
            method: "POST",
            headers: { origin: f.issuer },
            form: {
              csrf: inputs(page.text).csrf,
              action: "review",
              source: JSON.stringify(bundle),
              mapping: "{}",
            },
          });
          assert.equal(reviewed.status, 200);
          decision = { ...inputs(reviewed.text), attest: "yes" };
        } else {
          const reviewed = await f.context(
            "/experiment/import/review",
            session,
            {
              method: "POST",
              json: { export: JSON.stringify(bundle) },
            },
          );
          assert.equal(reviewed.status, 200);
          const r = reviewed.json;
          decision = {
            reviewId: r.reviewId,
            csrf: r.csrf,
            subjects: r.subjects,
          };
        }
        const apply = () =>
          browser
            ? d.request("/manage/import/approve", {
                method: "POST",
                headers: { origin: f.issuer },
                form: decision,
              })
            : f.context("/v2/import", session, {
                method: "POST",
                json: decision,
              });
        const originalPath = ["original-review", "adjacent-clock"].includes(
          mode,
        );
        if (!originalPath) {
          const original = await apply(),
            replay = await apply();
          assert.equal(original.status, 200);
          assert.equal(replay.status, 200);
          if (browser) {
            assert.match(replay.text, /Import recorded/);
            assert.ok(replay.text.includes(entry.id));
          } else {
            assert.deepEqual(replay.json, original.json);
            assert.equal(replay.json.outcomes[0].outcome, "imported");
            assert.equal("original" in replay.json, false);
          }
        }
        await f.arm({
          operation: "applyImport",
          point,
          action: "advance",
          now:
            Date.now() +
            (mode === "adjacent-clock"
              ? 0
              : mode === "session"
                ? 12 * 3600_000 + 1000
                : 600_001),
          ...(mode === "adjacent-clock"
            ? { nextNow: Date.now() + 12 * 3600_000 + 1000 }
            : {}),
        });
        const expired = await apply();
        assert.equal(
          expired.status,
          originalPath ? 200 : mode === "session" ? 401 : 403,
        );
        if (mode === "original-review")
          assert.ok(expired.text.includes(entry.id));
        else if (mode === "adjacent-clock") {
          assert.match(expired.text, /committed/);
          assert.doesNotMatch(expired.text, /urn:uuid|foreign:|outcomes/);
        } else
          assert.doesNotMatch(
            expired.text,
            /committed|Import recorded|urn:uuid|written notes|foreign:|association|outcomes/,
          );
        await f.restart();
        assert.equal(
          (await f.management("/v2/audit?eventType=context.imported")).json
            .events.length,
          1,
        );
        assert.equal(
          (await f.management("/v2/export")).json.entries.filter(
            (e) => e.id === entry.id,
          ).length,
          1,
        );
      });

test("C8 zero-entry import commits one audit event, while dry run commits none", async (t) => {
  const f = await fixture(t, { approveFixtures: true, childProcess: true });
  const bundle = (await f.management("/v2/export")).json;
  for (const key of [
    "entries",
    "versions",
    "rules",
    "directives",
    "delegations",
    "audit",
  ])
    bundle[key] = [];
  const source = JSON.stringify(bundle);
  const preview = await f.management("/v2/import?dryRun=true", {
    method: "POST",
    json: { export: source },
  });
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.json.outcomes, []);
  assert.equal(
    (await f.management("/v2/audit?eventType=context.imported")).json.events
      .length,
    0,
  );
  const review = (
    await f.management("/experiment/import/review", {
      method: "POST",
      json: { export: source },
    })
  ).json;
  const decision = {
    reviewId: review.reviewId,
    csrf: review.csrf,
    subjects: review.subjects,
  };
  const original = await f.management("/v2/import", {
    method: "POST",
    json: decision,
  });
  assert.equal(original.status, 200);
  assert.deepEqual(original.json.outcomes, []);
  await f.restart();
  const replay = await f.management("/v2/import", {
    method: "POST",
    json: decision,
  });
  assert.deepEqual(replay.json, original.json);
  assert.equal(
    (await f.management("/v2/audit?eventType=context.imported")).json.events
      .length,
    1,
  );
});

for (const [route, operation] of [
  ["/v2/export", "exportContext"],
  ["/v2/audit/export", "exportAudit"],
])
  for (const point of [
    "before-commit",
    "after-data-commit",
    "during-management-serialization",
  ])
    test(`C5 ${operation} ${point} expiry records only attempted release`, async (t) => {
      const { OAuthDriver } = require("./authorization-fixture.cjs");
      const f = await fixture(t, { approveFixtures: true, childProcess: true }),
        d = new OAuthDriver(f, "a");
      await d.begin();
      await d.login();
      await f.arm({
        operation,
        point,
        action: "advance",
        now: Date.now() + 12 * 3600_000 + 1000,
      });
      const result = await f.context(route, d.jar.get("__Host-hcp-human"));
      assert.equal(result.status, 401);
      assert.doesNotMatch(
        result.text,
        /written notes|urn:uuid|context.created/,
      );
      await f.restart();
      const events = (
        await f.management("/v2/audit?eventType=context.exported")
      ).json.events;
      assert.equal(events.length, point === "before-commit" ? 0 : 1);
      for (const event of events) assert.equal(event.data.release, "attempted");
    });
for (const browser of [false, true])
  test(`C5 ${browser ? "browser" : "API"} uncertain import error does not claim completion`, async (t) => {
    const { OAuthDriver, inputs } = require("./authorization-fixture.cjs");
    const f = await fixture(t, { approveFixtures: true, childProcess: true }),
      d = new OAuthDriver(f, "a");
    await d.begin();
    await d.login();
    const session = d.jar.get("__Host-hcp-human"),
      { entry } = await transfer(f),
      bundle = (await f.management("/v2/export")).json;
    bundle.entries = [entry];
    let decision;
    if (browser) {
      const page = await d.request("/manage/import");
      const review = await d.request("/manage/import", {
        method: "POST",
        headers: { origin: f.issuer },
        form: {
          csrf: inputs(page.text).csrf,
          action: "review",
          source: JSON.stringify(bundle),
          mapping: "{}",
        },
      });
      decision = { ...inputs(review.text), attest: "yes" };
    } else {
      const r = (
        await f.context("/experiment/import/review", session, {
          method: "POST",
          json: { export: JSON.stringify(bundle) },
        })
      ).json;
      decision = { reviewId: r.reviewId, csrf: r.csrf, subjects: r.subjects };
    }
    await f.arm({
      operation: "applyImport",
      point: "after-data-commit",
      action: "throw",
    });
    const result = browser
      ? await d.request("/manage/import/approve", {
          method: "POST",
          headers: { origin: f.issuer },
          form: decision,
        })
      : await f.context("/v2/import", session, {
          method: "POST",
          json: decision,
        });
    assert.notEqual(result.status, 200);
    assert.doesNotMatch(
      result.text,
      /Import recorded|committed|urn:uuid|outcomes/,
    );
    await f.restart();
    assert.equal(
      (await f.management("/v2/audit?eventType=context.imported")).json.events
        .length,
      1,
    );
    assert.equal(
      (await f.management("/v2/export")).json.entries.filter(
        (e) => e.id === entry.id,
      ).length,
      1,
    );
  });
