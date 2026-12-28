import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { createPlanner } from "../../../src/hcp-planner.mjs";
import { reviewedPlan, readPlan } from "../../../runtime/hcp/plan.mjs";
import { rehearsePlanner, reply } from "./fake-planner.mjs";

test("only the reviewed fixed planner payload is sent, before access, without retries", async (t) => {
  const work = mkdtempSync(os.tmpdir() + "/offline-plan-");
  t.after(() => rmSync(work, { recursive: true, force: true }));
  for (const failure of ["redirect", "reject", "missing", "tls"])
    await assert.rejects(rehearsePlanner(work, failure), /response refused/);
  const { plan } = await rehearsePlanner(work);
  assert.equal(plan, reviewedPlan);
  assert.equal(readPlan(Buffer.from(JSON.stringify(plan))), plan);
  assert.throws(() =>
    readPlan(Buffer.from(JSON.stringify({ ...plan, extra: true }))),
  );
});
test("malformed or expanded planner output never becomes an instruction or a retry", async () => {
  const v = JSON.parse(reply());
  for (const r of [
    reply(
      '{"work":[],"work":["probe_work"],"preference":["find_preference","open_match"]}',
    ),
    reply(
      '{"preference":["open_match","find_preference"],"work":["probe_work"]}',
    ),
    reply(JSON.stringify({ ...reviewedPlan, ref: "canary" })),
    reply("repeat"),
    { ...v, role: "user" },
    { ...v, stop_reason: "max_tokens" },
    { ...v, model: "other" },
    { ...v, content: [...v.content, ...v.content] },
    { ...v, content: [{ type: "tool_use" }] },
    Buffer.alloc(8193),
    Buffer.from([255]),
    undefined,
  ]) {
    let sends = 0;
    const plan = createPlanner(() => {
      sends++;
      return r && (Buffer.isBuffer(r) ? r : Buffer.from(JSON.stringify(r)));
    });
    await assert.rejects(plan("sensitive history"));
    assert.equal(sends, 0);
    await assert.rejects(plan(), /response refused/);
    await assert.rejects(plan(), /unavailable/);
    assert.equal(sends, 1);
  }
});
