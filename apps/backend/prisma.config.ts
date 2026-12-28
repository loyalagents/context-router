import "dotenv/config";
import { isIPv4 } from "node:net";
import { defineConfig } from "prisma/config";

function isGateParameter(key: string, value: string) {
  if (key === "sslmode")
    return ["disable", "prefer", "require"].includes(value);
  if (key === "application_name") return /^[\w.-]+$/.test(value);
  if (key !== "host") return false;

  // Only the gate can select local Unix sockets. A host override can also
  // select a TCP server or a Cloud SQL proxy, even with a loopback URL.
  const roots = [
    "/tmp",
    "/private/tmp",
    "/var/folders",
    "/private/var/folders",
    "/run/postgresql",
    "/var/run/postgresql",
  ];
  return (
    /^\/[\w./-]+$/.test(value) &&
    !value.split("/").includes("..") &&
    roots.some((root) => value === root || value.startsWith(root + "/"))
  );
}

// Step 03 deletes all users. Check the actual datasource here so direct
// Prisma invocations and package scripts have the same protection.
function datasourceUrl() {
  const raw = process.env.DATABASE_URL;
  const args = process.argv.slice(2);
  if (
    !args.includes("migrate") ||
    !args.some((arg) => ["deploy", "dev", "reset"].includes(arg))
  )
    return raw;

  const refuse = (): never => {
    // URL parsing errors can include the entire connection string.
    throw new Error(
      "Unsafe Step 03 migration target. See docs/useful/PRISMA_COMMANDS.md",
    );
  };
  // Prisma 7 accepts a later --url override on migrate dev.
  if (args.some((arg) => /^--url(?:=|$)/.test(arg))) refuse();
  if (!raw || !URL.canParse(raw)) refuse();
  const url = new URL(raw);
  try {
    decodeURI(raw);
  } catch {
    refuse();
  }
  if (
    url.href !== raw ||
    !["postgresql:", "postgres:"].includes(url.protocol) ||
    raw.includes("#") ||
    raw.includes("%00") ||
    url.port === "0"
  )
    refuse();

  // PostgreSQL identifiers are limited to 63 bytes. The gate emits 24 hex
  // digits. TLS test containers use dynamically allocated loopback ports.
  const gate = /^\/context_router_[a-f0-9]{8,43}_test$/.test(url.pathname);
  const dev = url.pathname === "/context_router" && url.port === "5432";
  const test = url.pathname === "/context_router_test" && url.port !== "";
  if (!dev && !test && !gate) refuse();

  const query = url.searchParams;
  for (const [key, value] of query) {
    if (query.getAll(key).length !== 1) refuse();
    if (key === "schema" && value === "public") continue;
    if (!gate || !isGateParameter(key, value)) refuse();
  }
  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  const loopback =
    url.hostname === "[::1]" ||
    (isIPv4(url.hostname) && url.hostname.startsWith("127."));
  if (!loopback && !(query.has("host") && !url.hostname)) refuse();
  return url.href;
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: datasourceUrl(),
  },
  migrations: {
    path: "prisma/migrations",
    seed: "ts-node prisma/seed.ts",
  },
});
