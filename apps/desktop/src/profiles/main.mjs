import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const root = import.meta.dirname;
const here = (name) => path.join(root, name);
const check = (ok) => {
  if (!ok) throw Error("Profile review stopped");
};
const hash = (file) =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");
function verify(file, digest) {
  const s = fs.lstatSync(file);
  check(
    s.isFile() &&
      s.nlink === 1 &&
      s.uid === process.getuid() &&
      !(s.mode & 0o277) &&
      fs.realpathSync(file) === file &&
      hash(file) === digest,
  );
}
export function installed(digest) {
  const s = fs.lstatSync(root);
  check(
    /^\/private\/tmp\/cr-profiles-[a-zA-Z0-9]{6}$/.test(root) &&
      s.isDirectory() &&
      s.uid === process.getuid() &&
      (s.mode & 0o7777) === 0o700 &&
      process.execPath === here("node") &&
      process.execArgv.length === 1 &&
      process.execArgv[0] === "--no-global-search-paths",
  );
  verify(here("receipt.json"), digest);
  const { files, browser, dashboard } = JSON.parse(
    fs.readFileSync(here("receipt.json"), "utf8"),
  );
  for (const [name, d] of Object.entries(files)) verify(here(name), d);
  check(hash(browser.path) === browser.sha256);
  return { browser, files, dashboard };
}
export function endpoint(access, alive, serve, parse, files, fatal, trial) {
  let verifying = 0,
    closing;
  const pending = new Set(),
    address = here("endpoint");
  check(
    !fs.readdirSync(root).includes("endpoint") &&
      Buffer.byteLength(address) < 104,
  );
  const server = net.createServer({ pauseOnConnect: true }, (socket) => {
    socket.on("error", () => socket.destroy());
    function reject() {
      socket.destroy();
      if (!closing) trial?.abort();
    }
    if (closing || !alive() || pending.size >= 8) return reject();
    pending.add(socket);
    socket.once("close", () => pending.delete(socket));
    // The descriptor is passed directly to a native verifier. Do not accept
    // a caller-provided PID, executable name, profile ID or chat name.
    try {
      const revision = access.revision;
      for (const f of ["verify", "relay"]) verify(here(f), files[f]);
      const child = spawn(here("verify"), [], {
        env: {},
        cwd: root,
        timeout: 2000,
        stdio: [socket, "ignore", "ignore"],
      });
      verifying++;
      child.on("error", reject);
      child.once("exit", (status) => {
        verifying--;
        try {
          if (
            closing ||
            status !== 0 ||
            !alive() ||
            socket.destroyed ||
            access.revision !== revision
          )
            return reject();
          socket.setTimeout(20 * 60_000);
          serve(socket, access, parse, alive, fatal, trial);
          socket.resume();
        } catch {
          reject();
        }
      });
    } catch {
      reject();
    }
  });
  return {
    server,
    address,
    verifying: () => verifying !== 0,
    close() {
      // An early revoke retires the entire transport before the window
      // closes. The final shutdown must await that same close operation.
      closing ??= new Promise((resolve, reject) => {
        for (const socket of pending) socket.destroy();
        if (!server.listening) return resolve();
        server.close((err) => (err ? reject(err) : resolve()));
      });
      return closing;
    },
  };
}

export function sampleClock(pack) {
  verify(here("verify"), pack.files.verify);
  const elapsed = Number(
    execFileSync(here("verify"), ["clock"], {
      env: {},
      cwd: root,
      timeout: 2000,
      encoding: "utf8",
    }),
  );
  check(Number.isSafeInteger(elapsed) && elapsed > 0);
  return { wall: Date.now(), elapsed };
}

export async function start(
  mode,
  digest,
  { headless = false, control = process.stdin, report = console.log } = {},
) {
  const supervised = mode === "supervise";
  process.umask(0o077);
  const pack = installed(digest);
  check(!pack.dashboard);
  const [
    { chromium },
    { openProfiles },
    { samples },
    { ProfileAccess },
    { serve },
    { parseRequestJson },
    { preflight, supervise },
  ] = await Promise.all([
    import("playwright"),
    import("./history.mjs"),
    import("./samples.mjs"),
    import("./access.mjs"),
    import("./protocol.mjs"),
    import("./request.cjs"),
    import("./supervision.mjs"),
  ]);
  const store = openProfiles(
    here("profiles"),
    supervised ? "open" : mode,
    samples,
  );
  const clock = () => sampleClock(pack);
  let access;
  try {
    access = new ProfileAccess(store, clock);
  } catch (error) {
    store.abandon();
    throw error;
  }
  const closed = Promise.withResolvers();
  let browser,
    page,
    channel,
    trial,
    pendingRevoke,
    timer,
    heartbeat,
    lastAck,
    stopped = false,
    running = false;
  const alive = () =>
    running &&
    !stopped &&
    performance.now() - lastAck < 3000 &&
    browser.isConnected() &&
    !page.isClosed() &&
    page.url() === "about:blank";
  function stop(failed = false) {
    if (stopped) return closed.promise;
    stopped = true;
    const summary = trial?.close();
    if (trial) process.stdout.off("error", trial.abort);
    clearTimeout(timer);
    clearTimeout(heartbeat);
    try {
      access.retire();
    } catch {
      failed = true;
    }
    Promise.allSettled([channel?.close(), browser?.close()]).then((results) => {
      for (const sig of signals) process.off(sig, onSignal);
      try {
        access.close();
      } catch {
        failed = true;
      }
      const clean = !failed && results.every((r) => r.status === "fulfilled");
      if (summary) {
        const { calls, replies, complete } = summary;
        const result = complete && clean ? "COMPLETE" : "STOP";
        if (replies === 3 && !summary.revocationConfirmed)
          report("REVOCATION UNCONFIRMED");
        report(`CLOSED ${calls} ${replies} ${result}`);
      }
      closed.resolve(clean && (!summary || summary.complete || !summary.calls));
    });
    return closed.promise;
  }
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  const onSignal = () => stop();
  // No event loop turn between acquiring ownership and installing handlers.
  for (const sig of signals) process.on(sig, onSignal);
  try {
    if (supervised) {
      try {
        preflight(store);
      } catch (error) {
        report(
          "STOP Check the saved Marina preference, sharing rule and empty Activity in both profiles.",
        );
        throw error;
      }
    }
    const home = fs.mkdtempSync(here("browser-"));
    browser = await chromium.launch({
      executablePath: pack.browser.path,
      headless,
      timeout: 15000,
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      args: [
        "--disable-background-networking",
        "--no-proxy-server",
        "--host-resolver-rules=MAP * ~NOTFOUND",
      ],
      env: { HOME: home, TMPDIR: home, PATH: "/usr/bin:/bin", LANG: "C" },
    });
    if (stopped) {
      await browser.close();
      throw Error("Stopped during startup");
    }
    check(browser.version() === pack.browser.version);
    const context = await browser.newContext({
      offline: true,
      serviceWorkers: "block",
      acceptDownloads: false,
      viewport: { width: 1080, height: 790 },
    });
    await context.route("**/*", (route) => route.abort());
    page = await context.newPage();
    await page.setContent(fs.readFileSync(here("profile.html"), "utf8"));
    page.on("close", () => stop());
    for (const event of [
      "crash",
      "popup",
      "framenavigated",
      "frameattached",
      "pageerror",
    ])
      page.on(event, () => stop(true));
    browser.on("disconnected", () => stop(true));
    context.on("page", () => stop(true));
    const nonce = randomUUID();
    await page.exposeBinding(
      "profileAction",
      ({ page: source, frame }, key, input) => {
        if (
          !alive() ||
          source !== page ||
          frame !== page.mainFrame() ||
          key !== nonce
        )
          return false;
        try {
          if (
            supervised &&
            !["allow", "decline", "revoke"].includes(input?.action)
          )
            return false;
          const ok = access.manage(input, trial?.checkApproval);
          if (ok && input.action === "revoke" && trial?.revoked()) {
            channel.close().catch(() => stop(true));
          }
          return ok;
        } catch {
          stop(true);
          return false;
        }
      },
    );
    await page.evaluate(
      ({ key, view, supervised }) => window.startReview(key, view, supervised),
      {
        supervised,
        key: nonce,
        view: access.view(),
      },
    );
    check(!stopped);
    let last = "",
      displayed = "";
    // Idle discovery peers can change the disconnect notice without changing
    // the displayed permission, preference or Activity.
    const signature = (v) => v.revision + "/" + v.history.length;
    if (supervised) {
      check(!control.destroyed && !control.readableEnded);
      trial = supervise({
        control,
        report,
        clock,
        stop,
        view: () => access.view(),
        displayed: (v) => alive() && signature(v) === displayed,
        verifyHistory: store.verifyHistory,
        verifying: () => channel.verifying(),
      });
      process.stdout.on("error", trial.abort);
    }
    channel = endpoint(
      access,
      () => alive() && pendingRevoke?.revision !== access.revision,
      serve,
      parseRequestJson,
      pack.files,
      () => stop(true),
      trial,
    );
    channel.server.listen(channel.address);
    await once(channel.server, "listening");
    channel.server.on("error", () => stop(true));
    store.bindEndpoint();
    check(!stopped);
    lastAck = performance.now();
    running = true;
    async function tick() {
      if (!alive()) return stop(true);
      try {
        const view = access.view();
        trial?.observe(view);
        if (trial?.endedEarly) view.endedEarly = true;
        const next = signature(view) + "/" + view.lastClose;
        // Require a responsive management document even between changes.
        // A live Chromium process alone doesn't mean Revoke is usable.
        heartbeat = setTimeout(() => stop(true), 2500);
        const response = await page.evaluate(
          (data) => {
            if (data) window.renderReview(data);
            return window.reviewStatus();
          },
          last === next ? null : view,
        );
        clearTimeout(heartbeat);
        check(
          alive() &&
            response?.revision === view.revision &&
            typeof response.revoking === "boolean",
        );
        lastAck = performance.now();
        // If the click reached the screen but its binding stalled, suspend
        // transport on that revision and stop even if heartbeats continue.
        if (response.revoking && access.revision === view.revision) {
          check(view.state === "active");
          if (pendingRevoke?.revision !== view.revision)
            pendingRevoke = { revision: view.revision, since: lastAck };
          check(lastAck - pendingRevoke.since < 3000);
        } else pendingRevoke = undefined;
        last = next;
        displayed = signature(view);
        trial?.rendered(view);
        timer = setTimeout(tick, 350);
      } catch {
        stop(true);
      }
    }
    await tick();
    if (supervised && !stopped) report("READY");
    return { page, stop, closed: closed.promise };
  } catch {
    await stop(true);
    throw Error("Profile review unavailable");
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    check(process.argv.length === 4);
    if (process.argv[2] === "supervise") {
      check(process.stdin.isTTY && process.stdout.isTTY);
    }
    const session = await start(process.argv[2], process.argv[3]);
    if (!(await session.closed)) throw Error();
  } catch {
    console.error(
      "Profile review stopped. Retain this demo folder and create a new one if necessary.",
    );
    process.exitCode = 1;
  }
}
