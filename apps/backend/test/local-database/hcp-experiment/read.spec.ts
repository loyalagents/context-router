import { qualifyBoundary } from "./qualify-boundary";

it(
  "qualifies compiled C3 HTTP reads and durable disclosure boundaries",
  () => qualifyBoundary("read"),
  130_000,
);
