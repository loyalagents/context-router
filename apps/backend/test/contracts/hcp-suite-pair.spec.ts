import { execFile } from "node:child_process";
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
