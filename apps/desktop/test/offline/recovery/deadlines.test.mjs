// Keep the real installed helper, provider and interaction clocks distinct.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { openAuthorization } from "../../../../../scripts/hcp/authorize-host.mjs";
const require = createRequire(import.meta.url);
const {
  InstalledSession,
} = require("../../../../backend/dist/infrastructure/hcp-experiment/installed.js");
const issuer = "https://localhost:19443";
const now = Date.UTC(2026, 11, 26);
const minute = 60_000;

function login(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  const s = new InstalledSession("unused", Infinity);
  s.attach({ bindInstalled() {}, listGrants: () => [] }, "synthetic");
  const url = new URL(issuer + "/auth?state=one");
  s.begin(url.href);
  s.allow("GET", url.pathname + url.search, url);
  s.bind("login", "one", now + 10 * minute);
  return s;
}

test("each installed interaction gets its own deadline, limited by the code", (t) => {
  const s = login(t);
  t.mock.timers.tick(9 * minute);
  assert.ok(s.isLogin("login"));
  s.allow("GET", "/auth/login", new URL(issuer + "/auth/login"));
  s.bind("consent", "one", Date.now() + 10 * minute);
  t.mock.timers.tick(8 * minute);
  s.pending("consent");
  assert.throws(() => s.pending("login"));
  s.review(new Date(Date.now() + 15 * minute).toISOString());
  s.review(new Date(Date.now() + minute).toISOString());
  t.mock.timers.tick(minute - 1);
  assert.ok(s.waiting());
  t.mock.timers.tick(1);
  assert.equal(s.waiting(), false);
  assert.throws(() => s.pending());
});

test("no late interaction can extend the installed total cap", (t) => {
  const s = login(t);
  t.mock.timers.tick(9 * minute);
  s.allow("GET", "/auth/login", new URL(issuer + "/auth/login"));
  s.bind("consent", "one", Date.now() + 30 * minute);
  t.mock.timers.tick(12 * minute);
  assert.equal(s.waiting(), false);
});

// No request, secret or certificate is needed to exercise the real listener timer.
for (const installed of [false, true]) {
  test(
    "helper wall clock · " + (installed ? "installed" : "source"),
    async (t) => {
      t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
      const flow = await openAuthorization(
        {
          descriptor: {
            profile: { profile: "claude-code" },
            configuration: {
              issuer,
              clients: [
                { id: "test", redirectUri: "https://127.0.0.1:0/callback" },
              ],
            },
          },
          tls: {},
        },
        { installed },
      );
      try {
        let ended = false;
        const refusal = assert.rejects(
          flow.wait.finally(() => {
            ended = true;
          }),
          /authorization refused/,
        );
        t.mock.timers.tick((installed ? 21 : 5) * minute - 1);
        await Promise.resolve();
        assert.equal(ended, false);
        t.mock.timers.tick(1);
        await refusal;
      } finally {
        await flow.close();
      }
    },
  );
}
