const test = require("node:test"),
  assert = require("node:assert/strict");
const {
  Conversation,
  TOOLS,
  INSTRUCTION,
  CHECK,
} = require("../../../../../apps/desktop/runtime/hcp/conversation.mjs");
function fake() {
  let valid = true;
  const turn = new Conversation(() => valid, {}, false);
  const prompt = "Find my summary preference";
  const input = {
    model: "claude-sonnet-4-6",
    stream: true,
    system: INSTRUCTION,
    messages: [{ role: "user", content: prompt }],
    tools: TOOLS,
    max_tokens: 512,
  };
  return {
    turn,
    input,
    prompt,
    stop() {
      valid = false;
    },
  };
}
test("model dispatch is one explicit Send and no unverified context", () => {
  const { turn, input, prompt, stop } = fake();
  assert.throws(() => turn.request(input));
  turn.send(prompt);
  for (const change of [
    { system: "other" },
    { tools: [] },
    { messages: [...input.messages, ...input.messages] },
    { metadata: { user_id: "unapproved" } },
    { extra: "injected" },
  ])
    assert.throws(() => turn.request({ ...input, ...change }));
  assert.deepEqual(turn.request(input).messages, input.messages);
  assert.throws(() => turn.request(input));
  stop();
  assert.throws(() => turn.authorize());
});
test("fresh check admits only the fixed question, no old transcript or prior tool result", () => {
  const { input, prompt } = fake();
  const turn = new Conversation(() => true, {}, true);
  assert.throws(() => turn.send(prompt));
  turn.send(CHECK);
  assert.throws(() => turn.request(input));
  assert.throws(() =>
    turn.request({
      ...input,
      messages: [...input.messages, { role: "user", content: CHECK }],
    }),
  );
  assert.equal(
    turn.request({ ...input, messages: [{ role: "user", content: CHECK }] })
      .messages.length,
    1,
  );
});

test("fresh denial requires the exact host credential, original authority and a fresh call", () => {
  const expected = {
    id: "tool_001",
    type: "tool_use",
    name: TOOLS[0].name,
    input: {
      query: "written summary",
      categories: ["general_preferences"],
      maxEntries: 1,
      purpose: "https://example.test/purpose/synthetic-review",
    },
  };
  const event = {
    method: "tools/call",
    tool: "hcp_queryContext",
    version: "2026-07-28",
    status: 401,
    outcome: "invalid-token",
  };
  const wire = {
    args: expected.input,
    bound: true,
    challenge:
      'Bearer resource_metadata="https://localhost:19443/.well-known/oauth-protected-resource"',
  };
  function waiting(active = true) {
    const t = new Conversation(() => active, { count: 5 }, true);
    t.phase = "reading";
    t.expected = expected;
    t.listed = true;
    return t;
  }
  for (const wrong of [
    { bound: false },
    { args: { ...expected.input, query: "work" } },
    { challenge: "Bearer" },
  ])
    assert.throws(() => waiting().observe(event, { ...wire, ...wrong }));
  assert.throws(() => waiting(false).observe(event, wire));
  assert.throws(() =>
    waiting().observe({ ...event, method: "tools/list" }, wire),
  );
  const t = waiting();
  assert.equal(t.observe(event, wire), "revoked");
  assert.throws(() => t.observe(event, wire));
  assert.equal(t.history.length, 0);
});
test("copies, prior transcripts and the combined budget end dispatch before another model call", () => {
  const { turn, prompt, input } = fake();
  turn.send(prompt);
  turn.budget.count = 12;
  assert.throws(() => turn.request(input));
  turn.budget.count = 11;
  turn.useUntil = Date.now();
  assert.throws(() => turn.request(input));
  turn.close();
  assert.equal(turn.history.length, 0);
  assert.throws(() => turn.send(prompt));
});

for (const denied of [true, false])
  test(
    "new tool ID cannot repeat a call or retry after denial " + denied,
    () => {
      const { turn, input, prompt } = fake();
      turn.listed = true;
      turn.send(prompt);
      turn.request(input);
      const args = {
        categories: [denied ? "work_context" : "general_preferences"],
        maxEntries: 1,
        query: "written summary",
        purpose: require("./read-helpers.cjs").purpose,
      };
      const response = (id, a) =>
        turn.response(
          [
            {
              type: "content_block_start",
              content_block: {
                type: "tool_use",
                id,
                name: TOOLS[0].name,
                input: {},
              },
            },
            {
              type: "content_block_delta",
              index: 0,
              delta: {
                type: "input_json_delta",
                partial_json: JSON.stringify(a),
              },
            },
          ]
            .map((e) => "data: " + JSON.stringify(e))
            .join("\n\n"),
        );
      response("a", args);
      const event = {
        method: "tools/call",
        tool: "hcp_queryContext",
        version: "2026-07-28",
        outcome: denied ? "scope-denied" : "success",
        status: denied ? 403 : 200,
      };
      turn.admit(event.tool, args)();
      assert.throws(() => turn.admit(event.tool, args));
      turn.observe(event, {
        bound: true,
        args,
        challenge: "insufficient_scope",
        result: {
          structuredContent: {
            categoriesSearched: ["general_preferences"],
            entries: [],
            directives: [],
          },
          content: [{ text: "empty" }],
        },
      });
      turn.request({ ...input, messages: turn.history });
      assert.throws(() =>
        response("b", {
          ...args,
          query: denied ? "another question" : args.query,
        }),
      );
    },
  );

test("final host bytes must be complete, inspectable and free of credentials even after exit", async () => {
  const { PassThrough } = require("node:stream");
  const {
    frames,
  } = require("../../../../../apps/desktop/runtime/hcp/frames.mjs");
  for (const bad of [
    '{"answer":"canary"}\n',
    '{"truncated":',
    "{oops}\n",
    Buffer.from([255]),
    " ".repeat(65),
  ]) {
    const stream = new PassThrough();
    let failures = 0;
    const drained = frames(
      stream,
      64,
      (v) => {
        if (v.answer === "canary") throw Error();
      },
      () => failures++,
    );
    stream.write('{"type":"system"}\n');
    stream.end(bad);
    assert.equal(await drained, false);
    assert.equal(failures, 1);
  }
  const stream = new PassThrough();
  const drained = frames(
    stream,
    64,
    () => {},
    () => assert.fail(),
  );
  stream.end('{"answer":"ok"}\n');
  assert.equal(await drained, true);
});

const {
  PinnedConversation,
} = require("../../../../../apps/desktop/runtime/hcp/conversation.mjs");
const pinned = (
  prompt = "A synthetic question",
  budget = {},
  probe = false,
) => {
  const turn = new PinnedConversation(() => true, budget, probe);
  const device = "a".repeat(64);
  turn.listed = true;
  turn.send(prompt);
  const text = (text) => ({ type: "text", text });
  const input = {
    model: "claude-sonnet-4-6",
    stream: true,
    max_tokens: 32000,
    thinking: { type: "disabled" },
    temperature: 1,
    output_config: { effort: "high" },
    metadata: {
      user_id: JSON.stringify({
        device_id: device,
        account_uuid: "",
        session_id: turn.sessionId,
      }),
    },
    tools: structuredClone([TOOLS[1], TOOLS[0]]),
    system: [
      text("You are a Claude agent, built on Anthropic's Claude Agent SDK."),
      text(INSTRUCTION),
    ],
    messages: [{ role: "user", content: [text(prompt)] }],
  };
  return { turn, input, device, prompt };
};
test("pin selects a single request format and rebuilds the reviewed transcript", () => {
  const { turn, input, prompt } = pinned();
  const expected = {
    model: input.model,
    stream: true,
    max_tokens: 2048,
    system: INSTRUCTION,
    tools: TOOLS,
    messages: [{ role: "user", content: prompt }],
  };
  assert.throws(() => turn.request(expected));
  const controlled = fake().turn;
  controlled.send(prompt);
  assert.throws(() => controlled.request(input));
  turn.listed = false;
  assert.throws(() => turn.request(input));
  turn.listed = true;
  assert.deepEqual(turn.request(input), expected);
  assert.throws(() => turn.request(input));
  assert.equal(turn.budget.count, 1);
});
test("pin binds exact assistant history, follow-up, clean session and per-host device", () => {
  const budget = {};
  const { turn, input, device } = pinned(undefined, budget);
  turn.request(input);
  const text = { type: "text", text: "Local answer." };
  turn.response(
    "data: " +
      JSON.stringify({ type: "content_block_start", content_block: text }),
  );
  turn.result(text.text);
  turn.send("Second question");
  const next = structuredClone(input);
  next.messages.push(
    { role: "assistant", content: [text] },
    { role: "user", content: [{ type: "text", text: "Second question" }] },
  );
  assert.throws(() => turn.request(input));
  assert.throws(() => turn.request(next));
  next.messages[0].content = input.messages[0].content[0].text;
  const bad = structuredClone(next);
  bad.messages[1].content[0].text += " Other context.";
  assert.throws(() => turn.request(bad));
  const changed = structuredClone(next);
  changed.metadata.user_id = changed.metadata.user_id.replace(
    device,
    "b".repeat(64),
  );
  assert.throws(() => turn.request(changed));
  assert.deepEqual(turn.request(next).messages, turn.history);
  turn.close();
  const fresh = pinned(CHECK, budget, true);
  assert.notEqual(fresh.turn.sessionId, turn.sessionId);
  assert.throws(() => fresh.turn.request(fresh.input));
  fresh.input.metadata.user_id = fresh.input.metadata.user_id.replace(
    device,
    "b".repeat(64),
  );
  assert.throws(() =>
    fresh.turn.request({ ...fresh.input, messages: next.messages }),
  );
  assert.throws(() =>
    fresh.turn.request({ ...fresh.input, metadata: input.metadata }),
  );
  assert.equal(fresh.turn.request(fresh.input).messages.length, 1);
});
test("pinned host only sees two read tools, private scratch and one local relay key", () => {
  const {
    pinnedInvocation,
  } = require("../../../../../apps/desktop/runtime/hcp/host.mjs");
  const sessionId = require("node:crypto").randomUUID();
  const guest = {
    root: "/private/tmp/guest",
    caFile: "/private/tmp/provider/tls/ca.pem",
    token: "test-hcp-bearer",
    local: "host-canary-" + "a".repeat(43),
    sessionId,
    probe: false,
    relay: "http://127.0.0.1:22445",
  };
  const { args, env } = pinnedInvocation(
    "/private/tmp/binary",
    guest,
    INSTRUCTION,
  );
  for (const flag of [
    "--bare",
    "--restricted",
    "--no-session-persistence",
    "--strict-mcp-config",
    "--disable-slash-commands",
  ])
    assert.ok(args.includes(flag));
  assert.equal(args[args.indexOf("--session-id") + 1], sessionId);
  assert.ok(!args.includes("--max-turns"));
  const fresh = pinnedInvocation(
    "/private/tmp/binary",
    { ...guest, probe: true },
    INSTRUCTION,
  );
  assert.equal(fresh.args[fresh.args.indexOf("--max-turns") + 1], "1");
  assert.throws(() =>
    pinnedInvocation(
      "/private/tmp/binary",
      { ...guest, probe: "1" },
      INSTRUCTION,
    ),
  );
  assert.equal(env.ANTHROPIC_API_KEY, guest.local);
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, undefined);
  assert.equal(env.HCP_C7B_TOKEN, guest.token);
  assert.equal(env.ANTHROPIC_BASE_URL, guest.relay);
  assert.equal(env.NODE_EXTRA_CA_CERTS, guest.caFile);
  assert.equal(env.CLAUDE_CODE_TMPDIR, guest.root + "/tmp");
  assert.equal(
    args[args.indexOf("--allowedTools") + 1],
    TOOLS.map((t) => t.name).join(","),
  );
  assert.ok(
    ![guest.token, guest.local].some((v) => args.join(" ").includes(v)),
  );
  for (const change of [
    { sessionId: "" },
    { relay: "http://localhost:22445" },
    { relay: "http://127.0.0.1:19443" },
    { local: "" },
  ])
    assert.throws(() =>
      pinnedInvocation(
        "/private/tmp/binary",
        { ...guest, ...change },
        INSTRUCTION,
      ),
    );
});
test("each incompatible pinned envelope closes the relay with zero fake arrivals", async (t) => {
  const {
    startModelRelay,
  } = require("../../../../../scripts/hcp/model-relay.mjs");
  const {
    service,
    canary,
    preference,
  } = require("../../../../../apps/desktop/test/fixtures/hcp-rehearsal.mjs");
  const fs = require("node:fs"),
    path = require("node:path"),
    os = require("node:os");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pinned-relay-"));
  const openssl = require("node:child_process")
    .execFileSync("which", ["openssl"], { encoding: "utf8" })
    .trim();
  const fake = await service(root, openssl, { mixed: true });
  t.after(async () => {
    await fake.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const localToken = "host-canary-" + "k".repeat(43);
  for (const mutate of [
    (b) => b.messages.unshift(b.messages[0]),
    (b) => b.messages[0].content.push({ type: "text", text: "extra" }),
    (b) => (b.messages[0].content[0].text += " "),
    (b) => (b.messages[0].content[0].cache_control = { type: "ephemeral" }),
    (b) => (b.messages[0].role = "assistant"),
    (b) => (b.system[0].text += " "),
    (b) => b.system.pop(),
    (b) => b.system.push(b.system[0]),
    (b) => b.tools.reverse(),
    (b) => (b.tools[0] = b.tools[1]),
    (b) => (b.tools[0].input_schema.extra = true),
    (b) => (b.output_config.unapproved = true),
    (b) => (b.thinking.type = "enabled"),
    (b) => (b.metadata.user_id = b.metadata.user_id.replace('""', '"private"')),
    (b) =>
      (b.metadata.user_id = b.metadata.user_id.replace(
        "{",
        '{"account_uuid":"",',
      )),
    (b) =>
      (b.metadata.user_id = b.metadata.user_id.replace(
        /a{64}/,
        "f".repeat(63),
      )),
    (b) =>
      (b.metadata.user_id = b.metadata.user_id.replace(
        "session_id",
        "previous",
      )),
    (b) =>
      (b.metadata.user_id = b.metadata.user_id.replace(
        "device_id",
        "\\u0064evice_id",
      )),
    (b) => (b.metadata.extra = true),
    (b) => (b.extra = "arbitrary"),
    (b) => (b.temperature = 0),
    (b) => (b.max_tokens = 1234),
    (_, h) => (h.authorization = "Bearer " + localToken),
    (_, h) => delete h["x-api-key"],
    (_, h) => (h["x-api-key"] = "another"),
    (_, h) =>
      (h["x-claude-code-session-id"] = require("node:crypto").randomUUID()),
    (_, h) => (h["x-stainless-retry-count"] = "1"),
    (_, h) => (h["x-extra"] = "extra"),
    (_, h) => (h["user-agent"] = "hidden-canary"),
    (_, h) => (h["anthropic-beta"] += ",extra"),
    (_, h) => delete h["x-stainless-lang"],
    (_, h) => (h["x-stainless-timeout"] = "599"),
    "query",
    "duplicate",
    "valid",
  ]) {
    const { turn: conversation, input } = pinned(preference);
    const relay = await startModelRelay({
      conversation,
      localToken,
      subscription: canary,
      secrets: ["hidden-canary"],
      upstream: fake.upstream,
    });
    const headers = {
      accept: "application/json",
      "user-agent": "claude-cli/2.1.299 (external, sdk-cli)",
      "x-stainless-arch": "arm64",
      "x-stainless-lang": "js",
      "x-stainless-os": "MacOS",
      "x-stainless-package-version": "0.128.0",
      "x-stainless-runtime": "node",
      "x-stainless-runtime-version": "v26.3.0",
      "x-stainless-timeout": "600",
      "anthropic-beta":
        "claude-code-20250219,interleaved-thinking-2025-05-14,effort-2025-11-24",
      "anthropic-dangerous-direct-browser-access": "true",
      connection: "keep-alive",
      "accept-encoding": "gzip, deflate, br, zstd",
      "x-api-key": localToken,
      "content-type": "application/json",
      "x-claude-code-session-id": conversation.sessionId,
      "x-stainless-retry-count": "0",
      "anthropic-version": "2023-06-01",
      "x-app": "cli",
    };
    const send = async (body, h, suffix = "?beta=true") =>
      new Promise((resolve, reject) => {
        const r = require("node:http").request(
          relay.origin + "/v1/messages" + suffix,
          { method: "POST", headers: h },
          (res) => {
            res.resume();
            res.on("end", () => resolve(res.statusCode));
          },
        );
        r.on("error", reject);
        r.end(body);
      });
    try {
      const raw = JSON.stringify(input),
        original = { ...headers };
      if (typeof mutate === "function") mutate(input, headers);
      const body =
        mutate === "duplicate"
          ? raw.replace('{"model":', '{"stream":true,"model":')
          : JSON.stringify(input);
      const ok = mutate === "valid";
      assert.equal(
        await send(
          body,
          headers,
          mutate === "query" ? "?beta=true&extra=1" : undefined,
        ),
        ok ? 200 : 502,
      );
      if (ok)
        assert.deepEqual(
          conversation.history.at(-1).content.map((b) => b.type),
          ["text", "tool_use"],
        );
      assert.equal(await send(raw, original), 502);
      assert.equal(relay.receipt.latched, true);
      assert.equal(relay.receipt.arrivals, 2);
      assert.equal(fake.arrivals(), Number(ok));
      assert.equal(fake.count(), Number(ok));
      assert.equal(relay.receipt.upstreamSends, Number(ok));
      assert.ok(
        !JSON.stringify(relay.receipt).includes(conversation.sessionId),
      );
    } finally {
      await relay.close();
    }
  }
});

test("pinned continuation admits only the exact observed result, original call ID and arguments", () => {
  const { turn, input, prompt } = pinned();
  turn.request(input);
  const args = {
    categories: ["general_preferences"],
    maxEntries: 1,
    query: "summary",
    purpose: require("./read-helpers.cjs").purpose,
  };
  const tool = {
    type: "tool_use",
    name: TOOLS[0].name,
    id: "probe_1",
    input: args,
  };
  turn.response(
    [
      { type: "content_block_start", content_block: { ...tool, input: {} } },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: JSON.stringify(args) },
      },
    ]
      .map((e) => "data: " + JSON.stringify(e))
      .join("\n\n"),
  );
  turn.admit("hcp_queryContext", args)();
  const value = {
    categoriesSearched: args.categories,
    entries: [],
    directives: [],
  };
  turn.observe(
    {
      method: "tools/call",
      version: "2026-07-28",
      tool: "hcp_queryContext",
      outcome: "success",
      status: 200,
    },
    {
      bound: true,
      args,
      result: {
        structuredContent: value,
        content: [{ text: JSON.stringify(value) }],
      },
    },
  );
  const next = {
    ...input,
    messages: [
      { role: "user", content: prompt },
      { role: "assistant", content: [tool] },
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: tool.id,
            content: JSON.stringify(value),
          },
        ],
      },
    ],
  };
  for (const mutate of [
    (m) => (m[0].content = "another question"),
    (m) => (m[0] = input.messages[0]),
    (m) => (m[1].content[0].input.query = "altered"),
    (m) => (m[2].content[0].tool_use_id = "wrong"),
    (m) => (m[2].content[0].content += " extra"),
    (m) => (m[2].content[0].is_error = true),
  ]) {
    const other = structuredClone(next);
    mutate(other.messages);
    assert.throws(() => turn.request(other));
  }
  assert.deepEqual(turn.request(next).messages, next.messages);
});

test("only the observed work scope challenge permits the pinned denial text", () => {
  const { turn, input, prompt } = pinned("Ask for work");
  turn.request(input);
  const args = {
    categories: ["work_context"],
    maxEntries: 1,
    query: "codename",
    purpose: require("./read-helpers.cjs").purpose,
  };
  const tool = {
    type: "tool_use",
    name: TOOLS[0].name,
    id: "work_1",
    input: args,
  };
  const event = {
    method: "tools/call",
    version: "2026-07-28",
    tool: "hcp_queryContext",
    outcome: "scope-denied",
    status: 403,
  };
  const challenge =
    'Bearer resource_metadata="https://localhost:19443/.well-known/oauth-protected-resource", error="insufficient_scope", scope="hcp:work_context:read"';
  const ready = (t) => {
    t.response(
      [
        { type: "content_block_start", content_block: { ...tool, input: {} } },
        {
          type: "content_block_delta",
          index: 0,
          delta: {
            type: "input_json_delta",
            partial_json: JSON.stringify(args),
          },
        },
      ]
        .map((e) => "data: " + JSON.stringify(e))
        .join("\n\n"),
    );
    t.admit("hcp_queryContext", args)();
  };
  const wrong = pinned(prompt);
  wrong.turn.request(wrong.input);
  ready(wrong.turn);
  assert.throws(() =>
    wrong.turn.observe(event, {
      bound: true,
      args,
      challenge: challenge + " extra",
    }),
  );
  ready(turn);
  turn.observe(event, { bound: true, args, challenge });
  const result = {
    type: "tool_result",
    tool_use_id: tool.id,
    is_error: true,
    content: 'Insufficient scope: required "hcp:work_context:read"',
  };
  const next = {
    ...input,
    messages: [
      { role: "user", content: prompt },
      { role: "assistant", content: [tool] },
      { role: "user", content: [result] },
    ],
  };
  for (const change of [
    { content: "Access denied" },
    { content: result.content + " more" },
    { is_error: false },
    { tool_use_id: "wrong" },
  ]) {
    const bad = structuredClone(next);
    Object.assign(bad.messages[2].content[0], change);
    assert.throws(() => turn.request(bad));
  }
  const out = turn.request(next);
  assert.deepEqual(out.messages.at(-1).content, [
    { ...result, content: "Access denied" },
  ]);
});

test("the CLI one-turn limit is only a terminal event after verified revocation", () => {
  const { turn, input } = pinned(CHECK, {}, true);
  const terminal = {
    type: "result",
    subtype: "error_max_turns",
    is_error: true,
    num_turns: 2,
    errors: ["Reached maximum number of turns (1)"],
    terminal_reason: "max_turns",
    session_id: turn.sessionId,
    stop_reason: "tool_use",
    permission_denials: [],
    queued_turn_count: 0,
    safety_stops: 0,
    result_index: 0,
  };
  turn.request(input);
  const args = {
    query: "written summary",
    categories: ["general_preferences"],
    purpose: require("./read-helpers.cjs").purpose,
    maxEntries: 1,
  };
  turn.response(
    [
      {
        type: "content_block_start",
        content_block: {
          type: "tool_use",
          name: TOOLS[0].name,
          input: {},
          id: "verify_1",
        },
      },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: JSON.stringify(args) },
      },
    ]
      .map((e) => "data: " + JSON.stringify(e))
      .join("\n\n"),
  );
  turn.admit("hcp_queryContext", args)();
  assert.throws(() => turn.finishProbe(terminal));
  assert.equal(
    turn.observe(
      {
        method: "tools/call",
        version: "2026-07-28",
        tool: "hcp_queryContext",
        outcome: "invalid-token",
        status: 401,
      },
      {
        bound: true,
        args,
        challenge:
          'Bearer resource_metadata="https://localhost:19443/.well-known/oauth-protected-resource"',
      },
    ),
    "revoked",
  );
  for (const change of [
    { session_id: "wrong" },
    { subtype: "other" },
    { errors: ["unexpected"] },
    { num_turns: 3 },
    { permission_denials: [{}] },
    { result: "answer" },
    { is_error: false },
    { extra: "text" },
    { safety_stops: 1 },
    { result_index: 1 },
    { queued_turn_count: 1 },
  ])
    assert.throws(() => turn.finishProbe({ ...terminal, ...change }));
  turn.finishProbe(terminal);
  assert.throws(() => turn.finishProbe(terminal));
  assert.throws(() => turn.request(input));
  assert.equal(turn.budget.count, 1);
});

const blockData = (...blocks) =>
  blocks
    .map(
      (content_block) =>
        "data: " +
        JSON.stringify({ type: "content_block_start", content_block }),
    )
    .join("\n\n");
const textBlock = (text) => ({ type: "text", text });
function successFrame(turn, index) {
  return {
    type: "result",
    subtype: "success",
    session_id: turn.sessionId,
    is_error: false,
    api_error_status: null,
    result: turn.answer,
    stop_reason: "end_turn",
    terminal_reason: "completed",
    permission_denials: [],
    safety_stops: 0,
    queued_turn_count: 0,
    num_turns: 1,
    result_index: index,
  };
}
test("pinned success is tied to this session and the next user answer index even for identical answers", () => {
  const { turn, input, prompt } = pinned();
  const block = textBlock("Identical.");
  turn.request(input);
  turn.response(blockData(block));
  const first = successFrame(turn, 0);
  assert.equal(turn.acceptResult(first), block.text);
  turn.send("Again");
  turn.request({
    ...input,
    messages: [
      { role: "user", content: prompt },
      { role: "assistant", content: [block] },
      { role: "user", content: [textBlock("Again")] },
    ],
  });
  turn.response(blockData(block));
  const next = successFrame(turn, 1);
  for (const change of [
    { result_index: 0 },
    { result_index: undefined },
    { session_id: "different" },
    { extra: true },
    { errors: ["failure"] },
    { permission_denials: [{}] },
  ])
    assert.throws(() => turn.acceptResult({ ...next, ...change }));
  const drop = turn.pendingResult();
  turn.close();
  assert.throws(() => drop(first));
  drop(next);
});
test("only the expected late result can be discarded once after the chat is stopped", () => {
  const { turn, input } = pinned();
  turn.request(input);
  turn.response(blockData(textBlock("First. Second.")));
  assert.equal(turn.answer, "First. Second.");
  const result = successFrame(turn, 0);
  const drop = turn.pendingResult();
  turn.close();
  assert.equal(turn.answer, undefined);
  assert.throws(() => turn.result(result.result));
  for (const change of [
    { result: "Other text" },
    { session_id: "other" },
    { is_error: true },
    { subtype: "error" },
    { errors: ["failure"] },
    { api_error_status: 401 },
    { ttft_ms: "bad" },
    { permission_denials: [{}] },
    { extra: "text" },
    { stop_reason: "tool_use" },
    { safety_stops: 1 },
    { type: "assistant" },
  ])
    assert.throws(() => drop({ ...result, ...change }));
  drop(result);
  assert.throws(() => drop(result));
  assert.equal(turn.pendingResult(), undefined);
  assert.equal(pinned(CHECK, {}, true).turn.pendingResult(), undefined);
});
test("reassemble split text and tool inputs before screening response secrets", () => {
  const check = (raw) => {
    const { turn, input } = pinned();
    turn.request(input);
    assert.throws(() => turn.response(raw, ["secret-cut"]));
    assert.equal(turn.phase, "response");
  };
  const delta = (delta) =>
    "\n\ndata: " +
    JSON.stringify({ type: "content_block_delta", index: 0, delta });
  check(blockData(textBlock("secret-"), textBlock("cut")));
  check(
    blockData(textBlock("secret-")) +
      delta({ type: "text_delta", text: "cut" }),
  );
  const args = {
    query: "secret-cut",
    categories: ["general_preferences"],
    maxEntries: 1,
    purpose: require("./read-helpers.cjs").purpose,
  };
  const tool = {
    type: "tool_use",
    id: "query1",
    name: TOOLS[0].name,
    input: {},
  };
  check(
    blockData(tool) +
      delta({
        type: "input_json_delta",
        partial_json: JSON.stringify(args).replace("cut", "c\\u0075t"),
      }),
  );
  check(
    blockData({ ...tool, id: 123 }) +
      delta({
        type: "input_json_delta",
        partial_json: JSON.stringify({ ...args, query: "hello" }),
      }),
  );
});
test("a verified mixed reply binds the introductory text and tool call to the same turn", () => {
  const { turn, input } = pinned();
  turn.request(input);
  const args = {
    query: "summary",
    categories: ["general_preferences"],
    maxEntries: 1,
    purpose: require("./read-helpers.cjs").purpose,
  };
  const intro = textBlock("Checking preferences.");
  const tool = { type: "tool_use", id: "q1", name: TOOLS[0].name, input: {} };
  turn.response(
    blockData(intro, tool) +
      "\n\ndata: " +
      JSON.stringify({
        type: "content_block_delta",
        index: 1,
        delta: { type: "input_json_delta", partial_json: JSON.stringify(args) },
      }),
  );
  assert.deepEqual(turn.history.at(-1).content, [
    intro,
    { ...tool, input: args },
  ]);
  assert.equal(turn.phase, "tool");
  assert.equal(turn.pendingResult(), undefined);
  assert.throws(() => turn.result(intro.text));
});

test("pinned CLI receives a single verified text answer, never only the last block", () => {
  const { turn, input } = pinned();
  const {
    validateModelStream,
  } = require("../../../../../scripts/hcp/trial-protocol.mjs");
  const events = [
    {
      type: "message_start",
      message: { model: input.model, content: [], id: "msg1" },
    },
    ...["Work context ", "was denied."].flatMap((text, index) => [
      { type: "content_block_start", content_block: textBlock(""), index },
      {
        type: "content_block_delta",
        delta: { type: "text_delta", text },
        index,
      },
      { type: "content_block_stop", index },
    ]),
    { type: "message_delta", delta: { stop_reason: "end_turn" } },
    { type: "message_stop" },
  ];
  const encode = (items) =>
    items
      .map((v) => "event: " + v.type + "\ndata: " + JSON.stringify(v) + "\n\n")
      .join("");
  turn.request(input);
  const stream = encode(events);
  validateModelStream(stream, []);
  for (const malformed of [
    [...events.slice(0, -1), events.at(-2), events.at(-1)],
    events.map((e, i) => (i === 3 ? { ...e, extra: true } : e)),
    events.map((e, i) =>
      i === 2 ? { ...e, delta: { ...e.delta, extra: true } } : e,
    ),
    events.map((e) =>
      e.type === "message_delta"
        ? { ...e, delta: { stop_reason: "refusal" } }
        : e,
    ),
  ]) {
    const { turn: bad, input: q } = pinned();
    bad.request(q);
    assert.throws(() => bad.response(encode(malformed)));
  }
  const delivery = turn.response(stream);
  validateModelStream(delivery, []);
  const answer = "Work context was denied.";
  assert.equal(
    delivery,
    encode([
      events[0],
      events[1],
      { ...events[2], delta: { type: "text_delta", text: answer } },
      events[3],
      ...events.slice(-2),
    ]),
  );
  assert.deepEqual(turn.history.at(-1).content, [textBlock(answer)]);
  assert.throws(() => turn.result("was denied."));
  assert.equal(turn.result(answer), answer);
});
