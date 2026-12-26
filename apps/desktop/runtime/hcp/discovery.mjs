import { isDeepStrictEqual as equal } from "node:util";
import {
  openAuthorization,
  sourceJson,
} from "../../../../scripts/hcp/authorize-host.mjs";
import { ACCESS } from "../../../../scripts/hcp/trial-protocol.mjs";
const scope = "hcp:general_preferences:read",
  version = "2026-07-28";
const requireMatch = (ok) => {
  if (!ok) throw new Error("HCP provider validation failed");
};
const categories = [
  {
    id: "general_preferences",
    name: "General preferences",
    description: "Communication style, formatting, language preferences",
    sensitivity: "low",
    registry: "2",
  },
  {
    id: "work_context",
    name: "Work context",
    description: "Role, tools, professional preferences",
    sensitivity: "medium",
    registry: "2",
  },
];
export async function discover(source, read = sourceJson, signal) {
  const { configuration: c, profile } = source.descriptor,
    base = c.issuer;
  requireMatch(
    profile?.profile === "claude-code" &&
      /^https:\/\/localhost:\d+$/.test(base) &&
      base === c.resource &&
      equal(c.clients, [
        {
          id: "claude-code-c7b",
          name: "Claude Code C7b synthetic trial",
          operator: { id: "https://www.anthropic.com", name: "Anthropic" },
          redirectUri:
            "https://127.0.0.1:" + profile.callbackPort + "/callback",
        },
      ]),
  );
  const first = await read(source, "/v2/mcp", {
    signal,
    discover: {
      jsonrpc: "2.0",
      id: 1,
      method: "server/discover",
      params: {
        _meta: {
          "io.modelcontextprotocol/protocolVersion": version,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    },
  });
  const r = first.result;
  requireMatch(
    first.jsonrpc === "2.0" &&
      first.id === 1 &&
      !first.error &&
      r?.resultType === "complete" &&
      equal(r.supportedVersions, [version]) &&
      equal(r.capabilities, {
        tools: {},
        extensions: {
          "example.hcp/hcp": {
            discovery: base + "/experiment/capabilities",
            conformsTo: [],
          },
        },
      }) &&
      r.cacheScope === "private" &&
      r.ttlMs === 0,
  );
  const p = await read(source, "/experiment/capabilities", { signal });
  requireMatch(
    p.experimental === true &&
      !Object.hasOwn(p, "conformsTo") &&
      p.provider === base &&
      p.protocolTarget === "HCP 2.0-draft-4" &&
      p.hcp_version === "2.0-draft-4" &&
      p.category_registry === "2" &&
      equal(p.supported_categories, categories) &&
      p.minimization_method === "lexical" &&
      p.publicEntryRead === true &&
      p.publicEntryWrite === false &&
      equal(p.writeDeclarationTypes, []) &&
      ["entries", "grants", "audit", "mcp"].every(
        (n) => p[n + "_endpoint"] === base + "/v2/" + n,
      ) &&
      p.protected_resource_metadata ===
        base + "/.well-known/oauth-protected-resource",
  );
  const m = await read(source, "/.well-known/oauth-protected-resource", {
    signal,
  });
  requireMatch(
    m.resource === base &&
      equal(m.authorization_servers, [base]) &&
      equal(m.bearer_methods_supported, ["header"]) &&
      Array.isArray(m.scopes_supported) &&
      m.scopes_supported.includes(scope),
  );
  const a = await read(source, "/.well-known/oauth-authorization-server", {
    signal,
  });
  requireMatch(
    a.issuer === base &&
      a.authorization_endpoint === base + "/auth" &&
      a.token_endpoint === base + "/token" &&
      equal(a.response_types_supported, ["code"]) &&
      equal(a.response_modes_supported, ["form_post"]) &&
      equal(a.code_challenge_methods_supported, ["S256"]),
  );
  return [first, p, m, a];
}
export async function connect(source, session, signal) {
  await discover(source, sourceJson, signal);
  signal?.throwIfAborted();
  const flow = await openAuthorization(source, {
    installed: true,
    checkToken(t) {
      session.pending();
      requireMatch(
        Object.keys(t).every((k) =>
          [
            "access_token",
            "token_type",
            "expires_in",
            "scope",
            "authorization_details",
          ].includes(k),
        ) &&
          typeof t.access_token === "string" &&
          /^[A-Za-z0-9_-]{20,512}$/.test(t.access_token) &&
          t.token_type === "Bearer" &&
          Number.isInteger(t.expires_in) &&
          t.expires_in > 0 &&
          t.expires_in <= 900 &&
          t.scope === scope &&
          equal(t.authorization_details, [ACCESS]),
      );
      requireMatch(
        session.current(t.access_token) >=
          Date.now() + t.expires_in * 1000 - 1000,
      );
    },
    checkGrant(t, own) {
      session.pending();
      requireMatch(
        equal(own, { grant: session.approved, directives: [] }) &&
          Date.parse(own.grant.expiresAt) >= session.current(t.access_token),
      );
    },
  });
  try {
    signal?.throwIfAborted();
    session.begin(flow.url);
    return flow;
  } catch (e) {
    await flow.close();
    throw e;
  }
}
