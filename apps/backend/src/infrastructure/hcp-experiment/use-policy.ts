import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { validCore } from "./core-contract";

type Rule = { permittedPurposes: string[] };
export type UsePolicy = { rules: { principal?: Rule; issuer?: Rule } };
export type Purposes = string[] | null; // null is absence. [] allows no purpose.
export const ruleToken = () => randomBytes(24).toString("base64url");

// This instance admits person and model versions only. Never treat an unknown
// controller or a missing policy row as an unrestricted version.
export function knownPolicy(value: unknown): value is UsePolicy {
  return (
    validCore("common.json#/$defs/usePolicy", value) &&
    (value as UsePolicy).rules.issuer === undefined
  );
}
export function intersect(...lists: Purposes[]): Purposes {
  let result: Purposes = null;
  for (const list of lists) {
    if (list === null) continue;
    result =
      result === null
        ? [...list]
        : result.filter((p: string) => list.includes(p));
  }
  return result;
}
export function principalPolicy(list: Purposes): UsePolicy {
  return {
    rules: list === null ? {} : { principal: { permittedPurposes: list } },
  };
}
export function effectivePurposes(
  selected: any,
  latest = selected,
): Purposes | undefined {
  if (!knownPolicy(selected?.usePolicy) || !knownPolicy(latest?.usePolicy))
    return undefined;
  return intersect(
    selected.usePolicy.rules.principal?.permittedPurposes ?? null,
    latest.usePolicy.rules.principal?.permittedPurposes ?? null,
  );
}
export function permitsPurpose(entry: any, purpose: string): boolean {
  const limits = effectivePurposes(entry);
  return limits === null || limits?.includes(purpose) === true;
}
export function samePurposes(
  a: Purposes | undefined,
  b: Purposes | undefined,
): boolean {
  return (
    a === b ||
    (Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((p) => b.includes(p)))
  );
}
export function initializePolicy(
  db: DatabaseSync,
  id: string,
  version: number,
  policy: UsePolicy,
): void {
  if (!knownPolicy(policy)) throw new Error("Unrepresentable version policy");
  db.prepare("INSERT INTO version_policies VALUES(?,?,?,?,?)").run(
    id,
    version,
    JSON.stringify(policy),
    ruleToken(),
    ruleToken(),
  );
}
export function policyState(db: DatabaseSync, id: string, version: number) {
  const row = db
    .prepare(
      "SELECT document,principal_token FROM version_policies WHERE entry_id=? AND version=?",
    )
    .get(id, version);
  if (!row) return undefined;
  const policy = JSON.parse(String(row.document));
  return knownPolicy(policy)
    ? { policy, token: String(row.principal_token) }
    : undefined;
}
export function deprecate(db: DatabaseSync, id: string): void {
  db.prepare("INSERT OR IGNORE INTO retained_deprecations VALUES(?)").run(id);
  db.prepare(
    "UPDATE entries SET status='deprecated' WHERE id=? AND status IN ('active','conflicted')",
  ).run(id);
}
