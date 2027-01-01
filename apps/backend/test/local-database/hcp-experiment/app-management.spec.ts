import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  openProfile,
  type AppProfile,
} from "../../../src/infrastructure/hcp-experiment/app-profiles";
import { createManagement } from "../../../src/infrastructure/hcp-experiment/app-management";

const denied = expect.objectContaining({ kind: "denied" });
const unauthenticated = expect.objectContaining({ kind: "unauthenticated" });
const invalid = expect.objectContaining({ kind: "invalid" });

const marina = {
  id: "marina",
  label: "Marina",
  preference: "Original text",
  work: "Work text",
} as const;
const rowan = {
  id: "rowan",
  label: "Rowan",
  preference: "Other",
  work: "Other work",
} as const;
let base: string,
  profile: AppProfile,
  api: ReturnType<typeof createManagement>,
  now: number;
function call(action: string, data: any = {}, session?: any) {
  let result;
  api.handle(action, data, session?.session, session?.csrf, (json: string) => {
    result = JSON.parse(json);
  });
  return result;
}
function unlock() {
  return call("unlock", { code: api.issue() });
}
function draft(session: any, id?: string, expectedVersion = 1) {
  const memory = call("entries", {}, session).entries.find(
    (e) => e.value === "Original text",
  );
  return {
    id: id ?? memory.id,
    expectedVersion,
    value: "A private marker",
    purpose: memory.purpose.code,
  };
}
beforeEach(async () => {
  base = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "cr-management-")),
  );
  fs.chmodSync(base, 0o700);
  profile = await openProfile(base, marina, async () => "approve");
  now = Date.now();
  api = createManagement(profile, () => now);
});
afterEach(() => profile.close());
it("creates a scoped statement only after exact review, then withdraws it without erasing history", async () => {
  profile.close();
  profile = await openProfile(
    base,
    { id: "empty", label: "Empty" },
    async () => "no",
  );
  api = createManagement(profile);
  const a = unlock(),
    b = unlock();
  const input = { category: "work_context", value: "Fictional artwork" };
  for (const bad of [
    { ...input, category: "invalid" },
    { ...input, value: " " },
    { ...input, purpose: "other" },
    { ...input, value: "x".repeat(4001) },
  ])
    expect(() => call("reviewCreate", bad, a)).toThrow(invalid);
  const first = call("reviewCreate", input, a);
  expect(first.request.content.value).toBe(input.value);
  expect(first.request.narrowPurposes).toEqual([first.purpose.code]);
  expect(first.request.classification.categories).toEqual(["work_context"]);
  const firstHandle = { handle: first.handle };
  expect(() => call("approve", firstHandle, b)).toThrow(denied);
  call("cancel", firstHandle, a);
  expect(() => call("approve", firstHandle, a)).toThrow(denied);
  expect(call("entries", {}, a).entries).toEqual([]);
  const { handle } = call("reviewCreate", input, a);
  expect(() =>
    api.handle("approve", { handle }, a.session, a.csrf, () => {
      throw new Error("lost reply");
    }),
  ).toThrow("lost reply");
  expect(() => call("approve", { handle }, a)).toThrow(denied);
  const { entries } = call("entries", {}, a);
  expect(entries).toHaveLength(1);
  const [memory] = entries;
  expect(memory).toMatchObject({
    value: input.value,
    version: 1,
    withdrawn: false,
    editable: true,
    restrictions: [first.purpose.code],
  });
  const withdraw = { id: memory.id, expectedVersion: 1 };
  const stale = call("reviewWithdraw", withdraw, a);
  const edit = call(
    "review",
    { ...withdraw, purpose: memory.purpose.code, value: "New artwork" },
    b,
  );
  call("approve", { handle: edit.handle }, b);
  expect(() => call("approve", { handle: stale.handle }, a)).toThrow(denied);
  expect(() => call("reviewWithdraw", withdraw, a)).toThrow(denied);
  const current = { ...withdraw, expectedVersion: 2 };
  const view = call("reviewWithdraw", current, a);
  expect(view.before.value).toBe("New artwork");
  expect(view.request.expectedVersion).toBe(2);
  expect(() => call("approve", { handle: view.handle }, b)).toThrow(denied);
  expect(call("approve", { handle: view.handle }, a)).toEqual({
    committed: true,
  });
  expect(() => call("reviewWithdraw", current, b)).toThrow(denied);
  expect(() =>
    call(
      "review",
      { ...current, purpose: memory.purpose.code, value: "resurrect" },
      b,
    ),
  ).toThrow(denied);
  expect(call("entries", {}, b).entries[0]).toMatchObject({
    withdrawn: true,
    editable: false,
    version: 2,
  });
  const events = call("activity", {}, a).events;
  expect(events.map((e) => e.type)).toEqual([
    "context.withdrawn",
    "context.revised",
    "context.created",
  ]);
  expect(JSON.stringify(events)).not.toContain("artwork");
  profile.close();
  profile = await openProfile(
    base,
    { id: "empty", label: "Empty" },
    async () => "no",
  );
  api = createManagement(profile);
  expect(call("entry", { id: memory.id, version: 1 }, unlock())).toMatchObject({
    value: input.value,
    withdrawn: true,
    editable: false,
  });
});
it("never reuses an expired or superseded person review across operations", () => {
  const a = unlock();
  const { id, expectedVersion } = draft(a);
  const create = call(
    "reviewCreate",
    { category: "general_preferences", value: "A fresh note" },
    a,
  );
  const withdraw = call("reviewWithdraw", { id, expectedVersion }, a);
  expect(() => call("approve", { handle: create.handle }, a)).toThrow(denied);
  now += 601000;
  expect(() => call("approve", { handle: withdraw.handle }, a)).toThrow(denied);
  expect(call("entries", {}, a).entries).toHaveLength(2);
});
it("identifies one launcher without disclosing profile data or accepting credentials", () => {
  const a = unlock();
  const run = call("instance");
  expect(run).toEqual({ instance: expect.any(String) });
  expect(run).toEqual(call("instance"));
  expect(() => call("instance", {}, a)).toThrow(denied);
  expect(() => call("instance", { code: "bad" })).toThrow(invalid);
  api = createManagement(profile);
  expect(call("instance")).not.toEqual(run);
});
it("keeps admission closed when the same catalog path is restored after losing ownership", () => {
  const a = unlock();
  const { handle } = call("review", draft(a), a);
  const file = path.join(base, ".cr-dev-demo-v2", "profiles.sqlite");
  fs.renameSync(file, file + ".saved");
  try {
    expect(() => call("session", {}, a)).toThrow(
      expect.objectContaining({ code: "ENOENT" }),
    );
  } finally {
    fs.renameSync(file + ".saved", file);
  }
  const lost = expect.objectContaining({ reason: "refused" });
  expect(() => call("approve", { handle }, a)).toThrow(lost);
  expect(() => api.issue()).toThrow(lost);
  expect(() => profile.authority.beginBrowserSession()).toThrow();
});
it("requires a recent one-use unlock, exact per-session CSRF and explicit lock", () => {
  const expired = api.issue();
  now += 301000;
  expect(() => call("unlock", { code: expired })).toThrow(unauthenticated);
  const code = api.issue();
  const a = call("unlock", { code });
  expect(() => call("unlock", { code })).toThrow(unauthenticated);
  const b = unlock();
  for (const session of [
    undefined,
    { session: a.session },
    { ...a, csrf: "" },
    { ...a, csrf: b.csrf },
    profile.login(),
  ]) {
    expect(() => call("entries", {}, session)).toThrow(unauthenticated);
  }
  expect(call("session", {}, a).label).toBe("Marina");
  call("lock", {}, a);
  expect(() => call("session", {}, a)).toThrow(unauthenticated);
  expect(call("entries", {}, b).entries).toHaveLength(2);
  now += 3600001;
  expect(() => call("entries", {}, b)).toThrow(unauthenticated);
});
it("enforces version, purpose and the exact pending review, without bearer or raw audit data", () => {
  const a = unlock(),
    b = unlock(),
    d = draft(a);
  for (const [input, error] of [
    [{ ...d, expectedVersion: 2 }, denied],
    [{ ...d, value: " " }, invalid],
    [{ ...d, purpose: "invalid" }, denied],
    [{ ...d, grant: "yes" }, invalid],
  ] as const)
    expect(() => call("review", input, a)).toThrow(error);
  const old = call("review", d, a);
  const view = call("review", d, a);
  expect(view.before.value).toEqual("Original text");
  expect(view.request.content.value).toEqual(d.value);
  expect(view.request.expectedVersion).toBe(1);
  expect(view.purpose.code).toBe(d.purpose);
  expect(JSON.stringify(view)).not.toMatch(
    /csrf|operationKey|reviewId|human_verifier/,
  );
  expect(() => call("approve", { handle: old.handle }, a)).toThrow(denied);
  expect(() => call("approve", { handle: view.handle }, b)).toThrow(denied);
  expect(() =>
    call("approve", { handle: view.handle, value: "other" }, a),
  ).toThrow(invalid);
  call("cancel", { handle: view.handle }, a);
  expect(() => call("approve", { handle: view.handle }, a)).toThrow(denied);
  expect(JSON.stringify(call("entries", {}, a))).not.toContain(d.value);
  const competing = call("review", d, b);
  const { handle } = call("review", d, a);
  expect(call("approve", { handle }, a)).toEqual({ committed: true });
  expect(() => call("approve", { handle }, a)).toThrow(denied);
  expect(() => call("approve", { handle: competing.handle }, b)).toThrow(
    denied,
  );
  expect(() => call("review", d, a)).toThrow(denied);
  const events = call("activity", {}, a).events;
  expect(events.filter((e) => e.type === "context.revised")).toHaveLength(1);
  expect(events[0]).toMatchObject({
    type: "context.revised",
    version: 2,
    id: d.id,
  });
  expect(JSON.stringify(events)).not.toMatch(
    /A private marker|Original text|reason|token/,
  );
  expect(call("entry", { id: d.id, version: 1 }, a).value).toBe(
    "Original text",
  );
  expect(call("entry", { id: d.id }, a)).toMatchObject({
    value: d.value,
    version: 2,
  });
});
it("clears stale reviews on expiry and lock", () => {
  const a = unlock(),
    d = draft(a);
  const { handle } = call("review", d, a);
  now += 601000;
  expect(() => call("approve", { handle }, a)).toThrow(denied);
  const r = call("review", d, a);
  call("lock", {}, a);
  expect(() => call("approve", { handle: r.handle }, a)).toThrow(
    unauthenticated,
  );
});
it("retains a single revision across reply loss and reopen without transferring authority or events", async () => {
  const a = unlock(),
    d = draft(a);
  const r = call("review", d, a);
  expect(() =>
    api.handle("approve", { handle: r.handle }, a.session, a.csrf, () => {
      throw new Error("lost reply");
    }),
  ).toThrow("lost reply");
  expect(() => call("approve", { handle: r.handle }, a)).toThrow(denied);
  profile.close();
  for (const sample of [rowan, marina]) {
    profile = await openProfile(base, sample, async () => "approve");
    api = createManagement(profile);
    expect(() => call("session", {}, a)).toThrow(unauthenticated);
    const b = unlock();
    expect(() => call("approve", { handle: r.handle }, b)).toThrow(denied);
    if (sample === rowan)
      expect(() => call("entry", { id: d.id }, b)).toThrow(denied);
    else
      expect(call("entry", { id: d.id }, b)).toMatchObject({
        value: d.value,
        version: 2,
      });
    expect(
      call("activity", {}, b).events.filter(
        (e) => e.type === "context.revised",
      ),
    ).toHaveLength(sample === rowan ? 0 : 1);
    profile.close();
  }
});
