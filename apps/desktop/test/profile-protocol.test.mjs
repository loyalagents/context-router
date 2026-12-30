import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { serve } from "../src/profiles/protocol.mjs";

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { openProfiles } from "../src/profiles/history.mjs";
import { ProfileAccess } from "../src/profiles/access.mjs";
import { samples } from "../src/profiles/samples.mjs";

function fixture(controller, fatal, protocolVersion = "2025-11-25") {
  const socket = new EventEmitter(),
    replies = [],
    calls = [];
  socket.writable = true;
  socket.write = (text) => {
    replies.push(JSON.parse(text));
    return true;
  };
  socket.destroy = () => {
    socket.destroyed = true;
  };
  let revision = 0;
  const access = {
    get revision() {
      return revision;
    },
    join: () => ({
      call(method) {
        calls.push(method);
        return method === "connect"
          ? { text: "A1A1A1A1" }
          : { error: "locked" };
      },
      detach(reason) {
        socket.reason = reason;
        calls.push("detach");
      },
    }),
  };
  serve(socket, controller ?? access, JSON.parse, () => true, fatal);
  const raw = (s) => socket.emit("data", Buffer.from(s));
  const send = (id, method, params = {}) =>
    raw(JSON.stringify({ id, jsonrpc: "2.0", method, params }) + "\n");
  send(0, "initialize", {
    protocolVersion,
    capabilities: {},
    clientInfo: { name: "untrusted label", version: "1" },
  });
  send(undefined, "notifications/initialized");
  send(1, "tools/list");
  return { socket, replies, calls, send, raw, change: () => revision++ };
}
test("only three parameterless tools and fixed denial, no echo of supplied identities", () => {
  const { socket, replies, calls, send } = fixture();
  const tools = replies.at(-1).result.tools;
  assert.deepEqual(
    tools.map((t) => t.name),
    ["request_demo_access", "read_demo_preference", "check_demo_work"],
  );
  for (const [i, t] of tools.entries())
    send(2 + i, "tools/call", { name: t.name, arguments: {} });
  assert.deepEqual(calls, ["connect", "preference", "work"]);
  assert.equal(replies.at(-1).result.isError, true);
  assert.ok(!JSON.stringify(replies).includes("untrusted label"));
  send(5, "tools/call", {
    name: tools[1].name,
    arguments: { profile: "rowan" },
  });
  assert.equal(socket.destroyed, true);
  assert.equal(calls.at(-1), "detach");
});
test("no replay or buffered reads across a consent transition", () => {
  for (const kind of [
    "partial",
    "replay",
    "cancel",
    "bad-encoding",
    "overflow",
    "unknown",
    "closed",
    "no-drain",
  ]) {
    const { socket, raw, change, send, calls } = fixture();
    const args = { name: "read_demo_preference" };
    if (kind === "partial") {
      const line = JSON.stringify({
        id: 3,
        jsonrpc: "2.0",
        method: "tools/call",
        params: args,
      });
      raw(line.slice(0, 10));
      change();
      raw(line.slice(10) + "\n");
    } else if (kind === "replay") send(1, "tools/call", args);
    else if (kind === "cancel")
      send(undefined, "notifications/cancelled", { requestId: null });
    else if (kind === "bad-encoding") raw(Buffer.from([0xff, 10]));
    else if (kind === "overflow") raw("x".repeat(16385));
    else if (kind === "unknown") send(2, "tools/call", { name: "grant" });
    else if (kind === "closed") socket.emit("end");
    else {
      socket.writableNeedDrain = true;
      send(2, "tools/call", args);
    }
    assert.equal(socket.destroyed, true, kind);
    assert.deepEqual(calls, ["detach"], kind);
  }
});

test("an edited connection cannot pair again or interfere with another approval", (t) => {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "cr-repair-")),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = new ProfileAccess(
    openProfiles(path.join(dir, "profiles"), "create", samples),
    () => ({ wall: 20, elapsed: 1 }),
  );
  const old = fixture(app),
    fresh = fixture(app);
  const pair = (client, id) => {
    const before = client.replies.length;
    client.send(id, "tools/call", { name: "request_demo_access" });
    assert.equal(client.replies.length, before + 1);
    assert.equal(client.replies.at(-1).id, id);
    return client.replies.at(-1).result;
  };
  const approve = (result) => {
    assert.equal(result.isError, false);
    assert.ok(
      app.manage({
        action: "allow",
        code: result.content[0].text,
        revision: app.revision,
      }),
    );
  };
  approve(pair(old, 2));
  const preference = "Use the fictional example.";
  assert.ok(
    app.manage({
      action: "save",
      preference,
      policy: "shareable",
      revision: app.revision,
    }),
  );
  const deniedAgain = (id) => {
    const before = app.view();
    assert.deepEqual(pair(old, id), {
      isError: true,
      content: [
        {
          type: "text",
          text: "The preference or its policy changed. This connection cannot request access again. Stop here. Sharing requires a new connection and fresh approval in Context Router.",
        },
      ],
    });
    assert.deepEqual(app.view(), before);
  };
  deniedAgain(3);
  assert.equal(app.view().state, "locked");
  const request = pair(fresh, 2);
  deniedAgain(4);
  approve(request);
  deniedAgain(5);
  fresh.send(3, "tools/call", { name: "read_demo_preference" });
  assert.equal(fresh.replies.at(-1).result.content[0].text, preference);
  assert.equal(old.socket.destroyed, undefined);
  app.close();
});

test("failed disconnect audit signals a fatal owner error exactly once", () => {
  const socket = new EventEmitter();
  socket.destroy = () => {
    socket.destroyed = true;
  };
  let failures = 0;
  const access = {
    join() {
      return {
        detach() {
          throw Error("audit unavailable");
        },
      };
    },
  };
  serve(
    socket,
    access,
    JSON.parse,
    () => true,
    () => failures++,
  );
  socket.emit("end");
  socket.emit("close");
  assert.equal(failures, 1);
  assert.equal(socket.destroyed, true);
});

for (const order of ["before", "after", "failed-audit", "lost-owner"]) {
  test("authority and response ordering: " + order, (t) => {
    const dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "cr-order-")),
    );
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const root = path.join(dir, "profiles");
    const store = openProfiles(root, "create", samples);
    let fatal = 0;
    const app = new ProfileAccess(store, () => ({ wall: 1000, elapsed: 1000 }));
    const { socket, replies, send, raw } = fixture(app, () => fatal++);
    send(2, "tools/call", { name: "request_demo_access" });
    const code = replies.at(-1).result.content[0].text;
    const call = (id) =>
      JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name: "read_demo_preference" },
      }) + "\n";
    raw(call(3));
    assert.equal(replies.at(-1).result.isError, true);
    app.manage({ action: "allow", code, revision: app.view().revision });
    const revoke = () =>
      app.manage({ action: "revoke", revision: app.view().revision });
    if (order === "before") revoke();
    if (order === "failed-audit")
      store.append = () => {
        throw Error("Activity unavailable");
      };
    if (order === "lost-owner") fs.chmodSync(path.join(root, "running"), 0o644);
    const prior = replies.length;
    raw(call(4) + call(5));
    if (order === "after") {
      assert.equal(replies.length, prior + 2);
      assert.ok(
        replies
          .slice(prior)
          .every((r) => r.result.content[0].text === samples[0].preference),
      );
      revoke();
      raw(call(6));
    }
    if (order === "after" || order === "before") {
      assert.equal(replies.at(-1).result.isError, true);
      const history = app.view().history;
      assert.deepEqual(
        history.map((e) => e.type),
        order === "before"
          ? ["approved", "revoked", "preference-revoked", "preference-revoked"]
          : ["approved", "read", "read", "revoked", "preference-revoked"],
      );
      assert.equal(new Set(history.map((x) => x.permission)).size, 1);
      assert.equal(fatal, 0);
      app.close();
    } else {
      assert.equal(fatal, 1);
      assert.equal(socket.destroyed, true);
      assert.equal(replies.length, prior);
      assert.throws(() => app.view());
    }
    if (order !== "after")
      assert.ok(!JSON.stringify(replies).includes(samples[0].preference));
  });
}

test("negotiate newer versions, tolerate unsupported requests and completed cancellations without echoing parameters", () => {
  const { socket, replies, calls, send } = fixture(
    undefined,
    undefined,
    "2099-03-26",
  );
  assert.equal(replies[0].result.protocolVersion, "2025-11-25");
  for (const [id, method] of [
    [2, "resources/list"],
    [3, "prompts/list"],
  ]) {
    send(id, method, { secret: "never echo" });
    assert.deepEqual(replies.at(-1), {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: "Method not found" },
    });
  }
  send(undefined, "notifications/roots/list_changed");
  send(undefined, "notifications/cancelled", {
    requestId: 1,
    reason: "never echo",
  });
  assert.equal(replies.length, 4);
  send(4, "tools/call", { name: "read_demo_preference" });
  assert.deepEqual(calls, ["preference"]);
  assert.equal(socket.destroyed, undefined);
  send(4, "ping");
  assert.equal(socket.reason, "duplicate");
  assert.ok(!JSON.stringify(replies).includes("never echo"));
});
test("IDs and one-way notifications have independent budgets and fixed close reasons", () => {
  for (const notification of [true, false]) {
    const { socket, send } = fixture();
    for (let i = notification ? 1 : 2; i < 128; i++)
      send(
        notification ? undefined : i,
        notification ? "notifications/example" : "ping",
      );
    assert.equal(socket.destroyed, undefined);
    send(
      notification ? undefined : 128,
      notification ? "notifications/example" : "ping",
    );
    assert.equal(socket.reason, "limit");
  }
});
test("an unsupported request preserves consent, malformed input drops it without recording payloads", (t) => {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "cr-messages-")),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = openProfiles(path.join(dir, "profiles"), "create", samples);
  const app = new ProfileAccess(store, () => ({ wall: 20, elapsed: 20 }));
  const { send, replies, raw } = fixture(app);
  send(2, "tools/call", { name: "request_demo_access" });
  app.manage({
    action: "allow",
    revision: app.revision,
    code: replies.at(-1).result.content[0].text,
  });
  send(3, "resources/list");
  send(undefined, "notifications/cancelled", { requestId: 2 });
  send(4, "tools/call", { name: "read_demo_preference" });
  assert.equal(replies.at(-1).result.content[0].text, samples[0].preference);
  raw("bad-payload\n");
  const view = app.view();
  assert.equal(view.state, "locked");
  assert.equal(view.history.at(-1).reason, "frame");
  assert.ok(!JSON.stringify(view).includes("bad-payload"));
  app.close();
});
