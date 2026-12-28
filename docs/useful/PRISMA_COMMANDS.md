# Prisma commands

Run these commands from `apps/backend/` with the dependencies for the
checked-out branch. For a shared environment, go directly to
[shared or cloud databases](#shared-or-cloud-database).

## Connection strings

Use a fresh shell. These examples assume the default local Docker ports.
Verify that the intended container owns the port and that the database is
disposable. A loopback port can also forward to a remote database.
Use the same numeric address for inspection and writes. On some hosts,
`localhost` can reach different servers over IPv4 and IPv6.

```bash
LOCAL_DB='postgresql://postgres:postgres@127.0.0.1:5432/context_router?schema=public'
TEST_DB='postgresql://postgres:postgres@127.0.0.1:5433/context_router_test?schema=public'
```

[Prisma configuration](../../apps/backend/prisma.config.ts) reads `DATABASE_URL`
through `dotenv/config`. The CLI does not load the backend's `.env.local`
override by default. Pass the URL explicitly when running on the host.
Use the host commands below. The `prisma:migrate` Docker helper assumes a
CLI and configuration that the final [backend image](../../apps/backend/Dockerfile)
doesn't package together.

## Step 03 migration guard

On `main`, the checked-in Prisma config checks the target before
`migrate deploy`, `migrate dev` (including `--create-only`) and `migrate reset`.
Use the explicit `DATABASE_URL` examples above. The guard rejects `--url`
overrides. Client generation and `migrate status` do not grant clearance
to apply migrations.

- Development uses `context_router` on port 5432. Tests use
  `context_router_test` on an explicit port (normally 5433, dynamically
  assigned for isolated TLS containers). Use a loopback address or
  `localhost`, which the guard pins to `127.0.0.1`. The only optional URL
  parameter for these targets is `schema=public`.
- The migration gate also uses generated `context_router_<hex>_test`
  databases. It verifies ownership separately and can use a local Unix
  socket in a system temporary or PostgreSQL run directory.

If you see `Unsafe Step 03 migration target`, stop and check the branch,
container, port and effective URL. A port forward or socket proxy can still
reach a shared database with a matching name. A different Prisma config
or direct SQL can bypass this check. Never use either to override a refusal.
For hosted work, follow [shared or cloud database](#shared-or-cloud-database).

## Local development

Start with a new development database or inspect the existing migration
history and pending SQL before changing it. [Step 03](../current/DATA_RESET.md#not-the-step-03-schema-transition)
deletes users and their preferences. Stop all old backend and admin writers
before applying it to a disposable database. Decline unexpected reset prompts.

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
Seeding writes data. Run it only when the local fixture needs it.

```bash
DATABASE_URL="${LOCAL_DB:?}" pnpm exec prisma db seed
DATABASE_URL="${LOCAL_DB:?}" pnpm exec prisma studio
```

## Test database

**Integration tests, end-to-end tests and the eval harness truncate tables.**
Use the
[isolated test service](../../apps/backend/docker-compose.test.yml) exclusively.
Set `TEST_DB` from [Connection strings](#connection-strings). Run
`pnpm test:db:up` and wait for the test container to be healthy.
Verify that it owns port 5433 and that `TEST_DB` names `context_router_test`
there. The migration script uses that fixed target.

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

**Never use `main` to migrate hosted production.** Only
[`hosted-v1-maintenance`](HOSTED_DEVELOPMENT.md#branch-and-deployment-ownership)
owns that release. Follow the [Cloud Run checks](CLOUD_RUN_DEPLOY.md#review-migrations-separately)
and its hosted runbook. Verify the target and every pending SQL file before
any write. `migrate deploy` applies all pending migrations, including the
destructive `step03_20260922_external_identity_issuer` if present. Stop if
you see it. Never reset or seed production.

Other shared environments require their owner's release procedure, target
verification and an approved recovery plan. Keep connection strings private.

## Reset a disposable local database

Only for an intentionally disposable development database. Stop its writers
and verify the local container, port and database name again. This drops data
and reapplies all migrations. Leave the confirmation prompt enabled.

```bash
DATABASE_URL="${LOCAL_DB:?}" pnpm exec prisma migrate reset
```
