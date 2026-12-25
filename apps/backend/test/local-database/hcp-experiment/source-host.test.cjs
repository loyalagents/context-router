const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const https = require("node:https");
const { X509Certificate } = require("node:crypto");
const {
  initializeSource,
  readSource,
  serveSource,
  sourceConfiguration,
} = require("../../../dist/infrastructure/hcp-experiment/source.js");
const { request, OAuthDriver, inputs } = require("./authorization-fixture.cjs");
const { rpc, mcpQuery, mcpGet } = require("./mcp-helpers.cjs");

async function freePort() {
  const server = net.createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  await new Promise((r) => server.close(r));
  return port;
}
async function hostFixture(t) {
  const sandbox = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "hcp-c7b-source-")),
  );
  fs.chmodSync(sandbox, 0o700);
  const port = await freePort(),
    callbackPort = await freePort();
  let provider;
  t.after(async () => {
    await provider?.close();
    fs.rmSync(sandbox, { recursive: true, force: true });
  });
  await initializeSource(sandbox, port, async (r) => `approve ${r.digest}`, {
    profile: "claude-code",
    callbackPort,
  });
  const source = readSource(sandbox);
  provider = await serveSource(sandbox);
  const f = {
    sandbox,
    source,
    port,
    callbackPort,
    issuer: provider.issuer,
    human: source.humanCredential,
    redirects: {
      "claude-code-c7b": `https://127.0.0.1:${callbackPort}/callback`,
    },
    request: (route, options) =>
      request(new URL(route, provider.issuer), source.tls, options),
    management: (route, options = {}) =>
      request(new URL(route, provider.issuer), source.tls, {
        ...options,
        headers: {
          authorization: `Bearer ${source.humanCredential}`,
          ...options.headers,
        },
      }),
    async reopen() {
      await provider.close();
      provider = await serveSource(sandbox);
    },
    async stop() {
      await provider.close();
    },
  };
  return f;
}

test("C7b creates a distinct localhost identity, registration and exact two-entry fixture", async (t) => {
  const f = await hostFixture(t),
    d = f.source.descriptor;
  assert.equal(f.issuer, `https://localhost:${f.port}`);
  assert.equal(d.configuration.resource, f.issuer);
  assert.deepEqual(
    d.configuration.clients.map((c) => c.id),
    ["claude-code-c7b"],
  );
  assert.equal(
    d.configuration.clients[0].redirectUri,
    f.redirects["claude-code-c7b"],
  );
  const cert = new X509Certificate(f.source.tls.cert);
  assert.equal(cert.checkHost("localhost"), "localhost");
  assert.equal(cert.checkHost("as.hcp.test"), undefined);
  await f.stop();
  const {
    SyntheticExperiment,
  } = require("../../../dist/infrastructure/hcp-experiment/store.js");
  const store = SyntheticExperiment.open({
    sandbox: f.sandbox,
    root: path.join(f.sandbox, "data"),
  });
  let entries;
  try {
    entries = store.inspectEntries();
  } finally {
    store.close();
  }
  await f.reopen();
  assert.equal(entries.length, 2);
  assert.deepEqual(entries.map((e) => e.content.value).sort(), [
    "Synthetic C7b persona prefers a concise written summary.",
    "Synthetic C7b persona uses the project codename Blue Lantern.",
  ]);
  for (const e of entries) assert.deepEqual(e.evidence, []);
  const before = fs.readFileSync(path.join(f.sandbox, "launcher/ready.json"));
  await f.reopen();
  assert.deepEqual(
    fs.readFileSync(path.join(f.sandbox, "launcher/ready.json")),
    before,
  );
  assert.equal((await rpc(f, undefined, "server/discover")).status, 200);
  assert.equal((await rpc(f, f.human, "tools/list")).status, 401);
  assert.notEqual(
    (await f.request("/manage", { headers: { host: `as.hcp.test:${f.port}` } }))
      .status,
    200,
  );
  await assert.rejects(
    initializeSource(f.sandbox, f.port, async (r) => `approve ${r.digest}`),
  );
});

test("C7b profile rejects malformed selectors/ports and keeps controlled configuration unchanged", () => {
  assert.equal(sourceConfiguration(19443).issuer, "https://as.hcp.test:19443");
  assert.deepEqual(
    sourceConfiguration(19443).clients.map((c) => c.id),
    ["a", "b"],
  );
  for (const options of [
    { profile: "other", callbackPort: 19444 },
    { callbackPort: 19444 },
    { profile: "claude-code" },
    { profile: "claude-code", callbackPort: 19443 },
    { profile: "claude-code", callbackPort: 0 },
    { profile: "claude-code", callbackPort: 65536 },
    {
      profile: "claude-code",
      callbackPort: 19444,
      issuer: "https://example.test",
    },
  ])
    assert.throws(() => sourceConfiguration(19443, options));
});

test("C7b actual TLS requires the private CA and exact hostname", async (t) => {
  const f = await hostFixture(t);
  const probe = (options) =>
    new Promise((resolve, reject) => {
      const req = https.get(
        `https://localhost:${f.port}/.well-known/oauth-protected-resource`,
        {
          agent: false,
          lookup: (_h, _o, cb) =>
            cb(null, [{ address: "127.0.0.1", family: 4 }]),
          ...options,
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode));
        },
      );
      req.on("error", reject);
    });
  assert.equal(await probe({ ca: f.source.tls.ca }), 200);
  await assert.rejects(probe({}), /certificate|issuer|self.signed/i);
  await assert.rejects(
    probe({ ca: f.source.tls.ca, servername: "wrong.test" }),
    /hostname|altnames/i,
  );
});

// Validate each public URL against the controlled issuer before following it.
async function discoverSource(f) {
  const result = await rpc(f, undefined, "server/discover");
  const extension =
    result.json.result.capabilities.extensions["example.hcp/hcp"];
  assert.deepEqual(extension.conformsTo, []);
  assert.equal(extension.discovery, f.issuer + "/experiment/capabilities");
  const { json: metadata } = await f.request(extension.discovery);
  assert.equal(metadata.experimental, true);
  assert.equal(metadata.conformsTo, undefined);
  assert.equal(metadata.hcp_version, "2.0-draft-4");
  assert.equal(metadata.provider, f.issuer);
  assert.equal(metadata.category_registry, "2");
  assert.deepEqual(metadata.supported_categories, [
    {
      id: "general_preferences",
      name: "General preferences",
      description: "Communication style, formatting, language preferences",
      sensitivity: "low",
      registry: "2",
    },
    {
      id: "work_context",
      name: "Work context",
      description: "Role, tools, professional preferences",
      sensitivity: "medium",
      registry: "2",
    },
  ]);
  assert.equal(metadata.minimization_method, "lexical");
  assert.equal(metadata.publicEntryRead, true);
  assert.equal(metadata.entries_endpoint, f.issuer + "/v2/entries");
  assert.equal(metadata.grants_endpoint, f.issuer + "/v2/grants");
  assert.equal(metadata.audit_endpoint, f.issuer + "/v2/audit");
  assert.equal(metadata.mcp_endpoint, f.issuer + "/v2/mcp");
  assert.equal(
    metadata.protected_resource_metadata,
    f.issuer + "/.well-known/oauth-protected-resource",
  );
  const { json: protectedResource } = await f.request(
    metadata.protected_resource_metadata,
  );
  assert.equal(protectedResource.resource, f.issuer);
  assert.deepEqual(protectedResource.authorization_servers, [f.issuer]);
}

test("C8a discovery refuses mismatched endpoints, registry, version, claims and provider before authorization", async (t) => {
  const f = await hostFixture(t);
  for (const patch of [
    { provider: "https://foreign.test" },
    { category_registry: 2 },
    { mcp_endpoint: f.issuer + "/mcp" },
    { protected_resource_metadata: "https://foreign.test" },
    { hcp_version: "2.0-draft-3" },
    { conformsTo: ["unsupported"] },
  ]) {
    let followed = 0;
    await assert.rejects(
      discoverSource({
        ...f,
        request: async (route, opts) => {
          if (route.startsWith("/")) return f.request(route, opts);
          if (route !== f.issuer + "/experiment/capabilities") {
            followed++;
            throw new Error("unexpected request");
          }
          const { json } = await f.request(route, opts);
          return { json: { ...json, ...patch } };
        },
      }),
      { code: "ERR_ASSERTION" },
    );
    assert.equal(followed, 0);
  }
});

test("C7b Code+PKCE separates A/B, allows query/get, denies scope and retains revocation after reopen", async (t) => {
  const f = await hostFixture(t);
  await discoverSource(f);
  const driver = new OAuthDriver(f, "claude-code-c7b");
  for (const patch of [
    { client_id: "a" },
    { resource: `${f.issuer}/v2/mcp` },
    { redirect_uri: `http://localhost:${f.callbackPort}/callback` },
  ]) {
    assert.equal(
      (await driver.begin({ patch, expectFailure: true })).status,
      400,
    );
  }
  await driver.begin();
  await driver.login();
  await driver.review({ durationSeconds: "900" });
  const response = await driver.approve();
  const posted = inputs(response.text);
  assert.equal(posted.state, driver.state);
  assert.equal(posted.iss, f.issuer);
  driver.code = posted.code; // Controlled test client, never live-human approval.
  const tokenResponse = await driver.exchange();
  assert.equal(tokenResponse.status, 200);
  assert.equal(tokenResponse.json.refresh_token, undefined);
  const token = tokenResponse.json.access_token;
  const own = await f.request("/v2/grants", {
    headers: { authorization: `Bearer ${token}`, "hcp-version": "2.0-draft-4" },
  });
  assert.equal(own.status, 200);
  assert.equal(own.headers["hcp-version"], "2.0-draft-4");
  assert.equal(own.headers["content-type"], "application/ld+json");
  const {
    validateGrant,
  } = require("../../../../../scripts/hcp/trial-protocol.mjs");
  const id = validateGrant(tokenResponse.json, own.json);
  assert.deepEqual((await f.management("/v2/grants")).json, {
    grants: [own.json.grant],
  });
  const result = await mcpQuery(f, token, {
    query: "concise written summary",
    categories: ["general_preferences"],
  });
  assert.equal(result.status, 200);
  const entry = result.json.result.structuredContent.entries[0];
  assert.equal(
    entry.content.value,
    "Synthetic C7b persona prefers a concise written summary.",
  );
  const got = (await mcpGet(f, token, entry.ref)).json.result;
  assert.equal(got.isError, false);
  assert.equal(got.structuredContent.entry.ref, entry.ref);
  assert.deepEqual(got.structuredContent.entry.content, entry.content);
  const denied = await mcpQuery(f, token, { categories: ["work_context"] });
  assert.equal(denied.status, 403);
  assert.match(denied.headers["www-authenticate"], /insufficient_scope/);
  assert.ok(!denied.text.includes("Blue Lantern"));
  const opaque = await mcpGet(f, token, "unknown");
  assert.equal(opaque.status, 200);
  assert.equal(opaque.headers["www-authenticate"], undefined);
  assert.equal(opaque.json.result.isError, true);
  assert.equal(opaque.json.result.structuredContent.type, "scope-denied");
  const events = async () =>
    (await f.management("/v2/audit?limit=100")).json.events;
  const before = await events();
  // Setup records a separate one-use grant for the synthetic initializer.
  const initializer = before.filter(
    (e) =>
      e.eventType === "grant.issued" &&
      e.data.client.id === "urn:context-router:synthetic-initializer",
  );
  assert.equal(initializer.length, 1);
  assert.notEqual(initializer[0].grantId, id);
  assert.equal(
    before.filter((e) => e.grantId === id && e.eventType === "grant.revoked")
      .length,
    0,
  );
  const reads = before.filter((e) => e.eventType === "context.read");
  assert.equal(reads.length, 2);
  assert.ok(reads.every((e) => e.grantId === id && e.disclosed.length === 1));
  assert.equal(reads[0].disclosed[0].entryId, reads[1].disclosed[0].entryId);
  assert.notEqual(reads[0].disclosed[0].entryId, entry.ref);
  await f.reopen();
  assert.equal((await mcpGet(f, token, entry.ref)).json.result.isError, false);
  const grant = (await f.management("/v2/grants")).json.grants[0];
  assert.equal(grant.grantId, id);
  assert.equal(
    (await f.management(`/v2/grants/${grant.grantId}`, { method: "DELETE" }))
      .status,
    204,
  );
  assert.equal((await mcpGet(f, token, entry.ref)).status, 401);
  await f.reopen();
  assert.equal((await mcpQuery(f, token)).status, 401);
  assert.equal((await mcpQuery(f, undefined)).status, 401);
  const audit = (await events()).filter(
    (e) => e.grantId !== initializer[0].grantId,
  );
  for (const [type, count] of [
    ["grant.issued", 1],
    ["context.read", 3],
    ["grant.revoked", 1],
  ]) {
    const matching = audit.filter((e) => e.eventType === type);
    assert.equal(matching.length, count);
    assert.ok(matching.every((e) => e.grantId === id));
  }
});

test("C7b semantic observer accepts real query/get and stops on a mistyped opaque ref despite HTTP 200", async (t) => {
  const {
    observeMcp,
    createTrialEvidence,
  } = require("../../../../../scripts/hcp/mcp-observer.mjs");
  const f = await hostFixture(t);
  const driver = new OAuthDriver(f, "claude-code-c7b");
  await driver.begin();
  await driver.login();
  await driver.review({ durationSeconds: "900" });
  driver.code = inputs((await driver.approve()).text).code;
  const token = (await driver.exchange()).json.access_token;
  let stopped = 0;
  const evidence = createTrialEvidence(() => stopped++);
  const observer = observeMcp(f.issuer, evidence.accept);
  t.after(() => observer.close());
  const result = await mcpQuery(f, token, {
    query: "concise written summary",
    categories: ["general_preferences"],
    maxEntries: 1,
  });
  const ref = result.json.result.structuredContent.entries[0].ref;
  assert.equal((await mcpGet(f, token, ref)).json.result.isError, false);
  evidence.assertStage();
  assert.equal(stopped, 0);
  assert.deepEqual(
    observer.events.map((e) => e.outcome),
    ["success", "success"],
  );
  const denied = await mcpGet(f, token, ref + "J");
  assert.equal(denied.status, 200);
  assert.equal(denied.json.result.isError, true);
  assert.equal(observer.events[2].outcome, "tool-error");
  assert.equal(observer.events[2].requestRefMatches, false);
  assert.equal(stopped, 1);
  assert.throws(() => evidence.advance());
  const retained = JSON.stringify(observer.events);
  for (const secret of [ref, token, f.human])
    assert.equal(retained.includes(secret), false);
});

test(
  "C8a real helper consumes a verified error once without exchanging a code",
  { timeout: 15000 },
  async (t) => {
    const {
      openAuthorization,
    } = require("../../../../../scripts/hcp/authorize-host.mjs");
    const f = await hostFixture(t),
      flow = await openAuthorization(f.source);
    t.after(() => flow.close());
    const url = new URL(flow.url);
    url.searchParams.delete("resource");
    const refused = await f.request(url.href);
    const form = inputs(refused.text);
    assert.deepEqual(form, {
      error: "invalid_target",
      state: url.searchParams.get("state"),
      iss: f.issuer,
    });
    const callback = () =>
      request(f.redirects["claude-code-c7b"], f.source.tls, {
        method: "POST",
        headers: { origin: f.issuer },
        form,
      });
    const reply = await callback();
    assert.equal(reply.status, 200);
    assert.ok(!reply.text.includes(form.state));
    await assert.rejects(flow.wait, /invalid_target/);
    assert.equal((await callback()).status, 400);
    assert.deepEqual((await f.management("/v2/grants")).json.grants, []);
  },
);

test("C7b real helper consumes its callback once and validates the actual narrow grant before launch", async (t) => {
  const {
    openAuthorization,
  } = require("../../../../../scripts/hcp/authorize-host.mjs");
  const f = await hostFixture(t);
  const flow = await openAuthorization(f.source);
  t.after(() => flow.close());
  const driver = new OAuthDriver(f, "claude-code-c7b");
  await driver.begin({
    patch: Object.fromEntries(new URL(flow.url).searchParams),
  });
  await driver.login();
  await driver.review({ durationSeconds: "900" });
  const form = inputs((await driver.approve()).text);
  const callback = () =>
    request(f.redirects["claude-code-c7b"], f.source.tls, {
      method: "POST",
      headers: { origin: f.issuer },
      form,
    });
  assert.equal((await callback()).status, 200);
  const result = await flow.wait;
  assert.equal(typeof result.token, "string");
  const {
    trialGrantPath,
  } = require("../../../../../scripts/hcp/claude-trial.mjs");
  const route = trialGrantPath(result.grantId);
  assert.equal(route, "/manage?grantId=" + encodeURIComponent(result.grantId));
  const controls = await driver.request(route);
  assert.equal(controls.status, 200);
  assert.match(controls.text, /action="\/manage\/revoke"/);
  assert.equal(inputs(controls.text).grantId, result.grantId);
  assert.equal(
    (await f.management("/v2/grants")).json.grants[0].status,
    "active",
  );
  assert.equal((await mcpQuery(f, result.token)).status, 200);
  assert.equal((await callback()).status, 400);
});

test("C7b real helper refuses the consent form default four-hour grant", async (t) => {
  const {
    openAuthorization,
  } = require("../../../../../scripts/hcp/authorize-host.mjs");
  const f = await hostFixture(t);
  const flow = await openAuthorization(f.source);
  t.after(() => flow.close());
  const driver = new OAuthDriver(f, "claude-code-c7b");
  await driver.begin({
    patch: Object.fromEntries(new URL(flow.url).searchParams),
  });
  await driver.login();
  await driver.review({ durationSeconds: "14400" });
  const form = inputs((await driver.approve()).text);
  assert.equal(
    (
      await request(f.redirects["claude-code-c7b"], f.source.tls, {
        method: "POST",
        headers: { origin: f.issuer },
        form,
      })
    ).status,
    400,
  );
  await assert.rejects(flow.wait, /refused/);
});

module.exports = { hostFixture };
