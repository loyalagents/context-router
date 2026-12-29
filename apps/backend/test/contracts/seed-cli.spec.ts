import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { PREFERENCE_CATALOG } from "../../src/config/preferences-catalog-data";

// Exercise require.main and Node's normal extension order. Jest prefers .ts
// over .json and would hide a collision between the two catalog files.
function runSeed(failure = "") {
  const result = spawnSync(
    process.execPath,
    [
      "-r",
      "ts-node/register/transpile-only",
      "-r",
      "./test/contracts/fixtures/seed-client.cjs",
      "prisma/seed.ts",
    ],
    {
      cwd: resolve(__dirname, "../.."),
      env: { NODE_ENV: "test", SEED_FAILURE: failure },
      encoding: "utf8",
      timeout: 15000,
    },
  );
  if (result.error) throw result.error;
  expect(result.signal).toBeNull();
  const calls = result.stdout
    .split(/\r?\n/)
    .filter((line) => line.startsWith("client "));
  return { status: result.status, stderr: result.stderr, calls };
}

const cleanup = ["client disconnect", "client await disconnect"];
const seeded = [
  ...Object.keys(PREFERENCE_CATALOG).map((slug) => `client update ${slug}`),
  "client upsert john.doe@example.com",
  "client upsert jane.smith@example.com",
  ...cleanup,
];

it("seeds the full catalog and both sample users before disconnecting", () => {
  const { status, calls, stderr } = runSeed();
  expect(stderr).toBe("");
  expect(status).toBe(0);
  expect(calls).toEqual(seeded);
});

const queryError = "Error seeding database: Error: seed query failed";
const cleanupError = "Error disconnecting Prisma: Error: disconnect failed";

it.each([
  { failure: "query", errors: [queryError], expectedCalls: cleanup },
  { failure: "disconnect", errors: [cleanupError], expectedCalls: seeded },
  {
    failure: "both",
    errors: [queryError, cleanupError],
    expectedCalls: cleanup,
  },
])(
  "reports failures and awaits one disconnect ($failure)",
  ({ failure, errors, expectedCalls }) => {
    const { status, calls, stderr } = runSeed(failure);
    expect(status).toBe(1);
    expect(calls).toEqual(expectedCalls);
    expect(stderr.match(/^Error .+$/gm)).toEqual(errors);
  },
);

it("reports a construction failure without attempting cleanup", () => {
  const { status, calls, stderr } = runSeed("constructor");
  expect(status).toBe(1);
  expect(stderr).toContain(
    "Error seeding database: Error: construction failed",
  );
  expect(calls).toEqual([]);
});
