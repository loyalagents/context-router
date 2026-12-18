import type { DatabaseSync } from "node:sqlite";
import {
  denied,
  evaluateEntry,
  hasReadReach,
  invalid,
  object,
  strings,
} from "./policy";
import { mutationPurpose, storedEntry } from "./writes";
import { effectivePurposes, intersect, principalPolicy } from "./use-policy";

/** Only a validated receipt can supply replacements already made by this write. */
export function relationshipResolver(
  db: DatabaseSync,
  grant: any,
  document: any,
  purpose: string,
  rules: any[],
  now: number,
  management: boolean,
  replayedReplacements?: ReadonlySet<string>,
) {
  return (name: any, type?: string) => {
    if (typeof name !== "string" || !name) invalid();
    const id = management
      ? name
      : db
          .prepare("SELECT entry_id FROM grant_refs WHERE grant_id=? AND ref=?")
          .get(grant.grantId, name)?.entry_id;
    const target = id && storedEntry(db, String(id));
    if (!target || target.id === document.id) denied();
    if (type === "supersedes") {
      // Replacement edits the peer. Its content need not be usable for this purpose.
      if (
        !management &&
        (!["active", "conflicted", "expired", "deprecated"].includes(
          target.record.status,
        ) ||
          !hasReadReach(grant, target, purpose, rules))
      )
        denied();
      mutationPurpose(grant, purpose, target.classification, rules, target);
    } else if (!management) {
      // A second, informational link to the same peer still needs permission
      // to use it. A ref survives revision, so require the original version pair.
      const ownDeprecation =
        replayedReplacements?.has(name) &&
        target.record.status === "deprecated" &&
        db
          .prepare(
            `SELECT 1 FROM relations WHERE type='supersedes'
           AND left_id=? AND left_version=? AND right_id=? AND right_version=?`,
          )
          .get(
            document.id,
            document.record.version,
            target.id,
            target.record.version,
          );
      const peer = ownDeprecation
        ? { ...target, record: { ...target.record, status: "active" } }
        : target;
      if (!evaluateEntry(grant, peer, purpose, rules, now)) denied();
    }
    return target;
  };
}

/** Resolve all caller names before mutating state. Context refs never accept IDs. */
export function relationships(
  db: DatabaseSync,
  grant: any,
  document: any,
  input: any,
  purpose: string,
  rules: any[],
  now: number,
  management: boolean,
): any[] {
  const items = input.record?.relationships ?? [];
  if (!Array.isArray(items) || items.length > 100) invalid();
  const resolve = relationshipResolver(
    db,
    grant,
    document,
    purpose,
    rules,
    now,
    management,
  );
  const actor = {
    role: management ? "management-client" : "context-client",
    id: grant.client.id,
  };
  return items.map((item) => {
    if (
      !object(item) ||
      !["contradicts", "derivedFrom", "supersedes", "duplicates"].includes(
        item.type,
      ) ||
      ["assertedBy", "recordedAt"].some((k) =>
        Object.prototype.hasOwnProperty.call(item, k),
      )
    )
      invalid();
    const target = resolve(item.target, item.type);
    if (item.type === "supersedes") {
      const inherited = effectivePurposes(target),
        own = effectivePurposes(document);
      if (inherited === undefined || own === undefined) return denied();
      document.usePolicy = principalPolicy(intersect(own, inherited));
    }
    let proposal: any;
    if (item.proposal !== undefined) {
      const p = item.proposal;
      if (
        item.type !== "contradicts" ||
        !object(p) ||
        !["reject", "accept", "supersede"].includes(p.act) ||
        typeof p.rationale !== "string" ||
        !p.rationale.trim() ||
        p.rationale.length > 4096 ||
        !strings(p.weighed, 1) ||
        Object.prototype.hasOwnProperty.call(p, "proposedBy") ||
        Object.prototype.hasOwnProperty.call(p, "proposedAt")
      )
        invalid();
      // A create has no caller-visible self ref yet; a proposal can name the readable target.
      const proposed = resolve(p.entry);
      if (![target.id, document.id].includes(proposed.id)) denied();
      if (
        p.weighed.includes("confidence") &&
        target.record.provenance.assertedBy.id !==
          document.record.provenance.assertedBy.id
      )
        invalid();
      proposal = {
        ...p,
        entry: proposed.id,
        proposedBy: actor,
        proposedAt: new Date(now).toISOString(),
      };
    }
    return {
      ...structuredClone(item),
      target: target.id,
      assertedBy: actor,
      recordedAt: new Date(now).toISOString(),
      ...(proposal ? { proposal } : {}),
    };
  });
}
