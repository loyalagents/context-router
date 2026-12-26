import fs from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import {
  verifyPackage,
  sealedByteReceipt,
} from "../../../src/package-manifest.mjs";
import { isDeepStrictEqual as equal } from "node:util";
const [th, variant, inputSha, manifestSha, receiptSha] = process.argv.slice(2);
function check(value) {
  if (!value) throw Error("check failed");
}
check(/^pinned[1-9]$/.test(variant));
check(
  /^\/private\/tmp\/cr-c8c-fix\.[a-zA-Z0-9]{8}$/.test(th) &&
    fs.realpathSync(th) === th &&
    fs.statSync(th).uid === process.getuid() &&
    (fs.statSync(th).mode & 0o777) === 0o700,
);
const out = th + "/" + variant,
  bundle = out + "/Context Router.app",
  resources = bundle + "/Contents/Resources",
  native = bundle + "/Contents/MacOS/context-router";
const hash = (f) =>
  createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const verified = (file, value) => {
  check(hash(file) === value);
  return JSON.parse(fs.readFileSync(file));
};
const inputs = verified(out + "/inputs.json", inputSha);
for (const [file, sha] of inputs.inputs) check(hash(file) === sha);
const manifest = verified(resources + "/package-manifest.json", manifestSha);
const receipt = verified(out + "/sealed.json", receiptSha);
check(
  manifest.source === inputSha &&
    fs.readFileSync(resources + "/desktop/hcp/profile.json", "utf8") ===
      '{"offline":true}',
);
await verifyPackage(bundle, manifest);
check(equal(await sealedByteReceipt(bundle), receipt.files));
console.log(
  "Verified native seal, offline profile, launch inputs and external payload",
);
const pin = th + "/2.1.299",
  root = "/private/tmp/cr-hcp-" + randomUUID();
check(!fs.existsSync(root) && !fs.existsSync(out + "/owned-root.txt"));
fs.writeFileSync(out + "/owned-root.txt", root, { mode: 0o600, flag: "wx" });
const allowed = [
  "Pinned listing before question",
  "Activity · two attempted disclosures for the selected grant",
  "Chat guest stopped before fresh check",
  "Clean pinned listing before revoke",
  "Clean guest stopped after 401",
  "Offline sequence complete · six local model requests",
  "Reopen · retained grant history · no host restart",
];
function free() {
  const r = spawnSync(
    "/usr/sbin/lsof",
    ["-nP", "-iTCP:19443", "-iTCP:19444", "-sTCP:LISTEN", "-Fn"],
    { env: { PATH: "" }, timeout: 2000, encoding: "utf8" },
  );
  check(r.status === 1 && !r.stdout && !r.stderr);
}
async function launch(mode) {
  free();
  check(
    hash(pin) ===
      "ba5ab7b8c195fa03ab8d5bf3915c76153b576a2c40e79a5c46e265e7ed9744b3" &&
      fs.realpathSync(pin) === pin &&
      fs.lstatSync(pin).nlink === 1,
  );
  check(
    spawnSync(
      "/usr/bin/codesign",
      [
        "--verify",
        "--strict",
        '-R=anchor apple generic and identifier "com.anthropic.claude-code" and certificate leaf[subject.OU] = "Q6L2SF6YDW"',
        pin,
      ],
      { stdio: "ignore", timeout: 8000, env: { PATH: "" } },
    ).status === 0,
  );
  const child = spawn(native, ["hcp-demo", mode, root], {
    env: { PATH: "" },
    stdio: ["ignore", "pipe", "pipe"],
    cwd: out,
  });
  let buf = "",
    bytes = 0,
    stderr = 0,
    timed = false,
    seen = [];
  const timer = setTimeout(() => {
    timed = true;
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGTERM");
  }, 115000);
  child.stderr.on("data", (b) => {
    stderr += b.length;
  });
  child.stdout.on("data", (b) => {
    bytes += b.length;
    if (bytes > 32768) return;
    buf += b.toString("utf8");
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const line of lines) {
      if (
        [
          "Preference query · one result",
          "Opened returned preference",
          "Work context denied · 403",
          "Fresh preference request denied · 401 · revoked",
        ].includes(line)
      )
        console.log(line);
      if (line === "Matching terminal during shutdown") console.log(line);
      if (allowed.includes(line)) {
        seen.push(line);
        console.log(line);
      } else if (line.startsWith("Offline check failed at "))
        console.log("Offline fixture stopped");
      else if (line.startsWith("Demo ready."))
        console.log("Management available");
      else if (line.startsWith("Connected. Type"))
        console.log("Authenticated tool listing");
      else if (line.startsWith("Model connection stopped"))
        console.log("Connection stopped without retry");
      else if (line.startsWith("Checking the provider"))
        console.log("Authorization starting");
    }
  });
  const [exit, signal] = await new Promise((res, rej) => {
    child.once("error", () => rej(Error("spawn")));
    child.once("close", (c, s) => res([c, s]));
  });
  clearTimeout(timer);
  const markers = ["supervisor.active", "instance/running"].filter((x) =>
    fs.existsSync(root + "/" + x),
  ).length;
  console.log({ mode, exit, signal, markers, stderr, timed });
  free();
  check(
    exit === 0 &&
      !signal &&
      !timed &&
      bytes <= 32768 &&
      !buf &&
      !markers &&
      !stderr &&
      equal(seen, mode === "open" ? allowed.slice(6) : allowed.slice(0, 6)),
  );
}
await launch("create");
await launch("open");
console.log("Sealed pinned journey and reopen verified");
