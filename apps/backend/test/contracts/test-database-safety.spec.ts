import { PrismaClient } from "@infrastructure/prisma/generated-client";
import { buildPrismaClientOptions } from "../../src/infrastructure/prisma/prisma-client-options";
import { disconnectPrisma, getPrismaClient, resetDb } from "../setup/test-db";

jest.mock("dotenv", () => ({ config: jest.fn() }));
jest.mock("@infrastructure/prisma/generated-client", () => ({
  ...jest.requireActual("@infrastructure/prisma/generated-client"),
  PrismaClient: jest.fn(),
}));
jest.mock("../../src/infrastructure/prisma/prisma-client-options", () => ({
  buildPrismaClientOptions: jest.fn(),
}));

const local = "postgresql://postgres:canary@localhost:5433/context_router_test";
const originalEnv = process.env;

beforeEach(() => {
  process.env = { ...originalEnv, NODE_ENV: "test" };
  delete process.env.DATABASE_URL;
  jest.mocked(PrismaClient).mockImplementation(() => {
    throw new Error("Unexpected Prisma client construction");
  });
});

afterEach(async () => {
  await disconnectPrisma();
  jest.resetAllMocks();
  process.env = originalEnv;
});

it("leaves catalog seed connections to the caller even when a query fails", async () => {
  const { seedPreferenceDefinitions } = require("../../prisma/seed");
  const error = new Error("catalog read failed");
  const client = {
    preferenceDefinition: { findFirst: jest.fn().mockRejectedValue(error) },
    $disconnect: jest.fn(),
  };

  await expect(seedPreferenceDefinitions(client)).rejects.toBe(error);
  expect(buildPrismaClientOptions).not.toHaveBeenCalled();
  expect(PrismaClient).not.toHaveBeenCalled();
  expect(client.$disconnect).not.toHaveBeenCalled();
});

it("refuses missing or inherited non-test URLs at setup before the app can load local settings", () => {
  for (const value of [undefined, local.replace("_test", "")]) {
    if (value) process.env.DATABASE_URL = value;
    else delete process.env.DATABASE_URL;
    expect(() => jest.isolateModules(() => require("../setup/env"))).toThrow(
      /^Unsafe test database target$/,
    );
  }
});

it("pins the checked URL for the standalone harness and app imports", () => {
  process.env.DATABASE_URL = local;
  jest.isolateModules(() => require("../setup/env"));
  expect(process.env.DATABASE_URL).toBe(
    local.replace("localhost", "127.0.0.1"),
  );
});

it("refuses to open a pool outside the test environment", () => {
  process.env.DATABASE_URL = local;
  process.env.NODE_ENV = "production";
  expect(getPrismaClient).toThrow(/^Unsafe test database target$/);
  expect(buildPrismaClientOptions).not.toHaveBeenCalled();
});

it.each([
  "",
  "malformed-canary",
  "postgresql://user:bad%zz@localhost:5433/context_router_test",
  local.replace(":5433", ""),
  local.replace(":5433", ":5432"),
  local.replace("/context_router_test", "/other/../context_router_test"),
  local.replace("localhost", "%2Fcloudsql%2Fother"),
  local + "#",
  local + "?schema=public&schema=public",
  local + "?host=%2Ftmp",
  local + "?connectionString=other",
  local.replace("postgresql:", "https:"),
  local.replace("localhost", "remote.invalid"),
  local.replace("localhost", "127.0.0.1.example"),
  local.replace("_test", ""),
  local.replace("_test", "_production_test"),
  local + "?database=production",
  local + "?host=remote.invalid",
  local + "?host=/tmp&host=remote.invalid",
  local + "?host=%2Ftmp&application_name=bad%zz",
  local + "?host=%2Ftmp%00",
  local + "?port=5432",
  local + "?schema=personal",
  local + "?options=-csearch_path=other",
])(
  "refuses unsafe target %# before constructing a pool without printing credentials",
  (url) => {
    process.env.DATABASE_URL = url;
    expect(getPrismaClient).toThrow(/^Unsafe test database target$/);
    expect(buildPrismaClientOptions).not.toHaveBeenCalled();
  },
);

it.each([
  [local, local.replace("localhost", "127.0.0.1")],
  [
    local.replace("postgresql:", "postgres:"),
    local.replace("postgresql:", "postgres:").replace("localhost", "127.0.0.1"),
  ],
  [
    local.replace("localhost", "127.0.0.1") + "?schema=public",
    local.replace("localhost", "127.0.0.1") + "?schema=public",
  ],
])("allows the hosted test service %#", (url, expected) => {
  process.env.DATABASE_URL = url;
  const { client } = fixture(new URL(expected).pathname.slice(1));
  expect(getPrismaClient()).toBe(client);
  expect(buildPrismaClientOptions).toHaveBeenCalledWith({
    databaseUrl: expected,
  });
});

function fixture(database: string) {
  const tx = {
    $queryRaw: jest
      .fn()
      .mockResolvedValueOnce([{ database }])
      .mockResolvedValueOnce([{ tablename: 'a"b' }]),
    $executeRawUnsafe: jest.fn(),
  };
  const client = {
    $transaction: jest.fn((run) => run(tx)),
    $disconnect: jest.fn(),
  };
  jest
    .mocked(PrismaClient)
    .mockReturnValueOnce(
      client as unknown as InstanceType<typeof PrismaClient>,
    );
  return { client, tx };
}

it("refuses to reset a cached connection after the URL changes even on the same local server", async () => {
  process.env.DATABASE_URL = local;
  const { client } = fixture("context_router_test");
  expect(getPrismaClient()).toBe(client);
  process.env.DATABASE_URL = local.replace("canary", "replacement");
  await expect(resetDb()).rejects.toThrow(/^Unsafe test database target$/);
  expect(client.$transaction).not.toHaveBeenCalled();
  expect(PrismaClient).toHaveBeenCalledTimes(1);
  await disconnectPrisma();
  const replacement = fixture("context_router_test");
  expect(getPrismaClient()).toBe(replacement.client);
});

it("refuses a server mismatch on the actual transaction before reading tables or truncating", async () => {
  process.env.DATABASE_URL = local;
  const { tx } = fixture("context_router");
  await expect(resetDb()).rejects.toThrow("Unsafe test database target");
  expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  expect(tx.$executeRawUnsafe).not.toHaveBeenCalled();
});

it("verifies and truncates only quoted public tables on the same transaction", async () => {
  process.env.DATABASE_URL = local;
  const { tx } = fixture("context_router_test");
  await resetDb();
  expect(tx.$queryRaw.mock.calls[0][0].join("")).toMatch(
    /current_database\(\)/,
  );
  expect(tx.$queryRaw.mock.calls[1][0].join("")).toMatch(
    /schemaname = 'public' AND tablename != '_prisma_migrations'/,
  );
  expect(tx.$executeRawUnsafe).toHaveBeenCalledWith(
    'TRUNCATE ONLY "public"."a""b" RESTRICT',
  );
});
