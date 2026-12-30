// Narrow Desktop-facing MCP dialect. The sealed rehearsal supplies both pipes
// and reserves one operation out of band. No server listener or config lookup.
import { frames } from "../runtime/hcp/frames.mjs";

const preference = "read_synthetic_preference";
const work = "check_work_access";
const tools = [
  [preference, "Read one synthetic general preference for this local review."],
  [work, "Test the work scope boundary without returning work content."],
].map(([name, description]) => ({
  name,
  description,
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
}));
function check(ok) {
  if (!ok) throw Error("Desktop rehearsal stopped");
}
function object(value, keys) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (!keys || Object.keys(value).every((k) => keys.includes(k)))
  );
}
const empty = (value) => object(value, []);

// Fail the entire one-use session on protocol violations. No forwarding of
// caller IDs, params, provider errors, challenges, entry refs or credentials.
export async function serveDesktop(input, output, client, action) {
  check(
    client.desktop === true && ["preference", "work", "check"].includes(action),
  );
  let phase = "start",
    answer,
    failed = false;
  const ids = new Set();
  const fail = () => {
    if (failed) return;
    failed = true;
    client.close();
    input.destroy();
    output.destroy();
  };
  function send(id, result) {
    check(!failed && client.current() && !output.destroyed && output.writable);
    check(output.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n"));
  }
  async function execute(id) {
    let text;
    if (action === "preference") {
      answer = await client.preference();
      check(
        answer === "Synthetic C7b persona prefers a concise written summary.",
      );
      const until = client.useUntil;
      check(
        Date.parse(until) > Date.now() &&
          new Date(until).toISOString() === until,
      );
      text = answer + "\nUse until " + until;
    } else if (action === "work") {
      await client.work();
      text = "Work access denied (403).";
    } else {
      await client.confirmRevocation();
      text = "Preference access denied after revocation (401).";
    }
    check(phase === "pending" && !input.readableEnded && !input.destroyed);
    send(id, {
      content: [{ type: "text", text }],
      isError: action !== "preference",
    });
    phase = "complete";
  }
  function receive(frame) {
    check(
      !failed &&
        client.current() &&
        object(frame, ["jsonrpc", "id", "method", "params"]) &&
        frame.jsonrpc === "2.0",
    );
    const { method, id, params = {} } = frame;
    if (method === "notifications/initialized") {
      check(phase === "initializing" && id === undefined && empty(params));
      phase = "ready";
      return;
    }
    check(
      (Number.isSafeInteger(id) ||
        (typeof id === "string" && /^[a-zA-Z0-9_.-]{1,64}$/.test(id))) &&
        !ids.has(id) &&
        ids.size < 12,
    );
    ids.add(id);
    if (method === "initialize") {
      check(
        phase === "start" &&
          object(params, ["protocolVersion", "capabilities", "clientInfo"]) &&
          ["2025-06-18", "2025-11-25"].includes(params.protocolVersion) &&
          object(params.capabilities) &&
          object(params.clientInfo) &&
          typeof params.clientInfo.name === "string" &&
          typeof params.clientInfo.version === "string",
      );
      phase = "initializing";
      return send(id, {
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "context-router-offline", version: "1.0.0" },
      });
    }
    check(phase === "ready" || phase === "listed");
    if (method === "ping" && empty(params)) return send(id, {});
    if (method === "tools/list" && empty(params)) {
      phase = "listed";
      return send(id, { tools });
    }
    check(
      phase === "listed" &&
        method === "tools/call" &&
        object(params, ["name", "arguments"]) &&
        params.name === (action === "work" ? work : preference) &&
        (params.arguments === undefined || empty(params.arguments)),
    );
    phase = "pending";
    void execute(id).catch(fail);
  }
  const timer = setTimeout(fail, 15000);
  output.on("error", fail);
  output.once("close", () => {
    if (phase !== "complete") fail();
  });
  try {
    const clean = await frames(input, 16384, receive, fail);
    check(clean && !failed && phase === "complete" && client.current());
    return answer;
  } catch {
    fail();
    throw Error("Desktop rehearsal stopped");
  } finally {
    clearTimeout(timer);
  }
}
