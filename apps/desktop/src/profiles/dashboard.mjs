// Opt-in, developer checkout only. No installed application, host launch,
// environment-selected profile, persisted MCP credential or test IPC.
import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { createRequire } from "node:module";
import { isDeepStrictEqual } from "node:util";
import { installed, endpoint, sampleClock } from "./main.mjs";
import { serve } from "./protocol.mjs";
import { supervise, trialPreference } from "./supervision.mjs";
import { dashboardInputs } from "./dashboard-inputs.mjs";
import { dashboardAccess } from "./dashboard-access.mjs";

const root = import.meta.dirname;
const check = (ok) => {
  if (!ok) throw Error("Supervised dashboard stopped");
};

async function openDashboard(pack, relay) {
  const { repo, digest } = pack.dashboard;
  check(dashboardInputs(repo) === digest);
  const dir = path.join(repo, "apps/web");
  const require = createRequire(path.join(dir, "package.json"));
  // Load the exact tree in the receipt, regardless of workspace link targets.
  const backend = (file) =>
    require(path.join(repo, "apps/backend/dist", file + ".js"));
  const storage = (name) =>
    backend("infrastructure/storage/sqlite/sqlite-" + name);
  const home = path.join(root, "marina");
  // A second start, interrupted or complete, requires a new private stage.
  fs.mkdirSync(home, { mode: 0o700 });
  const configuration = {
    kind: "sqlite",
    databaseRoot: path.join(home, "data"),
    stateRoot: path.join(home, "identity"),
  };
  const exportRoot = path.join(home, "exports");
  fs.mkdirSync(exportRoot, { mode: 0o700 });
  const web = require("next")({
    dev: false,
    dir,
    hostname: "127.0.0.1",
    port: 0,
  });
  let app;
  const close = async () => {
    try {
      await app?.close();
    } finally {
      await web.close();
    }
  };
  try {
    await web.prepare();
    // Match local-ui.mjs. Load the application graph after Next has
    // initialized its module resolution and before loading storage leaves.
    const { createLocalUiApplication } = backend("bootstrap/local-ui");
    const { createSqliteIdentityRuntime, seedLocalCatalog } =
      storage("local-runtime");
    const { SqliteMcpCredentials } = storage("mcp-credentials");
    const { TemporarySharing } = backend("local-ui/temporary-sharing");
    const { database, service } = createSqliteIdentityRuntime(
      configuration,
      true,
    );
    const { state } = await service.initialize();
    await seedLocalCatalog(database);
    new SqliteMcpCredentials(database, state.principalId).upgrade();
    app = await createLocalUiApplication(configuration, {
      port: 0,
      mcpPort: 0,
      exportRoot,
      relay,
      webHandler: web.getRequestHandler(),
    });
    check(app.mcpPort === 0 && !app.credentials.list().length);
    return {
      close,
      origin: "http://127.0.0.1:" + app.port,
      unlock: () => fs.readFileSync(app.issueUnlock().path, "utf8").trim(),
      // Reopen only the original synthetic database after shutdown. Never
      // bring up the transport, reissue a credential or restore a permission.
      async verifyRestart(expected) {
        const reopened = createSqliteIdentityRuntime(configuration);
        const ready = await reopened.service.verifyReadyState();
        check(
          ready.state.principalId === state.principalId &&
            reopened.database.targetId === database.targetId &&
            !new SqliteMcpCredentials(
              reopened.database,
              state.principalId,
            ).list().length,
        );
        const fresh = new TemporarySharing(
          reopened.database,
          state.principalId,
          Date.now,
          relay,
        );
        try {
          const v = fresh.inspectRelay();
          check(
            v.stage === "idle" &&
              !v.historyGap &&
              v.eligible &&
              isDeepStrictEqual(v.activity, expected),
          );
        } finally {
          fresh.close();
        }
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

// Use the authenticated dashboard forms for the private neighbor and both
// definitions. Leave the final save visible to the operator.
async function prepare(page, ui) {
  const field = (label) => page.getByLabel(label, { exact: true });
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.goto(ui.origin + "/dashboard/schema");
  await field("Unlock token").fill(ui.unlock());
  await click("Unlock local dashboard");
  for (const slug of ["response.format", "work.project"]) {
    await click("+ Add Definition");
    await field("Slug").fill(slug);
    await field("Description").fill("Fictional demo field");
    await click("Create");
    await page.getByText(slug, { exact: true }).waitFor();
  }
  await page.goto(ui.origin + "/dashboard/preferences");
  await field("Slug").fill("work.project");
  await field("Value").fill("Private fictional project 73");
  await click("Save Preference");
  await page
    .getByText('"Private fictional project 73"', { exact: true })
    .waitFor();
  await field("Slug").fill("response.format");
  await field("Value").fill(trialPreference);
}

export async function startDashboard(
  digest,
  { headless = false, control = process.stdin, report = console.log } = {},
) {
  process.umask(0o077);
  const pack = installed(digest);
  check(
    pack.dashboard &&
      process.cwd() === root &&
      process.env.HOME === root &&
      process.env.TMPDIR === root &&
      !control.destroyed &&
      !control.readableEnded,
  );
  check(
    Object.keys(process.env).every((k) =>
      [
        "HOME",
        "PATH",
        "TMPDIR",
        "LANG",
        "DO_NOT_TRACK",
        "__CF_USER_TEXT_ENCODING",
      ].includes(k),
    ),
  );
  Object.assign(process.env, {
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    CONTEXT_ROUTER_WEB_MODE: "local",
    DO_NOT_TRACK: "1",
  });
  const { chromium } = await import("playwright");
  const { parseRequestJson } = await import("./request.cjs");
  let controller,
    browser,
    page,
    ui,
    trial,
    channel,
    timer,
    watchdog,
    deadline = 0,
    stopped = false,
    pending = false,
    lastUpdate = 0,
    lastAck = 0,
    rendered,
    pendingTimer,
    lastMatch = 0;
  function suspend() {
    if (pending || stopped) return;
    pending = true;
    rendered = undefined;
    pendingTimer = setTimeout(abort, 4000);
  }
  const clock = () => sampleClock(pack);
  const closed = Promise.withResolvers();
  const signals = ["SIGHUP", "SIGINT", "SIGTERM"];
  const abort = () => stop(true);
  function stop(failed = false) {
    if (stopped) return closed.promise;
    stopped = true;
    clearTimeout(timer);
    clearTimeout(pendingTimer);
    clearTimeout(watchdog);
    const summary = trial?.close();
    const complete = !!summary?.complete && !failed;
    let expected;
    if (complete) {
      try {
        expected = controller.inspectRelay().activity;
      } catch {
        failed = true;
      }
    }
    // Suspend all sockets synchronously before any asynchronous cleanup.
    void Promise.allSettled([
      channel?.close(),
      browser?.close(),
      ui?.close(),
    ]).then(async (results) => {
      let ok =
        complete && !failed && results.every((r) => r.status === "fulfilled");
      if (ok) {
        try {
          await ui.verifyRestart(expected);
        } catch {
          ok = false;
        }
      }
      for (const sig of signals) process.off(sig, abort);
      process.stdout.off("error", abort);
      report(
        "CLOSED " +
          (summary?.calls ?? 0) +
          " " +
          (summary?.replies ?? 0) +
          (ok ? " COMPLETE REOPEN VERIFIED" : " STOP"),
      );
      closed.resolve(ok);
    });
    return closed.promise;
  }
  const alive = () =>
    !stopped &&
    browser.isConnected() &&
    !page.isClosed() &&
    page.url() === ui.origin + "/dashboard/permissions" &&
    performance.now() - lastAck < 4000;
  const relay = {
    attach(app) {
      controller = app;
    },
    deadline: () => deadline,
    checkApproval() {
      check(alive() && !pending);
      trial.checkApproval(clock());
    },
    revoked() {
      check(pending);
      if (trial.revoked()) channel.close().catch(abort);
    },
  };
  try {
    ui = await openDashboard(pack, relay);
    browser = await chromium.launch({
      headless,
      executablePath: pack.browser.path,
      timeout: 15000,
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      args: [
        "--disable-background-networking",
        "--no-proxy-server",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
      ],
      env: { HOME: root, TMPDIR: root, PATH: "/usr/bin:/bin", LANG: "C" },
    });
    check(browser.version() === pack.browser.version);
    const context = await browser.newContext({
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    page = await context.newPage();
    for (const sig of signals) process.on(sig, abort);
    process.stdout.on("error", abort);
    browser.on("disconnected", abort);
    context.on("page", abort);
    for (const event of ["pageerror", "crash", "close", "frameattached"])
      page.on(event, abort);
    page.setDefaultTimeout(15000);
    await context.route("**/*", (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== ui.origin || url.pathname === "/api/local/logout") {
        abort();
        return route.abort();
      }
      if (
        url.pathname === "/api/local/mcp/temporary" &&
        req.postDataJSON()?.action === "revoke"
      )
        suspend();
      return route.continue();
    });
    await prepare(page, ui);
    report("SAVE FICTIONAL PREFERENCE");
    const ready = async () => {
      await page
        .getByText(JSON.stringify(trialPreference), { exact: true })
        .waitFor({ timeout: 180000 });
      await page.goto(ui.origin + "/dashboard/permissions");
      page.on("framenavigated", abort);
      await page.locator('[data-relay-stage="idle"]').waitFor();
      // Fence as soon as the owned browser observes the click, even if
      // dispatch of the corresponding HTTP request stalls.
      await page.exposeBinding("suspendSharing", suspend);
      await page.evaluate(() => {
        document.addEventListener(
          "click",
          (event) => {
            if (event.target.closest?.("[data-revoke]"))
              void window.suspendSharing();
          },
          true,
        );
      });
      const access = dashboardAccess(controller);
      const v = access.view();
      check(!stopped && !v.history.length && v.state === "locked");
      lastAck = lastMatch = performance.now();
      const displayed = (v) => alive() && !pending && rendered === v.revision;
      trial = supervise({
        control,
        clock,
        stop,
        displayed,
        view: access.view,
        validateProfile: (v) => check(v.eligible && !v.historyGap),
        verifyHistory: access.verifyHistory,
        verifying: () => channel.verifying(),
        report(text) {
          if (text === "ARMED 1") deadline = Date.now() + 720_000;
          report(text);
        },
      });
      channel = endpoint(
        access,
        () => alive() && !pending,
        serve,
        parseRequestJson,
        pack.files,
        abort,
        trial,
      );
      channel.server.listen(channel.address);
      await once(channel.server, "listening");
      channel.server.on("error", abort);
      async function tick() {
        if (!alive()) return abort();
        try {
          const v = access.view();
          trial.observe(v);
          watchdog = setTimeout(abort, 2500);
          const screen = await page.evaluate(() => {
            const panel = document.querySelector("[data-relay-stage]");
            if (!panel || panel.dataset.relayStage === "unknown") return null;
            const revoke = panel.querySelector("[data-revoke]");
            return {
              stage: panel.dataset.relayStage,
              id: panel.dataset.request,
              updates: Number(panel.dataset.updates),
              busy: panel.ariaBusy === "true",
              canRevoke:
                !!revoke && !revoke.disabled && revoke.checkVisibility(),
              events: Array.from(
                panel.querySelectorAll("[data-event]"),
                (el) => [el.dataset.event, el.dataset.permission],
              ),
            };
          });
          clearTimeout(watchdog);
          check(screen && alive() && performance.now() - lastMatch < 4000);
          if (screen.updates > lastUpdate) {
            lastUpdate = screen.updates;
            lastAck = performance.now();
          }
          const matches =
            !screen.busy &&
            screen.stage === v.stage &&
            screen.id === v.id &&
            (v.stage !== "active" || screen.canRevoke) &&
            isDeepStrictEqual(
              screen.events,
              v.activity.map((e) => [e.event, e.id]),
            );
          if (matches && v.revision === access.view().revision) {
            lastMatch = performance.now();
            if (v.stage === "idle" && v.activity[0]?.event === "revoked") {
              clearTimeout(pendingTimer);
              pending = false;
            }
            if (rendered !== v.revision) {
              rendered = v.revision;
              report("DISPLAYED " + v.stage + " " + v.history.length);
            }
            trial.rendered(v);
          } else {
            if (screen.stage === "active" && screen.busy) suspend();
            rendered = undefined;
          }
          timer = setTimeout(tick, 250);
        } catch {
          abort();
        }
      }
      await tick();
      check(!stopped && displayed(v));
      report("READY");
    };
    void ready().catch(abort);
    return { page, stop, closed: closed.promise };
  } catch (error) {
    await stop(true);
    throw error;
  }
}

if (import.meta.main) {
  try {
    check(
      process.argv.length === 3 && process.stdin.isTTY && process.stdout.isTTY,
    );
    const session = await startDashboard(process.argv[2]);
    if (!(await session.closed)) process.exitCode = 1;
  } catch {
    console.error("Dashboard unavailable. Start a fresh private stage.");
    process.exitCode = 1;
  }
}
