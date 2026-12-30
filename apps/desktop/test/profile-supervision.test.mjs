import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { serve } from "../src/profiles/protocol.mjs";
import {
  preflight,
  supervise,
  trialPreference,
} from "../src/profiles/supervision.mjs";

const names = [
  "request_demo_access",
  "read_demo_preference",
  "check_demo_work",
  "read_demo_preference",
];
const events = ["approved", "read", "scope", "revoked", "preference-revoked"];
const line = (id, method, params) =>
  JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";
function fixture(t) {
  const control = new EventEmitter(),
    output = [],
    timeline = [];
  const time = { wall: 10, elapsed: 10 };
  const view = {
    id: "marina",
    preference: trialPreference,
    allowed: true,
    policy: "shareable",
    state: "locked",
    history: [],
  };
  let stopped,
    stored = true,
    verifying = false,
    displayed = true;
  const stop = (bad) => {
    stopped = bad;
  };
  const monitor = supervise({
    control,
    report: (text) => output.push(text),
    clock: () => ({ ...time }),
    view: () => view,
    displayed: () => displayed,
    verifyHistory: (id, rows) => {
      assert.equal(id, "marina");
      assert.deepEqual(rows, view.history);
      if (!stored) throw Error("history mismatch");
    },
    verifying: () => verifying,
    stop,
  });
  t.after(() => monitor.close());
  const command = (value) => control.emit("data", Buffer.from(value + "\n"));
  function show(n) {
    view.history = events
      .slice(0, n)
      .map((type) => ({ type, permission: "private-id" }));
    view.state = n > 0 && n < 4 ? "active" : "locked";
  }
  function connect(list = true) {
    let id = 0,
      writeMode = "ok";
    const wire = new EventEmitter(),
      callbacks = [];
    wire.writable = true;
    wire.destroy = () => {
      wire.destroyed = true;
    };
    wire.write = (_, done) => {
      if (writeMode === "pending") callbacks.push(done);
      else if (writeMode === "drain") return false;
      else done(writeMode === "error" ? new Error() : null);
      return true;
    };
    const access = {
      revision: "fixed",
      join: () => ({
        detach() {},
        call(kind) {
          timeline.push(kind);
          if (kind === "connect") {
            view.state = "pending";
            return { text: "private-code" };
          }
          if (timeline.length === 2) {
            show(2);
            return { text: trialPreference };
          }
          if (kind === "work") {
            show(3);
            return { error: "scope" };
          }
          show(5);
          return { error: "revoked" };
        },
      }),
    };
    serve(
      wire,
      access,
      JSON.parse,
      () => stopped === undefined,
      () => stop(true),
      monitor,
    );
    const raw = (text) => wire.emit("data", Buffer.from(text));
    const send = (method, params) => raw(line(++id, method, params));
    send("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "private-name", version: "1" },
    });
    raw(line(undefined, "notifications/initialized"));
    if (list) send("tools/list");
    return {
      raw,
      send,
      call: (n) => send("tools/call", { name: names[n - 1], arguments: {} }),
      end: () => wire.emit("end"),
      mode: (m) => (writeMode = m),
      ack: () => callbacks.shift()(),
    };
  }
  return {
    connect,
    command,
    control,
    output,
    timeline,
    time,
    show,
    view,
    monitor,
    awaitingVerification() {
      verifying = true;
    },
    damageHistory() {
      stored = false;
    },
    stale() {
      displayed = false;
    },
    get stopped() {
      return stopped;
    },
  };
}

test("one four-call budget and one approved connection across independent discovery sessions", (t) => {
  const f = fixture(t),
    first = f.connect(),
    selected = f.connect();
  first.send("tools/list");
  f.command(1);
  selected.call(1);
  f.show(1);
  first.end();
  const other = f.connect();
  other.send("ping");
  f.command(2);
  selected.call(2);
  f.command(3);
  selected.call(3);
  f.show(4);
  f.monitor.rendered(f.view);
  f.monitor.rendered(f.view);
  assert.equal(f.output.filter((x) => x === "REVOCATION CONFIRMED").length, 1);
  f.command(4);
  selected.call(4);
  assert.equal(f.stopped, undefined);
  f.command("x");
  assert.equal(f.stopped, false);
  assert.deepEqual(f.timeline, ["connect", "preference", "work", "preference"]);
  assert.equal(f.output.filter((x) => x.startsWith("DISCOVERED")).length, 3);
  assert.equal(f.output.filter((x) => x.startsWith("REPLY")).length, 4);
  assert.ok(
    !f.output.some((x) => x.includes("private") || x.includes(trialPreference)),
  );
});
for (const scenario of [
  "unarmed",
  "batch",
  "pending verification",
  "lost all discovery",
  "lost last listed",
  "unlisted neighbor",
  "wrong",
  "newcomer",
  "partial",
  "incomplete close",
  "malformed",
  "control loss",
  "no list",
  "stale",
  "expired discovery",
  "lost observer",
  "backpressure",
  "write error",
  "clock rollback",
  "owner closed",
  "wrong peer",
  "concurrent",
  "missing write",
  "duplicate",
  "deadline",
  "premature revoke",
  "substituted permission",
  "extra call",
]) {
  test("supervised stop: " + scenario, (t) => {
    const f = fixture(t),
      a = f.connect(scenario !== "no list"),
      b = scenario === "no list" ? null : f.connect();
    switch (scenario) {
      case "unarmed":
        a.call(1);
        break;
      case "pending verification":
        f.awaitingVerification();
        f.command(1);
        break;
      case "lost last listed":
        f.connect(false);
        a.end();
        assert.equal(f.stopped, undefined);
        b.end();
        break;
      case "unlisted neighbor":
        f.connect(false);
        f.command(1);
        break;
      case "lost all discovery":
        b.end();
        a.end();
        break;
      case "batch":
        f.command("1\n2");
        break;
      case "wrong":
        f.command(1);
        a.call(2);
        break;
      case "newcomer":
        f.command(1);
        f.connect().call(1);
        break;
      case "partial":
        a.raw("{");
        f.command(1);
        break;
      case "incomplete close":
        b.raw("{");
        b.end();
        break;
      case "malformed":
        b.raw("bad\n");
        break;
      case "control loss":
        f.control.emit("end");
        break;
      case "no list":
        f.command(1);
        break;
      case "stale":
        f.stale();
        f.command(1);
        break;
      case "expired discovery":
        f.time.wall += 600000;
        f.command(1);
        break;
      case "lost observer":
        f.control.emit("error", Error());
        break;
      case "backpressure":
        b.mode("drain");
        b.send("ping");
        break;
      case "write error":
        a.mode("error");
        a.send("ping");
        break;
      case "clock rollback":
        f.time.wall--;
        f.command(1);
        break;
      default: {
        f.command(1);
        if (scenario === "missing write") a.mode("pending");
        if (scenario === "concurrent") {
          const call = (i) => line(i, "tools/call", { name: names[0] });
          a.raw(call(3) + call(4));
        } else a.call(1);
        f.show(1);
        if (scenario === "owner closed") a.end();
        if (scenario === "duplicate") {
          b.send("ping");
          b.raw(line(3, "ping"));
        }
        if (scenario === "deadline") f.time.elapsed += 720000;
        if (scenario === "premature revoke") f.show(4);
        if (
          scenario === "substituted permission" ||
          scenario === "extra call"
        ) {
          f.command(2);
          a.call(2);
          if (scenario === "substituted permission") {
            f.view.history.forEach((item) => (item.permission = "different"));
            f.command(3);
          } else {
            f.command(3);
            a.call(3);
            f.show(4);
            f.monitor.rendered(f.view);
            f.command(4);
            a.call(4);
            b.call(1);
          }
          assert.equal(f.timeline.length, scenario === "extra call" ? 4 : 2);
          assert.equal(f.stopped, true);
          return;
        }
        if (f.stopped === undefined) f.command(2);
        if (scenario === "wrong peer") b.call(2);
        assert.equal(f.stopped, true);
        assert.deepEqual(f.timeline, ["connect"]);
        return;
      }
    }
    assert.equal(f.stopped, true);
    assert.deepEqual(f.timeline, []);
  });
}

test("preflight refuses draft, sensitive, blocked, and prior Activity on either profile", () => {
  const sample = {
    preference: trialPreference,
    allowed: true,
    policy: "shareable",
  };
  const store = {
    profiles: [{ id: "marina" }, { id: "rowan" }],
    sample: () => sample,
    history: () => [],
  };
  preflight(store);
  for (const change of [
    { preference: "different" },
    { policy: "sensitive" },
    { policy: "blocked" },
    { allowed: false },
  ])
    assert.throws(() =>
      preflight({ ...store, sample: () => ({ ...sample, ...change }) }),
    );
  for (const { id } of store.profiles)
    assert.throws(() =>
      preflight({ ...store, history: (k) => (k === id ? [{}] : []) }),
    );
});
for (const k of ["wall", "elapsed"]) {
  test("approval checks the " + k + " cutoff between heartbeats", (t) => {
    const f = fixture(t),
      peer = f.connect();
    f.command(1);
    // A request in the last minute can still be pending at the cutoff.
    f.time[k] += 710000;
    peer.call(1);
    f.monitor.checkApproval({ ...f.time });
    f.time[k] += 10000;
    assert.throws(() => f.monitor.checkApproval({ ...f.time }), /stopped/);
  });
}

test("approval requires the selected connection and its completed reply", (t) => {
  const f = fixture(t),
    peer = f.connect();
  f.command(1);
  peer.mode("pending");
  peer.call(1);
  assert.throws(() => f.monitor.checkApproval({ ...f.time }), /stopped/);
  assert.ok(!f.output.includes("REPLY 1 OK"));
  peer.ack();
  assert.ok(f.output.includes("REPLY 1 OK"));
  f.monitor.checkApproval({ ...f.time });
  f.show(1);
  f.command(2);
  assert.equal(f.stopped, undefined);
  peer.end();
  assert.throws(() => f.monitor.checkApproval({ ...f.time }), /stopped/);
});

function beforeWork(t, { read = true, pending = false } = {}) {
  const f = fixture(t),
    peer = f.connect();
  f.command(1);
  peer.call(1);
  f.show(1);
  f.view.revision = "approved";
  f.monitor.observe(f.view);
  f.command(2);
  if (!read) return { f, peer };
  if (pending) peer.mode("pending");
  peer.call(2);
  if (!pending) f.command(3);
  return { f, peer };
}

function revokeEarly(f) {
  f.view.revision = "revoked";
  f.view.state = "locked";
  f.view.history.push({ type: "revoked", permission: "private-id" });
}

for (const read of [false, true]) {
  test(
    "early revoke cancels armed step " +
      (read ? 3 : 2) +
      " without a trial pass",
    (t) => {
      const { f, peer } = beforeWork(t, { read });
      const stale = structuredClone(f.view);
      revokeEarly(f);
      assert.equal(f.monitor.revoked(), true);
      // The active page refresh that started before the click may arrive late.
      f.monitor.rendered(stale);
      peer.end();
      assert.ok(!f.output.includes("EARLY REVOKE VERIFIED"));
      f.monitor.observe(f.view);
      f.monitor.rendered(f.view);
      f.monitor.rendered(f.view);
      assert.equal(f.stopped, undefined);
      assert.equal(
        f.output.filter((x) => x === "EARLY REVOKE VERIFIED").length,
        1,
      );
      assert.ok(!f.output.includes("REVOCATION CONFIRMED"));
      assert.throws(() => f.monitor.attach({}), /stopped/);
      assert.throws(() => f.monitor.checkApproval(f.time), /stopped/);
      f.command("x");
      assert.equal(f.stopped, false);
      const summary = f.monitor.close();
      assert.equal(summary.calls, read ? 2 : 1);
      assert.equal(summary.replies, summary.calls);
      assert.equal(summary.complete, false);
      assert.equal(summary.revocationConfirmed, false);
    },
  );
}

test("a late write callback and command cannot advance a revoked trial", (t) => {
  const { f, peer } = beforeWork(t, { pending: true });
  revokeEarly(f);
  f.monitor.revoked();
  peer.ack();
  f.command(3);
  assert.equal(f.stopped, undefined);
  assert.ok(!f.output.includes("ARMED 3"));
  assert.ok(!f.output.includes("REPLY 2 OK"));
  f.monitor.rendered(f.view);
  assert.equal(f.output.at(-1), "EARLY REVOKE VERIFIED");
  assert.equal(f.monitor.close().replies, 1);
});

for (const invalid of [
  "state",
  "prefix",
  "permission",
  "ending",
  "deadline",
  "storage",
  "display",
]) {
  test("early revocation cannot be verified with invalid " + invalid, (t) => {
    const { f } = beforeWork(t);
    revokeEarly(f);
    if (invalid === "state") f.view.state = "active";
    if (invalid === "prefix") f.view.history.splice(1, 1);
    if (invalid === "permission")
      f.view.history.forEach((e) => (e.permission = "other"));
    if (invalid === "ending") f.view.history.at(-1).type = "expired";
    if (invalid === "deadline") f.time.elapsed += 720000;
    assert.throws(() => {
      f.monitor.revoked();
      if (invalid === "display") f.stale();
      if (invalid === "storage") f.damageHistory();
      f.monitor.rendered(f.view);
    }, /stopped|history mismatch/);
    assert.ok(!f.output.includes("EARLY REVOKE VERIFIED"));
  });
}

function throughWork(t, pendingReply = false) {
  const { f, peer } = beforeWork(t);
  if (pendingReply) peer.mode("pending");
  peer.call(3);
  return { f, peer };
}

test("the fourth command cannot self-confirm an unseen revocation", (t) => {
  const { f } = throughWork(t);
  f.show(4);
  f.monitor.observe(f.view);
  f.command(4);
  assert.equal(f.stopped, true);
  assert.ok(!f.output.includes("ARMED 4"));
  assert.ok(!f.output.includes("REVOCATION CONFIRMED"));
});

test("confirmation waits for the work reply and an acknowledged refresh, never arms a call", (t) => {
  const { f, peer } = throughWork(t, true);
  f.show(4);
  assert.equal(f.monitor.revoked(), false);
  f.monitor.rendered(f.view);
  assert.ok(!f.output.includes("REVOCATION CONFIRMED"));
  peer.ack();
  assert.ok(!f.output.includes("REVOCATION CONFIRMED"));
  f.monitor.rendered(f.view);
  assert.deepEqual(f.output.slice(-2), [
    "REPLY 3 DENIED",
    "REVOCATION CONFIRMED",
  ]);
  peer.call(4);
  assert.equal(f.stopped, true);
  assert.deepEqual(f.timeline, ["connect", "preference", "work"]);
});

for (const invalid of [
  "stale display",
  "other permission",
  "wrong ending",
  "storage",
  "deadline",
  "closed",
]) {
  test("no revocation confirmation on " + invalid, (t) => {
    const { f, peer } = throughWork(t);
    f.show(4);
    if (invalid === "stale display") f.stale();
    if (invalid === "other permission")
      f.view.history[3].permission = "different";
    if (invalid === "wrong ending") f.view.history[3].type = "closed";
    if (invalid === "storage") f.damageHistory();
    if (invalid === "deadline") f.time.elapsed += 720000;
    if (invalid === "closed") peer.end();
    assert.throws(
      () => f.monitor.rendered(f.view),
      invalid === "storage" ? /history mismatch/ : /stopped/,
    );
    assert.ok(!f.output.includes("REVOCATION CONFIRMED"));
  });
}

test("the work denial alone cannot arm the final step", (t) => {
  const { f } = throughWork(t);
  f.monitor.rendered(f.view);
  f.command(4);
  assert.equal(f.stopped, true);
  assert.equal(f.monitor.close().revocationConfirmed, false);
  assert.ok(!f.output.includes("REVOCATION CONFIRMED"));
  assert.ok(!f.output.includes("ARMED 4"));
});

test("dashboard approval immediately followed by revoke before a heartbeat uses the paired ID", (t) => {
  for (const matching of [true, false]) {
    const f = fixture(t);
    const peer = f.connect();
    f.command(1);
    f.view.pendingPermission = matching ? "private-id" : "other-id";
    peer.call(1);
    delete f.view.pendingPermission;
    f.monitor.checkApproval(f.time);
    f.show(1);
    // No observe or render between the two committed browser actions.
    revokeEarly(f);
    if (!matching) {
      assert.throws(() => f.monitor.revoked(), /stopped/);
      continue;
    }
    assert.equal(f.monitor.revoked(), true);
    peer.end();
    assert.equal(f.stopped, undefined);
    f.monitor.rendered(f.view);
    assert.equal(f.output.at(-1), "EARLY REVOKE VERIFIED");
    assert.equal(f.monitor.close().complete, false);
  }
});
