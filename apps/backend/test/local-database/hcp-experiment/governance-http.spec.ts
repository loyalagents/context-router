import { qualifyPair } from "./qualify-pair";
import { qualifyBoundary } from "./qualify-boundary";

it.each([
  ["governance", "notifications"],
  ["persistent", "portability"],
])(
  "qualifies C5 %s and %s over verified synthetic HTTPS",
  (first, second) =>
    second === "portability" ? qualifyBoundary("portability")
      : qualifyPair(first, second, { timeout: 120_000, maxBuffer: 2 * 1024 * 1024 }),
  130_000,
);
