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
function installed(digest) {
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
  const { files, browser } = JSON.parse(
    fs.readFileSync(here("receipt.json"), "utf8"),
  );
  for (const [name, d] of Object.entries(files)) verify(here(name), d);
  check(hash(browser.path) === browser.sha256);
  return { browser, files };
}
function endpoint(access, alive, serve, parse, files, fatal) {
  const pending = new Set(),
    address = here("endpoint");
  check(
    !fs.readdirSync(root).includes("endpoint") &&
      Buffer.byteLength(address) < 104,
  );
  const server = net.createServer({ pauseOnConnect: true }, (socket) => {
    socket.on("error", () => socket.destroy());
    if (!alive() || pending.size >= 8) return socket.destroy();
    pending.add(socket);
    socket.once("close", () => pending.delete(socket));
    const revision = access.revision;
    // The descriptor is passed directly to a native verifier. Do not accept
    // a caller-provided PID, executable name, profile ID or chat name.
    try {
      for (const f of ["verify", "relay"]) verify(here(f), files[f]);
      const child = spawn(here("verify"), [], {
        env: {},
        cwd: root,
        timeout: 2000,
        stdio: [socket, "ignore", "ignore"],
      });
      child.on("error", () => socket.destroy());
      child.once("exit", (status) => {
        if (
          status !== 0 ||
          !alive() ||
          socket.destroyed ||
          access.revision !== revision
        )
          return socket.destroy();
        try {
          socket.setTimeout(20 * 60_000);
          serve(socket, access, parse, alive, fatal);
          socket.resume();
        } catch {
          socket.destroy();
        }
      });
    } catch {
      socket.destroy();
    }
  });
  return {
    server,
    address,
    async close() {
      for (const socket of pending) socket.destroy();
      if (server.listening)
        await new Promise((resolve) => server.close(resolve));
    },
  };
}

export async function start(mode, digest, { headless = false } = {}) {
  process.umask(0o077);
  const pack = installed(digest);
  const [
    { chromium },
    { openProfiles },
    { samples },
    { ProfileAccess },
    { serve },
    { parseRequestJson },
  ] = await Promise.all([
    import("playwright"),
    import("./history.mjs"),
    import("./samples.mjs"),
    import("./access.mjs"),
    import("./protocol.mjs"),
    import("./request.cjs"),
  ]);
  const store = openProfiles(here("profiles"), mode, samples);
  const clock = () => {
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
  };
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
      closed.resolve(!failed && results.every((r) => r.status === "fulfilled"));
    });
    return closed.promise;
  }
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  const onSignal = () => stop();
  // No event loop turn between acquiring ownership and installing handlers.
  for (const sig of signals) process.on(sig, onSignal);
  try {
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
          return access.manage(input);
        } catch {
          stop(true);
          return false;
        }
      },
    );
    await page.evaluate(({ key, view }) => window.startReview(key, view), {
      key: nonce,
      view: access.view(),
    });
    check(!stopped);
    channel = endpoint(access, alive, serve, parseRequestJson, pack.files, () =>
      stop(true),
    );
    channel.server.listen(channel.address);
    await once(channel.server, "listening");
    channel.server.on("error", () => stop(true));
    store.bindEndpoint();
    check(!stopped);
    lastAck = performance.now();
    running = true;
    let last = "";
    async function tick() {
      if (!alive()) return stop(true);
      try {
        const view = access.view();
        const signature =
          view.revision + "/" + view.history.length + "/" + view.lastClose;
        // Require a responsive management document even between changes.
        // A live Chromium process alone doesn't mean Revoke is usable.
        heartbeat = setTimeout(() => stop(true), 2500);
        const response = await page.evaluate(
          (data) => {
            if (data) window.renderReview(data);
            return window.reviewStatus();
          },
          last === signature ? null : view,
        );
        clearTimeout(heartbeat);
        check(alive() && response === view.revision);
        lastAck = performance.now();
        last = signature;
        timer = setTimeout(tick, 350);
      } catch {
        stop(true);
      }
    }
    await tick();
    return { page, stop, closed: closed.promise };
  } catch {
    await stop(true);
    throw Error("Profile review unavailable");
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    check(process.argv.length === 4);
    const session = await start(process.argv[2], process.argv[3]);
    if (!(await session.closed)) throw Error();
  } catch {
    console.error(
      "Profile review stopped. Retain this demo folder and create a new one if necessary.",
    );
    process.exitCode = 1;
  }
}
