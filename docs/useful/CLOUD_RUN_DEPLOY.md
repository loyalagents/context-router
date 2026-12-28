# Cloud Run deployment

**Stop if this checkout is on `main`.** Only
[`hosted-v1-maintenance`](HOSTED_DEVELOPMENT.md#branch-and-deployment-ownership)
owns hosted production. First confirm [PR #265](https://github.com/loyalagents/context-router/pull/265)
has merged and the approved hosted revision includes its safeguards.
Open the [hosted release runbook](https://github.com/loyalagents/context-router/blob/hosted-v1-maintenance/docs/useful/CLOUD_RUN_DEPLOY.md)
and check for the private commit export, build digest verification and
migration review. If any are missing or the procedure suggests resetting a
cloud database, stop. Use that runbook from the approved hosted revision.

## Protect the build source

Keep the populated `cloudrun.env` in a private location **outside the checkout**.
Never link it into the tree. This branch's [template](../../cloudrun.env.example)
describes the development composition. Take production settings and secret
bindings from the approved hosted release.

[Cloud Build](https://docs.cloud.google.com/sdk/gcloud/reference/builds/submit)
uploads local source before Docker runs. [`.gcloudignore`](../../.gcloudignore)
includes only the root `.gitignore` and adds exclusions for common credential
files, backups and local configuration. On `main`, the [backend Dockerfile](../../apps/backend/Dockerfile)
requires the tracked root [`.npmrc`](../../.npmrc) for toolchain settings.
Keep it credential-free. Nested `.npmrc` files and test certificates are
excluded.

Preview from the private export of the approved commit, never a populated
checkout. Review the complete list. Stop on credentials, symlinks, local
output, unexpected files or missing build inputs.

```bash
CLOUDSDK_GCLOUDIGNORE_ENABLED=true gcloud meta list-files-for-upload .
```

If a prior submission may have included credentials, have the service owner
review the staged source and access and rotate affected secrets.

## Review migrations separately

The Cloud Run image starts the backend without applying Prisma migrations.
Never point this branch's Prisma commands at hosted production. The
[Step 03 migration](../../apps/backend/prisma/migrations/step03_20260922_external_identity_issuer/migration.sql)
deletes users and their preferences. Its [data loss](../current/DATA_RESET.md#not-the-step-03-schema-transition)
requires a separate data and compatibility decision before any hosted adoption.

On the hosted branch, verify the proxy credentials and the instance named
in its startup output. A loopback address alone cannot identify a Cloud SQL
instance. Check the database, schema and account. Review migration status
and every pending SQL file against the approved revision. Stop on Step 03,
destructive changes, unexpected history or a target mismatch. Keep resets
and seeding out of deployment.

## Runtime checks

Cloud Run injects `PORT` into the process environment. The backend reads it
at startup. Confirm the approved image digest, ready revision and traffic
before checking `/health` at the service URL. This checks liveness only.
Follow the hosted runbook for a separately authorized database-backed check,
runtime identity, Cloud SQL socket settings, secrets and traffic recovery.
Verify `MCP_SERVER_URL` matches the intended endpoint.
