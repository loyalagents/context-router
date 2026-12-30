import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { SyntheticExperiment } from "../../../src/infrastructure/hcp-experiment/store";
import {
  openProfile,
  type AppProfile,
} from "../../../src/infrastructure/hcp-experiment/app-profiles";
import {
  createManagement,
  AuthorityError,
} from "../../../src/infrastructure/hcp-experiment/app-management";
import { AuthorizationRepository } from "../../../src/infrastructure/hcp-experiment/authority";
import {
  PURPOSES,
  ACCESS_TYPE,
} from "../../../src/infrastructure/hcp-experiment/policy";
import { mcpHandler } from "../../../src/infrastructure/hcp-experiment/mcp";
import { MCP_VERSION } from "../../../src/infrastructure/hcp-experiment/mcp-contract";
import { Readable } from "node:stream";

const profileData = {
  id: "marina",
  label: "Marina",
  preference: "Sample checklist",
  work: "Planning lighthouse",
} as const;
const preferences = "general_preferences",
  work = "work_context";
const second = {
  id: "rowan",
  label: "Rowan",
  preference: "Sample comparison",
  work: "Observatory",
} as const;
let profile: AppProfile, base: string, now: number, clock: jest.SpyInstance;
let api: ReturnType<typeof createManagement>, user: any;
function call(action: string, data: any = {}, session = user): any {
  let result: any;
  api.handle(action, data, session?.session, session?.csrf, (json) => {
    result = JSON.parse(json);
  });
  return result;
}
function unlock() {
  return call("unlock", { code: api.issue() }, null);
}
async function launch() {
  profile = await openProfile(base, profileData, async () => "approve");
  api = createManagement(profile, Date.now, [profileData, second]);
  user = unlock();
}
beforeEach(async () => {
  now = Date.now();
  clock = jest.spyOn(Date, "now").mockReturnValue(now);
  base = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "cr-connections-")),
  );
  fs.chmodSync(base, 0o700);
  await launch();
});
afterEach(() => {
  clock.mockRestore();
  profile.close();
});
const clients = () => call("connections").clients;
const client = (id = "a") => clients().find((c: any) => c.clientId === id);
const target = (id = "a") => ({ clientId: id, stateKey: client(id).stateKey });
const change = (action: string, id = "a") =>
  call("connection", { ...target(id), action });
const request = (id = "a", category = preferences) =>
  call("simulateRequest", { ...target(id), category });
const selected = (id = "a") =>
  client(id).pending.entries.map(({ id, version }) => ({ id, version }));
const review = (id = "a", durationSeconds = 900, entries = selected(id)) =>
  call("reviewAccess", { ...target(id), durationSeconds, entries });
const approve = (r: any) => call("approveAccess", { handle: r.handle });
const read = (id = "a", category = preferences, query = "checklist") =>
  call("simulateRead", { ...target(id), query, category });
const edit = (m: any, value: string) =>
  call("approve", {
    handle: call("review", {
      id: m.id,
      expectedVersion: m.version,
      value,
      purpose: m.purpose.code,
    }).handle,
  });
const preference = () =>
  call("entries").entries.find((m: any) => m.categories[0] === preferences);
const audit = () => profile.authority.activity(profile.login().token).events;
function connector(clientId = "a") {
  const a = profile.authority,
    { token } = profile.login();
  return a.appConnector(
    token,
    a.appEnrollments(token).find((e) => e.clientId === clientId)!,
  );
}
const input = { query: "checklist", purpose: PURPOSES[0].code };
function release(ticket: object) {
  let result;
  profile.authority.releaseRead(ticket, (bytes) => {
    result = JSON.parse(bytes);
  });
  return result;
}
function mcpTransport(a: AuthorizationRepository, onWrite?: () => void) {
  const handler = mcpHandler(a);
  let sequence = 0;
  return async function mcp(
    bearer: string,
    method: string,
    name?: string,
    args?: any,
  ) {
    const id = ++sequence;
    const params = {
      _meta: {
        "io.modelcontextprotocol/protocolVersion": MCP_VERSION,
        "io.modelcontextprotocol/clientCapabilities": {},
      },
      name,
      arguments: args,
    };
    const headers = {
      host: new URL(a.configuration.issuer).host,
      "content-type": "application/json",
      accept: "application/json,text/event-stream",
      "mcp-protocol-version": MCP_VERSION,
      "mcp-method": method,
      ...(name ? { "mcp-name": name } : {}),
      ...(bearer ? { authorization: "Bearer " + bearer } : {}),
    };
    const req = Object.assign(
      Readable.from([
        Buffer.from(JSON.stringify({ jsonrpc: "2.0", id, method, params })),
      ]),
      {
        method: "POST",
        url: "/v2/mcp",
        headers,
        rawHeaders: Object.entries(headers).flat(),
      },
    );
    // Keep every write. An early success followed by an error must fail.
    const writes: { op: string; bytes: string }[] = [];
    function capture(op: string, bytes: string) {
      onWrite?.();
      writes.push({ op, bytes });
      return true;
    }
    const res = {
      statusCode: 0,
      setHeader: () => {},
      write: (bytes: string) => capture("write", bytes),
      end: (bytes: string) => capture("end", bytes),
    };
    await handler(req as any, res as any);
    expect(writes.map((w) => w.op)).toEqual(["end"]);
    const body = JSON.parse(writes[0].bytes);
    if (res.statusCode === 200) expect(body.id).toBe(id);
    return { status: res.statusCode, body };
  };
}
it("authenticates the registered connector again for issuance and never treats a reference as a bearer", async () => {
  const a = profile.authority;
  expect(() => connector()).toThrow();
  change("enroll");
  change("enroll", "b");
  const A = connector(),
    B = connector("b");
  const { reference } = A.request(preferences);
  expect(A.status(reference)).toEqual({ reference, status: "pending" });
  expect(() => B.status(reference)).toThrow();
  expect(() => A.accessToken(reference)).toThrow();
  const mcp = mcpTransport(a);
  expect((await mcp("", "server/discover")).status).toBe(200);
  for (const token of ["", reference, user.session]) {
    expect((await mcp(token, "tools/list")).status).toBe(401);
    expect(
      (await mcp(token, "tools/call", "hcp_queryContext", input)).status,
    ).toBe(401);
  }
  approve(review());
  expect(() => B.accessToken(reference)).toThrow();
  const bearer = A.accessToken(reference);
  expect(() => a.appActivity(bearer)).toThrow(AuthorityError);
  expect(() => a.appActivity(reference)).toThrow(AuthorityError);
  const query = await mcp(bearer, "tools/call", "hcp_queryContext", input);
  const ref = query.body.result.structuredContent.entries[0].ref;
  const get = await mcp(bearer, "tools/call", "hcp_getEntry", {
    ref,
    purpose: input.purpose,
  });
  expect(get.body.result.structuredContent.entry.content.value).toBe(
    profileData.preference,
  );
  expect(JSON.stringify(get.body)).not.toContain(preference().id);
  expect(a.isManagement(bearer)).toBe(false);
  change("disconnect");
  change("enroll");
  expect(() => A.request(preferences)).toThrow();
  expect(() => connector().accessToken(reference)).toThrow();
  expect((await mcp(bearer, "tools/list")).status).toBe(401);
  const other = await openProfile(
    fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-other-"))),
    profileData,
    async () => "approve",
  );
  try {
    const s = other.login().token;
    const enrollment = other.authority.changeAppEnrollment(
      s,
      other.authority.appEnrollments(s)[0],
      "enroll",
    );
    expect(() => a.appConnector(profile.login().token, enrollment)).toThrow();
    expect(() => other.authority.prepareRead(bearer, "query", input)).toThrow();
  } finally {
    other.close();
  }
});
it("does not revive an admitted read when an intervening directive is removed", () => {
  change("enroll");
  const A = connector(),
    { reference } = A.request(preferences);
  approve(review());
  const a = profile.authority,
    t = profile.login().token;
  const ticket = a.prepareRead(A.accessToken(reference), "query", input);
  a.replacePolicy(t, {
    rules: [],
    directives: [
      { action: "share", effect: "deny", text: "Changed during preparation" },
    ],
  });
  a.replacePolicy(t, { rules: [], directives: [] });
  const send = jest.fn();
  expect(() => a.releaseRead(ticket, send)).toThrow();
  expect(send).not.toHaveBeenCalled();
  expect(accessEvents()[0]).toMatchObject({
    name: "Controlled client A",
    enrollment: 1,
    action: "deny",
  });
  expect(() => a.releaseRead(ticket, send)).toThrow();
  expect(actions().filter((action) => action === "deny")).toHaveLength(1);
});
it.each([
  "revoke",
  "block",
  "disconnect",
  "edit",
  "withdraw",
  "expire",
] as const)(
  "withholds both pending reads on %s, denies fresh reads and preserves unrelated access",
  (end) => {
    edit(preference(), "Updated checklist");
    change("enroll");
    change("enroll", "b");
    const a = profile.authority;
    const first = connector(),
      second = connector(),
      other = connector("b");
    const { reference } = first.request(preferences);
    approve(review("a", 60));
    const otherRequest = other.request(work);
    approve(review("b"));
    const B = other.accessToken(otherRequest.reference);
    const one = first.accessToken(reference),
      two = second.accessToken(reference);
    expect(one).not.toBe(two);
    const ref = release(a.prepareRead(one, "query", input)).entries[0].ref;
    expect(() =>
      a.prepareRead(one, "get", { purpose: input.purpose, version: 1 }, ref),
    ).toThrow();
    expect(() =>
      a.prepareRead(B, "get", { purpose: PURPOSES[1].code }, ref),
    ).toThrow();
    const tickets = [
      a.prepareRead(one, "query", input),
      a.prepareRead(two, "get", { purpose: input.purpose, version: 2 }, ref),
    ];
    const b = a.prepareRead(B, "query", {
      query: "lighthouse",
      purpose: PURPOSES[1].code,
    });
    if (end === "expire") clock.mockReturnValue(now + 60000);
    else if (end === "edit") {
      edit(preference(), "Temporary");
      edit(preference(), "Updated checklist");
    } else if (end === "withdraw")
      call("approve", {
        handle: call("reviewWithdraw", {
          id: preference().id,
          expectedVersion: 2,
        }).handle,
      });
    else change(end);
    const send = jest.fn();
    for (const ticket of tickets)
      expect(() => a.releaseRead(ticket, send)).toThrow();
    expect(send).not.toHaveBeenCalled();
    for (const token of [one, two])
      expect(() => a.prepareRead(token, "query", input)).toThrow();
    expect(() => second.accessToken(reference)).toThrow();
    expect(release(b).entries[0].content.value).toBe(profileData.work);
  },
);
it("separates registration, enrollment and consent, and refuses forged or stale management actions", () => {
  expect(() => call("connections", {}, null)).toThrow();
  const initial = target();
  expect(() => request()).toThrow();
  expect(() =>
    call("connection", { ...initial, action: "enroll", name: "Unknown" }),
  ).toThrow();
  expect(() =>
    call(
      "connection",
      { ...initial, action: "enroll" },
      { ...user, csrf: "wrong" },
    ),
  ).toThrow();
  change("enroll");
  expect(() =>
    call("connection", { ...initial, action: "disconnect" }),
  ).toThrow();
  expect(() =>
    call("simulateRequest", {
      ...target(),
      category: preferences,
      operator: "mine",
    }),
  ).toThrow();
  expect(read().outcome).toBe("denied");
  const receipt = request();
  expect(receipt).toEqual({ reference: expect.any(String), status: "pending" });
  expect(() => request()).toThrow();
  expect(client().pending.entries.map((m: any) => m.value)).toEqual([
    profileData.preference,
  ]);
  expect(read().outcome).toBe("denied");
  expect(() => review("a", 901)).toThrow();
  expect(() => review("a", 0)).toThrow();
  expect(() => review("a", 60, [])).toThrow();
  expect(() => review("a", 60, [...selected(), ...selected()])).toThrow();
  expect(() => review("a", 60, [{ ...selected()[0], version: 2 }])).toThrow();
  const other = call("entries").entries.find(
    (m: any) => m.categories[0] === work,
  );
  expect(() => review("a", 60, [{ id: other.id, version: 1 }])).toThrow();
  const r = review();
  expect(r).toMatchObject({
    name: "Controlled client A",
    operator: "Synthetic fixture operator",
    purpose: PURPOSES[0],
    copySeconds: 3600,
    directivesClaimed: false,
    entries: [{ version: 1, value: profileData.preference }],
  });
  expect(Date.parse(r.expiresAt)).toBe(now + 900000);
  expect(JSON.stringify([r, clients()])).not.toMatch(
    /reviewId|enrollmentId|grantId|token|credential|csrf|pseudonym/i,
  );
  expect(() => call("approveAccess", { handle: r.handle }, unlock())).toThrow();
  expect(() => call("approve", { handle: r.handle })).toThrow();
  expect(() =>
    call("approveAccess", { handle: r.handle, durationSeconds: 9999 }),
  ).toThrow();
  call("cancelAccess", { handle: r.handle });
  expect(() => approve(r)).toThrow();
  const again = review();
  const past = target();
  change("decline");
  expect(() => approve(again)).toThrow();
  expect(read().outcome).toBe("denied");
  request();
  expect(() => call("connection", { ...past, action: "decline" })).toThrow();
  const pending = review();
  change("block");
  expect(() => request()).toThrow();
  change("unblock");
  expect(() => approve(pending)).toThrow();
  const prev = target();
  change("disconnect");
  change("enroll");
  expect(() =>
    call("simulateRequest", { ...prev, category: preferences }),
  ).toThrow();
  expect(read().outcome).toBe("denied");
});
it("uses the approved query and returned reference only, isolates work and same-category neighbors, reconnects and revokes across connections", async () => {
  const m = preference();
  call("approve", {
    handle: call("reviewCreate", {
      category: preferences,
      value: "Private checklist",
    }).handle,
  });
  change("enroll");
  change("enroll", "b");
  request();
  request("b", work);
  approve(review("a", 900, [{ id: m.id, version: m.version }]));
  expect(read()).toEqual({
    outcome: "retrieved",
    count: 1,
    value: m.value,
    version: 1,
  });
  expect(read("a", preferences, "private").outcome).toBe("no-match");
  expect(read("a", work, "lighthouse").outcome).toBe("denied");
  expect(read("b", work, "lighthouse").outcome).toBe("denied");
  approve(review("b"));
  expect(read("b", work, "lighthouse").value).toBe(profileData.work);
  change("reconnect");
  expect(read().value).toBe(m.value);
  const old = target();
  change("revoke");
  expect(client().status).toBe("enrolled");
  expect(read().outcome).toBe("denied");
  expect(read("b", work, "lighthouse").value).toBe(profileData.work);
  request();
  approve(review("a", 60));
  expect(() => call("connection", { ...old, action: "revoke" })).toThrow();
  clock.mockReturnValue(now + 60000);
  expect(read().outcome).toBe("denied");
  expect(client().active).toBeUndefined();
  expect(read("b", work, "lighthouse").value).toBe(profileData.work);
  profile.close();
  await launch();
  expect(client("b").status).toBe("enrolled");
  expect(read("b", work, "lighthouse").outcome).toBe("denied");
  const events = audit();
  const reads = events.filter((e: any) => e.eventType === "context.read");
  expect(reads.length).toBeGreaterThanOrEqual(4);
  expect(
    reads.every(
      (e: any) => e.data.receipt === "unconfirmed" && e.data.enrollmentId,
    ),
  ).toBe(true);
  expect(
    events.some(
      (e: any) => e.eventType === "grant.expired" && e.data.enrollmentId,
    ),
  ).toBe(true);
  expect(
    events.some(
      (e: any) => e.eventType === "app.read-denied" && e.data.enrollmentId,
    ),
  ).toBe(true);
  expect(
    JSON.stringify(
      events.filter(
        (e: any) =>
          e.eventType.startsWith("app.") || e.eventType === "context.read",
      ),
    ),
  ).not.toMatch(
    /Private checklist|Sample checklist|Planning lighthouse|Bearer |csrf|credential/i,
  );
});
it("checks approval against the exact current versions and never restores access after edit then undo or withdrawal", () => {
  change("enroll");
  request();
  const stale = review();
  edit(preference(), "Changed checklist");
  expect(() => approve(stale)).toThrow();
  const fresh = review();
  approve(fresh);
  expect(() => approve(fresh)).toThrow();
  expect(read().version).toBe(2);
  edit(preference(), profileData.preference);
  edit(preference(), "Changed checklist");
  expect(read().outcome).toBe("denied");
  request();
  approve(review());
  const memory = preference();
  call("approve", {
    handle: call("reviewWithdraw", {
      id: memory.id,
      expectedVersion: memory.version,
    }).handle,
  });
  expect(read().outcome).toBe("denied");
  request();
  expect(selected()).toEqual([]);
  expect(() =>
    review("a", 30, [{ id: memory.id, version: memory.version }]),
  ).toThrow();
});
it("never accepts a direct category-wide review or a stale cross-tab decision, including after a lost reply", () => {
  change("enroll");
  const a = profile.authority,
    { token } = profile.login();
  expect(() =>
    a.review(
      token,
      {
        interactionId: "bypass",
        clientId: "a",
        resource: a.configuration.resource,
        access: [
          {
            type: ACCESS_TYPE,
            actions: ["read"],
            categories: [preferences],
            purposes: [PURPOSES[0]],
          },
        ],
      },
      { durationSeconds: 900 },
      token,
    ),
  ).toThrow();
  request();
  const stale = review();
  const peer = unlock();
  const next = call(
    "reviewAccess",
    { ...target(), entries: selected(), durationSeconds: 60 },
    peer,
  );
  expect(() => approve(stale)).toThrow();
  expect(() =>
    api.handle(
      "approveAccess",
      { handle: next.handle },
      peer.session,
      peer.csrf,
      () => {
        throw new Error("lost reply");
      },
    ),
  ).toThrow("lost reply");
  expect(() => call("approveAccess", { handle: next.handle }, peer)).toThrow();
  expect(client().active.entries).toHaveLength(1);
  expect(read().value).toBe(profileData.preference);
  expect(() => request()).toThrow();
  change("disconnect");
  expect(read().outcome).toBe("denied");
  expect(a.listGrants(token)).toEqual([]);
});
it("keeps the request deadline separate from a shorter review and never extends an expired approval", () => {
  change("enroll");
  const A = connector(),
    { reference } = A.request(preferences);
  const requestUntil = client().pending.expiresAt;
  const short = review("a", 60);
  call("cancelAccess", { handle: short.handle });
  clock.mockReturnValue(now + 61_000);
  expect(A.status(reference).status).toBe("pending");
  expect(client().pending.expiresAt).toBe(requestUntil);
  expect(() => approve(short)).toThrow();
  const again = review("a", 60);
  clock.mockReturnValue(now + 122_000);
  expect(() => approve(again)).toThrow();
  expect(A.status(reference).status).toBe("pending");
  const last = review("a", 900);
  expect(last.reviewExpiresAt).toBe(requestUntil);
  clock.mockReturnValue(now + 300_000);
  expect(() => approve(last)).toThrow();
  expect(client().pending).toBeUndefined();
  expect(A.status(reference).status).toBe("expired");
  expect(() => A.accessToken(reference)).toThrow();
});
it("limits repeated requests, expires pending reviews and does not replay actions through a locked tab", () => {
  change("enroll");
  request();
  const r = review();
  const old = user;
  call("lock");
  user = unlock();
  expect(() => call("approveAccess", { handle: r.handle }, old)).toThrow();
  expect(() => approve(r)).toThrow();
  clock.mockReturnValue(now + 601000);
  expect(client().pending).toBeUndefined();
  for (let i = 0; i < 5; i++) {
    request();
    change("decline");
  }
  change("disconnect");
  change("enroll");
  expect(() => request()).toThrow();
  clock.mockReturnValue(now + 665000);
  expect(request().status).toBe("pending");
  expect(
    audit().filter((e: any) => e.eventType === "app.declined"),
  ).toHaveLength(5);
});

const accessEvents = () =>
  call("activity").events.filter((e: any) => e.type === "access");
const actions = () =>
  accessEvents()
    .map((e: any) => e.action)
    .reverse();

it("attributes access Activity to the original enrollment across pages without exposing capabilities, identifiers or content", async () => {
  change("enroll");
  change("enroll", "b");
  expect(read("b", work, "lighthouse").outcome).toBe("denied");
  request("a", work);
  change("decline");
  const A = connector();
  const { reference } = A.request(preferences);
  approve(review("a", 60));
  const bearer = A.accessToken(reference);
  const ticket = profile.authority.prepareRead(bearer, "query", input);
  expect(accessEvents().some((e: any) => e.action === "query")).toBe(false);
  const ref = release(ticket).entries[0].ref;
  expect(read().value).toBe(profileData.preference);
  expect(read("a", preferences, "missing-word").outcome).toBe("no-match");
  expect(read("a", work).outcome).toBe("denied");
  expect(actions()).toEqual([
    "enroll",
    "enroll",
    "deny",
    "request",
    "decline",
    "request",
    "approve",
    "query",
    "query",
    "get",
    "query",
    "deny",
  ]);
  const rows = accessEvents();
  expect(rows.slice(0, 6)).toMatchObject([
    { action: "deny", category: work },
    { action: "query", category: preferences, count: 0 },
    { action: "get", count: 1 },
    { action: "query", count: 1 },
    { action: "query", count: 1 },
    {
      action: "approve",
      count: 1,
      expiresAt: new Date(now + 60000).toISOString(),
    },
  ]);
  expect(rows[7]).toMatchObject({ action: "decline", category: work });
  expect(rows[9]).toMatchObject({ name: "Controlled client B", enrollment: 1 });
  expect(rows[0]).toMatchObject({ name: "Controlled client A", enrollment: 1 });
  for (const row of rows)
    expect(
      Object.keys(row).every((k) =>
        [
          "eventId",
          "type",
          "timestamp",
          "action",
          "name",
          "enrollment",
          "category",
          "count",
          "expiresAt",
        ].includes(k),
      ),
    ).toBe(true);
  const raw = audit().filter((e) => e.data?.enrollmentId);
  const id = raw[0].data.enrollmentId;
  const serialized = JSON.stringify(rows);
  for (const secret of [
    user.session,
    user.csrf,
    reference,
    bearer,
    ref,
    profileData.preference,
    profileData.work,
    "missing-word",
  ]) {
    expect(serialized).not.toContain(secret);
    expect(JSON.stringify(raw)).not.toContain(secret);
  }
  for (const identifier of [
    preference().id,
    id,
    raw.find((e) => e.grantId).grantId,
    raw.find((e) => e.data.requestId).data.requestId,
  ])
    expect(serialized).not.toContain(identifier);
  const pending = profile.authority.prepareRead(
    bearer,
    "get",
    { purpose: input.purpose },
    ref,
  );
  const token = profile.login().token;
  const B = profile.authority.appEnrollments(token)[1];
  for (let i = 0; i < 91; i++)
    profile.authority.recordAppDenial(token, B, work);
  change("revoke");
  expect(() => release(pending)).toThrow();
  change("block");
  change("unblock");
  change("disconnect");
  change("enroll");
  request();
  approve(review("a", 5));
  clock.mockReturnValue(now + 5000);
  const history = accessEvents();
  expect(history).toHaveLength(rows.length + 91 + 8);
  expect(history.slice(0, 8)).toMatchObject([
    {
      action: "expire",
      enrollment: 2,
      expiresAt: new Date(now + 5000).toISOString(),
    },
    { action: "approve", enrollment: 2 },
    { action: "request", enrollment: 2 },
    { action: "enroll", enrollment: 2 },
    { action: "disconnect", enrollment: 1 },
    { action: "unblock", enrollment: 1 },
    { action: "block", enrollment: 1 },
    { action: "revoke", enrollment: 1, category: preferences },
  ]);
  expect(history.slice(-rows.length)).toEqual(rows);
  profile.close();
  await launch();
  expect(accessEvents()).toEqual(history);
});

it("records pending request expiry once and distinguishes cancellation, interruption and an explicit decline", async () => {
  change("enroll");
  const A = connector();
  const expired = A.request(preferences);
  const short = review("a", 2);
  call("cancelAccess", { handle: short.handle });
  clock.mockReturnValue(now + 2000);
  expect(actions()).toEqual(["enroll", "request"]);
  clock.mockReturnValue(now + 300000);
  expect(A.status(expired.reference).status).toBe("expired");
  expect(accessEvents()[0]).toMatchObject({
    action: "request-expired",
    expiresAt: new Date(now + 300000).toISOString(),
    category: preferences,
  });
  const declined = request();
  change("decline");
  request();
  change("block");
  change("unblock");
  request();
  change("disconnect");
  change("enroll");
  const abandoned = request();
  profile.close();
  await launch();
  expect(actions()).toEqual([
    "enroll",
    "request",
    "request-expired",
    "request",
    "decline",
    "request",
    "request-ended",
    "block",
    "unblock",
    "request",
    "request-ended",
    "disconnect",
    "enroll",
    "request",
    "request-ended",
  ]);
  expect(connector().status(abandoned.reference).status).toBe("ended");
  for (const old of [declined, expired])
    expect(() => connector().status(old.reference)).toThrow();
  // The per-registration request limit survives a restart.
  clock.mockReturnValue(now + 361000);
  const actualDecline = request();
  change("decline");
  const timeout = request();
  clock.mockReturnValue(now + 661000);
  profile.close();
  await launch();
  expect(connector().status(actualDecline.reference).status).toBe("declined");
  expect(connector().status(timeout.reference).status).toBe("expired");
  expect(actions().slice(-4)).toEqual([
    "request",
    "decline",
    "request",
    "request-expired",
  ]);
});

const choose = (id: string) => call("reviewProfile", { id });
function switchTo(review: any) {
  user = call("approveProfile", { handle: review.handle });
  return user;
}

it("reviews the exact first sample, refuses stale or forged switches and creates one named blank only after approval", async () => {
  const dir = path.join(base, ".cr-dev-demo-v2");
  const before = fs.readdirSync(dir);
  expect(call("profiles")).toEqual({
    current: "marina",
    profiles: expect.arrayContaining([
      { id: "marina", label: "Marina" },
      { id: "rowan", label: "Rowan" },
      { id: "empty", label: "Empty" },
    ]),
  });
  expect(() => call("profiles", {}, null)).toThrow();
  for (const data of [
    { id: "../rowan" },
    { id: "marina" },
    { id: "missing" },
    { id: "rowan", label: "Blank" },
    { id: "rowan", reset: true },
    { label: " marina" },
    { label: "MARINA" },
    { label: "Rowan" },
    { label: "" },
    { label: "x\u0000y" },
    { label: "a".repeat(81) },
  ])
    expect(() => call("reviewProfile", data)).toThrow();
  const peer = unlock();
  const first = choose("rowan");
  expect(first).toMatchObject({
    kind: "sample",
    label: "Rowan",
    current: "Marina",
    sample: {
      notice: expect.stringMatching(/synthetic/),
      fixtures: [
        { versions: [{ content: { value: second.preference } }] },
        { versions: [{ content: { value: second.work } }] },
      ],
    },
  });
  expect(() =>
    call("approveProfile", { handle: first.handle }, peer),
  ).toThrow();
  expect(() =>
    call("approveProfile", { handle: first.handle, id: "empty" }),
  ).toThrow();
  call("cancelProfile", { handle: first.handle });
  expect(() => switchTo(first)).toThrow();
  const superseded = choose("rowan");
  const timed = choose("empty");
  expect(() => switchTo(superseded)).toThrow();
  clock.mockReturnValue(now + 300000);
  expect(() => switchTo(timed)).toThrow();
  const locked = choose("rowan");
  call("lock");
  user = unlock();
  expect(() => switchTo(locked)).toThrow();
  expect(fs.readdirSync(dir)).toEqual(before);
  const r = choose("rowan");
  expect(switchTo(r).label).toBe("Rowan");
  expect(() => switchTo(r)).toThrow();
  expect(
    call("entries")
      .entries.map((m) => m.value)
      .sort(),
  ).toEqual([second.preference, second.work].sort());
  expect(accessEvents()).toEqual([]);
  const blank = call("reviewProfile", { label: "New persona" });
  expect(blank).toMatchObject({ kind: "blank", label: "New persona" });
  expect(blank.sample).toBeUndefined();
  expect(call("profiles").profiles).toHaveLength(3);
  switchTo(blank);
  expect(call("entries").entries).toEqual([]);
  expect(call("activity").events).toEqual([]);
  const id = call("profiles").current;
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  const save = call("reviewCreate", {
    category: work,
    value: "Fictional work",
  });
  call("approve", { handle: save.handle });
  switchTo(choose("empty"));
  expect(call("entries").entries).toEqual([]);
  expect(() => call("reviewProfile", { label: "new PERSONA" })).toThrow();
  expect(choose("rowan")).toMatchObject({ kind: "existing" });
  profile.close();
  await launch();
  const again = choose(id);
  expect(again.kind).toBe("existing");
  expect(again.sample).toBeUndefined();
  switchTo(again);
  expect(call("entries").entries[0].value).toBe("Fictional work");
});

it("switches profiles under one lock and retires old credentials, decisions, pending results and connections even after switching back", async () => {
  change("enroll");
  change("enroll", "b");
  const oldAuthority = profile.authority,
    A = connector();
  const { reference } = A.request(preferences);
  approve(review());
  const bearer = A.accessToken(reference);
  const ticket = oldAuthority.prepareRead(bearer, "query", input);
  const pending = request("b");
  const decision = review("b");
  const original = user,
    peer = unlock(),
    oldCode = api.issue();
  expect(original.activation).toEqual(expect.any(String));
  expect(peer.activation).toBe(original.activation);
  expect(call("session").activation).toBe(original.activation);
  expect(() =>
    call("session", {}, { ...original, session: original.activation }),
  ).toThrow();
  expect(() =>
    call("session", {}, { ...original, csrf: original.activation }),
  ).toThrow();
  const staleApi = createManagement(profile);
  const targetBefore = target();
  const oldId = preference().id;
  clock.mockReturnValue(now + 60000);
  const next = switchTo(choose("empty"));
  expect(next.activation).not.toBe(original.activation);
  expect(call("session").activation).toBe(next.activation);
  expect(next.session).not.toBe(original.session);
  expect(next.csrf).not.toBe(original.csrf);
  expect(next.remainingMs).toBe(3540000);
  expect(call("profiles").current).toBe("empty");
  await expect(
    openProfile(base, profileData, async () => "approve"),
  ).rejects.toMatchObject({ reason: "busy" });
  expect(() => staleApi.issue()).toThrow();
  expect(() => call("unlock", { code: oldCode }, null)).toThrow();
  for (const tab of [original, peer])
    expect(() => call("session", {}, tab)).toThrow();
  expect(() => call("entry", { id: oldId })).toThrow();
  expect(() =>
    call("simulateRead", {
      ...targetBefore,
      category: preferences,
      query: "checklist",
    }),
  ).toThrow();
  expect(() => approve(decision)).toThrow();
  expect(client().status).toBe("disconnected");
  expect(() => A.request(preferences)).toThrow();
  change("enroll");
  expect(read().outcome).toBe("denied");
  expect(actions()).toEqual(["enroll", "deny"]);
  switchTo(choose("marina"));
  expect(
    new Set([original.activation, next.activation, user.activation]).size,
  ).toBe(3);
  expect(unlock().activation).toBe(user.activation);
  const send = jest.fn();
  expect(() => oldAuthority.releaseRead(ticket, send)).toThrow();
  expect(() => profile.authority.releaseRead(ticket, send)).toThrow();
  expect(send).not.toHaveBeenCalled();
  expect(() => A.request(preferences)).toThrow();
  expect(() => A.accessToken(reference)).toThrow();
  expect(() => profile.authority.prepareRead(bearer, "query", input)).toThrow();
  expect(() => approve(decision)).toThrow();
  expect(connector("b").status(pending.reference).status).toBe("ended");
  expect(client().status).toBe("enrolled");
  expect(client().active).toBeUndefined();
  expect(client("b").pending).toBeUndefined();
  expect(preference().id).toBe(oldId);
  expect(actions().slice(-2).sort()).toEqual(["request-ended", "revoke"]);
  expect(actions()).not.toContain("query");
  expect(read().outcome).toBe("denied");
  request();
  approve(review());
  expect(read().value).toBe(profileData.preference);
});

it("leaves the source usable on a damaged destination, and never replays a lost switch reply", () => {
  switchTo(choose("empty"));
  switchTo(choose("marina"));
  const dir = path.join(base, ".cr-dev-demo-v2");
  const selected = fs.readdirSync(dir).find((f) => f.startsWith("empty-"))!;
  const r = choose("empty");
  change("enroll");
  request();
  approve(review());
  fs.renameSync(path.join(dir, selected), path.join(dir, "held"));
  expect(() => switchTo(r)).toThrow(
    expect.objectContaining({ kind: "denied" }),
  );
  expect(fs.existsSync(path.join(dir, selected))).toBe(false);
  expect(read().value).toBe(profileData.preference);
  const fresh = call("reviewProfile", { label: "New profile" });
  expect(() =>
    api.handle(
      "approveProfile",
      { handle: fresh.handle },
      user.session,
      user.csrf,
      () => {
        throw new Error("lost reply");
      },
    ),
  ).toThrow("lost reply");
  expect(() => call("entries")).toThrow();
  user = unlock();
  expect(user.label).toBe("New profile");
  expect(() => switchTo(fresh)).toThrow();
  expect(call("profiles").profiles).toHaveLength(4);
});

it("rechecks the switch deadline after staging before publication", () => {
  const r = choose("empty");
  const create = SyntheticExperiment.createProfile;
  const hook = jest
    .spyOn(SyntheticExperiment, "createProfile")
    .mockImplementationOnce((...args) => {
      const staged = create.apply(SyntheticExperiment, args);
      clock.mockReturnValue(now + 300000);
      return staged;
    });
  try {
    expect(() => switchTo(r)).toThrow();
  } finally {
    hook.mockRestore();
  }
  expect(call("session").label).toBe("Marina");
  expect(choose("empty").kind).toBe("blank");
});

it.each(["before", "after"] as const)(
  "fails closed on interrupted switch %s catalog commit and reopens to a complete inventory",
  async (phase) => {
    const r = call("reviewProfile", { label: "Fourth" });
    const exec = DatabaseSync.prototype.exec;
    const hook = jest
      .spyOn(DatabaseSync.prototype, "exec")
      .mockImplementation(function (this: DatabaseSync, sql: string) {
        if (
          sql === "COMMIT" &&
          this.prepare(
            "SELECT 1 FROM sqlite_schema WHERE name='profiles'",
          ).get() &&
          this.prepare("SELECT 1 FROM profiles WHERE label='Fourth'").get()
        ) {
          if (phase === "after") exec.call(this, sql);
          throw new Error("interrupted commit");
        }
        exec.call(this, sql);
      });
    try {
      expect(() => switchTo(r)).toThrow();
    } finally {
      hook.mockRestore();
    }
    expect(() => api.issue()).toThrow();
    expect(() => call("entries")).toThrow();
    profile.close();
    await launch();
    expect(call("profiles").profiles).toHaveLength(phase === "after" ? 4 : 3);
    expect(preference().value).toBe(profileData.preference);
  },
);

it("retains an attempted release without claiming delivery when the commit crosses expiry", () => {
  change("enroll");
  request();
  approve(review("a", 60));
  const exec = DatabaseSync.prototype.exec;
  const hook = jest
    .spyOn(DatabaseSync.prototype, "exec")
    .mockImplementation(function (this: DatabaseSync, sql: string) {
      exec.call(this, sql);
      if (
        sql === "COMMIT" &&
        this.prepare(
          "SELECT 1 FROM audit_events WHERE json_extract(event,'$.eventType')='context.read'",
        ).get()
      )
        clock.mockReturnValue(now + 60000);
    });
  try {
    expect(read()).toEqual({ outcome: "denied", count: 0 });
  } finally {
    hook.mockRestore();
  }
  expect(actions().slice(-3)).toEqual(["query", "expire", "deny"]);
  expect(
    audit().find((e: any) => e.eventType === "context.read").data,
  ).toMatchObject({ release: "attempted", receipt: "unconfirmed" });
});

it("keeps a failed switch closed when outgoing retirement is interrupted", async () => {
  change("enroll");
  request();
  approve(review());
  const r = choose("empty");
  const exec = DatabaseSync.prototype.exec;
  const hook = jest
    .spyOn(DatabaseSync.prototype, "exec")
    .mockImplementation(function (this: DatabaseSync, sql: string) {
      if (sql.includes("DELETE FROM human_sessions"))
        throw new Error("retirement interrupted");
      exec.call(this, sql);
    });
  try {
    expect(() => switchTo(r)).toThrow();
  } finally {
    hook.mockRestore();
  }
  expect(() => api.issue()).toThrow();
  expect(() => call("session")).toThrow();
  profile.close();
  await launch();
  expect(client().active).toBeUndefined();
  expect(actions().filter((a) => a === "revoke")).toHaveLength(1);
});

it("only attributes simulator denials to an authenticated, enrolled assistant", () => {
  const refusal = { outcome: "denied", count: 0 };
  expect(read()).toEqual(refusal);
  change("enroll");
  expect(read()).toEqual(refusal);
  const A = connector();
  const { reference } = A.request(preferences);
  approve(review());
  const bearer = A.accessToken(reference);
  change("block");
  expect(read()).toEqual(refusal);
  change("disconnect");
  expect(read()).toEqual(refusal);
  expect(() => profile.authority.prepareRead(bearer, "query", input)).toThrow();
  expect(actions()).toEqual([
    "enroll",
    "deny",
    "request",
    "approve",
    "block",
    "revoke",
    "disconnect",
  ]);
});

it.each(["expired", "refused"])(
  "withholds the rotated session on %s handoff without implying that the old profile survived",
  (failure) => {
    const r = choose("empty");
    const login = profile.login;
    const hook = jest.spyOn(profile, "login").mockImplementationOnce(() => {
      if (failure === "refused") throw new AuthorityError("denied");
      const session = login();
      clock.mockReturnValue(now + 300000);
      return session;
    });
    const send = jest.fn();
    try {
      expect(() =>
        api.handle(
          "approveProfile",
          { handle: r.handle },
          user.session,
          user.csrf,
          send,
        ),
      ).toThrow("Profile changed");
    } finally {
      hook.mockRestore();
    }
    expect(send).not.toHaveBeenCalled();
    expect(() => call("session")).toThrow();
    expect(unlock().label).toBe("Empty");
  },
);

it("refuses an altered provider bundle without publishing or retiring the source", () => {
  const r = choose("rowan");
  const review = AuthorizationRepository.prototype.reviewBootstrap;
  const hook = jest
    .spyOn(AuthorizationRepository.prototype, "reviewBootstrap")
    .mockImplementationOnce(function (
      this: AuthorizationRepository,
      credential: string,
    ) {
      const ticket = review.call(this, credential);
      ticket.fixtures[0].versions[0].content.value = "Different sample";
      return ticket;
    });
  try {
    expect(() => switchTo(r)).toThrow();
  } finally {
    hook.mockRestore();
  }
  expect(call("session").label).toBe("Marina");
  expect(choose("rowan").kind).toBe("sample");
});

it.each([false, true])(
  "enforces the original unlock deadline inside approval (switched=%s)",
  (switched) => {
    clock.mockReturnValue(now + 3540000);
    if (switched) switchTo(choose("rowan"));
    change("enroll");
    request();
    const r = review();
    // Cross the original management deadline while the grant is staged.
    // The browser sees a refusal either way. Verify the transaction rolled back.
    const prepare = DatabaseSync.prototype.prepare;
    let crossed = false;
    const hook = jest
      .spyOn(DatabaseSync.prototype, "prepare")
      .mockImplementation(function (this: DatabaseSync, sql: string) {
        if (sql.includes("INSERT INTO grants")) {
          crossed = true;
          clock.mockReturnValue(now + 3600000);
        }
        return prepare.call(this, sql);
      });
    try {
      expect(() => approve(r)).toThrow();
    } finally {
      hook.mockRestore();
    }
    expect(crossed).toBe(true);
    expect(() => call("session")).toThrow();
    user = unlock();
    expect(client().active).toBeUndefined();
    expect(client().pending).toBeDefined();
    expect(actions()).toEqual(["enroll", "request"]);
  },
);

describe("P2 exit with two simulated assistants", () => {
  const invalid = { status: 401, body: { error: "invalid_token" } };
  const aName = "Controlled client A",
    bName = "Controlled client B";
  function tools() {
    const write = jest.fn();
    const mcp = mcpTransport(profile.authority, write);
    return {
      write,
      query: (token: string, args = {}) =>
        mcp(token, "tools/call", "hcp_queryContext", { ...input, ...args }),
      get: (token: string, ref: string) =>
        mcp(token, "tools/call", "hcp_getEntry", {
          purpose: input.purpose,
          ref,
        }),
    };
  }
  type Reply = Awaited<ReturnType<ReturnType<typeof tools>["query"]>>;
  function result({ status, body }: Reply, isError = false) {
    expect(status).toBe(200);
    expect(body.result.isError).toBe(isError);
    const { structuredContent, content } = body.result;
    expect(content).toEqual([
      { type: "text", text: JSON.stringify(structuredContent) },
    ]);
    return structuredContent;
  }
  function oneRef(reply: Reply, version = 1) {
    const { entries } = result(reply);
    expect(entries).toMatchObject([
      {
        content: { value: profileData.preference },
        version,
        ref: expect.any(String),
      },
    ]);
    return entries[0].ref as string;
  }
  function retrieved(reply: Reply, ref: string, version = 1) {
    expect(result(reply).entry).toMatchObject({
      content: { value: profileData.preference },
      version,
      ref,
    });
  }

  it("withholds A's admitted query and get across connections while B keeps reading the same version", async () => {
    const memory = preference();
    call("approve", {
      handle: call("reviewCreate", {
        category: preferences,
        value: "Private checklist",
      }).handle,
    });
    const exact = [{ id: memory.id, version: memory.version }];
    change("enroll");
    change("enroll", "b");
    const A = connector(),
      B = connector("b");
    const a = A.request(preferences),
      b = B.request(preferences);
    const decision = review("a", 900, exact);
    approve(decision);
    const first = A.accessToken(a.reference);
    const { query, get, write } = tools();
    const refA = oneRef(await query(first));
    retrieved(await get(first, refA), refA);
    expect(() => B.accessToken(b.reference)).toThrow();
    expect(read("b").outcome).toBe("denied");
    expect(read("a", work, "lighthouse").outcome).toBe("denied");
    expect(accessEvents().slice(0, 2)).toMatchObject([
      { name: aName, action: "deny", category: work },
      { name: bName, action: "deny", category: preferences },
    ]);

    clock.mockReturnValue(now + 10000);
    const reconnected = connector().accessToken(a.reference);
    expect(first === reconnected).toBe(false);
    expect(client().active.expiresAt).toBe(decision.expiresAt);
    approve(review("b", 900, exact));
    const other = B.accessToken(b.reference);
    const refB = oneRef(await query(other));
    expect(refA === refB).toBe(false);
    const [originalGet, reconnectGet, otherGet] = await Promise.all([
      get(first, refA),
      get(reconnected, refA),
      get(other, refB),
    ]);
    retrieved(originalGet, refA);
    retrieved(reconnectGet, refA);
    retrieved(otherGet, refB);
    const prior = accessEvents();
    for (const [token, crossed] of [
      [reconnected, refB],
      [other, refA],
    ]) {
      expect(result(await get(token, crossed), true).type).toBe("scope-denied");
      for (const args of [
        {
          categories: [work],
          query: "private search",
          purposeDescription: "private reasoning",
        },
        { purpose: PURPOSES[1].code },
      ])
        expect(await query(token, args)).toEqual({
          status: 403,
          body: { error: "insufficient_scope" },
        });
    }

    // Pause only the return of real, already admitted tickets. The handler
    // still performs final authorization, serialization and response writes.
    const before = accessEvents();
    expect(before.slice(6)).toEqual(prior);
    expect(
      before
        .slice(0, 6)
        .map((e) => [e.name, e.enrollment, e.action, e.category]),
    ).toEqual(
      [bName, aName].flatMap((name) => [
        [name, 1, "deny", undefined],
        [name, 1, "deny", work],
        [name, 1, "deny", undefined],
      ]),
    );
    const rawDenials = audit().filter(
      (event) => event.eventType === "app.read-denied",
    );
    expect(rawDenials).toHaveLength(8); // Six MCP refusals and two simulator attempts.
    const historyBytes = JSON.stringify([rawDenials, before]);
    for (const secret of [
      first,
      reconnected,
      other,
      refA,
      refB,
      a.reference,
      b.reference,
      "private search",
      "private reasoning",
      input.purpose,
      PURPOSES[1].code,
    ])
      expect(historyBytes.includes(secret)).toBe(false);
    write.mockClear();
    const authority = profile.authority;
    const prepare = authority.prepareRead.bind(authority);
    const admitted: string[] = [];
    let resume: () => void, ready: () => void;
    const hold = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const allAdmitted = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const hook = jest
      .spyOn(authority, "prepareRead")
      .mockImplementation((...args) => {
        const ticket = prepare(...args);
        const who = [first, reconnected, other].indexOf(args[0]);
        admitted.push(["A1", "A2", "B"][who] + " " + args[1]);
        if (admitted.length === 3) ready();
        return hold.then(() => ticket);
      });
    const pending = [query(first), get(reconnected, refA), query(other)];
    let timeout: NodeJS.Timeout;
    try {
      await Promise.race([
        allAdmitted,
        ...pending.map(async (reply) => {
          await reply;
          throw new Error("MCP responded before all three reads were held");
        }),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error("Missing admission")),
            3000,
          );
        }),
      ]);
      expect(admitted.sort()).toEqual(["A1 query", "A2 get", "B query"]);
      expect(write).not.toHaveBeenCalled();
      expect(accessEvents()).toEqual(before);
      expect(Date.parse(client().active.expiresAt) - Date.now()).toBe(890000);
      change("revoke");
      expect(write).not.toHaveBeenCalled();
    } finally {
      clearTimeout(timeout);
      hook.mockRestore();
      resume();
      await Promise.allSettled(pending);
    }
    const [aQuery, aGet, bQuery] = await Promise.all(pending);
    expect(aQuery).toEqual(invalid);
    expect(aGet).toEqual(invalid);
    expect(oneRef(bQuery)).toBe(refB);
    expect(write).toHaveBeenCalledTimes(3);
    const after = accessEvents();
    expect(after.slice(2)).toEqual(before);
    expect(after.slice(0, 2)).toMatchObject([
      { name: bName, enrollment: 1, action: "query", count: 1 },
      { name: aName, enrollment: 1, action: "revoke" },
    ]);
    expect(await query(first)).toEqual(invalid);
    expect(await get(reconnected, refA)).toEqual(invalid);
    expect(accessEvents()).toEqual(after);
    expect(() => connector().accessToken(a.reference)).toThrow();
    expect(read().outcome).toBe("denied");
    const fresh = oneRef(await query(other));
    retrieved(await get(other, fresh), fresh);
    const history = accessEvents();
    expect(history.slice(0, 3)).toMatchObject([
      { name: bName, action: "get" },
      { name: bName, action: "query" },
      { name: aName, action: "deny" },
    ]);
    profile.close();
    await launch();
    const reopened = accessEvents();
    expect(reopened[0]).toMatchObject({ name: bName, action: "revoke" });
    expect(reopened.slice(1)).toEqual(history);
    expect(await tools().query(other)).toEqual(invalid);
    expect(read("b").outcome).toBe("denied");
  });

  it("keeps the original deadline on reconnect and requires fresh consent after undo, switching and restart", async () => {
    change("enroll");
    change("enroll", "b");
    const A = connector(),
      B = connector("b");
    const initial = A.request(preferences);
    approve(review("a", 60));
    const { query, get } = tools();
    const original = A.accessToken(initial.reference);
    const ref = oneRef(await query(original));
    clock.mockReturnValue(now + 30000);
    change("reconnect");
    const renewed = connector().accessToken(initial.reference);
    clock.mockReturnValue(now + 59000);
    retrieved(await get(renewed, ref), ref);
    clock.mockReturnValue(now + 60000);
    expect(await get(renewed, ref)).toEqual(invalid);
    expect(await query(original)).toEqual(invalid);
    expect(read().outcome).toBe("denied");
    expect(accessEvents().slice(0, 2)).toMatchObject([
      { name: aName, action: "deny" },
      {
        name: aName,
        action: "expire",
        expiresAt: new Date(now + 60000).toISOString(),
      },
    ]);

    const next = A.request(preferences);
    approve(review());
    const beforeEdit = A.accessToken(next.reference);
    const beforeRef = oneRef(await query(beforeEdit));
    edit(preference(), "Temporary change");
    expect(await query(beforeEdit)).toEqual(invalid);
    edit(preference(), profileData.preference);
    expect(await get(beforeEdit, beforeRef)).toEqual(invalid);
    expect(() => A.accessToken(next.reference)).toThrow();
    expect(read().outcome).toBe("denied");
    const approved = A.request(preferences);
    approve(review());
    const current = A.accessToken(approved.reference);
    const currentRef = oneRef(await query(current), 3);
    retrieved(await get(current, currentRef), currentRef, 3);
    expect(result(await get(current, beforeRef), true).type).toBe(
      "scope-denied",
    );

    const waiting = B.request(preferences);
    switchTo(choose("rowan"));
    expect(accessEvents()).toEqual([]);
    expect(preference().value).toBe(second.preference);
    expect(() => A.request(preferences)).toThrow();
    expect(() => B.status(waiting.reference)).toThrow();
    expect(await tools().query(current)).toEqual(invalid);
    switchTo(choose("marina"));
    expect(await tools().get(current, currentRef)).toEqual(invalid);
    expect(connector("b").status(waiting.reference).status).toBe("ended");
    expect(client().active).toBeUndefined();
    expect(client("b").pending).toBeUndefined();
    const b = connector("b");
    const own = b.request(preferences);
    approve(review("b"));
    const active = b.accessToken(own.reference);
    const last = oneRef(await tools().query(active), 3);
    const history = call("activity").events;
    profile.close();
    await launch();
    expect(call("activity").events.slice(1)).toEqual(history);
    expect(accessEvents()[0]).toMatchObject({ name: bName, action: "revoke" });
    expect(await tools().get(active, last)).toEqual(invalid);
    expect(() => b.request(preferences)).toThrow();
    expect(clients().map((c: any) => c.status)).toEqual([
      "enrolled",
      "enrolled",
    ]);
    expect(read().outcome).toBe("denied");
    expect(read("b").outcome).toBe("denied");
  });
});

it("records only verified permission denials, never bad input, callback failures or stale evidence", async () => {
  change("enroll");
  const { reference } = request();
  approve(review());
  const a = profile.authority;
  const bearer = connector().accessToken(reference);
  const mcp = mcpTransport(a);
  const query = (args: object, token = bearer) =>
    mcp(token, "tools/call", "hcp_queryContext", { ...input, ...args });
  const denials = () => accessEvents().filter((e) => e.action === "deny");
  expect(
    (await query({ categories: [] })).body.result.structuredContent.type,
  ).toBe("malformed-request");
  expect((await query({ categories: [work] }, reference)).status).toBe(401);
  expect(
    (await query({ query: "absent" })).body.result.structuredContent.entries,
  ).toEqual([]);
  const fail = () => {
    throw new AuthorityError("denied");
  };
  const ticket = () => a.prepareRead(bearer, "query", input);
  expect(() => a.releaseRead(ticket(), fail)).toThrow();
  expect(() => a.releaseRead(ticket(), jest.fn(), fail)).toThrow();
  expect(denials()).toEqual([]);

  expect((await query({ categories: [work, preferences] })).status).toBe(403);
  expect(denials()).toHaveLength(1);
  expect(denials()[0]).not.toHaveProperty("category");
  expect(read("a", work).outcome).toBe("denied");
  expect(denials()).toHaveLength(2);
  expect(denials()[0].category).toBe(work);
  change("disconnect");
  change("enroll");
  expect((await query({ categories: [work] })).status).toBe(401);
  expect(denials().map((e) => e.enrollment)).toEqual([1, 1]);
});

it("bounds repeated denials per active registration across reconnect and re-enrollment", async () => {
  change("enroll");
  change("enroll", "b");
  const a = profile.authority,
    t = profile.login().token;
  const first = a.appEnrollments(t).find((e) => e.clientId === "a")!;
  const denials = () => accessEvents().filter((e) => e.action === "deny");
  for (let i = 0; i < 119; i++) a.recordAppDenial(t, first, work);
  const { reference } = request();
  approve(review());
  const refused = async () => {
    const bearer = connector().accessToken(reference);
    const reply = await mcpTransport(a)(
      bearer,
      "tools/call",
      "hcp_queryContext",
      { ...input, categories: [work] },
    );
    expect(reply.status).toBe(403);
  };
  await refused();
  expect(denials()).toHaveLength(120);
  change("reconnect");
  await refused();
  change("disconnect");
  change("enroll");
  expect(read().outcome).toBe("denied");
  expect(denials()).toHaveLength(120);
  expect(read("b").outcome).toBe("denied");
  expect(denials()[0]).toMatchObject({
    name: "Controlled client B",
    enrollment: 1,
  });
  clock.mockReturnValue(now + 60000);
  expect(read().outcome).toBe("denied");
  expect(denials()).toHaveLength(122);
  expect(denials()[0]).toMatchObject({
    name: "Controlled client A",
    enrollment: 2,
  });
});

it("reads each Activity event once without writing cursors and keeps public pagination stable", () => {
  change("enroll");
  change("enroll", "b");
  const a = profile.authority,
    t = profile.login().token;
  const [A, B] = a.appEnrollments(t);
  for (let i = 0; i < 101; i++) {
    a.recordAppDenial(t, A, work);
    a.recordAppDenial(t, B, preferences);
  }
  const first = a.activity(t, { limit: 100 });
  expect(first.events).toHaveLength(100);
  expect(first.nextCursor).toBeTruthy();
  const all = StatementSync.prototype.all;
  const snapshots: number[] = [];
  const hook = jest
    .spyOn(StatementSync.prototype, "all")
    .mockImplementation(function (this: StatementSync, ...args) {
      const rows = all.apply(this, args);
      if (/FROM audit_events\b/i.test(this.sourceSQL))
        snapshots.push(rows.length);
      return rows;
    });
  const prepare = jest.spyOn(DatabaseSync.prototype, "prepare");
  let events: any[];
  try {
    events = call("activity").events;
    expect(
      prepare.mock.calls.some(([sql]) => sql.includes("audit_cursors")),
    ).toBe(false);
  } finally {
    hook.mockRestore();
    prepare.mockRestore();
  }
  expect(events.filter((e) => e.action === "deny")).toHaveLength(202);
  expect(events.slice(0, 2)).toMatchObject([
    { name: "Controlled client B", category: preferences },
    { name: "Controlled client A", category: work },
  ]);
  const second = a.activity(t, { limit: 100, cursor: first.nextCursor });
  const third = a.activity(t, { limit: 100, cursor: second.nextCursor });
  expect(third.nextCursor).toBeNull();
  const history = [...first.events, ...second.events, ...third.events];
  expect(snapshots).toEqual([history.length]);
  expect(events.map((e) => e.eventId)).toEqual(
    history
      .filter((e) => e.data.enrollmentId || e.eventType === "context.created")
      .map((e) => e.eventId)
      .reverse(),
  );
});

it("withholds Activity when the original authorization expires during the history read", () => {
  change("enroll");
  const all = StatementSync.prototype.all;
  let crossed = false;
  const hook = jest
    .spyOn(StatementSync.prototype, "all")
    .mockImplementation(function (this: StatementSync, ...args) {
      const rows = all.apply(this, args);
      if (/FROM audit_events\b/i.test(this.sourceSQL)) {
        crossed = true;
        clock.mockReturnValue(now + 3600000);
      }
      return rows;
    });
  const send = jest.fn();
  try {
    expect(() =>
      api.handle("activity", {}, user.session, user.csrf, send),
    ).toThrow(AuthorityError);
  } finally {
    hook.mockRestore();
  }
  expect(crossed).toBe(true);
  expect(send).not.toHaveBeenCalled();
});

it("keeps admission closed if the owned data file disappears during Activity, even after restoration", () => {
  change("enroll");
  const { reference } = request();
  approve(review());
  const a = profile.authority;
  const bearer = connector().accessToken(reference);
  const pending = a.prepareRead(bearer, "query", input);
  const decision = call("reviewCreate", {
    category: preferences,
    value: "Pending edit",
  });
  const root = path.join(base, ".cr-dev-demo-v2");
  const generations = fs
    .readdirSync(root)
    .filter((f) => f.startsWith("marina-"));
  expect(generations).toHaveLength(1);
  const file = path.join(root, generations[0], "entries.sqlite");
  const held = path.join(base, "held.sqlite");
  let moved = false;
  const all = StatementSync.prototype.all;
  const hook = jest
    .spyOn(StatementSync.prototype, "all")
    .mockImplementation(function (this: StatementSync, ...args) {
      const rows = all.apply(this, args);
      if (
        this.sourceSQL === "SELECT event FROM audit_events ORDER BY sequence"
      ) {
        fs.renameSync(file, held);
        moved = true;
      }
      return rows;
    });
  const send = jest.fn();
  try {
    expect(() =>
      api.handle("activity", {}, user.session, user.csrf, send),
    ).toThrow();
  } finally {
    hook.mockRestore();
    if (moved) fs.renameSync(held, file);
  }
  expect(moved).toBe(true);
  expect(send).not.toHaveBeenCalled();
  expect(() => call("session")).toThrow();
  expect(() => api.issue()).toThrow();
  expect(() => profile.login()).toThrow();
  expect(() => call("approve", { handle: decision.handle })).toThrow();
  expect(() => a.prepareRead(bearer, "query", input)).toThrow();
  expect(() => a.releaseRead(pending, send)).toThrow();
  expect(send).not.toHaveBeenCalled();
});
