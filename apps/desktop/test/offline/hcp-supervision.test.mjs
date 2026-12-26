// Explicit target-Mac test. Requires the compiled provider and pinned browser.
// Exercise the native owner with a private development tree and controlled guest.
// Never start a trial executable, even on fixture failure.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import net from "node:net";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { once } from "node:events";
const app = path.resolve(import.meta.dirname, "../..");
const repo = path.resolve(app, "../..");
const top = fs.mkdtempSync("/private/tmp/cr-hcp-supervisor-check-");
const exe = path.join(top, "runner"),
  resources = path.join(top, "Contents/Resources");
const stage = path.join(resources, "desktop/hcp");
const runtime = path.join(stage, "apps/desktop/runtime/hcp");
const guest = path.join(stage, "apps/desktop/test/fixtures/hcp-rehearsal.mjs");
const copy = (from, to) => {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
};
const env = { PATH: "" };
before(() => {
  const stub = path.join(top, "driver.m");
  fs.writeFileSync(
    stub,
    '#import "hcp.h"\nint main(int argc,const char **argv){@autoreleasepool{@try{return CRRunHCP([[NSString stringWithUTF8String:argv[0]] stringByDeletingLastPathComponent],argc,argv);}@catch(NSException *e){return 1;}}}',
  );
  const native = path.join(app, "native");
  execFileSync("/usr/bin/clang", [
    "-Wall",
    "-Wextra",
    "-Werror",
    "-fobjc-arc",
    "-framework",
    "Foundation",
    "-framework",
    "Security",
    "-framework",
    "AppKit",
    "-I",
    native,
    stub,
    ...["hcp", "package", "process", "envelope"].map((name) =>
      path.join(native, name + ".m"),
    ),
    "-o",
    exe,
  ]);
  fs.mkdirSync(runtime, { recursive: true });
  fs.mkdirSync(path.join(resources, "bin"));
  fs.symlinkSync(process.execPath, path.join(resources, "bin/node"));
  fs.symlinkSync(
    path.join(app, "node_modules"),
    path.join(resources, "desktop/node_modules"),
  );
  fs.symlinkSync(
    path.join(repo, "apps/backend"),
    path.join(stage, "apps/backend"),
  );
  fs.writeFileSync(path.join(resources, "package-manifest.json"), "{}");
  fs.writeFileSync(path.join(stage, "profile.json"), '{"offline":true}');
  for (const rel of [
    "apps/web/hcp-source-browser.mjs",
    "scripts/local-migration/local-ui-browser.mjs",
    ...[
      "authorize-host",
      "model-relay",
      "trial-protocol",
      "mcp-observer",
      "host-boundary",
    ].map((n) => "scripts/hcp/" + n + ".mjs"),
  ])
    copy(path.join(repo, rel), path.join(stage, rel));
  for (const f of fs.readdirSync(path.join(app, "runtime/hcp")))
    copy(path.join(app, "runtime/hcp", f), path.join(runtime, f));
  fs.mkdirSync(path.dirname(guest), { recursive: true });
});
async function until(condition) {
  for (let i = 0; i < 300; i++) {
    if (await condition()) return;
    await pause(100);
  }
  assert.fail("Timed out waiting for owned process");
}
function gone(pid) {
  assert.ok(Number.isInteger(pid) && pid > 1);
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return e.code === "ESRCH";
  }
}
function listenerStopped() {
  return new Promise((resolve) => {
    const socket = net.connect(19443, "127.0.0.1");
    socket.on("connect", () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("error", (e) => resolve(e.code === "ECONNREFUSED"));
  });
}
for (const [scenario, clean] of [
  ["handled", true],
  ["unannounced", false],
  ["other-code", false],
  ["partial", false],
  ["spontaneous", false],
  ["second-spontaneous", false],
  ["controlled-journey", true],
  ["pinned-prepare", true],
  ["pinned-late-post", false],
]) {
  test(
    "owned TERM and relay lifetime · " + scenario,
    { timeout: 60000 },
    async (t) => {
      const root = "/private/tmp/cr-hcp-" + randomUUID();
      copy(
        path.join(app, "runtime/hcp/controller.mjs"),
        path.join(runtime, "controller.mjs"),
      );
      // Simulate the pinned process's TERM handler, without running the binary.
      const fixture = fs.readFileSync(
        path.join(app, "test/fixtures/hcp-rehearsal.mjs"),
        "utf8",
      );
      // Use the real pinned controller policy with a controlled peer that
      // never asks a question. Record only launch and refusal counts.
      const pinned = scenario.startsWith("pinned-");
      const record = path.join(top, scenario + ".events");
      const trap = [
        pinned ? "fs.appendFileSync(" + JSON.stringify(record) + ',"L");' : "",
        'process.once("SIGTERM", async () => {',
        "  await new Promise(resolve => setTimeout(resolve, 100));",
        ...(scenario === "pinned-prepare"
          ? []
          : [
              '  const r = await post(relay + "/v1/messages", {}, {});',
              "  if (r.status !== 502) process.exit(5);",
              pinned
                ? "  fs.appendFileSync(" + JSON.stringify(record) + ',"R");'
                : "",
            ]),
        scenario === "partial" ? '  fs.writeSync(1,"unfinished");' : "",
        "  process.exit(" + (scenario === "other-code" ? 1 : 143) + ");",
        "});",
      ].join("\n");
      const first = JSON.stringify(path.join(top, "first-term-host"));
      const behavior =
        scenario === "second-spontaneous"
          ? "if (fs.existsSync(" +
            first +
            ")) setTimeout(()=>process.exit(143),200); else fs.writeFileSync(" +
            first +
            ',"first");'
          : "";
      fs.writeFileSync(
        guest,
        "export const pinned = " +
          pinned +
          ";\n" +
          "export const handlesTerm = " +
          (scenario !== "unannounced") +
          ";\n" +
          fixture
            .replace(
              "const messages = [];",
              trap + "\n" + behavior + "\nconst messages = [];",
            )
            .replace(
              "send(preference);",
              pinned
                ? 'await prepare();await wait(s=>s==="prepared");await shutdown();return;'
                : scenario === "controlled-journey"
                  ? "send(preference);"
                  : scenario === "second-spontaneous"
                    ? 'await prepare();await wait(s=>s==="prepared");await wait(s=>s==="ended");await shutdown();return;'
                    : scenario === "spontaneous"
                      ? 'await wait(s=>s==="ended");await shutdown();return;'
                      : "await shutdown();return;",
            )
            .replace(
              "assert.equal(listing.result.tools.length, 2);",
              scenario === "spontaneous"
                ? "setTimeout(()=>process.exit(143),150);"
                : "assert.equal(listing.result.tools.length, 2);",
            ),
      );
      const child = spawn(exe, ["hcp-demo", "create", root], {
        env,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const end = once(child, "close");
      t.after(() => {
        if (child.exitCode === null && child.signalCode === null)
          child.kill("SIGTERM");
      });
      let log = "";
      child.stdout.on("data", (b) => {
        log += b;
      });
      const [code] = await end;
      assert.match(log, /Connected. Type a synthetic question/);
      if (pinned) {
        assert.equal(fs.readFileSync(record, "utf8"), clean ? "LL" : "LR");
        assert.equal(log.includes("Clean host ready"), clean);
      }
      if (scenario === "second-spontaneous")
        assert.match(log, /Clean host ready/);
      if (scenario === "controlled-journey")
        assert.match(log, /Offline sequence complete/);
      assert.equal(code === 0, clean);
      assert.equal(fs.existsSync(path.join(root, "supervisor.active")), !clean);
      await until(listenerStopped);
    },
  );
}

for (const scenario of [
  "owner",
  "controller",
  "host",
  "replacement",
  "ca",
  "trailing",
  "blocked",
  "retained",
  "duplicate",
]) {
  test(
    "uncertain shutdown retains the instance · " + scenario,
    { timeout: 80000 },
    async (t) => {
      const root = "/private/tmp/cr-hcp-" + randomUUID(),
        report = path.join(top, scenario);
      const controller = path.join(runtime, "controller.mjs");
      fs.writeFileSync(
        controller,
        fs
          .readFileSync(path.join(app, "runtime/hcp/controller.mjs"), "utf8")
          .replace(
            'state = "ready";',
            "fs.writeFileSync(" +
              JSON.stringify(report + ".browser") +
              ',String(browser.browserPid));state = "ready";',
          ),
      );
      let source = fs.readFileSync(
        path.join(app, "test/fixtures/hcp-rehearsal.mjs"),
        "utf8",
      );
      source = source.replace(
        "const messages = [];",
        "fs.writeFileSync(" +
          JSON.stringify(report + ".pid") +
          ",String(process.pid)); const messages = [];",
      );
      if (scenario === "retained") {
        const code = fs.readFileSync(controller, "utf8");
        fs.writeFileSync(
          controller,
          code.replace(
            "        prepare,",
            '        prepare:()=>command({generation,action:"prepare",text:""}),',
          ),
        );
        source = source
          .replace(
            "const messages = [];",
            'fs.writeFileSync("../profile/retained",canary);const messages = [];',
          )
          .replace(
            "send(preference);",
            "await prepare();await wait(s=>s==='ended');await shutdown();return;",
          );
      } else if (scenario === "duplicate")
        source = source
          .replace(
            "messages.push(JSON.parse(line).message);",
            'messages.push(JSON.parse(line).message);if(messages[0].content===CHECK)process.on("SIGTERM",()=>{});',
          )
          .replace(
            "if (tool.status === 401) return;",
            'if(tool.status===401){await mcp("tools/call",{name:"hcp_queryContext",arguments:b.input});return;}',
          );
      else
        source = source.replace(
          "send(preference);",
          "fs.writeFileSync(" +
            JSON.stringify(report) +
            ",String(process.pid));await new Promise(()=>{});",
        );
      if (scenario === "trailing")
        source = source.replace(
          "const messages = [];",
          'process.on("SIGTERM",()=>{fs.writeSync(1,"partial");process.exit(0)});const messages = [];',
        );
      if (scenario === "blocked")
        source = source.replace(
          "const messages = [];",
          'process.on("SIGTERM",()=>{});const messages = [];',
        );
      fs.writeFileSync(guest, source);
      const child = spawn(exe, ["hcp-demo", "create", root], {
        env,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const end = once(child, "close");
      let printed = "";
      child.stdout.on("data", (c) => {
        printed += c;
      });
      t.after(() => {
        if (child.exitCode === null && child.signalCode === null)
          child.kill("SIGTERM");
      });
      if (scenario === "retained") {
        const [code] = await end;
        assert.ok(code);
        assert.match(printed, /Closing the conversation/);
        assert.doesNotMatch(printed, /Clean host ready/);
      } else if (scenario === "duplicate") {
        const [code] = await end;
        // A duplicate reaching the provider must invalidate the positive receipt.
        if (!code) assert.fail("Duplicate qualified");
        assert.doesNotMatch(
          printed,
          /Fresh preference request denied|Offline sequence complete/,
        );
        assert.match(printed, /Checking access/);
      } else {
        await until(
          () => fs.existsSync(report) && fs.existsSync(report + ".pid"),
        );
        const pid = Number(fs.readFileSync(report)),
          host = Number(fs.readFileSync(report + ".pid")),
          browser = Number(fs.readFileSync(report + ".browser"));
        assert.ok(
          pid > 1 && host > 1 && pid !== host && child.exitCode === null,
        );
        if (scenario === "owner") child.kill("SIGKILL");
        if (scenario === "controller") process.kill(pid, "SIGKILL");
        if (scenario === "host") process.kill(host, "SIGKILL");
        if (scenario === "replacement")
          fs.renameSync(
            path.join(root, "supervisor.active"),
            path.join(root, "displaced"),
          );
        if (scenario === "ca")
          fs.renameSync(
            path.join(root, "instance/provider/tls/ca.pem"),
            path.join(root, "displaced"),
          );
        if (["trailing", "blocked"].includes(scenario)) child.kill("SIGTERM");
        const [code, signal] = await end;
        assert.ok(signal || code !== 0);
        await until(() => [pid, host, browser].every(gone));
      }
      await until(listenerStopped);
      assert.ok(
        fs.existsSync(
          path.join(
            root,
            scenario === "replacement" ? "displaced" : "supervisor.active",
          ),
        ),
      );
      assert.equal(
        spawnSync(exe, ["hcp-demo", "open", root], { env, timeout: 5000 })
          .status,
        1,
      );
      t.diagnostic("Retained isolated failure evidence at " + root);
    },
  );
}

test(
  "Quit overtakes a queued reservation and launch without spawning a guest",
  { timeout: 15000 },
  async (t) => {
    const root = "/private/tmp/cr-hcp-" + randomUUID();
    fs.writeFileSync(
      path.join(runtime, "controller.mjs"),
      [
        'import {createInterface} from "node:readline";',
        "const generation=process.argv[4];",
        'const send=(kind,extra={})=>process.stdout.write(JSON.stringify({kind,generation,message:kind,...extra})+"\\n");',
        'send("ready");',
        "for await(const line of createInterface({input:process.stdin})){",
        " const v=JSON.parse(line);",
        ' if(v.action==="quit"){send("reserved");send("launch",{index:0,expires:Date.now()+1000,config:{}});}',
        ' else if(v.action==="suppressed"&&v.text==="0"){send("drained");break;}',
        " else throw Error();",
        "}",
        "process.stdin.destroy();",
      ].join("\n"),
    );
    const child = spawn(exe, ["hcp-demo", "create", root], {
      env,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const end = once(child, "close");
    t.after(() => {
      if (child.exitCode === null && child.signalCode === null)
        child.kill("SIGTERM");
    });
    await once(child.stdout, "data");
    child.kill("SIGTERM");
    assert.equal((await end)[0], 0);
    assert.equal(fs.existsSync(path.join(root, "supervisor.active")), false);
  },
);
