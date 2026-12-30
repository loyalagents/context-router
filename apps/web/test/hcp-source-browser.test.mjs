import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import https from "node:https";
import { X509Certificate } from "node:crypto";
import { channel } from "node:diagnostics_channel";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright";
import { localUiBrowserPrerequisite } from "../../../scripts/local-migration/local-ui-browser.mjs";
import { closeAuthorization, declineCheck } from "./hcp-decline.mjs";
import { openSourceBrowser as openBrowser } from "../hcp-source-browser.mjs";
import { initializeAhead, prepareSource, sourcePhase } from "./hcp-source-fixture.mjs";
import { prestartSlot } from "./fixture-server.mjs";
import { cacheDisabled, cachedFixtureCli } from "./browser-processes.mjs";
const spawnCli = cachedFixtureCli(after);
const require = createRequire(import.meta.url);
const {
  readSource,
  initializeInstalled,
  initializeSource: initialize,
  serveSource: serveProvider,
} = require("../../backend/dist/infrastructure/hcp-experiment/source.js");
const timed = (phase, run) => async (...args) => {
  const done = sourcePhase(phase);
  try { return await run(...args); }
  finally { done(); }
};
const initializeSource = timed("initialize", initialize);
const serveSource = timed("serve", serveProvider);
const openSourceBrowser = timed("browser-open", openBrowser);
const {
  request,
  certificates,
  inputs,
} = require("../../backend/test/local-database/hcp-experiment/authorization-fixture.cjs");
const cli = path.resolve(
  import.meta.dirname,
  "../../backend/dist/hcp-source.js",
);
const observer = path.resolve(
  import.meta.dirname,
  "../../backend/test/local-database/hcp-experiment/source-observer.cjs",
);

test(
  "C6 actual source CLI and pinned owned browser: approval, inspect, cancel, save once, history, same-session reopen and expiry",
  { timeout: 150_000 },
  async (t) => {
    const sandbox = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "hcp-c6-browser-")),
    );
    fs.chmodSync(sandbox, 0o700);
    let browser, server, exited;
    t.after(async () => {
      await browser?.close();
      if (server && server.exitCode === null) {
        server.kill("SIGTERM");
        await exited;
      }
      fs.rmSync(sandbox, { recursive: true, force: true });
    });
    const temporary = net.createServer();
    await new Promise((r) => temporary.listen(0, "127.0.0.1", r));
    const port = temporary.address().port;
    await new Promise((r) => temporary.close(r));
    const initialized = sourcePhase("initialize");
    const init = spawnCli(
      [cli, "initialize", "--sandbox", sandbox, "--port", String(port)],
      { env: { PATH: process.env.PATH }, stdio: ["pipe", "pipe", "pipe"] },
    );
    init.stderr.resume();
    let output = "",
      approved = false;
    init.stdout.on("data", (b) => {
      output += b;
      const match = /Type approve ([a-f0-9]{64})/.exec(output);
      if (match && !approved) {
        approved = true;
        init.stdin.end(`approve ${match[1]}\n`);
      }
    });
    assert.deepEqual(await once(init, "exit"), [0, null]);
    initialized();
    const source = readSource(sandbox),
      issuer = source.descriptor.configuration.issuer;
    assert.ok(!output.includes(source.humanCredential));
    let observed = [];
    async function serve() {
      const served = sourcePhase("serve");
      observed = [];
      server = spawnCli(
        ["--require", observer, cli, "serve", "--sandbox", sandbox],
        {
          env: { PATH: process.env.PATH },
          stdio: ["ignore", "pipe", "pipe", "ipc"],
        },
      );
      exited = once(server, "exit");
      server.on("message", (message) => {
        if (message.request) observed.push(message.request);
      });
      server.stderr.resume();
      await new Promise((resolve, reject) => {
        server.stdout.on("data", (b) => {
          if (String(b).includes("Serving")) resolve();
        });
        server.once("exit", () => reject(new Error("source serve failed")));
      });
      served();
    }
    const managed = (route) =>
      request(issuer + route, source.tls, {
        headers: { authorization: `Bearer ${source.humanCredential}` },
      });
    await serve();
    browser = await openSourceBrowser(sandbox, { headless: true });
    await assert.rejects(openSourceBrowser(sandbox, { headless: true }));
    let page = browser.page;
    await page
      .getByLabel("Human management credential")
      .fill(source.humanCredential);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.goto(issuer + "/manage/entries");
    assert.match(await page.locator("body").innerText(), /Synthetic data only/);
    const entries = (await managed("/v2/export")).json.entries;
    const selected = entries.find(
      (e) =>
        e.content.value ===
        "Synthetic dashboard persona prefers a concise written summary.",
    );
    const detail =
      issuer + `/manage/entries/${encodeURIComponent(selected.id)}`;
    const navigation = page.getByRole("navigation", {
      name: "Main navigation",
      exact: true,
    });
    assert.equal(
      await navigation
        .getByRole("link", { name: "Memories", exact: true })
        .getAttribute("aria-current"),
      "page",
    );
    await page.keyboard.press("Tab");
    assert.equal(
      await page
        .getByRole("link", { name: "Skip to content" })
        .evaluate((el) => el === document.activeElement),
      true,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await page
      .locator("article")
      .filter({ hasText: selected.content.value })
      .getByRole("link", { name: "Inspect memory" })
      .click();
    assert.equal(page.url(), detail);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await page
      .getByRole("link", { name: "Edit as your own statement", exact: true })
      .click();
    await page
      .getByLabel("Your statement")
      .fill("Synthetic browser correction prefers bullet points.");
    await page
      .getByLabel("Purpose of this save")
      .selectOption("https://example.test/purpose/synthetic-review");
    await page.getByRole("button", { name: "Review my statement" }).click();
    assert.match(
      await page.locator("body").innerText(),
      /Evidence items removed: 1/,
    );
    await page.getByRole("link", { name: "Cancel without saving" }).click();
    assert.equal(
      (await managed("/v2/export")).json.entries.find(
        (e) => e.id === selected.id,
      ).record.version,
      selected.record.version,
    );
    await page.goto(detail);
    await page
      .getByRole("link", { name: "Edit as your own statement", exact: true })
      .click();
    await page
      .getByLabel("Your statement")
      .fill("Synthetic browser correction prefers bullet points.");
    await page
      .getByLabel("Purpose of this save")
      .selectOption("https://example.test/purpose/synthetic-review");
    await page.getByRole("button", { name: "Review my statement" }).click();
    await page
      .getByRole("button", { name: "Approve and save my statement" })
      .click();
    assert.match(await page.locator("body").innerText(), /committed/);
    await page
      .getByRole("link", { name: "Inspect the entry and history" })
      .click();
    assert.match(
      await page.locator("body").innerText(),
      /Synthetic browser correction prefers bullet points/,
    );
    assert.match(await page.locator("body").innerText(), /context.revised/);
    await page.getByRole("link", { name: "1", exact: true }).click();
    assert.match(
      await page.locator("body").innerText(),
      /Synthetic dashboard persona prefers a concise written summary/,
    );
    assert.match(
      await page.locator("body").innerText(),
      /current lifecycle and classification/,
    );
    await page
      .getByRole("link", { name: "Edit purposes for version 1" })
      .click();
    assert.equal(
      await page.getByRole("button", { name: "Review categories" }).count(),
      0,
    );
    await page.getByLabel("Remove principal restriction").check();
    await page.getByRole("button", { name: "Review purposes" }).click();
    await page
      .getByRole("button", { name: "Approve classification change" })
      .click();
    await page
      .getByRole("link", { name: "Edit purposes for version 1" })
      .click();
    assert.equal(
      await page.getByLabel("Remove principal restriction").isChecked(),
      true,
    );
    await page.getByLabel("Remove principal restriction").uncheck();
    await page.getByLabel("Principal purpose URI restrictions").fill("");
    await page.getByRole("button", { name: "Review purposes" }).click();
    assert.match(
      await page.locator("body").innerText(),
      /No permitted purposes/,
    );
    await page
      .getByRole("button", { name: "Approve classification change" })
      .click();
    assert.match(page.url(), /version=1/);
    const rulesRoute =
      "/v2/entries/" + encodeURIComponent(selected.id) + "/purposes";
    const oldPolicy = (await managed(rulesRoute + "?version=1")).json;
    assert.deepEqual(oldPolicy.rule, { permittedPurposes: [] });
    assert.equal(oldPolicy.latestVersion, selected.record.version + 1);
    await page
      .getByRole("link", { name: "Edit purposes for version 1" })
      .click();
    assert.equal(
      await page.getByLabel("Remove principal restriction").isChecked(),
      false,
    );
    assert.equal(
      (await managed(rulesRoute)).json.version,
      oldPolicy.latestVersion,
    );
    await navigation.getByRole("link", { name: "Grants", exact: true }).click();
    await page
      .getByRole("link", { name: "All retained grants", exact: true })
      .click();
    assert.ok((await page.locator("[data-grant-summary]").count()) > 0);
    await page
      .getByRole("link", { name: "Inspect grant and history", exact: true })
      .first()
      .click();
    assert.equal(await page.locator("[data-history-summary]").count(), 1);
    assert.match(
      await page.locator("[data-history-summary]").innerText(),
      /grant\.issued/,
    );
    const postsBeforeDenial = observed.filter(
      (r) => r.method === "POST",
    ).length;
    const refused = await page.goto(detail + "?version=0");
    assert.equal(refused.status(), 400);
    assert.match(await page.locator("h1").innerText(), /Request refused/);
    assert.equal(await page.locator("form").count(), 0);
    assert.equal(
      observed.filter((r) => r.method === "POST").length,
      postsBeforeDenial,
    );
    await page
      .getByRole("link", { name: "Inspect memories and history", exact: true })
      .click();
    assert.equal(page.url(), issuer + "/manage/entries");
    // Leave a pending review, then reopen: a fresh GET must not submit it.
    await page.goto(detail);
    await page
      .getByRole("link", { name: "Edit as your own statement", exact: true })
      .click();
    await page
      .getByLabel("Your statement")
      .fill("Synthetic pending text must never be auto-submitted.");
    await page
      .getByLabel("Purpose of this save")
      .selectOption("https://example.test/purpose/synthetic-review");
    await page.getByRole("button", { name: "Review my statement" }).click();
    const pendingForm = inputs(await page.content());
    const oldPid = browser.browserPid;
    await browser.close();
    browser = undefined;
    const preferencesFile = path.join(
      sandbox,
      "browser/profile/Default/Preferences",
    );
    const preferences = JSON.parse(fs.readFileSync(preferencesFile, "utf8"));
    preferences.session = {
      ...preferences.session,
      restore_on_startup: 1,
      startup_urls: [issuer + "/manage/person/approve"],
    };
    fs.writeFileSync(preferencesFile, JSON.stringify(preferences));
    assert.throws(() => process.kill(oldPid, 0), { code: "ESRCH" });
    server.kill("SIGTERM");
    assert.deepEqual(await exited, [0, null]);
    await serve();
    browser = await openSourceBrowser(sandbox, { headless: true });
    page = browser.page;
    assert.deepEqual(observed, [{ method: "GET", path: "/manage/entries" }]);
    // Also challenge explicit startup-URL mode, independently of the last-tab
    // restore setting above and the actual saved pending-review tab.
    await browser.close();
    browser = undefined;
    const startup = JSON.parse(fs.readFileSync(preferencesFile, "utf8"));
    startup.session = {
      ...startup.session,
      restore_on_startup: 4,
      startup_urls: [issuer + "/manage/person/approve"],
    };
    fs.writeFileSync(preferencesFile, JSON.stringify(startup));
    observed = [];
    browser = await openSourceBrowser(sandbox, { headless: true });
    page = browser.page;
    assert.deepEqual(observed, [{ method: "GET", path: "/manage/entries" }]);
    assert.equal(page.url(), issuer + "/manage/entries");
    assert.equal(await page.locator('body[data-stage="entries"]').count(), 1);
    const after = (await managed("/v2/export")).json.entries.find(
      (e) => e.id === selected.id,
    );
    assert.equal(after.record.version, selected.record.version + 1);
    assert.equal(
      after.content.value,
      "Synthetic browser correction prefers bullet points.",
    );
    // A separate, explicit recovery request can still use its original bounded
    // review. Reopen itself neither submits it nor extends any authority.
    const cookies = await browser.context.cookies(issuer);
    const recovered = await request(
      issuer + "/manage/person/approve",
      source.tls,
      {
        method: "POST",
        headers: {
          origin: issuer,
          cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; "),
        },
        form: pendingForm,
      },
    );
    assert.equal(recovered.status, 201);
    assert.equal(
      (await managed("/v2/export")).json.entries.find(
        (e) => e.id === selected.id,
      ).record.version,
      selected.record.version + 2,
    );
    for (const route of [
      "/graphql",
      "/mcp",
      "/api/preferences/analysis",
      "/api/form-fill/pdf",
      "/api/local/unlock",
      "/api/local/logout",
      "/api/local/session",
      "/api/local/capabilities",
      ...[
        "list",
        "inspect",
        "grant",
        "revoke",
        "rename",
        "labels",
        "targets",
        "preview",
        "save",
      ].map((p) => "/api/local/mcp/" + p),
      "/local-admin",
      "/context-schema",
      "/dashboard",
      "/api/local/upload",
    ]) {
      for (const method of ["GET", "POST"])
        for (const headers of [
          {},
          { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") },
          { authorization: `Bearer ${source.humanCredential}` },
        ]) {
          const response = await request(issuer + route, source.tls, {
            method,
            headers,
            ...(method === "POST"
              ? {
                  json: {
                    query:
                      "mutation { clearMyHistory resetMyMemory applyPreferenceSuggestions applyPreferenceSuggestionsV2 }",
                  },
                }
              : {}),
          });
          assert.equal(response.status, 404, `${method} ${route}`);
          assert.deepEqual(response.json, { error: "not_found" });
          assert.ok(!response.text.includes(selected.id));
        }
    }
    await browser.close();
    browser = undefined;
    server.kill("SIGTERM");
    await exited;
    // Controlled fixture clock data: expire persisted sessions while the store is stopped.
    const db = new DatabaseSync(path.join(sandbox, "data/entries.sqlite"));
    try {
      db.exec("UPDATE human_sessions SET expires_at=0");
    } finally {
      db.close();
    }
    await serve();
    browser = await openSourceBrowser(sandbox, { headless: true });
    assert.equal(
      await browser.page.locator('body[data-stage="login"]').count(),
      1,
    );
    await browser.close();
    browser = undefined;
    const open = spawnCli(
      [cli, "open", "--sandbox", sandbox, "--headless", "true"],
      {
        env: {
          PATH: process.env.PATH,
          LOCAL_UI_BROWSER_EXECUTABLE: localUiBrowserPrerequisite(
            path.resolve(import.meta.dirname, "../../.."),
          ).executable,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const openExited = once(open, "exit");
    open.stderr.resume();
    t.after(async () => {
      if (open.exitCode === null && open.signalCode === null)
        open.kill("SIGKILL");
      await openExited;
    });
    await new Promise((resolve, reject) => {
      open.stdout.on("data", (b) => {
        if (String(b).includes("Owned synthetic browser opened")) resolve();
      });
      open.once("exit", () => reject(new Error("source open failed")));
    });
    open.kill("SIGTERM");
    assert.deepEqual(await openExited, [0, null]);
    const lease = new DatabaseSync(path.join(sandbox, "browser/owner.sqlite"), {
      readOnly: true,
    });
    try {
      assert.equal(
        lease.prepare("SELECT phase FROM owner").get().phase,
        "closed",
      );
    } finally {
      lease.close();
    }
  },
);

test(
  "C6 source browser verifies CA, hostname and expiry with no TLS bypass and refuses unowned profile setup",
  { timeout: 90_000 },
  async (t) => {
    const sandbox = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "hcp-c6-tls-")),
    );
    fs.chmodSync(sandbox, 0o700);
    let server, browser;
    t.after(async () => {
      await browser?.close();
      if (server) {
        server.closeAllConnections();
        await new Promise((r) => server.close(r));
      }
      fs.rmSync(sandbox, { recursive: true, force: true });
    });
    const probe = net.createServer();
    await new Promise((r) => probe.listen(0, "127.0.0.1", r));
    const port = probe.address().port;
    await new Promise((r) => probe.close(r));
    await initializeSource(
      sandbox,
      port,
      async (review) => `approve ${review.digest}`,
    );
    const source = readSource(sandbox),
      invalid = path.join(sandbox, "browser/invalid-tls");
    fs.mkdirSync(invalid, { mode: 0o700 });
    const foreign = certificates(invalid);
    for (const [kind, expected] of [
      ["ca", "ERR_CERT_AUTHORITY_INVALID"],
      ["hostname", "ERR_CERT_COMMON_NAME_INVALID"],
      ["expiry", "ERR_CERT_DATE_INVALID"],
    ]) {
      let tls = foreign;
      if (kind !== "ca") {
        fs.writeFileSync(
          path.join(invalid, "test.ext"),
          `basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:${kind === "hostname" ? "wrong.hcp.test" : "as.hcp.test"}\n`,
          { mode: 0o600 },
        );
        const expired = kind === "expiry";
        if (expired) {
          fs.writeFileSync(path.join(invalid, "index"), "", { mode: 0o600 });
          fs.writeFileSync(path.join(invalid, "serial"), "007C\n", {
            mode: 0o600,
          });
          fs.writeFileSync(
            path.join(invalid, "openssl.cnf"),
            "[ca]\ndefault_ca=c\n[c]\ndatabase=index\nnew_certs_dir=.\nserial=serial\ndefault_md=sha256\npolicy=p\n[p]\ncommonName=supplied\n",
            { mode: 0o600 },
          );
        }
        execFileSync(
          "openssl",
          expired
            ? [
                "ca",
                "-batch",
                "-config",
                "openssl.cnf",
                "-cert",
                path.join(sandbox, "tls/ca.pem"),
                "-keyfile",
                path.join(sandbox, "tls/ca.key"),
                "-notext",
                "-in",
                path.join(sandbox, "tls/leaf.csr"),
                "-out",
                "test.pem",
                "-startdate",
                "200101000000Z",
                "-enddate",
                "200102000000Z",
                "-extfile",
                "test.ext",
              ]
            : [
                "x509",
                "-req",
                "-in",
                path.join(sandbox, "tls/leaf.csr"),
                "-CA",
                path.join(sandbox, "tls/ca.pem"),
                "-CAkey",
                path.join(sandbox, "tls/ca.key"),
                "-set_serial",
                "123",
                "-days",
                "1",
                "-sha256",
                "-extfile",
                "test.ext",
                "-out",
                "test.pem",
              ],
          { cwd: invalid, stdio: "ignore" },
        );
        tls = {
          key: source.tls.key,
          cert: fs.readFileSync(path.join(invalid, "test.pem")),
        };
        if (expired) {
          // Use a complete historical validity interval, not a just-expired
          // leaf whose outcome depends on browser/runner clock boundaries.
          const certificate = new X509Certificate(tls.cert);
          assert.equal(Date.parse(certificate.validFrom), Date.UTC(2020, 0, 1));
          assert.equal(Date.parse(certificate.validTo), Date.UTC(2020, 0, 2));
          assert.ok(Date.now() > Date.parse(certificate.validTo));
        }
      }
      let hits = 0;
      server = https.createServer(tls, (_req, res) => {
        hits++;
        res.end("must not be reached");
      });
      await new Promise((r) => server.listen(port, "127.0.0.1", r));
      await assert.rejects(
        async () => {
          // Retain unexpected success so the failure hook still owns cleanup.
          browser = await openSourceBrowser(sandbox, { headless: true });
        },
        (e) => e.message.includes(expected),
        `${kind} fixture must reject with ${expected}`,
      );
      assert.equal(hits, 0);
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      server = undefined;
    }
    const provider = await serveSource(sandbox);
    try {
      browser = await openSourceBrowser(sandbox, { headless: true });
      assert.equal(
        await browser.page.locator('body[data-stage="login"]').count(),
        1,
      );
      await browser.close();
      browser = undefined;
      const profile = path.join(sandbox, "browser/profile");
      const independent = await chromium.launchPersistentContext(profile, {
        executablePath: localUiBrowserPrerequisite(
          path.resolve(import.meta.dirname, "../../.."),
        ).executable,
        headless: true,
        env: {
          PATH: process.env.PATH,
          HOME: path.join(sandbox, "browser"),
          TMPDIR: path.join(sandbox, "browser"),
          LANG: "C",
        },
      });
      try {
        const trustFile = path.join(profile, "Default/ServerCertificate"),
          trustBefore = fs.readFileSync(trustFile);
        await assert.rejects(openSourceBrowser(sandbox, { headless: true }));
        assert.deepEqual(fs.readFileSync(trustFile), trustBefore);
        assert.ok(independent.pages().length > 0);
      } finally {
        await independent.close();
      }
      const owner = new DatabaseSync(
        path.join(sandbox, "browser/owner.sqlite"),
      );
      try {
        owner
          .prepare("UPDATE owner SET controller=?,phase='running',browser=?")
          .run(process.pid, process.pid);
      } finally {
        owner.close();
      }
      await assert.rejects(openSourceBrowser(sandbox, { headless: true }));
    } finally {
      await provider.close();
    }
  },
);

for (const profile of ["local-review", "desktop-rehearsal"])
  test(
    "source browser cannot take an installed-only lease for " + profile,
    async (t) => {
      const root = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), "hcp-source-isolation-")),
      );
      fs.chmodSync(root, 0o700);
      t.after(() => fs.rmSync(root, { recursive: true, force: true }));
      await initializeInstalled(
        root,
        async (review) => "approve " + review.digest,
        "openssl",
        19443,
        19444,
        profile,
      );
      const launch = t.mock.method(
        chromium,
        "launchPersistentContext",
        async () => {
          throw Error("unexpected launch");
        },
      );
      for (const installed of [false, "true", 1]) {
        await assert.rejects(
          openSourceBrowser(root, { installed, headless: true }),
          /Owned source browser refused/,
        );
        assert.equal(launch.mock.callCount(), 0);
        assert.deepEqual(fs.readdirSync(path.join(root, "browser")), []);
      }
    },
  );

function lifecycleRoot() {
  const sandbox = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "hcp-c6-browser-lifecycle-")),
  );
  fs.chmodSync(sandbox, 0o700);
  return sandbox;
}

const removeRoot = sandbox => fs.rmSync(sandbox, { recursive: true, force: true });
const prestart = process.env.LOCAL_UI_TEST_PRESTART === "1" && !cacheDisabled(process.env, process.execArgv);
const sources = prestartSlot(() => prepareSource(lifecycleRoot(), initializeAhead, removeRoot, { ahead: true }));
after(() => sources.close());

async function lifecycleFixture(t, { trusted = true, profile, nextSource = false } = {}) {
  // Custom profiles carry their own callback reservations and cannot claim a C6 spare.
  const spare = profile === undefined ? sources.take() : undefined;
  const prepared = spare ?? prepareSource(lifecycleRoot(),
    (root, port) => initialize(root, port, async r => `approve ${r.digest}`, profile), removeRoot);
  const { sandbox } = prepared;
  const claimed = prepared.claim();
  let provider;
  t.after(async () => {
    const done = sourcePhase("teardown");
    // A test timeout must not remove a sandbox while its worker is writing.
    await claimed.catch(() => {});
    await provider?.close();
    // A failing startup-signal regression can terminate its controller before
    // Playwright returns a handle. Do not remove a profile while Chromium exits.
    const lock = path.join(sandbox, "browser/profile/SingletonLock");
    try {
      const pid = Number(fs.readlinkSync(lock).split("-").at(-1));
      assert.ok(Number.isSafeInteger(pid) && pid > 0);
      const until = performance.now() + 5_000;
      for (;;) {
        try {
          process.kill(pid, 0);
        } catch (error) {
          if (error.code === "ESRCH") break;
          throw error;
        }
        assert.ok(
          performance.now() < until,
          "Owned browser must exit before fixture removal",
        );
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    removeRoot(sandbox);
    done();
  });
  await claimed;
  provider = await serveSource(sandbox);
  if (prestart && nextSource) sources.fill();
  if (trusted) {
    const browser = await openSourceBrowser(sandbox, { headless: true });
    const closed = sourcePhase("trusted-close");
    await browser.close();
    closed();
  }
  const source = readSource(sandbox);
  const owner = () => {
    const db = new DatabaseSync(path.join(sandbox, "browser/owner.sqlite"), {
      readOnly: true,
    });
    try {
      return db.prepare("SELECT * FROM owner").get();
    } finally {
      db.close();
    }
  };
  const exported = async () => {
    const result = await request(provider.issuer + "/v2/export", source.tls, {
      headers: { authorization: `Bearer ${source.humanCredential}` },
    });
    // Compare retained state, excluding only the envelope's per-request timestamp.
    assert.equal(
      new Date(result.json.exportedAt).toISOString(),
      result.json.exportedAt,
    );
    delete result.json.exportedAt;
    return result;
  };
  return { sandbox, owner, exported };
}

function observedOpen(t, sandbox, mode) {
  const opened = sourcePhase("cli-ready");
  const stopped = sourcePhase("cli-exit");
  const executable = localUiBrowserPrerequisite(
    path.resolve(import.meta.dirname, "../../.."),
  ).executable;
  const child = spawnCli(
    [
      "--require",
      path.join(import.meta.dirname, "hcp-source-browser-hook.cjs"),
      cli,
      "open",
      "--sandbox",
      sandbox,
      "--headless",
      "true",
    ],
    {
      env: {
        PATH: process.env.PATH,
        LOCAL_UI_BROWSER_EXECUTABLE: executable,
        HCP_SOURCE_BROWSER_TEST: mode,
      },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    },
  );
  let stdout = "",
    stderr = "";
  const messages = [],
    exited = once(child, "exit");
  child.on("message", (message) => messages.push(message));
  child.stdout.on("data", (bytes) => {
    stdout += bytes;
  });
  child.stderr.on("data", (bytes) => {
    stderr += bytes;
  });
  const ready = new Promise((resolve, reject) => {
    child.stdout.on("data", () => {
      if (stdout.includes("Owned synthetic browser opened")) resolve();
    });
    child.once("exit", () => reject(new Error("Source browser did not open")));
  });
  exited.then(stopped, stopped);
  ready.then(opened, () => {}); // Rejected-launch tests intentionally never await ready.
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      await exited;
    }
  });
  return {
    child,
    ready,
    exited,
    messages,
    stderr: () => stderr,
    stdout: () => stdout,
  };
}

for (const trusted of [false, true])
  for (const signal of ["SIGINT", "SIGTERM"])
    test(
      `C6 ${signal} during ${trusted ? "trusted" : "first"} browser startup closes safely and permits reopen`,
      { timeout: 60_000 },
      async (t) => {
        const { sandbox, owner, exported } = await lifecycleFixture(t, {
          trusted, nextSource: true,
        });
        const before = (await exported()).json;
        const opened = observedOpen(t, sandbox, `signal-start:${signal}`);
        assert.deepEqual(await opened.exited, [0, null], opened.stderr());
        assert.equal(
          opened.messages.filter((m) => m.startupSignal === signal).length,
          2,
        );
        assert.doesNotMatch(opened.stdout(), /Owned synthetic browser opened/);
        for (const { browserPid } of opened.messages.filter(
          (m) => m.browserPid,
        ))
          assert.throws(() => process.kill(browserPid, 0), { code: "ESRCH" });
        assert.equal(owner().phase, "closed");
        assert.deepEqual((await exported()).json, before);
        const reopened = observedOpen(t, sandbox, "natural-close");
        await reopened.ready;
        reopened.child.kill("SIGTERM");
        assert.deepEqual(await reopened.exited, [0, null], reopened.stderr());
        assert.equal(owner().phase, "closed");
      },
    );

test(
  "C6 browser-initiated CLI shutdown reaps before closed, keeps provider alive and permits exact reopen",
  { timeout: 60_000 },
  async (t) => {
    const { sandbox, owner, exported } = await lifecycleFixture(t, { nextSource: true });
    const before = (await exported()).json;
    const opened = observedOpen(t, sandbox, "natural-close");
    await opened.ready;
    opened.child.send({ closeBrowser: true });
    assert.deepEqual(await opened.exited, [0, null], opened.stderr());
    const pid = opened.messages.find((m) => m.browserPid)?.browserPid;
    assert.ok(pid > 0);
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    assert.equal(owner().phase, "closed");
    assert.deepEqual((await exported()).json, before);
    const reopened = observedOpen(t, sandbox, "natural-close");
    await reopened.ready;
    reopened.child.kill("SIGTERM");
    assert.deepEqual(await reopened.exited, [0, null], reopened.stderr());
    assert.equal(owner().phase, "closed");
  },
);

test(
  "C6 browser close bounds a live or reused PID refusal and reports it without an unhandled rejection",
  { timeout: 60_000 },
  async (t) => {
    const { sandbox, owner, exported } = await lifecycleFixture(t, { nextSource: true });
    const opened = observedOpen(t, sandbox, "hold-exit-probe");
    await opened.ready;
    const closingBrowser = new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timeout);
        opened.child.off("message", onMessage);
        opened.child.off("exit", onExit);
      };
      const onMessage = (message) => {
        if (!message.closingBrowser) return;
        cleanup();
        resolve();
      };
      const onExit = () => {
        cleanup();
        reject(new Error("Browser exited before enabling the live-PID probe"));
      };
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error("Browser-close probe acknowledgement timed out"));
      }, 10_000);
      opened.child.on("message", onMessage);
      opened.child.once("exit", onExit);
    });
    const start = Date.now();
    opened.child.send({ closeBrowser: true });
    await closingBrowser; // The hook has enabled the live-PID probe before signals.
    const signals = ["SIGINT", "SIGINT", "SIGTERM", "SIGTERM"].map(
      (signal, index) =>
        setTimeout(
          () => {
            if (
              opened.child.exitCode === null &&
              opened.child.signalCode === null
            )
              opened.child.kill(signal);
          },
          250 + index * 100,
        ),
    );
    t.after(() => signals.forEach(clearTimeout));
    assert.deepEqual(await opened.exited, [1, null]);
    assert.match(opened.stderr(), /HCP source command refused/);
    assert.doesNotMatch(opened.stderr(), /\n\s+at |UnhandledPromise|uncaught/i);
    assert.ok(
      Date.now() - start >= 4_000,
      "Must await stopped proof within the fixed bound",
    );
    assert.ok(
      Date.now() - start < 15_000,
      "Stopped-proof wait must remain bounded",
    );
    assert.equal(owner().phase, "running");
    assert.equal((await exported()).status, 200);
  },
);

test(
  "C6 rejected trusted-profile launch stays unproven and next open refuses before trust access or launch",
  { timeout: 60_000 },
  async (t) => {
    const { sandbox, owner, exported } = await lifecycleFixture(t);
    const trustFile = path.join(
      sandbox,
      "browser/profile/Default/ServerCertificate",
    );
    const trustBefore = fs.readFileSync(trustFile),
      before = (await exported()).json;
    const failed = observedOpen(t, sandbox, "reject-launch");
    assert.deepEqual(await failed.exited, [1, null]);
    assert.equal(failed.messages.filter((m) => m.launch).length, 1);
    const retry = observedOpen(t, sandbox, "reject-launch");
    assert.deepEqual(await retry.exited, [1, null]);
    assert.deepEqual(
      retry.messages,
      [],
      "Refusal must precede profile trust access and a second launch",
    );
    assert.equal(owner().phase, "starting");
    assert.deepEqual(fs.readFileSync(trustFile), trustBefore);
    assert.deepEqual((await exported()).json, before);
  },
);

for (const decision of ["approve", "decline", "deliver decline"]) {
  test(
    decision === "deliver decline"
      ? "installed browser delivers one decline to the helper"
      : "installed browser blocks replay after " +
          decision +
          " while waiting and after closure",
    { timeout: 60000 },
    async (t) => {
      const { openAuthorization } = await import(
        "../../../scripts/hcp/authorize-host.mjs"
      );
      const reservation = net.createServer();
      await new Promise((r) => reservation.listen(0, "127.0.0.1", r));
      const { sandbox } = await lifecycleFixture(t, {
        trusted: false,
        profile: {
          profile: "claude-code",
          callbackPort: reservation.address().port,
        },
      }).finally(() => new Promise((r) => reservation.close(r)));
      const source = readSource(sandbox);
      const { issuer, clients } = source.descriptor.configuration;
      const callback = clients[0].redirectUri;
      const flow = await openAuthorization(source, { installed: true });
      let pending = true,
        browser,
        callbacks = 0,
        arrivals = 0;
      const requests = channel("http.server.request.start");
      const observe = ({ request }) => {
        if (request.socket.localPort === Number(new URL(callback).port))
          callbacks++;
        if (
          request.socket.localPort === Number(new URL(issuer).port) &&
          !request.url.startsWith("/manage") &&
          request.url !== "/favicon.ico"
        )
          arrivals++;
      };
      const decline = decision === "deliver decline"
        ? declineCheck({ signal: t.signal, installed: true, callbackCount: () => callbacks })
        : undefined;
      requests.subscribe(observe);
      try {
        browser = await openSourceBrowser(sandbox, {
          headless: true,
          installed: true,
          callbackAllowed: () => pending,
        });
        const { page } = browser;
        if (decline) {
          decline.signingIn();
          page.setDefaultTimeout(10_000);
        }
        // Playwright call logs can include the authorization URL or fill value.
        await page
          .goto(flow.url)
          .catch(() => assert.fail("Could not open the authorization page"));
        await page
          .getByLabel("Human management credential")
          .fill(source.humanCredential)
          .catch(() => assert.fail("Could not fill the synthetic credential"));
        await page
          .getByRole("button", { name: "Sign in", exact: true })
          .click();
        if (decision === "approve")
          await page
            .getByRole("button", { name: "Review exact grant" })
            .click();
        if (decline) {
          await decline.deliver(page, flow.wait);
          assert.equal(callbacks, 1);
          return;
        }
        const button = page.getByRole("button", {
          name: decision === "approve" ? "Approve access" : "Decline",
          exact: true,
        });
        await button.waitFor({ state: "visible", timeout: 5000 });
        const cdp = await page.context().newCDPSession(page);
        const history = () => cdp.send("Page.getNavigationHistory");
        const { currentIndex, entries } = await history();
        const target = entries[currentIndex];
        const method = decision === "approve" ? "POST" : "GET";
        assert.ok(
          target.url === page.url() &&
            target.url.startsWith(issuer + "/interaction/"),
        );

        // A frame commit precedes the error document's load. Issuing Back
        // during that transition can race Chromium's history navigation.
        // Observe both under the same deadline, excluding the auto-submit page.
        const errorDocument = () =>
          Promise.all([
            page.waitForEvent("framenavigated", {
              predicate: (frame) =>
                frame === page.mainFrame() &&
                frame.url().startsWith("chrome-error:"),
              timeout: 5000,
            }),
            page.waitForEvent("load", {
              predicate: () => page.url().startsWith("chrome-error:"),
              timeout: 5000,
            }),
          ]);
        const failedNavigation = (predicate) =>
          page.waitForEvent("requestfailed", {
            predicate: (r) =>
              r.isNavigationRequest() &&
              r.frame() === page.mainFrame() &&
              predicate(r),
            timeout: 5000,
          });
        const callbackPost = (r) =>
          r.url() === callback && r.method() === "POST";
        await page.route(callback, (r) => r.abort(), { times: 1 });
        const [lost] = await Promise.all([
          failedNavigation(callbackPost),
          errorDocument(),
          button.click({ noWaitAfter: true }),
        ]);
        assert.equal(lost.failure()?.errorText, "net::ERR_FAILED");
        assert.ok(arrivals > 0);
        const before = arrivals;
        // The callback was lost. The controller is still waiting for its deadline.
        const blocked = async (
          navigate,
          predicate = (r) => r.url().startsWith(issuer + "/"),
        ) => {
          const [failure] = await Promise.all([
            failedNavigation(predicate),
            errorDocument(),
            navigate().catch((error) => {
              assert.ok(
                error.message.includes("net::ERR_FAILED"),
                "Unexpected navigation error",
              );
            }),
          ]);
          assert.equal(failure.failure()?.errorText, "net::ERR_FAILED");
        };

        // Require a real traversal to the review POST or consent GET. Never
        // print the history entries, which contain private interaction URLs.
        const dropped = await history();
        assert.equal(dropped.currentIndex, currentIndex + 1);
        assert.ok(dropped.entries[dropped.currentIndex].url === callback);
        assert.equal(dropped.entries[currentIndex].id, target.id);
        await blocked(
          () => page.goBack({ timeout: 5000 }),
          (r) => r.url() === target.url && r.method() === method,
        );
        const back = await history();
        await cdp.detach();
        assert.equal(back.currentIndex, currentIndex);
        assert.equal(back.entries[currentIndex].id, target.id);
        assert.equal(callbacks, 0);
        assert.equal(arrivals, before);
        await blocked(() => page.goto(issuer + "/auth/stale"));
        // The listener never saw the lost POST. The browser must block a
        // second one itself, without relying on the helper's consumed flag.
        await page.goto("about:blank");
        await blocked(
          () =>
            page.evaluate((action) => {
              const form = document.createElement("form");
              form.method = "post";
              form.action = action;
              document.body.append(form);
              form.submit();
            }, callback),
          callbackPost,
        );
        assert.equal(callbacks, 0);
        pending = false;
        await blocked(() => page.goto(issuer + "/interaction/stale"));
        await page.goto(issuer + "/manage?status=all");
        assert.equal(
          await page.getByRole("button", { name: "Revoke grant" }).count(),
          Number(decision === "approve"),
        );
        assert.equal(arrivals, before);
        await browser.close();
        browser = await openSourceBrowser(sandbox, {
          headless: true,
          installed: true,
        });
        await assert.rejects(
          browser.page.goto(issuer + "/auth/stale"),
          /net::ERR_FAILED/,
        );
        assert.equal(callbacks, 0);
        assert.equal(arrivals, before);
      } catch (error) {
        if (decline) throw decline.failure();
        throw error;
      } finally {
        requests.unsubscribe(observe);
        if (decline) await decline.close(flow, browser);
        else await closeAuthorization(flow, browser);
      }
    },
  );
}

test(
  "C8a declining consent reaches the real helper once without token exchange or grant",
  { timeout: 60000 },
  async (t) => {
    const { openAuthorization, sourceJson } = await import(
      "../../../scripts/hcp/authorize-host.mjs"
    );
    // Keep the callback port distinct while the provider selects its own.
    const reservation = net.createServer();
    await new Promise((r) => reservation.listen(0, "127.0.0.1", r));
    const { sandbox } = await lifecycleFixture(t, {
      trusted: false,
      profile: {
        profile: "claude-code",
        callbackPort: reservation.address().port,
      },
    }).finally(() => new Promise((r) => reservation.close(r)));
    const source = readSource(sandbox);
    const { issuer, clients } = source.descriptor.configuration;
    const redirect = clients[0].redirectUri;
    const port = Number(new URL(issuer).port);
    const history = () =>
      sourceJson(source, "/v2/grants?status=all", {
        token: source.humanCredential,
      });
    // Bootstrap already issued and revoked the fixture initializer's grant.
    const before = await history();
    assert.deepEqual(
      before.grants.map((g) => [g.client.id, g.status]),
      [["urn:context-router:synthetic-initializer", "revoked"]],
    );
    // A helper exchange runs in Node, outside the browser request stream.
    const requests = channel("http.server.request.start");
    let authorizations = 0,
      exchanges = 0;
    const observe = ({ request }) => {
      if (request.socket.localPort !== port) return;
      const route = request.url.split("?")[0];
      if (route === "/auth") authorizations++;
      if (route === "/token") exchanges++;
    };
    const flow = await openAuthorization(source);
    let browser;
    const callbacks = [];
    const decline = declineCheck({
      signal: t.signal, installed: false, callbackCount: () => callbacks.length,
    });
    requests.subscribe(observe);
    try {
      browser = await openSourceBrowser(sandbox, { headless: true });
      const { page } = browser;
      decline.signingIn();
      page.setDefaultTimeout(10_000);
      page.on("request", (req) => {
        if (req.url() === redirect) callbacks.push(req);
      });
      await page.goto(flow.url);
      await page
        .getByLabel("Human management credential")
        .fill(source.humanCredential);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await decline.deliver(page, flow.wait, redirect);
      assert.equal(callbacks.length, 1);
      assert.equal(callbacks[0].method(), "POST");
      const form = new URLSearchParams(callbacks[0].postData());
      assert.deepEqual([...form.keys()].sort(), ["error", "iss", "state"]);
      assert.equal(form.get("error"), "access_denied");
      assert.equal(form.get("iss"), issuer);
      assert.ok(
        form.get("state") === new URL(flow.url).searchParams.get("state"),
      );
      assert.deepEqual(await history(), before);
      assert.equal(authorizations, 1);
      assert.equal(exchanges, 0);
    } catch {
      throw decline.failure();
    } finally {
      requests.unsubscribe(observe);
      await decline.close(flow, browser);
    }
  },
);

test(
  "C7b localhost browser sends only the pinned form POST to its IP callback without provider cookies",
  { timeout: 90000 },
  async (t) => {
    const { createHash, randomBytes } = await import("node:crypto");
    const sandbox = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "hcp-c7b-browser-")),
    );
    fs.chmodSync(sandbox, 0o700);
    let browser, provider, callback;
    t.after(async () => {
      await browser?.close();
      await provider?.close();
      if (callback) {
        callback.closeAllConnections();
        await new Promise((r) => callback.close(r));
      }
      fs.rmSync(sandbox, { recursive: true, force: true });
    });
    const probe = net.createServer();
    await new Promise((r) => probe.listen(0, "127.0.0.1", r));
    const port = probe.address().port;
    await new Promise((r) => probe.close(r));
    // Reserve a distinct callback port before creating the profile.
    callback = https.createServer();
    await new Promise((r) => callback.listen(0, "127.0.0.1", r));
    const callbackPort = callback.address().port;
    await initializeSource(
      sandbox,
      port,
      async (review) => `approve ${review.digest}`,
      { profile: "claude-code", callbackPort },
    );
    const source = readSource(sandbox),
      issuer = source.descriptor.configuration.issuer;
    callback.setSecureContext(source.tls);
    const callbacks = [];
    callback.on("request", async (req, res) => {
      const chunks = [];
      for await (const b of req) chunks.push(b);
      callbacks.push({
        cookie: req.headers.cookie,
        origin: req.headers.origin,
        host: req.headers.host,
        method: req.method,
        path: req.url,
        form: new URLSearchParams(Buffer.concat(chunks).toString()),
      });
      res
        .writeHead(200, { "content-type": "text/plain" })
        .end("Synthetic callback complete");
    });
    provider = await serveSource(sandbox);
    browser = await openSourceBrowser(sandbox, { headless: true });
    const page = browser.page,
      redirect = source.descriptor.configuration.clients[0].redirectUri;
    await page
      .getByLabel("Human management credential")
      .fill(source.humanCredential);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    assert.ok(
      (await browser.context.cookies(issuer)).some(
        (c) => c.name === "__Host-hcp-human",
      ),
    );
    const deniedPage = await browser.context.newPage();
    await assert.rejects(deniedPage.goto(redirect)); // GET is never allowed, even to the pinned URL.
    await deniedPage.close();
    assert.equal(callbacks.length, 0);
    const state = randomBytes(32).toString("base64url"),
      verifier = randomBytes(32).toString("base64url");
    const params = new URLSearchParams({
      client_id: "claude-code-c7b",
      redirect_uri: redirect,
      response_type: "code",
      response_mode: "form_post",
      resource: issuer,
      state,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      scope: "hcp:general_preferences:read",
    });
    await page.goto(issuer + "/auth?" + params);
    if (await page.getByLabel("Human management credential").count()) {
      await page
        .getByLabel("Human management credential")
        .fill(source.humanCredential);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
    }
    await page
      .getByLabel("Choose a purpose")
      .selectOption("https://example.test/purpose/synthetic-review");
    assert.equal(
      await page.locator('[name="durationSeconds"]').inputValue(),
      "900",
    );
    assert.equal(await page.locator('[name="entryIds"]').count(), 0);
    await page.getByRole("button", { name: "Review exact grant" }).click();
    await page
      .getByRole("button", { name: "Approve access", exact: true })
      .click();
    await page.waitForURL(redirect, { timeout: 10000 });
    assert.equal(callbacks.length, 1);
    assert.equal(callbacks[0].cookie, undefined);
    assert.equal(callbacks[0].origin, issuer);
    assert.equal(callbacks[0].host, `127.0.0.1:${callbackPort}`);
    assert.equal(callbacks[0].method, "POST");
    assert.equal(callbacks[0].path, "/callback");
    assert.equal(callbacks[0].form.get("state"), state);
    assert.equal(callbacks[0].form.get("iss"), issuer);
    await page.goto(issuer + "/manage/entries");
    assert.equal(
      await page.getByLabel("Human management credential").count(),
      0,
    );
    assert.match(
      await page.locator("body").innerText(),
      /concise written summary/,
    );

    // Exercise the refusal with an authenticated provider session and the
    // trial browser's actual cross-origin POST allowlist.
    const failedState = randomBytes(32).toString("base64url");
    params.set("state", failedState);
    params.delete("resource");
    let tokenRequests = 0;
    browser.context.on("request", (request) => {
      if (new URL(request.url()).pathname === "/token") tokenRequests++;
    });
    await page.goto(issuer + "/auth?" + params, { waitUntil: "commit" });
    await page.waitForURL(redirect, { timeout: 5000 });
    assert.equal(callbacks.length, 2);
    const failure = callbacks[1];
    assert.equal(failure.cookie, undefined);
    assert.equal(failure.origin, issuer);
    assert.equal(failure.host, `127.0.0.1:${callbackPort}`);
    assert.equal(failure.method, "POST");
    assert.equal(failure.path, "/callback");
    assert.deepEqual([...failure.form.keys()].sort(), [
      "error",
      "iss",
      "state",
    ]);
    assert.equal(failure.form.get("error"), "invalid_target");
    assert.equal(failure.form.get("state"), failedState);
    assert.equal(failure.form.get("iss"), issuer);
    assert.equal(tokenRequests, 0);
  },
);
