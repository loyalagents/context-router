import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";

jest.mock("dotenv/config", () => ({}));
jest.mock("prisma/config", () => ({
  defineConfig: (config: unknown) => config,
}));

const dev = "postgresql://postgres:canary@localhost:5432/context_router";
const testDb =
  "postgresql://postgres:canary@127.0.0.1:5433/context_router_test";
const gateName = "context_router_0123456789abcdef01234567_test";
const gate = `postgres://127.0.0.1:51432/${gateName}`;
const remote = dev.replace("localhost", "remote.invalid");
const refusal =
  "Unsafe Step 03 migration target. See docs/useful/PRISMA_COMMANDS.md";

function datasource(args: string[], url?: string) {
  jest.replaceProperty(process, "argv", ["node", "prisma", ...args]);
  jest.replaceProperty(
    process,
    "env",
    url === undefined ? {} : { DATABASE_URL: url },
  );
  let target: string | undefined;
  jest.isolateModules(() => {
    target = require("../../prisma.config").default.datasource.url;
  });
  return target;
}

afterEach(() => jest.restoreAllMocks());

it.each([
  ["migrate", "deploy"],
  ["migrate", "dev", "--create-only"],
  ["migrate", "reset", "--force"],
  [
    "--config",
    "./prisma.config.ts",
    "migrate",
    "deploy",
    "--schema=prisma/schema.prisma",
  ],
])("refuses remote migrations regardless of command flags %#", (...args) => {
  expect(() => datasource(args, remote)).toThrow(refusal);
});

it.each([
  undefined,
  "",
  "bad-canary",
  dev.replace("postgresql:", "mysql:"),
  dev.replace("localhost", "127.0.0.1.invalid"),
  dev.replace("localhost", "10.0.0.1"),
  dev.replace("5432", "5433"),
  dev.replace("context_router", "postgres"),
  dev.replace("context_router", "production"),
  testDb.replace(":5433", ""),
  testDb.replace(":5433", ":0"),
  testDb.replace("canary", "canary%00"),
  testDb.replace("canary", "canary%zz"),
  testDb.replace("/context", "/other/../context"),
  testDb + "#canary",
  testDb + "?schema=private",
  testDb + "?schema=public&schema=private",
  testDb + "?options=-csearch_path=other",
  testDb + "?host=/tmp",
  testDb + "?%68ost=remote.invalid",
  testDb + "?port=5432",
  testDb + "?database=prod",
  gate.replace(gateName, "context_router_production_test"),
  gate.replace(gateName, `context_router_${"a".repeat(44)}_test`),
  gate + "?host=remote.invalid",
  gate + "?host=/tmp-remote",
  gate + "?host=/tmp&options=override",
  gate + "?sslmode=unknown",
  gate + "?application_name=name%26host=remote.invalid",
  gate.replace("127.0.0.1", "remote.invalid") + "?host=/tmp",
  gate + "?host=/cloudsql/project:region:instance",
  gate + "?host=%2Ftmp%2F..%2Fcloudsql",
  gate + "?host=%2Ftmp%00",
  gate + "?host=/tmp&host=remote.invalid",
  gate + "?host=/tmp&application_name=canary%zz",
])("rejects invalid target %# with a fixed, secret-free error", (url) => {
  expect(() => datasource(["migrate", "deploy"], url)).toThrow(
    new Error(refusal),
  );
});

it.each([
  ["--url", remote],
  [`--url=${remote}`],
  ["--url", dev, "--url", remote],
])("blocks a later CLI override of an approved URL %#", (...args) => {
  expect(() => datasource(["migrate", "dev", ...args], dev)).toThrow(refusal);
});

it.each([
  [
    "dev",
    dev + "?schema=public",
    dev.replace("localhost", "127.0.0.1") + "?schema=public",
  ],
  ["reset", dev, dev.replace("localhost", "127.0.0.1")],
  ["deploy", testDb, testDb],
  ["deploy", testDb.replace("5433", "51892"), testDb.replace("5433", "51892")],
  ["deploy", gate, gate],
  [
    "deploy",
    gate + "?sslmode=require&application_name=gate",
    gate + "?sslmode=require&application_name=gate",
  ],
  [
    "deploy",
    gate + "?host=/var/run/postgresql",
    gate + "?host=/var/run/postgresql",
  ],
  [
    "deploy",
    gate.replace("127.0.0.1", "[::1]"),
    gate.replace("127.0.0.1", "[::1]"),
  ],
  [
    "deploy",
    `postgresql:///${gateName}?host=%2Ftmp`,
    `postgresql:///${gateName}?host=%2Ftmp`,
  ],
  [
    "deploy",
    `postgres://localhost/${gateName}?host=%2Ftmp%2Fpg-test`,
    `postgres://127.0.0.1/${gateName}?host=%2Ftmp%2Fpg-test`,
  ],
])("uses the validated local target for %s (%#)", (command, url, expected) => {
  expect(datasource(["migrate", command], url)).toBe(expected);
});

it("leaves generation, validation and migration inspection alone", () => {
  expect(datasource(["generate"])).toBeUndefined();
  expect(datasource(["validate"], remote)).toBe(remote);
  expect(datasource(["migrate", "status"], remote)).toBe(remote);
  expect(datasource(["migrate", "diff"], remote)).toBe(remote);
});

// Inspect the config only. Never run these unguarded write commands.
it.each(["push", "execute"])(
  "keeps db %s outside the Step 03 guard",
  (command) => {
    expect(datasource(["db", command], remote)).toBe(remote);
  },
);

// Let the installed CLI resolve the datasource, but replace its database
// engine with an executable that only exits. Never load a developer's .env.
function runMigrationCli(url: string, ...args: string[]) {
  const cli = join(
    dirname(require.resolve("prisma/package.json")),
    "build/index.js",
  );
  const result = spawnSync(process.execPath, [cli, "migrate", ...args], {
    cwd: join(__dirname, "../.."),
    env: {
      PATH: process.env.PATH,
      CHECKPOINT_DISABLE: "1",
      PRISMA_HIDE_UPDATE_MESSAGE: "1",
      PRISMA_SCHEMA_ENGINE_BINARY: "/usr/bin/false",
      DOTENV_CONFIG_PATH: "/dev/null",
      DATABASE_URL: url,
    },
    timeout: 15_000,
    encoding: "utf8",
  });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(1);
  expect(result.stdout + result.stderr).not.toContain("canary");
  return result;
}

const unsafe = "postgresql://canary@127.0.0.1:1/postgres";
it.each([
  ["deploy", unsafe, []],
  ["reset", unsafe, []],
  ["dev", unsafe, ["--create-only"]],
  ["dev", dev, [`--url=${unsafe}`]],
  ["dev", dev, ["--url", unsafe]],
] as const)(
  "refuses %s before loading the schema (%#)",
  (command, url, flags) => {
    const result = runMigrationCli(
      url,
      command,
      ...flags,
      "--schema=missing-guard-fixture.prisma",
    );
    expect(result.stderr).toContain(refusal);
  },
);

it("passes the pinned IPv4 target to Prisma before engine startup", () => {
  const result = runMigrationCli(
    "postgresql://fixture:canary@localhost:1/context_router_test",
    "deploy",
  );
  expect(result.stdout).toContain('"context_router_test"');
  expect(result.stdout).toContain('"127.0.0.1:1"');
  expect(result.stderr).toContain("/usr/bin/false");
});
