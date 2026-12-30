// Test-only SDK client on inherited pipes. Its side of the pipe is the child,
// so use the SDK's stdin/stdout transport with Client. Never start a server.
import { createRequire } from "node:module";
import { realpathSync } from "node:fs";
import { isDeepStrictEqual as equal } from "node:util";
const check = (ok) => {
  if (!ok) throw Error();
};
const deadline = setTimeout(() => process.exit(1), 12000);
process.stdin.once("end", () => process.exit(2));
let stage = 3;
try {
  // In the deployed bundle backend is a pnpm link. Resolve against the
  // package's real directory, as the backend's own imports do.
  const require = createRequire(
    realpathSync(new URL("../../../backend/package.json", import.meta.url)),
  );
  const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
  const {
    StdioServerTransport,
  } = require("@modelcontextprotocol/sdk/server/stdio.js");
  const action = process.argv[2];
  check(
    process.argv.length === 3 &&
      ["preference", "work", "check"].includes(action),
  );
  const client = new Client({ name: "offline-stdio-probe", version: "1.0.0" });
  stage = 4;
  await client.connect(new StdioServerTransport());
  stage = 5;
  check(equal(client.getServerCapabilities(), { tools: {} }));
  await client.ping();
  const { tools } = await client.listTools();
  stage = 6;
  check(
    equal(
      tools.map((t) => t.name),
      ["read_synthetic_preference", "check_work_access"],
    ),
  );
  check(
    tools.every((t) =>
      equal(t.inputSchema, {
        type: "object",
        properties: {},
        additionalProperties: false,
      }),
    ),
  );
  const name =
    action === "work" ? "check_work_access" : "read_synthetic_preference";
  stage = 7;
  const result = await client.callTool({ name, arguments: {} });
  stage = 8;
  let text;
  if (action === "preference") {
    const until = result.content[0].text.split("\nUse until ")[1];
    check(
      Date.parse(until) > Date.now() &&
        Date.parse(until) <= Date.now() + 900000 &&
        new Date(until).toISOString() === until,
    );
    text =
      "Synthetic C7b persona prefers a concise written summary.\nUse until " +
      until;
  } else {
    text =
      action === "work"
        ? "Work access denied (403)."
        : "Preference access denied after revocation (401).";
  }
  check(
    equal(result, {
      content: [{ type: "text", text }],
      isError: action !== "preference",
    }),
  );
  await client.close();
  clearTimeout(deadline);
} catch {
  process.exit(stage);
}
