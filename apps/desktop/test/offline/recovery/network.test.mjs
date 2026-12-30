// Target Mac only. Run serially with both fixed ports free, outside any app run.
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createSocket } from "node:dgram";
import { mkdtempSync, readFileSync, rmdirSync } from "node:fs";
import path from "node:path";

const here = import.meta.dirname;
const ip = "127.0.0.1";
const read = (name) => readFileSync(path.join(here, name), "utf8");
test(
  "Mac recovery policy and isolated guest transport",
  { timeout: 30000 },
  async (t) => {
    assert.equal(process.platform, "darwin");
    const root = mkdtempSync("/private/tmp/cr-c8d-canary-");
    const unix = path.join(root, "private.sock");
    const received = [];
    const servers = [];
    t.after(async () => {
      await Promise.all(servers.map((s) => new Promise((r) => s.close(r))));
      rmdirSync(root);
    });
    // Require a successful canary round trip at every endpoint before testing denials.
    for (const port of [19443, 19444, 0, unix, "ipv6"]) {
      const server = createServer((socket) => {
        received.push(port);
        socket.end("ok");
      });
      if (port === "ipv6")
        server.listen({ host: "::1", port: 19443, ipv6Only: true });
      else if (port === unix) server.listen(unix);
      else server.listen(port, ip);
      await once(server, "listening");
      servers.push(server);
    }
    const udp = createSocket("udp4");
    udp.on("message", (_, r) => {
      received.push("udp");
      udp.send("ok", r.port, ip);
    });
    udp.bind(19443, ip);
    await once(udp, "listening");
    servers.push(udp);
    const run = async (mode, policy, expected) => {
      const args = [
        process.execPath,
        path.join(here, "witness.mjs"),
        mode,
        String(servers[2].address().port),
        unix,
      ];
      const child = spawn(
        ...(policy
          ? ["/usr/bin/sandbox-exec", ["-p", policy, ...args]]
          : [args[0], args.slice(1)]),
        {
          cwd: root,
          env: { PATH: "", HOME: root, TMPDIR: root, LANG: "C" },
          stdio: ["ignore", "pipe", "pipe", "pipe"],
          timeout: 7000,
          killSignal: "SIGKILL",
        },
      );
      const closed = once(child, "close");
      let log = "",
        errors = "";
      child.stdout.on("data", (b) => (log += b));
      child.stderr.on("data", (b) => (errors += b));
      const pipe = child.stdio[3];
      let reply = "";
      pipe.on("error", () => {});
      pipe.on("data", (b) => {
        reply += b;
        if (reply === "ready") pipe.write("ping");
        if (reply === "readypong") pipe.destroy(); // Loss of the only owner.
      });
      assert.deepEqual(
        await closed,
        [0, null],
        JSON.stringify({ mode, received, errors, log, reply }),
      );
      assert.equal(errors, "");
      assert.equal(reply, "readypong");
      assert.equal(log, "owner gone\n");
      assert.deepEqual(received.splice(0), expected);
    };
    await run("control", null, [19443, 19444, 0, unix, "ipv6", "udp"]);
    await run("recovery", read("recovery.sb"), [19443, 19444]);
    await run("private", read("private.sb"), []);
  },
);
