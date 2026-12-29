const { validCandidate } = require("./candidate-contract.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("./authorization-fixture.cjs");
const { transfer } = require("./portability-transfer.cjs");

for (const browser of [false, true])
  for (const point of [
    "before-commit",
    "after-data-commit",
    "during-management-serialization",
    ...(browser ? ["during-management-page-render"] : []),
  ])
    test(`C5 ${browser ? "browser" : "API"} import expiry ${point} preserves truthful completion`, async (t) => {
      const { OAuthDriver, inputs } = require("./authorization-fixture.cjs");
      const f = await fixture(t, { approveFixtures: true, childProcess: true }),
        d = new OAuthDriver(f, "a");
      await d.begin();
      await d.login();
      const session = d.jar.get("__Host-hcp-human"),
        { entry } = await transfer(f),
        bundle = (await f.management("/v2/export")).json;
      bundle.entries = [entry];
      let decision;
      if (browser) {
        const page = await d.request("/manage/import");
        const reviewed = await d.request("/manage/import", {
          method: "POST",
          headers: { origin: f.issuer },
          form: {
            csrf: inputs(page.text).csrf,
            action: "review",
            source: JSON.stringify(bundle),
            mapping: "{}",
          },
        });
        assert.equal(reviewed.status, 200);
        decision = { ...inputs(reviewed.text), attest: "yes" };
      } else {
        const r = (
          await f.context("/experiment/import/review", session, {
            method: "POST",
            json: { export: JSON.stringify(bundle) },
          })
        ).json;
        decision = { reviewId: r.reviewId, csrf: r.csrf, subjects: r.subjects };
      }
      await f.arm({
        operation: "applyImport",
        point,
        action: "advance",
        now: Date.now() + 12 * 3600_000 + 1000,
      });
      const result = browser
        ? await d.request("/manage/import/approve", {
            method: "POST",
            headers: { origin: f.issuer },
            form: decision,
          })
        : await f.context("/v2/import", session, {
            method: "POST",
            json: decision,
          });
      assert.equal(result.status, point === "before-commit" ? 401 : 200);
      if (point !== "before-commit") {
        if (browser) assert.match(result.text, /Import recorded/);
        else {
          validCandidate("operations/import-result.json", result.json);
          validCandidate("operations/completion-result.json", result.json);
          assert.deepEqual(result.json, {
            outcome: "committed",
            representation: "not-included",
          });
        }
      }
      assert.doesNotMatch(
        result.text,
        /urn:uuid|written notes|foreign:|association|outcomes/,
      );
      await f.restart();
      const events = (
        await f.management("/v2/audit?eventType=context.imported")
      ).json.events;
      assert.equal(events.length, point === "before-commit" ? 0 : 1);
      assert.equal(
        (await f.management("/v2/export")).json.entries.filter(
          (e) => e.id === entry.id,
        ).length,
        point === "before-commit" ? 0 : 1,
      );
    });
