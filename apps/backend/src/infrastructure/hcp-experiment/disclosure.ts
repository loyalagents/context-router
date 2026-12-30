/** Pure, bounded read selection and public projection. No transport or authority issuance. */
import type { DatabaseSync } from "node:sqlite";
import { effectivePurposes } from "./use-policy";
import { storedEntry } from "./writes";
import { confirmed } from "./entry-state";
import { validCore } from "./core-contract";
import {
  denied,
  deniedCategories,
  evaluateEntry,
  object,
  clientDirectives,
  purposeCode,
  CATEGORIES,
  validateAccess,
  AuthorityError,
} from "./policy";
// Public advice is selected from fixed requirements, never exception messages,
// submitted values/property names, retained data or authorization policy.
const READ_VALIDATION = {
  arguments:
    "Read arguments must be an object containing only supported fields.",
  purpose:
    "purpose must be a valid absolute URI of at most 512 UTF-16 code units.",
  purposeDescription:
    "purposeDescription must contain non-whitespace text and be at most 2048 UTF-16 code units.",
  query:
    "query must contain non-whitespace text and be at most 8192 UTF-16 code units.",
  categories:
    "categories must be an array of 1 to 100 valid category codes, each at most 512 UTF-16 code units.",
  maxEntries: "maxEntries must be a positive safe integer.",
  version: "version must be a positive safe integer.",
  ref: "ref must be a nonempty string.",
} as const;
export class ReadValidationError extends AuthorityError {
  readonly detail: string;
  constructor(field: keyof typeof READ_VALIDATION) {
    super("invalid");
    this.detail = READ_VALIDATION[field];
  }
}
/** Only request-versus-grant failures carry a challenge; stored policy never does. */
export class ReadScopeError extends AuthorityError {
  constructor(
    readonly scopes: string[],
    readonly purpose?: string,
  ) {
    super("denied");
  }
}
export interface ReadRequest {
  kind: "query" | "get";
  purpose: string;
  purposeDescription?: string;
  query?: string;
  categories?: string[];
  maxEntries?: number;
  ref?: string;
  version?: number;
}
export function readRequest(
  kind: "query" | "get",
  input: any,
  ref?: string,
): ReadRequest {
  const allowed =
    kind === "query"
      ? ["query", "purpose", "purposeDescription", "categories", "maxEntries"]
      : ["purpose", "purposeDescription", "version"];
  if (
    !object(input) ||
    Object.keys(input).some((key) => !allowed.includes(key))
  )
    throw new ReadValidationError("arguments");
  if (!purposeCode(input.purpose)) throw new ReadValidationError("purpose");
  // Only the optional description has no separate omission semantics.
  if (input.purposeDescription === null) {
    input = { ...input };
    delete input.purposeDescription;
  }
  if (
    input.purposeDescription !== undefined &&
    (typeof input.purposeDescription !== "string" ||
      !input.purposeDescription.trim() ||
      input.purposeDescription.length > 2048)
  )
    throw new ReadValidationError("purposeDescription");
  if (kind === "query") {
    if (
      typeof input.query !== "string" ||
      !input.query.trim() ||
      input.query.length > 8192
    )
      throw new ReadValidationError("query");
    if (
      input.categories !== undefined &&
      (!Array.isArray(input.categories) ||
        input.categories.length === 0 ||
        input.categories.length > 100 ||
        input.categories.some(
          (v: any) =>
            typeof v !== "string" ||
            !v ||
            v.length > 512 ||
            !validCore("common.json#/$defs/category", v),
        ))
    )
      throw new ReadValidationError("categories");
    if (
      input.maxEntries !== undefined &&
      (!Number.isSafeInteger(input.maxEntries) || input.maxEntries < 1)
    )
      throw new ReadValidationError("maxEntries");
    return {
      ...input,
      purpose: input.purpose,
      kind,
      maxEntries: Math.min(input.maxEntries ?? 5, 20),
      ...(input.categories === undefined
        ? {}
        : { categories: [...new Set<string>(input.categories)] }),
    };
  }
  if (
    input.version !== undefined &&
    (!Number.isSafeInteger(input.version) || input.version < 1)
  )
    throw new ReadValidationError("version");
  return { ...input, purpose: input.purpose, kind, ref };
}
const tokens = (s: string): Set<string> =>
  new Set(
    s
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [],
  );
function leaves(value: any): string[] {
  if (Array.isArray(value)) return value.flatMap(leaves);
  if (value !== null && typeof value === "object")
    return Object.keys(value)
      .sort()
      .flatMap((k) => leaves(value[k]));
  return [String(value)];
}
export function selectRead(
  db: DatabaseSync,
  grant: any,
  request: ReadRequest,
  rules: any[],
  now: number,
): { entries: any[]; categories: string[] } {
  const access = grant.access.filter((d: any) => {
    try {
      validateAccess([d]);
      return d.purposes.some((p: any) => p.code === request.purpose);
    } catch {
      return false;
    }
  });
  const requestedScopes = (request.categories ?? [])
    .filter((c) => Object.prototype.hasOwnProperty.call(CATEGORIES, c))
    .map((c) => `hcp:${c}:read`);
  if (!access.length)
    throw new ReadScopeError(requestedScopes, request.purpose);
  const permitted = [
    ...new Set<string>(access.flatMap((d: any) => d.categories)),
  ];
  const searched = request.categories ?? permitted;
  if (request.kind === "query") {
    if (searched.some((c) => !permitted.includes(c)))
      throw new ReadScopeError(
        requestedScopes,
        searched.every((c) =>
          grant.access.some((d: any) => d.categories.includes(c)),
        )
          ? request.purpose
          : undefined,
      );
    if (deniedCategories(grant.client, searched, rules).length) denied();
  }
  let rows: any[];
  if (request.kind === "get") {
    const row: any = db
      .prepare("SELECT entry_id FROM grant_refs WHERE grant_id=? AND ref=?")
      .get(grant.grantId, request.ref);
    if (!row) denied();
    rows = db.prepare("SELECT * FROM entries WHERE id=?").all(row.entry_id);
  } else rows = db.prepare("SELECT * FROM entries ORDER BY id").all();
  const selected: any[] = [];
  for (const row of rows) {
    const currentEntry = storedEntry(db, row.id);
    if (
      grant.app &&
      request.kind === "get" &&
      request.version !== undefined &&
      request.version !== currentEntry.record.version
    )
      denied();
    const classification = currentEntry.classification;
    if (!evaluateEntry(grant, currentEntry, request.purpose, rules, now))
      continue;
    if (
      request.kind === "query" &&
      !classification.categories.some((c: string) => searched.includes(c))
    )
      continue;
    const entry =
      request.version === undefined
        ? currentEntry
        : storedEntry(db, row.id, request.version);
    if (!entry) continue;
    if (!evaluateEntry(grant, entry, request.purpose, rules, now)) continue;
    // Category disclosure requires a detail that actually reaches this entry.
    const covered = new Set<string>(
      access
        .filter(
          (d: any) => !d.narrowedTo || d.narrowedTo.entryIds.includes(row.id),
        )
        .flatMap((d: any) => d.categories),
    );
    if (
      request.kind === "query" &&
      !classification.categories.some(
        (c: string) => searched.includes(c) && covered.has(c),
      )
    )
      continue;
    selected.push({
      entry,
      current: currentEntry,
      categories: classification.categories.filter((c: string) =>
        covered.has(c),
      ),
    });
  }
  if (request.kind === "get") {
    if (selected.length !== 1) denied();
    return { entries: selected, categories: selected[0].categories };
  }
  const words = tokens(request.query!);
  const ranked = selected
    .map((item) => {
      const indexed = tokens(leaves(item.entry.content.value).join(" "));
      return { item, score: [...words].filter((w) => indexed.has(w)).length };
    })
    .filter((r) => r.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score || a.item.entry.id.localeCompare(b.item.entry.id),
    );
  return {
    entries: ranked.slice(0, request.maxEntries).map((r) => r.item),
    categories: searched,
  };
}
export function readDirectives(
  grant: any,
  entries: any[],
  directives: any[],
): any[] {
  return clientDirectives(
    grant.client.operator.id,
    entries.flatMap((e) => e.entry.classification.categories),
    directives,
  );
}
export function validity(item: any): number {
  return Math.min(
    ...[item.entry, item.current].map((e) =>
      e.assertion.validUntil == null
        ? Infinity
        : Date.parse(e.assertion.validUntil),
    ),
  );
}
export function project(
  item: any,
  refs: Map<string, string>,
  useUntil: number,
): any {
  const e = item.entry,
    classification: any = { categories: item.categories };
  // This slice derives no credentials. Never forward a stored caller's claim
  // about provider disclosure; retain every other field and malformed shape so
  // shared result validation still refuses unrelated invalid retained evidence.
  const evidence = Array.isArray(e.evidence)
    ? e.evidence.map((value: any) => {
        if (!value || typeof value !== "object" || Array.isArray(value))
          return value;
        const { revealed: _revealed, ...stored } = value;
        return stored;
      })
    : e.evidence;
  if (e.classification.dimension !== undefined)
    classification.dimension = e.classification.dimension;
  const permitted = effectivePurposes(e, item.current);
  if (permitted === undefined || permitted?.length === 0) denied();
  if (permitted !== null) classification.permittedPurposes = permitted;
  return {
    ref: refs.get(e.id),
    version: e.record.version,
    content: e.content,
    assertion: e.assertion,
    evidence,
    classification,
    standing: {
      assurance: e.record.provenance.assertedBy.assurance,
      confirmed: confirmed(e),
    },
    useUntil: new Date(useUntil).toISOString(),
    relationships: e.record.relationships
      .filter((r: any) => refs.has(r.target))
      .map((r: any) => ({ type: r.type, target: refs.get(r.target) })),
  };
}
