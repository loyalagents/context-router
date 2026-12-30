import { generateKeyPairSync } from "node:crypto";
import { parseRequestJson } from "./request-json";
import { AuthorizationRepository, random } from "./authority";
import {
  ACCESS_TYPE,
  AuthorityError,
  CREDENTIAL_FAMILY_SECONDS,
  CONTEXT_SCOPES,
  denied,
  scopeAccess,
  checkDemoAccess,
  validateAccess,
} from "./policy";
// Node 24's synchronous ESM loader; this module is qualified in native child tests.
const { Provider, interactionPolicy, errors } = require("oidc-provider");

export function authorizationProvider(authority: AuthorizationRepository): any {
  const { issuer, resource, clients } = authority.configuration;
  const scopes = CONTEXT_SCOPES;
  const material = authority.protocolSecrets(() => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    return {
      jwks: {
        keys: [
          {
            ...privateKey.export({ format: "jwk" }),
            kid: random(),
            use: "sig",
            alg: "RS256",
          },
        ],
      },
      cookies: [random(), random()],
    };
  });
  const policy = interactionPolicy.base();
  policy.get("consent").checks.clear();
  policy
    .get("consent")
    .checks.add(
      new interactionPolicy.Check(
        "affirmative_consent",
        "A new explicit approval is required",
        (ctx: any) => !ctx.oidc.result?.consent?.grantId,
      ),
    );
  const projected = (id: string, clientId: string) =>
    authority.oauthGrant(id, clientId);
  const remaining = (grant: any, max: number) => {
    const deadline =
      grant.expiresAt === null
        ? Date.parse(grant.issuedAt) + CREDENTIAL_FAMILY_SECONDS * 1000
        : Date.parse(grant.expiresAt);
    const seconds = Math.min(
      max,
      Math.floor(deadline / 1000) - Math.floor(Date.now() / 1000),
    );
    if (seconds <= 0) denied();
    return seconds;
  };
  // oidc-provider consumes codes and rotates refresh tokens before its
  // access-token hook. Check the library's parsed form before lookup so a
  // wrong resource cannot spend a credential or trigger replay revocation.
  function validateTokenRequest(body: Record<string, unknown>) {
    if (body.resource !== resource) throw new errors.InvalidTarget();
    const allowed =
      body.grant_type === "authorization_code"
        ? [
            "grant_type",
            "client_id",
            "code",
            "code_verifier",
            "redirect_uri",
            "resource",
          ]
        : ["grant_type", "client_id", "refresh_token", "resource"];
    if (
      (body.grant_type !== "authorization_code" &&
        body.grant_type !== "refresh_token") ||
      Object.keys(body).some(
        (k) => !allowed.includes(k) || typeof body[k] !== "string",
      )
    )
      throw new errors.InvalidRequest();
  }
  class Adapter {
    constructor(private model: string) {}
    async upsert(id: string, payload: any, expiresIn: number) {
      authority.protocolUpsert(this.model, id, payload, expiresIn);
    }
    async find(id: string) {
      if (this.model === "AuthorizationCode" || this.model === "RefreshToken")
        validateTokenRequest(Provider.ctx.oidc.body);
      return authority.protocolFind(this.model, id);
    }
    async findByUid(uid: string) {
      return authority.protocolFind(this.model, uid, true);
    }
    async consume(id: string) {
      try {
        authority.protocolConsume(this.model, id);
      } catch {
        throw new errors.InvalidGrant("Grant source unavailable");
      }
    }
    async destroy(id: string) {
      authority.protocolDestroy(this.model, id);
    }
    async revokeByGrantId(id: string) {
      authority.protocolRevoke(id);
    }
  }
  const provider = new Provider(issuer, {
    adapter: Adapter,
    jwks: material.jwks,
    clients: clients.map((c) => ({
      client_id: c.id,
      client_name: c.name,
      redirect_uris: [c.redirectUri],
      response_types: ["code"],
      grant_types: ["authorization_code", "refresh_token"],
      token_endpoint_auth_method: "none",
      authorization_details_types: [ACCESS_TYPE],
    })),
    scopes: [],
    responseTypes: ["code"],
    clientAuthMethods: ["none"],
    clockTolerance: 0,
    allowOmittingSingleRegisteredRedirectUri: false,
    enableHttpPostMethods: false,
    issueRefreshToken: (_ctx: any, _client: any, source: any) =>
      projected(source.grantId, source.clientId).grantType === "persistent",
    rotateRefreshToken: true,
    pkce: { required: () => true },
    expiresWithSession: () => false,
    cookies: {
      keys: material.cookies,
      long: { secure: true, httpOnly: true, sameSite: "lax" },
      short: { secure: true, httpOnly: true, sameSite: "lax" },
    },
    interactions: {
      policy,
      url: (_ctx: any, interaction: any) => `/interaction/${interaction.uid}`,
    },
    findAccount: (_ctx: any, id: string) =>
      id === authority.accountId()
        ? { accountId: id, claims: async () => ({ sub: id }) }
        : undefined,
    loadExistingGrant: async (ctx: any) =>
      ctx.oidc.result?.consent?.grantId
        ? provider.Grant.find(ctx.oidc.result.consent.grantId)
        : undefined,
    ttl: {
      Grant: (_ctx: any, token: any) =>
        remaining(
          projected(token.jti, token.clientId),
          CREDENTIAL_FAMILY_SECONDS,
        ),
      RefreshToken: (_ctx: any, token: any) =>
        remaining(
          projected(token.grantId, token.clientId),
          CREDENTIAL_FAMILY_SECONDS,
        ),
      AuthorizationCode: 60,
      AccessToken: 3600,
      Session: 12 * 3600,
      Interaction: 600,
    },
    features: {
      devInteractions: { enabled: false },
      userinfo: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      pushedAuthorizationRequests: { enabled: false },
      requestObjects: { enabled: false },
      registration: { enabled: false },
      registrationManagement: { enabled: false },
      clientIdMetadataDocument: { enabled: false },
      deviceFlow: { enabled: false },
      clientCredentials: { enabled: false },
      ciba: { enabled: false },
      introspection: { enabled: false },
      revocation: { enabled: false },
      dPoP: { enabled: false },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => {
          throw new errors.InvalidTarget();
        },
        useGrantedResource: () => false,
        getResourceServerInfo: (_ctx: any, indicator: string) => {
          if (indicator !== resource) throw new errors.InvalidTarget();
          return {
            scope: scopes.join(" "),
            audience: resource,
            accessTokenFormat: "opaque",
            accessTokenTTL: 3600,
          };
        },
      },
      richAuthorizationRequests: {
        enabled: true,
        types: {
          [ACCESS_TYPE]: {
            validate: (_ctx: any, detail: any) => {
              // The provider also calls this hook on /token before lookup.
              try {
                validateAccess([detail]);
              } catch (error) {
                if (error instanceof AuthorityError && error.kind === "invalid")
                  throw new errors.InvalidAuthorizationDetails();
                throw error;
              }
            },
          },
        },
        authorizationDetailsForGrantSource: (_ctx: any, source: any) => {
          const grant = projected(source.grantId, source.clientId);
          source.scope = grant.scopes.join(" ");
          source.expiresIn = remaining(grant, 60);
          source.exp = Math.floor(Date.now() / 1000) + source.expiresIn;
          return grant.access;
        },
        authorizationDetailsForAccessToken: (ctx: any, token: any) => {
          validateTokenRequest(ctx.oidc.body);
          const grant = projected(token.grantId, token.clientId);
          token.scope = grant.scopes.join(" ");
          token.expiresIn = remaining(grant, 3600);
          token.exp = Math.floor(Date.now() / 1000) + token.expiresIn;
          return grant.access;
        },
      },
    },
    renderError: (ctx: any) => {
      ctx.type = "application/json";
      ctx.body = { error: "invalid_request" };
    },
  });
  // Never let library diagnostics serialize credentials or request/response context.
  provider.on("server_error", () => {});
  provider.use(async (ctx: any, next: () => Promise<void>) => {
    // After a crash a local decision may be final while OIDC still has no
    // result. Resuming that prompt would create a second interaction ID.
    if (ctx.path.startsWith("/auth/")) {
      const id = ctx.cookies.get(provider.cookieName("resume"));
      if (
        !id ||
        ctx.path !== "/auth/" + id ||
        !authority.protocolFind("Interaction", id)?.result
      ) {
        ctx.status = 403;
        ctx.body = { error: "invalid_request" };
        return;
      }
    }
    await next();
    if (
      ctx.path === "/.well-known/oauth-authorization-server" &&
      ctx.status === 200
    ) {
      ctx.body.response_modes_supported = ["form_post"];
      ctx.body.scopes_supported = scopes;
    }
    if (ctx.path === "/token" && ctx.status >= 400 && ctx.body?.error)
      ctx.body = { error: ctx.body.error };
    if (ctx.path === "/token" && ctx.status === 200) {
      const token = authority.protocolFind(
        "AccessToken",
        ctx.body?.access_token,
      );
      const remainingSeconds = token?.exp - Math.ceil(Date.now() / 1000);
      if (!token || !(remainingSeconds > 0) || !(ctx.body.expires_in > 0)) {
        ctx.status = 400;
        ctx.body = { error: "invalid_grant" };
      } else
        ctx.body.expires_in = Math.min(ctx.body.expires_in, remainingSeconds);
    }
  });
  return provider;
}

type AuthorizationErrorCode =
  | "invalid_authorization_details"
  | "invalid_request"
  | "invalid_target"
  | "invalid_scope";
export type AuthorizationErrorPost = {
  error: AuthorizationErrorCode;
  callback: string;
  state: string;
};

export function authorizationError(
  params: URLSearchParams,
  authority: AuthorizationRepository,
): { error: "invalid_request" } | AuthorizationErrorPost | undefined {
  // A form may target only this registration, with one unambiguous state.
  const client = authority.configuration.clients.find(
    (c) => c.id === params.get("client_id"),
  );
  const state = params.get("state");
  if (
    !client ||
    [
      "client_id",
      "redirect_uri",
      "state",
      "response_type",
      "response_mode",
    ].some((k) => params.getAll(k).length !== 1) ||
    params.get("redirect_uri") !== client.redirectUri ||
    params.get("response_type") !== "code" ||
    params.get("response_mode") !== "form_post" ||
    !state ||
    !/^[A-Za-z0-9_-]{22,128}$/.test(state)
  )
    return { error: "invalid_request" };

  const refuse = (error: AuthorizationErrorCode): AuthorizationErrorPost => ({
    error,
    callback: client.redirectUri,
    state,
  });
  const allowed = [
    "client_id",
    "redirect_uri",
    "response_type",
    "response_mode",
    "resource",
    "state",
    "code_challenge",
    "code_challenge_method",
    "scope",
    "authorization_details",
  ];
  for (const key of params.keys())
    if (!allowed.includes(key) || params.getAll(key).length !== 1)
      return refuse("invalid_request");
  if (
    params.get("code_challenge_method") !== "S256" ||
    !/^[A-Za-z0-9_-]{43}$/.test(params.get("code_challenge") ?? "")
  )
    return refuse("invalid_request");
  if (params.get("resource") !== authority.configuration.resource)
    return refuse("invalid_target");
  if (params.has("scope") === params.has("authorization_details"))
    return refuse("invalid_request");
  try {
    const access = params.has("authorization_details")
      ? validateAccess(parseRequestJson(params.get("authorization_details")!))
      : scopeAccess(params.get("scope"));
    checkDemoAccess(client, access, params.has("scope"));
  } catch {
    return refuse(
      params.has("scope") ? "invalid_scope" : "invalid_authorization_details",
    );
  }
}
