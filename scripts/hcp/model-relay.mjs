// C7b messages-only loopback relay. No retry, discovery, refresh or redirect.
import http from "node:http";
import https from "node:https";
import { createHash } from "node:crypto";
import {
  PINNED_AGENT,
  guardModelRequest,
  assertNoSecrets,
  validateModelStream,
} from "./trial-protocol.mjs";

async function bounded(stream, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw new Error("C7b body limit");
    chunks.push(chunk);
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(
    Buffer.concat(chunks),
  );
}
export async function startModelRelay({
  subscription,
  localToken,
  secrets,
  upstream = { origin: "https://api.anthropic.com" },
  onStop = () => {},
  conversation,
}) {
  const destination = new URL(upstream.origin);
  if (
    destination.protocol !== "https:" ||
    destination.origin !== upstream.origin ||
    !["api.anthropic.com", "as.hcp.test", "localhost"].includes(
      destination.hostname,
    )
  )
    throw new Error("C7b relay destination refused");
  const allSecrets = [...secrets, subscription, localToken];
  const receipt = {
    arrivals: 0,
    malformed: false,
    latched: false,
    requests: [],
    upstreamSends: 0,
  };
  const seen = new Set(),
    sockets = new Set(),
    upstreamRequests = new Set();
  let busy = false;
  const stop = () => {
    if (receipt.latched) return;
    receipt.latched = true;
    for (const req of upstreamRequests) req.destroy();
    onStop();
  };
  const server = http.createServer(
    { requestTimeout: 15_000, headersTimeout: 10_000 },
    async (req, res) => {
      receipt.arrivals++;
      if (receipt.latched) {
        res.writeHead(502).end();
        return;
      }
      if (busy) {
        stop();
        res.writeHead(502).end();
        return;
      }
      busy = true;
      let completed = false;
      const deadline = setTimeout(() => {
        stop();
        req.destroy();
        res.destroy();
      }, 60_000);
      res.once("close", () => {
        if (!completed || !res.writableFinished) stop();
      });
      try {
        const names = req.rawHeaders
          .filter((_v, i) => i % 2 === 0)
          .map((v) => v.toLowerCase());
        if (new Set(names).size !== names.length)
          throw new Error("Duplicate header");
        let body = await bounded(req, 2 ** 20);
        const parsed = guardModelRequest(
          { method: req.method, url: req.url, headers: req.headers, body },
          localToken,
          allSecrets,
          conversation?.sessionId === undefined
            ? undefined
            : {
                sessionId: conversation.sessionId,
                host: "127.0.0.1:" + server.address().port,
              },
        );
        if (conversation) {
          const approved = conversation.request(parsed);
          const excluded = conversation.sessionId
            ? [...allSecrets, conversation.sessionId]
            : allSecrets;
          assertNoSecrets(approved, excluded);
          body = JSON.stringify(approved);
          if (Buffer.byteLength(body) > 2 ** 20)
            throw Error("Rebuilt request too large");
          assertNoSecrets(body, excluded);
        }
        const digest = createHash("sha256").update(body).digest("hex");
        if (receipt.latched || seen.has(digest) || receipt.upstreamSends >= 12)
          throw new Error("Retry or turn bound");
        seen.add(digest);
        const headers = {
          ...(conversation
            ? {
                "content-type": "application/json",
                accept: "application/json",
                "anthropic-version": "2023-06-01",
                "anthropic-beta": "oauth-2025-04-20",
                "user-agent": PINNED_AGENT,
                "x-app": "cli",
              }
            : req.headers),
          authorization: "Bearer " + subscription,
          host: destination.host,
          "accept-encoding": "identity",
          "content-length": Buffer.byteLength(body),
          connection: "close",
        };
        // Reconstructed from an allowlisted header set; no client destination/auth choice.
        const response = await new Promise((resolve, reject) => {
          const request = https.request(
            new URL(conversation ? "/v1/messages" : req.url, destination),
            {
              method: "POST",
              headers,
              ca: upstream.ca,
              lookup: upstream.lookup,
              agent: false,
              timeout: 45_000,
            },
            async (response) => {
              try {
                if (
                  response.statusCode !== 200 ||
                  !/^text\/event-stream(?:;|$)/.test(
                    response.headers["content-type"] ?? "",
                  ) ||
                  (response.headers["content-encoding"] &&
                    response.headers["content-encoding"] !== "identity")
                )
                  throw new Error("Upstream response refused");
                const text = await bounded(response, 2 ** 22);
                if (!response.complete)
                  throw new Error("Incomplete upstream response");
                assertNoSecrets(text, allSecrets);
                validateModelStream(text, allSecrets);
                resolve(text);
              } catch {
                response.destroy();
                reject(new Error("Unconfirmed upstream response"));
              }
            },
          );
          upstreamRequests.add(request);
          request.once("close", () => upstreamRequests.delete(request));
          request.once("timeout", () =>
            request.destroy(new Error("Upstream timeout")),
          );
          request.once("error", () =>
            reject(new Error("Upstream transport failed")),
          );
          if (!conversation) {
            receipt.upstreamSends++;
            request.end(body);
          } else
            request.once("socket", (socket) =>
              socket.once("secureConnect", () => {
                try {
                  if (receipt.latched || res.destroyed || !socket.authorized)
                    throw new Error();
                  conversation.authorize();
                  receipt.upstreamSends++;
                  request.end(body);
                } catch {
                  request.destroy(new Error("Dispatch cancelled"));
                }
              }),
            );
        });
        if (receipt.latched || res.destroyed)
          throw new Error("Delivery interrupted");
        const delivery =
          conversation?.response(response, allSecrets) ?? response;
        conversation?.authorize();
        receipt.requests.push({
          digest,
          model: parsed.model,
          ...(conversation ? {} : { messages: parsed.messages }),
          tools: parsed.tools.map((t) => t.name),
        });
        completed = true;
        res
          .writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-store",
          })
          .end(delivery);
      } catch {
        stop();
        if (!res.destroyed) res.writeHead(502).end();
      } finally {
        clearTimeout(deadline);
        busy = false;
      }
    },
  );
  server.on("connection", (s) => {
    sockets.add(s);
    s.once("close", () => sockets.delete(s));
  });
  server.on("clientError", (_error, socket) => {
    receipt.malformed = true;
    stop();
    socket.destroy();
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    receipt,
    cancel: stop,
    async close() {
      for (const req of upstreamRequests) req.destroy();
      for (const s of sockets) s.destroy();
      await new Promise((r) => server.close(r));
    },
  };
}
