import { execFile } from "node:child_process";
import { writeSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
const timedSuites = new Set([
  "governance", "notifications", "persistent", "portability",
  "source", "mcp-observer", "source-host", "installed-conversation",
  "installed", "host-helper", "dashboard", "activity",
]);

// Keep separate timeouts, output limits and environments. The next pair may
// start only after both processes settle, including when the first one fails.
export async function qualifyPair(
  first: string,
  second: string,
  limits: { timeout: number; maxBuffer: number },
) {
  const suites = [first, second];
  const results = await Promise.allSettled(
    suites.map(async (suite) => {
      const start = performance.now();
      try {
        await execute(process.execPath, ["--test", join(__dirname, `${suite}.test.cjs`)], {
          ...limits,
          env: { PATH: process.env.PATH, NODE_ENV: "test" },
        });
      } finally {
        if (process.env.CI_SQLITE_PARTITION === "governance" && timedSuites.has(suite)) {
          try {
            const ms = Math.round(performance.now() - start);
            writeSync(1, `hcp-timing: suite=${suite} elapsedMs=${ms}\n`);
          } catch { /* Optional diagnostics must preserve the child result. */ }
        }
      }
    }),
  );
  const failures = results.flatMap((result, i) => {
    if (result.status === "fulfilled") return [];
    const { stdout, stderr } = result.reason;
    return [`HCP ${suites[i]} failed\n${stdout ?? ""}\n${stderr ?? ""}`];
  });
  if (failures.length) throw new Error(failures.join("\n"));
}
