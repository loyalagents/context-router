import { execFile } from "node:child_process";
import { writeSync } from "node:fs";
import { join } from "node:path";

// Keep each file in its own process. MCP parity replaces the HTTP helpers
// before loading both read suites, so it must never share a module cache.
const groups = {
  mcp: [["mcp-parity", "mcp", "mcp-release"], ["read-contract", "query-json", "read-wire"]],
  portability: [["persistent", "portability-expiry"], ["portability"]],
  oauth: [["oauth"], ["recovery"]],
  read: [["read"], ["read-recovery"]],
  "write-http": [["writes"]],
};
const partitions = {
  portability: "governance",
  mcp: "hcp-serial", oauth: "hcp-oauth", read: "hcp-read", "write-http": "hcp-write-http",
};

export async function qualifyBoundary(
  suite: keyof typeof groups,
  now = () => performance.now(),
) {
  const deadline = now() + (suite === "mcp" ? 180_000 : 120_000);
  const maxBuffer = (suite === "mcp" ? 4 : 2) * 1024 * 1024;
  let outBytes = 0, errBytes = 0;
  const failures: string[] = [];

  async function runFile(file: string) {
    const start = now();
    const timeout = Math.floor(deadline - start);
    if (timeout <= 0) throw new Error("HCP " + suite + " deadline expired before " + file);
    try {
      await new Promise<void>((resolve, reject) => {
        execFile(process.execPath, ["--test", join(__dirname, file + ".test.cjs")], {
          timeout, maxBuffer, env: { PATH: process.env.PATH, NODE_ENV: "test" },
        }, (error, stdout, stderr) => {
          // Persistent retains its own execFile limit. The two portability
          // files share the original cap even though they use different slots.
          if (file !== "persistent") {
            outBytes += Buffer.byteLength(stdout);
            errBytes += Buffer.byteLength(stderr);
          }
          if (outBytes > maxBuffer || errBytes > maxBuffer) {
            reject(new Error("HCP " + suite + " exceeded its output limit"));
          } else if (error) {
            reject(new Error("HCP " + file + " failed (" + (error.signal ?? error.code ?? "exit") +
              ")\n" + stdout + "\n" + stderr));
          } else resolve();
        });
      });
    } finally {
      if (process.env.CI_SQLITE_PARTITION === partitions[suite]) {
        try {
          const ms = Math.round(now() - start);
          if (Number.isSafeInteger(ms) && ms >= 0 && ms <= 999_999_999)
            writeSync(1, "hcp-timing: " + (suite === "portability" ? "suite=" : "file=") + file + " elapsedMs=" + ms + "\n");
        } catch { /* Optional diagnostics must not change the child result. */ }
      }
    }
  }

  // Keep running the remaining cases after an assertion failure. Both
  // serial groups share the original deadline, even on a slow first file.
  await Promise.all(groups[suite].map(async files => {
    for (const file of files) {
      try { await runFile(file); }
      catch (error) { failures.push(String(error)); }
    }
  }));
  if (failures.length) throw new Error(failures.join("\n"));
}
