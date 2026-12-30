// Replaces only the scripted peer fixture in the separately sealed recovery app.
// Never read form data or credentials. Never log request URLs or identifiers.
import assert from "node:assert/strict";
import { subscribe } from "node:diagnostics_channel";
import { createHash } from "node:crypto";

const callback = "https://127.0.0.1:19444/callback";
const base = "https://localhost:19443";
const counts = {
  discovery: 0,
  start: 0,
  review: 0,
  approve: 0,
  revoke: 0,
  dropped: 0,
};
let droppedAt,
  consentStarted = false,
  management = 0,
  forbidden = false;
export const canary = "offline-recovery-synthetic-only";
export function service() {
  forbidden = true;
  throw Error("No relay or guest in recovery");
}
subscribe("http.server.request.start", ({ request: r }) => {
  const route = r.url.split("?", 1)[0];
  if (
    r.socket.localPort !== 19443 ||
    route === "/token" ||
    (route.startsWith("/v2/") &&
      !(
        route === "/v2/mcp" &&
        r.method === "POST" &&
        consentStarted &&
        counts.start === 0
      ))
  )
    forbidden = true;
  if (route === "/v2/mcp") counts.discovery++;
  if (route === "/auth") counts.start++;
  if (route.startsWith("/interaction/") && route.endsWith("/review"))
    counts.review++;
  if (route.startsWith("/interaction/") && route.endsWith("/approve"))
    counts.approve++;
  if (route === "/manage/revoke") counts.revoke++;
  if (route === "/manage/entries" && r.method === "GET") management++;
  if (
    (!consentStarted || droppedAt) &&
    (route.startsWith("/auth") || route.startsWith("/interaction/"))
  ) {
    forbidden = true;
  }
});
let expected;
function valid() {
  return (
    !forbidden &&
    management > 0 &&
    Object.keys(counts).every((k) => counts[k] === expected[k])
  );
}
// Include late requests through provider shutdown in the verdict.
process.once("exit", () => {
  if (!expected || !valid()) process.exitCode = 1;
});

export async function consent(page, signIn) {
  await page
    .locator(
      'body[data-stage="consent"],body[data-stage="login"] form[action^="/interaction/"]',
    )
    .first()
    .waitFor();
  if (await page.locator('body[data-stage="login"]').count()) await signIn();
  await page.getByRole("button", { name: "Review exact grant" }).click();
  await page.route(callback, async (route) => {
    const r = route.request();
    if (
      r.url() !== callback ||
      r.method() !== "POST" ||
      !r.isNavigationRequest() ||
      r.frame() !== page.mainFrame() ||
      counts.approve !== 1 ||
      counts.dropped !== 0
    ) {
      forbidden = true;
      return route.fallback();
    }
    counts.dropped++;
    droppedAt = performance.now();
    await route.abort("failed");
  });
  // A Playwright click rejection would explicitly cancel the controller.
  // The normal monitor must end the wait at authorization-code expiry instead.
  await page
    .getByRole("button", { name: "Approve access" })
    .click({ noWaitAfter: true });
}

export async function journey({
  mode,
  signIn,
  page,
  authorize,
  state,
  navigate,
  emit,
  shutdown,
}) {
  const receipt = (value) => emit("receipt", value);
  if (await page.locator('body[data-stage="login"]').count()) await signIn();
  await page
    .getByText("Synthetic C7b persona prefers a concise written summary.")
    .waitFor();
  await page.getByText(/Blue Lantern/).waitFor();
  const memories = await page.locator("body").textContent();
  assert.ok(
    memories.includes(
      "Context Router · Local review can read only the preference",
    ) &&
      !memories.includes("Claude Code") &&
      !memories.includes("Anthropic"),
  );
  const create = mode === "create";
  const n = Number(create);
  expected = {
    discovery: n,
    start: n,
    review: n,
    approve: n,
    revoke: 0,
    dropped: n,
  };
  if (create) {
    consentStarted = true;
    const failed = page.waitForEvent("requestfailed", {
      predicate: (r) => r.url() === callback && r.method() === "POST",
      timeout: 30000,
    });
    const [request] = await Promise.all([failed, assert.rejects(authorize())]);
    const elapsed = performance.now() - droppedAt;
    assert.equal(request.failure()?.errorText, "net::ERR_FAILED");
    assert.ok(
      elapsed >= 57000 && elapsed < 70000 && state() === "ended" && valid(),
    );
    receipt("Dropped callback reached code deadline");
    // Require a real attempted resubmission, stopped before provider arrival.
    const cdp = await page.context().newCDPSession(page);
    const history = () => cdp.send("Page.getNavigationHistory");
    const { currentIndex, entries } = await history();
    const previous = entries[currentIndex - 1];
    assert.ok(previous?.url.startsWith(base + "/"));
    page.on("dialog", (dialog) => dialog.dismiss());
    const [blocked] = await Promise.all([
      page.waitForEvent("requestfailed", {
        predicate: (r) =>
          r.isNavigationRequest() &&
          r.url() === previous.url &&
          r.method() === "POST",
        timeout: 5000,
      }),
      page.waitForEvent("framenavigated", {
        predicate: (frame) =>
          frame === page.mainFrame() && frame.url().startsWith("chrome-error:"),
        timeout: 5000,
      }),
      page.goBack({ timeout: 5000 }).catch(() => undefined),
    ]);
    assert.equal(blocked.failure()?.errorText, "net::ERR_FAILED");
    const after = await history();
    await cdp.detach();
    assert.ok(
      after.currentIndex === currentIndex - 1 &&
        after.entries[after.currentIndex]?.id === previous.id &&
        valid(),
    );
    receipt("Back POST blocked before provider");
  }
  await navigate("/manage?status=all");
  const client = page
    .locator("article")
    .filter({ hasText: "Context Router · Local review" });
  assert.equal(await client.count(), 1);
  const grant = JSON.parse(await client.locator("pre").textContent());
  assert.ok(
    grant.client.id === "cr-local-review" && grant.grantType === "temporary",
  );
  const id = encodeURIComponent(grant.grantId);
  const status = await client.locator(".status").textContent();
  assert.ok(status === "active" || (!create && status === "revoked"));
  async function inspect(revoked) {
    await navigate("/manage/audit?grantId=" + id);
    for (const [type, count] of [
      ["grant.issued", 1],
      ["context.read", 0],
      ["grant.revoked", Number(revoked)],
      ["grant.expired", 0],
    ]) {
      assert.equal(
        await page.locator('[data-event-type="' + type + '"]').count(),
        count,
      );
    }
    await navigate("/manage?grantId=" + id);
    assert.equal(
      await page.locator("article .status").textContent(),
      revoked ? "revoked" : "active",
    );
    assert.equal(
      await page.getByRole("button", { name: "Revoke grant" }).count(),
      Number(!revoked),
    );
    assert.ok(valid());
  }
  await inspect(status === "revoked");
  // The parent compares the same synthetic grant in memory across launches.
  receipt(
    "Identity " + createHash("sha256").update(grant.grantId).digest("hex"),
  );
  if (!create && status === "active") {
    expected.revoke = 1;
    await page.getByRole("button", { name: "Revoke grant" }).click();
    await page.waitForURL(base + "/manage?status=all");
    await inspect(true);
    receipt("Explicit revocation after restart");
  } else receipt(create ? "Active grant inspected" : "Revocation retained");
  await shutdown();
}
