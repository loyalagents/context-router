// One private installed generation, launched only by the verified native owner.
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { frames } from "./frames.mjs";
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import {
  openInstance,
  prerequisites,
  MissingPrerequisite,
} from "./instance.mjs";
import { verifyPinnedHost } from "./host.mjs";
import { connect } from "./discovery.mjs";
import { Conversation, PinnedConversation, CHECK } from "./conversation.mjs";
import { openSourceBrowser } from "../../../web/hcp-source-browser.mjs";
import { startModelRelay } from "../../../../scripts/hcp/model-relay.mjs";
import { observeMcp } from "../../../../scripts/hcp/mcp-observer.mjs";
import { checkRetainedHostFiles } from "../../../../scripts/hcp/host-boundary.mjs";
import { assertNoSecrets } from "../../../../scripts/hcp/trial-protocol.mjs";
const require = createRequire(import.meta.url);
const {
  readSource,
  inspectInstalled,
  initializeInstalled,
  serveInstalled,
} = require("../../../backend/dist/infrastructure/hcp-experiment/source.js");
const [mode, root, generation, permission, packageId] = process.argv.slice(2);
const profile = JSON.parse(
  fs.readFileSync(new URL("../../../../profile.json", import.meta.url)),
);
const offline = profile.offline;
const local = offline === false || profile.localReview === true;
const expectedProfile =
  local && offline ? { offline: true, localReview: true } : { offline };
if (
  typeof offline !== "boolean" ||
  JSON.stringify(profile) !== JSON.stringify(expectedProfile) ||
  permission !== (local ? "local" : "inspect")
)
  throw Error("Invalid demo profile");
const test =
  offline === true
    ? await import("../../test/fixtures/hcp-rehearsal.mjs")
    : undefined;
// Only the separately sealed local test fixture provides the stdio peer.
const desktop = offline && local && test?.desktopRehearsal === true;
const clientProfile = desktop
  ? "desktop-rehearsal"
  : local
    ? "local-review"
    : "claude-code";
const requireHost = false; // Only the separate pinned test driver enables this.
const base = "https://localhost:19443",
  callback = "https://127.0.0.1:19444/callback";
let plan, reviewClient, localAction;
const check = (v) => {
  if (!v) throw new Error("HCP demo stopped");
};
function emit(kind, message = "", more = {}) {
  const line = JSON.stringify({ generation, kind, message, ...more }) + "\n";
  check(Buffer.byteLength(line) <= 16384);
  if (!parentLost && !process.stdout.destroyed) process.stdout.write(line);
}
const status = (m) => emit("status", m);
const pause = (n) => new Promise((r) => setTimeout(r, n));
function bounded(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, j) => {
      timer = setTimeout(() => j(new Error("Timeout")), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
let parentLost = false,
  owner,
  verifyProvider;
const supervisor = path.join(path.dirname(root), "supervisor.active");
function ownership() {
  const st = fs.lstatSync(supervisor);
  check(
    st.isFile() &&
      st.nlink === 1 &&
      (st.mode & 0o7777) === 0o600 &&
      st.uid === process.getuid(),
  );
  return String(st.dev) + ":" + String(st.ino);
}
function verify() {
  try {
    instance.assertOwned();
    check(!parentLost && owner === ownership());
    verifyProvider?.();
  } catch {
    fail();
    throw Error("Lost owner");
  }
}
let instance,
  source,
  provider,
  browser,
  fixture,
  approval,
  auth,
  flow,
  host,
  opening,
  connecting,
  draining,
  stopping = false,
  failed = false;
let subscription,
  openssl,
  attempt = false,
  pending = false,
  management = "/manage/entries",
  deferredAction,
  busy = false;
let state = "starting",
  monitor,
  timer;
const observed = [];
const budget = { count: 0 },
  cancel = new AbortController();
const session = () => provider?.installed;
const selected = () => auth?.grantId ?? session().approved?.grantId;
const route = (type) =>
  type === "memories"
    ? "/manage/entries"
    : "/manage" +
      (type === "activity" ? "/audit" : "") +
      (selected()
        ? "?grantId=" + encodeURIComponent(selected())
        : type === "activity"
          ? ""
          : "?status=all");
async function pageForDemo() {
  check(!stopping);
  if (browser && !browser.page.isClosed()) return browser.page;
  if (!opening)
    opening = (async () => {
      await browser?.close();
      verify();
      prerequisites(chromium.executablePath());
      const opened = await openSourceBrowser(instance.sandbox, {
        installed: true,
        headless: !!test,
        callbackAllowed: () => pending && !stopping,
      });
      browser = opened;
      opened.page.once("close", () => {
        if (browser === opened && !stopping)
          void terminate(
            "Browser closed. Reopen management to inspect access.",
          );
      });
      opened.context.once("close", () => {
        if (browser === opened && !stopping)
          void terminate("Browser stopped. Inspect current grants.");
      });
      return opened.page;
    })().finally(() => {
      opening = undefined;
    });
  return opening;
}
async function navigate(target) {
  check(!pending && !stopping);
  management = target;
  const page = await pageForDemo();
  await page.goto(base + target);
  await page.bringToFront();
}
async function signIn() {
  verify();
  const page = browser.page,
    url = new URL(page.url());
  check(url.origin === base && page.mainFrame() === page.frames()[0]);
  const m = /^\/interaction\/([\w-]+)$/.exec(url.pathname);
  if (m) check(pending && session().isLogin(m[1]));
  else check(!pending && url.pathname.startsWith("/manage"));
  const action = m ? url.pathname + "/login" : "/manage/login";
  const form = page.locator('body[data-stage="login"] form');
  check(
    (await form.count()) === 1 &&
      (await form.getAttribute("method")) === "post" &&
      (await form.getAttribute("action")) === action,
  );
  // Check and submit in the same document task. Never return form fields to the UI.
  await form.evaluate(
    (f, { action, href, value }) => {
      if (
        location.href !== href ||
        window !== top ||
        f.action !== location.origin + action ||
        f.method !== "post" ||
        !f.elements.csrf?.value ||
        f.elements.credential?.type !== "password"
      )
        throw new Error();
      f.elements.credential.value = value;
      f.requestSubmit();
    },
    { action, href: url.href, value: source.humanCredential },
  );
  if (!m) {
    await page.waitForURL(base + "/manage");
    if (management !== "/manage") await navigate(management);
  }
}
// Only a proven conflict before SQLite admission is retryable. If a
// competing bind wins later, normal uncertain-shutdown rules still apply.
async function portAvailable() {
  const probe = net.createServer((socket) => socket.destroy());
  return new Promise((resolve, reject) => {
    probe.once("error", (e) =>
      e.code === "EADDRINUSE" ? resolve(false) : reject(e),
    );
    probe.listen(19443, "127.0.0.1", () =>
      probe.close((e) => (e ? reject(e) : resolve(true))),
    );
  });
}
const hostUnavailable =
  "Pinned Claude Code unavailable or managed. Check the installation and reopen. Management remains available.";
function hostReady() {
  if (!requireHost) return true;
  try {
    verifyPinnedHost(root);
    return true;
  } catch {
    attempt = true;
    return false;
  }
}
async function initialize() {
  process.umask(0o077);
  check(/^[0-9A-F-]{36}$/.test(generation));
  if (local) {
    const { readPlan } = await import("./plan.mjs");
    plan = readPlan(
      fs.readFileSync(new URL("../../../../plan.json", import.meta.url)),
    );
  }
  owner = ownership();
  instance = openInstance(root, mode, { offline, packageId });
  let seal = instance.seal;
  if (mode === "create") {
    openssl = prerequisites(chromium.executablePath());
    seal = await initializeInstalled(
      instance.sandbox,
      async (review) => {
        check(!stopping);
        if (test) return "approve " + review.digest;
        const waiting = Promise.withResolvers();
        const expires = Date.now() + 300000;
        approval = { ...waiting, digest: review.digest, expires };
        emit(
          "review",
          JSON.stringify(review.fixtures, null, 2) +
            "\nSynthetic subject · expires within five minutes\n" +
            review.digest,
          { digest: review.digest, expires },
        );
        try {
          const value = await bounded(waiting.promise, 300000);
          verify();
          check(!stopping && Date.now() < expires);
          return value;
        } finally {
          approval = undefined;
        }
      },
      openssl,
      19443,
      19444,
      clientProfile,
    );
    instance.publish(seal);
  }
  check(!stopping);
  source = inspectInstalled(instance.sandbox, seal, clientProfile);
  check(
    source.descriptor.configuration.issuer === base &&
      source.descriptor.configuration.clients[0].redirectUri === callback,
  );
  verifyProvider = () => {
    const latest = readSource(instance.sandbox);
    check(
      JSON.stringify(latest.descriptor) === JSON.stringify(source.descriptor) &&
        latest.humanCredential === source.humanCredential,
    );
  };
  verify();
  if (mode === "open") {
    try {
      openssl = prerequisites(chromium.executablePath());
    } catch (error) {
      if (!(error instanceof MissingPrerequisite)) throw error;
      return "Prerequisite unavailable";
    }
    if (!(await portAvailable())) return "Provider port busy";
    verify();
    check(!stopping);
  }
  provider = await serveInstalled(instance.sandbox, seal, clientProfile);
  session().guardReads((token, name, args) => {
    const active = host;
    try {
      verify();
      if (local) {
        check(reviewClient);
        return reviewClient.admit(token, name, args);
      }
      check(
        active && active.launched && !active.ending && auth?.token === token,
      );
      return active.conversation.admit(name, args);
    } catch {
      if (local) void terminate("Unexpected read. Inspect Activity.");
      if (active) {
        active.invalid = true;
        void terminate("Unexpected tool request. No retry.");
      }
      throw Error("Unexpected read");
    }
  });
  session().onRevoke = () => {
    if (
      local &&
      reviewClient?.prepared &&
      state === "prepared" &&
      reviewClient.current()
    ) {
      state = "revoked";
      emit(
        "clear",
        "Grant revoked. Choose Check again for one fresh preference request.",
      );
      emit("step", "check");
      return;
    }
    if (host?.probe && state === "prepared" && Date.now() < auth.until) {
      state = "revoked";
      status("Grant revoked. Choose Check again for one fresh request.");
      return;
    }
    void terminate("Grant revoked. Conversation closed.", true);
  };
  monitor = setInterval(() => {
    try {
      verify();
      if (Date.now() >= session().expires) {
        void shutdown();
        return;
      }
      if (reviewClient && !reviewClient.current())
        void terminate("Access ended. Inspect Activity.");
      if (pending && !session().waiting())
        void terminate(
          "Authorization expired or incomplete. Inspect Grants before reconnecting.",
        );
      if (
        host &&
        !host.ending &&
        (!host.current() || Date.now() >= host.conversation.useUntil)
      )
        void terminate("Access ended. Inspect the grant and Activity.");
    } catch {
      void terminate("Access unavailable. Inspect the grant and Activity.");
    }
  }, 500);
  await pageForDemo();
  state = "ready";
  emit(
    "ready",
    hostReady()
      ? "Demo ready. Choose Sign in if prompted, then review your two memories."
      : hostUnavailable,
  );
}
async function authorize() {
  check(
    !attempt &&
      state === "ready" &&
      !stopping &&
      browser &&
      !browser.page.isClosed(),
  );
  verify();
  if (!hostReady()) {
    status(hostUnavailable);
    return;
  }
  attempt = true;
  state = "authorizing";
  try {
    if (!local) {
      check(test && offline && permission === "inspect");
      subscription = test.canary;
    }
    cancel.signal.throwIfAborted();
    status("Checking the provider and requested access…");
    flow = await connect(source, session(), cancel.signal, clientProfile);
    cancel.signal.throwIfAborted();
    pending = true;
    const page = browser.page;
    status(
      "Sign in again if asked. Review the exact grant or decline in the demo browser.",
    );
    const navigation = page
      .goto(flow.url, { waitUntil: "commit", timeout: 15000 })
      .then(
        () => new Promise(() => {}),
        async () => {
          await pause(500);
          throw new Error("Navigation interrupted");
        },
      );
    if (test) void test.consent(page, signIn).catch(() => cancel.abort());
    const aborted = new Promise((_, reject) =>
      cancel.signal.addEventListener("abort", () => reject(new Error()), {
        once: true,
      }),
    );
    const accepted = await Promise.race([flow.wait, navigation, aborted]);
    cancel.signal.throwIfAborted();
    session().pending();
    auth = {
      ...(local
        ? { token: accepted.token, grantId: accepted.grantId }
        : accepted),
      until: session().current(accepted.token),
    };
    await page.waitForURL(callback, {
      waitUntil: "domcontentloaded",
      timeout: 10000,
    });
    pending = false;
    await flow.close();
    flow = undefined;
    await navigate(route("grant"));
    cancel.signal.throwIfAborted();
    if (local) {
      const { LocalReview } = await import("./local-review.mjs");
      cancel.signal.throwIfAborted();
      reviewClient = new LocalReview(
        source,
        session(),
        auth,
        plan,
        verify,
        clientProfile,
      );
      await reviewClient.list();
      check(reviewClient.current());
      state = "connected";
      status(
        "Connected locally. Choose Read preference to find and open one match.",
      );
      emit("step", "preference");
      return;
    }
    if (test) fixture = await test.service(root, openssl);
    await startHost(false);
  } catch (e) {
    const messages = {
      access_denied: "Access declined. No client connection.",
      invalid_request: "Invalid authorization request.",
      invalid_scope: "Requested scope refused.",
      invalid_target: "Provider resource refused.",
      invalid_authorization_details: "Requested permission refused.",
      unavailable:
        "Grant inspection unavailable. Inspect restrictions or revoke.",
    };
    await terminate(
      Object.hasOwn(messages, e.cause)
        ? messages[e.cause]
        : "Connection incomplete. Your decision may already be saved. Open Grants and check Activity before trying again.",
    );
    if (test) throw e;
  }
}
function observe(run, event, wire) {
  try {
    check(host === run && !run.ending);
    const outcome = run.conversation.observe(event, wire);
    if (test) observed.push(outcome);
    if (outcome === "connected") {
      check(state === "launching");
      state = run.probe ? "prepared" : "connected";
      status(
        run.probe
          ? "Clean host ready. Revoke the grant in the browser."
          : "Connected. Type a synthetic question or edit a suggestion.",
      );
    } else if (outcome === "revoked") {
      run.confirmDenial = true;
      void terminate(
        "Fresh preference request denied · 401 · revoked. No previous conversation was reused.",
      );
    } else if (outcome !== "discovered") {
      const label =
        outcome === "query"
          ? "Preference query · one result"
          : outcome === "get"
            ? "Opened returned preference"
            : outcome === "empty"
              ? "No matching preference"
              : event.status === 403
                ? "Work context denied · 403"
                : "Entry unavailable";
      emit("outcome", label);
    }
  } catch {
    run.invalid = true;
    void terminate("Tool access denied or unavailable. Inspect Activity.");
  }
}
async function startHost(probe) {
  check(!local && offline && test && permission === "inspect");
  verify();
  cancel.signal.throwIfAborted();
  check(
    !host && auth && subscription && Date.now() < session().current(auth.token),
  );
  state = "launching";
  const index = probe ? 1 : 0,
    guest = fs.mkdtempSync(path.join(root, "guest-"));
  for (const name of ["cwd", "profile", "tmp"])
    fs.mkdirSync(path.join(guest, name), { mode: 0o700 });
  const relayCanary = "host-canary-" + randomBytes(32).toString("base64url");
  const secrets = [
    ...auth.secrets,
    relayCanary,
    subscription,
    source.humanCredential,
  ];
  const current = () => {
    verify();
    if (
      stopping ||
      cancel.signal.aborted ||
      Date.now() >= auth.until ||
      host !== run ||
      run.ending
    )
      return false;
    if (probe && session().revoked === auth.grantId)
      return state === "revoked" || state === "checking";
    return Date.now() < session().current(auth.token);
  };
  const run = {
    index,
    probe,
    current,
    guest,
    secrets,
    done: Promise.withResolvers(),
    conversation:
      !test || test.pinned === true
        ? new PinnedConversation(current, budget, probe)
        : new Conversation(current, budget, probe),
  };
  host = run;
  if (test)
    check(
      /^https:\/\/localhost:\d+$/.test(fixture.upstream.origin) &&
        fixture.upstream.ca &&
        fixture.upstream.lookup,
    );
  run.relay = await startModelRelay({
    subscription,
    localToken: relayCanary,
    secrets,
    conversation: run.conversation,
    upstream: fixture.upstream,
    onStop: () => {
      if (!run.ending) void terminate("Model connection stopped. No retry.");
    },
  });
  if (!current()) {
    await run.relay.close();
    throw new Error("Closed");
  }
  run.stream = new net.Socket({ fd: 8 + index * 2 });
  run.errors = new net.Socket({ fd: 9 + index * 2 });
  const uninspectable = () => {
    run.invalid = true;
    fail();
  };
  run.stderr = frames(run.errors, 0, uninspectable, uninspectable);
  run.stdout = frames(
    run.stream,
    2 ** 20,
    (event) => {
      assertNoSecrets(event, secrets);
      check(!run.conversation.terminal);
      check(
        ["system", "assistant", "user", "result", "rate_limit_event"].includes(
          event.type,
        ),
      );
      if (event.type === "result" && probe) {
        check(
          run.confirmDenial &&
            run.ending &&
            run.conversation instanceof PinnedConversation,
        );
        run.conversation.finishProbe(event);
        return;
      }
      if (event.type === "result" && run.ending && run.dropResult) {
        run.dropResult(event);
        return;
      }
      if (event.type === "result") {
        check(!event.is_error && !probe && current());
        emit("answer", "Claude Code · " + run.conversation.acceptResult(event));
        clearTimeout(timer);
        status("Ready for another synthetic question.");
      }
    },
    uninspectable,
  );
  run.observer = observeMcp(base, (e, w) => observe(run, e, w), auth.token);
  verify();
  run.launched = true;
  emit("launch", "", {
    index,
    expires: Math.min(Date.now() + 5000, auth.until),
    config: {
      caFile: path.join(instance.sandbox, "tls/ca.pem"),
      caHash: createHash("sha256").update(source.tls.ca).digest("hex"),
      root: guest,
      relay: run.relay.origin,
      probe,
      sessionId: run.conversation.sessionId,
      local: relayCanary,
      token: auth.token,
    },
  });
  timer = setTimeout(() => {
    if (state === "launching") void terminate("Host connection timed out.");
  }, 30000);
}
async function stopHost() {
  const run = host;
  if (!run) return;
  if (run.closing) return run.closing;
  // Only a completed chat handoff or proven denial requires a fully
  // matched relay receipt. An ordinary Cancel can interrupt a pending send.
  const preparing = state === "preparing";
  run.ending = true;
  clearTimeout(timer);
  run.conversation.close();
  run.relay?.cancel();
  run.closing = (async () => {
    try {
      if (run.launched && !run.exited && !parentLost)
        emit("stop-host", "", {
          index: run.index,
          termExit: !test || test.handlesTerm === true ? 143 : 0,
        });
      const proofs = await bounded(
        Promise.allSettled([
          run.launched ? run.done.promise : undefined,
          run.stdout,
          run.stderr,
        ]),
        8500,
      );
      check(
        !parentLost &&
          proofs.every((p) => p.status === "fulfilled" && p.value !== false),
      );
    } finally {
      // Keep the latched listener on its assigned port through native reap.
      // A released port could otherwise be claimed during guest shutdown.
      try {
        await bounded(run.relay?.close(), 750);
      } catch {
        run.invalid = true;
      }
      run.observer?.close();
      run.stream?.destroy();
      run.errors?.destroy();
      if (host === run) host = undefined;
      checkRetainedHostFiles(run.guest, run.secrets, true);
    }
    check(!run.invalid && !failed);
    if (
      (preparing || run.confirmDenial) &&
      run.conversation instanceof PinnedConversation
    ) {
      const receipt = run.relay.receipt;
      const expected = run.confirmDenial ? 1 : budget.count;
      check(
        receipt.latched &&
          !receipt.malformed &&
          receipt.arrivals === expected &&
          receipt.upstreamSends === expected &&
          receipt.requests.length === expected,
      );
    }
    if (run.confirmDenial)
      emit("outcome", "Fresh preference request denied · 401 · revoked");
  })().catch((error) => {
    // Manual Prepare and shutdown share the very same irreversible proof.
    failed = true;
    throw error;
  });
  return run.closing;
}
async function prepare() {
  check(
    state === "connected" &&
      host?.conversation.phase === "idle" &&
      budget.count < 12,
  );
  state = "preparing";
  emit("clear", "Closing the conversation before the fresh check.");
  await stopHost();
  await navigate(route("grant"));
  await startHost(true);
}
function send(text) {
  const probe = state === "revoked";
  check(probe || state === "connected");
  const v = probe ? CHECK : text;
  assertNoSecrets(v, host.secrets);
  host.conversation.send(v);
  if (probe) state = "checking";
  clearTimeout(timer);
  timer = setTimeout(
    () => void terminate("No completed answer. No automatic retry."),
    90000,
  );
  host.stream.write(
    JSON.stringify({ type: "user", message: { role: "user", content: v } }) +
      "\n",
  );
  if (!test && !probe) emit("outcome", "You · " + v);
  status(probe ? "Checking access…" : "Waiting for Claude Code…");
}
async function terminate(message, discardPending = false) {
  if (draining) return draining;
  if (
    discardPending &&
    host &&
    !host.ending &&
    !host.probe &&
    state === "connected"
  )
    host.dropResult = host.conversation.pendingResult();
  state = "ending";
  deferredAction = undefined;
  if (local) {
    reviewClient?.close();
    reviewClient = undefined;
    auth = undefined;
  }
  pending = false;
  cancel.abort();
  session()?.cancel();
  draining = (async () => {
    try {
      await Promise.all([flow?.close(), stopHost()]);
      subscription = undefined;
      state = "ended";
      emit("clear", message);
    } catch {
      failed = true;
      void shutdown();
    }
  })();
  return draining;
}
let done;
async function shutdown() {
  if (stopping) return done;
  stopping = true;
  const hardStop = setTimeout(() => process.exit(1), 51000);
  hardStop.unref();
  done = (async () => {
    const drain = async (job, ms) => {
      try {
        await bounded(Promise.resolve().then(job), ms);
      } catch {
        failed = true;
      }
    };
    try {
      approval?.reject(new Error());
      clearInterval(monitor);
      await drain(
        () => terminate("Demo stopped. Quit does not revoke access."),
        9500,
      );
      await drain(
        () => Promise.allSettled([startup, connecting, opening, localAction]),
        4000,
      );
      await Promise.all([
        drain(stopHost, 9000),
        drain(() => flow?.close(), 2500),
        drain(() => fixture?.close(), 2500),
        drain(() => browser?.close(), 35000),
      ]);
      await drain(() => provider?.close(), 2000);
      check(!failed && !parentLost);
      verify();
      instance.finish();
      emit("drained");
    } catch {
      process.exitCode = 1;
      emit("failed");
    } finally {
      process.stdin.destroy();
      clearInterval(monitor);
      clearTimeout(timer);
    }
  })();
  return done;
}
async function localStep(action) {
  const client = reviewClient;
  check(local && client && client.current());
  if (action === "check") {
    check(state === "revoked");
    state = "checking";
    if (desktop) await test.exercise(client, action, emit);
    else await client.check();
    check(!stopping && state === "checking" && client === reviewClient);
    if (test) observed.push(...client.evidence);
    await terminate(
      "Fresh preference request denied · 401 · revoked. No previous result was used.",
    );
    return;
  }
  check(state === "connected");
  if (action === "preference") {
    const answer = desktop
      ? await test.exercise(client, action, emit)
      : await client.preference();
    check(client.current());
    emit("answer", "Saved preference · " + answer);
    status(
      "Opened the preference returned by the search. Choose Check work to test the limit.",
    );
    emit("step", "work");
  } else if (action === "work") {
    if (desktop) await test.exercise(client, action, emit);
    else await client.work();
    check(client.current());
    emit("outcome", "Work context denied · 403");
    status(
      "View Activity for the two reads. Choose Prepare fresh check before revoking.",
    );
    emit("step", "prepare");
  } else {
    check(action === "prepare");
    client.prepare();
    state = "prepared";
    emit(
      "clear",
      "Revoke this grant in the browser, then return for a fresh check.",
    );
    await navigate(route("grant"));
  }
}
function command({ generation: g, action, text }) {
  check(g === generation && typeof text === "string");
  if (
    action === "exited" ||
    action === "host-failed" ||
    action === "suppressed"
  ) {
    check(host && String(host.index) === text && !host.exited);
    host.exited = true;
    if (action === "host-failed") host.invalid = true;
    host.done.resolve();
    if (!host.ending)
      void terminate(
        action === "suppressed"
          ? "Launch cancelled. Inspect Grants."
          : "Host exited. Inspect Activity.",
      );
    return;
  }
  if (action === "quit") {
    void shutdown();
    return;
  }
  if (action === "cancel") {
    if (state === "starting") return;
    void terminate(
      "Connection incomplete. Inspect saved grants and Activity.",
      true,
    );
    return;
  }
  if (action === "approve") {
    check(
      !stopping &&
        approval &&
        approval.digest === text &&
        Date.now() < approval.expires,
    );
    const decision = approval;
    approval = undefined;
    decision.resolve("approve " + text);
    return;
  }
  if (state === "starting") return;
  // AppKit consumes a one-shot button on click. Keep that click if a
  // management navigation is still settling. Cancel and Quit always win.
  if (
    local &&
    busy &&
    !stopping &&
    !draining &&
    ["connect", "preference", "work", "prepare", "check"].includes(action)
  ) {
    deferredAction ??= { generation: g, action, text };
    return;
  }
  if (action === "connect") {
    if (!busy && !stopping && !attempt && state === "ready" && (test || local))
      connecting = authorize().catch(() =>
        terminate("Connection unavailable. Inspect Grants."),
      );
    else if (!attempt) {
      attempt = true;
      status("Connection unavailable. Reopen before connecting.");
    }
    return;
  }
  if (stopping || busy) return;
  busy = true;
  (async () => {
    if (action === "login") await signIn();
    else if (["grant", "activity", "memories"].includes(action))
      await navigate(route(action));
    else if (local) {
      check(!text);
      localAction = localStep(action);
      await localAction;
    } else if (action === "prepare") await prepare();
    else if (
      action === "send" &&
      state === "connected" &&
      host.conversation.phase === "idle"
    )
      send(text);
    else if (action === "check" && state === "revoked") send(CHECK);
    else status("This action is unavailable at the current step.");
  })()
    .catch(() => {
      if (["preference", "work", "prepare", "check", "send"].includes(action))
        void terminate("Conversation stopped. Inspect Activity.");
      else status("Action unavailable. Inspect the current demo window.");
    })
    .finally(() => {
      busy = false;
      const next = deferredAction;
      deferredAction = undefined;
      if (next && !stopping && !draining) command(next);
    });
}
const fail = () => {
  failed = true;
  void shutdown();
};
const startup = initialize();
frames(process.stdin, 16384, command, fail);
function parentGone() {
  parentLost = true;
  host?.stream?.destroy();
  host?.errors?.destroy();
  host?.done.resolve();
  fail();
}
process.stdin.once("end", parentGone);
process.stdin.once("error", parentGone);
process.stdout.once("error", parentGone);
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);
startup
  .then(async (refusal) => {
    if (refusal) {
      check(
        mode === "open" &&
          !stopping &&
          !provider &&
          !browser &&
          !opening &&
          !host,
      );
      verify();
      inspectInstalled(instance.sandbox, instance.seal, clientProfile);
      emit("retry", refusal);
      await shutdown();
      return;
    }
    if (test)
      await test.journey({
        mode,
        signIn,
        authorize,
        dispatch: (action) => command({ generation, action, text: "" }),
        evidence: () => [...observed],
        wait: async (predicate, { afterEnd = false } = {}) => {
          await bounded(
            (async () => {
              while (!predicate(state, host?.conversation.phase, !busy)) {
                check(!stopping && (afterEnd || state !== "ended"));
                await pause(40);
              }
            })(),
            20000,
          );
        },
        page: browser.page,
        send,
        prepare,
        navigate,
        route,
        state: () => state,
        receipt: () => ({
          arrivals: fixture.arrivals(),
          sends: fixture.count(),
          observed,
        }),
        shutdown,
        emit,
      });
  })
  .catch(() => {
    if (test) status("Offline check failed at " + state);
    fail();
  });
