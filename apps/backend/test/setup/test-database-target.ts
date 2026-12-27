import { isIPv4 } from "node:net";

// Used before importing the application in both Jest and the standalone eval
// harness. Return the canonical URL for all clients to use.
export function testDatabaseTarget() {
  const refuse = (): never => {
    // The original URL (including a malformed one) can contain credentials.
    throw new Error("Unsafe test database target");
  };
  const raw = process.env.DATABASE_URL;
  if (process.env.NODE_ENV !== "test" || !raw || !URL.canParse(raw)) refuse();

  const url = new URL(raw);
  // pg re-encodes the whole URL on a malformed escape, which can change
  // an encoded socket path into a hostname after validation.
  try {
    decodeURI(url.href);
  } catch {
    refuse();
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.hash)
    refuse();
  // Allow the dedicated development fixture and the gate's per-run databases.
  if (!/^\/context_router(?:_[a-f0-9]{8,64})?_test$/.test(url.pathname))
    refuse();

  // pg accepts connection overrides in the query string. Permit a local
  // Unix socket but never a second TCP destination or an alternate database.
  const query = url.searchParams;
  for (const key of query.keys()) {
    if (
      !["schema", "host", "sslmode", "application_name"].includes(key) ||
      query.getAll(key).length !== 1
    )
      refuse();
  }
  if (query.has("schema") && query.get("schema") !== "public") refuse();
  const socket = query.get("host");
  if (socket !== null && (!socket.startsWith("/") || socket.includes("\0")))
    refuse();

  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  const loopback =
    url.hostname === "[::1]" ||
    (isIPv4(url.hostname) && url.hostname.startsWith("127."));
  if (!loopback && !(socket && !url.hostname)) refuse();

  return { databaseUrl: url.href, database: url.pathname.slice(1) };
}
