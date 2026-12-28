# Cloud Run deployment

Deploy the hosted backend only from **`hosted-v1-maintenance`**. Never use
`main` for hosted production. Its `step03_20260922_external_identity_issuer`
migration deletes user preferences and users. If it appears in the checkout
or migration review, stop. That transition requires a separate data and
compatibility decision.

## Verify the release

Get the approved commit, targets and recovery plan from the service owner’s
release record. Stop if any are missing. In a fresh Bash or zsh session on a
trusted host, set `RELEASE_SHA` to the full approved commit ID. Keep this
shell throughout. Stop on any failed check.

```bash
umask 077
release_dir=$(mktemp -d) &&
  git init -b preparation "$release_dir/checkout" &&
  cd "$release_dir/checkout" &&
  git remote add origin https://github.com/loyalagents/context-router.git &&
  git fetch origin refs/heads/hosted-v1-maintenance:refs/remotes/origin/hosted-v1-maintenance &&
  git checkout -b hosted-v1-maintenance "${RELEASE_SHA:?}"

verify_hosted_release() {
  local revision changes migrations
  [ -z "$(git rev-parse --show-prefix)" ] &&
    revision=$(git rev-parse --verify HEAD) &&
    changes=$(git status --porcelain --untracked-files=all) &&
    migrations=$(git status --porcelain --ignored --untracked-files=all -- apps/backend/prisma) &&
    [ -z "$changes$migrations" ] &&
    [ "$(git branch --show-current)" = hosted-v1-maintenance ] &&
    [ "$revision" = "${RELEASE_SHA:?}" ] &&
    git merge-base --is-ancestor "$revision" origin/hosted-v1-maintenance &&
    [ ! -e apps/backend/prisma/migrations/step03_20260922_external_identity_issuer ]
}
verify_hosted_release && readonly RELEASE_SHA
```

Confirm the active Google account. Set `PROJECT_ID`, `REGION`, `BUILD_REGION`
(Cloud Build location), `REPOSITORY`, `IMAGE_NAME`, `SERVICE`,
`RUNTIME_SERVICE_ACCOUNT` and `CLOUD_SQL_INSTANCE` (`project:region:instance`)
from the same record. Keep these values fixed. For a new environment,
see [one-time setup](#one-time-setup).

## Inspect the upload and build

Keep credentials and populated environment files outside the checkout and
the build source, in a private directory with owner-only permissions.
[Cloud Build](https://docs.cloud.google.com/sdk/gcloud/reference/builds/submit)
uploads before Docker runs. [`.gcloudignore`](../../.gcloudignore) includes
the root `.gitignore` only, then excludes common credential names. It cannot
detect every secret.

Before installing dependencies, export the approved commit into a fresh
private directory. Never submit the working checkout.

```bash
verify_build_tree() {
  local extras links
  verify_hosted_release &&
    extras=$(git status --porcelain --ignored --untracked-files=all) &&
    links=$(find . -type l -print) &&
    [ -z "$extras$links" ]
}

verify_export() {
  local links
  [ -r .gcloudignore ] && [ -r .gitignore ] && [ -r cloudbuild.yaml ] &&
    links=$(find . -type l -print) && [ -z "$links" ]
}

verify_build_tree &&
  git archive --format=tar --output="${release_dir:?}/source.tar" "$RELEASE_SHA" &&
  mkdir "$release_dir/source" &&
  tar -xf "$release_dir/source.tar" -C "$release_dir/source" &&
  (cd "$release_dir/source" && verify_export &&
    CLOUDSDK_GCLOUDIGNORE_ENABLED=true gcloud meta list-files-for-upload .)
```

Review the entire list and the committed configuration. Expect `.env.example`
and `cloudrun.env.example` to be absent. Stop on any unexpected input,
secret, local output or missing [Dockerfile](../../apps/backend/Dockerfile) input. If a previous
submission may have included credentials, have the service owner review
staged source and access, and rotate affected secrets under the incident
procedure.

Keep the export private and unchanged. If interrupted or modified, start over.
Submit from that same directory and record the returned build ID.

```bash
unset BUILD_ID IMAGE_BY_DIGEST
verify_build_tree &&
  mkdir "${release_dir:?}/check" &&
  tar -xf "$release_dir/source.tar" -C "$release_dir/check" &&
  diff -qr "$release_dir/check" "$release_dir/source" &&
  IMAGE_REPO="${REGION:?}-docker.pkg.dev/${PROJECT_ID:?}/${REPOSITORY:?}/${IMAGE_NAME:?}" &&
  BUILD_ID=$(cd "${release_dir:?}/source" && verify_export &&
    CLOUDSDK_GCLOUDIGNORE_ENABLED=true gcloud builds submit . --async \
      --ignore-file=.gcloudignore --config=cloudbuild.yaml \
      --substitutions "_IMAGE_TAG=$IMAGE_REPO:$RELEASE_SHA" \
      --project "$PROJECT_ID" --region "${BUILD_REGION:?}" --format='value(id)') &&
  printf 'Build ID %s\n' "${BUILD_ID:?}" && readonly BUILD_ID IMAGE_REPO
```

Wait for this [build](https://docs.cloud.google.com/build/docs/view-build-results)
to finish. Use Node to check its ID, success, single SHA-tagged image and
digest. Record the resulting immutable image reference. Repeat this check
before each write.

```bash
verify_image() {
  local result
  unset IMAGE_BY_DIGEST
  verify_hosted_release &&
    result=$(gcloud builds describe "${BUILD_ID:?}" --project "${PROJECT_ID:?}" \
      --region "${BUILD_REGION:?}" --format=json) &&
    IMAGE_BY_DIGEST=$(node -e '
      const build = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
      const [id, repo, sha] = process.argv.slice(1);
      const images = build.results?.images;
      if (build.id !== id || build.status !== "SUCCESS" || images?.length !== 1 ||
          images[0].name !== repo + ":" + sha ||
          !/^sha256:[0-9a-f]{64}$/.test(images[0].digest)) process.exit(1);
      console.log(repo + "@" + images[0].digest);
    ' "$BUILD_ID" "${IMAGE_REPO:?}" "$RELEASE_SHA" <<< "$result") &&
    printf '%s\n' "${IMAGE_BY_DIGEST:?}"
}
verify_image
```

## Record the recovery point

Define these functions for both existing and new services. A failed lookup
alone never establishes that the service is new.

```bash
inspect_service() {
  gcloud run services describe "${SERVICE:?}" \
    --region "${REGION:?}" --project "${PROJECT_ID:?}" \
    --format='yaml(status.url,status.latestReadyRevisionName,status.traffic,spec.template.spec.serviceAccountName)'
}
inspect_revision() {
  gcloud run revisions describe "${1:?Revision name required}" \
    --region "${REGION:?}" --project "${PROJECT_ID:?}" \
    --format='yaml(spec.serviceAccountName,status.imageDigest)'
}
```

For an existing service, run `inspect_service`. Record the serving revisions,
percentages, tags, latest-revision routing and runtime identity. Set `REVISION`
to each serving revision's exact name and run `inspect_revision "$REVISION"`.
Resolve any implicit identity and confirm it matches `RUNTIME_SERVICE_ACCOUNT`.
Changing it needs separate approval. Skip these initial lookups only for a
separately confirmed first deployment.

In both cases, verify the approved runtime identity has Cloud SQL, Vertex AI
and required secret access. Confirm a recent, restorable [Cloud SQL backup](https://docs.cloud.google.com/sql/docs/postgres/backup-recovery/backups)
and record its ID and recovery owner before migrating.

## Review and apply migrations

Cloud Run starts the application without running migrations. On the trusted
host, run `pnpm install --frozen-lockfile` in the verified checkout. Keep
environment files outside it.

In a **second terminal**, set the approved instance again from the release
record. Verify the [proxy credentials](https://github.com/GoogleCloudPlatform/cloud-sql-proxy).
Application Default Credentials can differ from the active gcloud account.
Use an unused port and a dedicated proxy.

```bash
unset CLOUD_SQL_INSTANCE
printf 'Approved project:region:instance\n'
IFS= read -r CLOUD_SQL_INSTANCE &&
  cloud-sql-proxy "${CLOUD_SQL_INSTANCE:?}" --address 127.0.0.1 --port 15432
```

Compare the instance in the startup output to the release record and the
original shell. Require a successful bind on `127.0.0.1:15432` and keep the
proxy running. **Prisma’s loopback address cannot identify the instance.**
If the proxy exits or restarts, stop and repeat target verification.

In the **original shell**, disable tracing. Verify the database, schema,
account and port in the approved connection URL. Reject socket, host or
other connection overrides. Paste the URL at the silent prompt, keeping it
out of history and logs.

```bash
set +x
unset CLOUD_DB
printf 'Approved proxy database URL (hidden)\n'
IFS= read -r -s CLOUD_DB &&
  verify_hosted_release &&
  DATABASE_URL="${CLOUD_DB:?}" pnpm --filter backend exec prisma migrate status
```

Check the reported datasource against the approved database, schema and
proxy endpoint. [Prisma status](https://www.prisma.io/docs/orm/v7/reference/prisma-cli-reference#migrate-status)
can exit 1 for pending migrations **or** an error. Stop on connection problems,
missing or divergent history, failed migrations or unexpected changes. Skip
the write if up to date. Otherwise inspect every pending `migration.sql`
against the approved revision. Confirm compatibility with running writers
and rollback revisions. Stop on destructive SQL or missing approval.

Only with the same verified proxy, target and pending set, apply **all**
approved pending migrations. Never reset or seed production. The seed creates
sample users. Deliver catalog changes through reviewed migrations.

```bash
verify_image &&
  DATABASE_URL="${CLOUD_DB:?}" pnpm --filter backend exec prisma migrate deploy &&
  DATABASE_URL="${CLOUD_DB:?}" pnpm --filter backend exec prisma migrate status
```

Require an up-to-date result. On failure, stop and reconcile database state
with its owner before retrying. Close the dedicated proxy and `unset CLOUD_DB`
when finished.

## Deploy the service

Set `CLOUD_RUN_ENV` to an absolute path outside the checkout and build source.
Use the [template](../../cloudrun.env.example) with a `.env` suffix. Other
suffixes select YAML. Dotenv can expand `${...}` and treat text after
whitespace and `#` as a comment. Verify parsed values privately.
[`--env-vars-file`](https://docs.cloud.google.com/sdk/gcloud/reference/run/deploy)
replaces literal environment variables. Reconcile the complete configuration
and secret bindings. For the Cloud SQL socket, the `DATABASE_URL` host query
parameter is `/cloudsql/<project>:<region>:<instance>`. Verify that the runtime
URL, including a secret-backed value, targets the same instance, database
and schema as the migration. Replace all placeholders. On first deployment,
omit `MCP_SERVER_URL` until the real URL is known. Keep MCP clients off the
service until discovery is configured and verified.

Prefer [Secret Manager setup and access grants](https://docs.cloud.google.com/run/docs/configuring/services/secrets)
for `DATABASE_URL` and `AUTH0_CLIENT_SECRET`. Grant the runtime identity
access only to the required secrets. Omit secret-backed keys from the file
and verify their bindings. When adding or updating them, include
`--update-secrets` with reviewed, explicit secret versions in the deployment.

For an existing service, recheck identity and traffic. Stop if either changed
since review. Latest-revision traffic can move on deploy. Pinned traffic can
remain on older revisions. Confirm that behavior matches the approved rollout.

```bash
verify_image &&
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

Run `inspect_service` again, then `inspect_revision "$REVISION"` for the new
ready revision. Compare the digest with `IMAGE_BY_DIGEST`. Confirm identity,
actual traffic percentages and tags. Test the intended revision, accounting
for split traffic. Cloud Run supplies `PORT` in the process environment.
Check `/health` using authorized access. Its static response proves only
liveness. Also verify a database-backed read with an approved, preexisting
synthetic account. Authentication can provision or sync user data. Get
approval for those effects and keep tokens and response data out of logs.
On first deployment, set `MCP_SERVER_URL` to the confirmed service URL and
repeat the deployment and checks.

On failure, stop and inspect revision logs privately. For an approved traffic
change or rollback, confirm the target revisions are compatible with the
current schema. For rollback, set `TRAFFIC_SPLIT` to the recorded serving
revisions and percentages (`revision-a=80,revision-b=20`, totaling 100).

```bash
gcloud run services update-traffic "${SERVICE:?}" \
  --project "${PROJECT_ID:?}" --region "${REGION:?}" \
  --to-revisions "${TRAFFIC_SPLIT:?}" && inspect_service
```

Repeat the checks on serving revisions. [Explicit revision routing](https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration)
pins traffic. Reconcile tags and latest-revision routing separately with the
owner. Moving traffic leaves database changes in place. If incompatible,
stop and follow the approved database recovery plan.

## One-time setup

This section covers service prerequisites only. Have the database owner
provision Cloud SQL and establish the approved schema and migration history
separately. Stop before rollout if the database, history or recovery point
is missing.

Only for separately approved provisioning, enable Cloud Run, Cloud Build,
Artifact Registry, Cloud SQL Admin and Vertex AI in the selected project.
If using Secret Manager, also [enable its API](https://docs.cloud.google.com/secret-manager/docs/configuring-secret-manager)
(`secretmanager.googleapis.com`) before configuring secret bindings.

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
