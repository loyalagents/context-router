const { validCandidate } = require("./candidate-contract.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  ACCESS_TYPE,
  PURPOSES,
} = require("../../../dist/infrastructure/hcp-experiment/policy.js");
const { fixture, OAuthDriver, inputs } = require("./authorization-fixture.cjs");

test("app profile survives real OAuth initialization, reopen and reviewed replacement", async () => {
  const fs = require("node:fs"),
    path = require("node:path"),
    os = require("node:os");
  const {
    openProfile,
  } = require("../../../dist/infrastructure/hcp-experiment/app-profiles.js");
  const {
    authorizationProvider,
  } = require("../../../dist/infrastructure/hcp-experiment/oauth.js");
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "cr-profile-oauth-")),
  );
  fs.chmodSync(root, 0o700);
  const sample = {
    id: "marina",
    label: "Marina",
    preference: "Checklist",
    work: "Lighthouse",
  };
  const approve = async (text) =>
    text.startsWith("Reset ") ? "reset marina" : "approve";
  async function start(review, reset = false) {
    const profile = await openProfile(root, sample, review, reset);
    try {
      authorizationProvider(profile.authority);
      const material = profile.authority.protocolSecrets(() =>
        assert.fail("missing keys"),
      );
      return material.jwks.keys[0].kid;
    } finally {
      profile.close();
    }
  }
  const original = await start(approve);
  assert.equal(
    await start(async () => assert.fail("unexpected reseed")),
    original,
  );
  assert.notEqual(await start(approve, true), original);
});

test("invalid TLS startup releases the owned store for same-process reopen and reset", async (t) => {
  const fs = require("node:fs"),
    os = require("node:os"),
    path = require("node:path");
  const {
    createSyntheticAuthorization,
  } = require("../../../dist/composition/hcp-authorization.js");
  const {
    createSyntheticExperiment,
    openSyntheticExperiment,
    resetSyntheticExperiment,
  } = require("../../../dist/composition/hcp-experiment.js");
  const sandbox = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "hcp-c2-tls-failure-")),
  );
  fs.chmodSync(sandbox, 0o700);
  t.after(() => fs.rmSync(sandbox, { recursive: true }));
  const paths = { sandbox, root: path.join(sandbox, "experiment") };
  const initial = createSyntheticExperiment(paths),
    storeId = initial.storeId;
  initial.close();
  await assert.rejects(
    createSyntheticAuthorization(paths, {
      reopen: true,
      tls: { key: "invalid PEM", cert: "invalid PEM" },
      humanCredential: "unused-before-TLS-validation",
      clients: [],
    }),
    { code: "ERR_OSSL_PEM_NO_START_LINE" },
  );
  const reopened = openSyntheticExperiment(paths);
  try {
    assert.equal(reopened.storeId, storeId);
  } finally {
    reopened.close();
  }
  resetSyntheticExperiment(paths);
});

test("real HTTPS RAR and scope-only affirmative consent, actor isolation, own grant, human history and revoke", async (t) => {
  const f = await fixture(t);
  const a = new OAuthDriver(f, "a"),
    b = new OAuthDriver(f, "b");
  await a.begin();
  assert.equal((await f.management("/v2/grants")).json.grants.length, 0);
  await a.login();
  assert.equal(
    (await f.management("/v2/grants")).json.grants.length,
    0,
    "login must create no authority",
  );
  const a1 = await a.consentAndExchange();
  assert.equal(a1.status, 200);
  assert.equal(a1.json.refresh_token, undefined);
  assert.ok(a1.json.expires_in > 0 && a1.json.expires_in <= 3600);
  const ownA1 = await f.context("/v2/grants", a1.json.access_token);
  assert.equal(ownA1.status, 200);
  validCandidate("operations/read-own-grant-result.json", ownA1.json);
  assert.deepEqual(Object.keys(ownA1.json).sort(), ["directives", "grant"]);
  assert.deepEqual(ownA1.json.directives, []);
  assert.deepEqual(a1.json.authorization_details, ownA1.json.grant.access);
  await a.begin({ scopeOnly: true });
  assert.equal(
    a.stage,
    "consent",
    "prior login/consent does not silently approve",
  );
  const a2 = await a.consentAndExchange();
  await b.begin();
  await b.login();
  const b1 = await b.consentAndExchange();
  const ownA2 = await f.context("/v2/grants", a2.json.access_token),
    ownB = await f.context("/v2/grants", b1.json.access_token);
  assert.equal(ownA1.json.grant.subject.id, ownA2.json.grant.subject.id);
  assert.notEqual(ownA1.json.grant.subject.id, ownB.json.grant.subject.id);
  const list = (await f.management("/v2/grants")).json;
  validCandidate("operations/grants-list-result.json", list);
  assert.deepEqual(Object.keys(list), ["grants"]);
  assert.equal(list.grants.length, 3);
  assert.deepEqual(
    list.grants.map((g) => g.grantId),
    [ownA1, ownA2, ownB].map((r) => r.json.grant.grantId),
  );
  const grant = ownA1.json.grant.grantId;
  assert.equal(
    (
      await f.context(
        `/v2/grants/${ownA2.json.grant.grantId}`,
        a1.json.access_token,
        { method: "DELETE" },
      )
    ).status,
    403,
  );
  const refused = await f.management(`/v2/grants/${grant}`, {
    method: "DELETE",
    headers: { "hcp-version": "9.9" },
  });
  assert.equal(refused.status, 400);
  assert.equal(refused.headers["hcp-version"], "2.0-draft-4");
  assert.equal(
    refused.json.type,
    "https://hcp.example/problems/unsupported-version",
  );
  assert.deepEqual(
    (await f.context("/v2/grants", a1.json.access_token)).json,
    ownA1.json,
  );
  const revoke = await f.management(`/v2/grants/${grant}`, {
    method: "DELETE",
  });
  assert.equal(revoke.status, 204);
  assert.equal(revoke.headers["hcp-version"], "2.0-draft-4");
  assert.equal(
    (await f.context("/v2/grants", a1.json.access_token)).status,
    401,
  );
  assert.equal(
    (await f.context("/v2/grants", a2.json.access_token)).status,
    200,
  );
  assert.equal(
    (await f.context("/v2/grants", b1.json.access_token)).status,
    200,
  );
  assert.equal(
    (await f.management("/v2/grants?status=all")).json.grants.length,
    3,
  );
  const history = await f.management("/v2/audit");
  assert.equal(history.status, 200);
  assert.equal(
    history.json.events.filter((e) => e.eventType === "grant.issued").length,
    3,
  );
  assert.equal(
    history.json.events.filter((e) => e.eventType === "context.read").length,
    0,
  );
  assert.ok(
    f.callbacks.every((c) => !c.cookie),
    "authorization/human cookies must never reach callbacks",
  );
});

function localError(response, error) {
  assert.equal(response.status, 400);
  assert.equal(response.headers.location, undefined);
  assert.match(response.headers["content-type"], /^application\/json\b/);
  assert.deepEqual(response.json, { error });
}

test("C8a unsafe or ambiguous authorization destinations stay local", async (t) => {
  const f = await fixture(t),
    a = new OAuthDriver(f, "a");
  for (const patch of [
    { client_id: "unknown" },
    { client_id: null },
    { redirect_uri: null },
    { redirect_uri: f.redirects.b },
    { redirect_uri: f.redirects.a + "?next=spoof" },
    { redirect_uri: "https://foreign.test" },
    { state: "unsafe" },
    { state: null },
    { response_type: "token" },
    { response_type: null },
    { response_mode: "query" },
    { response_mode: null },
  ])
    localError(
      await a.begin({
        patch: { resource: null, ...patch },
        expectFailure: true,
      }),
      "invalid_request",
    );
  const url = new URL("/auth", f.issuer);
  url.search = new URLSearchParams({
    client_id: "a",
    redirect_uri: f.redirects.a,
    state: "x".repeat(43),
    response_type: "code",
    response_mode: "form_post",
    scope: "hcp:unknown:read",
    resource: f.issuer,
    code_challenge_method: "S256",
    code_challenge: "c".repeat(43),
  });
  for (const field of [
    "client_id",
    "redirect_uri",
    "state",
    "response_type",
    "response_mode",
  ]) {
    const duplicate = new URL(url);
    duplicate.searchParams.append(field, url.searchParams.get(field));
    localError(await f.request(duplicate.href), "invalid_request");
  }
  assert.equal(f.callbacks.length, 0);
  assert.deepEqual((await f.management("/v2/grants")).json.grants, []);
});

test("C8a verified scope and detail errors post only error, state and issuer", async (t) => {
  const f = await fixture(t),
    a = new OAuthDriver(f, "a");
  for (const scopeOnly of [false, true]) {
    const reject = async (patch, error) => {
      const response = await a.begin({ scopeOnly, patch, expectFailure: true });
      assert.equal(response.status, 400);
      assert.equal(response.headers.location, undefined);
      assert.match(response.headers["content-type"], /^text\/html/);
      assert.equal(response.headers["cache-control"], "no-store");
      assert.match(
        response.headers["content-security-policy"],
        /frame-ancestors 'none'/,
      );
      assert.match(response.text, /method="post"/i);
      assert.equal(response.text.match(/<form\b/g)?.length, 1);
      assert.equal(/action="([^"]+)"/.exec(response.text)?.[1], f.redirects.a);
      assert.deepEqual(inputs(response.text), {
        error,
        state: a.state,
        iss: f.issuer,
      });
      assert.doesNotMatch(
        response.text,
        /foreign\.test|spoof|purchase_history_preferences|injected/,
      );
    };
    for (const resource of [
      null,
      "https://foreign.test/<injected>",
      f.issuer + "/v2/mcp",
    ])
      await reject({ resource }, "invalid_target");
    for (const patch of [
      { client_name: "spoof" },
      { operator: "spoof" },
      { operator_name: "spoof" },
      { code_challenge: null },
      { code_challenge: "too-short" },
      { code_challenge_method: null },
      { code_challenge_method: "plain" },
    ])
      await reject(patch, "invalid_request");
    if (scopeOnly) {
      await reject({ scope: null }, "invalid_request");
      for (const category of ["purchase_history_preferences", "unknown"])
        await reject({ scope: `hcp:${category}:read` }, "invalid_scope");
    } else {
      await reject(
        { scope: "hcp:general_preferences:read" },
        "invalid_request",
      );
      await reject(
        { authorization_details: "{" },
        "invalid_authorization_details",
      );
      const detail = {
        type: ACCESS_TYPE,
        actions: ["read"],
        categories: ["general_preferences"],
        purposes: [PURPOSES[0]],
      };
      const missingPurposes = { ...detail, purposes: undefined };
      await reject(
        { authorization_details: JSON.stringify([detail, missingPurposes]) },
        "invalid_authorization_details",
      );
      for (const extra of [
        { type: "https://example.test/unknown" },
        { actions: undefined },
        missingPurposes,
        { purposes: [] },
        { categories: "general_preferences" },
        { categories: ["purchase_history_preferences"] },
        { client_name: "spoof" },
        { operator: { name: "spoof" } },
      ])
        await reject(
          {
            authorization_details: JSON.stringify([{ ...detail, ...extra }]),
          },
          "invalid_authorization_details",
        );
    }
  }
  assert.deepEqual((await f.management("/v2/grants")).json.grants, []);
  assert.equal(
    (await f.management("/v2/audit")).json.events.some((e) =>
      ["grant.issued", "context.read"].includes(e.eventType),
    ),
    false,
  );
});

test("C8a scope-only requires a purpose and preserves the exact choice and registered identities", async (t) => {
  const f = await fixture(t),
    a = new OAuthDriver(f, "a");
  await a.begin({ scopeOnly: true });
  await a.login();
  const { id, name, operator } = f.clients[0];
  for (const label of [name, operator.id, operator.name])
    assert.ok(a.page.text.includes(label));
  for (const form of [{}, { purposes: "" }]) {
    const refused = await a.request(a.interactionPath + "/review", {
      method: "POST",
      headers: { origin: f.issuer },
      form: { csrf: inputs(a.page.text).csrf, ...form },
    });
    assert.equal(refused.status, 400);
  }
  assert.deepEqual((await f.management("/v2/grants")).json.grants, []);
  const response = await a.consentAndExchange({ purposes: PURPOSES[1].code });
  assert.equal(response.status, 200);
  const access = [
    {
      type: ACCESS_TYPE,
      actions: ["read"],
      categories: ["general_preferences"],
      purposes: [PURPOSES[1]],
    },
  ];
  assert.deepEqual(response.json.authorization_details, access);
  const { grant } = (await f.context("/v2/grants", response.json.access_token))
    .json;
  assert.deepEqual(grant.access, access);
  assert.deepEqual(grant.client, { id, name, operator });
  assert.deepEqual((await f.management("/v2/grants")).json.grants, [grant]);
  const issued = (await f.management("/v2/audit")).json.events.filter(
    (e) => e.eventType === "grant.issued",
  );
  assert.equal(issued.length, 1);
  assert.equal(issued[0].grantId, grant.grantId);
  assert.deepEqual(issued[0].data.access, access);
  assert.deepEqual(issued[0].data.client, grant.client);
});

test("C8a malformed token details return a local error without spending the code", async (t) => {
  const f = await fixture(t);
  const a = new OAuthDriver(f, "a");
  await a.begin();
  await a.login();
  await a.consent();
  for (const purposes of [[], undefined]) {
    const refused = await a.exchange({
      authorization_details: JSON.stringify([
        {
          type: ACCESS_TYPE,
          actions: ["read"],
          categories: ["general_preferences"],
          purposes,
        },
      ]),
    });
    localError(refused, "invalid_authorization_details");
  }
  assert.equal((await a.exchange()).status, 200);
});

test("C8a a bad target cannot spend the code or weaken replay protection", async (t) => {
  const f = await fixture(t);
  for (const resource of [null, "https://foreign.test"]) {
    const a = new OAuthDriver(f, "a");
    await a.begin();
    await a.login();
    await a.consent();
    const refused = await a.exchange({ resource });
    const accepted = await a.exchange();
    assert.equal(accepted.status, 200);
    localError(refused, "invalid_target");
    assert.equal((await a.exchange()).status, 400);
    assert.equal(
      (await f.context("/v2/grants", accepted.json.access_token)).status,
      401,
    );
  }
});

test("rejects bad OAuth binding, unsupported flows and credential capacity substitutions", async (t) => {
  const f = await fixture(t),
    a = new OAuthDriver(f, "a");
  for (const patch of [
    { resource: "https://foreign.test" },
    { resource: null },
    { redirect_uri: f.redirects.a + "/wrong" },
    { code_challenge_method: "plain" },
    { code_challenge: null },
    { subject: "other" },
    { requestingParty: "other" },
    { response_type: "token" },
    { response_mode: "query" },
    { scope: "offline_access", authorization_details: null },
  ]) {
    const result = await a.begin({ patch, expectFailure: true });
    assert.ok(result.status >= 400, "bad request must not start a usable flow");
  }
  await a.begin();
  await a.login();
  const token = await a.consentAndExchange();
  for (const route of [
    "/v2/audit",
    "/experiment/policy",
    "/v2/export",
    "/v2/disclosures",
    "/v2/rules",
    "/v2/directives",
  ])
    assert.equal(
      (
        await f.context(route, token.json.access_token, {
          headers: { "x-management-scope": "all" },
        })
      ).status,
      403,
    );
  assert.equal(
    (
      await f.request("/auth", {
        headers: { authorization: `Bearer ${f.human}` },
      })
    ).status >= 400,
    true,
  );
  assert.equal(
    (
      await f.request("/v2/entries/query", {
        method: "POST",
        headers: { authorization: `Bearer ${f.human}` },
        json: {},
      })
    ).status >= 400,
    true,
  );
  assert.equal(
    (
      await f.context("/v2/grants", token.json.access_token, {
        headers: { "hcp-version": "9.9" },
      })
    ).status,
    400,
  );
  assert.equal(
    (await f.request("/v2/grants", { headers: { host: "foreign.test" } }))
      .status,
    422,
  );
  assert.equal(
    (
      await f.request("/v2/grants", {
        headers: { "x-forwarded-host": "foreign.test" },
      })
    ).status,
    422,
  );
  const metadata = await f.request("/.well-known/oauth-authorization-server");
  assert.equal(metadata.json.issuer, f.issuer);
  assert.deepEqual(metadata.json.grant_types_supported, [
    "authorization_code",
    "refresh_token",
  ]);
  assert.equal(
    (await f.request("/.well-known/oauth-protected-resource")).json.resource,
    f.issuer,
  );
  const manifest = await f.request("/experiment/capabilities");
  assert.equal(manifest.json.experimental, true);
  assert.equal(manifest.json.conformsTo, undefined);
  assert.equal((await f.request("/.well-known/hcp-configuration")).status, 404);
});

test("selected HCP errors carry pinned status, problem type/detail and version, including early rejection", async (t) => {
  const f = await fixture(t);
  for (const [route, options, status, type] of [
    [
      "/v2/grants",
      { headers: { "hcp-version": "9.9" } },
      400,
      "unsupported-version",
    ],
    ["/v2/grants", {}, 401, "invalid-token"],
    [
      "/v2/grants",
      { headers: { authorization: "Bearer invented" } },
      401,
      "invalid-token",
    ],
    [
      "/v2/grants",
      { headers: { host: "foreign.test" } },
      422,
      "malformed-request",
    ],
    [
      "/v2/grants?status=imagined",
      { headers: { authorization: `Bearer ${f.human}` } },
      422,
      "malformed-request",
    ],
  ]) {
    const r = await f.request(route, options);
    assert.equal(r.status, status);
    assert.equal(r.headers["hcp-version"], "2.0-draft-4");
    assert.equal(r.headers["content-type"], "application/problem+json");
    assert.equal(r.json.type, `https://hcp.example/problems/${type}`);
    assert.equal(r.json.status, status);
    assert.equal(typeof r.json.detail, "string");
  }
  const a = new OAuthDriver(f, "a");
  await a.begin();
  await a.login();
  assert.match(a.page.text, /own use-until/);
  assert.doesNotMatch(a.page.text, /never past grant expiry/);
  await a.review();
  assert.match(a.page.text, /own use-until/);
});

test("PKCE failures, code replay and concurrent exchange never create reusable or unrecorded authority", async (t) => {
  const f = await fixture(t),
    a = new OAuthDriver(f, "a");
  await a.begin();
  await a.login();
  await a.consent();
  assert.equal(
    (await a.exchange({ code_verifier: "wrong".repeat(12) })).status,
    400,
  );
  assert.equal((await a.exchange({ code_verifier: null })).status, 400);
  const good = await a.exchange();
  assert.equal(good.status, 200);
  assert.equal((await a.exchange()).status, 400);
  assert.equal(
    (await f.context("/v2/grants", good.json.access_token)).status,
    401,
  );
  await a.begin();
  await a.consent();
  const pair = await Promise.all([a.exchange(), a.exchange()]);
  assert.ok(pair.filter((r) => r.status === 200).length <= 1);
  assert.ok(pair.some((r) => r.status === 400));
  for (const winner of pair.filter((r) => r.status === 200))
    assert.equal(
      (await f.context("/v2/grants", winner.json.access_token)).status,
      401,
    );
  assert.equal(
    (await f.management("/v2/audit")).json.events.filter(
      (e) => e.eventType === "grant.revoked",
    ).length,
    2,
  );
});

test("CSRF and cross-browser review substitution fail without issuing a grant", async (t) => {
  const f = await fixture(t),
    a = new OAuthDriver(f, "a");
  await a.begin();
  await a.login();
  const reviewed = await a.review();
  assert.equal((await a.approve({ csrf: "wrong" })).status, 403);
  const stolen = await f.request(a.interactionPath + "/approve", {
    method: "POST",
    form: { reviewId: reviewed.reviewId, csrf: reviewed.csrf },
    headers: { origin: f.issuer },
  });
  assert.equal(stolen.status, 403);
  assert.equal((await f.management("/v2/grants")).json.grants.length, 0);
});

test("token exchange rejects extra authority, foreign issuer/resource, cross-client and unsupported parameters", async (t) => {
  const f = await fixture(t),
    a = new OAuthDriver(f, "a");
  await a.begin();
  await a.login();
  for (const patch of [
    { resource: null },
    { resource: "https://foreign.test" },
    { issuer: "https://foreign.test" },
    { subject: "other" },
    { client_id: "b", redirect_uri: f.redirects.b },
    { scope: "hcp:work_context:read" },
    { authorization_details: "[]" },
  ]) {
    if (!a.stage) await a.begin();
    await a.consent();
    const result = await a.exchange(patch);
    assert.equal(result.status, 400, "unsupported token request must fail");
    await a.begin();
  }
  for (const grant_type of [
    "refresh_token",
    "client_credentials",
    "password",
    "urn:ietf:params:oauth:grant-type:device_code",
  ]) {
    const response = await f.request("/token", {
      method: "POST",
      form: { grant_type, client_id: "a", resource: f.issuer },
    });
    assert.equal(response.status, 400);
    assert.equal(
      response.json.error,
      grant_type === "refresh_token"
        ? "invalid_request"
        : "unsupported_grant_type",
    );
  }
});

test("own-grant and token restrictions use only this grant refs; policy withdrawal wins before exchange", async (t) => {
  const f = await fixture(t),
    a = new OAuthDriver(f, "a");
  await a.begin();
  await a.login();
  // Human-only consent labels are the sole place this fixture obtains the private entry ID.
  const privateId = /urn:uuid:[0-9a-f-]{36}/.exec(a.page.text)[0];
  const token = await a.consentAndExchange({ entryIds: privateId });
  assert.equal(token.status, 200);
  const own = await f.context("/v2/grants", token.json.access_token);
  assert.equal(own.status, 200);
  assert.deepEqual(token.json.authorization_details, own.json.grant.access);
  assert.equal(
    JSON.stringify(token.json.authorization_details).includes(privateId),
    false,
  );
  assert.match(
    own.json.grant.access[0].narrowedTo.entryIds[0],
    /^r_[A-Za-z0-9_-]{32}$/,
  );
  await a.begin();
  await a.consent();
  const policy = await f.management("/experiment/policy", {
    method: "PUT",
    json: { rules: [{ operators: ["example.test"] }], directives: [] },
  });
  assert.equal(policy.status, 200);
  assert.equal((await a.exchange()).status, 400);
  assert.equal(
    (await f.context("/v2/grants", token.json.access_token)).status,
    401,
  );
});

test("C8b one consent decision wins even when the competing POST body arrives later", async (t) => {
  const f = await fixture(t);
  for (const first of ["decline", "approve"]) {
    const d = new OAuthDriver(f, "a");
    await d.begin();
    await d.login();
    const csrf = inputs(d.page.text).csrf;
    await d.review();
    const post = (action, holdBody) =>
      d.request(d.interactionPath + "/" + action, {
        method: "POST",
        headers: {
          origin: f.issuer,
          ...(holdBody ? { expect: "100-continue" } : {}),
        },
        form: action === "approve" ? d.reviewed : { csrf },
        holdBody,
      });
    let response;
    const losing = await post(
      first === "approve" ? "decline" : "approve",
      async () => {
        response = await d.follow(await post(first));
      },
    );
    assert.ok(losing.status >= 400 && losing.status < 500);
    if (first === "decline")
      assert.equal(inputs(response.text).error, "access_denied");
    else assert.ok(inputs(response.text).code);
    assert.equal(
      (await f.management("/v2/grants")).json.grants.length,
      first === "approve" ? 1 : 0,
    );
  }
});
test("C8b malformed approval and revoke fields cannot take valid revocation offline", async (t) => {
  const f = await fixture(t),
    d = new OAuthDriver(f, "a");
  await d.begin();
  await d.login();
  await d.consentAndExchange();
  const [grant] = (await f.management("/v2/grants")).json.grants;
  await d.begin();
  const csrf = inputs(d.page.text).csrf;
  await d.review();
  const post = (path, form) =>
    d.request(path, { method: "POST", headers: { origin: f.issuer }, form });
  for (const action of ["persist", "approve"])
    for (const form of [
      { csrf },
      { reviewId: d.reviewed.reviewId },
      { reviewId: "", csrf },
    ]) {
      const r = await post(d.interactionPath + "/" + action, form);
      assert.ok(r.status >= 400 && r.status < 500);
    }
  assert.ok(
    [400, 403, 422].includes((await post("/manage/revoke", { csrf })).status),
  );
  assert.equal((await f.management("/v2/grants")).json.grants.length, 1);
  assert.equal(
    (await f.management("/v2/grants/" + grant.grantId, { method: "DELETE" }))
      .status,
    204,
  );
});

test("C8b relinquishment authenticates each retry independently and isolates sibling grants", async (t) => {
  const f = await fixture(t),
    a = new OAuthDriver(f, "a");
  await a.begin();
  await a.login();
  const token = (await a.consentAndExchange()).json.access_token;
  const grant = (await f.context("/v2/grants", token)).json.grant;
  await a.begin();
  const sibling = (await a.consentAndExchange()).json.access_token;
  const path = "/v2/grants/" + grant.grantId;
  const del = (token) => f.context(path, token, { method: "DELETE" });
  assert.equal((await del(sibling)).status, 403);
  assert.equal((await del(token)).status, 204);
  assert.equal((await del(token)).status, 401);
  assert.equal((await del(sibling)).status, 403);
  assert.equal((await f.management(path, { method: "DELETE" })).status, 204);
  assert.equal((await f.context("/v2/grants", sibling)).status, 200);
  const events = (await f.management("/v2/audit?eventType=grant.revoked")).json
    .events;
  assert.equal(events.length, 1);
  assert.equal(events[0].participants.initiator.role, "context-client");
});

for (const action of ["review", "decline", "persist", "approve", "revoke"]) {
  test(
    "C8b rejects duplicate decoded JSON fields before " + action,
    async (t) => {
      const f = await fixture(t),
        d = new OAuthDriver(f, "a");
      await d.begin();
      await d.login();
      const post = (route, raw) =>
        d.request(route, {
          method: "POST",
          headers: { origin: f.issuer, "content-type": "application/json" },
          raw,
        });
      const unchanged = async (route, raw) => {
        const before = (await f.management("/v2/audit")).json;
        const rejected = await post(route, raw);
        assert.ok(
          rejected.status >= 400 && rejected.status < 500,
          String(rejected.status),
        );
        assert.deepEqual((await f.management("/v2/audit")).json, before);
      };
      if (action === "decline") {
        const route = d.interactionPath + "/decline";
        for (const raw of [
          "{}",
          '{"csrf":""}',
          '{"csrf":null}',
          '{"csrf":{}}',
          '{"csrf":"bad","csrf":' +
            JSON.stringify(inputs(d.page.text).csrf) +
            "}",
        ])
          await unchanged(route, raw);
      }
      if (action === "review") {
        await unchanged(
          d.interactionPath + "/review",
          '{"durationSeconds":"901","durationSeconds":"900","csrf":' +
            JSON.stringify(inputs(d.page.text).csrf) +
            "}",
        );
      }
      await d.review();
      if (action === "approve" || action === "persist") {
        await unchanged(
          d.interactionPath + "/" + action,
          '{"review\\u0049d":"bad",' + JSON.stringify(d.reviewed).slice(1),
        );
      }
      await d.capture(await d.approve());
      assert.equal((await d.exchange()).status, 200);
      const [g] = (await f.management("/v2/grants")).json.grants;
      const form = {
        csrf: inputs((await d.request("/manage")).text).csrf,
        grantId: g.grantId,
      };
      if (action === "revoke") {
        await unchanged(
          "/manage/revoke",
          '{"grant\\u0049d":"bad",' + JSON.stringify(form).slice(1),
        );
      }
      assert.equal((await f.management("/v2/grants")).json.grants.length, 1);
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
      assert.deepEqual((await f.management("/v2/grants")).json.grants, []);
    },
  );
}

test("TLS material is reused only as private copies, without sharing fixture state", async (t) => {
  const fs = require("node:fs");
  const path = require("node:path");
  const first = await fixture(t);
  const original = Buffer.from(first.tls.cert);
  first.tls.cert.fill(0);
  fs.writeFileSync(path.join(first.sandbox, "tls", "leaf.pem"), "changed");
  const second = await fixture(t);
  assert.ok(original.equals(second.tls.cert));
  assert.notEqual(first.sandbox, second.sandbox);
  assert.ok(first.human !== second.human);
  assert.notEqual(first.issuer, second.issuer);
  const file = path.join(second.sandbox, "tls", "leaf.pem");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(original.equals(fs.readFileSync(file)));
  assert.equal((await second.management("/v2/audit")).status, 200);
});
