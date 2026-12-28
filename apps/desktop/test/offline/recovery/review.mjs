// Sealed test-only operator. No guest, model transport, or secret output.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { subscribe } from "node:diagnostics_channel";

const calls = {
  start: 0,
  approve: 0,
  callback: 0,
  exchange: 0,
  mcp: 0,
  revoke: 0,
};
subscribe("http.server.request.start", ({ request }) => {
  const path = request.url.split("?", 1)[0];
  if (path === "/auth") calls.start++;
  if (path.endsWith("/approve")) calls.approve++;
  if (path === "/callback") calls.callback++;
  if (path === "/token") calls.exchange++;
  if (path === "/v2/mcp") calls.mcp++;
  if (path === "/manage/revoke") calls.revoke++;
});
let verified = false;
process.once("exit", () => {
  if (!verified) process.exitCode = 1;
});
const registration = (desktop) =>
  desktop
    ? "Context Router · Desktop MCP (offline)"
    : "Context Router · Local review";
export async function consent(page, signIn, desktop = false) {
  await page
    .locator(
      'body[data-stage="consent"],body[data-stage="login"] form[action^="/interaction/"]',
    )
    .first()
    .waitFor();
  if (await page.locator('body[data-stage="login"]').count()) await signIn();
  const consent = await page
    .locator('body[data-stage="consent"]')
    .textContent();
  assert.ok(
    consent.includes(registration(desktop)) &&
      consent.includes("You (local demo operator)") &&
      !consent.includes("Anthropic"),
  );
  assert.equal(
    await page.locator('[name="durationSeconds"]').inputValue(),
    "900",
  );
  await page.getByRole("button", { name: "Review exact grant" }).click();
  const review = page.locator('body[data-stage="review"]');
  const summary = await review.textContent();
  assert.ok(
    summary.includes(registration(desktop) + " · You (local demo operator)") &&
      summary.includes("Temporary access expires"),
  );
  assert.deepEqual(JSON.parse(await review.locator("pre").textContent()), {
    access: [
      {
        type: "https://hcp.example/spec/authorization/context-access",
        actions: ["read"],
        categories: ["general_preferences"],
        purposes: [
          {
            code: "https://example.test/purpose/synthetic-review",
            description: "Review the synthetic person's preferences",
          },
        ],
      },
    ],
    exclusions: [],
  });
  assert.equal(await page.locator('form[action$="/persist"]').count(), 0);
  await page.getByRole("button", { name: "Approve access" }).click();
}
export async function journey(
  { mode, page, dispatch, wait, navigate, evidence, state, shutdown, emit },
  desktop = false,
) {
  const create = mode === "create";
  const receipt = (m) => emit("receipt", m);
  async function choose(action) {
    dispatch(action);
    // Viewing Activity is still available after the last denied request.
    await wait((_state, _phase, idle) => idle, {
      afterEnd: action === "activity" && state() === "ended",
    });
  }
  if (await page.locator('body[data-stage="login"]').count())
    await choose("login");
  await page
    .getByText("Synthetic C7b persona prefers a concise written summary.")
    .waitFor();
  await page.getByText(/Blue Lantern/).waitFor();
  const memories = await page.locator("body").textContent();
  assert.ok(
    memories.includes(
      registration(desktop) + " can read only the preference",
    ) &&
      !memories.includes("Claude Code") &&
      !memories.includes("Anthropic"),
  );
  if (create) {
    dispatch("connect");
    await wait((current) => current === "connected");
  } else await choose("grant");
  const card = page
    .locator("article")
    .filter({ hasText: registration(desktop) });
  assert.equal(await card.count(), 1);
  const grant = JSON.parse(await card.locator("pre").textContent());
  assert.equal(
    grant.client.id,
    desktop ? "cr-desktop-rehearsal" : "cr-local-review",
  );
  assert.equal(grant.client.operator.name, "You (local demo operator)");
  assert.equal(grant.status, create ? "active" : "revoked");
  assert.deepEqual(grant.scopes, ["hcp:general_preferences:read"]);
  const id = encodeURIComponent(grant.grantId);
  receipt(
    "Identity " + createHash("sha256").update(grant.grantId).digest("hex"),
  );
  async function activity(revoked) {
    const target = "/manage/audit?grantId=" + id;
    if (create) await choose("activity");
    else await navigate(target);
    assert.ok(page.url() === "https://localhost:19443" + target);
    for (const [name, n] of [
      ["grant.issued", 1],
      ["context.read", 2],
      ["grant.revoked", Number(revoked)],
      ["grant.expired", 0],
    ])
      assert.equal(
        await page.locator('[data-event-type="' + name + '"]').count(),
        n,
      );
  }
  if (create) {
    receipt("Local scope inspected");
    // A click while the browser is busy must survive the navigation.
    dispatch("grant");
    await choose("preference");
    assert.equal(state(), "connected");
    await choose("work");
    assert.equal(state(), "connected");
    await activity(false);
    receipt("Local reads verified");
    await choose("prepare");
    assert.equal(state(), "prepared");
    await page.getByRole("button", { name: "Revoke grant" }).click();
    await page.waitForURL("https://localhost:19443/manage?status=all");
    assert.equal(state(), "revoked");
    await choose("check");
    assert.equal(state(), "ended");
    assert.deepEqual(evidence(), [
      "list:200",
      "query:200",
      "get:200",
      "work:403",
      "fresh:401",
    ]);
    receipt("Fresh denial verified");
  }
  await activity(true);
  if (!create) receipt("Local history retained");
  await shutdown();
  const n = Number(create);
  assert.deepEqual(calls, {
    start: n,
    approve: n,
    callback: n,
    exchange: n,
    mcp: n * 6,
    revoke: n,
  });
  verified = true;
}
