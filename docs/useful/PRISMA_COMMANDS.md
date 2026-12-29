# Prisma commands

Run these commands from `apps/backend/` with the dependencies for the
checked-out branch. For a shared environment, go directly to
[shared or cloud databases](#shared-or-cloud-database).

## Connection strings

Use a fresh shell. These examples assume the default local Docker ports.
Verify that the intended container owns the port and that the database is
disposable. A loopback port can also forward to a remote database.

```bash
LOCAL_DB='postgresql://postgres:postgres@localhost:5432/context_router?schema=public'
TEST_DB='postgresql://postgres:postgres@127.0.0.1:5433/context_router_test?schema=public'
```

[Prisma configuration](../../apps/backend/prisma.config.ts) reads `DATABASE_URL`
through `dotenv/config`. The CLI does not load the backend's `.env.local`
override by default. Pass the URL explicitly when running on the host.
Use the host commands below. The `prisma:migrate` Docker helper assumes a
CLI and configuration that the final [backend image](../../apps/backend/Dockerfile)
doesn't package together.

## Local development

Start with a new development database or inspect the existing migration
history and pending SQL before changing it. Stop if Prisma requests a reset
you did not intend.

```bash
pnpm prisma:generate
DATABASE_URL="${LOCAL_DB:?}" pnpm exec prisma migrate status
```

`migrate status` can exit 1 for pending migrations or an error. Check the
output. Stop on a connection failure, a failed migration or divergent
history. Only expect missing history on a verified new database.

After reviewing the target and pending migrations, apply them locally.

```bash
DATABASE_URL="${LOCAL_DB:?}" pnpm exec prisma migrate dev
```

To create a migration while changing the schema, add `--name <change_name>`.
Seeding writes catalog entries and sample users. Run it only when the local
fixture needs it. On this branch, prefer TypeScript extensions so the seed
loads the catalog wrapper instead of the adjacent JSON data.

```bash
TS_NODE_PREFER_TS_EXTS=true DATABASE_URL="${LOCAL_DB:?}" pnpm exec prisma db seed
DATABASE_URL="${LOCAL_DB:?}" pnpm exec prisma studio
```

## Test database

**Integration tests, end-to-end tests and the eval harness truncate tables.**
Use the
[isolated test service](../../apps/backend/docker-compose.test.yml) exclusively.
Set `TEST_DB` from [Connection strings](#connection-strings). Run
`pnpm test:db:up` and wait for the test container to be healthy.
Before migrating or resetting, confirm that `127.0.0.1:5433` reaches this
container. A tunnel listening on loopback can take precedence over a Docker
mapping on all interfaces. Check both the mapping and the host listeners.
On macOS, run these commands from `apps/backend/`.

```bash
docker compose -f docker-compose.test.yml port postgres-test 5432
lsof -nP -iTCP:5433 -sTCP:LISTEN
```

Expect host port 5433 and a single owner for the IPv4 loopback endpoint.
Stop if you see a competing listener, a tunnel to another server or cannot
verify ownership. Use equivalent host networking tools on other platforms.

The migration script targets `context_router_test` at `127.0.0.1:5433`.
Jest and the standalone eval harness inherit `DATABASE_URL` and
[check the target](../../apps/backend/test/setup/test-database-target.ts)
before loading application settings. They require `NODE_ENV=test` and the
same PostgreSQL target. The guard pins `localhost` to `127.0.0.1` and
permits only the optional `?schema=public` query.

The [reset helper](../../apps/backend/test/setup/test-db.ts) pins the client
to that URL and checks the connected database name in the same transaction
as the reset. Disconnect a cached client before changing URLs. If you see
`Unsafe test database target`, check the shell and `.env.test`. Neither the
URL nor the database name can rule out forwarding to another server with
the same database name.

Generate the Prisma client for this checkout before running tests. Applying
migrations alone leaves a fresh checkout without the generated module.

```bash
pnpm prisma:generate && pnpm test:db:migrate
```

Once setup succeeds, run the needed suite. For end-to-end tests only, use

```bash
DATABASE_URL="${TEST_DB:?}" pnpm test:e2e:tests-only
```

Use the same explicit `DATABASE_URL="${TEST_DB:?}"` prefix for integration
tests and full backend test runs. An exported URL takes precedence over
`.env.test`. For the [standalone eval harness](../../examples/eval/README.md#automated-smoke-check),
return to the repository root in this shell and set both `NODE_ENV=test`
and the verified `DATABASE_URL` on each invocation. When finished, run
`pnpm test:db:down` from `apps/backend/` if you started the service.

## Shared or cloud database

Hosted production uses **`hosted-v1-maintenance`**. Start at
[Verify the release](CLOUD_RUN_DEPLOY.md#verify-the-release) in the repository
root, then follow [migration review](CLOUD_RUN_DEPLOY.md#review-and-apply-migrations).
Verify the target and every pending SQL file before any write. Stop if the
destructive `step03_20260922_external_identity_issuer` migration from `main`
appears. Never reset or seed production.

Other shared environments require their owner's release procedure, target
verification and an approved recovery plan. Keep connection strings private.

## Reset a disposable local database

Only for an intentionally disposable development database. Stop its writers
and verify the local container, port and database name again. This drops data
and reapplies all migrations. Leave the confirmation prompt enabled.

```bash
DATABASE_URL="${LOCAL_DB:?}" pnpm exec prisma migrate reset
```
