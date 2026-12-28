import { randomUUID, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  SQLITE_SCHEMA,
  SQLITE_EXPECTED_SCHEMA,
  normalizeSchemaSql,
  previewReadOnly,
} from "./backend.mjs";

const scope = "response.format",
  work = "work.project";
const maximum = {
  capabilities: ["preferences:read"],
  targets: [scope],
  allowSensitive: false,
};
const client = "local:synthetic";
const extra = `
CREATE TABLE demo_profile (singleton INTEGER PRIMARY KEY CHECK(singleton=1), binding TEXT NOT NULL, generation INTEGER NOT NULL CHECK(generation>0)) STRICT;
CREATE TABLE demo_activity (seq INTEGER PRIMARY KEY, permission TEXT NOT NULL, type TEXT NOT NULL, at INTEGER NOT NULL, reason TEXT) STRICT;
`;
const expected = [
  ...SQLITE_EXPECTED_SCHEMA,
  ...extra.split(";").map(normalizeSchemaSql).filter(Boolean),
].sort();
export const check = (ok) => {
  if (!ok) throw Error("Profile store unavailable");
};
export const validText = (value) =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 300 &&
  value === value.trim() &&
  value.isWellFormed() &&
  !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
export const policies = ["shareable", "blocked", "sensitive"];
const effectFor = (policy) => (policy === "shareable" ? "ALLOW" : "DENY");

function insert(db, user, slug, value, at) {
  db.prepare(
    `INSERT INTO user_preferences(id,user_id,definition_id,context_key,value,created_at,updated_at)
 VALUES (?,?,?,'GLOBAL',?,?,?)`,
  ).run(randomUUID(), user, slug, JSON.stringify(value), at, at);
}
function initialize(db, sample, binding) {
  const now = Date.now();
  db.exec(SQLITE_SCHEMA + extra);
  db.prepare("INSERT INTO demo_profile VALUES(1,?,1)").run(binding);
  db.prepare("INSERT INTO users VALUES(?,?,?,?)").run(
    sample.id,
    "demo@example.invalid",
    now,
    now,
  );
  for (const [slug, value] of [
    [scope, sample.preference],
    [work, sample.work],
  ]) {
    db.prepare(
      `INSERT INTO preference_definitions(id,namespace,slug,description,value_type,scope,owner_user_id,created_at,updated_at)
 VALUES (?,'demo',?,?,'STRING','GLOBAL',?,?,?)`,
    ).run(slug, slug, slug, sample.id, now, now);
    insert(db, sample.id, slug, value, now);
    db.prepare(
      "INSERT INTO permission_grants VALUES (?,?,?,?,'READ',?,?,?)",
    ).run(
      randomUUID(),
      sample.id,
      client,
      slug,
      slug === scope ? "ALLOW" : "DENY",
      now,
      now,
    );
  }
}

function transaction(db, operation) {
  db.exec("BEGIN EXCLUSIVE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

// This composition never opens an ordinary application database. Pin the exact
// schema and instance. Hold the SQLite file lock between synchronous operations.
export function openMemory(file, initial, sample, binding) {
  const db = new DatabaseSync(pathToFileURL(file).href + "?mode=rw", {
    timeout: 0,
    allowExtension: false,
    enableForeignKeyConstraints: true,
  });
  try {
    db.exec(
      "PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA synchronous=FULL; PRAGMA locking_mode=EXCLUSIVE;",
    );
    transaction(db, () => {
      if (initial) initialize(db, sample, binding);
      const actual = db
        .prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL")
        .all()
        .map((r) => normalizeSchemaSql(r.sql))
        .sort();
      check(isDeepStrictEqual(actual, expected));
      check(
        db.prepare("PRAGMA quick_check").get().quick_check === "ok" &&
          !db.prepare("PRAGMA foreign_key_check").get(),
      );
      check(
        db.prepare("SELECT binding FROM demo_profile WHERE singleton=1").get()
          ?.binding === binding,
      );
      check(
        db.prepare("SELECT user_id FROM users").get()?.user_id === sample.id &&
          db.prepare("SELECT count(*) AS n FROM users").get().n === 1,
      );
    });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function snapshot(db, sample) {
  const generation = db
    .prepare("SELECT generation FROM demo_profile WHERE singleton=1")
    .get()?.generation;
  check(Number.isSafeInteger(generation) && generation > 0);
  const fields = db
    .prepare("SELECT * FROM preference_definitions ORDER BY slug")
    .all();
  const records = db
    .prepare("SELECT * FROM user_preferences ORDER BY definition_id")
    .all();
  const rules = db
    .prepare("SELECT * FROM permission_grants ORDER BY target")
    .all();
  check(
    fields.length === 2 &&
      rules.length === 2 &&
      [1, 2].includes(records.length),
  );
  for (const [index, slug] of [scope, work].entries()) {
    const f = fields[index],
      r = rules[index];
    check(
      f.slug === slug &&
        f.id === slug &&
        f.namespace === "demo" &&
        f.owner_user_id === sample.id &&
        f.scope === "GLOBAL" &&
        f.value_type === "STRING" &&
        f.archived_at === null,
    );
    check(
      r.client_key === client &&
        r.user_id === sample.id &&
        r.target === slug &&
        r.action === "READ" &&
        ["ALLOW", "DENY"].includes(r.effect),
    );
  }
  check(rules[1].effect === "DENY");
  for (const r of records) {
    check(
      r.user_id === sample.id &&
        r.context_key === "GLOBAL" &&
        r.location_id === null &&
        r.status === "ACTIVE" &&
        [scope, work].includes(r.definition_id) &&
        validText(JSON.parse(r.value)),
    );
  }
  const pref = records.find((r) => r.definition_id === scope);
  check(
    records.find((r) => r.definition_id === work)?.value ===
      JSON.stringify(sample.work),
  );
  const field = {
    slug: scope,
    isSensitive: fields[0].is_sensitive !== 0,
    archivedAt: fields[0].archived_at,
  };
  const allowed = !!pref && previewReadOnly(maximum, rules, field);
  // Preview the proposed rule through the same decision used at release.
  const preview = Object.fromEntries(
    policies.map((policy) => [
      policy,
      previewReadOnly(
        maximum,
        [{ ...rules[0], effect: effectFor(policy) }, rules[1]],
        { ...field, isSensitive: policy === "sensitive" },
      ),
    ]),
  );
  return {
    preference: pref ? JSON.parse(pref.value) : null,
    work: sample.work,
    policy: field.isSensitive
      ? "sensitive"
      : rules[0].effect === "DENY"
        ? "blocked"
        : "shareable",
    allowed,
    preview,
    // Generation detects edit/undo even within the same clock millisecond.
    version: createHash("sha256")
      .update(
        JSON.stringify([
          sample.id,
          generation,
          fields,
          records,
          rules,
          maximum,
        ]),
      )
      .digest("hex"),
  };
}

export function saveMemory(
  db,
  sample,
  expectedVersion,
  value,
  policy,
  recordChange,
) {
  check(value === null || validText(value));
  check(policies.includes(policy));
  return transaction(db, () => {
    const before = snapshot(db, sample);
    check(before.version === expectedVersion);
    const now = Date.now();
    if (value === null) {
      check(
        db
          .prepare("DELETE FROM user_preferences WHERE definition_id=?")
          .run(scope).changes === 1,
      );
    } else {
      if (before.preference === null) insert(db, sample.id, scope, value, now);
      else
        check(
          db
            .prepare(
              "UPDATE user_preferences SET value=?,updated_at=? WHERE definition_id=?",
            )
            .run(JSON.stringify(value), now, scope).changes === 1,
        );
      db.prepare(
        "UPDATE preference_definitions SET is_sensitive=?,updated_at=? WHERE id=?",
      ).run(Number(policy === "sensitive"), now, scope);
      db.prepare(
        "UPDATE permission_grants SET effect=?,updated_at=? WHERE target=?",
      ).run(effectFor(policy), now, scope);
    }
    db.exec(
      "UPDATE demo_profile SET generation=generation+1 WHERE singleton=1",
    );
    const after = snapshot(db, sample);
    check(
      after.preference === value &&
        after.allowed === (value !== null && before.preview[policy]),
    );
    recordChange();
    return after;
  });
}
