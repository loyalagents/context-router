# Cloud Run deployment

Deploy the hosted backend only from **`hosted-v1-maintenance`**. Never use
`main` for hosted production. Its `step03_20260922_external_identity_issuer`
migration deletes user preferences and users. If it appears in the checkout
or migration review, stop. That transition requires a separate data and
compatibility decision.

## Verify the release

Use a fresh checkout on a trusted machine. Start at its root in Bash or zsh.
Confirm `origin` is the intended repository, fetch `origin/hosted-v1-maintenance`
and set `RELEASE_SHA` to the full commit ID from the approved release.
Keep this shell for the steps below. If a check fails, stop and resolve it.

```bash
verify_hosted_release() {
  local revision changes migrations
  [ -z "$(git rev-parse --show-prefix)" ] &&
    revision=$(git rev-parse --verify HEAD) &&
    changes=$(git status --porcelain --untracked-files=all) &&
    migrations=$(git status --porcelain --ignored -- apps/backend/prisma) &&
    [ -z "$changes$migrations" ] &&
    [ "$(git branch --show-current)" = hosted-v1-maintenance ] &&
    [ "$revision" = "${RELEASE_SHA:?Set the approved hosted commit}" ] &&
    git merge-base --is-ancestor "$revision" origin/hosted-v1-maintenance &&
    [ ! -e apps/backend/prisma/migrations/step03_20260922_external_identity_issuer ]
}
verify_hosted_release
```

Confirm the active Google account and the approved project, region, registry,
service, runtime identity and Cloud SQL instance. Set `PROJECT_ID`, `REGION`,
`REPOSITORY`, `IMAGE_NAME`, `SERVICE`, `RUNTIME_SERVICE_ACCOUNT` and
`CLOUD_SQL_INSTANCE` (in `project:region:instance` form) from that record.
For a new environment, see [one-time setup](#one-time-setup).

## Inspect the upload and build

Keep real credentials and the populated `cloudrun.env` **outside the checkout**.
Use a private directory and owner-only file permissions. Never link that file
into the tree. [Cloud Build](https://docs.cloud.google.com/sdk/gcloud/reference/builds/submit)
uploads local source before Docker runs. [`.gcloudignore`](../../.gcloudignore)
includes the Git exclusions and explicitly excludes `cloudrun*.env`. Git
status and Docker ignore rules alone cannot establish what gets uploaded.

Before installing dependencies or creating any local files, check for ignored
files and symlinks and inspect the complete upload list.

```bash
verify_build_tree() {
  local extras links
  verify_hosted_release &&
    [ -r .gcloudignore ] && [ -r .gitignore ] &&
    extras=$(git status --porcelain --ignored) &&
    links=$(find . -type l -print) &&
    [ -z "$extras$links" ]
}
verify_build_tree && CLOUDSDK_GCLOUDIGNORE_ENABLED=true gcloud meta list-files-for-upload .
```

Stop on any unexpected input, secret, local output or missing
[Dockerfile](../../apps/backend/Dockerfile) input. If a previous submission
may have included credentials, have the service owner review staged source
and access, and rotate affected secrets under the incident procedure.

With the preview approved and the tree unchanged, build the revision.

```bash
verify_build_tree &&
  IMAGE_URI="${REGION:?}-docker.pkg.dev/${PROJECT_ID:?}/${REPOSITORY:?}/${IMAGE_NAME:?}:${RELEASE_SHA:?}" &&
  CLOUDSDK_GCLOUDIGNORE_ENABLED=true gcloud builds submit . \
    --ignore-file=.gcloudignore --config=cloudbuild.yaml \
    --substitutions "_IMAGE_TAG=$IMAGE_URI" --project "$PROJECT_ID"
```

Require a successful build. Record the image including its digest from that
build as `IMAGE_BY_DIGEST` (`…/image@sha256:…`). Confirm it belongs to the
approved project, registry and source revision before continuing.

## Review and apply migrations

Cloud Run starts the application without running Prisma migrations. On the
trusted host, install the release dependencies with `pnpm install --frozen-lockfile`.
Keep all environment files outside this checkout. Use a dedicated Cloud SQL
Auth Proxy in another terminal with the approved instance and a free local port.

```bash
cloud-sql-proxy "${CLOUD_SQL_INSTANCE:?}" --address 127.0.0.1 --port 15432
```

Wait for that proxy to bind. Verify its instance, the database name, schema
and account against the release record. In the original shell, clear any inherited
`CLOUD_DB` and load it securely for that database through `127.0.0.1:15432`. Check for connection
overrides. Keep the URL out of shell history and logs. Confirm the datasource
reported below matches the target before proceeding.

```bash
verify_hosted_release &&
  DATABASE_URL="${CLOUD_DB:?}" pnpm --filter backend exec prisma migrate status
```

[Prisma status](https://www.prisma.io/docs/orm/v7/reference/prisma-cli-reference#migrate-status)
can exit 1 for pending migrations **or** an error. Stop on connection problems,
missing or divergent history, failed migrations or unexpected changes. Skip
the write if up to date. Otherwise inspect every pending `migration.sql`
against the approved revision. Confirm the recovery plan and compatibility
with running writers. Stop on destructive SQL or a missing approval.

Only after that review, with the same proxy, target and pending set, apply the
approved migrations. `migrate deploy` applies **all** pending files. Never run
a reset or seed as part of a production deployment.

```bash
verify_hosted_release &&
  DATABASE_URL="${CLOUD_DB:?}" pnpm --filter backend exec prisma migrate deploy &&
  DATABASE_URL="${CLOUD_DB:?}" pnpm --filter backend exec prisma migrate status
```

Require an up-to-date result. On failure, stop the rollout and reconcile the
database state with its owner before retrying. Close the dedicated proxy and
unset `CLOUD_DB` when finished.

## Deploy the service

Set `CLOUD_RUN_ENV` to an absolute path outside the checkout. Prepare the
complete runtime configuration there using the [template](../../cloudrun.env.example).
[`--env-vars-file`](https://docs.cloud.google.com/sdk/gcloud/reference/run/deploy)
replaces existing environment variables. Reconcile it with the service's
configuration and secret bindings. For the Cloud SQL socket, the `DATABASE_URL`
host query parameter is `/cloudsql/<project>:<region>:<instance>`.

Prefer [Secret Manager](https://cloud.google.com/run/docs/configuring/services/secrets)
for `DATABASE_URL` and `AUTH0_CLIENT_SECRET`. Grant the runtime identity
access only to the required secrets. Omit secret-backed keys from the file
and verify their bindings. When adding or updating them, include
`--update-secrets` with reviewed, explicit secret versions in the deployment.

```bash
verify_hosted_release &&
  gcloud run deploy "${SERVICE:?}" \
    --image "${IMAGE_BY_DIGEST:?}" \
    --region "${REGION:?}" --project "${PROJECT_ID:?}" \
    --service-account "${RUNTIME_SERVICE_ACCOUNT:?}" \
    --env-vars-file "${CLOUD_RUN_ENV:?}" \
    --add-cloudsql-instances "${CLOUD_SQL_INSTANCE:?}"
```

Preserve the approved invocation policy. Public access (`--allow-unauthenticated`)
requires a separate decision. Auth0 still protects application routes.

## Verify the revision

```bash
gcloud run services describe "${SERVICE:?}" \
  --region "${REGION:?}" --project "${PROJECT_ID:?}" \
  --format 'value(status.url,status.latestReadyRevisionName)'
```

Confirm the ready revision, image digest and traffic match the rollout. Check
`/health` on the reported service URL using authorized access. Cloud Run
supplies `PORT` in the process environment. Inspect the revision's logs
privately if startup fails. On first deployment, set `MCP_SERVER_URL` to the
confirmed service URL and repeat the deployment and checks.

## One-time setup

Only for separately approved provisioning, enable Cloud Run, Cloud Build,
Artifact Registry, Cloud SQL Admin and Vertex AI in the selected project.

```bash
gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com sqladmin.googleapis.com aiplatform.googleapis.com \
  --project "${PROJECT_ID:?}"
```

Create the Docker repository and runtime service account if absent. For
example, use `context-router-run` as the account ID if approved.

```bash
gcloud artifacts repositories create "${REPOSITORY:?}" \
  --repository-format docker --location "${REGION:?}" --project "${PROJECT_ID:?}"
gcloud iam service-accounts create context-router-run \
  --display-name "Context Router Cloud Run runtime" --project "${PROJECT_ID:?}"
```

Verify the service account address before granting Cloud SQL client and
Vertex AI user permissions. Confirm the intended project for each grant.

```bash
gcloud projects add-iam-policy-binding "${PROJECT_ID:?}" \
  --member "serviceAccount:${RUNTIME_SERVICE_ACCOUNT:?}" --role roles/cloudsql.client
gcloud projects add-iam-policy-binding "${PROJECT_ID:?}" \
  --member "serviceAccount:${RUNTIME_SERVICE_ACCOUNT:?}" --role roles/aiplatform.user
```
