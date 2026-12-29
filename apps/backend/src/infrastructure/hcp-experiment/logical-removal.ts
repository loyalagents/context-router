import type { DatabaseSync } from "node:sqlite";
import { DATA_SCHEMA } from "./schema";
import { denied } from "./policy";
import { COMPLETION_ONLY } from "./writes";

// Test-only layout. Ordinary v5 admission rejects it. A persisted tombstone
// never authorizes changes to history or receipts. Each exception matches
// one old row and (for an update) one exact replacement inside the write.
const guards: Record<string, string> = {
  confirmations_no_delete: "OLD.entry_id",
  versions_no_delete: "OLD.entry_id",
  entries_no_delete: "OLD.id",
  refs_no_delete: "OLD.entry_id",
  audit_no_update: `OLD.event AND NEW.event=p.replacement AND NEW.event_id=OLD.event_id
    AND NEW.sequence=OLD.sequence AND NEW.acknowledged_at IS OLD.acknowledged_at`,
  receipt_binding_immutable: `OLD.binding AND NEW.binding=p.replacement AND NEW.key_hash=OLD.key_hash
    AND NEW.client_id=OLD.client_id AND NEW.grant_id=OLD.grant_id AND NEW.response IS NULL
    AND NEW.invalidated=1 AND NEW.rowid=OLD.rowid`,
};
export const REMOVAL_SCHEMA = [
  "CREATE TABLE erased_entries(id TEXT PRIMARY KEY) STRICT",
  // store_metadata allows only singleton=1. This deferred reference to
  // zero makes it impossible to commit a permit, even after a missed cleanup.
  `CREATE TABLE removal_permit(singleton INTEGER PRIMARY KEY CHECK(singleton=0)
    REFERENCES store_metadata(singleton) DEFERRABLE INITIALLY DEFERRED,
    kind TEXT NOT NULL, target INTEGER NOT NULL, previous TEXT NOT NULL, replacement TEXT) STRICT`,
  ...DATA_SCHEMA.map((sql) => {
    const name = /^CREATE TRIGGER (\w+)/.exec(sql)?.[1];
    const kind =
      name === "receipt_no_restore" ? "receipt_binding_immutable" : name;
    if (!guards[kind]) return sql;
    const when = name === "receipt_no_restore" ? "AND" : "WHEN";
    return sql.replace(
      " BEGIN SELECT",
      ` ${when} NOT EXISTS (
      SELECT 1 FROM removal_permit p WHERE p.kind='${kind}' AND p.target=OLD.rowid
        AND p.previous=${guards[kind]}) BEGIN SELECT`,
    );
  }),
  "CREATE TRIGGER erased_no_update BEFORE UPDATE ON erased_entries BEGIN SELECT RAISE(ABORT,'removed'); END",
  "CREATE TRIGGER erased_no_delete BEFORE DELETE ON erased_entries BEGIN SELECT RAISE(ABORT,'removed'); END",
  "CREATE TRIGGER erased_no_insert BEFORE INSERT ON entries WHEN EXISTS (SELECT 1 FROM erased_entries WHERE id=NEW.id) BEGIN SELECT RAISE(ABORT,'removed'); END",
];
export const removalEnabled = (db: DatabaseSync) =>
  !!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='erased_entries'").get();
export const removed = (db: DatabaseSync, id: string) =>
  removalEnabled(db) &&
  !!db.prepare("SELECT 1 FROM erased_entries WHERE id=?").get(id);

export function removalTarget(db: DatabaseSync, id: string) {
  if (!removalEnabled(db) || typeof id !== "string") denied();
  const row = db
    .prepare(
      `SELECT current_version,classification,
    (SELECT max(sequence) FROM audit_events) AS revision FROM entries WHERE id=?`,
    )
    .get(id);
  // Changing a relationship or releasing a peer's quarantine requires a
  // separate, reviewed graph operation. Do not silently cascade.
  if (
    !row ||
    db
      .prepare("SELECT 1 FROM relations WHERE ? IN (left_id,right_id,owner_id)")
      .get(id) ||
    db.prepare("SELECT 1 FROM quarantine_reasons WHERE entry_id=?").get(id) ||
    !db.prepare("SELECT 1 FROM fixture_bootstrap WHERE state='closed'").get()
  )
    denied();
  // The original public token projection requires every narrowed ref.
  // Refuse the operation before orphaning another live grant member.
  for (const grant of db
    .prepare(
      `SELECT document FROM grants WHERE status='active'
        AND client_id<>'urn:context-router:synthetic-management'`,
    )
    .all()) {
    const { access } = JSON.parse(String(grant.document));
    if (access.some((d) => d.narrowedTo?.entryIds.includes(id))) denied();
  }
  for (const receipt of db.prepare("SELECT * FROM mutation_receipts").all()) {
    const b = JSON.parse(String(receipt.binding));
    if (
      typeof b?.entryId !== "string" ||
      !["create", "revise", "withdraw"].includes(b.operation)
    )
      denied();
    if (removed(db, b.entryId)) {
      if (!receipt.invalidated || receipt.response !== null || !b.committed)
        denied();
      continue;
    }
    const ref = db
      .prepare("SELECT ref FROM grant_refs WHERE grant_id=? AND entry_id=?")
      .get(receipt.grant_id, b.entryId)?.ref;
    if (
      !ref ||
      b.receiptKey !== receipt.key_hash ||
      !["context", "management"].includes(b.capacity)
    )
      denied();
    const target = b.capacity === "context" ? ref : b.entryId;
    if (b.target !== (b.operation === "create" ? "collection" : target))
      denied();
    if (!receipt.invalidated) {
      const bytes = JSON.parse(String(receipt.response))?.bytes;
      if (bytes === COMPLETION_ONLY) continue;
      if (typeof bytes !== "string") denied();
      const result = JSON.parse(bytes);
      const key =
        b.capacity === "context"
          ? result?.ref
          : b.operation === "withdraw"
            ? result?.entryId
            : result?.id;
      if (key !== target) denied();
    }
  }
  for (const version of db
    .prepare("SELECT entry_id,document FROM entry_versions")
    .all()) {
    const edges =
      JSON.parse(String(version.document)).record.relationships ?? [];
    if (edges.some((edge) => version.entry_id === id || edge.target === id))
      denied();
  }
  return row;
}

function permitted(
  db: DatabaseSync,
  kind: string,
  row: number,
  old: string,
  replacement: string | null,
  sql: string,
) {
  if (!db.isTransaction) denied();
  db.prepare("INSERT INTO removal_permit VALUES(0,?,?,?,?)").run(
    kind,
    row,
    old,
    replacement,
  );
  const result = db
    .prepare(sql)
    .run(...(replacement === null ? [row] : [replacement, row]));
  if (result.changes !== 1) denied();
  db.exec("DELETE FROM removal_permit");
}

function redact(db: DatabaseSync, id: string) {
  const redacted: string[] = [];
  const events = db
    .prepare("SELECT sequence,event FROM audit_events ORDER BY sequence")
    .all();
  const seeded = events.some((row) => {
    const e = JSON.parse(String(row.event));
    return e.entryId === id && e.data?.fixture;
  });
  if (seeded)
    db.exec(
      "UPDATE fixture_bootstrap SET bundle='[]', review_id=NULL, review_digest=NULL, review_expires=NULL",
    );
  for (const row of events) {
    const e = JSON.parse(String(row.event)),
      data = e.data;
    if (!data) continue;
    if (e.entryId === id) {
      // Preserve the required policy and category transitions, identifiers
      // and lifecycle facts. Free text and optional entry details must go.
      if (data.stagedProposal)
        db.prepare("DELETE FROM staged_proposals WHERE id=?").run(
          data.stagedProposal,
        );
      e.data = Object.fromEntries(
        Object.entries(data).filter(([k]) =>
          [
            "version",
            "usePolicy",
            "supersedes",
            "rule",
            "from",
            "to",
            "stagedProposal",
            "previousStatus",
            "status",
            "release",
            "receipt",
            "confirmedAt",
            "confirmedBy",
            "disposition",
            "validUntil",
            "fixture",
          ].includes(k),
        ),
      );
      if (["context.revised", "context.withdrawn"].includes(e.eventType))
        e.data.reason = "redacted on hard deletion";
    }
    if (
      e.eventType === "context.imported" &&
      data.outcomes?.some((o) => o.id === id) &&
      data.association
    )
      delete data.association.digest;
    if (seeded && e.eventType === "grant.issued") delete data.fixtureDigest;
    const next = JSON.stringify(e);
    if (next === row.event) continue;
    permitted(
      db,
      "audit_no_update",
      Number(row.sequence),
      String(row.event),
      next,
      "UPDATE audit_events SET event=? WHERE sequence=?",
    );
    redacted.push(e.eventId);
  }
  return redacted;
}

/** Called inside the same synchronous write as final authority and audit. */
export function removeEntry(db: DatabaseSync, id: string) {
  const redacted = redact(db, id);
  for (const row of db
    .prepare("SELECT rowid,binding FROM mutation_receipts")
    .all()) {
    const binding = JSON.parse(String(row.binding));
    if (binding.entryId !== id) continue;
    const { operation, target, entryId } = binding;
    permitted(
      db,
      "receipt_binding_immutable",
      Number(row.rowid),
      String(row.binding),
      JSON.stringify({ operation, target, entryId, committed: true }),
      "UPDATE mutation_receipts SET binding=?,response=NULL,invalidated=1 WHERE rowid=?",
    );
  }
  // Reviews may contain a complete bundle or a projection of several entries.
  // Retire transient work. Preserve independent entries, grants and receipts.
  // A consumed human capability is also the recovery path for its own
  // independent keyed write. Preserve only those still paired with a result.
  db.exec(`DELETE FROM management_reviews WHERE consumed=0 OR NOT EXISTS (
      SELECT 1 FROM person_write_capabilities c JOIN mutation_receipts r ON r.grant_id=c.grant_id
      WHERE c.id_hash=management_reviews.approved_capability AND c.consumed=1
        AND r.invalidated=0 AND r.response IS NOT NULL);
    DELETE FROM person_write_capabilities WHERE NOT EXISTS (
      SELECT 1 FROM management_reviews m WHERE m.approved_capability=person_write_capabilities.id_hash);
    DELETE FROM consent_reviews WHERE consumed=0; DELETE FROM audit_cursors`);
  for (const table of ["retained_deprecations", "version_policies"])
    db.prepare(`DELETE FROM ${table} WHERE entry_id=?`).run(id);
  for (const [table, kind] of [
    ["grant_refs", "refs_no_delete"],
    ["confirmations", "confirmations_no_delete"],
    ["entry_versions", "versions_no_delete"],
    ["entries", "entries_no_delete"],
  ]) {
    const key = table === "entries" ? "id" : "entry_id";
    for (const row of db
      .prepare(`SELECT rowid AS rid FROM ${table} WHERE ${key}=?`)
      .all(id))
      permitted(
        db,
        kind,
        Number(row.rid),
        id,
        null,
        `DELETE FROM ${table} WHERE rowid=?`,
      );
  }
  db.prepare("INSERT INTO erased_entries VALUES(?)").run(id);
  return redacted;
}
