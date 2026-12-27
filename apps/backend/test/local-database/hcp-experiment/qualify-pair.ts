import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);

// Keep separate timeouts, output limits and environments. The next pair may
// start only after both processes settle, including when the first one fails.
export async function qualifyPair(
  first: string,
  second: string,
  limits: { timeout: number; maxBuffer: number },
) {
  const suites = [first, second];
  const results = await Promise.allSettled(
    suites.map((suite) =>
      execute(process.execPath, ["--test", join(__dirname, `${suite}.test.cjs`)], {
        ...limits,
        env: { PATH: process.env.PATH, NODE_ENV: "test" },
      }),
    ),
  );
  const failures = results.flatMap((result, i) => {
    if (result.status === "fulfilled") return [];
    const { stdout, stderr } = result.reason;
    return [`HCP ${suites[i]} failed\n${stdout ?? ""}\n${stderr ?? ""}`];
  });
  if (failures.length) throw new Error(failures.join("\n"));
}
