import { qualifyPair } from "./qualify-pair";

it.each([
  ["governance", "notifications"],
  ["persistent", "portability"],
])(
  "qualifies C5 %s and %s over verified synthetic HTTPS",
  (first, second) =>
    qualifyPair(first, second, { timeout: 120_000, maxBuffer: 2 * 1024 * 1024 }),
  130_000,
);
