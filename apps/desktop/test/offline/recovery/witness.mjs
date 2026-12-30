// Controlled peer only. No Claude, real data, DNS, or interface enumeration.
import { once } from "node:events";
import { connect, Socket } from "node:net";
import { createSocket } from "node:dgram";
import assert from "node:assert/strict";
const [mode, other, unix] = process.argv.slice(2);
const ip = "127.0.0.1";
assert.ok(["control", "recovery", "private"].includes(mode));
const blocked = (e) => e.code === "EPERM" || e.code === "EACCES";
async function tcp(destination) {
  const s = connect(destination);
  try {
    let reply = "";
    for await (const b of s) reply += b;
    assert.equal(reply, "ok");
  } finally {
    s.destroy();
  }
}
async function udp() {
  const s = createSocket("udp4");
  try {
    const response = once(s, "message");
    s.send("probe", 19443, ip, (e) => {
      if (e) s.emit("error", e);
    });
    assert.equal((await response)[0].toString(), "ok");
  } finally {
    s.close();
  }
}
for (const port of [19443, 19444, Number(other)]) {
  const attempt = tcp({ host: ip, port });
  if (mode === "private" || (mode === "recovery" && port === Number(other)))
    await assert.rejects(attempt, blocked);
  else await attempt;
}
for (const attempt of [
  () => tcp(unix),
  () => tcp({ host: "::1", port: 19443 }),
  udp,
]) {
  if (mode === "control") await attempt();
  else await assert.rejects(attempt(), blocked);
}
// The inherited channel still works with every new connection forbidden.
const pipe = new Socket({ fd: 3, readable: true, writable: true });
pipe.write("ready");
let frame = "";
for await (const b of pipe) {
  frame += b;
  assert.ok("ping".startsWith(frame));
  if (frame === "ping") pipe.write("pong");
}
assert.equal(frame, "ping");
if (mode === "private")
  await assert.rejects(tcp({ host: ip, port: 19443 }), blocked);
console.log("owner gone");
