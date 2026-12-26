const { test } = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { fixture, OAuthDriver, inputs } = require("./authorization-fixture.cjs");
const {
  initializePolicy,
  policyState,
} = require("../../../dist/infrastructure/hcp-experiment/use-policy.js");
const {
  authorize,
  detail,
  query,
  get,
  purpose,
} = require("./read-helpers.cjs");
const {
  mcpQuery,
  mcpGet,
  rpc,
  envelope,
  VERSION,
} = require("./mcp-helpers.cjs");
const {
  syntheticFixtures,
} = require("../../../dist/infrastructure/hcp-experiment/fixtures.js");
const {
  PURPOSES,
} = require("../../../dist/infrastructure/hcp-experiment/policy.js");
const audit = async (f) =>
  (await f.management("/v2/audit?limit=100")).json.events;
const revealedFields = [5, null, [], ["/credentialSubject/forged"]].map(
  (revealed) => ({
    evidence: [{ role: "supports", type: "urn:example:opaque", revealed }],
  }),
);
const badFields = [
  { evidence: [{ note: "missing role and type" }] },
  { evidence: [{ role: "supports" }] },
  { evidence: [{ type: "urn:example:opaque" }] },
  { assertion: { declarationType: "person-declared", basis: { task: 7 } } },
  {
    assertion: {
      declarationType: "person-declared",
      permittedPurposes: [purpose, "x:"],
    },
  },
  {
    content: {
      profile: "https://hcp.example/spec/profiles/general-context/2.0",
      value: "bad language",
      language: 7,
    },
  },
  ...revealedFields,
  { record: { provenance: { source: "person-input" }, metadata: 7 } },
];

test("C7 fixture admission rejects invalid Core and provider-owned fields before initialization", () => {
  const {
    validateFixtures,
  } = require("../../../dist/infrastructure/hcp-experiment/fixtures.js");
  for (const extra of badFields.slice(0, -1)) {
    const fixtures = syntheticFixtures();
    Object.assign(fixtures[0].versions[0], extra);
    assert.throws(() => validateFixtures(fixtures));
  }
});

test("C7 invalid and provider-owned writes reject before persistence while valid unknown evidence survives both bindings", async (t) => {
  const f = await fixture(t, { approveFixtures: true });
  const writer = await authorize(f, "a", [
    detail(["general_preferences"], undefined, { actions: ["read", "write"] }),
  ]);
  const grant = (await f.context("/v2/grants", writer)).json.grant;
  const body = {
    purpose: "https://example.test/purpose/synthetic-review",
    schema: "https://hcp.example/spec/entry/2.0-draft-4",
    subject: grant.subject,
    content: {
      profile: "https://hcp.example/spec/profiles/general-context/2.0",
      value: "contract sentinel",
    },
    classification: { categories: ["general_preferences"] },
    assertion: { declarationType: "person-declared" },
    record: { provenance: { source: "person-input" } },
  };
  const before = await audit(f);
  for (const extra of badFields) {
    const r = await f.context("/v2/entries", writer, {
      method: "POST",
      json: { ...body, ...extra },
    });
    assert.equal(r.status, 422, JSON.stringify(extra));
  }
  assert.deepEqual(await audit(f), before);
  const evidence = [
    {
      role: "supports",
      type: "urn:example:opaque",
      extra: { nested: [null, 7], revealed: "opaque nested extension" },
      credential: { revealed: "opaque credential member" },
    },
  ];
  assert.equal(
    (
      await f.context("/v2/entries", writer, {
        method: "POST",
        json: { ...body, evidence },
      })
    ).status,
    201,
  );
  const reader = await authorize(f, "b"),
    http = await query(f, reader, { query: "contract sentinel" });
  assert.deepEqual(http.json.entries[0].evidence, evidence);
  assert.deepEqual(
    (await mcpQuery(f, reader, { query: "contract sentinel" })).json.result
      .structuredContent.entries[0].evidence,
    evidence,
  );
  const own = (await query(f, writer, { query: "contract sentinel" })).json
    .entries[0];
  const prior = await audit(f);
  for (const extra of badFields) {
    const { schema, subject, classification, ...revision } = {
      ...body,
      ...extra,
    };
    assert.equal(
      (
        await f.context(`/v2/entries/${encodeURIComponent(own.ref)}`, writer, {
          method: "PUT",
          json: {
            ...revision,
            expectedVersion: own.version,
            reason: "contract rejection",
          },
        })
      ).status,
      422,
    );
  }
  assert.deepEqual(await audit(f), prior);
});

test("C7 policy and classification ingress reject Core-invalid identifiers without changing authority", async (t) => {
  const f = await fixture(t, { approveFixtures: true }),
    token = await authorize(f);
  const entry = (await f.management("/v2/export")).json.entries[0],
    before = await audit(f);
  for (const action of ["urn:", "x:"]) {
    const directive = { action, effect: "deny", text: "not a valid action" };
    assert.equal(
      (
        await f.management("/v2/directives", {
          method: "POST",
          json: directive,
        })
      ).status,
      422,
    );
    assert.equal(
      (
        await f.management("/experiment/policy", {
          method: "PUT",
          json: { rules: [], directives: [directive] },
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await f.management(
          `/v2/entries/${encodeURIComponent(entry.id)}/purposes`,
          {
            method: "PUT",
            json: {
              expectedVersion: entry.record.version,
              version: entry.record.version,
              rule: "principal",
              expectedRuleToken: (
                await f.management(
                  `/v2/entries/${encodeURIComponent(entry.id)}/purposes`,
                )
              ).json.ruleToken,
              permittedPurposes: [purpose, action],
            },
          },
        )
      ).status,
      422,
    );
  }
  assert.deepEqual(await audit(f), before);
  assert.equal((await mcpQuery(f, token)).json.result.isError, false);
});

test("C7 imports reject malformed current/history entries and directives before application", async (t) => {
  const f = await fixture(t, { approveFixtures: true });
  const original = (await f.management("/v2/export?include=versions")).json;
  for (const [history, evidence] of [false, true].flatMap((history) =>
    [[{ role: "supports" }], ...revealedFields.map((v) => v.evidence)].map(
      (evidence) => [history, evidence],
    ),
  )) {
    const bundle = structuredClone(original),
      entry = bundle.entries.find((e) => e.record.version === 2);
    bundle.entries = [entry];
    bundle.versions = bundle.versions.filter((e) => e.id === entry.id);
    const id = `urn:uuid:${randomUUID()}`;
    for (const e of [...bundle.entries, ...bundle.versions]) {
      e.id = id;
      e.record.relationships = [];
    }
    (history ? bundle.versions[0] : entry).evidence = evidence;
    const r = await f.management("/v2/import?dryRun=true", {
      method: "POST",
      json: { export: JSON.stringify(bundle) },
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.outcomes[0].outcome, "rejected");
  }
  const bundle = structuredClone(original);
  bundle.directives = [
    {
      directiveId: `urn:uuid:${randomUUID()}`,
      action: "x:",
      effect: "deny",
      text: "bad",
      setBy: "context-subject",
      createdAt: new Date().toISOString(),
    },
  ];
  const r = await f.management("/v2/import?dryRun=true", {
    method: "POST",
    json: { export: JSON.stringify(bundle) },
  });
  assert.equal(r.status, 200);
  assert.ok(r.json.blockers.length);
  assert.equal(
    (await audit(f)).filter((e) => e.eventType === "context.imported").length,
    0,
  );
});

test("C7 retained evidence revealed metadata is omitted from current/history reads without changing storage", async (t) => {
  const f = await fixture(t, { approveFixtures: true, childProcess: true }),
    token = await authorize(f);
  await f.close();
  const file = path.join(f.sandbox, "experiment", "entries.sqlite"),
    db = new DatabaseSync(file),
    evidence = [
      {
        role: "supports",
        type: "urn:example:opaque",
        credential: { revealed: "opaque credential field", claims: [1, null] },
        extension: { revealed: "opaque nested extension" },
      },
    ];
  let id;
  const stored = [];
  try {
    id = db.prepare("SELECT id FROM entries WHERE current_version=2").get().id;
    const original = JSON.parse(
      db
        .prepare(
          "SELECT document FROM entry_versions WHERE entry_id=? AND version=2",
        )
        .get(id).document,
    );
    for (const [version, revealed] of [
      [3, 5],
      [4, ["/credentialSubject/forged"]],
    ]) {
      const doc = structuredClone(original);
      doc.record.version = version;
      doc.evidence = [{ ...evidence[0], revealed }];
      stored.push(JSON.stringify(doc));
      // Append pre-fix fixtures after normal close; never disable immutable triggers.
      db.prepare("INSERT INTO entry_versions VALUES(?,?,?,NULL)").run(
        id,
        version,
        stored.at(-1),
      );
      initializePolicy(db, id, version, policyState(db, id, 2).policy);
    }
    db.prepare("UPDATE entries SET current_version=4 WHERE id=?").run(id);
  } finally {
    db.close();
  }
  await f.restart();
  const before = (await audit(f)).filter(
    (e) => e.eventType === "context.read",
  ).length;
  const http = await query(f, token, { categories: ["general_preferences"] });
  assert.equal(http.status, 200);
  assert.equal(http.json.entries.length, 1);
  const entry = http.json.entries[0];
  assert.equal(entry.version, 4);
  assert.deepEqual(entry.evidence, evidence);
  const mcp = await mcpQuery(f, token, { categories: ["general_preferences"] });
  assert.equal(mcp.status, 200);
  assert.equal(mcp.json.result.isError, false);
  assert.deepEqual(
    mcp.json.result.structuredContent.entries[0].evidence,
    evidence,
  );
  const historical = await get(f, token, entry.ref, { version: 3 });
  assert.equal(historical.status, 200);
  assert.deepEqual(historical.json.entry.evidence, evidence);
  const historicalMcp = await mcpGet(f, token, entry.ref, { version: 3 });
  assert.equal(historicalMcp.status, 200);
  assert.equal(historicalMcp.json.result.isError, false);
  assert.deepEqual(
    historicalMcp.json.result.structuredContent.entry.evidence,
    evidence,
  );
  assert.equal(
    (await audit(f)).filter((e) => e.eventType === "context.read").length,
    before + 4,
  );
  await f.close();
  const inspect = new DatabaseSync(file, { readOnly: true });
  try {
    assert.deepEqual(
      inspect
        .prepare(
          "SELECT document FROM entry_versions WHERE entry_id=? AND version>=3 ORDER BY version",
        )
        .all(id)
        .map((r) => r.document),
      stored,
    );
  } finally {
    inspect.close();
  }
  await f.restart();
  assert.deepEqual((await query(f, token)).json.entries[0].evidence, evidence);
});

for (const retained of ["current", "historical", "directive"])
  test(`C7 retained invalid ${retained} data refuses only the read and leaves management/revocation available`, async (t) => {
    const f = await fixture(t, { approveFixtures: true, childProcess: true });
    const token = await authorize(f),
      other = await authorize(f, "b");
    const grant = (await f.context("/v2/grants", token)).json.grant;
    let directiveId;
    if (retained === "directive") {
      const d = await f.management("/v2/directives", {
        method: "POST",
        json: { action: "share", effect: "deny", text: "retained directive" },
      });
      assert.equal(d.status, 201);
      directiveId = d.json.directiveId;
    }
    // Emulate data written by the pre-fix provider, only after its owned fixture
    // has closed normally. No live handle, private user state or journal is edited.
    await f.close();
    const file = path.join(f.sandbox, "experiment", "entries.sqlite"),
      db = new DatabaseSync(file);
    try {
      if (retained === "directive") {
        const doc = JSON.parse(
          db
            .prepare("SELECT document FROM policies WHERE id=?")
            .get(directiveId).document,
        );
        doc.action = "x:";
        db.prepare("UPDATE policies SET document=? WHERE id=?").run(
          JSON.stringify(doc),
          directiveId,
        );
      } else {
        const row = db
          .prepare("SELECT id FROM entries WHERE current_version=2")
          .get();
        const original = JSON.parse(
          db
            .prepare(
              "SELECT document FROM entry_versions WHERE entry_id=? AND version=2",
            )
            .get(row.id).document,
        );
        const doc = structuredClone(original);
        doc.record.version = 3;
        doc.evidence = [{ role: "supports" }];
        // Append simulated pre-fix versions; preserve every immutable-row trigger.
        db.prepare("INSERT INTO entry_versions VALUES(?,?,?,NULL)").run(
          row.id,
          3,
          JSON.stringify(doc),
        );
        initializePolicy(db, row.id, 3, policyState(db, row.id, 2).policy);
        if (retained === "historical") {
          original.record.version = 4;
          db.prepare("INSERT INTO entry_versions VALUES(?,?,?,NULL)").run(
            row.id,
            4,
            JSON.stringify(original),
          );
          initializePolicy(db, row.id, 4, policyState(db, row.id, 2).policy);
        }
        db.prepare("UPDATE entries SET current_version=? WHERE id=?").run(
          retained === "historical" ? 4 : 3,
          row.id,
        );
      }
    } finally {
      db.close();
    }
    await f.restart();
    let ref;
    if (retained === "historical")
      ref = (await query(f, token)).json.entries[0].ref;
    const before = (await audit(f)).filter(
      (e) => e.eventType === "context.read",
    );
    const refs = () => {
      const inspect = new DatabaseSync(file, { readOnly: true });
      try {
        return inspect.prepare("SELECT count(*) AS n FROM grant_refs").get().n;
      } finally {
        inspect.close();
      }
    };
    const refsBefore = refs();
    if (retained === "directive") {
      const own = await f.context("/v2/grants", token);
      assert.equal(own.status, 503);
      assert.match(own.headers["content-type"], /^application\/problem\+json/);
      assert.equal(own.json.type, "about:blank");
      assert.equal(own.json.status, 503);
      assert.equal(own.headers["www-authenticate"], undefined);
      assert.ok(!own.text.includes(grant.grantId));
      assert.ok(!own.text.includes(directiveId));
      assert.doesNotMatch(own.text, /"grant"|"directives"|retained directive/);
      assert.equal((await f.management("/v2/grants")).status, 200);
    }
    const http =
      retained === "historical"
        ? await get(f, token, ref, { version: 3 })
        : await query(
            f,
            token,
            retained === "directive" ? { query: "no-match" } : {},
          );
    assert.equal(http.status, 503);
    const mcp =
      retained === "historical"
        ? await mcpGet(f, token, ref, { version: 3 })
        : await mcpQuery(
            f,
            token,
            retained === "directive" ? { query: "no-match" } : {},
          );
    assert.equal(mcp.status, 500);
    assert.equal(mcp.json.error.code, -32603);
    assert.equal(mcp.headers["www-authenticate"], undefined);
    assert.equal(refs(), refsBefore);
    assert.deepEqual(
      (await audit(f)).filter((e) => e.eventType === "context.read"),
      before,
    );
    assert.equal((await rpc(f, token, "tools/list")).status, 200);
    assert.equal(
      (await f.management(`/v2/grants/${grant.grantId}`, { method: "DELETE" }))
        .status,
      204,
    );
    if (directiveId) {
      assert.equal(
        (
          await f.management(`/v2/directives/${directiveId}`, {
            method: "DELETE",
          })
        ).status,
        204,
      );
      const recovered = await f.context("/v2/grants", other);
      assert.equal(recovered.status, 200);
      assert.deepEqual(recovered.json.directives, []);
    }
    assert.equal(
      (await mcpQuery(f, other, { query: "no-match" })).json.result.isError,
      false,
    );
    assert.equal((await query(f, other, { query: "no-match" })).status, 200);
    await f.restart();
    assert.equal((await rpc(f, other, "tools/list")).status, 200);
    if (retained !== "directive") {
      const retry =
        retained === "historical"
          ? await mcpGet(
              f,
              other,
              (await query(f, other)).json.entries[0].ref,
              { version: 3 },
            )
          : await mcpQuery(f, other);
      assert.equal(retry.status, 500);
      assert.equal((await f.management("/v2/audit")).status, 200);
    }
  });

test("C7 scope hints contain only requested advertised read scopes", async (t) => {
  const f = await fixture(t, { approveFixtures: true }),
    token = await authorize(f);
  const listed = (await rpc(f, token, "tools/list")).json.result.tools[0];
  const Ajv = require("ajv/dist/2020").default,
    ajv = new Ajv({ strict: false });
  require("ajv-formats")(ajv);
  const valid = ajv.compile(listed.inputSchema);
  for (const category of [
    "😀",
    "general_preferences:write hcp:work_context",
    "x offline_access openid y",
    "\r\n",
  ])
    assert.equal(
      valid({ query: "notes", purpose, categories: [category] }),
      false,
    );
  for (const category of [
    "unknown_slug",
    "https://example.test/custom",
    "urn:custom:category",
  ]) {
    assert.equal(
      valid({ query: "notes", purpose, categories: [category] }),
      true,
    );
    for (const categories of [[category], [category, "work_context"]]) {
      const r = await mcpQuery(f, token, { categories });
      assert.equal(r.status, 403);
      const scope = /(?:^|, )scope="([^"]*)"/.exec(
        r.headers["www-authenticate"],
      );
      assert.equal(
        scope?.[1],
        categories.length === 1 ? undefined : "hcp:work_context:read",
      );
    }
  }
});

test("C7 stored-rule and historical-purpose denials never challenge for more OAuth scope", async (t) => {
  const fixtures = syntheticFixtures();
  fixtures[0].versions[0].usePolicy.rules.principal.permittedPurposes = [
    PURPOSES[1].code,
  ];
  const f = await fixture(t, { approveFixtures: true, fixtures }),
    token = await authorize(f, "a", [
      detail(["general_preferences", "work_context"]),
    ]);
  const entries = (
    await mcpQuery(f, token, { categories: ["general_preferences"] })
  ).json.result.structuredContent.entries;
  assert.equal(entries.length, 1);
  assert.equal(entries[0].version, 2);
  const ref = entries[0].ref;
  const noChallenge = (r) => {
    assert.equal(r.status, 200);
    assert.equal(r.json.result.isError, true);
    assert.equal(r.json.result.structuredContent.type, "scope-denied");
    assert.equal(r.headers["www-authenticate"], undefined);
  };
  noChallenge(await mcpGet(f, token, ref, { version: 1 }));
  assert.equal(
    (
      await f.management("/experiment/policy", {
        method: "PUT",
        json: {
          rules: [
            { operators: ["example.test"], categories: ["work_context"] },
          ],
          directives: [],
        },
      })
    ).status,
    200,
  );
  noChallenge(await mcpQuery(f, token));
  noChallenge(
    await mcpQuery(f, token, {
      categories: ["general_preferences", "work_context"],
    }),
  );
});

test("C7 modern-only initialize refusals identify the supported protocol", async (t) => {
  const f = await fixture(t, { approveFixtures: true });
  const message = envelope("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "legacy", version: "1" },
  });
  delete message.params._meta;
  const r = await f.request("/v2/mcp", {
    method: "POST",
    json: message,
    headers: { accept: "application/json, text/event-stream" },
  });
  assert.equal(r.status, 400);
  assert.deepEqual(r.json.error.data.supported, [VERSION]);
});

for (const version of [1, 2])
  test(
    "Draft 4 cannot export or disclose unknown policy for included version " +
      version,
    async (t) => {
      const f = await fixture(t, { approveFixtures: true, childProcess: true });
      const token = await authorize(f),
        prior = (await query(f, token)).json.entries[0];
      const entry = (await f.management("/v2/export")).json.entries.find(
        (e) => e.record.version === 2,
      );
      await f.close();
      const db = new DatabaseSync(
        path.join(f.sandbox, "experiment", "entries.sqlite"),
      );
      try {
        if (version === 1)
          db.prepare(
            "DELETE FROM version_policies WHERE entry_id=? AND version=1",
          ).run(entry.id);
        else
          db.prepare(
            "UPDATE version_policies SET document=? WHERE entry_id=? AND version=2",
          ).run(
            JSON.stringify({
              rules: { futureRule: { permittedPurposes: [] } },
            }),
            entry.id,
          );
      } finally {
        db.close();
      }
      await f.restart();
      const before = (await audit(f)).filter(
        (e) => e.eventType === "context.exported",
      );
      const refused = await f.management("/v2/export?include=versions");
      assert.equal(refused.status, 500);
      assert.equal(refused.json.type, "about:blank");
      assert.match(
        refused.headers["content-type"],
        /^application\/problem\+json/,
      );
      assert.doesNotMatch(
        refused.text,
        /entries|usePolicy|ruleToken|urn:uuid|futureRule/,
      );
      assert.deepEqual(
        (await audit(f)).filter((e) => e.eventType === "context.exported"),
        before,
      );
      assert.equal(
        (await f.management("/v2/export")).status,
        version === 1 ? 200 : 500,
      );
      const view = await f.management(
        "/v2/entries/" +
          encodeURIComponent(entry.id) +
          "/purposes?version=" +
          version,
      );
      assert.equal(view.status, 403);
      const denied = await get(f, token, prior.ref, { version });
      assert.equal(denied.status, 403);
      if (version === 2)
        assert.deepEqual((await query(f, token)).json.entries, []);
    },
  );

for (const [name, selectors, ownDenied, emptyDenied] of [
  ["category", { categories: [], operators: ["example.test"] }, true, true],
  ["operator", { operators: [] }, true, true],
  [
    "array-like category",
    {
      categories: { 0: "work_context", length: 1 },
      operators: ["example.test"],
    },
    true,
    true,
  ],
  [
    "string category",
    { categories: "work_context", operators: ["example.test"] },
    true,
    true,
  ],
  ["both", { operators: [], categories: [] }, true, true],
  [
    "hidden membership",
    { operators: [], categories: ["work_context"] },
    false,
    false,
  ],
])
  test(
    "C8b malformed retained selector " +
      name +
      " fails safely for applicable disclosures",
    async (t) => {
      const fixtures = syntheticFixtures();
      fixtures[0].classification.categories = [
        "general_preferences",
        "work_context",
      ];
      const f = await fixture(t, {
        approveFixtures: true,
        childProcess: true,
        separateOperators: true,
        fixtures,
      });
      const token = await authorize(f),
        other = await authorize(f, "b");
      const grant = (await f.context("/v2/grants", token)).json.grant;
      const ref = (await query(f, token)).json.entries[0].ref;
      const input = {
        action: "share",
        effect: "deny",
        text: "private directive",
      };
      assert.equal(
        (
          await f.management("/v2/directives", {
            method: "POST",
            json: { ...input, ...selectors },
          })
        ).status,
        422,
      );
      const directive = (
        await f.management("/v2/directives", { method: "POST", json: input })
      ).json;
      const file = path.join(f.sandbox, "experiment", "entries.sqlite");
      await f.close();
      const db = new DatabaseSync(file);
      try {
        const row = db
          .prepare("SELECT document FROM policies WHERE id=?")
          .get(directive.directiveId);
        db.prepare("UPDATE policies SET document=? WHERE id=?").run(
          JSON.stringify({ ...JSON.parse(row.document), ...selectors }),
          directive.directiveId,
        );
      } finally {
        db.close();
      }
      await f.restart();
      const reads = async () =>
        (await audit(f)).filter((e) => e.eventType === "context.read");
      const before = await reads();
      const own = await f.context("/v2/grants", token);
      assert.equal(own.status, ownDenied ? 503 : 200);
      for (const r of [
        await query(f, token),
        await get(f, token, ref),
        await get(f, token, ref, { version: 1 }),
      ]) {
        assert.equal(r.status, 503);
        assert.equal(r.headers["www-authenticate"], undefined);
        assert.doesNotMatch(r.text, /private directive|written notes|r_/);
      }
      for (const r of [
        await mcpQuery(f, token),
        await mcpGet(f, token, ref),
        await mcpGet(f, token, ref, { version: 1 }),
      ]) {
        assert.equal(r.status, 500);
        assert.equal(r.json.error.code, -32603);
      }
      assert.deepEqual(await reads(), before);
      assert.equal(
        (await query(f, token, { query: "no-match" })).status,
        emptyDenied ? 503 : 200,
      );
      assert.equal(
        (await mcpQuery(f, token, { query: "no-match" })).status,
        emptyDenied ? 500 : 200,
      );
      if (name.endsWith("category")) {
        assert.equal((await query(f, other)).status, 200);
        assert.equal((await f.context("/v2/grants", other)).status, 200);
      }
      assert.equal((await f.management("/v2/directives")).status, 200);
      const remove = async () => {
        assert.equal(
          (
            await f.management("/v2/directives/" + directive.directiveId, {
              method: "DELETE",
            })
          ).status,
          204,
        );
        const event = (await audit(f)).find(
          (e) =>
            e.eventType === "directive.removed" &&
            e.data.directiveId === directive.directiveId,
        );
        if (name.endsWith("category"))
          assert.equal(event.categories, undefined);
      };
      const repairFirst =
        name === "array-like category" || name === "string category";
      if (repairFirst) {
        await remove();
        assert.equal((await query(f, token)).status, 200);
      }
      assert.equal(
        (
          await f.management("/v2/grants/" + grant.grantId, {
            method: "DELETE",
          })
        ).status,
        204,
      );
      if (!repairFirst) await remove();
      await f.restart();
      assert.equal((await query(f, token)).status, 401);
      assert.equal((await query(f, other)).status, 200);
    },
  );

for (const [kind, damage] of [
  ["rules", { effect: "deny", operators: ["example.test"], categories: [] }],
  ["rules", { effect: "deny", operators: ["example.test"], requires: [] }],
  [
    "rules",
    {
      operators: ["example.test"],
      categories: { 0: "general_preferences", length: 1 },
    },
  ],
  ["rules", { operators: { 0: "example.test", length: 1 } }],
  ["rules", null],
  ["directives", null],
])
  test(
    "C8b recovers damaged " +
      kind +
      " " +
      JSON.stringify(damage) +
      " without revoking uncertain grants",
    async (t) => {
      const f = await fixture(t, {
        approveFixtures: true,
        childProcess: true,
        separateOperators: true,
      });
      const token = await authorize(f),
        other = await authorize(f, "b");
      const sibling = (await f.context("/v2/grants", other)).json.grant;
      const ref = (await query(f, token)).json.entries[0].ref;
      const endpoint = "/v2/" + kind,
        key = kind === "rules" ? "ruleId" : "directiveId";
      const policy = (
        await f.management(endpoint, {
          method: "POST",
          json:
            kind === "rules"
              ? { operators: ["other-operator.test"] }
              : {
                  action: "share",
                  effect: "deny",
                  text: "synthetic restriction",
                },
        })
      ).json;
      const id = policy[key];
      assert.ok(id);
      await f.close();
      const db = new DatabaseSync(
        path.join(f.sandbox, "experiment", "entries.sqlite"),
      );
      try {
        db.prepare("UPDATE policies SET document=? WHERE id=?").run(
          JSON.stringify(damage && { ...policy, ...damage }),
          id,
        );
      } finally {
        db.close();
      }
      await f.restart();
      const browser = new OAuthDriver(f, "a");
      const page = await browser.request("/manage/policy");
      await browser.request("/manage/login", {
        method: "POST",
        headers: { origin: f.issuer },
        form: { csrf: inputs(page.text).csrf, credential: f.human },
      });
      const controls = await browser.request("/manage/policy");
      assert.equal(controls.status, 200);
      assert.ok(controls.text.includes(id));
      assert.equal((await f.management(endpoint)).json[kind][0][key], id);
      const reads = async () =>
        (await audit(f)).filter((e) => e.eventType === "context.read");
      const before = await reads();
      assert.equal((await f.context("/v2/grants", token)).status, 503);
      for (const r of [
        await query(f, token),
        await get(f, token, ref),
        await get(f, token, ref, { version: 1 }),
      ]) {
        assert.equal(r.status, kind === "rules" ? 403 : 503);
        assert.equal(r.headers["www-authenticate"], undefined);
      }
      if (kind === "rules")
        for (const r of [
          await mcpQuery(f, token),
          await mcpGet(f, token, ref),
        ]) {
          assert.equal(r.json.result.structuredContent.type, "scope-denied");
          assert.equal(r.headers["www-authenticate"], undefined);
        }
      assert.deepEqual(await reads(), before);
      assert.equal(
        (await query(f, other)).status,
        Array.isArray(damage?.operators) ? 200 : kind === "rules" ? 403 : 503,
      );
      assert.equal(
        (
          await f.management("/v2/rules", {
            method: "POST",
            json: { operators: ["unrelated.test"] },
          })
        ).status,
        201,
      );
      assert.equal((await f.management("/v2/grants")).json.grants.length, 2);
      assert.equal(
        (
          await f.management("/v2/grants/" + sibling.grantId, {
            method: "DELETE",
          })
        ).status,
        204,
      );
      assert.equal(
        (
          await browser.request("/manage/policy", {
            method: "POST",
            headers: { origin: f.issuer },
            form: { csrf: inputs(controls.text).csrf, kind, id },
          })
        ).status,
        303,
      );
      const removed = (await audit(f)).find(
        (e) => e.data?.[key] === id && e.eventType.endsWith(".removed"),
      );
      assert.ok(removed);
      assert.equal(removed.categories, undefined);
      const activity = await browser.request(
        "/manage/audit?eventId=" + encodeURIComponent(removed.eventId),
      );
      assert.equal(activity.status, 200);
      if (!damage) {
        assert.match(activity.text, /Policy details unavailable/);
        for (const category of ["general_preferences", "work_context"]) {
          const filtered = await browser.request(
            "/manage/audit?category=" + category,
          );
          assert.equal(filtered.status, 200);
          assert.ok(!filtered.text.includes(removed.eventId));
          const global = (await audit(f)).find(
            (e) =>
              e.eventType === "rule.set" &&
              e.data.operators?.includes("unrelated.test"),
          );
          assert.ok(filtered.text.includes(global.eventId));
        }
      }
      await f.restart();
      assert.equal((await get(f, token, ref)).status, 200);
      assert.equal((await query(f, other)).status, 401);
    },
  );
