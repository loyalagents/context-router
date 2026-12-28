import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  assertProfileExit,
  assertProfileStopped,
  checkSession,
} from "./offline/profile-run.mjs";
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
    fs.mkdirSync(path.dirname(at(name)), { recursive: true, mode: 0o700 });
    fs.writeFileSync(at(name), data, { mode: 0o600 });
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
  assert.deepEqual(JSON.parse(fs.readFileSync(at("retention-started.json"))), {
    version: 1,
    status: "started",
    targets: ["node", "node_modules"],
  });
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
    assert.ok(!fs.existsSync(b.at("retention-started.json")));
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

test("a staged profile needs the last assertion and a normal exit", () => {
  const exit = (status, proof) => ({
    status,
    output: [null, null, null, Buffer.from(proof)],
  });
  const digest = "receipt";
  assertProfileExit(exit(0, digest), digest);
  for (const child of [
    exit(0, ""),
    exit(0, "other"),
    exit(null, digest),
    exit(1, digest),
  ])
    assert.throws(() => assertProfileExit(child, digest));
  assert.throws(
    () => assertProfileExit({ error: Error("timeout") }, digest),
    /timeout/,
  );
});

test("dangling profile ownership or endpoint markers prevent removal", (t) => {
  for (const name of ["endpoint", "profiles/running", "profiles/.next-owner"]) {
    const { at, finish } = fixture(t);
    fs.symlinkSync("absent", at(name));
    assert.throws(() => finish(() => assertProfileStopped(at(""))));
    assert.ok(fs.existsSync(at("node")));
  }
});

test("an expected negative outcome still needs a closed page and browser", async () => {
  for (const state of ["closed", "page open", "browser connected"]) {
    const session = {
      stop: async () => false,
      page: {
        isClosed: () => state !== "page open",
        context: () => ({
          browser: () => ({ isConnected: () => state === "browser connected" }),
        }),
      },
    };
    const run = checkSession(session, new Set(), false, async () => {});
    if (state === "closed") await run;
    else await assert.rejects(run);
  }
});

test("a page error survives failed shutdown and every SDK client is closed", async () => {
  const pageError = Error("page crashed");
  const closeError = Error("transport failed");
  let closed = false;
  const clients = new Set([
    {
      close() {
        throw closeError;
      },
    },
    {
      async close() {
        closed = true;
      },
    },
  ]);
  await assert.rejects(
    checkSession({ stop: async () => false }, clients, true, async () => {
      throw pageError;
    }),
    (error) => {
      assert.ok(error instanceof AggregateError);
      assert.equal(error.cause, pageError);
      assert.equal(error.errors[0], pageError);
      assert.match(error.errors[1].message, /shutdown/);
      assert.equal(error.errors[2], closeError);
      return true;
    },
  );
  assert.equal(closed, true);
  assert.equal(clients.size, 0);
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
  let swapped = false;
  assert.throws(() =>
    b.finish(() => {
      if (fs.existsSync(b.at("retention-started.json"))) {
        swapped = true;
        fs.renameSync(b.at("node_modules"), b.at("saved"));
        fs.symlinkSync(b.at("profiles"), b.at("node_modules"));
      }
    }),
  );
  assert.ok(swapped);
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

test("a process killed after its first unlink leaves a durable warning", (t) => {
  const { at, files } = fixture(t);
  const module = new URL("./test-retention.mjs", import.meta.url);
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import fs from "node:fs";
     import { trackTestRun } from ${JSON.stringify(module.href)};
     const run = trackTestRun(process.cwd(), "profile");
     run.pin("node");
     run.pin("node_modules");
     const unlink = fs.unlinkSync;
     fs.unlinkSync = (file) => {
       unlink(file);
       process.kill(process.pid, "SIGKILL");
     };
     run.finish(${JSON.stringify(files)}, () => {});`,
    ],
    { cwd: at("") },
  );
  assert.equal(result.signal, "SIGKILL", result.stderr?.toString());
  assert.ok(!fs.existsSync(at("node")));
  assert.ok(fs.existsSync(at("node_modules/a/test.js")));
  assert.equal(
    JSON.parse(fs.readFileSync(at("retention-started.json"))).status,
    "started",
  );
  for (const file of ["retention.json", "retention-failure.json"])
    assert.ok(!fs.existsSync(at(file)));
});

test("neither mode resumes or overwrites a previous attempt", (t) => {
  for (const keep of [false, true]) {
    if (keep) process.env.CR_KEEP_TEST_ARTIFACTS = "1";
    try {
      for (const file of [
        "retention-started.json",
        "retention.json",
        "retention-failure.json",
      ]) {
        const { at, put, finish } = fixture(t);
        put(file, "previous");
        assert.throws(() => finish());
        assert.equal(fs.readFileSync(at(file), "utf8"), "previous");
        assert.ok(fs.existsSync(at("node")));
        if (file !== "retention.json")
          assert.ok(!fs.existsSync(at("retention.json")));
      }
    } finally {
      delete process.env.CR_KEEP_TEST_ARTIFACTS;
    }
  }
});

test("shutdown is rechecked after recording intent, before unlinking", (t) => {
  const { at, finish } = fixture(t);
  assert.throws(
    () =>
      finish(() => {
        if (fs.existsSync(at("retention-started.json")))
          throw Error("reopened");
      }),
    /reopened/,
  );
  assert.ok(fs.existsSync(at("node")));
});

test("a change during the start record flush preserves both targets", (t) => {
  const { at, put, finish } = fixture(t);
  assert.throws(() =>
    finish(() => {
      if (fs.existsSync(at("retention-started.json")))
        put("node_modules/a/test.js", "changed");
    }),
  );
  assert.ok(fs.existsSync(at("node")));
  assert.equal(
    fs.readFileSync(at("node_modules/a/test.js"), "utf8"),
    "changed",
  );
});

test("a second failure recording the incident preserves the original error", (t) => {
  const { at, put, finish } = fixture(t);
  put("retention-failure.json", "previous");
  const primary = Error("unsettled");
  assert.throws(
    () =>
      finish(() => {
        throw primary;
      }),
    (error) => {
      assert.ok(error instanceof AggregateError);
      assert.equal(error.cause, primary);
      assert.equal(error.errors[0], primary);
      assert.equal(error.errors[1].code, "EEXIST");
      return true;
    },
  );
  assert.equal(
    fs.readFileSync(at("retention-failure.json"), "utf8"),
    "previous",
  );
  assert.ok(fs.existsSync(at("node")));
});

test("a failed record sync prevents all removal", (t) => {
  const { at, finish } = fixture(t);
  const stub = t.mock.method(fs, "fsyncSync", () => {
    throw Error("sync failed");
  });
  try {
    assert.throws(
      () => finish(),
      (error) => error.cause?.message === "sync failed",
    );
  } finally {
    stub.mock.restore();
  }
  assert.ok(fs.existsSync(at("node")));
  assert.ok(fs.existsSync(at("node_modules/a/test.js")));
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
  fs.writeFileSync(at("source"), "source", { mode: 0o600 });
  for (const pkg of ["web", "desktop"]) {
    const name = pkg + "/node_modules";
    fs.mkdirSync(at(name), { recursive: true, mode: 0o700 });
    const file = at(name + "/test");
    if (duplicate || pkg === "web") fs.linkSync(at("source"), file);
    else fs.writeFileSync(file, "desktop", { mode: 0o600 });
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
      fs.writeFileSync(at("desktop/node_modules/extra"), "", { mode: 0o600 });
    if (issue === "modified")
      fs.writeFileSync(at("desktop/node_modules/test"), "changed", {
        mode: 0o600,
      });
    if (issue === "parent swap") {
      fs.renameSync(at("web"), at("saved"));
      fs.mkdirSync(at("web"), { mode: 0o700 });
      fs.renameSync(at("saved/node_modules"), at("web/node_modules"));
    }
    assert.throws(() => run.finish([], () => {}));
    assert.ok(fs.existsSync(at("web/node_modules/test")));
    assert.ok(fs.existsSync(at("desktop/node_modules/test")));
  });
}

for (const mode of [
  "successful",
  "second failed",
  "early exit",
  "missing start",
  "failure record",
  "keep",
]) {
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
          fs.writeFileSync(path.join(dir, name), value, { mode: 0o600 });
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
        if (mode !== "keep" && mode !== "missing start")
          write("retention-started.json", {
            version: 1,
            status: "started",
            targets: ["HCP Recovery Test.app"],
          });
        if (mode === "failure record") write("retention-failure.json", {});
        write("retention.json", {
          version: 1,
          status: mode === "keep" ? "kept" : "compact",
          removed: mode === "keep" ? [] : ["HCP Recovery Test.app"],
        });
      };
      const start = () => runScenarios(at(""), run, ["review", "loss"], launch);
      if (["successful", "keep"].includes(mode)) start();
      else assert.throws(start);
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
