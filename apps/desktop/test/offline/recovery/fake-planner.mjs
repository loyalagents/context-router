// Offline fixture only. The planner service is gone before we stage the app.
import { createServer, request } from "node:https";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { createPlanner } from "../../../src/hcp-planner.mjs";
const { certificates } = createRequire(import.meta.url)(
  "../../../../backend/test/local-database/hcp-experiment/authorization-fixture.cjs",
);
const expected =
  '{"preference":["find_preference","open_match"],"work":["probe_work"]}';
export const reply = (text = expected) =>
  Buffer.from(
    JSON.stringify({
      id: "offline-only",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-4-6",
      content: [{ type: "text", text }],
      stop_reason: "end_turn",
    }),
  );
export async function rehearsePlanner(work, failure = "") {
  const tls = certificates(mkdtempSync(work + "/planner-"));
  let arrivals = 0,
    digest;
  const server = createServer(tls, async (req, res) => {
    arrivals++;
    const chunks = [];
    for await (const b of req) chunks.push(b);
    const bytes = Buffer.concat(chunks);
    digest = createHash("sha256").update(bytes).digest("hex");
    if (
      req.method !== "POST" ||
      req.url !== "/v1/messages" ||
      req.headers["anthropic-version"] !== "2023-06-01" ||
      req.headers["x-api-key"] !== "synthetic-planner-only" ||
      req.headers.authorization ||
      req.headers.cookie ||
      digest !==
        "593050959bc3c94f5caee91a59396c4cdc725b08b2e20d34114668deef4decfb"
    )
      return res.writeHead(401).end();
    if (failure === "redirect")
      return res.writeHead(307, { location: "/other" }).end();
    if (failure === "reject") return res.writeHead(401).end();
    res.writeHead(200, { "content-type": "application/json" }).end(reply());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const prepare = createPlanner(
      ({ path, body, version }, signal) =>
        new Promise((resolve, reject) => {
          const req = request(
            {
              host: "127.0.0.1",
              port: server.address().port,
              servername: failure === "tls" ? "wrong.test" : "as.hcp.test",
              path,
              method: "POST",
              signal,
              agent: false,
              ca: tls.ca,
              rejectUnauthorized: true,
              headers: {
                "content-type": "application/json",
                "anthropic-version": version,
                ...(failure === "missing"
                  ? {}
                  : { "x-api-key": "synthetic-planner-only" }),
              },
            },
            async (res) => {
              try {
                if (
                  res.statusCode !== 200 ||
                  res.headers["content-type"] !== "application/json"
                )
                  throw Error();
                let size = 0;
                const chunks = [];
                for await (const b of res) {
                  if ((size += b.length) > 8192) throw Error();
                  chunks.push(b);
                }
                if (!res.complete) throw Error();
                resolve(Buffer.concat(chunks));
              } catch {
                res.destroy();
                reject(new Error());
              }
            },
          );
          req.once("error", reject);
          req.end(body);
        }),
    );
    const plan = await prepare();
    if (arrivals !== 1 || failure) throw Error("Unexpected planner success");
    return { plan, digest };
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    if (arrivals !== Number(failure !== "tls"))
      throw Error("Unexpected planner arrivals");
  }
}
