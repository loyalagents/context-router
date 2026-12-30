import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { dashboardInputs } from "./dashboard-inputs.mjs";

export function compile(root) {
  for (const target of ["relay", "verify"]) {
    const output = path.join(root, target);
    execFileSync(
      "/usr/bin/clang",
      [
        "-std=c17",
        "-Wall",
        "-Wextra",
        "-Werror",
        "-O2",
        ...(target === "verify" ? ["-DVERIFY_PEER"] : []),
        path.join(import.meta.dirname, "peer.c"),
        "-o",
        output,
      ],
      {
        cwd: root,
        env: { LANG: "C", PATH: "/usr/bin:/bin", HOME: root, TMPDIR: root },
        timeout: 30000,
      },
    );
    fs.chmodSync(output, 0o500);
  }
}

const here = import.meta.dirname,
  repo = path.resolve(here, "../../../..");
const pin = "e4b5a3af0e05c75de2eae013904145f40fe7fc2a6e6f17510128bf45cca4e79b";
const hash = (file) =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");

// Private opt-in trial only. Never uses an existing installation or package
// staging tree. Copy only dependency-free backend leaves. No provider or credential service.
export function stage({ dashboard = false } = {}) {
  assert.equal(process.arch, "arm64");
  assert.equal(process.platform, "darwin");
  assert.equal(process.version, "v24.21.0");
  assert.equal(hash(process.execPath), pin);
  const root = fs.mkdtempSync("/private/tmp/cr-profiles-");
  const files = {};
  function copy(from, to, executable = false) {
    const target = path.join(root, to);
    const stat = fs.lstatSync(from);
    if (stat.isDirectory()) {
      fs.mkdirSync(target, { recursive: true, mode: 0o700 });
      for (const child of fs.readdirSync(from).sort()) {
        if (child !== "node_modules")
          copy(path.join(from, child), path.join(to, child));
      }
      return;
    }
    assert.ok(stat.isFile());
    fs.copyFileSync(
      from,
      target,
      fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE,
    );
    fs.chmodSync(target, executable ? 0o500 : 0o400);
    files[to] = hash(target);
    assert.equal(files[to], hash(from));
  }
  copy(process.execPath, "node", true);
  copy(path.join(repo, "scripts/hcp/profile-samples.mjs"), "samples.mjs");
  for (const name of [
    "main.mjs",
    ...(dashboard
      ? ["dashboard.mjs", "dashboard-access.mjs", "dashboard-inputs.mjs"]
      : []),
    "profile.html",
    "access.mjs",
    "history.mjs",
    "memory.mjs",
    "protocol.mjs",
    "supervision.mjs",
  ])
    copy(path.join(here, name), name);
  const backend = createRequire(path.join(repo, "apps/backend/package.json"));
  const ts = backend("typescript");
  // The source and staged builds use the same schema and permission rules.
  // Resolve their imports here so a staged run never searches the workspace.
  const bridge = path.join(here, "backend.mjs");
  let exports = fs.readFileSync(bridge, "utf8");
  for (const input of [
    "infrastructure/storage/sqlite/sqlite-schema.ts",
    "modules/permission-grant/grant-decision.ts",
  ]) {
    const name = path.basename(input);
    copy(path.join(repo, "apps/backend/src", input), name);
    const relative = "../../../backend/src/" + input;
    assert.ok(exports.includes(relative));
    exports = exports.replace(relative, "./" + name);
  }
  assert.ok(!exports.includes("../"));
  fs.writeFileSync(path.join(root, "backend.mjs"), exports, {
    mode: 0o400,
    flag: "wx",
  });
  files["backend.mjs"] = hash(path.join(root, "backend.mjs"));
  const parser = path.join(
    repo,
    "apps/backend/src/infrastructure/hcp-experiment/request-json.ts",
  );
  const { outputText } = ts.transpileModule(fs.readFileSync(parser, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2021,
      module: ts.ModuleKind.CommonJS,
    },
  });
  assert.ok(!outputText.includes("require("));
  fs.writeFileSync(path.join(root, "request.cjs"), outputText, {
    mode: 0o400,
    flag: "wx",
  });
  files["request.cjs"] = hash(path.join(root, "request.cjs"));
  const require = createRequire(import.meta.url);
  const browserPath = require("playwright").chromium.executablePath();
  const pw = require.resolve("playwright/package.json");
  const core = createRequire(pw).resolve("playwright-core/package.json");
  for (const src of [pw, core]) {
    const pkg = require(src);
    assert.equal(pkg.version, "1.63.0");
    copy(path.dirname(src), path.join("node_modules", pkg.name));
  }
  const browser = require(
    path.join(path.dirname(core), "browsers.json"),
  ).browsers.find((x) => x.name === "chromium");
  const c = hash(path.join(here, "peer.c"));
  compile(root);
  assert.equal(hash(path.join(here, "peer.c")), c);
  for (const f of ["verify", "relay"]) files[f] = hash(path.join(root, f));
  const receipt = {
    ...(dashboard
      ? { dashboard: { repo, digest: dashboardInputs(repo) } }
      : {}),
    schema: 1,
    files,
    browser: {
      path: fs.realpathSync(browserPath),
      version: browser.browserVersion,
      sha256: hash(browserPath),
    },
    source: {
      builder: hash(import.meta.filename),
      peer: c,
      parser: hash(parser),
      bridge: hash(bridge),
    },
  };
  const file = path.join(root, "receipt.json");
  fs.writeFileSync(file, JSON.stringify(receipt), { mode: 0o400, flag: "wx" });
  return { root, digest: hash(file) };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dashboard = process.argv[2] === "dashboard";
  assert.equal(process.argv.length, dashboard ? 3 : 2);
  console.log(JSON.stringify(stage({ dashboard })));
}
