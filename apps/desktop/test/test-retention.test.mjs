import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { runScenarios } from "./offline/recovery/fresh.mjs";
import { trackTestRun } from "./test-retention.mjs";

// Exercise both modes independently of the caller's replay preference.
const initialKeep = process.env.CR_KEEP_TEST_ARTIFACTS;
delete process.env.CR_KEEP_TEST_ARTIFACTS;
test.after(() => {
  if (initialKeep !== undefined)
    process.env.CR_KEEP_TEST_ARTIFACTS = initialKeep;
});

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
function fixture(t, kind = "profile") {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "cr-retention-")),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = (s) => path.join(dir, s);
  const run = trackTestRun(dir, kind);
  function put(name, data) {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), data);
  }
  put("receipt.json", "keep");
  const file = (name) => ({ path: name, kind: "file", sha256: digest("test") });
  const files =
    kind === "profile"
      ? [file("node"), file("node_modules/a/test.js")]
      : [file("Contents/bin")];
  if (kind === "profile") {
    for (const { path: name } of files) put(name, "test");
    put("profiles/registry.json", "preserved");
    run.pin("node");
    run.pin("node_modules");
  } else if (kind === "installed") {
    put("Context Router.app/Contents/bin", "test");
    run.pin("Context Router.app", "previous.app");
    fs.renameSync(at("Context Router.app"), at("previous.app"));
    put("Context Router.app/Contents/bin", "test");
    run.pin("Context Router.app");
  } else {
    put("HCP Recovery Test.app/Contents/bin", "test");
    run.pin("HCP Recovery Test.app");
  }
  const finish = (checkStopped = () => {}) => run.finish(files, checkStopped);
  return { at, put, run, finish, files };
}

test("a successful offline run discards only verified runtime copies", (t) => {
  const { finish, at } = fixture(t);
  finish();
  for (const name of ["node", "node_modules"])
    assert.ok(!fs.existsSync(at(name)));
  assert.equal(fs.readFileSync(at("receipt.json"), "utf8"), "keep");
  assert.equal(
    fs.readFileSync(at("profiles/registry.json"), "utf8"),
    "preserved",
  );
  assert.equal(
    JSON.parse(fs.readFileSync(at("retention.json"))).status,
    "compact",
  );
  assert.throws(() => finish());
});

test("a failed journey and an explicit keep leave runnable copies", (t) => {
  const a = fixture(t);
  assert.throws(
    () =>
      a.finish(() => {
        throw Error("unsettled");
      }),
    /unsettled/,
  );
  assert.ok(fs.existsSync(a.at("node")));
  const old = process.env.CR_KEEP_TEST_ARTIFACTS;
  try {
    process.env.CR_KEEP_TEST_ARTIFACTS = "1";
    const b = fixture(t);
    b.finish();
    assert.ok(fs.existsSync(b.at("node_modules/a/test.js")));
    assert.equal(
      JSON.parse(fs.readFileSync(b.at("retention.json"))).status,
      "kept",
    );
  } finally {
    if (old === undefined) delete process.env.CR_KEEP_TEST_ARTIFACTS;
    else process.env.CR_KEEP_TEST_ARTIFACTS = old;
  }
});

for (const attack of [
  "bytes",
  "extra",
  "symlink",
  "hardlink",
  "missing",
  "replacement",
]) {
  test("refuses " + attack + " before removing either target", (t) => {
    const { at, put, finish } = fixture(t);
    const file = at("node_modules/a/test.js");
    if (attack === "bytes") put("node_modules/a/test.js", "changed");
    if (attack === "extra") put("node_modules/notes.txt", "mine");
    if (attack === "symlink") {
      fs.unlinkSync(file);
      fs.symlinkSync(at("receipt.json"), file);
    }
    if (attack === "hardlink") fs.linkSync(file, at("alias"));
    if (attack === "missing") fs.unlinkSync(file);
    if (attack === "replacement") {
      fs.renameSync(at("node_modules"), at("original"));
      put("node_modules/a/test.js", "test");
    }
    assert.throws(() => finish());
    assert.ok(fs.existsSync(at("node")));
    assert.ok(fs.existsSync(at("node_modules")));
    assert.equal(fs.readFileSync(at("receipt.json"), "utf8"), "keep");
  });
}

test("refuses a changed run directory and a swap at the last stop check", (t) => {
  const a = fixture(t);
  const moved = a.at("../" + path.basename(a.at("")) + "-saved");
  fs.renameSync(a.at(""), moved);
  try {
    fs.mkdirSync(a.at(""), { mode: 0o700 });
    assert.throws(() => a.finish());
    assert.deepEqual(fs.readdirSync(a.at("")), []);
  } finally {
    fs.rmdirSync(a.at(""));
    fs.renameSync(moved, a.at(""));
  }
  const b = fixture(t);
  let checks = 0;
  assert.throws(() =>
    b.finish(() => {
      if (++checks === 2) {
        fs.renameSync(b.at("node_modules"), b.at("saved"));
        fs.symlinkSync(b.at("profiles"), b.at("node_modules"));
      }
    }),
  );
  assert.equal(checks, 2);
  assert.ok(fs.existsSync(b.at("node")));
  assert.ok(fs.existsSync(b.at("profiles/registry.json")));
});

test("replacement preserves both app copies if either mismatches", (t) => {
  const { at, put, finish, run } = fixture(t, "installed");
  assert.throws(() => run.pin("../somewhere"));
  put("Context Router.app/Contents/bin", "changed");
  assert.throws(() => finish());
  assert.ok(fs.existsSync(at("previous.app/Contents/bin")));
  const good = fixture(t, "installed");
  good.finish();
  assert.ok(!fs.existsSync(good.at("previous.app")));
  assert.ok(!fs.existsSync(good.at("Context Router.app")));
});

test("only a recorded internal bundle symlink may be removed", (t) => {
  for (const target of ["bin", "../../receipt.json"]) {
    const { files, at, finish } = fixture(t, "recovery");
    fs.symlinkSync(target, at("HCP Recovery Test.app/Contents/link"));
    files.push({ path: "Contents/link", kind: "symlink", target });
    if (target === "bin") finish();
    else assert.throws(() => finish());
    assert.ok(fs.existsSync(at("receipt.json")));
  }
});

test("refuses changed metadata and a previous retention record", (t) => {
  for (const attack of ["size", "executable", "dangling"]) {
    const { at, finish, files } = fixture(t, "recovery");
    if (attack === "dangling") fs.symlinkSync("absent", at("retention.json"));
    else files[0][attack] = attack === "size" ? 7 : true;
    assert.throws(() => finish());
    assert.ok(fs.existsSync(at("HCP Recovery Test.app/Contents/bin")));
  }
});

test("reports partial I/O failure separately from the test receipt", (t) => {
  const { at, finish } = fixture(t);
  const unlink = fs.unlinkSync;
  const stub = t.mock.method(fs, "unlinkSync", (file) => {
    if (file.endsWith("/test.js")) throw Error("I/O failure");
    unlink(file);
  });
  try {
    assert.throws(() => finish(), /I\/O failure/);
  } finally {
    stub.mock.restore();
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(at("retention-failure.json"))), {
    version: 1,
    status: "incomplete",
    removed: ["node"],
  });
  assert.ok(fs.existsSync(at("node_modules/a/test.js")));
});

test("a mistyped keep flag cannot authorize cleanup", (t) => {
  const saved = process.env.CR_KEEP_TEST_ARTIFACTS;
  try {
    process.env.CR_KEEP_TEST_ARTIFACTS = "yes";
    assert.throws(() => fixture(t));
  } finally {
    if (saved === undefined) delete process.env.CR_KEEP_TEST_ARTIFACTS;
    else process.env.CR_KEEP_TEST_ARTIFACTS = saved;
  }
});

function staging(t, duplicate = false) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "cr-retention-")),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const at = (s) => path.join(root, s);
  const run = trackTestRun(root, "staging");
  fs.writeFileSync(at("source"), "source");
  for (const pkg of ["web", "desktop"]) {
    const name = pkg + "/node_modules";
    fs.mkdirSync(at(name), { recursive: true });
    const file = at(name + "/test");
    if (duplicate || pkg === "web") fs.linkSync(at("source"), file);
    else fs.writeFileSync(file, "desktop");
    run.pin(name);
  }
  return { at, run };
}

test("staging unlinks only its local name for a workspace hardlink", (t) => {
  const { at, run } = staging(t);
  run.finish([], () => {});
  assert.equal(fs.readFileSync(at("source"), "utf8"), "source");
  assert.ok(!fs.existsSync(at("web/node_modules")));
  assert.ok(!fs.existsSync(at("desktop/node_modules")));
});

for (const issue of ["shared inode", "added", "parent swap", "modified"]) {
  test("staging preserves both deployments on " + issue, (t) => {
    const { at, run } = staging(t, issue === "shared inode");
    if (issue === "added")
      fs.writeFileSync(at("desktop/node_modules/extra"), "");
    if (issue === "modified")
      fs.writeFileSync(at("desktop/node_modules/test"), "changed");
    if (issue === "parent swap") {
      fs.renameSync(at("web"), at("saved"));
      fs.mkdirSync(at("web"));
      fs.renameSync(at("saved/node_modules"), at("web/node_modules"));
    }
    assert.throws(() => run.finish([], () => {}));
    assert.ok(fs.existsSync(at("web/node_modules/test")));
    assert.ok(fs.existsSync(at("desktop/node_modules/test")));
  });
}

for (const mode of ["successful", "second failed", "early exit", "keep"]) {
  test("offline batch with " + mode + " scenarios", (t) => {
    const saved = process.env.CR_KEEP_TEST_ARTIFACTS;
    if (mode === "keep") process.env.CR_KEEP_TEST_ARTIFACTS = "1";
    try {
      const { at, run } = staging(t);
      const launch = (scenario) => {
        if (scenario === "loss" && mode === "second failed")
          throw Error("failed");
        if (scenario === "loss" && mode === "early exit") return;
        const dir = fs.mkdtempSync(at("rehearsal-"));
        const write = (name, obj) => {
          const value = JSON.stringify(obj);
          fs.writeFileSync(path.join(dir, name), value);
          return digest(value);
        };
        const evidence = {
          source: write("inputs.json", { scenario }),
          manifest: write("package-manifest.json", {}),
          sealed: write("sealed.json", []),
        };
        write("result.json", {
          evidence,
          results: scenario === "loss" ? [1, 2, 3] : [1, 2],
        });
        write("retention.json", {
          version: 1,
          status: mode === "keep" ? "kept" : "compact",
          removed: mode === "keep" ? [] : ["HCP Recovery Test.app"],
        });
      };
      const start = () => runScenarios(at(""), run, ["review", "loss"], launch);
      if (["second failed", "early exit"].includes(mode)) assert.throws(start);
      else start();
      for (const pkg of ["web", "desktop"]) {
        assert.equal(
          fs.existsSync(at(pkg + "/node_modules")),
          mode !== "successful",
        );
      }
    } finally {
      if (saved === undefined) delete process.env.CR_KEEP_TEST_ARTIFACTS;
      else process.env.CR_KEEP_TEST_ARTIFACTS = saved;
    }
  });
}
