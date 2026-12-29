import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { serve } from "../src/profiles/protocol.mjs";
import { trialPreference } from "../src/profiles/supervision.mjs";
import { dashboardAccess } from "../src/profiles/dashboard-access.mjs";

function fixture(fault) {
  const wire = new EventEmitter();
  const steps = [];
  let reserved = false;
  const v = {
    eligible: true,
    historyGap: false,
    activity: [],
    stage: "active",
    id: "one",
  };
  const access = dashboardAccess({
    inspectRelay() {
      if (reserved) throw Error("Nested transaction");
      return v;
    },
    connect: () => ({
      close() {},
      prepareRead() {
        steps.push("admitted");
        return (send) => {
          reserved = true;
          try {
            if (fault === "audit") {
              v.historyGap = true;
              return false;
            }
            if (fault === "suspend") wire.writableNeedDrain = true;
            send(fault === "changed" ? "unexpected" : trialPreference);
            return true;
          } finally {
            reserved = false;
          }
        };
      },
    }),
  });
  const monitor = {
    partial() {},
    list() {},
    writing() {},
    admit() {},
    detach() {},
    outcome() {
      access.view();
      steps.push("verified");
    },
  };
  wire.writable = true;
  wire.destroy = () => {
    wire.destroyed = true;
  };
  wire.write = (frame) => {
    const { id, result } = JSON.parse(frame);
    if (id === 3) {
      steps.push(
        reserved && result.content[0].text === trialPreference
          ? "handoff"
          : "leaked",
      );
      if (fault === "backpressure") return false;
    }
    return true;
  };
  serve(
    wire,
    access,
    JSON.parse,
    () => true,
    () => steps.push("stopped"),
    { attach: () => monitor },
  );
  const send = (id, method, params) =>
    wire.emit(
      "data",
      Buffer.from(
        JSON.stringify({ id, method, params, jsonrpc: "2.0" }) + "\n",
      ),
    );
  send(1, "initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "fixture", version: "1" },
  });
  send(undefined, "notifications/initialized");
  send(2, "tools/list");
  const read = () => send(3, "tools/call", { name: "read_demo_preference" });
  return { wire, steps, read, v, access };
}

test("dashboard socket write happens inside release, history inspection outside", () => {
  const { read, steps } = fixture();
  read();
  assert.deepEqual(steps, ["admitted", "handoff", "verified"]);
});
for (const fault of ["audit", "changed", "suspend", "backpressure"]) {
  test("dashboard stops without retry or fabricated denial on " + fault, () => {
    const { read, wire, steps } = fixture(fault);
    read();
    read();
    assert.equal(wire.destroyed, true);
    assert.deepEqual(
      steps,
      fault === "backpressure"
        ? ["admitted", "handoff", "stopped"]
        : ["admitted", "stopped"],
    );
  });
}
test("dashboard refuses a partial frame across revocation and a mismatched permission", () => {
  const { wire, v, steps, access } = fixture();
  wire.emit("data", Buffer.from('{"id":3,'));
  v.stage = "idle";
  wire.emit(
    "data",
    Buffer.from(
      '"jsonrpc":"2.0","method":"tools/call","params":{"name":"read_demo_preference"}}\n',
    ),
  );
  assert.equal(wire.destroyed, true);
  assert.deepEqual(steps, []);
  v.activity = [{ event: "approved", id: "two" }];
  assert.throws(() => access.view());
});

test("dashboard exposes the pending permission before any approval event", () => {
  const { v, access } = fixture();
  v.stage = "pending";
  assert.equal(access.view().pendingPermission, "one");
  v.stage = "review";
  assert.equal(access.view().pendingPermission, "one");
});
