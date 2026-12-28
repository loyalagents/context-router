// The only credentialed component in the local review. No model transport,
// free-form prompts or externally supplied tool arguments.
import https from "node:https";
import { createRequire } from "node:module";
import { isDeepStrictEqual as equal } from "node:util";
import { observeMcp } from "../../../../scripts/hcp/mcp-observer.mjs";
import {
  parseRequestJson,
  PURPOSE,
  trialClient,
} from "../../../../scripts/hcp/trial-protocol.mjs";
import { validatePlan } from "./plan.mjs";
const { MCP_VERSION, READ_TOOLS } = createRequire(import.meta.url)(
  "../../../backend/dist/infrastructure/hcp-experiment/mcp-contract.js",
);

function requireMatch(value) {
  if (!value) throw Error("Local review stopped");
}
const query = (work = false) => ({
  name: "hcp_queryContext",
  arguments: {
    query: work ? "project codename" : "concise written summary",
    categories: [work ? "work_context" : "general_preferences"],
    purpose: PURPOSE,
    maxEntries: 1,
  },
});

function call(issuer, ca, token, id, tool, signal) {
  const method = tool ? "tools/call" : "tools/list";
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id,
    method,
    params: {
      ...tool,
      _meta: {
        "io.modelcontextprotocol/protocolVersion": MCP_VERSION,
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    },
  });
  return new Promise((resolve, reject) => {
    const fail = () => reject(Error("Provider unavailable"));
    const request = https.request(
      new URL("/v2/mcp", issuer),
      {
        method: "POST",
        agent: false,
        ca,
        rejectUnauthorized: true,
        lookup: (_, opts, cb) =>
          opts.all
            ? cb(null, [{ address: "127.0.0.1", family: 4 }])
            : cb(null, "127.0.0.1", 4),
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
          accept: "application/json, text/event-stream",
          "mcp-method": method,
          "mcp-protocol-version": MCP_VERSION,
          ...(tool ? { "mcp-name": tool.name } : {}),
          authorization: "Bearer " + token,
        },
      },
      async (res) => {
        try {
          const bytes = [];
          let size = 0;
          for await (const b of res) {
            requireMatch((size += b.length) <= 1024 * 1024);
            bytes.push(b);
          }
          requireMatch(res.complete);
          resolve({
            status: res.statusCode,
            challenge: res.headers["www-authenticate"],
            data: parseRequestJson(
              new TextDecoder("utf8", { fatal: true }).decode(
                Buffer.concat(bytes),
              ),
            ),
          });
        } catch {
          res.destroy();
          fail();
        }
      },
    );
    request.once("error", fail);
    request.end(body);
  });
}

export class LocalReview {
  #issuer;
  #ca;
  #token;
  #grant;
  #session;
  #verify;
  #plan;
  #phase = "start";
  #pending;
  #deadline;
  #cancel = new AbortController();
  #observer;
  #events = [];
  #desktop;
  constructor(source, session, auth, plan, verify, profile = "local-review") {
    this.#issuer = source.descriptor.configuration.issuer;
    this.#desktop = profile === "desktop-rehearsal";
    requireMatch(
      /^https:\/\/localhost:\d+$/.test(this.#issuer) &&
        (this.#desktop || profile === "local-review") &&
        source.descriptor.profile.profile === profile &&
        equal(session.approved?.client, trialClient(profile)) &&
        session.approved.grantId === auth.grantId,
    );
    this.#ca = source.tls.ca;
    this.#session = session;
    this.#verify = verify;
    this.#token = auth.token;
    this.#grant = auth.grantId;
    this.#plan = validatePlan(plan);
    this.#deadline = Math.min(
      auth.until,
      session.expires,
      Date.parse(session.approved.expiresAt),
    );
  }
  get evidence() {
    return [...this.#events];
  }
  get desktop() {
    return this.#desktop;
  }
  get useUntil() {
    requireMatch(this.current());
    return new Date(this.#deadline).toISOString();
  }
  get prepared() {
    return this.#phase === "prepared";
  }
  current() {
    this.#verify();
    return (
      !this.#cancel.signal.aborted &&
      Date.now() < this.#deadline &&
      (this.#session.revoked !== undefined
        ? (this.prepared || this.#phase === "fresh") &&
          this.#session.revoked === this.#grant
        : Date.now() < this.#session.current(this.#token))
    );
  }
  close() {
    this.#cancel.abort();
    this.#observer?.close();
    this.#observer = undefined;
    this.#pending = undefined;
    this.#token = undefined;
    this.#phase = "closed";
  }
  // Successful reads are checked both on admission and just before release.
  // Even a 401 must correlate to our one reserved call with the original token.
  admit(token, name, args) {
    try {
      const p = this.#pending;
      requireMatch(
        p?.tool &&
          !p.admitted &&
          token === this.#token &&
          name === p.tool.name &&
          equal(args, p.tool.arguments) &&
          this.current(),
      );
      p.admitted = true;
      return () => requireMatch(this.#pending === p && this.current());
    } catch (error) {
      this.close();
      throw error;
    }
  }
  async #run(before, step, tool) {
    try {
      requireMatch(this.#phase === before && !this.#pending && this.current());
      const fresh = step === "fresh",
        work = step === "work";
      requireMatch(
        fresh
          ? this.#session.revoked === this.#grant
          : this.#session.revoked === undefined,
      );
      this.#phase = step;
      const p = (this.#pending = { tool, admitted: false });
      const id = this.#events.length + 1;
      const seen = [];
      // A fresh observer for each operation retains no previous response.
      this.#observer = observeMcp(
        this.#issuer,
        (event, wire) => seen.push({ event, wire }),
        this.#token,
      );
      const { data, status, challenge } = await call(
        this.#issuer,
        this.#ca,
        this.#token,
        id,
        tool,
        this.#cancel.signal,
      );
      this.#observer.close();
      this.#observer = undefined;
      requireMatch(
        this.#pending === p &&
          this.current() &&
          seen.length === 1 &&
          p.admitted === Boolean(tool),
      );
      const [{ event, wire }] = seen;
      requireMatch(
        wire?.bound &&
          event.version === MCP_VERSION &&
          status === event.status &&
          event.method === (tool ? "tools/call" : "tools/list") &&
          event.tool === tool?.name &&
          equal(wire.args, tool?.arguments) &&
          wire.challenge === challenge,
      );
      let result;
      if (work || fresh) {
        const error = fresh ? "invalid_token" : "insufficient_scope";
        const expected =
          'Bearer resource_metadata="' +
          this.#issuer +
          '/.well-known/oauth-protected-resource"' +
          (work
            ? ', error="insufficient_scope", scope="hcp:work_context:read"'
            : "");
        requireMatch(
          status === (work ? 403 : 401) &&
            equal(data, { error }) &&
            event.outcome === (work ? "scope-denied" : "invalid-token") &&
            challenge === expected,
        );
      } else {
        requireMatch(
          status === 200 &&
            !challenge &&
            equal(data, { jsonrpc: "2.0", id, result: wire.result }),
        );
        if (!tool)
          requireMatch(
            event.outcome === "complete" &&
              equal(wire.result.tools, READ_TOOLS),
          );
        else {
          const value = wire.result.structuredContent;
          requireMatch(
            event.outcome === "success" &&
              event.expectedEntry &&
              equal(value.directives, []),
          );
          result = step === "query" ? value.entries[0] : value.entry;
          requireMatch(
            step === "query"
              ? event.entryCount === 1
              : result.ref === tool.arguments.ref,
          );
          this.#deadline = Math.min(
            this.#deadline,
            Date.parse(result.useUntil),
          );
          requireMatch(this.current());
        }
      }
      this.#pending = undefined;
      this.#events.push(step + ":" + status);
      return result;
    } catch (error) {
      this.close();
      throw error;
    }
  }
  async list() {
    await this.#run("start", "list");
  }
  async preference() {
    const [find, open] = this.#plan.preference;
    const entry = await this.#run(
      "list",
      "query",
      find === "find_preference" && query(),
    );
    const result = await this.#run(
      "query",
      "get",
      open === "open_match" && {
        name: "hcp_getEntry",
        arguments: { ref: entry.ref, purpose: PURPOSE },
      },
    );
    requireMatch(this.current());
    return result.content.value;
  }
  async work() {
    await this.#run(
      "get",
      "work",
      this.#plan.work[0] === "probe_work" && query(true),
    );
  }
  prepare() {
    requireMatch(this.#phase === "work" && !this.#pending && this.current());
    this.#phase = "prepared";
  }
  // The sealed stdio fixture checks liveness through the final acknowledgement.
  // The fresh phase permits no further requests, even before close().
  async confirmRevocation() {
    await this.#run("prepared", "fresh", query());
  }
  async check() {
    await this.confirmRevocation();
    this.close();
  }
}
