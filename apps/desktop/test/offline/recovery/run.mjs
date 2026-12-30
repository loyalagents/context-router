// Target Mac, isolated offline recovery ONLY. No ordinary package, live flags,
// model assets, retained trials or vendor executable. See INSTALLED_MAC_APP.md.
import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual as equal } from "node:util";
import { stageHcp } from "../../../src/stage-hcp.mjs";
import { reviewedPlan } from "../../../runtime/hcp/plan.mjs";
import { rehearsePlanner } from "./fake-planner.mjs";
import { trackTestRun } from "../../test-retention.mjs";
import {
  inventoryPayload,
  sealedByteReceipt,
} from "../../../src/package-manifest.mjs";

process.umask(0o077);
const check = (v, label) => {
  if (!v) throw Error("Recovery check failed: " + label);
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const hash = (file) => sha(fs.readFileSync(file));
const read = (file) => fs.readFileSync(file, "utf8");
const here = import.meta.dirname;
const repo = path.resolve(here, "../../../../..");
const native = path.join(repo, "apps/desktop/native");
const [work, scenario = "loss"] = process.argv.slice(2);
const desktop = scenario === "desktop";
const review = scenario === "review" || desktop;
const clientId = desktop ? "cr-desktop-rehearsal" : "cr-local-review";
const driver = desktop
  ? repo + "/apps/desktop/test/fixtures/desktop.mjs"
  : here + (review ? "/review.mjs" : "/journey.mjs");
const desktopFiles = desktop
  ? [
      "apps/desktop/src/desktop-mcp.mjs",
      "apps/desktop/test/fixtures/desktop-peer.mjs",
      "apps/desktop/test/offline/recovery/review.mjs",
    ]
  : [];
check(
  [3, 4].includes(process.argv.length) &&
    ["loss", "review", "desktop"].includes(scenario) &&
    process.platform === "darwin" &&
    process.arch === "arm64" &&
    process.version === "v24.21.0",
  "platform",
);
check(
  /^\/private\/tmp\/cr-c8d-work\.[A-Za-z0-9]{8}$/.test(work) &&
    fs.realpathSync(work) === work &&
    fs.statSync(work).uid === process.getuid() &&
    (fs.statSync(work).mode & 0o7777) === 0o700,
  "private work directory",
);
const trial = fs.mkdtempSync(work + "/rehearsal-");
const retention = trackTestRun(trial, "recovery");
const root = "/private/tmp/cr-hcp-" + randomUUID();
const bundle = trial + "/HCP Recovery Test.app";
const app = bundle + "/Contents/MacOS/context-router";
const res = bundle + "/Contents/Resources";
const hcp = res + "/desktop/hcp";
const profile = hcp + "/profile.json";
const manifest = res + "/package-manifest.json";
const id = "local.context-router.offline-recovery";
const env = { PATH: "", LANG: "C", HOME: trial, TMPDIR: trial };
const copy = (src, dest) =>
  fs.cpSync(src, dest, {
    recursive: true,
    verbatimSymlinks: true,
    errorOnExist: true,
    force: false,
  });
function run(file, args, options = {}) {
  return spawnSync(file, args, {
    cwd: trial,
    env,
    timeout: 30000,
    maxBuffer: 32768,
    ...options,
  });
}
function free() {
  const result = run("/usr/sbin/lsof", [
    "-nP",
    "-iTCP:19443",
    "-iTCP:19444",
    "-sTCP:LISTEN",
    "-t",
  ]);
  check(
    !result.error &&
      result.status === 1 &&
      !result.stdout.length &&
      !result.stderr.length,
    "ports",
  );
}
free();
check(!fs.existsSync(root), "instance already exists");
console.log("Private evidence directory", trial);
const policy = read(here + "/recovery.sb");
const { plan, digest } = desktop
  ? { plan: reviewedPlan, digest: "static" }
  : await rehearsePlanner(trial);
if (!desktop) console.log("Offline planner closed before staging", digest);
const sources = ["hcp", "package", "process", "envelope"].map(
  (n) => native + "/" + n + ".m",
);
const inputs = Object.fromEntries(
  [
    ...sources,
    ...sources.map((f) => f.slice(0, -1) + "h"),
    native + "/clocks.h",
    driver,
    ...desktopFiles.map((f) => repo + "/" + f),
    ...["main.m", "fake-planner.mjs", "run.mjs", "recovery.sb"].map(
      (f) => here + "/" + f,
    ),
    repo + "/pnpm-lock.yaml",
    repo + "/apps/web/hcp-source-browser.mjs",
    repo + "/apps/desktop/src/stage-hcp.mjs",
    repo + "/apps/desktop/src/hcp-planner.mjs",
    ...[
      "apps/desktop/runtime/hcp",
      "scripts/hcp",
      "apps/backend/src/infrastructure/hcp-experiment",
    ].flatMap((dir) =>
      fs
        .readdirSync(repo + "/" + dir)
        .filter((f) => /\.(ts|mjs)$/.test(f))
        .map((f) => repo + "/" + dir + "/" + f),
    ),
    repo + "/apps/desktop/test/test-retention.mjs",
    repo + "/apps/desktop/src/package-manifest.mjs",
  ].map((f) => [path.relative(repo, f), hash(f)]),
);
const head = run("/usr/bin/git", ["rev-parse", "HEAD"], { cwd: repo });
check(head.status === 0, "revision");
const record = JSON.stringify({
  base: head.stdout.toString().trim(),
  root,
  scenario,
  planner: digest,
  inputs,
});
fs.writeFileSync(trial + "/inputs.json", record, { flag: "wx" });
fs.mkdirSync(path.dirname(app), { recursive: true });
fs.mkdirSync(res + "/bin", { recursive: true });
copy(process.execPath, res + "/bin/node");
check(
  hash(res + "/bin/node") ===
    "e4b5a3af0e05c75de2eae013904145f40fe7fc2a6e6f17510128bf45cca4e79b",
  "node",
);
for (const [from, to] of [
  ["web", "app"],
  ["desktop", "desktop"],
]) {
  fs.mkdirSync(res + "/" + to);
  check(
    run(
      "/bin/cp",
      [
        "-cR",
        work + "/" + from + "/node_modules",
        res + "/" + to + "/node_modules",
      ],
      { timeout: 120000 },
    ).status === 0,
    "clone dependencies",
  );
}
await stageHcp(repo, res, { offline: true, localReview: true, plan });
const fixture = hcp + "/apps/desktop/test/fixtures/hcp-rehearsal.mjs";
fs.copyFileSync(driver, fixture);
check(
  hash(fixture) === inputs[path.relative(repo, driver)],
  "recovery fixture",
);
for (const file of desktopFiles) {
  const dest = hcp + "/" + file;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(repo + "/" + file, dest, fs.constants.COPYFILE_EXCL);
  check(hash(dest) === inputs[file], "desktop fixture");
}
if (desktop) {
  const provider = createRequire(
    fs.realpathSync(hcp + "/apps/backend/package.json"),
  );
  for (const name of ["client/index.js", "server/stdio.js"]) {
    const file = fs.realpathSync(
      provider.resolve("@modelcontextprotocol/sdk/" + name),
    );
    check(file.startsWith(res + "/app/node_modules/"), "bundled SDK");
  }
}
for (const file of Object.keys(inputs).filter(
  (n) => n.endsWith(".mjs") && fs.existsSync(hcp + "/" + n),
))
  check(hash(hcp + "/" + file) === inputs[file], "staged source");
const compiled = "/dist/infrastructure/hcp-experiment/";
for (const name of fs
  .readdirSync(repo + "/apps/backend" + compiled)
  .filter((n) => /\.(js|json)$/.test(n))) {
  const file = compiled + name;
  check(
    hash(res + "/app/node_modules/backend" + file) ===
      hash(repo + "/apps/backend" + file),
    "compiled provider",
  );
}
const built = run(
  "/usr/bin/clang",
  [
    "-Wall",
    "-Wextra",
    "-Werror",
    "-fobjc-arc",
    "-O2",
    "-framework",
    "Foundation",
    "-framework",
    "Security",
    "-framework",
    "AppKit",
    "-I",
    native,
    "-DTEST_INSTANCE=" + JSON.stringify(root),
    "-DRECOVERY_POLICY=" + JSON.stringify(policy),
    here + "/main.m",
    ...sources,
    "-o",
    app,
  ],
  { env: { ...env, PATH: "/usr/bin:/bin" } },
);
if (built.status !== 0)
  throw Error("Compile failed: " + built.stderr?.toString().slice(0, 600));
fs.writeFileSync(
  bundle + "/Contents/Info.plist",
  '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>' +
    id +
    "</string><key>CFBundleExecutable</key><string>context-router</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>",
);
const files = await inventoryPayload(bundle, { forSigning: true });
fs.writeFileSync(
  manifest,
  JSON.stringify({
    purpose: "offline-recovery-only",
    source: sha(record),
    files,
  }),
);
const sealed = run("/usr/bin/codesign", [
  "--force",
  "--sign",
  "-",
  "--timestamp=none",
  bundle,
]);
check(sealed.status === 0, "seal");
const receipt = JSON.stringify(await sealedByteReceipt(bundle));
fs.writeFileSync(trial + "/sealed.json", receipt, { flag: "wx" });
retention.pin("HCP Recovery Test.app");
const savedManifest = trial + "/package-manifest.json";
fs.writeFileSync(savedManifest, fs.readFileSync(manifest), {
  flag: "wx",
  flush: true,
});
const evidence = {
  source: sha(record),
  manifest: hash(manifest),
  sealed: sha(receipt),
};
console.log(evidence);
async function verify() {
  for (const [file, digest] of Object.entries(inputs))
    check(hash(path.join(repo, file)) === digest, "input drift");
  check(
    read(profile) === '{"offline":true,"localReview":true}' &&
      hash(trial + "/inputs.json") === evidence.source &&
      read(hcp + "/plan.json") === JSON.stringify(plan) &&
      hash(manifest) === evidence.manifest &&
      hash(savedManifest) === evidence.manifest &&
      equal(files, await inventoryPayload(bundle)) &&
      hash(trial + "/sealed.json") === evidence.sealed &&
      JSON.stringify(await sealedByteReceipt(bundle)) === receipt,
    "payload",
  );
  check(
    run("/usr/bin/codesign", [
      "--verify",
      "--strict",
      "--deep",
      "--all-architectures",
      "-R",
      '=identifier "' + id + '"',
      bundle,
    ]).status === 0,
    "signature",
  );
}
function inspect(file, assertions) {
  const db = new DatabaseSync(root + "/instance/provider/" + file, {
    readOnly: true,
    allowExtension: false,
  });
  try {
    assertions(db);
  } finally {
    db.close();
  }
}
let fingerprint;
function stopped(revoked) {
  free();
  check(
    !fs
      .readdirSync(root)
      .some(
        (n) => n.startsWith("supervisor.active") || n.startsWith("displaced"),
      ) && !fs.readdirSync(root + "/instance").includes("running"),
    "active marker",
  );
  check(
    !fs
      .readdirSync(root + "/instance")
      .some((name) => name.startsWith("guest-")),
    "guest admitted",
  );
  inspect("browser/owner.sqlite", (db) => {
    check(
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM owner WHERE controller IS NULL AND browser IS NULL AND phase='closed'",
        )
        .get().n === 1,
      "browser exit",
    );
  });
  inspect("data/entries.sqlite", (db) => {
    // Fixture creation uses its own write grant and revokes it immediately.
    const all = db.prepare("SELECT id,status,client_id FROM grants").all();
    const grants = all.filter((g) => g.client_id === clientId);
    const bootstrap = db
      .prepare(
        "SELECT authority_id FROM fixture_bootstrap WHERE state='closed'",
      )
      .get();
    check(
      all.length === 2 &&
        all.some(
          (g) =>
            g.id === bootstrap?.authority_id &&
            g.client_id === "urn:context-router:synthetic-initializer" &&
            g.status === "revoked",
        ),
      "fixture grant",
    );
    check(
      grants.length === 1 &&
        sha(grants[0].id) === fingerprint &&
        grants[0].status === (revoked ? "revoked" : "active"),
      "durable grant",
    );
    // Manual revocation invalidates the grant, retaining protocol records.
    // Check counts and bindings only. Never select credential documents.
    const issued = db
      .prepare(
        "SELECT model, grant_id, consumed IS NOT NULL AS used FROM protocol_objects WHERE model IN ('AccessToken','RefreshToken','AuthorizationCode')",
      )
      .all();
    check(
      issued.length === (review ? 2 : 1) &&
        issued.every((row) => row.grant_id === grants[0].id) &&
        issued.filter(
          (row) =>
            row.model === "AuthorizationCode" && row.used === Number(review),
        ).length === 1 &&
        issued.filter((row) => row.model === "AccessToken" && !row.used)
          .length === Number(review),
      "protocol issuance or exchange",
    );
    const reads = db
      .prepare(
        "SELECT event FROM audit_events WHERE json_extract(event,'$.eventType')='context.read' ORDER BY sequence",
      )
      .all()
      .map((row) => JSON.parse(row.event));
    check(reads.length === (review ? 2 : 0), "unexpected read");
    if (review) {
      const preference = db
        .prepare(
          "SELECT id, current_version FROM entries WHERE json_extract(classification,'$.categories[0]')='general_preferences'",
        )
        .all();
      check(
        preference.length === 1 &&
          reads.every((event, index) => {
            const [entry] = event.disclosed;
            return (
              event.grantId === grants[0].id &&
              equal(event.participants.initiator, {
                role: "context-client",
                id: clientId,
              }) &&
              equal(event.participants.clientOperator, {
                id: "https://example.test/operators/local-demo-person",
                name: "You (local demo operator)",
              }) &&
              event.purpose ===
                "https://example.test/purpose/synthetic-review" &&
              event.disclosed.length === 1 &&
              entry.entryId === preference[0].id &&
              entry.version === preference[0].current_version &&
              equal(entry.categories, ["general_preferences"]) &&
              equal(
                event.data.categoriesSearched,
                index === 0 ? ["general_preferences"] : undefined,
              ) &&
              event.data.maxEntries === (index === 0 ? 1 : undefined) &&
              event.data.release === "attempted" &&
              event.data.receipt === "unconfirmed"
            );
          }),
        "read attribution and order",
      );
    }
  });
}
const expired =
  "Authorization expired or incomplete. Inspect Grants before reconnecting.";
const milestones = review
  ? [
      "Local scope inspected",
      ...(desktop
        ? ["SDK preference verified", "SDK work denial verified"]
        : []),
      "Local reads verified",
      ...(desktop ? ["SDK fresh denial verified"] : []),
      "Fresh denial verified",
      "Local history retained",
    ]
  : [
      "Dropped callback reached code deadline",
      "Back POST blocked before provider",
      "Active grant inspected",
      "Explicit revocation after restart",
      "Revocation retained",
    ];
const results = [];
for (const [step, expected] of review
  ? [
      [0, milestones.slice(0, -1)],
      [1, milestones.slice(-1)],
    ]
  : [
      [0, milestones.slice(0, 3)],
      [1, [milestones[3]]],
      [2, [milestones[4]]],
    ]) {
  await verify();
  free();
  if (step === 0) {
    check(
      run(app, ["hcp-demo", "create", root, "--approved-live-trial"]).status ===
        64 && !fs.existsSync(root),
      "extra argument rejection",
    );
  }
  console.log("Starting offline step", step);
  const result = run(app, ["hcp-demo", step ? "open" : "create", root], {
    timeout: step ? 75000 : 150000,
  });
  const lines = result.stdout?.toString().split("\n") ?? [];
  const observed = lines.filter((l) => milestones.includes(l));
  const failures = lines.filter((l) =>
    /^SDK failure (stderr|interrupted|[0-9]{1,3}) after [0-5]$/.test(l),
  );
  if (failures.length) console.log(failures);
  console.log({
    step,
    observed,
    exit: result.status,
    stderrBytes: result.stderr?.length,
    deadline: lines.includes(expired),
  });
  check(
    result.status === 0 &&
      !result.error &&
      !result.signal &&
      !result.stderr.length &&
      !failures.length &&
      lines.at(-1) === "" &&
      equal(expected, observed) &&
      lines.includes(expired) === (!review && step === 0),
    "journey",
  );
  const identities = lines.filter((l) => /^Identity [a-f0-9]{64}$/.test(l));
  check(identities.length === 1, "grant count");
  fingerprint ??= identities[0].slice(9);
  check(fingerprint === identities[0].slice(9), "grant continuity");
  stopped(review || step > 0);
  results.push({ step, observed });
}
await verify();
fs.writeFileSync(
  trial + "/result.json",
  JSON.stringify({ evidence, results }),
  { flag: "wx", flush: true },
);
retention.finish(JSON.parse(receipt), () => {
  stopped(true);
  check(
    hash(savedManifest) === evidence.manifest &&
      hash(trial + "/sealed.json") === evidence.sealed &&
      hash(trial + "/inputs.json") === evidence.source &&
      read(trial + "/result.json") === JSON.stringify({ evidence, results }),
    "saved evidence",
  );
});
console.log(
  "Verified shutdown and durable history across",
  results.length,
  "launches",
);
