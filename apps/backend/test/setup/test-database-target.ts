// Shared by Jest and the standalone eval harness. Reject before creating a
// pool, without including credentials or a parser's copy of the URL in errors.
export function testDatabaseTarget() {
  const refuse = (): never => {
    throw new Error("Unsafe test database target");
  };
  const raw = process.env.DATABASE_URL;
  if (process.env.NODE_ENV !== "test" || !raw || !URL.canParse(raw)) refuse();

  const url = new URL(raw);
  // Don't accept rewritten paths or malformed escapes that pg could reinterpret.
  try {
    decodeURI(raw);
  } catch {
    refuse();
  }
  if (
    url.href !== raw ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.port !== "5433" ||
    url.pathname !== "/context_router_test" ||
    !["", "?schema=public"].includes(url.search) ||
    raw.includes("#")
  )
    refuse();

  // Pin the host for all consumers. In particular, don't resolve localhost
  // again or allow a host, socket or database override in the query string.
  url.hostname = "127.0.0.1";
  return { databaseUrl: url.href, database: url.pathname.slice(1) };
}
