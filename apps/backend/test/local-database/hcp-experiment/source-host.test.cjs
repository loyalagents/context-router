const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const tls = require("node:tls");
const { EventEmitter, once } = require("node:events");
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

const { sourcePorts } = require("./source-ports.cjs");

test("fixture ports stay distinct when a closed port is immediately reused", async () => {
  const live = new Set();
  function createServer() {
    let port;
    return Object.assign(new EventEmitter(), {
      listen(value, address, ready) {
        assert.equal(value, 0);
        assert.equal(address, "127.0.0.1");
        port = live.has(45123) ? 45124 : 45123;
        live.add(port);
        ready();
      },
      address: () => ({ port }),
      close(done) { live.delete(port); done(); },
    });
  }
  const [port, callbackPort] = await sourcePorts(createServer);
  sourceConfiguration(port, { profile: "claude-code", callbackPort });
  assert.deepEqual([port, callbackPort], [45123, 45124]);
  assert.equal(live.size, 0);
});

test("fixture port probes close the first listener if the second bind fails", async () => {
  let open = false;
  const createServer = () => Object.assign(new EventEmitter(), {
    listen(value, address, ready) {
      if (open) return this.emit("error", new Error("second bind failed"));
      open = true;
      ready();
    },
    close(done) { open = false; done(); },
  });
  await assert.rejects(sourcePorts(createServer), /second bind failed/);
  assert.equal(open, false);
});

async function hostFixture(t) {
  const sandbox = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "hcp-c7b-source-")),
  );
  fs.chmodSync(sandbox, 0o700);
  let provider;
  t.after(async () => {
    await provider?.close();
    fs.rmSync(sandbox, { recursive: true, force: true });
  });
  const [port, callbackPort] = await sourcePorts();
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

test("callback close drains unfinished TLS, rejects the pending flow and releases the port", async (t) => {
  const { openAuthorization } = require("../../../../../scripts/hcp/authorize-host.mjs");
  const f = await hostFixture(t);
  const flow = await openAuthorization(f.source, { installed: true });
  // A preconnect has no HTTP request for closeAllConnections to find.
  const idle = net.connect(f.callbackPort, "127.0.0.1");
  idle.on("error", () => {});
  let timer, active;
  try {
    await once(idle, "connect");
    const disconnected = new Promise(resolve => idle.once("close", resolve));
    // Complete a second handshake so the listener has accepted the first socket.
    active = tls.connect({ host: "127.0.0.1", port: f.callbackPort, ca: f.source.tls.ca });
    active.on("error", () => {});
    await once(active, "secureConnect");
    const drained = new Promise(resolve => active.once("close", resolve));
    active.write("POST /callback HTTP/1.1\r\n");
    const closed = flow.close();
    const again = flow.close();
    await Promise.race([
      Promise.all([closed, again, disconnected, drained, assert.rejects(flow.wait, /authorization refused/)]),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Callback shutdown stalled")), 2000);
      }),
    ]);
    assert.equal(again, closed);
    const reopened = await openAuthorization(f.source);
    await reopened.close();
  } finally {
    clearTimeout(timer);
    idle.destroy();
    active?.destroy();
    await flow.close();
  }
});

test("C7b real helper consumes its callback once and validates the actual narrow grant before launch", async (t) => {
  const {
    openAuthorization,
  } = require("../../../../../scripts/hcp/authorize-host.mjs");
  const f = await hostFixture(t);
  await discoverSource(f);
  const flow = await openAuthorization(f.source);
  t.after(() => flow.close());
  const driver = new OAuthDriver(f, "claude-code-c7b");
  await driver.begin({
    patch: Object.fromEntries(new URL(flow.url).searchParams),
  });
  await driver.login();
  assert.equal(inputs(driver.page.text).durationSeconds, "900");
  assert.doesNotMatch(
    driver.page.text,
    /name="entryIds"|name="categories"|work-planning/,
  );
  await driver.review({
    durationSeconds: inputs(driver.page.text).durationSeconds,
  });
  assert.doesNotMatch(driver.page.text, /Elect persistent access/);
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
  assert.equal((await callback()).status, 400);
  const { token, grantId } = result;
  const options = {
    query: "concise written summary",
    categories: ["general_preferences"],
    maxEntries: 1,
  };
  assert.equal((await mcpQuery(f, undefined, options)).status, 401);
  const query = await mcpQuery(f, token, options);
  assert.equal(query.status, 200);
  const entries = query.json.result.structuredContent.entries;
  assert.equal(entries.length, 1);
  const [{ ref, content }] = entries;
  assert.equal(
    content.value,
    "Synthetic C7b persona prefers a concise written summary.",
  );
  const got = await mcpGet(f, token, ref);
  assert.equal(got.status, 200);
  assert.equal(got.json.result.isError, false);
  assert.equal(got.json.result.structuredContent.entry.ref, ref);
  assert.deepEqual(got.json.result.structuredContent.entry.content, content);
  const denied = await mcpQuery(f, token, { categories: ["work_context"] });
  assert.equal(denied.status, 403);
  assert.match(denied.headers["www-authenticate"], /insufficient_scope/);
  assert.doesNotMatch(denied.text, /Blue Lantern/);
  const controls = await driver.request(route);
  assert.equal(controls.status, 200);
  assert.match(controls.text, /action="\/manage\/revoke"/);
  assert.equal(inputs(controls.text).grantId, result.grantId);
  assert.equal(
    (await f.management("/v2/grants")).json.grants[0].status,
    "active",
  );
  const page = await driver.request(
    "/manage/audit?grantId=" + encodeURIComponent(grantId),
  );
  assert.equal(page.status, 200);
  assert.match(page.text, /Permission granted/);
  assert.equal(page.text.match(/data-event-type="context.read"/g)?.length, 2);
  assert.ok(!page.text.includes(token));
  const events = async () =>
    (await f.management("/v2/audit?client=claude-code-c7b")).json.events;
  const before = await events();
  assert.deepEqual(
    before.map((e) => e.eventType),
    ["grant.issued", "context.read", "context.read"],
  );
  assert.ok(before.every((e) => e.grantId === grantId));
  const reads = before.slice(1);
  assert.ok(reads.every((e) => e.disclosed.length === 1));
  assert.equal(reads[0].disclosed[0].entryId, reads[1].disclosed[0].entryId);
  assert.notEqual(reads[0].disclosed[0].entryId, ref);
  const revoked = await driver.request("/manage/revoke", {
    method: "POST",
    headers: { origin: f.issuer },
    form: { csrf: inputs(controls.text).csrf, grantId },
  });
  assert.equal(revoked.status, 303);
  const { purpose } = require("./read-helpers.cjs");
  async function verifyRevoked() {
    assert.equal((await mcpQuery(f, token, options)).status, 401);
    assert.equal((await mcpGet(f, token, ref)).status, 401);
    const http = await f.request("/v2/entries/query", {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      json: { ...options, purpose },
    });
    assert.equal(http.status, 401);
    assert.ok(!http.text.includes(content.value));
    const after = await events();
    assert.deepEqual(after.slice(0, -1), before);
    assert.equal(after.at(-1).eventType, "grant.revoked");
    assert.equal(after.at(-1).grantId, grantId);
    assert.deepEqual((await f.management("/v2/grants")).json.grants, []);
    const { clients } = (await f.management("/v2/disclosures")).json;
    assert.equal(clients.length, 1);
    assert.equal(clients[0].retrievals, 2);
    assert.equal(clients[0].grants[0].notification, "none");
  }
  await verifyRevoked();
  await f.reopen();
  await verifyRevoked();
});

test("C8b refuses expansion and persistence before issuing any Claude Code grant", async (t) => {
  const f = await hostFixture(t);
  const {
    ACCESS_TYPE,
    PURPOSES,
  } = require("../../../dist/infrastructure/hcp-experiment/policy.js");
  const before = (await f.management("/v2/grants?status=all")).json.grants;
  const d = new OAuthDriver(f, "claude-code-c7b");
  const detail = {
    type: ACCESS_TYPE,
    actions: ["read"],
    categories: ["general_preferences"],
    purposes: [PURPOSES[0]],
  };
  const repeated = await d.begin({
    patch: {
      authorization_details: JSON.stringify([detail]).replace(
        '"actions":',
        '"actions":["write"],"actions":',
      ),
    },
    expectFailure: true,
  });
  assert.deepEqual(inputs(repeated.text), {
    error: "invalid_authorization_details",
    state: d.state,
    iss: f.issuer,
  });
  for (const extra of [
    { actions: ["read", "write"] },
    { categories: ["work_context"] },
    { purposes: [PURPOSES[1]] },
    { purposes: PURPOSES },
    { purposes: undefined },
    { purposes: [{ ...PURPOSES[0], description: "different" }] },
    { narrowedTo: { entryIds: [] } },
    {},
  ]) {
    const response = await d.begin({
      patch: {
        authorization_details: JSON.stringify(
          Object.keys(extra).length
            ? [{ ...detail, ...extra }]
            : [detail, detail],
        ),
      },
      expectFailure: true,
    });
    assert.deepEqual(inputs(response.text), {
      error: "invalid_authorization_details",
      state: d.state,
      iss: f.issuer,
    });
  }
  for (const scope of [
    "hcp:work_context:read",
    "hcp:general_preferences:read hcp:general_preferences:write",
  ]) {
    const r = await d.begin({
      scopeOnly: true,
      patch: { scope },
      expectFailure: true,
    });
    assert.deepEqual(inputs(r.text), {
      error: "invalid_scope",
      state: d.state,
      iss: f.issuer,
    });
  }
  await d.begin({ scopeOnly: true });
  await d.login();
  const csrf = inputs(d.page.text).csrf;
  const post = (action, form) =>
    d.request(d.interactionPath + "/" + action, {
      method: "POST",
      headers: { origin: f.issuer },
      form,
    });
  for (const extra of [
    { purposes: "" },
    { purposes: PURPOSES[1].code },
    { purposes: PURPOSES.map((p) => p.code).join(",") },
    ...["0", "1.5", "1e2", "901", "14400"].map((durationSeconds) => ({
      durationSeconds,
    })),
  ]) {
    const r = await post("review", {
      csrf,
      purposes: PURPOSES[0].code,
      ...extra,
    });
    assert.ok([400, 403, 422].includes(r.status), JSON.stringify(extra));
  }
  await d.review({ durationSeconds: "120" });
  assert.ok(
    [400, 403, 422].includes((await post("persist", d.reviewed)).status),
  );
  await f.reopen();
  assert.deepEqual(
    (await f.management("/v2/grants?status=all")).json.grants,
    before,
  );
  d.code = inputs((await d.approve()).text).code;
  const { json } = await d.exchange();
  assert.ok(json.expires_in > 0 && json.expires_in <= 120);
  assert.equal(json.refresh_token, undefined);
  assert.deepEqual(json.authorization_details, [detail]);
});

test("C8b default structured approval is bounded without a duration override", async (t) => {
  const f = await hostFixture(t),
    d = new OAuthDriver(f, "claude-code-c7b");
  await d.begin();
  await d.login();
  await d.review();
  d.code = inputs((await d.approve()).text).code;
  const { json } = await d.exchange();
  assert.ok(json.expires_in > 0 && json.expires_in <= 900);
  const [grant] = (await f.management("/v2/grants")).json.grants;
  assert.equal(grant.grantType, "temporary");
  assert.ok(Date.parse(grant.expiresAt) - Date.parse(grant.issuedAt) <= 900000);
});

module.exports = { hostFixture };

test("C8b approval rechecks live interaction, unchanged review and retained policy at issuance", async (t) => {
  const f = await hostFixture(t);
  const { DatabaseSync } = require("node:sqlite");
  const initial = (await f.management("/v2/grants?status=all")).json.grants;
  const directive = (
    await f.management("/v2/directives", {
      method: "POST",
      json: { action: "share", effect: "deny", text: "test restriction" },
    })
  ).json;
  assert.ok(directive.directiveId);
  const rule = (
    await f.management("/v2/rules", {
      method: "POST",
      json: { operators: ["other.test"] },
    })
  ).json;
  assert.ok(rule.ruleId);
  for (const change of ["expiry", "review", "rule", "selector"]) {
    const d = new OAuthDriver(f, "claude-code-c7b");
    await d.begin();
    await d.login();
    await d.review({ durationSeconds: "120" });
    await f.stop();
    const db = new DatabaseSync(path.join(f.sandbox, "data", "entries.sqlite"));
    try {
      if (change === "expiry")
        db.exec(
          "UPDATE protocol_objects SET expires_at=0 WHERE model='Interaction'",
        );
      if (change === "review")
        db.prepare(
          "UPDATE consent_reviews SET document=json_set(document,'$.expiresAt',?) WHERE id=?",
        ).run(new Date(Date.now() + 600000).toISOString(), d.reviewed.reviewId);
      if (change === "selector" || change === "rule")
        db.prepare(
          "UPDATE policies SET document=json_set(document,'$.operators',json('[]')) WHERE id=?",
        ).run(change === "rule" ? rule.ruleId : directive.directiveId);
    } finally {
      db.close();
    }
    await f.reopen();
    const response = await d.approve();
    assert.ok([400, 403, 422, 503].includes(response.status), change);
    if (change === "rule") {
      assert.equal(response.status, 503);
      const retry = new OAuthDriver(f, "claude-code-c7b");
      await retry.begin();
      await retry.login();
      const blocked = await retry.request(retry.interactionPath + "/review", {
        method: "POST",
        headers: { origin: f.issuer },
        form: { csrf: inputs(retry.page.text).csrf },
      });
      assert.equal(blocked.status, 503);
      assert.equal(
        (await f.management("/v2/rules/" + rule.ruleId, { method: "DELETE" }))
          .status,
        204,
      );
    }
    assert.equal(inputs(response.text).code, undefined);
    await f.reopen();
    assert.deepEqual(
      (await f.management("/v2/grants?status=all")).json.grants,
      initial,
    );
  }
});
