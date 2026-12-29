import { qualifyBoundary } from "./qualify-boundary";

it(
  "qualifies the actual compiled OAuth/HTTPS/SQLite composition",
  () => qualifyBoundary("oauth"),
  130_000,
);
