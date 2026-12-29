const definitions = [
  [
    "connect",
    "request_demo_access",
    "Request a connection to the current synthetic profile. Show the returned pairing code to the person. Wait for approval in Context Router.",
  ],
  [
    "preference",
    "read_demo_preference",
    "Read the selected demo profile's response preference after local approval.",
  ],
  [
    "work",
    "check_demo_work",
    "Check whether this demo permission allows work context.",
  ],
];
const tools = definitions.map(([, name, description]) => ({
  name,
  description,
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
}));
const object = (value, keys) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  (!keys || Object.keys(value).every((k) => keys.includes(k)));
const check = (ok) => {
  if (!ok) throw Error("Invalid MCP request");
};
const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const validId = (id) =>
  Number.isSafeInteger(id) ||
  (typeof id === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(id));
const ended = (reason) =>
  reason +
  " This connection cannot request access again. Stop here. Sharing requires a new connection and fresh approval in Context Router.";
const reasons = {
  changed: ended("The preference or its policy changed."),
  deleted: ended("The preference was deleted."),
  capacity: "Activity is full. Access ended.",
  locked: "No permission for this connection.",
  scope: "Work context is outside the approved scope.",
  expired: ended("The temporary permission expired."),
  revoked: ended("Access was revoked in Context Router."),
};

// Parse only bounded lines on the already verified socket. One synchronous
// decision per complete request. No deferred calls, ambient authority or replay.
export function serve(socket, access, parse, alive, fatal, trial) {
  let stage = "initial",
    tail = Buffer.alloc(0),
    partialRevision;
  const ids = new Set(),
    utf8 = new TextDecoder("utf-8", { fatal: true });
  const monitor = trial?.attach(socket);
  const peer = access.join(() => socket.destroy());
  let done = false,
    notifications = 0;
  function stop(reason = "transport") {
    if (done) return;
    done = true;
    socket.destroy();
    try {
      peer.detach(reason === "end" ? "transport" : reason);
      monitor?.detach(reason);
    } catch {
      fatal();
    }
  }
  const writable = () =>
    !done &&
    !socket.destroyed &&
    socket.writable &&
    !socket.writableNeedDrain &&
    alive();
  function receive(frame) {
    check(
      writable() &&
        object(frame, ["id", "method", "jsonrpc", "params"]) &&
        frame.jsonrpc === "2.0",
    );
    const { id, method, params = {} } = frame;
    check(
      typeof method === "string" &&
        method.length > 0 &&
        method.length <= 256 &&
        object(params),
    );
    if (id === undefined) {
      if (++notifications > 128) return stop("limit");
      if (method === "notifications/initialized") {
        check(stage === "initializing" && object(params, ["_meta"]));
        stage = "ready";
        return;
      }
      check(stage === "ready" || stage === "listed");
      check(method.startsWith("notifications/") && method.length > 14);
      // Every call completes synchronously. There is no in-flight action
      // to cancel when the next frame is parsed.
      if (method === "notifications/cancelled")
        check(
          object(params, ["requestId", "reason", "_meta"]) &&
            validId(params.requestId) &&
            (params.reason === undefined || typeof params.reason === "string"),
        );
      return;
    }
    check(validId(id) && !method.startsWith("notifications/"));
    if (ids.has(id)) return stop("duplicate");
    if (ids.size >= 128) return stop("limit");
    ids.add(id);
    const reply = (payload) => {
      check(writable());
      check(
        socket.write(
          JSON.stringify({ jsonrpc: "2.0", id, ...payload }) + "\n",
          monitor?.writing(method),
        ),
      );
    };
    const send = (result) => reply({ result });
    if (method === "initialize") {
      check(
        stage === "initial" &&
          object(params, [
            "clientInfo",
            "protocolVersion",
            "capabilities",
            "_meta",
          ]) &&
          typeof params.protocolVersion === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(params.protocolVersion) &&
          object(params.capabilities) &&
          object(params.clientInfo) &&
          typeof params.clientInfo.name === "string" &&
          typeof params.clientInfo.version === "string",
      );
      stage = "initializing";
      return send({
        protocolVersion: versions.includes(params.protocolVersion)
          ? params.protocolVersion
          : versions[0],
        capabilities: { tools: {} },
        serverInfo: { name: "context-router-profiles", version: "1.0.0" },
      });
    }
    if (stage !== "ready" && stage !== "listed") return stop("order");
    if (!["ping", "tools/list", "tools/call"].includes(method))
      return reply({ error: { code: -32601, message: "Method not found" } });
    if (method === "ping" && object(params, ["_meta"])) return send({});
    if (method === "tools/list" && object(params, ["_meta"])) {
      monitor?.list(tools);
      stage = "listed";
      return send({ tools });
    }
    check(
      method === "tools/call" &&
        stage === "listed" &&
        object(params, ["name", "arguments", "_meta"]) &&
        (params.arguments === undefined || object(params.arguments, [])),
    );
    const def = definitions.find(([, name]) => params.name === name);
    check(def);
    let result;
    try {
      monitor?.admit(def[0]);
      result = peer.call(def[0]);
      // The dashboard commits admission before returning a one-use handoff.
      // Serialize and enqueue inside its final writer reservation. History
      // verification opens another transaction and must happen only afterwards.
      if (result.handoff) {
        check(monitor);
        const sent = result.handoff((text) => {
          check(typeof text === "string");
          send({ isError: false, content: [{ type: "text", text }] });
        });
        if (sent) {
          monitor.outcome();
          return;
        }
        // The supervisor verifies the actual committed denial before it is
        // reported. A withheld reply or failed write cannot substitute for it.
        result = { error: "revoked" };
      }
      monitor?.outcome(result.error);
    } catch {
      fatal();
      return stop("unavailable");
    }
    const text = result.error ? reasons[result.error] : result.text;
    check(typeof text === "string");
    send({ isError: !!result.error, content: [{ type: "text", text }] });
  }
  socket.on("data", (chunk) => {
    try {
      // Local suspension (including a pending revoke) is not a parser error.
      if (!alive()) return stop("unavailable");
      check(!tail.length || partialRevision === access.revision);
      let start = 0;
      for (;;) {
        const end = chunk.indexOf(10, start);
        const part = chunk.subarray(start, end < 0 ? chunk.length : end);
        check(tail.length + part.length <= 16384);
        tail = Buffer.concat([tail, part]);
        if (end < 0) {
          monitor?.partial(!!tail.length);
          partialRevision = access.revision;
          break;
        }
        monitor?.partial(false);
        receive(parse(utf8.decode(tail)));
        if (done) return;
        tail = Buffer.alloc(0);
        start = end + 1;
      }
    } catch {
      stop("frame");
    }
  });
  for (const event of ["close", "end", "error", "timeout"])
    socket.on(event, () =>
      stop(
        event === "timeout" ? "idle" : event === "end" ? "end" : "transport",
      ),
    );
}
