import { qualifyPair } from "./qualify-pair";

// Each first file probes a free port before rebinding it. Run those files in
// separate pairs so two source fixtures never compete to reclaim a port.
it.each([
  ["source", "mcp-observer"],
  ["source-host", "installed-conversation"],
  ["installed", "host-helper"],
  ["dashboard", "activity"],
])(
  "qualifies C6 %s and %s in owned processes",
  (first, second) =>
    qualifyPair(first, second, { timeout: 180_000, maxBuffer: 3 * 1024 * 1024 }),
  190_000,
);
