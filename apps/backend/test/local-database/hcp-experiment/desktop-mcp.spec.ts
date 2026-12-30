import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

it("qualifies the offline Desktop MCP adapter and diagnostic", async () => {
  try {
    await promisify(execFile)(
      process.execPath,
      ["--test", join(__dirname, "desktop-mcp.test.cjs")],
      {
        timeout: 180_000,
        maxBuffer: 3 * 1024 * 1024,
        env: { PATH: process.env.PATH, NODE_ENV: "test" },
      },
    );
  } catch (error: any) {
    throw new Error(
      `Desktop MCP qualification failed\n${error.stdout ?? ""}\n${error.stderr ?? ""}`,
    );
  }
}, 190_000);
