const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const {
  initializeInstalled,
  serveInstalled,
  readSource,
} = require("../../../dist/infrastructure/hcp-experiment/source.js");
const { request, OAuthDriver, inputs } = require("./authorization-fixture.cjs");
const { mcpQuery, mcpGet } = require("./mcp-helpers.cjs");
async function setup(t, profile = "claude-code") {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "c8c-source-")),
  );
  fs.chmodSync(root, 0o700);
  let server;
  t.after(async () => {
    await server?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const free = async () => {
    const s = require("node:net").createServer();
    await new Promise((r) => s.listen(0, "127.0.0.1", r));
    const port = s.address().port;
    await new Promise((r) => s.close(r));
    return port;
  };
  const seal = await initializeInstalled(
    root,
    async (r) => {
      assert.equal(r.fixtures.length, 2);
      return "approve " + r.digest;
    },
    "openssl",
    await free(),
    await free(),
    profile,
  );
  const source = readSource(root);
  const { issuer, clients } = source.descriptor.configuration;
  const f = {
    root,
    source,
    seal,
    issuer,
    human: source.humanCredential,
    redirects: { [clients[0].id]: clients[0].redirectUri },
    request: (route, options) =>
      request(new URL(route, issuer), source.tls, options),
    get server() {
      return server;
    },
    async open() {
      server = await serveInstalled(root, seal, profile);
    },
  };
  await f.open();
  return f;
}
async function demoMemories(f, d) {
  const form = inputs((await d.request("/manage/entries")).text);
  assert.equal(
    (
      await d.request("/manage/login", {
        method: "POST",
        headers: { origin: f.issuer },
        form: { ...form, credential: f.human },
      })
    ).status,
    303,
  );
  return { form, page: (await d.request("/manage/entries")).text };
}
test("installed mode closes direct write and independent authorization paths", async (t) => {
  const f = await setup(t);
  const { json } = await f.request("/experiment/capabilities");
  assert.equal(json.publicEntryRead, true);
  assert.equal(json.publicEntryWrite, false);
  assert.deepEqual(json.writeDeclarationTypes, []);
  for (const route of [
    "/manage/person/new",
    "/manage/import",
    "/manage/export",
    "/auth",
    "/experiment/policy",
    "/v2/entries",
    "/v2/import",
    "/manage/classification/approve",
  ]) {
    for (const method of ["GET", "POST", "PUT"])
      assert.ok(
        [403, 404].includes((await f.request(route, { method })).status),
        method + " " + route,
      );
  }
  const d = new OAuthDriver(f, "claude-code-c7b");
  const { form, page } = await demoMemories(f, d);
  assert.ok(page.includes("Claude Code C7b synthetic trial can read"));
  assert.match(page, /Blue Lantern/);
  assert.match(page, /concise written summary/);
  assert.doesNotMatch(page, /editor|Inspect memory|correction/);
  assert.doesNotMatch(
    (await d.request("/manage")).text,
    /Add your own|Export|Import/,
  );
  assert.doesNotMatch(
    (await d.request("/manage/policy")).text,
    /Set rule|Set directive/,
  );
  assert.equal(
    (
      await d.request("/manage/policy", {
        method: "POST",
        headers: { origin: f.issuer },
        form: { ...form, kind: "rules" },
      })
    ).status,
    403,
  );
  await f.server.close();
  await f.open();
});
for (const [name, sql] of Object.entries({
  mixed:
    'UPDATE entries SET classification=\'{"categories":["general_preferences","work_context"]}\'',
  altered:
    "UPDATE entry_versions SET document=json_set(document,'$.content.value','changed')",
  extraVersion:
    "INSERT INTO entry_versions SELECT entry_id,2,json_set(document,'$.record.version',2),NULL FROM entry_versions LIMIT 1",
  extraEntry:
    "INSERT INTO entries SELECT 'urn:uuid:1253540a-e937-42ea-bf63-bda898e00f79',subject,1,classification,status FROM entries LIMIT 1",
  policy: "UPDATE version_policies SET document='{}'",
}))
  test("installed inventory refuses " + name, async (t) => {
    const f = await setup(t);
    await f.server.close();
    const db = new DatabaseSync(path.join(f.root, "data/entries.sqlite"));
    try {
      const trigger = db
        .prepare(
          "SELECT sql FROM sqlite_schema WHERE name='versions_no_update'",
        )
        .get().sql;
      db.exec(
        "PRAGMA foreign_keys=OFF; DROP TRIGGER versions_no_update; " +
          sql +
          "; " +
          trigger,
      );
    } finally {
      db.close();
    }
    await assert.rejects(f.open());
  });
const helper = () =>
  import("../../../../../apps/desktop/runtime/hcp/discovery.mjs");
for (const [profile, id, name, other] of [
  [
    "local-review",
    "cr-local-review",
    "Context Router · Local review",
    "desktop-rehearsal",
  ],
  [
    "desktop-rehearsal",
    "cr-desktop-rehearsal",
    "Context Router · Desktop MCP (offline)",
    "local-review",
  ],
])
  test(
    profile +
      " binds a distinct installed identity and the same temporary consent limits",
    async (t) => {
      const f = await setup(t, profile);
      const {
        inspectInstalled,
        serveSource,
      } = require("../../../dist/infrastructure/hcp-experiment/source.js");
      const { connect, discover } = await helper();
      const { openAuthorization } = await import(
        "../../../../../scripts/hcp/authorize-host.mjs"
      );
      const client = f.source.descriptor.configuration.clients[0];
      assert.equal(client.id, id);
      assert.equal(client.name, name);
      const { page: memories } = await demoMemories(f, new OAuthDriver(f, id));
      assert.doesNotMatch(memories, /Claude Code|Anthropic/);
      assert.ok(memories.includes(name + " can read only the preference"));
      assert.match(memories, /The work item stays private/);
      assert.deepEqual(client.operator, {
        id: "https://example.test/operators/local-demo-person",
        name: "You (local demo operator)",
      });
      assert.throws(() => inspectInstalled(f.root, f.seal));
      assert.throws(() => inspectInstalled(f.root, f.seal, other));
      await assert.rejects(
        discover(
          f.source,
          () => assert.fail("unexpected request"),
          undefined,
          other,
        ),
        /validation failed/,
      );
      await assert.rejects(discover(f.source));
      await assert.rejects(openAuthorization(f.source));
      await assert.rejects(openAuthorization(f.source, { profile }));
      for (const patch of [
        { id: "claude-code-c7b" },
        { id: "cr-" + other },
        { name: "Claude Code C7b synthetic trial" },
        { operator: { id: "https://www.anthropic.com", name: "Anthropic" } },
      ]) {
        const clone = structuredClone(f.source.descriptor);
        Object.assign(clone.configuration.clients[0], patch);
        await assert.rejects(
          discover(
            { ...f.source, descriptor: clone },
            () => assert.fail("unexpected request"),
            undefined,
            profile,
          ),
          /validation failed/,
        );
      }
      const flow = await connect(
        f.source,
        f.server.installed,
        undefined,
        profile,
      );
      t.after(() => flow.close());
      const d = new OAuthDriver(f, client.id);
      await d.follow(await d.request(flow.url));
      await d.login();
      assert.match(d.page.text, /You \(local demo operator\)/);
      assert.ok(d.page.text.includes(name));
      assert.match(d.page.text, /max="900"/);
      const csrf = inputs(d.page.text).csrf;
      const over = await d.request(d.interactionPath + "/review", {
        method: "POST",
        headers: { origin: f.issuer },
        form: { csrf, durationSeconds: "901" },
      });
      assert.ok([400, 403].includes(over.status));
      await d.review({ durationSeconds: "900" });
      assert.doesNotMatch(d.page.text, /Elect persistent access/);
      const form = inputs((await d.approve()).text);
      assert.equal(
        (
          await request(client.redirectUri, f.source.tls, {
            method: "POST",
            headers: { origin: f.issuer },
            form,
          })
        ).status,
        200,
      );
      const { token, grantId } = await flow.wait;
      const grant = f.server.installed.approved;
      assert.equal(grant.grantId, grantId);
      assert.equal(grant.client.id, client.id);
      assert.deepEqual(grant.client.operator, client.operator);
      assert.equal(grant.grantType, "temporary");
      assert.deepEqual(grant.scopes, ["hcp:general_preferences:read"]);
      assert.ok(
        Date.parse(grant.expiresAt) - Date.parse(grant.issuedAt) <= 900000,
      );
      assert.equal(
        (await mcpQuery(f, token, { categories: ["work_context"] })).status,
        403,
      );
      await f.server.close();
      await assert.rejects(serveSource(f.root));
      await assert.rejects(serveInstalled(f.root, f.seal));
      await assert.rejects(serveInstalled(f.root, f.seal, other));
      await f.open();
    },
  );
async function localSession(t, profile = "local-review") {
  const f = await setup(t, profile);
  const id = "cr-" + profile;
  const { connect } = await helper();
  const flow = await connect(f.source, f.server.installed, undefined, profile);
  t.after(() => flow.close());
  const d = new OAuthDriver(f, id);
  await d.follow(await d.request(flow.url));
  await d.login();
  await d.review();
  const form = inputs((await d.approve()).text);
  assert.equal(
    (
      await request(f.redirects[id], f.source.tls, {
        method: "POST",
        headers: { origin: f.issuer },
        form,
      })
    ).status,
    200,
  );
  const { token, grantId } = await flow.wait;
  await flow.close();
  const session = f.server.installed;
  const { LocalReview } = await import(
    "../../../../../apps/desktop/runtime/hcp/local-review.mjs"
  );
  const { reviewedPlan } = await import(
    "../../../../../apps/desktop/runtime/hcp/plan.mjs"
  );
  const auth = { token, grantId, until: session.current(token) };
  const other =
    profile === "local-review" ? "desktop-rehearsal" : "local-review";
  assert.throws(
    () =>
      new LocalReview(f.source, session, auth, reviewedPlan, () => {}, other),
  );
  const wrong = structuredClone(session.approved);
  wrong.client.operator.name = "Anthropic";
  assert.throws(
    () =>
      new LocalReview(
        f.source,
        { approved: wrong },
        auth,
        reviewedPlan,
        () => {},
        profile,
      ),
  );
  const review = new LocalReview(
    f.source,
    session,
    auth,
    reviewedPlan,
    () => {},
    profile,
  );
  session.guardReads((...args) => review.admit(...args));
  t.after(() => review.close());
  const revoke = async () => {
    const controls = await d.request(
      "/manage?grantId=" + encodeURIComponent(grantId),
    );
    const result = await d.request("/manage/revoke", {
      method: "POST",
      headers: { origin: f.issuer },
      form: { csrf: inputs(controls.text).csrf, grantId },
    });
    assert.equal(result.status, 303);
  };
  return { f, d, review, auth, session, revoke };
}
for (const profile of ["local-review", "desktop-rehearsal"])
  test(
    profile + " consumes each action once and proves both denials on the wire",
    async (t) => {
      const { review, auth, session, revoke } = await localSession(t, profile);
      assert.equal(review.desktop, profile === "desktop-rehearsal");
      await review.list();
      assert.equal(
        await review.preference(),
        "Synthetic C7b persona prefers a concise written summary.",
      );
      await review.work();
      assert.ok(
        Date.parse(review.useUntil) <= auth.until &&
          Date.parse(review.useUntil) > Date.now(),
      );
      review.prepare();
      await revoke();
      assert.equal(session.revoked, auth.grantId);
      await review.check();
      assert.equal(review.current(), false);
      assert.deepEqual(review.evidence, [
        "list:200",
        "query:200",
        "get:200",
        "work:403",
        "fresh:401",
      ]);
      await assert.rejects(review.check());
    },
  );
test("local review cancellation stops the next read and stale results", async (t) => {
  const { review } = await localSession(t);
  await review.list();
  const read = review.preference();
  review.close();
  await assert.rejects(read);
  await assert.rejects(review.work());
  assert.deepEqual(review.evidence, ["list:200"]);
});
test("local review refuses unexpected read, prior denial and expired bearer as fresh evidence", async (t) => {
  const { review, auth } = await localSession(t);
  await review.list();
  assert.throws(() => review.admit(auth.token));
  await assert.rejects(review.check());
  await assert.rejects(review.preference());
  assert.deepEqual(review.evidence, ["list:200"]);
});
test("local review cannot turn token expiry into proof of manual revocation", async (t) => {
  const { review, auth, revoke } = await localSession(t);
  await review.list();
  await review.preference();
  await review.work();
  review.prepare();
  await revoke();
  t.mock.timers.enable({ apis: ["Date"], now: auth.until });
  await assert.rejects(review.check());
  assert.equal(review.evidence.includes("fresh:401"), false);
});
test("legacy installed profile cannot be opened as the local reviewer", async (t) => {
  const f = await setup(t);
  const { discover } = await helper();
  await assert.rejects(
    discover(f.source, undefined, undefined, "local-review"),
  );
  await f.server.close();
  await assert.rejects(serveInstalled(f.root, f.seal, "local-review"));
  await f.open();
});
async function start(t, f, review = true) {
  const { connect } = await helper();
  const flow = await connect(f.source, f.server.installed);
  t.after(() => flow.close());
  const d = new OAuthDriver(f, "claude-code-c7b");
  await d.follow(await d.request(flow.url));
  await d.login();
  if (review) await d.review({ durationSeconds: "900" });
  return { flow, d };
}
test("discovery rejects substituted metadata before opening authorization", async (t) => {
  const f = await setup(t);
  const { discover } = await helper();
  const real = await discover(f.source);
  for (const [step, key, wrong] of [
    [0, "result", {}],
    [1, "category_registry", 2],
    [1, "mcp_endpoint", f.issuer + "/mcp"],
    [1, "provider", f.issuer + "/"],
    [1, "conformsTo", ["interop"]],
    [1, "hcp_version", "2.0-draft-3"],
    [2, "resource", f.issuer + "/v2/mcp"],
    [3, "issuer", f.issuer + "/"],
    [3, "response_modes_supported", ["query"]],
  ]) {
    let i = 0;
    await assert.rejects(
      discover(f.source, async () => {
        const j = i++;
        return j === step ? { ...real[j], [key]: wrong } : real[j];
      }),
    );
    assert.equal(i, step + 1);
  }
});
test("installed consent cancelled during a slow POST cannot issue or replay on reopen", async (t) => {
  const f = await setup(t),
    { flow, d } = await start(t, f);
  const submit = (extra = {}) =>
    d.request(d.interactionPath + "/approve", {
      method: "POST",
      headers: { origin: f.issuer },
      form: d.reviewed,
      ...extra,
    });
  let held = false;
  const result = await submit({
    headers: { origin: f.issuer, expect: "100-continue" },
    holdBody: async () => {
      held = true;
      f.server.installed.cancel();
    },
  });
  assert.ok(held);
  assert.equal(result.status, 403);
  await flow.close();
  await f.server.close();
  await f.open();
  const another = await start(t, f);
  assert.equal((await submit()).status, 403);
  await another.flow.close();
  assert.deepEqual(
    (
      await f.request("/v2/grants", {
        headers: { authorization: "Bearer " + f.human },
      })
    ).json.grants,
    [],
  );
});
test("installed exact-grant query/get, work refusal, manual revoke and restart", async (t) => {
  const f = await setup(t),
    { flow, d } = await start(t, f);
  const form = inputs((await d.approve()).text);
  const response = await request(f.redirects["claude-code-c7b"], f.source.tls, {
    method: "POST",
    headers: { origin: f.issuer },
    form,
  });
  assert.equal(response.status, 200);
  const { grantId, token } = await flow.wait;
  await flow.close();
  const session = f.server.installed;
  assert.ok(session.current(token) > Date.now());
  const query = await mcpQuery(f, token, {
    query: "written summary",
    categories: ["general_preferences"],
    maxEntries: 1,
  });
  const ref = query.json.result.structuredContent.entries[0].ref;
  assert.equal(
    (await mcpGet(f, token, ref)).json.result.structuredContent.entry.ref,
    ref,
  );
  assert.equal(
    (await mcpQuery(f, token, { categories: ["work_context"] })).status,
    403,
  );
  const activity = await d.request(
    "/manage/audit?grantId=" + encodeURIComponent(grantId),
  );
  assert.equal(
    activity.text.match(/data-event-type="context.read"/g)?.length,
    2,
  );
  const controls = await d.request(
    "/manage?grantId=" + encodeURIComponent(grantId),
  );
  const manual = await d.request("/manage/revoke", {
    method: "POST",
    headers: { origin: f.issuer },
    form: { csrf: inputs(controls.text).csrf, grantId },
  });
  assert.equal(manual.status, 303);
  assert.equal(session.revoked, grantId);
  assert.throws(() => session.current(token));
  for (let i = 0; i < 2; i++) {
    if (i) {
      await f.server.close();
      await f.open();
    }
    f.server.installed.guardReads(() => {
      throw Error("no active host");
    });
    const refusal = await mcpQuery(f, token);
    assert.equal(refusal.status, 401);
    assert.equal(refusal.json.error, "invalid_token");
    assert.equal((await mcpGet(f, token, ref)).status, 401);
    for (const [route, method] of [
      ["/v2/entries/query", "POST"],
      ["/v2/entries/" + encodeURIComponent(ref), "GET"],
    ])
      assert.equal(
        (
          await f.request(route, {
            method,
            headers: { authorization: "Bearer " + token },
          })
        ).status,
        401,
      );
  }
});
test("approval committed before cancellation is closed, inspectable and blocks another attempt until resolved", async (t) => {
  const f = await setup(t),
    { flow, d } = await start(t, f);
  const form = inputs((await d.approve()).text);
  assert.ok(form.code);
  const id = f.server.installed.approved.grantId;
  f.server.installed.cancel();
  await flow.close();
  await assert.rejects(flow.wait);
  assert.equal((await d.approve()).status, 403);
  await f.server.close();
  await f.open();
  const retained = await d.request("/manage?grantId=" + encodeURIComponent(id));
  assert.match(retained.text, /Revoke grant/);
  assert.throws(() => f.server.installed.begin(f.issuer + "/auth"));
  const r = await d.request("/manage/revoke", {
    method: "POST",
    headers: { origin: f.issuer },
    form: { csrf: inputs(retained.text).csrf, grantId: id },
  });
  assert.equal(r.status, 303);
});
test("verified decline consumes the callback once without exchange", async (t) => {
  const f = await setup(t),
    { flow, d } = await start(t, f, false);
  const decline = await d.request(d.interactionPath + "/decline", {
    method: "POST",
    headers: { origin: f.issuer },
    form: { csrf: inputs(d.page.text).csrf },
  });
  const form = inputs((await d.follow(decline)).text);
  assert.equal(form.error, "access_denied");
  const post = () =>
    request(f.redirects["claude-code-c7b"], f.source.tls, {
      method: "POST",
      headers: { origin: f.issuer },
      form,
    });
  assert.equal((await post()).status, 200);
  await assert.rejects(flow.wait, { cause: "access_denied" });
  assert.equal((await post()).status, 400);
  assert.equal(f.server.installed.approved, undefined);
});
test("a ten-minute interaction survives minute five but admission closes at the provider deadline", () => {
  const {
    InstalledSession,
  } = require("../../../dist/infrastructure/hcp-experiment/installed.js");
  const s = new InstalledSession("unused", Infinity);
  const clock = Date.now,
    now = Date.now();
  try {
    Date.now = () => now;
    s.attach(
      {
        bindInstalled() {},
        listGrants() {
          return [];
        },
      },
      "test",
    );
    const u = new URL("https://localhost:19443/auth?state=current");
    s.begin(u.href);
    s.allow("GET", u.pathname + u.search, u);
    s.bind("one", "current", now + 600000);
    Date.now = () => now + 301000;
    assert.equal(s.isLogin("one"), true);
    s.review(new Date(now + 361000).toISOString());
    Date.now = () => now + 361000;
    assert.equal(s.waiting(), false);
    assert.throws(() => s.pending("one"));
    Date.now = () => now + 600000;
    assert.throws(() => s.pending("one"));
  } finally {
    Date.now = clock;
  }
});

for (const action of ["cancel", "timeout", "completed"])
  test("token exchange admission through commit · " + action, async (t) => {
    const f = await setup(t),
      s = f.server.installed;
    const d = new OAuthDriver(
      {
        ...f,
        request(route, options) {
          if (route.startsWith("/auth?"))
            s.begin(new URL(route, f.issuer).href);
          if (route === "/token")
            return f.request(route, {
              ...options,
              headers: { ...options.headers, expect: "100-continue" },
              holdBody: async () => {
                if (action === "cancel") s.cancel();
                else if (action === "timeout")
                  s.review(new Date().toISOString());
              },
            });
          return f.request(route, options);
        },
      },
      "claude-code-c7b",
    );
    await d.begin();
    await d.login();
    await d.review({ durationSeconds: "900" });
    d.code = inputs((await d.approve()).text).code;
    assert.ok(d.code);
    const { status, json } = await d.exchange();
    assert.equal(status === 200, action === "completed");
    assert.equal(!!json?.access_token, action === "completed");
    await f.server.close();
    const db = new DatabaseSync(path.join(f.root, "data/entries.sqlite"), {
      readOnly: true,
    });
    try {
      assert.equal(
        db
          .prepare(
            "SELECT COUNT(*) n FROM protocol_objects WHERE model='AccessToken'",
          )
          .get().n,
        Number(action === "completed"),
      );
      assert.equal(
        db
          .prepare(
            "SELECT COUNT(*) n FROM protocol_objects WHERE model='AuthorizationCode' AND consumed IS NOT NULL",
          )
          .get().n,
        Number(action === "completed"),
      );
      assert.equal(
        db
          .prepare("SELECT status FROM grants WHERE id=?")
          .get(s.approved.grantId).status,
        "active",
      );
    } finally {
      db.close();
    }
  });
async function issued(t, f) {
  const { flow, d } = await start(t, f);
  const form = inputs((await d.approve()).text);
  await request(f.redirects["claude-code-c7b"], f.source.tls, {
    method: "POST",
    headers: { origin: f.issuer },
    form,
  });
  const v = await flow.wait;
  await flow.close();
  return { ...v, d };
}
test("host admission blocks premature, mismatched, HTTP and second calls before audit", async (t) => {
  const f = await setup(t),
    { token, d, grantId } = await issued(t, f);
  let allow = false,
    refused = 0;
  f.server.installed.guardReads((bearer, name, input) => {
    if (
      !allow ||
      token !== bearer ||
      name !== "hcp_queryContext" ||
      input.query !== "written summary"
    ) {
      refused++;
      throw Error("refused");
    }
    allow = false;
    return () => {};
  });
  const query = () => mcpQuery(f, token, { query: "written summary" });
  assert.equal((await query()).json.result, undefined);
  allow = true;
  await f.request("/v2/entries/query", {
    method: "POST",
    headers: { authorization: "Bearer " + token },
    json: {
      query: "written summary",
      purpose: require("./read-helpers.cjs").purpose,
    },
  });
  await mcpQuery(f, token);
  assert.equal((await query()).json.result.structuredContent.entries.length, 1);
  await query();
  assert.equal(refused, 4);
  const page = await d.request(
    "/manage/audit?grantId=" + encodeURIComponent(grantId),
  );
  assert.equal(page.text.match(/data-event-type="context.read"/g)?.length, 1);
  assert.doesNotMatch(
    (await d.request("/manage/audit")).text,
    /href="\/manage\/entries\//,
  );
});
for (const kind of ["directives", "rules", "deny"])
  test("stored policy before relay or read · " + kind, async (t) => {
    const f = await setup(t),
      { token, grantId, d } = await issued(t, f);
    await f.server.close();
    const db = new DatabaseSync(path.join(f.root, "data/entries.sqlite")),
      id = "urn:uuid:" + require("node:crypto").randomUUID();
    try {
      const doc =
        kind === "deny"
          ? {
              ruleId: id,
              operators: ["anthropic.com"],
              categories: ["general_preferences"],
              effect: "deny",
              setBy: "context-subject",
              createdAt: new Date().toISOString(),
            }
          : { operators: [] };
      db.prepare("INSERT INTO policies VALUES(?,?,?)").run(
        id,
        kind === "deny" ? "rules" : kind,
        JSON.stringify(doc),
      );
    } finally {
      db.close();
    }
    await f.open();
    const s = f.server.installed;
    s.approved = { grantId };
    assert.throws(() => s.current(token));
    const headers = { authorization: "Bearer " + token };
    if (kind !== "deny")
      assert.equal((await f.request("/v2/grants", { headers })).status, 503);
    // Exercise the HTTP provider directly before arming the MCP-only host.
    if (kind === "directives") {
      assert.equal(
        (
          await f.request("/v2/entries/query", {
            method: "POST",
            headers,
            json: {
              query: "written summary",
              purpose: require("./read-helpers.cjs").purpose,
            },
          })
        ).status,
        503,
      );
    }
    const {
      Conversation,
      TOOLS,
    } = require("../../../../../apps/desktop/runtime/hcp/conversation.mjs");
    const turn = new Conversation(() => s.current(token) > Date.now(), {});
    turn.listed = true;
    turn.phase = "tool";
    turn.expected = {
      name: TOOLS[0].name,
      input: {
        query: "written summary",
        purpose: require("./read-helpers.cjs").purpose,
      },
    };
    s.guardReads((credential, name, args) => {
      assert.equal(credential, token);
      return turn.admit(name, args);
    });
    const read = await mcpQuery(f, token, { query: "written summary" });
    if (kind === "directives") {
      assert.equal(read.status, 500);
      assert.equal(read.json.error.code, -32603);
    } else {
      assert.equal(read.status, 200);
      assert.equal(read.json.result.isError, true);
      assert.equal(read.headers["www-authenticate"], undefined);
      assert.ok(!read.json.result?.structuredContent?.entries?.length);
    }
    assert.match(
      (await d.request("/manage?grantId=" + encodeURIComponent(grantId))).text,
      /Revoke grant/,
    );
  });

test("a lost decline callback cannot reopen a decision or mint a grant", async (t) => {
  const f = await setup(t),
    { d, flow } = await start(t, f, false);
  const declinePath = d.interactionPath + "/decline";
  const csrf = inputs(d.page.text).csrf;
  const post = () =>
    d.request(declinePath, {
      method: "POST",
      headers: { origin: f.issuer },
      form: { csrf },
    });
  const declined = await post();
  assert.equal(inputs((await d.follow(declined)).text).error, "access_denied");
  await flow.close();
  await assert.rejects(flow.wait);
  await f.server.close();
  await f.open();
  assert.equal((await post()).status, 403);
  const grants = await f.request("/v2/grants", {
    headers: { authorization: "Bearer " + f.human },
  });
  assert.deepEqual(grants.json.grants, []);
});

test("a client relinquishment cannot be relabeled by a stale manual form", async (t) => {
  const f = await setup(t),
    { token, d, grantId } = await issued(t, f);
  const controls = await d.request(
    "/manage?grantId=" + encodeURIComponent(grantId),
  );
  const form = { csrf: inputs(controls.text).csrf, grantId };
  const s = f.server.installed;
  let transitions = 0;
  s.onRevoke = () => transitions++;
  assert.equal(
    (
      await f.request("/v2/grants/" + grantId, {
        method: "DELETE",
        headers: { authorization: "Bearer " + token },
      })
    ).status,
    204,
  );
  assert.equal(
    (
      await d.request("/manage/revoke", {
        method: "POST",
        headers: { origin: f.issuer },
        form,
      })
    ).status,
    303,
  );
  assert.equal(transitions, 0);
  assert.equal(s.revoked, undefined);
});
test("preflight validates installed identity before any new SQLite or port admission", async (t) => {
  const f = await setup(t);
  const {
    inspectInstalled,
  } = require("../../../dist/infrastructure/hcp-experiment/source.js");
  // Inspection must work without opening a second store, lease or listener.
  assert.equal(
    inspectInstalled(f.root, f.seal).descriptor.subjectId,
    f.source.descriptor.subjectId,
  );
  assert.throws(() =>
    inspectInstalled(f.root, { ...f.seal, identity: "0".repeat(64) }),
  );
  assert.equal((await f.request("/experiment/capabilities")).status, 200);
});
