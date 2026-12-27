// Pre-session request and validator for the offline loopback fixture.
import { isDeepStrictEqual as equal } from "node:util";
import { createRequire } from "node:module";
import { validatePlan } from "../runtime/hcp/plan.mjs";
const { parseRequestJson } = createRequire(import.meta.url)(
  "../../backend/dist/infrastructure/hcp-experiment/request-json.js",
);
const model = "claude-sonnet-4-6";
const body = JSON.stringify({
  model,
  max_tokens: 192,
  system:
    "Plan two synthetic tasks without executing them. Return one JSON object with preference and work arrays. Use only the symbols open_match (open the immediately preceding match), probe_work (check work access), find_preference (search a preference). No arguments or other text.",
  messages: [
    {
      role: "user",
      content:
        "Plan a preference search followed by opening its match. Separately plan a work access check.",
    },
  ],
});

// A caller may submit once. A failure has no fallback, continuation or retry.
export function createPlanner(post) {
  let sent = false;
  return async function prepare() {
    if (sent || arguments.length) throw Error("Planning unavailable");
    sent = true;
    const timeout = AbortSignal.timeout(10000);
    try {
      const response = await Promise.race([
        post(
          Object.freeze({ path: "/v1/messages", version: "2023-06-01", body }),
          timeout,
        ),
        new Promise((_, reject) =>
          timeout.addEventListener("abort", () => reject(new Error()), {
            once: true,
          }),
        ),
      ]);
      if (
        timeout.aborted ||
        !Buffer.isBuffer(response) ||
        response.length > 8192
      )
        throw Error();
      const message = parseRequestJson(
        new TextDecoder("utf-8", { fatal: true }).decode(response),
      );
      if (
        message.type !== "message" ||
        message.role !== "assistant" ||
        message.model !== model ||
        message.stop_reason !== "end_turn" ||
        !Array.isArray(message.content) ||
        message.content.length !== 1
      )
        throw Error();
      const [block] = message.content;
      if (
        typeof block.text !== "string" ||
        !equal(block, { type: "text", text: block.text })
      )
        throw Error();
      return validatePlan(parseRequestJson(block.text));
    } catch {
      throw Error("Planner response refused. No authorization started.");
    }
  };
}
