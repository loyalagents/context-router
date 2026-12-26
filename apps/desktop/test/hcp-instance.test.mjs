import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { openInstance as open } from "../runtime/hcp/instance.mjs";
const binding = { offline: true, packageId: "f".repeat(64) };
const openInstance = (root, mode) => open(root, mode, binding);
test("explicit instance creation, exclusive generation, no automatic adoption or repair", (t) => {
  const parent = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "c8c-owned-")),
  );
  fs.chmodSync(parent, 0o700);
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const root = path.join(parent, "demo");
  assert.throws(() => openInstance(root, "open"));
  assert.equal(fs.existsSync(root), false);
  const first = openInstance(root, "create");
  for (const mode of ["create", "open", "bad"])
    assert.throws(() => openInstance(root, mode));
  assert.throws(() => first.finish());
  first.publish({ inventory: "a".repeat(64), identity: "b".repeat(64) });
  assert.throws(() => first.publish({}));
  first.finish();
  for (const extra of [{ offline: false }, { packageId: "a".repeat(64) }]) {
    assert.throws(() => open(root, "open", { ...binding, ...extra }));
    assert.equal(fs.existsSync(path.join(root, "running")), false);
  }
  const second = openInstance(root, "open");
  assert.equal(second.seal.inventory, "a".repeat(64));
  assert.throws(() => first.finish());
  assert.throws(() => openInstance(root, "open"));
  second.finish();
  fs.symlinkSync(root, path.join(parent, "alias"));
  assert.throws(() => openInstance(path.join(parent, "alias"), "open"));
  fs.chmodSync(root, 0o755);
  assert.throws(() => openInstance(root, "open"));
});

import { checkRetainedHostFiles } from "../../../scripts/hcp/host-boundary.mjs";
test("retention covers the whole guest including HOME, files with links and hidden directories", (t) => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "hcp-guest-")),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const dir of ["profile", "tmp", "cwd", ".config"])
    fs.mkdirSync(path.join(root, dir));
  const canary = "nonsecret-canary";
  const scan = () => checkRetainedHostFiles(root, [canary], true);
  scan();
  for (const file of [".claude.json", ".config/nested", "cwd/file"]) {
    const name = path.join(root, file);
    fs.writeFileSync(name, canary);
    assert.throws(scan);
    fs.unlinkSync(name);
  }
  fs.symlinkSync(root, path.join(root, "hidden"));
  assert.throws(scan);
});
test("human approval cannot be opened as automated approval, replacement owners stop the generation", (t) => {
  const parent = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "hcp-approval-")),
  );
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const root = path.join(parent, "demo"),
    b = { ...binding, offline: false };
  const instance = open(root, "create", b);
  instance.publish({ inventory: "a".repeat(64), identity: "b".repeat(64) });
  instance.finish();
  assert.throws(() => openInstance(root, "open"));
  const running = open(root, "open", b);
  const file = path.join(root, "running");
  fs.renameSync(file, file + ".old");
  fs.copyFileSync(file + ".old", file);
  assert.throws(running.assertOwned);
  assert.throws(running.finish);
});

import { guestEnvironment } from "../runtime/hcp/host.mjs";
test("the installed host uses only its private home and scratch directories", () => {
  const root = "/private/tmp/isolated/guest";
  const env = guestEnvironment(root, {
    PATH: "/usr/bin:/bin",
    TMPDIR: root + "/tmp",
  });
  assert.equal(env.CLAUDE_CODE_TMPDIR, root + "/tmp");
  assert.equal(env.TMPDIR, env.CLAUDE_CODE_TMPDIR);
  assert.equal(env.HOME, root + "/profile");
  assert.equal(env.PATH, "/usr/bin:/bin");
  assert.equal(env.SHELL, undefined);
});

test("one-use credential pipe accepts only bounded printable bytes and closes on every outcome", async () => {
  const { PassThrough } = await import("node:stream");
  const { readCredential } = await import("../runtime/hcp/frames.mjs");
  const value = "synthetic-test-only-credential";
  for (const bytes of [
    Buffer.from(value),
    Buffer.alloc(0),
    Buffer.from("short"),
    Buffer.alloc(8193, 65),
    Buffer.from(value + "\n"),
    Buffer.concat([Buffer.from(value), Buffer.from([255])]),
  ]) {
    const stream = new PassThrough();
    const read = readCredential(stream, 500);
    stream.write(bytes.subarray(0, 6));
    stream.end(bytes.subarray(6));
    if (bytes.equals(Buffer.from(value))) assert.equal(await read, value);
    else await assert.rejects(read);
    assert.equal(stream.destroyed, true);
    await assert.rejects(readCredential(stream, 500));
  }
  const stalled = new PassThrough();
  await assert.rejects(readCredential(stalled, 30));
  assert.equal(stalled.destroyed, true);
  const cancelled = new PassThrough(),
    reading = readCredential(cancelled, 500);
  cancelled.destroy();
  await assert.rejects(reading);
});
