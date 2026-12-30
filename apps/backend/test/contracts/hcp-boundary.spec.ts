import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { qualifyBoundary } from "../local-database/hcp-experiment/qualify-boundary";

jest.mock("node:child_process", () => ({ execFile: jest.fn() }));
const children = jest.mocked(execFile);
const names = () => children.mock.calls.map(call => path.basename(String(call[1][1]), ".test.cjs"));
const tick = () => new Promise(resolve => setImmediate(resolve));

beforeEach(() => { children.mockClear(); });

it("covers each MCP file once in two serial groups with a common deadline even on failure", async () => {
  let now = 0, settled = false;
  const done = qualifyBoundary("mcp", () => now).finally(() => { settled = true; });
  expect(names()).toEqual(["mcp-parity", "read-contract"]);
  now = 10_000;
  children.mock.calls[0][3](new Error("exit"), "first assertion", "");
  await tick();
  expect(names()[2]).toBe("mcp");
  children.mock.calls[2][3](null, "", "");
  await tick();
  expect(names()[3]).toBe("mcp-release");
  children.mock.calls[3][3](null, "", "");
  await tick();
  expect(settled).toBe(false);
  children.mock.calls[1][3](new Error("exit"), "", "second assertion");
  await tick();
  expect(names()[4]).toBe("query-json");
  children.mock.calls[4][3](null, "", "");
  await tick();
  expect(names()[5]).toBe("read-wire");
  children.mock.calls[5][3](null, "", "");
  await expect(done).rejects.toThrow(/first assertion[\s\S]*second assertion/);
  expect(children).toHaveBeenCalledTimes(6);
  for (const [i, [bin, args, opts]] of children.mock.calls.entries()) {
    expect(bin).toBe(process.execPath);
    expect(args).toEqual(["--test", expect.stringMatching(/\.test\.cjs$/)]);
    expect(opts).toEqual({ timeout: i < 2 ? 180000 : 170000, maxBuffer: 4194304,
      env: { PATH: process.env.PATH, NODE_ENV: "test" } });
  }
});

it("refuses a new file when the shared MCP deadline has expired", async () => {
  let now = 0;
  const done = qualifyBoundary("mcp", () => now);
  now = 180_001;
  for (const call of children.mock.calls) call[3](null, "", "");
  await expect(done).rejects.toThrow(/deadline/);
  expect(children).toHaveBeenCalledTimes(2);
});

it("retains the combined output limit across children and drains the other slot", async () => {
  const done = qualifyBoundary("read");
  const chunk = "z".repeat(1024 * 1024 + 1);
  for (const call of children.mock.calls) call[3](null, chunk, "");
  await expect(done).rejects.toThrow(/output limit/);
});

it("runs the expiry shard after persistent even on failure, sharing the portability budget", async () => {
  let now = 0;
  const done = qualifyBoundary("portability", () => now);
  expect(names()).toEqual(["persistent", "portability"]);
  now = 19_000;
  children.mock.calls[0][3](new Error("exit"), "persistent error", "");
  await tick();
  expect(names()).toEqual(["persistent", "portability", "portability-expiry"]);
  expect(children.mock.calls[2][2]).toEqual({ timeout: 101000, maxBuffer: 2097152,
    env: { PATH: process.env.PATH, NODE_ENV: "test" } });
  const chunk = "z".repeat(1024 * 1024 + 1);
  children.mock.calls[1][3](null, chunk, "");
  children.mock.calls[2][3](null, chunk, "");
  await expect(done).rejects.toThrow(/persistent error[\s\S]*output limit/);
});

it("keeps the persistent stream limit independent and surfaces both portability failures", async () => {
  const done = qualifyBoundary("portability", () => 0);
  children.mock.calls[0][3](null, "x".repeat(2097152), "");
  await tick();
  children.mock.calls[1][3](new Error("exit"), "main failure", "");
  children.mock.calls[2][3](new Error("exit"), "expiry failure", "");
  await expect(done).rejects.toThrow(/main failure[\s\S]*expiry failure/);
});

it.each([
  ["oauth", "hcp-oauth", ["oauth", "recovery"]],
  ["read", "hcp-read", ["read", "read-recovery"]],
  ["write-http", "hcp-write-http", ["writes"]],
] as const)("preserves %s child coverage and emits only file timings", async (suite, partition, files) => {
  const previous = process.env.CI_SQLITE_PARTITION;
  const output = jest.spyOn(fs, "writeSync").mockReturnValue(0);
  process.env.CI_SQLITE_PARTITION = partition;
  try {
    const done = qualifyBoundary(suite, () => 0);
    expect(names()).toEqual(files);
    for (const call of children.mock.calls) {
      expect(call[2]).toMatchObject({ timeout: 120000, maxBuffer: 2097152 });
      call[3](null, "private data", "sensitive content");
    }
    await done;
    expect(output.mock.calls).toEqual(files.map(file =>
      [1, expect.stringMatching(new RegExp("^hcp-timing: file=" + file + " elapsedMs=\\d+\\n$"))]));
    output.mockImplementation(() => { throw new Error("closed"); });
    children.mockClear();
    const failed = qualifyBoundary(suite);
    for (const call of children.mock.calls) call[3](new Error("exit"), "", "real assertion");
    await expect(failed).rejects.toThrow("real assertion");
  } finally {
    output.mockRestore();
    if (previous === undefined) delete process.env.CI_SQLITE_PARTITION;
    else process.env.CI_SQLITE_PARTITION = previous;
  }
});
