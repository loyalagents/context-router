import { qualifyBoundary } from "./qualify-boundary";

it(
  "qualifies C4 writes through actual OAuth and TLS",
  () => qualifyBoundary("write-http"),
  130_000,
);
