import path from "node:path";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  inventoryPayload,
  createPackageManifest,
  verifyPackage,
  sealedByteReceipt,
} from "../../../src/package-manifest.mjs";
// Test-only, outside all product staging paths. Require a new output
// under a private scratch directory and the previously attested offline base.
const here = import.meta.dirname;
const [th, base, v] = process.argv.slice(2);
if (
  !/^pinned[1-9]$/.test(v) ||
  !/^\/private\/tmp\/cr-c8c-fix\.[a-zA-Z0-9]{8}$/.test(th) ||
  fs.realpathSync(th) !== th ||
  fs.statSync(th).uid !== process.getuid() ||
  (fs.statSync(th).mode & 0o777) !== 0o700
)
  throw Error("Invalid private directory");
const dest = th + "/" + v;
const bundle = dest + "/Context Router.app",
  res = bundle + "/Contents/Resources",
  stage = res + "/desktop/hcp",
  native = bundle + "/Contents/MacOS/context-router",
  dir = stage + "/apps/desktop/runtime/hcp",
  fixture = stage + "/apps/desktop/test/fixtures/hcp-rehearsal.mjs";
const desktop = path.resolve(here, "../../.."),
  str = (f) => fs.readFileSync(f, "utf8"),
  save = (f, v) => fs.writeFileSync(f, v);
const hash = (b) => createHash("sha256").update(b).digest("hex"),
  sha = (f) => hash(fs.readFileSync(f));
const verified = (f, id) => {
  if (sha(f) !== id) throw Error("invalid input");
};
const assert = (v) => {
  if (!v) throw Error("refused");
};
const cmd = (file, args) =>
  execFileSync(file, args, {
    env: { LANG: "C", PATH: "" },
    stdio: "ignore",
    timeout: 60000,
  });
process.umask(0o077);
const receiptId =
  "cf246855c8b238af083df7283e2670006c0ab9f82291f8a527e06aed4426b745";
verified(base + "/sealed-payload.json", receiptId);
verified(
  th + "/2.1.299",
  "ba5ab7b8c195fa03ab8d5bf3915c76153b576a2c40e79a5c46e265e7ed9744b3",
);
const inputs = [
  import.meta.filename,
  th + "/2.1.299",
  ...["run-pinned.mjs", "adapter.mjs", "guard.c", "guard.mjs"].map(
    (x) => here + "/" + x,
  ),
  ...[
    "runtime/hcp/frames.mjs",
    "runtime/hcp/instance.mjs",
    "../backend/src/infrastructure/hcp-experiment/source.ts",
    "../backend/dist/infrastructure/hcp-experiment/source.js",
    "runtime/hcp/conversation.mjs",
    "test/fixtures/hcp-rehearsal.mjs",
    "../../scripts/hcp/trial-protocol.mjs",
    "../../scripts/hcp/model-relay.mjs",
    "runtime/hcp/controller.mjs",
    "runtime/hcp/host.mjs",
    "src/build-native.mjs",
    "src/package-manifest.mjs",
    ...fs
      .readdirSync(desktop + "/native")
      .filter((x) => /\.[hm]$/.test(x))
      .map((x) => "native/" + x),
  ].map((x) => desktop + "/" + x),
];
const bytes = () =>
  JSON.stringify(
    { receiptId, inputs: inputs.sort().map((f) => [f, sha(f)]) },
    null,
    2,
  ) + "\n";
const source = bytes();
fs.mkdirSync(dest, { mode: 0o700 });
save(dest + "/inputs.json", source);
cmd("/bin/cp", ["-cR", base + "/Context Router.app", bundle]);
verified(
  res + "/package-manifest.json",
  "190db6c56d0442cddb9cc7efe7a5616ac760759b94b412022337ef4cfad07b19",
);
assert(
  JSON.stringify(await sealedByteReceipt(bundle)) ===
    JSON.stringify(JSON.parse(str(base + "/sealed-payload.json")).files),
);
assert(str(stage + "/profile.json") === '{"offline":true}');
// The controller and guest are sibling processes. Protect controller descendants at spawn.
const testTree = dest + "/native-build";
fs.mkdirSync(testTree + "/src", { recursive: true });
fs.cpSync(desktop + "/native", testTree + "/native", { recursive: true });
fs.copyFileSync(
  desktop + "/src/build-native.mjs",
  testTree + "/src/build-native.mjs",
);
let n = str(testTree + "/native/hcp.m");
const i = n.indexOf(" char *argv[14]="),
  j = n.indexOf(" char *env[]=", i);
assert(i > 0 && j > i);
const prefix = [
  " char *argv[18]={0}; int next=0;",
  ' if([args.firstObject hasSuffix:@"/controller.mjs"]){',
  '   argv[next++]="/usr/bin/sandbox-exec";argv[next++]="-p";',
  "   argv[next++]=" +
    JSON.stringify(
      '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote tcp "localhost:*"))',
    ) +
    ";",
  " }",
  ' argv[next++]=(char*)node.fileSystemRepresentation;argv[next++]="--no-global-search-paths";',
  " if(args.count>10)CRFail();",
  " for(NSUInteger idx=0;idx<args.count;idx++)argv[next++]=(char*)args[idx].UTF8String;",
].join("\n");
save(testTree + "/native/hcp.m", n.slice(0, i) + prefix + "\n" + n.slice(j));
execFileSync(process.execPath, [testTree + "/src/build-native.mjs"], {
  env: {
    PATH: "/usr/bin:/bin",
    LANG: "C",
    HOME: th + "/harness-home",
    TMPDIR: th,
  },
  timeout: 30000,
});
fs.copyFileSync(testTree + "/build/context-router", native);
let host = str(desktop + "/runtime/hcp/host.mjs");
const start = host.indexOf("  // Controlled peer only."),
  end = host.indexOf("\n}\nif (process.argv[1]", start);
assert(start > 0 && end > start);
host =
  host.slice(0, start) +
  '  requireValue(profile.offline === true && process.argv[2] === "inspect");\n' +
  "  const binary = verifyPinnedHost(process.cwd());\n" +
  '  const { INSTRUCTION } = await import("./conversation.mjs");\n' +
  "  const { args, env } = pinnedInvocation(binary, launch, INSTRUCTION);\n" +
  '  process.execve("/usr/bin/sandbox-exec", ["sandbox-exec", ...args], env);\n' +
  host.slice(end);
host = host.replace(
  /const binary = path\.join\(\s*os\.userInfo\(\)\.homedir,\s*"\.local\/share\/claude\/versions\/2\.1\.299",?\s*\);/,
  "const binary = " + JSON.stringify(th + "/2.1.299") + ";",
);
assert(
  !host.includes("versions/") &&
    host.includes("verifyHost(binary)") &&
    host.includes("verifyUnmanagedHost(root)"),
);
save(dir + "/host.mjs", host);
let code = str(desktop + "/runtime/hcp/controller.mjs");
function patch(old, value) {
  assert(code.split(old).length === 2);
  code = code.replace(old, () => value);
}
patch(
  "  run.launched = true;",
  "  await beforePinned(run); check(current());\n  run.launched = true;",
);
patch(
  "      try {\n        await bounded(run.relay?.close(), 750);",
  "      try { await run.endGuard?.(); }catch{ run.invalid=true; }\n      try {\n        await bounded(run.relay?.close(), 750);",
);
patch(
  'const base = "https://localhost:19443",',
  'if(offline!==true||!test||permission!=="inspect")throw Error();\nconst base = "https://localhost:19443",',
);
patch("const requireHost = false;", "const requireHost = true;");
patch(
  "await test.service(root, openssl)",
  "await test.service(root, openssl, {mixed:true})",
);
save(dir + "/controller.mjs", code + "\n" + str(here + "/adapter.mjs"));
cmd("/usr/bin/clang", [
  "-Wall",
  "-Wextra",
  "-Werror",
  here + "/guard.c",
  "-o",
  dir + "/guard",
]);
fs.chmodSync(dir + "/guard", 0o500);
fs.copyFileSync(here + "/guard.mjs", dir + "/guard.mjs");
for (const f of ["conversation", "frames", "instance"])
  fs.copyFileSync(
    desktop + "/runtime/hcp/" + f + ".mjs",
    dir + "/" + f + ".mjs",
  );
const backend = fs.realpathSync(
  res +
    "/app/node_modules/backend/dist/infrastructure/hcp-experiment/source.js",
);
assert(backend.startsWith(res + "/app/"));
fs.copyFileSync(
  desktop + "/../backend/dist/infrastructure/hcp-experiment/source.js",
  backend,
);
for (const f of ["model-relay.mjs", "trial-protocol.mjs"])
  fs.copyFileSync(
    desktop + "/../../scripts/hcp/" + f,
    stage + "/scripts/hcp/" + f,
  );
const fx = str(desktop + "/test/fixtures/hcp-rehearsal.mjs");
save(fixture, fx + "\nexport const handlesTerm=true,pinned=true;\n");
for (const file of [
  fixture,
  ...["controller", "host", "guard"].map((x) => dir + "/" + x + ".mjs"),
])
  cmd(res + "/bin/node", ["--check", file]);
assert(source === bytes());
const prior = JSON.parse(str(res + "/package-manifest.json"));
const files = await inventoryPayload(bundle, { forSigning: true });
const old = new Map(prior.files.map((f) => [f.path, f]));
const fresh = new Set(files.map((f) => f.path));
const modified = files
  .filter((f) => JSON.stringify(f) !== JSON.stringify(old.get(f.path)))
  .map((f) => f.path);
const targets = [
  "apps/desktop/test/fixtures/hcp-rehearsal.mjs",
  "scripts/hcp/trial-protocol.mjs",
  "scripts/hcp/model-relay.mjs",
  ...[
    "guard",
    "guard.mjs",
    "controller.mjs",
    "conversation.mjs",
    "frames.mjs",
    "instance.mjs",
    "host.mjs",
  ].map((f) => "apps/desktop/runtime/hcp/" + f),
].map((f) => "Contents/Resources/desktop/hcp/" + f);
targets.push(path.relative(bundle, backend));
assert(
  modified.length === targets.length &&
    modified.every((p) => targets.includes(p)) &&
    prior.files.every((f) => fresh.has(f.path)),
);
const manifest = createPackageManifest({ source: hash(source), files });
save(res + "/package-manifest.json", JSON.stringify(manifest) + "\n");
cmd("/usr/bin/codesign", [
  "--force",
  "--sign",
  "-",
  "--timestamp=none",
  bundle,
]);
await verifyPackage(bundle, manifest);
cmd(native, ["verify-package"]);
const receipt = await sealedByteReceipt(bundle);
save(
  dest + "/sealed.json",
  JSON.stringify({ version: 1, files: receipt }, null, 2) + "\n",
);
console.log({
  source: hash(source),
  manifest: sha(res + "/package-manifest.json"),
  receipt: sha(dest + "/sealed.json"),
  files: receipt.length,
});
