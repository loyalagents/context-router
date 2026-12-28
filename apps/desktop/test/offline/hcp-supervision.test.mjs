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

const original = (file) =>
  fs.readFileSync(path.join(app, "runtime/hcp", file), "utf8");
const rehearsal = () =>
  fs.readFileSync(path.join(app, "test/fixtures/hcp-rehearsal.mjs"), "utf8");
function resetStage() {
  for (const f of ["controller.mjs", "instance.mjs", "host.mjs"])
    fs.writeFileSync(path.join(runtime, f), original(f));
  fs.writeFileSync(guest, rehearsal());
}
async function runStage(mode, root) {
  const child = spawn(exe, ["hcp-demo", mode, root], {
    env,
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 42000,
  });
  let log = "";
  child.stdout.on("data", (b) => {
    log += b;
  });
  const [code, signal] = await once(child, "close");
  assert.equal(signal, null);
  const markers = ["supervisor.active", "instance/running"].filter((x) =>
    fs.existsSync(path.join(root, x)),
  );
  return { log, code, markers };
}
test(
  "a busy provider port or unavailable prerequisite permits a verified retry only on clean reopen",
  { timeout: 90000 },
  async (t) => {
    resetStage();
    const root = "/private/tmp/cr-hcp-" + randomUUID();
    assert.equal((await runStage("create", root)).code, 0);
    const other = net.createServer((s) => s.destroy());
    await new Promise((r, j) =>
      other.once("error", j).listen(19443, "127.0.0.1", r),
    );
    try {
      const busy = await runStage("open", root);
      assert.deepEqual(busy.markers, []);
      assert.equal(busy.code, 2);
      assert.match(busy.log, /Provider port busy/);
      assert.doesNotMatch(busy.log, /Demo ready|Connected/);
    } finally {
      await new Promise((r) => other.close(r));
    }
    const file = path.join(runtime, "instance.mjs");
    try {
      fs.writeFileSync(
        file,
        original("instance.mjs").replace(
          "/opt/homebrew/Cellar/",
          top + "/unavailable/",
        ),
      );
      const missing = await runStage("open", root);
      assert.deepEqual(missing.markers, []);
      assert.equal(missing.code, 2);
      assert.match(missing.log, /Prerequisite unavailable/);
    } finally {
      resetStage();
    }
    const retry = await runStage("open", root);
    assert.equal(retry.code, 0);
    assert.match(retry.log, /Reopen · retained grant history/);
    const prior = path.join(root, "instance/running");
    fs.writeFileSync(prior, "prior", { mode: 0o600, flag: "wx" });
    const uncertain = await runStage("open", root);
    assert.notEqual(uncertain.code, 0);
    assert.equal(fs.readFileSync(prior, "utf8"), "prior");
    assert.equal(uncertain.markers.length, 2);
  },
);
for (const at of [
  "idle",
  "in-flight",
  "pending result",
  "cancel result",
  "wrong result",
]) {
  test(
    "ordinary chat remains inspectable after stop · " + at,
    { timeout: 55000 },
    async () => {
      resetStage();
      const root = "/private/tmp/cr-hcp-" + randomUUID();
      let fx = rehearsal();
      let prepare = "";
      if (at === "in-flight") {
        fx = fx
          .replace("const events = [", "if(sends===1)return; const events = [")
          .replace(
            "assert.equal(response.status, 200);",
            "if(response.status===502)return;assert.equal(response.status,200);",
          );
        prepare = "send(preference);await wait(()=>receipt().arrivals===1);";
      } else if (at.endsWith("result")) {
        // Finish the model reply, but queue CLI output until the owner sends TERM.
        fx = fx
          .replace(
            "process.stdout.write(",
            'process.once("SIGTERM",()=>{process.stdout.write(',
          )
          .replace(
            "        break;",
            '        process.exitCode=0;process.stdin.destroy();});fs.writeFileSync(path.join(process.cwd(),"queued"),"ready");break;',
          );
        if (at === "wrong result")
          fx = fx.replace("result: b.text", "result: 'unrelated text'");
        prepare =
          'send(preference);await wait((s,p)=>p==="result" && fs.readdirSync(' +
          JSON.stringify(root + "/instance") +
          ').some(x=>x.startsWith("guest-")&&fs.existsSync(path.join(' +
          JSON.stringify(root + "/instance") +
          ',x,"cwd/queued"))));';
      }
      const stop =
        at === "cancel result"
          ? "cancelChat();"
          : 'await navigate(route("grant"));await page.getByRole("button",{name:"Revoke grant"}).click();';
      fx = fx.replace(
        "  mode,\n  signIn,",
        "  mode,\n  cancelChat,\n  signIn,",
      );
      fx =
        fx.slice(0, fx.indexOf("  send(preference);")) +
        prepare +
        stop +
        'await wait(s=>s==="ended");await navigate(route("activity"));emit("receipt","Activity after stop");await shutdown();}';
      const c = original("controller.mjs").replace(
        "        prepare,",
        '        cancelChat:()=>command({generation,action:"cancel",text:""}), prepare,',
      );
      fs.writeFileSync(path.join(runtime, "controller.mjs"), c);
      fs.writeFileSync(guest, fx);
      const { code, markers, log } = await runStage("create", root);
      assert.match(log, /Connected. Type/);
      if (at === "wrong result") {
        assert.notEqual(code, 0);
        assert.equal(markers.length, 2);
        assert.doesNotMatch(log, /Activity after stop/);
      } else {
        assert.equal(code, 0);
        assert.equal(markers.length, 0);
        assert.match(log, /Activity after stop/);
      }
    },
  );
}

for (const at of ["ready", "reserve"])
  test(
    "host preflight prohibits authorization at " + at,
    { timeout: 30000 },
    async () => {
      resetStage();
      const root = "/private/tmp/cr-hcp-" + randomUUID();
      // Replace only the verifier in this disposable test build. Neither the
      // actual pinned executable nor unmanaged policy files are touched.
      const stageController = original("controller.mjs")
        .replace(/const requireHost = .*;/, "const requireHost = true;")
        .replace(
          'import { verifyPinnedHost } from "./host.mjs";',
          "let runs=0; function verifyPinnedHost(){ if(++runs >= " +
            (at === "ready" ? 1 : 2) +
            ")throw Error(); }",
        )
        .replace(
          "      subscription = test.canary;",
          '    throw Error("unexpected credential access");',
        );
      fs.writeFileSync(path.join(runtime, "controller.mjs"), stageController);
      const fx = rehearsal();
      fs.writeFileSync(
        guest,
        fx.slice(0, fx.indexOf("  await authorize();")) +
          (at === "reserve" ? "await authorize();" : "") +
          'await navigate(route("activity"));emit("receipt","Inspection still available");await shutdown();}',
      );
      const { code, markers, log } = await runStage("create", root);
      assert.equal(code, 0);
      assert.deepEqual(markers, []);
      assert.match(log, /Pinned Claude Code unavailable/);
      assert.match(log, /Inspection still available/);
      assert.doesNotMatch(log, /Checking the provider|Connected/);
    },
  );

test("the native HCP entry rejects the retired live switch before instance creation", () => {
  const root = "/private/tmp/cr-hcp-" + randomUUID();
  const result = spawnSync(
    exe,
    ["hcp-demo", "create", root, "--approved-live-trial"],
    {
      env,
      timeout: 8000,
      stdio: "ignore",
    },
  );
  assert.equal(result.status, 1);
  assert.equal(fs.existsSync(root), false);
});
test("headless AppKit review stays interruptible, rejects credential and host frames and wakes Quit", () => {
  const native = path.join(app, "native");
  const driver = path.join(top, "window");
  execFileSync(
    "/usr/bin/clang",
    [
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
      path.join(app, "test/fixtures/hcp-window.m"),
      ...["package", "process", "envelope"].map((n) =>
        path.join(native, n + ".m"),
      ),
      "-o",
      driver,
    ],
    { stdio: "pipe", timeout: 30000 },
  );
  execFileSync(driver, [], { env, stdio: "pipe", timeout: 8000, cwd: top });
});

for (const failure of ["integrity", "ownership"])
  test(
    "retry remains unsafe on " + failure + " loss",
    { timeout: 45000 },
    async () => {
      resetStage();
      const root = "/private/tmp/cr-hcp-" + randomUUID();
      assert.equal((await runStage("create", root)).code, 0);
      const instance = original("instance.mjs");
      const controller = original("controller.mjs");
      if (failure === "integrity") {
        fs.writeFileSync(
          path.join(runtime, "instance.mjs"),
          instance.replace("8c0bc1f74e9c6fb6", "badbc1f74e9c6fb6"),
        );
      } else {
        fs.writeFileSync(
          path.join(runtime, "instance.mjs"),
          instance.replace("/opt/homebrew/Cellar/", top + "/missing/"),
        );
        fs.writeFileSync(
          path.join(runtime, "controller.mjs"),
          controller.replace(
            'emit("retry", refusal);',
            'emit("retry",refusal);fs.renameSync(supervisor,supervisor+".old");fs.writeFileSync(supervisor,"replacement",{mode:0o600});',
          ),
        );
      }
      const result = await runStage("open", root);
      assert.equal(result.code, 1);
      assert.doesNotMatch(result.log, /before reopening/);
      assert.equal(result.markers.length, 2);
      if (failure === "ownership")
        assert.equal(
          fs.readFileSync(path.join(root, "supervisor.active"), "utf8"),
          "replacement",
        );
      else assert.doesNotMatch(result.log, /Prerequisite unavailable/);
    },
  );
