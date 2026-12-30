// Owned C7b human Code+PKCE callback. Never logs in or consents for the human.
import https from "node:https";
import { randomBytes, createHash } from "node:crypto";
import {
  ACCESS,
  parseRequestJson,
  authorizationResponse,
  validateGrant,
} from "./trial-protocol.mjs";

export async function sourceJson(
  source,
  route,
  { form, token, discover, signal } = {},
) {
  const protocol = !discover && route.startsWith("/v2/");
  const body = discover
    ? JSON.stringify(discover)
    : form && new URLSearchParams(form).toString();
  return new Promise((resolve, reject) => {
    const fail = () =>
      reject(new Error("C7b source exchange refused; no retry attempted"));
    const req = https.request(
      new URL(route, source.descriptor.configuration.issuer),
      {
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(10_000)])
          : AbortSignal.timeout(10_000),
        method: body ? "POST" : "GET",
        ca: source.tls.ca,
        agent: false,
        timeout: 10_000,
        lookup: (_h, opts, cb) =>
          opts.all
            ? cb(null, [{ address: "127.0.0.1", family: 4 }])
            : cb(null, "127.0.0.1", 4),
        headers: {
          ...(discover
            ? {
                "mcp-method": "server/discover",
                "mcp-protocol-version": "2026-07-28",
                accept: "application/json, text/event-stream",
                "content-type": "application/json",
                "content-length": Buffer.byteLength(body),
              }
            : {}),
          ...(protocol ? { "hcp-version": "2.0-draft-4" } : {}),
          ...(form
            ? {
                "content-type": "application/x-www-form-urlencoded",
                "content-length": Buffer.byteLength(body),
              }
            : {}),
          ...(token ? { authorization: "Bearer " + token } : {}),
        },
      },
      async (res) => {
        try {
          if (res.statusCode === 503 && route === "/v2/grants") {
            res.resume();
            reject(
              new Error("Grant inspection unavailable", {
                cause: "unavailable",
              }),
            );
            return;
          }
          if (
            res.statusCode !== 200 ||
            (protocol && res.headers["hcp-version"] !== "2.0-draft-4")
          )
            throw new Error();
          let size = 0;
          const chunks = [];
          for await (const chunk of res) {
            size += chunk.length;
            if (size > 65536) throw new Error();
            chunks.push(chunk);
          }
          if (!res.complete) throw new Error();
          resolve(
            parseRequestJson(
              new TextDecoder("utf-8", { fatal: true }).decode(
                Buffer.concat(chunks),
              ),
            ),
          );
        } catch {
          res.destroy();
          fail();
        }
      },
    );
    req.once("timeout", () => req.destroy());
    req.once("error", fail);
    req.end(body);
  });
}
export async function openAuthorization(source, options = {}) {
  const profile = options.profile ?? "claude-code";
  if (
    source.descriptor.profile?.profile !== profile ||
    (profile !== "claude-code" &&
      !(
        (profile === "local-review" || profile === "desktop-rehearsal") &&
        options.installed === true &&
        typeof options.checkToken === "function" &&
        typeof options.checkGrant === "function"
      ))
  )
    throw new Error("C7b source profile required");
  const { issuer, clients } = source.descriptor.configuration;
  const client = clients[0],
    callback = new URL(client.redirectUri);
  const verifier = randomBytes(32).toString("base64url"),
    state = randomBytes(32).toString("base64url");
  const url =
    issuer +
    "/auth?" +
    new URLSearchParams({
      client_id: client.id,
      redirect_uri: client.redirectUri,
      response_type: "code",
      response_mode: "form_post",
      resource: issuer,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      authorization_details: JSON.stringify([ACCESS]),
    });
  let accept,
    reject,
    consumed = false,
    closing;
  const wait = new Promise((r, j) => {
    accept = r;
    reject = j;
  });
  void wait.catch(() => {});
  const fail = () => {
    consumed = true;
    reject(
      new Error(
        "C7b human authorization refused; preserve the grant for explicit inspection/revocation",
      ),
    );
  };
  const duration = options.installed ? 21 * 60_000 : 300_000;
  const until = Date.now() + duration;
  const abort = new AbortController();
  const deadline = setTimeout(fail, duration);
  const complete = (res, message) =>
    new Promise((resolve, reject) => {
      res.once("finish", resolve);
      res.once("close", () => {
        if (!res.writableFinished) reject(new Error("Interrupted callback"));
      });
      res
        .writeHead(200, { "content-type": "text/plain", connection: "close" })
        .end(message);
    });
  const server = https.createServer(
    { ...source.tls, requestTimeout: 10_000, headersTimeout: 5000 },
    async (req, res) => {
      res.setHeader("cache-control", "no-store");
      res.setHeader("content-security-policy", "default-src 'none'");
      res.setHeader("referrer-policy", "no-referrer");
      if (consumed) {
        res.writeHead(400).end("Authorization closed.");
        return;
      }
      try {
        const names = req.rawHeaders
          .filter((_v, i) => i % 2 === 0)
          .map((v) => v.toLowerCase());
        if (new Set(names).size !== names.length) throw new Error();
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 8192) throw new Error();
          chunks.push(chunk);
        }
        if (consumed || Date.now() >= until) throw new Error();
        const { code, error } = authorizationResponse({
          method: req.method,
          url: req.url,
          headers: req.headers,
          body: new TextDecoder("utf-8", { fatal: true }).decode(
            Buffer.concat(chunks),
          ),
          issuer,
          callback: client.redirectUri,
          state,
        });
        consumed = true;
        clearTimeout(deadline); // Single transition before any asynchronous exchange.
        if (error) {
          await complete(
            res,
            "Authorization refused. Return to Context Router.",
          );
          reject(
            new Error(
              `C7b authorization refused (${error}). No code exchanged.`,
              { cause: error },
            ),
          );
          return;
        }
        const token = await sourceJson(source, "/token", {
          signal: abort.signal,
          form: {
            grant_type: "authorization_code",
            client_id: client.id,
            code,
            code_verifier: verifier,
            redirect_uri: client.redirectUri,
            resource: issuer,
          },
        });
        options.checkToken?.(token);
        const own = await sourceJson(source, "/v2/grants", {
          signal: abort.signal,
          token: token.access_token,
        });
        const grantId = validateGrant(token, own, Date.now(), profile);
        options.checkGrant?.(token, own);
        await complete(
          res,
          "Temporary access accepted. Return to Context Router.",
        );
        accept({
          token: token.access_token,
          grantId,
          secrets: [verifier, state, code, token.access_token],
        });
      } catch (error) {
        if (error.cause === "unavailable") reject(error);
        fail();
        if (!res.destroyed && !res.headersSent)
          res
            .writeHead(400)
            .end("Authorization refused. Inspect the grant in management.");
      }
    },
  );
  // HTTPS closeAllConnections only sees HTTP connections. Chromium can also
  // leave a preconnect in the TLS handshake while we are closing the helper.
  const sockets = new Set();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  try {
    await new Promise((r, j) => {
      server.once("error", j);
      server.listen(Number(callback.port), "127.0.0.1", r);
    });
  } catch {
    clearTimeout(deadline);
    fail();
    throw new Error("C7b callback port refused");
  }
  return {
    url,
    wait,
    close() {
      if (closing) return closing;
      closing = new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
      });
      abort.abort();
      clearTimeout(deadline);
      fail();
      server.closeAllConnections();
      for (const socket of sockets) socket.destroy();
      return closing;
    },
  };
}
