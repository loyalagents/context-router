import { permitsPurpose } from "./use-policy";
/** Bounded experiment policy vocabulary; authority is never inferred from login. */
import {
  ReadResultError,
  validCore,
  validDirectiveInput,
} from "./core-contract";
export const CREDENTIAL_FAMILY_SECONDS = 30 * 86400;
export const ACCESS_TYPE =
  "https://hcp.example/spec/authorization/context-access";
export const CATEGORIES = {
  general_preferences: "Communication style, formatting, language preferences",
  work_context: "Role, tools, professional preferences",
};
export const PURPOSES = [
  {
    code: "https://example.test/purpose/synthetic-review",
    description: "Review the synthetic person's preferences",
  },
  {
    code: "https://example.test/purpose/work-planning",
    description: "Plan the synthetic person's work",
  },
];
export const CONTEXT_SCOPES = Object.keys(CATEGORIES).flatMap((category) =>
  ["read", "write"].map((action) => `hcp:${category}:${action}`),
);
export class AuthorityError extends Error {
  constructor(
    readonly kind: "invalid" | "unauthenticated" | "denied" = "denied",
  ) {
    super(
      kind === "invalid"
        ? "Invalid experiment request"
        : kind === "unauthenticated"
          ? "Authentication required"
          : "Not authorized",
    );
  }
}
export const invalid = (): never => {
  throw new AuthorityError("invalid");
};
export const denied = (): never => {
  throw new AuthorityError("denied");
};
export const object = (v: any): v is Record<string, any> =>
  !!v && typeof v === "object" && !Array.isArray(v);
export function keys(value: any, allowed: string[]): void {
  if (
    !object(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    invalid();
}
export function strings(value: any, min = 1, max = 100): value is string[] {
  return (
    Array.isArray(value) &&
    value.length >= min &&
    value.length <= max &&
    value.every(
      (v) => typeof v === "string" && v.length > 0 && v.length <= 512,
    ) &&
    new Set(value).size === value.length
  );
}
export function uri(v: any): boolean {
  if (typeof v !== "string" || v.length > 512 || /%(?![\da-f]{2})/i.test(v))
    return false;
  // Validate original RFC 3986 components before URL can repair/normalize them.
  // The bounded experiment accepts Node-supported URI hosts (not IPvFuture).
  const parts =
    /^([A-Za-z][A-Za-z0-9+.-]*):(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#([^#]*))?$/.exec(
      v,
    );
  if (!parts) return false;
  const [, scheme, authority, path, query = "", fragment = ""] = parts;
  if (
    !/^[A-Za-z0-9._~!$&'()*+,;=:@%/-]*$/.test(path) ||
    !/^[A-Za-z0-9._~!$&'()*+,;=:@%/?-]*$/.test(query) ||
    !/^[A-Za-z0-9._~!$&'()*+,;=:@%/?-]*$/.test(fragment) ||
    (authority !== undefined &&
      !/^(?:[A-Za-z0-9._~!$&'()*+,;=:%-]*@)?(?:[A-Za-z0-9._~!$&'()*+,;=%-]*|\[[A-Fa-f0-9:.]+\])(?::[0-9]*)?$/.test(
        authority,
      )) ||
    (/^https?$/i.test(scheme) && !authority)
  )
    return false;
  try {
    new URL(v); // Check host/address/port syntax, retaining the original identifier.
    return true;
  } catch {
    return false;
  }
}
export const privateId = (v: any): boolean =>
  typeof v === "string" &&
  /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
    v,
  );
export function validCategories(input: unknown, min = 1): input is string[] {
  return (
    strings(input, min) &&
    input.every((c) => Object.prototype.hasOwnProperty.call(CATEGORIES, c))
  );
}
export function categories(input: any, min = 1): void {
  if (!validCategories(input, min)) invalid();
}
export const purposeCode = (value: unknown): boolean =>
  uri(value) && validCore("common.json#/$defs/purposeCode", value);
export function validateAccess(
  input: any,
  allowMissingPurposes = false,
): any[] {
  if (!Array.isArray(input) || !input.length || input.length > 20) invalid();
  const writePurposes = new Set<string>();
  for (const d of input) {
    keys(d, ["type", "actions", "categories", "purposes", "narrowedTo"]);
    if (
      d.type !== ACCESS_TYPE ||
      !strings(d.actions) ||
      !d.actions.includes("read") ||
      d.actions.some((action: string) => !["read", "write"].includes(action))
    )
      invalid();
    categories(d.categories);
    if (!(allowMissingPurposes && d.purposes === undefined)) {
      if (
        !Array.isArray(d.purposes) ||
        !d.purposes.length ||
        d.purposes.length > 20
      )
        invalid();
      for (const p of d.purposes) {
        keys(p, ["code", "description"]);
        if (
          !purposeCode(p.code) ||
          typeof p.description !== "string" ||
          !p.description.trim() ||
          p.description.length > 512
        )
          invalid();
      }
      if (new Set(d.purposes.map((p) => p.code)).size !== d.purposes.length)
        invalid();
      if (d.actions.includes("write")) {
        if (d.purposes.length !== 1) invalid();
        writePurposes.add(d.purposes[0].code);
      }
    }
    if (d.narrowedTo !== undefined) {
      keys(d.narrowedTo, ["entryIds"]);
      if (
        !strings(d.narrowedTo.entryIds, 0) ||
        !d.narrowedTo.entryIds.every(privateId)
      )
        invalid();
    }
  }
  if (writePurposes.size > 1) invalid();
  return structuredClone(input);
}
export function scopeAccess(scope: any): any[] {
  if (typeof scope !== "string" || !scope.trim() || scope.length > 2048)
    invalid();
  const values = scope.split(" ");
  if (!strings(values)) invalid();
  const byCategory = new Map<string, Set<string>>();
  for (const s of values) {
    const match = /^hcp:([^:]+):(read|write)$/.exec(s);
    if (!match) invalid();
    categories([match[1]]);
    const actions = byCategory.get(match[1]) ?? new Set<string>();
    actions.add(match[2]);
    byCategory.set(match[1], actions);
  }
  return validateAccess(
    [...byCategory].map(([category, actions]) => ({
      type: ACCESS_TYPE,
      actions: ["read", "write"].filter((action) => actions.has(action)),
      categories: [category],
    })),
    true,
  );
}
// Only provider-validated registrations reach this policy.
export const DEMO_SECONDS = 900;
export const LOCAL_CLIENT = Object.freeze({
  id: "cr-local-review",
  name: "Context Router · Local review",
  operator: Object.freeze({
    id: "https://example.test/operators/local-demo-person",
    name: "You (local demo operator)",
  }),
});
export const DESKTOP_REHEARSAL = Object.freeze({
  id: "cr-desktop-rehearsal",
  name: "Context Router · Desktop MCP (offline)",
  operator: LOCAL_CLIENT.operator,
});
export const localRegistration = (id: string) =>
  [LOCAL_CLIENT, DESKTOP_REHEARSAL].find((client) => client.id === id);
export const demoClient = (client: { id: string }) =>
  client.id === "claude-code-c7b" || !!localRegistration(client.id);
export function checkDemoAccess(
  client: { id: string },
  access: any[],
  scopeOnly = false,
): void {
  if (!demoClient(client)) return;
  const [d] = access;
  if (
    access.length !== 1 ||
    d.actions.length !== 1 ||
    d.actions[0] !== "read" ||
    d.categories.length !== 1 ||
    d.categories[0] !== "general_preferences" ||
    d.narrowedTo !== undefined ||
    (!scopeOnly &&
      (d.purposes?.length !== 1 ||
        d.purposes[0].code !== PURPOSES[0].code ||
        d.purposes[0].description !== PURPOSES[0].description))
  )
    invalid();
}

export function matchesOperator(id: string, operators?: string[]): boolean {
  if (operators === undefined) return true;
  return operators.some((value) => {
    if (value.includes(":")) return id === value;
    let host: string;
    try {
      host = new URL(id).hostname.toLowerCase();
    } catch {
      return false;
    }
    const domain = value.toLowerCase();
    return host === domain || host.endsWith("." + domain);
  });
}
function validClaims(value: unknown): value is string[] {
  return strings(value) && value.every(uri);
}
// A damaged selector cannot establish that the rule misses this client.
// Another independently valid selector can still prove it is irrelevant.
function ruleDecision(
  rule: any,
  client: any,
  category: string,
): "excluded" | "deny" | "uncertain" {
  if (!object(rule)) return "uncertain";
  const { operators, categories, requires } = rule;
  const opsOK = operators === undefined || validOperators(operators);
  const catsOK = categories === undefined || validCategories(categories);
  const claimsOK = requires === undefined || validClaims(requires);
  if (opsOK && !matchesOperator(client.operator.id, operators))
    return "excluded";
  if (catsOK && categories && !categories.includes(category)) return "excluded";
  if (
    claimsOK &&
    requires &&
    requires.every((claim: string) => client.claims?.includes(claim))
  )
    return "excluded";
  if (
    !opsOK ||
    !catsOK ||
    !claimsOK ||
    rule.effect !== "deny" ||
    (operators === undefined && requires === undefined)
  )
    return "uncertain";
  return "deny";
}
export function deniedCategories(
  client: any,
  list: string[],
  rules: any[],
  mode: "enforce" | "review" | "confirmed" = "enforce",
): string[] {
  // Uncertainty blocks access and withholds consent/grant projections.
  // Only proven denials can end grants or be attributed to a policy in history.
  return list.filter((category) => {
    let blocked = false;
    for (const rule of rules) {
      const decision = ruleDecision(rule, client, category);
      if (decision === "uncertain" && mode === "review")
        throw new ReadResultError();
      if (
        decision === "deny" ||
        (decision === "uncertain" && mode === "enforce")
      )
        blocked = true;
    }
    return blocked;
  });
}
export function evaluateEntry(
  grant: any,
  entry: any,
  purpose: string,
  rules: any[],
  now: number,
): boolean {
  if (
    entry.record?.status !== "active" ||
    (entry.assertion?.validUntil != null &&
      (!Number.isFinite(Date.parse(entry.assertion.validUntil)) ||
        Date.parse(entry.assertion.validUntil) <= now))
  )
    return false;
  return (
    permitsPurpose(entry, purpose) && hasReadReach(grant, entry, purpose, rules)
  );
}
/** Grant scope and standing rules only. This never authorizes disclosing content. */
export function hasReadReach(
  grant: any,
  entry: any,
  purpose: string,
  rules: any[],
): boolean {
  const entryCategories = entry.classification?.categories;
  if (
    !strings(entryCategories) ||
    deniedCategories(grant.client, entryCategories, rules).length
  )
    return false;
  return grant.access.some((d: any) => {
    // Persisted unsupported or malformed restrictions reach nothing, including future keys.
    try {
      validateAccess([d]);
    } catch {
      return false;
    }
    return (
      d.actions.includes("read") &&
      d.purposes.some((p: any) => p.code === purpose) &&
      d.categories.some((c: string) => entryCategories.includes(c)) &&
      (d.narrowedTo === undefined || d.narrowedTo.entryIds.includes(entry.id))
    );
  });
}
function validOperators(values: unknown): boolean {
  return (
    strings(values) &&
    values.every(
      (v) =>
        uri(v) ||
        /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/i.test(v),
    )
  );
}
// Only a separately valid selector can exclude a retained restriction.
export function clientDirectives(
  operator: string,
  reached: string[],
  directives: any[],
): any[] {
  return directives.filter((d) => {
    if (!object(d)) throw new ReadResultError();
    const ops = d.operators,
      cats = d.categories;
    const validOps = ops === undefined || validOperators(ops);
    const validCats = cats === undefined || validCategories(cats);
    if (validOps && !matchesOperator(operator, ops)) return false;
    if (validCats && cats && !cats.some((c: string) => reached.includes(c)))
      return false;
    if (!validOps || !validCats || !validCore("directive.json", d))
      throw new ReadResultError();
    return true;
  });
}
export function matchingDirectives(grant: any, directives: any[]): any[] {
  const reached = grant.access.flatMap((d: any) => d.categories);
  return directives.filter(
    (d) =>
      object(d) &&
      (d.operators === undefined || validOperators(d.operators)) &&
      matchesOperator(grant.client.operator.id, d.operators) &&
      (d.categories === undefined ||
        (validCategories(d.categories) &&
          d.categories.some((c: string) => reached.includes(c)))),
  );
}
export function effectiveDirective(
  directives: any[],
  action: string,
): "deny" | "ask-first" | "permit" | undefined {
  const effects = directives
    .filter((d) => d.action === action)
    .map((d) => d.effect);
  return (["deny", "ask-first", "permit"] as const).find((e) =>
    effects.includes(e),
  );
}
export function validatePolicy(input: any): {
  rules: any[];
  directives: any[];
} {
  keys(input, ["rules", "directives"]);
  for (const kind of ["rules", "directives"]) {
    if (!Array.isArray(input[kind]) || input[kind].length > 100) invalid();
    for (const p of input[kind]) {
      keys(
        p,
        kind === "rules"
          ? ["operators", "requires", "categories"]
          : ["action", "effect", "text", "categories", "operators"],
      );
      if (p.categories !== undefined) categories(p.categories);
      if (p.operators !== undefined && !validOperators(p.operators)) invalid();
      if (kind === "rules") {
        if (p.operators === undefined && p.requires === undefined) invalid();
        if (p.requires !== undefined && !validClaims(p.requires)) invalid();
      } else if (
        !validDirectiveInput(p) ||
        (!["share", "sign", "transact"].includes(p.action) && !uri(p.action)) ||
        !["deny", "ask-first", "permit"].includes(p.effect) ||
        typeof p.text !== "string" ||
        !p.text.trim() ||
        p.text.length > 2048
      )
        invalid();
    }
  }
  return structuredClone(input);
}
