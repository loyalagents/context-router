import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openProfile } from "../../../src/infrastructure/hcp-experiment/app-profiles";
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
  root = path.join(base, ".cr-dev-demo");
});
function generation() {
  return path.join(
    root,
    fs.readdirSync(root).find((f) => f.startsWith("marina-"))!,
  );
}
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
        "UPDATE authorization_settings SET secrets=json_object('cursorKey','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')",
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
