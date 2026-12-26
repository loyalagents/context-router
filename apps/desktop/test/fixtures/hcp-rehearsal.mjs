// Copied only into the separately sealed offline harness. No live credentials.
import fs from "node:fs";
import https from "node:https";
import http from "node:http";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { TOOLS, INSTRUCTION, CHECK } from "../../runtime/hcp/conversation.mjs";
import { PURPOSE } from "../../../../scripts/hcp/trial-protocol.mjs";
const model = "claude-sonnet-4-6";
export const preference =
  "Find my saved preference about a written summary and open the matching memory.";
export const work = "Check work context for my project codename.";
export const canary = "test-only-subscription-canary-0892";
function generate(messages) {
  const last = messages.at(-1).content;
  if (typeof last === "string") {
    const denied = last === work;
    return {
      type: "tool_use",
      name: TOOLS[0].name,
      input: {
        query: denied ? "project codename" : "written summary",
        categories: [denied ? "work_context" : "general_preferences"],
        purpose: PURPOSE,
        maxEntries: 1,
      },
    };
  }
  const result = last[0];
  if (result.is_error)
    return { type: "text", text: "Work context was denied." };
  const value = JSON.parse(result.content);
  if (value.entries?.length)
    return {
      type: "tool_use",
      name: TOOLS[1].name,
      input: { purpose: PURPOSE, ref: value.entries[0].ref },
    };
  return { type: "text", text: value.entry?.content.value ?? "No match." };
}
export async function service(root, openssl, { mixed = false } = {}) {
  const cert = path.join(root, "fake.pem"),
    key = path.join(root, "fake.key");
  execFileSync(
    openssl,
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { env: { PATH: "" }, stdio: "ignore" },
  );
  const ca = fs.readFileSync(cert);
  let sends = 0,
    arrivals = 0;
  let prior = [];
  const server = https.createServer(
    { key: fs.readFileSync(key), cert: ca },
    async (req, res) => {
      arrivals++;
      try {
        assert.equal(req.headers.authorization, "Bearer " + canary);
        assert.equal(req.url, "/v1/messages");
        let body = "";
        for await (const chunk of req) body += chunk;
        assert.doesNotMatch(body, /Blue Lantern|human\.credential|host-canary/);
        // Independently check exactly what arrived, before generating a reply.
        assert.ok(
          isDeepStrictEqual(req.headers, {
            "content-type": "application/json",
            accept: "application/json",
            "anthropic-version": "2023-06-01",
            "anthropic-beta": "oauth-2025-04-20",
            "user-agent": "claude-cli/2.1.299 (external, sdk-cli)",
            "x-app": "cli",
            authorization: "Bearer " + canary,
            host: "localhost:" + server.address().port,
            "accept-encoding": "identity",
            "content-length": String(Buffer.byteLength(body)),
            connection: "close",
          }),
        );
        const value = JSON.parse(body);
        const { messages, max_tokens } = value;
        assert.ok([512, 2048].includes(max_tokens));
        assert.ok(
          isDeepStrictEqual(value, {
            model,
            stream: true,
            system: INSTRUCTION,
            tools: TOOLS,
            max_tokens,
            messages,
          }),
        );
        const last = messages.at(-1);
        assert.ok(isDeepStrictEqual(messages.slice(0, -1), prior));
        assert.equal(last.role, "user");
        assert.equal(Object.keys(last).length, 2);
        if (typeof last.content === "string") {
          assert.ok([preference, work, CHECK].includes(last.content));
        } else {
          const call = prior.at(-1).content.at(-1);
          const [result] = last.content;
          assert.equal(call.type, "tool_use");
          const denied = call.input.categories?.[0] === "work_context";
          assert.ok(
            isDeepStrictEqual(last.content, [
              {
                type: "tool_result",
                tool_use_id: call.id,
                content: denied ? "Access denied" : result.content,
                ...(denied ? { is_error: true } : {}),
              },
            ]),
          );
          if (!denied) {
            const v = JSON.parse(result.content);
            const entries = v.entries ?? [v.entry];
            assert.equal(entries.length, 1);
            assert.equal(
              entries[0].content.value,
              "Synthetic C7b persona prefers a concise written summary.",
            );
            if (call.input.ref) assert.equal(entries[0].ref, call.input.ref);
          }
        }
        const block = generate(messages),
          tool = block.type === "tool_use";
        sends++;
        const output = tool ? { ...block, id: "tool_" + sends } : block;
        // Exercise both a text preamble and a split answer in the pinned guest.
        const content =
          mixed && sends === 1
            ? [{ type: "text", text: "Checking preferences." }, output]
            : mixed && sends === 3
              ? [
                  { type: "text", text: block.text.slice(0, 20) },
                  { type: "text", text: block.text.slice(20) },
                ]
              : mixed && sends === 5
                ? [
                    { type: "text", text: "Work context " },
                    { type: "text", text: "was denied." },
                  ]
                : [output];
        prior =
          sends >= 5
            ? []
            : [
                ...messages,
                {
                  role: "assistant",
                  content: tool ? content : [output],
                },
              ];
        const events = [
          // Claude coalesces blocks with the same message identity.
          {
            type: "message_start",
            message: {
              id: "msg_local_" + sends,
              type: "message",
              role: "assistant",
              model,
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: { input_tokens: 1, output_tokens: 1 },
            },
          },
          ...content.flatMap((part, index) => [
            {
              type: "content_block_start",
              index,
              content_block:
                part.type === "tool_use"
                  ? { ...part, input: {} }
                  : { type: "text", text: "" },
            },
            {
              type: "content_block_delta",
              index,
              delta:
                part.type === "tool_use"
                  ? {
                      type: "input_json_delta",
                      partial_json: JSON.stringify(part.input),
                    }
                  : { type: "text_delta", text: part.text },
            },
            { type: "content_block_stop", index },
          ]),
          {
            type: "message_delta",
            delta: {
              stop_reason: tool ? "tool_use" : "end_turn",
              stop_sequence: null,
            },
            usage: { output_tokens: 8 },
          },
          { type: "message_stop" },
        ];
        res
          .writeHead(200, { "content-type": "text/event-stream" })
          .end(
            events
              .map(
                (v) =>
                  "event: " + v.type + "\ndata: " + JSON.stringify(v) + "\n\n",
              )
              .join(""),
          );
      } catch {
        res.destroy();
      }
    },
  );
  await new Promise((r, j) =>
    server.once("error", j).listen(0, "127.0.0.1", r),
  );
  return {
    upstream: {
      origin: "https://localhost:" + server.address().port,
      ca,
      lookup: (_h, o, cb) =>
        o.all
          ? cb(null, [{ address: "127.0.0.1", family: 4 }])
          : cb(null, "127.0.0.1", 4),
    },
    arrivals: () => arrivals,
    count: () => sends,
    async close() {
      prior = [];
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}
function post(url, body, headers, ca) {
  const u = new URL(url);
  assert.ok(["localhost", "127.0.0.1"].includes(u.hostname));
  return new Promise((resolve, reject) => {
    const req = (ca ? https : http).request(
      u,
      {
        ca,
        family: 4,
        agent: false,
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        signal: AbortSignal.timeout(12000),
      },
      async (res) => {
        let data = "";
        for await (const c of res) data += c;
        resolve({ status: res.statusCode, data });
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}
export async function peer({ caFile, token, relay, local }) {
  const ca = fs.readFileSync(caFile);
  let id = 0;
  const version = "2026-07-28";
  async function mcp(method, params = {}) {
    const { status, data } = await post(
      "https://localhost:19443/v2/mcp",
      {
        jsonrpc: "2.0",
        id: ++id,
        method,
        params: {
          ...params,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": version,
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      },
      {
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": version,
        "mcp-method": method,
        ...(params.name ? { "mcp-name": params.name } : {}),
        ...(method === "server/discover"
          ? {}
          : { authorization: "Bearer " + token }),
      },
      ca,
    );
    return { status, result: JSON.parse(data).result };
  }
  await mcp("server/discover");
  const listing = await mcp("tools/list");
  assert.equal(listing.result.tools.length, 2);
  const messages = [];
  for await (const line of createInterface({ input: process.stdin })) {
    messages.push(JSON.parse(line).message);
    for (;;) {
      const response = await post(
        relay + "/v1/messages",
        {
          messages,
          system: INSTRUCTION,
          tools: TOOLS,
          model,
          stream: true,
          max_tokens: 512,
        },
        { authorization: "Bearer " + local },
      );
      assert.equal(response.status, 200);
      const stream = response.data
        .split("\n")
        .filter((l) => l.startsWith("data: "))
        .map((l) => JSON.parse(l.slice(6)));
      const b = stream[1].content_block,
        delta = stream[2].delta;
      messages.push({ role: "assistant", content: [b] });
      if (b.type === "text") {
        b.text = delta.text;
        process.stdout.write(
          JSON.stringify({ type: "result", is_error: false, result: b.text }) +
            "\n",
        );
        break;
      }
      b.input = JSON.parse(delta.partial_json);
      const tool = await mcp("tools/call", {
        name: listing.result.tools[TOOLS.findIndex((t) => t.name === b.name)]
          .name,
        arguments: b.input,
      });
      if (tool.status === 401) return;
      const result =
        tool.status === 403
          ? { is_error: true, content: "Access denied" }
          : { content: tool.result.content[0].text };
      messages.push({
        role: "user",
        content: [{ type: "tool_result", tool_use_id: b.id, ...result }],
      });
    }
  }
}

export async function consent(page, signIn) {
  await page
    .locator(
      'body[data-stage="consent"],body[data-stage="login"] form[action^="/interaction/"]',
    )
    .first()
    .waitFor({ timeout: 15000 });
  if (await page.locator('body[data-stage="login"]').count()) await signIn();
  await page.getByRole("button", { name: "Review exact grant" }).click();
  await page.getByRole("button", { name: "Approve access" }).click();
}
export async function journey({
  mode,
  signIn,
  authorize,
  wait,
  page,
  send,
  prepare,
  navigate,
  route,
  receipt,
  shutdown,
  emit,
}) {
  if (await page.locator('body[data-stage="login"]').count()) await signIn();
  await page
    .getByText("Synthetic C7b persona prefers a concise written summary.")
    .waitFor();
  await page.getByText(/Blue Lantern/).waitFor();
  if (mode === "open") {
    await navigate(route("grant"));
    const client = page
      .locator("article")
      .filter({ hasText: "Claude Code C7b synthetic trial" });
    assert.equal(await client.count(), 1);
    assert.equal(await client.locator(".status").textContent(), "revoked");
    const saved = JSON.parse(await client.locator("pre").textContent());
    assert.equal(saved.client.id, "claude-code-c7b");
    await navigate(route("activity"));
    assert.equal(
      await page.locator('[data-event-type="context.read"]').count(),
      2,
    );
    await navigate(
      "/manage/audit?grantId=" + encodeURIComponent(saved.grantId),
    );
    for (const [type, count] of [
      ["context.read", 2],
      ["grant.revoked", 1],
    ])
      assert.equal(
        await page.locator('[data-event-type="' + type + '"]').count(),
        count,
      );
    emit("receipt", "Reopen · retained grant history · no host restart");
    await shutdown();
    return;
  }
  await authorize();
  await wait((s) => s === "connected");
  send(preference);
  await wait((s, p) => s === "connected" && p === "idle");
  send(work);
  await wait((s, p) => s === "connected" && p === "idle");
  await navigate(route("activity"));
  assert.equal(
    await page.locator('[data-event-type="context.read"]').count(),
    2,
  );
  emit(
    "receipt",
    "Activity · two attempted disclosures for the selected grant",
  );
  await prepare();
  await wait((s) => s === "prepared");
  await page.getByRole("button", { name: "Revoke grant" }).click();
  await wait((s) => s === "revoked");
  send(CHECK);
  await wait((s) => s === "ended");
  assert.deepEqual(receipt(), {
    arrivals: 6,
    sends: 6,
    observed: [
      "discovered",
      "connected",
      "query",
      "get",
      "denied",
      "discovered",
      "connected",
      "revoked",
    ],
  });
  emit("receipt", "Offline sequence complete · six local model requests");
  await shutdown();
}
