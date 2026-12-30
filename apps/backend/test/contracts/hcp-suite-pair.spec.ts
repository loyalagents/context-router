import { execFile } from "node:child_process";
import fs from "node:fs";
import { qualifyPair } from "../local-database/hcp-experiment/qualify-pair";

jest.mock("node:child_process", () => ({ execFile: jest.fn() }));

it("waits for both HCP files after a failure and reports both diagnostics", async () => {
  const children = jest.mocked(execFile);
  const limits = { timeout: 120_000, maxBuffer: 2 * 1024 * 1024 };
  let settled = false;
  const result = qualifyPair("first", "second", limits).finally(() => {
    settled = true;
  });
  expect(children).toHaveBeenCalledTimes(2);
  const [first, second] = children.mock.calls;
  for (const [, , options] of children.mock.calls) {
    expect(options).toMatchObject(limits);
  }
  const firstError = Object.assign(new Error(), { stdout: "first assertion" });
  first[3](firstError, firstError.stdout, "");
  await new Promise((resolve) => setImmediate(resolve));
  expect(settled).toBe(false);
  const secondError = Object.assign(new Error(), { stderr: "second assertion" });
  second[3](secondError, "", secondError.stderr);
  await expect(result).rejects.toThrow(/first assertion[\s\S]*second assertion/);
});

it("times each governance child at settlement without logging private output or changing failures", async () => {
  const children = jest.mocked(execFile).mockClear();
  const output = jest.spyOn(fs, "writeSync").mockReturnValue(0);
  const previous = process.env.CI_SQLITE_PARTITION;
  process.env.CI_SQLITE_PARTITION = "governance";
  try {
    const limits = { timeout: 120_000, maxBuffer: 2 * 1024 * 1024 };
    const result = qualifyPair("governance", "notifications", limits);
    children.mock.calls[1][3](null, "sensitive contents", "");
    await new Promise((resolve) => setImmediate(resolve));
    expect(output.mock.calls).toEqual([
      [1, expect.stringMatching(/^hcp-timing: suite=notifications elapsedMs=\d+\n$/)],
    ]);
    output.mockImplementation(() => { throw new Error("closed"); });
    const failure = Object.assign(new Error(), { stderr: "original failure" });
    children.mock.calls[0][3](failure, "", failure.stderr);
    await expect(result).rejects.toThrow(/original failure/);
    expect(output.mock.calls[1][1]).toMatch(/^hcp-timing: suite=governance elapsedMs=\d+\n$/);
  } finally {
    output.mockRestore();
    if (previous === undefined) delete process.env.CI_SQLITE_PARTITION;
    else process.env.CI_SQLITE_PARTITION = previous;
  }
});
