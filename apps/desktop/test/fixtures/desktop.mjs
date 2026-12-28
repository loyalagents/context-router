// Sealed test entry. The operator driver opens a new one-use stdio session
// for each click. No peer survives its step, including the revoke boundary.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { serveDesktop } from "../../src/desktop-mcp.mjs";
import * as review from "../offline/recovery/review.mjs";
export const desktopRehearsal = true;
export const consent = (page, signIn) => review.consent(page, signIn, true);
export const journey = (context) => review.journey(context, true);

export async function exercise(client, action, emit) {
  if (!client.desktop || !client.current()) throw Error("No desktop session");
  const peer = spawn(
    process.execPath,
    [
      "--no-global-search-paths",
      fileURLToPath(new URL("./desktop-peer.mjs", import.meta.url)),
      action,
    ],
    {
      stdio: ["pipe", "pipe", "pipe"],
      env: { LANG: "C", PATH: "" },
      timeout: 16000,
      killSignal: "SIGKILL",
    },
  );
  const closed = new Promise((resolve) =>
    peer.once("close", (code, signal) =>
      resolve(code === 0 && signal === null),
    ),
  );
  const stop = () => {
    client.close();
    if (peer.exitCode === null && peer.signalCode === null)
      peer.kill("SIGKILL");
  };
  peer.once("error", stop);
  let noisy = false;
  peer.stderr.on("data", () => {
    noisy = true;
    stop();
  });
  peer.stderr.once("error", stop);
  const watch = setInterval(() => {
    try {
      if (!client.current()) stop();
    } catch {
      stop();
    }
  }, 250);
  try {
    const answer = await serveDesktop(peer.stdout, peer.stdin, client, action);
    if (!(await closed) || !client.current()) throw Error();
    emit(
      "receipt",
      action === "preference"
        ? "SDK preference verified"
        : action === "work"
          ? "SDK work denial verified"
          : "SDK fresh denial verified",
    );
    return answer;
  } catch {
    stop();
    await closed;
    emit(
      "receipt",
      "SDK failure " +
        (noisy ? "stderr" : (peer.exitCode ?? "interrupted")) +
        " after " +
        client.evidence.length,
    );
    throw Error("Desktop session failed");
  } finally {
    clearInterval(watch);
  }
}
