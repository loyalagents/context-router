/**
 * Test Database Utilities
 *
 * Provides helpers for managing the test database state:
 * - getPrismaClient(): Singleton PrismaClient for tests
 * - resetDb(): Truncates all tables (except migrations) for clean state
 * - seedPreferenceDefinitions(): Seeds preference definitions (required by FK before any preference data)
 */
import {
  PrismaClient,
  PreferenceValueType,
  PreferenceScope,
} from "@infrastructure/prisma/generated-client";
import { PREFERENCE_CATALOG } from "../../src/config/preferences-catalog-data";
import type { PreferenceDefinition } from "../../src/config/preferences-catalog-data";
import { buildPrismaClientOptions } from "../../src/infrastructure/prisma/prisma-client-options";
import { testDatabaseTarget } from "./test-database-target";

let connection: {
  client: PrismaClient;
  databaseUrl: string;
  database: string;
} | null = null;

function testConnection() {
  const { databaseUrl, database } = testDatabaseTarget();
  if (connection && connection.databaseUrl !== databaseUrl) {
    throw new Error("Unsafe test database target");
  }
  connection ??= {
    client: new PrismaClient(buildPrismaClientOptions({ databaseUrl })),
    databaseUrl,
    database,
  };
  return connection;
}

/**
 * Get or create a singleton PrismaClient for tests.
 * Uses the DATABASE_URL from .env.test (loaded via setupFiles).
 */
export function getPrismaClient(): PrismaClient {
  return testConnection().client;
}

/**
 * Disconnect the singleton PrismaClient.
 * Call this in afterAll to clean up connections.
 */
export async function disconnectPrisma(): Promise<void> {
  if (connection) {
    await connection.client.$disconnect();
    connection = null;
  }
}

/**
 * Reset the database by truncating all tables except _prisma_migrations.
 * Uses TRUNCATE ... CASCADE to handle foreign key constraints.
 */
export async function resetDb(): Promise<void> {
  const { client, database } = testConnection();

  // Check the server and perform the reset on the same pooled connection.
  await client.$transaction(async (tx) => {
    const [target] = await tx.$queryRaw<{ database: string }[]>`
      SELECT pg_catalog.current_database() AS database
    `;
    if (target?.database !== database)
      throw new Error("Unsafe test database target");

    const tables = await tx.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_catalog.pg_tables
      WHERE schemaname = 'public' AND tablename != '_prisma_migrations'
    `;
    if (!tables.length) return;
    const names = tables.map(
      ({ tablename }) => `"public"."${tablename.replaceAll('"', '""')}"`,
    );
    await tx.$executeRawUnsafe(`TRUNCATE ${names.join(", ")} CASCADE`);
  });
}

const VALUE_TYPE_MAP: Record<string, PreferenceValueType> = {
  string: PreferenceValueType.STRING,
  boolean: PreferenceValueType.BOOLEAN,
  enum: PreferenceValueType.ENUM,
  array: PreferenceValueType.ARRAY,
};

const SCOPE_MAP: Record<string, PreferenceScope> = {
  global: PreferenceScope.GLOBAL,
  location: PreferenceScope.LOCATION,
};

/**
 * Seeds GLOBAL preference definitions into the test database.
 * Tests start with a clean DB (resetDb), so createMany is safe here.
 * Must be called after resetDb() and before any preference test data is created,
 * because user_preferences.definition_id has a FK to preference_definitions.id.
 */
export async function seedPreferenceDefinitions(
  prisma?: PrismaClient,
): Promise<void> {
  const client = prisma || getPrismaClient();

  const entries = Object.entries(PREFERENCE_CATALOG).map(([slug, def]) => {
    const catalogDef = def as PreferenceDefinition;
    return {
      namespace: "GLOBAL",
      slug,
      ownerUserId: null,
      displayName: catalogDef.displayName ?? null,
      description: catalogDef.description,
      valueType: VALUE_TYPE_MAP[catalogDef.valueType],
      scope: SCOPE_MAP[catalogDef.scope],
      options: catalogDef.options ?? undefined,
      isSensitive: catalogDef.isSensitive ?? false,
      isCore: true,
    };
  });

  await client.preferenceDefinition.createMany({
    data: entries,
    skipDuplicates: true,
  });
}
