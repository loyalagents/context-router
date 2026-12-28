import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { compile } from "../../src/profiles/build.mjs";

test(
  "Mac relay accepts only the installed pair and confines its stdio path",
  { timeout: 30000 },
  async (t) => {
    const root = fs.mkdtempSync("/private/tmp/cr-peer-");
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.copyFileSync(
      process.execPath,
      root + "/node",
      fs.constants.COPYFILE_FICLONE,
    );
    fs.chmodSync(root + "/node", 0o500);
    compile(root);
    const path = root + "/endpoint";
    const server = net.createServer();
    t.after(() => server.close());
    server.listen(path);
    await once(server, "listening");
    const connection = once(server, "connection");
    const wrong = spawn(root + "/relay", [], { env: {}, cwd: root });
    const exited = once(wrong, "exit");
    const [peer] = await connection;
    assert.throws(() =>
      execFileSync(root + "/verify", [], {
        stdio: ["pipe", "pipe", "ignore"],
        env: {},
      }),
    );
    assert.notEqual(
      (await exited)[0],
      0,
      "relay trusted an unrelated socket owner",
    );
    peer.destroy();
    server.close();
    await once(server, "close");
    // A separate node at the exact private path owns the test endpoint.
    const child = spawn(
      root + "/node",
      [
        "--input-type=module",
        "-e",
        "import net from 'node:net';import{spawn}from'node:child_process';" +
          "const s=net.createServer(c=>{spawn('./verify',[],{stdio:[c,'ignore','ignore'],env:{}}).on('exit',k=>k===0?c.pipe(c):c.destroy())});" +
          "s.listen('endpoint',()=>console.log('ready'));",
      ],
      { cwd: root, env: {}, stdio: ["ignore", "pipe", "inherit"] },
    );
    t.after(() => child.kill());
    await once(child.stdout, "data");
    const bad = net.createConnection(path);
    bad.on("error", () => {});
    bad.write("forbidden");
    bad.on("data", () => assert.fail("unverified peer accepted"));
    await once(bad, "close").catch(() => {});
    // The helper must reject a pre-opened IP socket in either direction
    // even when sandboxing would have forbidden creating a new connection.
    const tcp = net.createServer();
    tcp.listen(0, "127.0.0.1");
    await once(tcp, "listening");
    const incoming = once(tcp, "connection");
    const client = net.createConnection(tcp.address().port, "127.0.0.1");
    const [ip] = await incoming;
    try {
      for (const wires of [
        [ip, "pipe", "ignore"],
        ["pipe", ip, "ignore"],
      ]) {
        const rejected = spawn(root + "/relay", [], {
          env: {},
          cwd: root,
          stdio: wires,
          timeout: 2000,
        });
        const [status] = await once(rejected, "exit");
        assert.ok(
          Number.isInteger(status) && status > 0,
          "network stdio was accepted",
        );
      }
    } finally {
      ip.destroy();
      client.destroy();
      tcp.close();
    }
    const relay = spawn(root + "/relay", [], { cwd: root, env: {} });
    const stop = once(relay, "exit");
    t.after(() => relay.kill());
    const message = Promise.race([
      once(relay.stdout, "data"),
      stop.then((code) => {
        throw Error("relay exited " + code);
      }),
    ]);
    relay.stdin.write("synthetic check\n");
    assert.equal((await message)[0].toString(), "synthetic check\n");
    relay.stdin.end();
    assert.equal((await stop)[0], 0);
  },
);
