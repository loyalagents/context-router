import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  createBlankProfile,
  openProfile,
} from "../../../src/infrastructure/hcp-experiment/app-profiles";
import { PURPOSES } from "../../../src/infrastructure/hcp-experiment/policy";
import type { AuthorizationRepository } from "../../../src/infrastructure/hcp-experiment/authority";
import { personStatement } from "../../../src/infrastructure/hcp-experiment/person-editor";
import {
  openSyntheticExperiment,
  resetSyntheticExperiment,
} from "../../../src/composition/hcp-experiment";
import { SqliteDatabase } from "../../../src/infrastructure/storage/sqlite/sqlite-database";

const marina = {
  id: "marina",
  label: "Marina",
  preference: "Marina alone",
  work: "Lighthouse",
} as const;
const rowan = {
  id: "rowan",
  label: "Rowan",
  preference: "Rowan alone",
  work: "Observatory",
} as const;
const empty = { id: "empty", label: "Empty" } as const;
const agree = async (prompt: string) =>
  prompt.includes("Reset Marina") ? "reset marina" : "approve";
const fail = async () => {
  throw new Error("Unexpected initialization");
};
let base: string, root: string;
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-profile-")));
  fs.chmodSync(base, 0o700);
  root = path.join(base, ".cr-dev-demo-v2");
});
function generation() {
  return path.join(
    root,
    fs.readdirSync(root).find((f) => f.startsWith("marina-"))!,
  );
}
it("keeps P1 untouched and provisions distinct protocol keys before publication", async () => {
  const old = path.join(base, ".cr-dev-demo");
  fs.mkdirSync(old, { mode: 0o700 });
  const sentinel = path.join(old, "profiles.sqlite");
  fs.writeFileSync(sentinel, "retained", { mode: 0o600 });
  const key = async (sample: typeof marina | typeof rowan | typeof empty) => {
    const p = await openProfile(base, sample, agree);
    try {
      const material = p.authority.protocolSecrets(() => {
        throw new Error("App must supply the initial key");
      });
      expect(material.cookies).toHaveLength(2);
      return material.jwks.keys[0].kid;
    } finally {
      p.close();
    }
  };
  const a = await key(marina);
  expect(new Set([a, await key(rowan), await key(empty)]).size).toBe(3);
  expect(await key(marina)).toBe(a);
  expect(fs.readFileSync(sentinel, "utf8")).toBe("retained");
  expect(fs.readdirSync(old)).toEqual(["profiles.sqlite"]);
});

it("retires previous sessions, pending decisions and approved writes on restart", async () => {
  const first = await openProfile(base, marina, agree);
  const { token, csrf } = first.login();
  const authority = first.authority;
  const current = authority
    .managementEntries(token)
    .find((e) => e.content.value === marina.preference);
  const request = personStatement(authority, current, {
    expectedVersion: 1,
    value: "Interrupted edit",
    purpose: PURPOSES[0].code,
  });
  const review = () =>
    authority.reviewPersonWrite(token, "revise", request, current.id, token);
  const approved = review(),
    pending = review();
  const capability = authority.approvePersonWrite(
    token,
    approved.reviewId,
    approved.csrf,
    token,
  );
  first.close();
  const again = await openProfile(base, marina, fail);
  try {
    const fresh = again.login().token;
    expect(() => again.authority.browserSession(token, csrf)).toThrow();
    expect(again.authority.listGrants(fresh)).toEqual([]);
    expect(() =>
      again.authority.approvePersonWrite(
        fresh,
        pending.reviewId,
        pending.csrf,
        token,
      ),
    ).toThrow();
    expect(() =>
      again.authority.commitPersonWrite(
        fresh,
        capability,
        "revise",
        request,
        JSON.stringify(request),
        "old-operation",
        current.id,
      ),
    ).toThrow();
    expect(
      again.authority.managementEntry(fresh, current.id).currentVersion,
    ).toBe(1);
  } finally {
    again.close();
  }
});
it("creates named blank stores by stable ID and never treats a label or missing ID as a path", async () => {
  await expect(
    openProfile(base, "11111111-1111-4111-8111-111111111111", fail),
  ).rejects.toThrow();
  expect(fs.existsSync(root)).toBe(false);
  await expect(
    openProfile(base, { id: "marina", label: "Marina" } as typeof marina, fail),
  ).rejects.toThrow();
  const sample = await openProfile(base, marina, agree);
  const original = sample.authority.accountId();
  sample.close();
  for (const label of ["", " ", "Marina", "Bad\nname"]) {
    await expect(createBlankProfile(base, label)).rejects.toThrow();
  }
  const first = await createBlankProfile(base, "Lighthouse");
  const { id } = first;
  const subject = first.authority.accountId();
  expect(subject).not.toBe(original);
  expect(id).not.toBe("Lighthouse");
  expect(first.authority.activity(first.login().token).events).toEqual([]);
  expect(first.authority.managementEntries(first.login().token)).toEqual([]);
  expect(first.profiles()).toContainEqual({ id, label: "Lighthouse" });
  expect(JSON.stringify(first.profiles())).not.toMatch(
    /selection|credential|identity/,
  );
  await expect(createBlankProfile(base, "Elsewhere")).rejects.toMatchObject({
    reason: "busy",
  });
  first.close();
  await expect(createBlankProfile(base, "Lighthouse")).rejects.toThrow();
  const another = await createBlankProfile(base, "Observatory");
  expect(another.id).not.toBe(id);
  expect(another.authority.accountId()).not.toBe(subject);
  another.close();
  const before = fs.readdirSync(root);
  for (const bad of [
    "../marina",
    "Lighthouse",
    "11111111-1111-4111-8111-111111111111",
  ])
    await expect(openProfile(base, bad, fail)).rejects.toThrow();
  await expect(openProfile(base, id, agree, true)).rejects.toThrow();
  expect(fs.readdirSync(root)).toEqual(before);
  const reopened = await openProfile(base, id, fail);
  expect(reopened.label).toBe("Lighthouse");
  expect(reopened.authority.accountId()).toBe(subject);
  reopened.close();
  const old = await openProfile(base, marina, fail);
  expect(old.authority.accountId()).toBe(original);
  old.close();
});

it("detects a lost named profile row even when the three builtins are present", async () => {
  const p = await createBlankProfile(base, "Fourth");
  p.close();
  const db = new DatabaseSync(path.join(root, "profiles.sqlite"));
  db.prepare("DELETE FROM profiles WHERE alias=?").run(p.id);
  db.close();
  const ask = jest.fn(agree);
  await expect(openProfile(base, marina, ask)).rejects.toThrow();
  await expect(createBlankProfile(base, "Fourth")).rejects.toThrow();
  expect(ask).not.toHaveBeenCalled();
});

// Interrupt real SQLite transactions on either side of COMMIT, without
// exposing a fault switch to the contributor app.
function interruptCommit(
  phase: "before" | "after",
  table: string,
  condition: string,
) {
  const exec = DatabaseSync.prototype.exec;
  return jest
    .spyOn(DatabaseSync.prototype, "exec")
    .mockImplementation(function (this: DatabaseSync, sql: string) {
      if (
        sql === "COMMIT" &&
        this.prepare("SELECT 1 FROM sqlite_schema WHERE name=?").get(table) &&
        this.prepare(condition).get()
      ) {
        if (phase === "after") exec.call(this, sql);
        throw new Error("interrupted commit");
      }
      exec.call(this, sql);
    });
}
it.each(["before", "after"] as const)(
  "recovers one complete selection when interrupted %s catalog commit",
  async (phase) => {
    const p = await openProfile(base, marina, agree);
    const subject = p.authority.accountId();
    p.close();
    const hook = interruptCommit(
      phase,
      "profiles",
      "SELECT 1 FROM profiles WHERE label='Fourth'",
    );
    try {
      await expect(createBlankProfile(base, "Fourth")).rejects.toThrow(
        "interrupted commit",
      );
    } finally {
      hook.mockRestore();
    }
    const original = await openProfile(base, marina, fail);
    expect(original.authority.accountId()).toBe(subject);
    const fourth = original.profiles().find((x) => x.label === "Fourth");
    original.close();
    if (phase === "before") expect(fourth).toBeUndefined();
    else {
      const active = await openProfile(base, fourth!.id, fail);
      expect(active.authority.accountId()).not.toBe(subject);
      active.close();
    }
  },
);

function consent(
  authority: AuthorizationRepository,
  token: string,
  clientId: string,
) {
  const link = authority.appConnector(
    token,
    authority.appEnrollments(token).find((e) => e.clientId === clientId)!,
  );
  const { reference } = link.request("general_preferences");
  const entry = authority
    .managementEntries(token)
    .find((m) => m.classification.categories[0] === "general_preferences");
  const review = authority.reviewAppAccess(
    token,
    clientId,
    reference,
    [{ id: entry.id, version: entry.record.version }],
    300,
    token,
  );
  return Object.assign(
    () =>
      authority.approve(
        token,
        review.reviewId,
        review.csrf,
        token,
        "provider-app",
      ),
    { reference },
  );
}
it.each(["expiry", "enrollment"] as const)(
  "closes admission if catalog ownership is lost during the %s commit",
  async (operation) => {
    const now = Date.now();
    const clock = jest.spyOn(Date, "now").mockReturnValue(now);
    const file = path.join(root, "profiles.sqlite");
    const saved = file + ".saved";
    const p = await openProfile(base, marina, agree);
    const a = p.authority;
    const { token } = p.login();
    const [client] = a.appEnrollments(token);
    if (operation === "expiry") {
      a.changeAppEnrollment(token, client, "enroll");
      consent(a, token, "a")();
      clock.mockReturnValue(now + 301_000);
    }
    const exec = DatabaseSync.prototype.exec;
    const hook = jest
      .spyOn(DatabaseSync.prototype, "exec")
      .mockImplementation(function (this: DatabaseSync, sql: string) {
        exec.call(this, sql);
        if (sql === "COMMIT") fs.renameSync(file, saved);
      });
    try {
      expect(() =>
        operation === "expiry"
          ? a.appEnrollments(token)
          : a.changeAppEnrollment(token, client, "enroll"),
      ).toThrow();
      fs.renameSync(saved, file);
      expect(() => a.appEnrollments(token)).toThrow();
      expect(() => p.login()).toThrow();
    } finally {
      hook.mockRestore();
      clock.mockRestore();
      if (fs.existsSync(saved)) fs.renameSync(saved, file);
      p.close();
    }
  },
);

it("keeps enrollment separate from access, attributes changes, and ends authority across reopen", async () => {
  const p = await openProfile(base, marina, agree);
  const { authority: a } = p;
  const { token } = p.login();
  const [emptyA, emptyB] = a.appEnrollments(token);
  expect(() => a.appEnrollments("unknown")).toThrow();
  expect(() => a.changeAppEnrollment("unknown", emptyA, "enroll")).toThrow();
  expect(() =>
    a.changeAppEnrollment(token, { ...emptyA, clientId: "c" }, "enroll"),
  ).toThrow();
  expect(() => consent(a, token, "a")).toThrow();
  const enrolled = a.changeAppEnrollment(token, emptyA, "enroll");
  const other = a.changeAppEnrollment(token, emptyB, "enroll");
  expect(a.listGrants(token)).toEqual([]);
  expect(() => a.changeAppEnrollment(token, emptyA, "enroll")).toThrow();
  const grantA = consent(a, token, "a")();
  const grantB = consent(a, token, "b")();
  // Only one live grant or pending request per enrollment.
  const blocked = a.changeAppEnrollment(token, enrolled, "block");
  expect(() => consent(a, token, "a")).toThrow();
  expect(a.listGrants(token).map((g) => g.grantId)).toEqual([grantB.grantId]);
  const unblocked = a.changeAppEnrollment(token, blocked, "unblock");
  a.revoke(token, grantB.grantId);
  const old = consent(a, token, "a"),
    stillValid = consent(a, token, "b");
  const againBlocked = a.changeAppEnrollment(token, unblocked, "block");
  const restored = a.changeAppEnrollment(token, againBlocked, "unblock");
  expect(a.consentDecided(stillValid.reference)).toBe(false);
  const secondB = stillValid();
  expect(secondB.client.id).toBe("b");
  expect(() => a.changeAppEnrollment(token, enrolled, "disconnect")).toThrow();
  expect(old).toThrow();
  const pending = consent(a, token, "a");
  const disconnected = a.changeAppEnrollment(token, restored, "disconnect");
  const fresh = a.changeAppEnrollment(token, disconnected, "enroll");
  expect(fresh.enrollmentId).not.toEqual(enrolled.enrollmentId);
  expect(pending).toThrow();
  expect(a.listGrants(token).map((g) => g.client.id)).toEqual(["b"]);
  const blockedAgain = a.changeAppEnrollment(token, fresh, "block");
  a.revoke(token, secondB.grantId);
  const oldB = consent(a, token, "b");
  expect(a.consentDecided(oldB.reference)).toBe(false);
  const events = a
    .activity(token)
    .events.filter((e) => e.eventType === "app.enrollment");
  expect(events.map((e) => e.data.action)).toEqual([
    "enroll",
    "enroll",
    "block",
    "unblock",
    "block",
    "unblock",
    "disconnect",
    "enroll",
    "block",
  ]);
  expect(events[0].data).toMatchObject({
    clientId: "a",
    enrollmentId: enrolled.enrollmentId,
  });
  expect(events[1].data).toMatchObject({
    clientId: "b",
    enrollmentId: other.enrollmentId,
  });
  expect(JSON.stringify(events)).not.toMatch(
    /Marina alone|secret|credential|cookie|csrf/i,
  );
  p.close();
  const r = await openProfile(base, rowan, agree);
  const rToken = r.login().token;
  expect(
    r.authority
      .appEnrollments(rToken)
      .every((x) => x.status === "disconnected"),
  ).toBe(true);
  expect(() =>
    r.authority.changeAppEnrollment(rToken, emptyA, "enroll"),
  ).toThrow();
  r.close();
  for (let i = 0; i < 2; i++) {
    const reopened = await openProfile(base, marina, fail);
    const { authority } = reopened;
    const t = reopened.login().token;
    expect(authority.appEnrollments(t)).toEqual([blockedAgain, other]);
    expect(authority.listGrants(t)).toEqual([]);
    expect(authority.consentDecided(oldB.reference)).toBe(true);
    const history = authority.activity(t).events;
    for (const g of [grantA, grantB])
      expect(
        history.filter(
          (e) => e.eventType === "grant.revoked" && e.grantId === g.grantId,
        ),
      ).toHaveLength(1);
    expect(history.filter((e) => e.eventType === "app.enrollment")).toEqual(
      events,
    );
    reopened.close();
  }
});

it.each(["before", "after"] as const)(
  "keeps enrollment state and Activity together %s interrupted commit",
  async (phase) => {
    const p = await openProfile(base, marina, agree);
    const t = p.login().token;
    const [a] = p.authority.appEnrollments(t);
    const hook = interruptCommit(
      phase,
      "app_profile",
      "SELECT 1 FROM audit_events WHERE json_extract(event,'$.eventType')='app.enrollment'",
    );
    try {
      expect(() => p.authority.changeAppEnrollment(t, a, "enroll")).toThrow();
    } finally {
      hook.mockRestore();
      p.close();
    }
    const reopened = await openProfile(base, marina, fail);
    const fresh = reopened.login().token;
    expect(reopened.authority.appEnrollments(fresh)[0].status).toBe(
      phase === "before" ? "disconnected" : "enrolled",
    );
    expect(
      reopened.authority
        .activity(fresh)
        .events.filter((e) => e.eventType === "app.enrollment"),
    ).toHaveLength(phase === "before" ? 0 : 1);
    reopened.close();
  },
);

it("withholds a session if startup invalidation is interrupted, then retires access exactly once", async () => {
  const original = await openProfile(base, marina, agree);
  const { authority } = original,
    { token } = original.login();
  const enrollment = authority.changeAppEnrollment(
    token,
    authority.appEnrollments(token)[0],
    "enroll",
  );
  const grant = consent(authority, token, "a")();
  authority.protocolUpsert(
    "Session",
    "old-session",
    {
      kind: "Session",
      jti: "old-session",
      uid: "old",
      accountId: authority.accountId(),
      exp: Math.floor(Date.now() / 1000) + 60,
    },
    60,
  );
  expect(authority.protocolFind("Session", "old-session")).toBeDefined();
  original.close();
  const hook = interruptCommit(
    "before",
    "app_profile",
    "SELECT 1 FROM grants WHERE client_id='a' AND status='revoked'",
  );
  try {
    await expect(openProfile(base, marina, fail)).rejects.toThrow();
  } finally {
    hook.mockRestore();
  }
  const recovered = await openProfile(base, marina, fail);
  const fresh = recovered.login().token;
  expect(
    recovered.authority.protocolFind("Session", "old-session"),
  ).toBeUndefined();
  expect(recovered.authority.appEnrollments(fresh)[0]).toEqual(enrollment);
  expect(recovered.authority.listGrants(fresh)).toEqual([]);
  expect(
    recovered.authority
      .activity(fresh)
      .events.filter(
        (e) => e.grantId === grant.grantId && e.eventType === "grant.revoked",
      ),
  ).toHaveLength(1);
  recovered.close();
});

it.each(["protocol", "history", "database"] as const)(
  "refuses swapped %s before retiring previous sessions or approving reset",
  async (what) => {
    const one = await openProfile(base, marina, agree);
    const token = one.login().token;
    one.authority.changeAppEnrollment(
      token,
      one.authority.appEnrollments(token)[0],
      "enroll",
    );
    one.close();
    const two = await openProfile(base, rowan, agree);
    const t = two.login().token;
    two.authority.changeAppEnrollment(
      t,
      two.authority.appEnrollments(t)[1],
      "enroll",
    );
    two.close();
    const other = path.join(
      root,
      fs.readdirSync(root).find((f) => f.startsWith("rowan-"))!,
      "entries.sqlite",
    );
    const file = path.join(generation(), "entries.sqlite");
    if (what === "database") fs.copyFileSync(other, file);
    else {
      const db = new DatabaseSync(file);
      db.prepare("ATTACH DATABASE ? AS other").run(other);
      if (what === "protocol")
        db.exec(
          "UPDATE main.authorization_settings SET secrets=json_set(secrets,'$.protocol',json((SELECT json_extract(secrets,'$.protocol') FROM other.authorization_settings)))",
        );
      else
        db.exec(
          "UPDATE main.app_profile SET enrollment_mac=(SELECT enrollment_mac FROM other.app_profile)",
        );
      db.close();
    }
    const original = fs.readFileSync(file);
    const ask = jest.fn(agree);
    await expect(openProfile(base, marina, ask)).rejects.toThrow();
    await expect(openProfile(base, marina, ask, true)).rejects.toThrow();
    expect(ask).not.toHaveBeenCalled();
    expect(fs.readFileSync(file).equals(original)).toBe(true);
  },
);

it("requires exact sample review, persists one subject, and keeps unrelated profiles and empty audit separate", async () => {
  const prompts: string[] = [];
  const first = await openProfile(base, marina, async (text) => {
    prompts.push(text);
    return "approve";
  });
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain("Marina alone");
  expect(prompts[0]).toContain("Lighthouse");
  const { token } = first.login();
  const prior = first.authority.managementEntries(token);
  expect(prior).toHaveLength(2);
  const id = first.authority.accountId();
  expect(first.authority.listGrants(token)).toEqual([]);
  await expect(openProfile(base, rowan, agree)).rejects.toMatchObject({
    reason: "busy",
  });
  first.close();
  const second = await openProfile(base, rowan, agree);
  expect(second.authority.accountId()).not.toEqual(id);
  expect(() => second.authority.managementEntries(token)).toThrow();
  expect(
    JSON.stringify(second.authority.managementEntries(second.login().token)),
  ).not.toContain("Marina");
  second.close();
  for (let n = 0; n < 2; n++) {
    const blank = await openProfile(base, empty, fail);
    const session = blank.login();
    expect(blank.authority.managementEntries(session.token)).toEqual([]);
    expect(blank.authority.activity(session.token).events).toEqual([]);
    expect(blank.authority.listGrants(session.token, "all")).toEqual([]);
    blank.close();
  }
  const again = await openProfile(base, marina, fail);
  expect(again.authority.accountId()).toBe(id);
  expect(again.authority.managementEntries(again.login().token)).toEqual(prior);
  again.close();
});
it("identifies an unsafe checkout before creating any profile state", async () => {
  fs.chmodSync(base, 0o770);
  await expect(openProfile(base, marina, fail)).rejects.toMatchObject({
    reason: "checkout",
  });
  expect(fs.existsSync(root)).toBe(false);
});
it("publishes only complete generations and resets just a confirmed existing sample", async () => {
  await expect(openProfile(base, marina, agree, true)).rejects.toMatchObject({
    reason: "missing-sample",
  });
  await expect(openProfile(base, empty, agree, true)).rejects.toThrow();
  await expect(
    openProfile(base, marina, async () => "no"),
  ).rejects.toMatchObject({ reason: "cancelled" });
  const first = await openProfile(base, marina, agree);
  const id = first.authority.accountId(),
    old = first.login();
  first.close();
  const other = await openProfile(base, rowan, agree);
  const otherId = other.authority.accountId();
  other.close();
  await expect(
    openProfile(base, marina, async () => "reset rowan", true),
  ).rejects.toMatchObject({ reason: "cancelled" });
  await expect(
    openProfile(
      base,
      marina,
      async (text) => (text.includes("Reset Marina") ? "reset marina" : fail()),
      true,
    ),
  ).rejects.toThrow();
  const unchanged = await openProfile(base, marina, fail);
  expect(unchanged.authority.accountId()).toBe(id);
  unchanged.close();
  const reset = await openProfile(base, marina, agree, true);
  expect(reset.authority.accountId()).not.toBe(id);
  expect(() => reset.authority.managementEntries(old.token)).toThrow();
  reset.close();
  const original = await openProfile(base, rowan, fail);
  expect(original.authority.accountId()).toBe(otherId);
  original.close();
});
it("keeps the reviewed bundle and authority exclusive from staging through reopen", async () => {
  function tryToChange(dir = generation()) {
    const db = new DatabaseSync(path.join(dir, "entries.sqlite"), {
      timeout: 0,
    });
    try {
      expect(() =>
        db.exec(
          "UPDATE fixture_bootstrap SET bundle=replace(bundle,'Marina alone','Unreviewed')",
        ),
      ).toThrow(/locked/);
      expect(() =>
        db.exec("UPDATE authorization_settings SET configuration='{}'"),
      ).toThrow(/locked/);
    } finally {
      db.close();
    }
  }
  const first = await openProfile(base, marina, async () => {
    tryToChange();
    return "approve";
  });
  tryToChange();
  first.close();
  const second = await openProfile(base, marina, fail);
  tryToChange();
  expect(
    JSON.stringify(second.authority.managementEntries(second.login().token)),
  ).toContain("Marina alone");
  second.close();
  const original = generation();
  const replaced = await openProfile(
    base,
    marina,
    async (prompt) => {
      if (prompt.includes("Reset Marina")) return "reset marina";
      const staged = fs
        .readdirSync(root)
        .filter((f) => f.startsWith("marina-"))
        .map((f) => path.join(root, f))
        .find((f) => f !== original);
      expect(staged).toBeDefined();
      tryToChange(staged);
      tryToChange(original);
      return "approve";
    },
    true,
  );
  expect(
    JSON.stringify(
      replaced.authority.managementEntries(replaced.login().token),
    ),
  ).toContain("Marina alone");
  replaced.close();
});
it("rejects fixture inspection/reset and legacy adapters even under a renamed database", async () => {
  (await openProfile(base, marina, agree)).close();
  const paths = { sandbox: root, root: generation() };
  expect(() => openSyntheticExperiment(paths)).toThrow();
  expect(() => resetSyntheticExperiment(paths)).toThrow();
  const renamed = path.join(base, "renamed");
  fs.mkdirSync(renamed, { mode: 0o700 });
  fs.copyFileSync(
    path.join(paths.root, "entries.sqlite"),
    path.join(renamed, "database.sqlite"),
  );
  for (const databaseRoot of [renamed, paths.root]) {
    const options = { databaseRoot, identityRoot: path.join(base, "identity") };
    expect(() => SqliteDatabase.open(options)).toThrow();
    expect(() => SqliteDatabase.bootstrap(options)).toThrow();
  }
  (await openProfile(base, marina, fail)).close();
});
it.each([
  "catalog",
  "selection",
  "sidecar",
  "settings",
  "missingKey",
  "changedKey",
  "protocolKey",
  "cookie",
  "registration",
  "extraClient",
  "profileId",
  "pseudonym",
  "subject",
  "mode",
  "journal",
  "symlink",
])(
  "preserves suspect %s state without reseeding or resetting",
  async (problem) => {
    (await openProfile(base, marina, agree)).close();
    const dir = generation(),
      file = path.join(dir, "entries.sqlite");
    if (problem === "selection") {
      const db = new DatabaseSync(path.join(root, "profiles.sqlite"));
      db.exec(
        "PRAGMA ignore_check_constraints=ON; UPDATE profiles SET selection=NULL WHERE alias='marina'",
      );
      db.close();
    }
    if (problem === "sidecar")
      fs.writeFileSync(path.join(root, "profiles.sqlite-wal"), "unexpected", {
        mode: 0o600,
      });
    if (problem === "catalog")
      fs.renameSync(
        path.join(root, "profiles.sqlite"),
        path.join(root, "saved"),
      );
    if (problem === "mode") fs.chmodSync(file, 0o644);
    if (problem === "journal")
      fs.writeFileSync(file + "-journal", "broken", { mode: 0o600 });
    if (problem === "symlink") {
      fs.renameSync(dir, dir + ".saved");
      fs.symlinkSync(dir + ".saved", dir);
    }
    const damage = {
      settings: "DELETE FROM authorization_settings",
      missingKey: "UPDATE authorization_settings SET secrets='{}'",
      changedKey:
        "UPDATE authorization_settings SET secrets=json_set(secrets,'$.cursorKey','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')",
      protocolKey:
        "UPDATE authorization_settings SET secrets=json_remove(secrets,'$.protocol')",
      cookie:
        "UPDATE authorization_settings SET secrets=json_set(secrets,'$.protocol.cookies[0]','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')",
      registration:
        "UPDATE authorization_settings SET configuration=json_set(configuration,'$.clients[0].operator.name','Someone else')",
      extraClient: "INSERT INTO client_subjects VALUES('c','unexpected')",
      profileId: "UPDATE app_profile SET profile_id='rowan'",
      pseudonym:
        "UPDATE client_subjects SET pseudonym='wrong' WHERE client_id='a'",
      subject: "UPDATE store_metadata SET subject_id='wrong'",
    }[problem];
    if (damage) {
      const db = new DatabaseSync(file);
      db.exec(damage);
      db.close();
    }
    const data = fs.readFileSync(file);
    const ask = jest.fn(agree);
    if (problem === "catalog")
      await expect(openProfile(base, marina, ask)).rejects.toMatchObject({
        reason: "incomplete",
      });
    await expect(openProfile(base, marina, ask)).rejects.toThrow();
    await expect(openProfile(base, marina, ask, true)).rejects.toThrow();
    expect(ask).not.toHaveBeenCalled();
    expect(fs.readFileSync(file).equals(data)).toBe(true);
    if (problem === "sidecar")
      expect(
        fs.readFileSync(path.join(root, "profiles.sqlite-wal"), "utf8"),
      ).toBe("unexpected");
  },
);
