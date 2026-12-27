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
const reasons = {
  locked: "No permission for this connection.",
  scope: "Work context is outside the approved scope.",
  expired: "The temporary permission expired.",
  revoked: "Access was revoked in Context Router.",
};

// Parse only bounded lines on the already verified socket. One synchronous
// decision per complete request. No deferred calls, ambient authority or replay.
export function serve(socket, access, parse, alive, fatal) {
  let stage = "initial",
    tail = Buffer.alloc(0),
    partialRevision;
  const ids = new Set(),
    utf8 = new TextDecoder("utf-8", { fatal: true });
  const peer = access.join(() => socket.destroy());
  let done = false;
  function stop() {
    if (done) return;
    done = true;
    socket.destroy();
    try {
      peer.detach();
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
    if (method === "notifications/initialized") {
      check(
        id === undefined &&
          stage === "initializing" &&
          object(params, ["_meta"]),
      );
      stage = "ready";
      return;
    }
    check(
      (Number.isSafeInteger(id) ||
        (typeof id === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(id))) &&
        !ids.has(id) &&
        ids.size < 128,
    );
    ids.add(id);
    const send = (result) => {
      check(writable());
      check(
        socket.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n"),
      );
    };
    if (method === "initialize") {
      check(
        stage === "initial" &&
          object(params, [
            "clientInfo",
            "protocolVersion",
            "capabilities",
            "_meta",
          ]) &&
          ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"].includes(
            params.protocolVersion,
          ) &&
          object(params.capabilities) &&
          object(params.clientInfo) &&
          typeof params.clientInfo.name === "string" &&
          typeof params.clientInfo.version === "string",
      );
      stage = "initializing";
      return send({
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "context-router-profiles", version: "1.0.0" },
      });
    }
    check(stage === "ready" || stage === "listed");
    if (method === "ping" && object(params, ["_meta"])) return send({});
    if (method === "tools/list" && object(params, ["_meta"])) {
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
      result = peer.call(def[0]);
    } catch {
      fatal();
      return stop();
    }
    const text = result.error ? reasons[result.error] : result.text;
    check(typeof text === "string");
    send({ isError: !!result.error, content: [{ type: "text", text }] });
  }
  socket.on("data", (chunk) => {
    try {
      check(!tail.length || partialRevision === access.revision);
      let start = 0;
      for (;;) {
        const end = chunk.indexOf(10, start);
        const part = chunk.subarray(start, end < 0 ? chunk.length : end);
        check(tail.length + part.length <= 16384);
        tail = Buffer.concat([tail, part]);
        if (end < 0) {
          partialRevision = access.revision;
          break;
        }
        receive(parse(utf8.decode(tail)));
        tail = Buffer.alloc(0);
        start = end + 1;
      }
    } catch {
      stop();
    }
  });
  for (const event of ["close", "end", "error", "timeout"])
    socket.on(event, stop);
}
