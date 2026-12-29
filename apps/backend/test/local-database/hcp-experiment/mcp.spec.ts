import { qualifyBoundary } from "./qualify-boundary";

it(
  "qualifies the bounded C7 MCP binding, official peer, HTTP parity and durable release",
  () => qualifyBoundary("mcp"),
  190_000,
);
