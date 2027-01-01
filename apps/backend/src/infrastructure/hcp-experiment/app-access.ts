/** Private application bindings. Never add version IDs or enrollment data to
 * the access details returned to an assistant. */
import type { DatabaseSync } from "node:sqlite";
import type { Category, Scope } from "./app-contract";
import type { AppBinding, Enrollment } from "./app-enrollment";
import {
  ACCESS_TYPE,
  CATEGORIES,
  PURPOSES,
  denied,
  evaluateEntry,
  invalid,
  keys,
  privateId,
} from "./policy";
import { storedEntry } from "./writes";

export interface AppRequest {
  reference: string;
  enrollment: Enrollment;
  category: Category;
  deadline: number;
}
export type Versions = { id: string; version: number }[];
export interface AppConsent extends AppRequest {
  versions: Versions;
}
export function scope(category: Category): Scope {
  if (category !== "general_preferences" && category !== "work_context")
    invalid();
  return {
    category,
    description: CATEGORIES[category],
    purpose: PURPOSES[category === "general_preferences" ? 0 : 1],
  };
}

export function expectedAccess(category: Category, entries?: Versions) {
  return [
    {
      type: ACCESS_TYPE,
      actions: ["read"],
      categories: [category],
      purposes: [scope(category).purpose],
      ...(entries
        ? { narrowedTo: { entryIds: entries.map((v) => v.id) } }
        : {}),
    },
  ];
}
export function enrolled(
  app: AppBinding,
  db: DatabaseSync,
  expected: Enrollment,
) {
  const e = app.read(db).find((x) => x.clientId === expected?.clientId);
  if (
    !e ||
    e.status !== "enrolled" ||
    !e.enrollmentId ||
    expected.status !== e.status ||
    e.enrollmentId !== expected.enrollmentId ||
    e.generation !== expected.generation ||
    e.revision !== expected.revision
  )
    denied();
  return e;
}
export function pendingRequest(
  db: DatabaseSync,
  clientId: string,
  now: number,
): AppRequest | undefined {
  const row = db
    .prepare(
      `SELECT document,interaction_id FROM consent_reviews WHERE consumed=0 AND expires_at>? AND json_extract(document,'$.client.id')=?`,
    )
    .get(now, clientId);
  if (!row) return;
  const request: AppRequest = JSON.parse(String(row.document)).app;
  if (
    !request ||
    request.reference !== row.interaction_id ||
    request.enrollment?.clientId !== clientId ||
    !(request.deadline > now)
  )
    denied();
  return request;
}
export function appVersions(entries: Versions) {
  if (!Array.isArray(entries) || !entries.length || entries.length > 100)
    invalid();
  for (const entry of entries) {
    keys(entry, ["id", "version"]);
    if (
      !privateId(entry.id) ||
      !Number.isSafeInteger(entry.version) ||
      entry.version < 1
    )
      invalid();
  }
  if (new Set(entries.map((e) => e.id)).size !== entries.length) invalid();
  return structuredClone(entries);
}

// Reuse this invariant at review, approval, token lookup and both sides of
// read preparation. A historical version is never interchangeable with a
// current one, even when its content and policy are identical.
export function verifyAppConsent(
  app: AppBinding,
  db: DatabaseSync,
  document: any,
  rules: any[],
  now: number,
) {
  const consent: AppConsent = document.app;
  if (
    !consent ||
    !consent.reference ||
    document.client?.id !== consent.enrollment?.clientId ||
    document.grantType !== "temporary" ||
    !(
      Date.parse(document.expiresAt) > now &&
      Date.parse(document.expiresAt) <= now + 900000
    )
  )
    denied();
  enrolled(app, db, consent.enrollment);
  const versions = appVersions(consent.versions);
  if (
    JSON.stringify(document.access) !==
    JSON.stringify(expectedAccess(consent.category, versions))
  )
    denied();
  const purpose = scope(consent.category).purpose.code;
  for (const { id, version } of versions) {
    const entry = storedEntry(db, id);
    if (
      !entry ||
      entry.record.version !== version ||
      entry.classification.categories.length !== 1 ||
      entry.classification.categories[0] !== consent.category ||
      !evaluateEntry(document, entry, purpose, rules, now)
    )
      denied();
  }
}
