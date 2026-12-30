import { hash, type AuthorizationRepository } from "./authority";
import { scope } from "./app-access";
import type { Connection, Management, Memory, Target } from "./app-contract";
import type { Enrollment } from "./app-enrollment";
import { AuthorityError, denied, invalid, keys } from "./policy";
import { serializeTool, type ReadTool } from "./mcp-contract";

type Connector = ReturnType<AuthorizationRepository["appConnector"]>;
type ReadResult = Management["simulateRead"][1];
type Snapshot = {
  enrollment: Enrollment;
  view: Connection;
  reference?: string;
  grantId?: string;
};

// Only this local simulator holds the connector capability and its bearer.
// Its person-facing controls go through ordinary authenticated management.
export function createConnections(
  authority: AuthorizationRepository,
  memory: (entry: any) => Memory,
) {
  const links = new Map<
    string,
    {
      revision: number;
      connector: Connector;
      token?: string;
      reference?: string;
    }
  >();
  const scopes = [scope("general_preferences"), scope("work_context")];
  function snapshot(token: string, enrollment: Enrollment): Snapshot {
    const { clientId, status } = enrollment;
    const client = authority.configuration.clients.find(
      (c) => c.id === clientId,
    )!;
    const pending = authority.appPending(token, clientId);
    const grant = authority
      .listGrants(token)
      .find((g) => g.client.id === clientId);
    if ((pending && grant) || (grant && !grant.app)) denied();
    const reference = pending?.reference ?? grant?.app.reference;
    const view: Connection = {
      clientId,
      name: client.name,
      operator: client.operator.name,
      status,
      stateKey: hash(JSON.stringify([enrollment, reference, grant?.grantId])),
    };
    if (pending) {
      const details = scope(pending.category);
      const entries = authority
        .managementEntries(token)
        .filter(
          (e) =>
            e.record.status === "active" &&
            e.classification.categories[0] === pending.category,
        )
        .map((e) => memory(e))
        .filter(
          (e) =>
            e.restrictions === null ||
            e.restrictions.includes(details.purpose.code),
        );
      view.pending = {
        ...details,
        expiresAt: new Date(pending.deadline).toISOString(),
        entries,
      };
    }
    if (grant) {
      const entries = grant.app.versions.map(({ id, version }) => {
        const entry = memory(authority.managementEntry(token, id).entry);
        if (entry.version !== version || entry.withdrawn) denied();
        return entry;
      });
      view.active = {
        ...scope(grant.app.category),
        expiresAt: grant.expiresAt,
        entries,
      };
    }
    return { enrollment, view, reference, grantId: grant?.grantId };
  }
  function checked(token: string, target: Target) {
    const enrolled = authority
      .appEnrollments(token)
      .find((e) => e.clientId === target.clientId);
    if (!enrolled) denied();
    const state = snapshot(token, enrolled);
    if (target.stateKey !== state.view.stateKey) denied();
    return state;
  }
  function link(token: string, enrollment: Enrollment) {
    const { clientId, revision } = enrollment;
    if (links.get(clientId)?.revision !== revision)
      links.set(clientId, {
        revision,
        connector: authority.appConnector(token, enrollment),
      });
    return links.get(clientId)!;
  }
  function bearer(token: string, state: Snapshot) {
    const local = link(token, state.enrollment);
    if (!state.grantId || !state.reference) denied();
    if (local.reference !== state.reference) {
      local.token = local.connector.accessToken(state.reference);
      local.reference = state.reference;
    }
    return local.token;
  }
  function change(token: string, data: Management["connection"][0]) {
    keys(data, ["clientId", "stateKey", "action"]);
    const state = checked(token, data),
      { view, enrollment, reference, grantId } = state;
    switch (data.action) {
      case "enroll":
      case "disconnect":
      case "block":
      case "unblock":
        authority.changeAppEnrollment(token, enrollment, data.action);
        break;
      case "decline":
        if (!view.pending) denied();
        authority.declineAppAccess(token, view.clientId, reference);
        break;
      case "revoke":
        if (!grantId) denied();
        authority.revoke(token, grantId);
        break;
      case "reconnect":
        links.delete(view.clientId);
        link(token, enrollment);
        if (grantId) bearer(token, state);
        return;
      default:
        invalid();
    }
    links.delete(view.clientId);
  }
  function request(token: string, data: Management["simulateRequest"][0]) {
    keys(data, ["clientId", "stateKey", "category"]);
    const { enrollment } = checked(token, data);
    return link(token, enrollment).connector.request(data.category);
  }
  function review(token: string, data: Management["reviewAccess"][0]) {
    keys(data, ["clientId", "stateKey", "entries", "durationSeconds"]);
    const { view, reference } = checked(token, data);
    if (!view.pending) denied();
    const ticket = authority.reviewAppAccess(
      token,
      view.clientId,
      reference,
      data.entries,
      data.durationSeconds,
      token,
    );
    const entries = data.entries.map(
      ({ id, version }) =>
        view.pending.entries.find(
          (e) => e.id === id && e.version === version,
        ) ?? denied(),
    );
    return {
      ticket,
      details: {
        ...scope(view.pending.category),
        name: view.name,
        operator: view.operator,
        entries,
        expiresAt: ticket.expiresAt,
        reviewExpiresAt: ticket.reviewExpiresAt,
        copySeconds: (authority.configuration.copyLifetimeMs ?? 3600000) / 1000,
        processing:
          "This simulated assistant runs locally. No data is sent to an external service.",
        directivesClaimed: Boolean(ticket.client.claims?.length),
      },
    };
  }
  // Invoke the real HCP read implementation with the same audited, serialized
  // tool result as the MCP adapter. Only the local assistant sees the reference.
  function invoke(access: string, name: ReadTool, input: any, ref?: string) {
    const query = name === "hcp_queryContext";
    const ticket = authority.prepareRead(
      access,
      query ? "query" : "get",
      input,
      ref,
    );
    let result: any;
    authority.releaseRead(
      ticket,
      (bytes) => {
        result = JSON.parse(bytes).result.structuredContent;
      },
      (value) => serializeTool(query ? 1 : 2, name, value),
    );
    return result;
  }
  function read(
    token: string,
    data: Management["simulateRead"][0],
  ): ReadResult {
    keys(data, ["clientId", "stateKey", "category", "query"]);
    const { category, query } = data;
    if (typeof query !== "string" || !query.trim() || query.length > 1000)
      invalid();
    const purpose = scope(category).purpose.code;
    const state = checked(token, data);
    // Refuse an unavailable simulator control without attributing an
    // assistant attempt to a blocked, former or nonexistent enrollment.
    if (state.enrollment.status !== "enrolled")
      return { outcome: "denied", count: 0 };
    let access: string | undefined;
    try {
      access = bearer(token, state);
      const { entries } = invoke(access, "hcp_queryContext", {
        purpose,
        query,
        categories: [category],
      });
      if (!entries.length) return { outcome: "no-match", count: 0 };
      const { entry } = invoke(
        access,
        "hcp_getEntry",
        { purpose },
        entries[0].ref,
      );
      return {
        outcome: "retrieved",
        count: entries.length,
        value: entry.content.value,
        version: entry.version,
      };
    } catch (error) {
      if (!(error instanceof AuthorityError)) throw error;
      // The provider records authenticated permission refusals once. The
      // simulator can also identify its enrolled caller without a live bearer.
      if (!access || error.kind === "unauthenticated")
        authority.recordAppDenial(token, state.enrollment, category);
      return { outcome: "denied", count: 0 };
    }
  }
  return {
    list: (token: string) => ({
      clients: authority
        .appEnrollments(token)
        .map((e) => snapshot(token, e).view),
      scopes,
    }),
    change,
    request,
    review,
    read,
  };
}
