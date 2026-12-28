const test = require("node:test");
const assert = require("node:assert/strict");
const { PassThrough } = require("node:stream");
const { setImmediate: turn } = require("node:timers/promises");
const {
  serveDesktop,
} = require("../../../../../apps/desktop/src/desktop-mcp.mjs");
const value = "Synthetic C7b persona prefers a concise written summary.";
const preference = "read_synthetic_preference";
const line = (message) => JSON.stringify(message) + "\n";
const request = (method, id, params) =>
  line({ jsonrpc: "2.0", method, id, params });
const init = (protocolVersion = "2025-11-25") =>
  request("initialize", 0, {
    protocolVersion,
    capabilities: {},
    clientInfo: { name: "probe", version: "1" },
  });
const ready = request("notifications/initialized");
const list = request("tools/list", 1);
const handshake = init() + ready + list;
const call = (name = preference, args, id = 2) =>
  request("tools/call", id, { name, arguments: args });

// Exercise the normal host-spawns-server direction separately. This child
// has a fixed in-memory substitute, no grant, provider connection or secrets.
async function withSdkServer(args, exercise) {
  const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
  const {
    StdioClientTransport,
    DEFAULT_INHERITED_ENV_VARS,
  } = require("@modelcontextprotocol/sdk/client/stdio.js");
  const client = new Client({ name: "offline-stdio-host", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: "/usr/bin/env",
    args: ["-i", process.execPath, "--no-global-search-paths", ...args],
    env: Object.fromEntries(DEFAULT_INHERITED_ENV_VARS.map((k) => [k, ""])),
    stderr: "pipe",
  });
  let bytes = 0,
    errors = 0;
  transport.stderr.on("data", (b) => (bytes += b.length));
  client.onerror = () => errors++;
  // The SDK clears its process handle before waiting. Observe the actual
  // child close event, including a signal or failed exit after the reply.
  const { subscribe, unsubscribe } = require("node:diagnostics_channel");
  const children = [];
  function watch({ process: child }) {
    const closed = new Promise((resolve) =>
      child.once("close", (code, signal) => resolve({ code, signal })),
    );
    children.push({ child, closed });
  }
  subscribe("child_process", watch);
  try {
    await client.connect(transport, { timeout: 5000 });
    assert.equal(children.length, 1);
    assert.equal(children[0].child.pid, transport.pid);
    await client.ping();
    await exercise(client);
  } finally {
    unsubscribe("child_process", watch);
    await client.close();
  }
  assert.deepEqual(await children[0].closed, { code: 0, signal: null });
  assert.equal(transport.pid, null);
  assert.equal(bytes, 0);
  assert.equal(errors, 0);
}

test("SDK StdioClientTransport launches and closes an isolated MCP server", async () => {
  await withSdkServer(
    [
      "-e",
      `
      const {serveDesktop}=require(process.argv[1]);
      serveDesktop(process.stdin,process.stdout,{
        desktop:true,current:()=>true,close(){},
        useUntil:new Date(Date.now()+60000).toISOString(),
        preference:async()=>"Synthetic C7b persona prefers a concise written summary."
      },"preference").catch(()=>{process.exitCode=1;});
    `,
      require.resolve("../../../../../apps/desktop/src/desktop-mcp.mjs"),
    ],
    async (client) => {
      const { tools } = await client.listTools();
      assert.deepEqual(
        tools.map((t) => t.name),
        [preference, "check_work_access"],
      );
      const result = await client.callTool({ name: preference, arguments: {} });
      assert.equal(result.isError, false);
      assert.equal(result.content.length, 1);
      const [text, until] = result.content[0].text.split("\nUse until ");
      assert.equal(text, value);
      assert.ok(Date.parse(until) > Date.now());
    },
  );
});

const probe = require("node:path").resolve(
  __dirname,
  "../../../../../apps/desktop/test/offline/desktop-probe.cjs",
);
test("public Desktop probe has one constant tool and no memory access", async () => {
  await withSdkServer([probe], async (client) => {
    const name = "context_router_connection_check";
    assert.deepEqual(client.getServerCapabilities(), { tools: {} });
    const listed = await client.listTools();
    assert.deepEqual(listed.tools, [
      {
        name,
        description:
          "Return a fixed public connection check. No memory access.",
        inputSchema: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
      },
    ]);
    const denied = {
      isError: true,
      content: [{ type: "text", text: "Unavailable." }],
    };
    for (const params of [
      { name: preference },
      { name: "hcp_getEntry", arguments: { ref: "private-marker" } },
      { name, arguments: { input: "private-marker" } },
    ])
      assert.deepEqual(await client.callTool(params), denied);
    assert.deepEqual(await client.callTool({ name, arguments: {} }), {
      content: [
        { type: "text", text: "Context Router MCP connection confirmed." },
      ],
    });
    assert.deepEqual(await client.callTool({ name }), denied);
  });
});
test("public Desktop probe refuses inherited environment and extra arguments silently", () => {
  const { spawnSync } = require("node:child_process");
  for (const [args, env] of [
    [[], { UNEXPECTED: "private-marker" }],
    [["extra"], {}],
  ]) {
    const run = spawnSync(
      process.execPath,
      ["--no-global-search-paths", probe, ...args],
      { env, timeout: 5000 },
    );
    assert.equal(run.status, 64);
    assert.equal(run.stderr.length + run.stdout.length, 0);
  }
});

function setup(action = "preference", overrides = {}) {
  const input = new PassThrough(),
    output = new PassThrough(),
    calls = [];
  let live = true,
    wire = "";
  output.on("data", (b) => (wire += b));
  const client = {
    desktop: true,
    current: () => live,
    close() {
      live = false;
    },
    useUntil: new Date(Date.now() + 10000).toISOString(),
    async preference() {
      calls.push("preference");
      return value;
    },
    async work() {
      calls.push("work");
    },
    async confirmRevocation() {
      calls.push("check");
    },
    ...overrides,
  };
  const done = serveDesktop(input, output, client, action);
  const messages = () =>
    wire
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((s) => JSON.parse(s));
  return { input, output, calls, client, done, messages, wire: () => wire };
}

for (const version of ["2025-06-18", "2025-11-25"]) {
  for (const [action, name, denied] of [
    ["preference", preference],
    ["work", "check_work_access", "Work access denied (403)."],
    ["check", preference, "Preference access denied after revocation (401)."],
  ])
    test(
      "Desktop " + version + " one " + action + " action with an exact result",
      async () => {
        const h = setup(action);
        const rpc =
          init(version) +
          ready +
          request("ping", "p") +
          list +
          call(name, version === "2025-11-25" ? {} : undefined);
        for (const b of Buffer.from(rpc)) h.input.write(Buffer.from([b]));
        await turn();
        h.input.end();
        assert.equal(await h.done, denied ? undefined : value);
        assert.deepEqual(h.calls, [action]);
        const [hello, pong, listing, result] = h.messages();
        assert.equal(h.messages().length, 4);
        assert.equal(hello.result.protocolVersion, version);
        assert.deepEqual(hello.result.capabilities, { tools: {} });
        assert.deepEqual(pong, { jsonrpc: "2.0", id: "p", result: {} });
        assert.deepEqual(
          listing.result.tools.map((t) => t.name),
          [preference, "check_work_access"],
        );
        assert.deepEqual(result, {
          jsonrpc: "2.0",
          id: 2,
          result: {
            content: [
              {
                type: "text",
                text: denied ?? value + "\nUse until " + h.client.useUntil,
              },
            ],
            isError: !!denied,
          },
        });
        if (denied) assert.ok(!h.wire().includes(value));
      },
    );
}

test("Desktop framing, handshake, tool and authority violations fail before dispatch", async () => {
  for (const raw of [
    call(),
    list,
    init() + list,
    init() + ready + call(),
    init("2026-07-28") + ready + list + call(),
    handshake + init(),
    handshake + ready,
    handshake + call(preference, {}, 1),
    handshake + call("check_work_access"),
    handshake + call("revoke"),
    handshake + call("hcp_getEntry", { ref: "private-marker" }),
    handshake + call(preference, { purpose: "private-marker" }),
    handshake + call(preference, null),
    handshake + call(preference, []),
    handshake +
      request("tools/call", 2, {
        name: preference,
        _meta: { token: "private-marker" },
      }),
    handshake +
      call().replace('"name"', '"name":"private-marker","na\\u006de"'),
    handshake + request("tools/list", 3, { cursor: "private-marker" }),
    handshake + line([]),
    handshake + call().trim(),
    handshake + "x".repeat(16385),
    Buffer.concat([Buffer.from(handshake), Buffer.from([0xff, 10])]),
    handshake +
      Array.from({ length: 11 }, (_, n) => request("ping", n + 2)).join("") +
      call(preference, {}, 13),
  ]) {
    const h = setup();
    h.input.end(raw);
    await assert.rejects(h.done, /Desktop rehearsal stopped/);
    assert.deepEqual(h.calls, []);
    assert.equal(h.client.current(), false);
    assert.doesNotMatch(h.wire(), /private-marker|concise written/);
  }
  for (const h of [setup("login"), setup("preference", { desktop: false })])
    await assert.rejects(h.done, /Desktop rehearsal stopped/);
});

test("Desktop refuses expired, substituted and unverified replies without exposing exceptions", async () => {
  for (const [action, overrides] of [
    ["preference", { useUntil: new Date(0).toISOString() }],
    ["preference", { preference: async () => "private-marker" }],
    [
      "work",
      {
        work: async () => {
          throw Error("private-marker");
        },
      },
    ],
    [
      "check",
      {
        confirmRevocation: async () => {
          throw Error("private-marker");
        },
      },
    ],
  ]) {
    const h = setup(action, overrides);
    h.input.write(
      handshake + call(action === "work" ? "check_work_access" : preference),
    );
    await assert.rejects(h.done, /^Error: Desktop rehearsal stopped$/);
    assert.equal(h.messages().length, 2);
    assert.doesNotMatch(h.wire(), /private-marker|concise written/);
  }
});

test("Desktop cancellation, EOF, concurrent calls, lost access and closed output suppress late results", async () => {
  for (const interrupt of [
    (h) => h.input.end(),
    (h) => h.input.destroy(),
    (h) => h.output.destroy(),
    (h) => h.client.close(),
    (h) => h.input.write(call(preference, {}, 3)),
    (h) =>
      h.input.write(
        request("notifications/cancelled", undefined, { requestId: 2 }),
      ),
    (h) => h.input.write("malformed\n"),
  ]) {
    const gate = Promise.withResolvers();
    let count = 0;
    const h = setup("preference", {
      async preference() {
        count++;
        return gate.promise;
      },
    });
    const failed = assert.rejects(h.done, /Desktop rehearsal stopped/);
    h.input.write(handshake + call());
    interrupt(h);
    await turn();
    const cancelledBeforeReply = !h.client.current();
    gate.resolve(value);
    await failed;
    await turn();
    assert.equal(cancelledBeforeReply, true);
    assert.equal(count, 1);
    assert.equal(h.messages().length, 2);
  }
});
test("Desktop stalls expire even with an outstanding read", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = setup("preference", {
    async preference() {
      return new Promise(() => {});
    },
  });
  h.input.write(handshake + call());
  t.mock.timers.tick(15000);
  await assert.rejects(h.done, /Desktop rehearsal stopped/);
  assert.equal(h.client.current(), false);
  assert.equal(h.messages().length, 2);
});
