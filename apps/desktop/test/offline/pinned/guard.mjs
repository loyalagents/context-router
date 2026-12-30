import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
export function checkOnly(ports) {
  const x = spawnSync(
    "/usr/sbin/lsof",
    ["-nP", ...ports.map((v) => "-iTCP:" + v), "-sTCP:LISTEN", "-Fn"],
    { encoding: "utf8", timeout: 1600, env: { PATH: "/usr/bin:/bin" } },
  );
  if (
    x.error ||
    x.status !== 0 ||
    x.stderr ||
    x.stdout
      .split("\n")
      .filter((line) => line.startsWith("p"))
      .some((line) => line !== "p" + process.pid)
  )
    throw Error("unowned process");
  const names = x.stdout
    .trimEnd()
    .split("\n")
    .filter((line) => line.startsWith("n"))
    .sort();
  if (
    JSON.stringify(names) !==
    JSON.stringify(ports.map((p) => "n127.0.0.1:" + p).sort())
  )
    throw Error("unverified listeners");
}
export async function guard(ports, failed) {
  checkOnly(ports);
  let gone = false,
    closing = false;
  const worker = spawn(join(import.meta.dirname, "guard"), ports.map(String), {
    stdio: ["pipe", "pipe", "ignore"],
    env: { PATH: "" },
  });
  const end = once(worker, "exit");
  worker.once("exit", () => {
    gone = true;
    if (!closing) failed();
  });
  worker.stdin.on("error", () => {
    if (!closing) failed();
  });
  try {
    const result = await Promise.race([
      new Promise((_, reject) =>
        setTimeout(() => reject(Error()), 2200).unref(),
      ),
      once(worker.stdout, "data").then(([d]) => d.toString()),
      end.then(([code]) => {
        throw Error("Guard exit " + code);
      }),
    ]);
    if (!/^ready [1-9][0-9]*\n$/.test(result)) throw Error();

    checkOnly(ports);
    const timer = setInterval(() => {
      try {
        checkOnly(ports);
      } catch {
        failed();
      }
    }, 500);
    return async () => {
      clearInterval(timer);
      try {
        checkOnly(ports);
        if (gone) throw Error("Guard lost");
      } finally {
        closing = true;
        worker.stdin.end();
        const [code] = await end;
        if (code !== 0) throw Error();
      }
    };
  } catch (e) {
    worker.stdin.destroy();
    throw e;
  }
}
