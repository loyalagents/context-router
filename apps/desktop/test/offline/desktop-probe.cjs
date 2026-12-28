// Public connection diagnostic only. No provider, browser, planner or grant.
// The launcher must strip its environment and use the reviewed Node binary.
// On macOS Core Foundation can add this key even after /usr/bin/env -i.
if (process.platform === "darwin") delete process.env.__CF_USER_TEXT_ENCODING;
if (
  process.argv.length !== 2 ||
  Object.keys(process.env).length ||
  process.execArgv.length !== 1 ||
  process.execArgv[0] !== "--no-global-search-paths"
)
  process.exit(64);

async function main() {
  const sdk = require("node:module").createRequire(
    require("node:path").resolve(__dirname, "../../../backend/package.json"),
  );
  const { Server } = sdk("@modelcontextprotocol/sdk/server/index.js");
  const { StdioServerTransport } = sdk(
    "@modelcontextprotocol/sdk/server/stdio.js",
  );
  const { ListToolsRequestSchema, CallToolRequestSchema } = sdk(
    "@modelcontextprotocol/sdk/types.js",
  );
  const server = new Server(
    { name: "context-router-public-check", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  const name = "context_router_connection_check";
  let ready = false,
    used = false;
  server.oninitialized = () => {
    ready = true;
  };
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: ready
      ? [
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
        ]
      : [],
  }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
    if (
      !ready ||
      used ||
      params.name !== name ||
      Object.keys(params.arguments ?? {}).length
    )
      return {
        isError: true,
        content: [{ type: "text", text: "Unavailable." }],
      };
    used = true;
    return {
      content: [
        { type: "text", text: "Context Router MCP connection confirmed." },
      ],
    };
  });
  const stop = () => process.exit(1);
  server.onerror = stop;
  process.stdin.once("error", stop);
  process.stdout.once("error", stop);
  await server.connect(new StdioServerTransport());
}
main().catch(() => process.exit(1));
