// The native parent retains wait ownership. Replace this process in place.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import {
  hostInvocation,
  verifyHost,
  verifyUnmanagedHost,
} from "../../../../scripts/hcp/host-boundary.mjs";

const requireValue = (x) => {
  if (!x) throw new Error("Host unavailable");
};
export function confinement(binary, root, ca, port) {
  requireValue(Number.isSafeInteger(port) && port > 1023 && port < 65536);
  const q = JSON.stringify;
  return [
    "(version 1)",
    "(deny default)",
    '(import "dyld-support.sb")',
    "(allow signal (target self))",
    "(allow sysctl-read)",
    "(allow process-exec (literal " + q(binary) + "))",
    '(allow file-read* (subpath "/System/Library") (subpath "/usr/lib") (subpath "/usr/share") (subpath "/private/etc/ssl") (literal "/dev/urandom") (literal "/dev/random") (literal "/private/etc/hosts") (literal ' +
      q(binary) +
      ") (literal " +
      q(ca) +
      "))",
    '(allow file-read* file-write* (literal "/dev/null") (subpath ' +
      q(path.join(root, "profile")) +
      ") (subpath " +
      q(path.join(root, "tmp")) +
      ") (subpath " +
      q(path.join(root, "cwd")) +
      "))",
    '(allow network-outbound (remote tcp "localhost:19443") (remote tcp "localhost:' +
      port +
      '"))',
  ].join("\n");
}
// The pinned host uses its own scratch override before loading settings.
// TMPDIR alone would send that mkdir to a shared per-user directory.
export function guestEnvironment(root, env) {
  return {
    ...env,
    HOME: path.join(root, "profile"),
    CLAUDE_CODE_TMPDIR: path.join(root, "tmp"),
  };
}
export function pinnedInvocation(
  binary,
  { root, caFile, token, local, sessionId, relay, probe },
  instruction,
) {
  requireValue(
    typeof probe === "boolean" &&
      /^host-canary-[\w-]{43}$/.test(local) &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
        sessionId,
      ),
  );
  const modelPort = Number(new URL(relay).port);
  requireValue(
    relay === "http://127.0.0.1:" + modelPort &&
      modelPort !== 19443 &&
      modelPort !== 19444,
  );
  const { args, options } = hostInvocation({
    root,
    binary,
    providerRoot: path.dirname(path.dirname(caFile)),
    issuer: "https://localhost:19443",
    modelPort,
    streaming: true,
    hcpToken: token,
  });
  args[1] = confinement(binary, root, caFile, modelPort);
  args[args.indexOf("--system-prompt") + 1] = instruction;
  const env = guestEnvironment(root, options.env);
  // Bare mode skips automatic context and personal credential discovery.
  // Its API key authenticates only to the owned loopback relay.
  args.splice(
    3,
    0,
    "--effort",
    "high",
    "--bare",
    "--session-id",
    sessionId,
    "--no-chrome",
    "--system-prompt-snapshot",
    "off",
  );
  // A fresh denial must never ask the model for a follow-up explanation.
  if (probe) args.splice(3, 0, "--max-turns", "1");
  Object.assign(env, {
    ANTHROPIC_API_KEY: local,
    CLAUDE_CODE_ATTRIBUTION_HEADER: "0",
    DISABLE_PROMPT_CACHING: "1",
    MAX_THINKING_TOKENS: "0",
    CLAUDE_CODE_DISABLE_ADAPTIVE_THINKING: "1",
    CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: "1",
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
  });
  return { args, env };
}
// Check before enabling the secure field, before reservation and again
// with the real empty working directory immediately before guest launch.
export function verifyPinnedHost(root) {
  const binary = path.join(
    os.userInfo().homedir,
    ".local/share/claude/versions/2.1.299",
  );
  const info = fs.lstatSync(binary);
  requireValue(
    fs.realpathSync(binary) === binary &&
      info.isFile() &&
      info.size === 247931696 &&
      !(info.mode & 0o022),
  );
  fs.accessSync(binary, fs.constants.X_OK);
  verifyHost(binary);
  verifyUnmanagedHost(root);
  return binary;
}
async function main() {
  // The private bootstrap pipe is closed before guest startup.
  const bytes = fs.readFileSync(3);
  fs.closeSync(3);
  requireValue(bytes.length <= 16384);
  const launch = JSON.parse(bytes.toString());
  bytes.fill(0);
  const profile = JSON.parse(
    fs.readFileSync(new URL("../../../../profile.json", import.meta.url)),
  );
  const { relay, caFile, root } = launch;
  requireValue(
    /^http:\/\/127\.0\.0\.1:[0-9]+$/.test(relay) &&
      path.resolve(root) === root &&
      fs.realpathSync(root) === root &&
      fs.realpathSync(caFile) === caFile &&
      createHash("sha256").update(fs.readFileSync(caFile)).digest("hex") ===
        launch.caHash,
  );
  process.chdir(path.join(root, "cwd"));
  if (profile.offline === true) {
    const { peer } = await import("../../test/fixtures/hcp-rehearsal.mjs");
    await peer(launch);
    return;
  }
  requireValue(profile.offline === false && process.argv[2] === "authorized");
  const binary = verifyPinnedHost(process.cwd());
  const { INSTRUCTION } = await import("./conversation.mjs");
  const { args, env } = pinnedInvocation(binary, launch, INSTRUCTION);
  process.execve("/usr/bin/sandbox-exec", ["sandbox-exec", ...args], env);
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  main().catch(() => {
    process.exitCode = 1;
  });
