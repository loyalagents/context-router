# Local Migration Contract Baseline

The numbered program is closed; this executable compatibility reference remains.
Read [current behavior/limits](LOCAL_APPLICATION.md) and the
[closeout/owner mapping](LOCAL_MIGRATION_CLOSEOUT.md) first. Numeric owner steps
are protected historical metadata, not instructions to activate old plans.
Some observations below characterize the original hosted baseline; later transition
records and runtime-specific fixtures are authoritative for changed behavior.

This document is the human-readable companion to the versioned
[`local-migration-contract-baseline.json`](local-migration-contract-baseline.json)
registry. The version-two registry and its referenced fixtures are the
executable baseline. They retain the hosted product characterized at planning
base `9b56d38fde927d4e643af89ba45665a439613939` and now name six explicit modes:
`hosted-baseline`, `local-identity-preview`, `local-database-preview`, `local-model-preview`, `local-mcp`, and `local-ui`.

`hosted-baseline` remains the NestJS backend and Next.js web app backed by PostgreSQL, Auth0, and Vertex AI. `local-identity-preview` retains the non-listening PostgreSQL reference composition through `local-identity:postgres-reference`, with its explicit loopback TLS target and original identity root. `local-database-preview` is the default local command's SQLite composition with separate explicit database/identity roots and no database network dependency. The two earlier no-model previews use a private principal/bearer and fixed unavailable model adapter; neither opens a listener. Missing configuration never selects a fallback.

The SQLite database mode is additive: existing capability dispositions, roadmap owners and wire fixtures stay unchanged. All twelve phases remain; seven applicable phases name all three preview modes. The standalone local test command receives no inherited `DATABASE_URL` or administration URL, and its build prerequisite prepares the actual compiled worker. Source and sealed-package smokes require both the exact eight-resource PostgreSQL proof and the independent ten-resource SQLite proof, including two signal-clean preview generations, stable catalog/data/principal, rotation/recovery and actual engine inventory.

## How To Read The Baseline

Every capability has one disposition and an owning roadmap step:

- `RETAIN` means preserve the user or integration outcome while implementation
  may change.
- `REPLACE` means migrate the implementation or unsafe semantics behind a
  compatible expansion and consumer migration.
- `REMOVE` means the capability is outside the final local product, subject to
  the public-contract retirement policy.
- `DEFER` means a named later step must answer the recorded acceptance question;
  it is not an unowned backlog item.

Contract class is independent of disposition:

- `preserved-contract` is an outcome later steps must continue to prove.
- `observed-not-promised` records behavior without turning an implementation
  accident or unsafe behavior into a permanent promise.
- `planned-removal` remains present only through its compatibility window.

The registry currently contains 41 decisions: 19 retain, 8 replace, 10 remove,
and 4 defer. The detailed rationale, evidence path, owner, external callback
allowlists, outbound inventory, and exact consumer map live in the JSON registry.
The checker regenerates an exact census of public-route/tool/resource references
and outbound sink paths/kinds/counts across product, operator, evaluation, and
maintained planning/runbook and migration-smoke source trees; missing, stale, changed-count,
or unclassified rows fail automatically alongside the curated semantic
fingerprints.

## Public Contract Families

### GraphQL

[`graphql-schema.semantic.json`](../../apps/backend/test/contracts/fixtures/graphql-schema.semantic.json)
normalizes the complete checked-in [`schema.gql`](../../apps/backend/src/schema.gql)
by type kind, roots, scalar metadata, exact list/non-null wrappers, fields,
arguments, default presence and literals, input fields (including `@oneOf`),
enums, interfaces, unions, every supported deprecation location, and normalized
custom directive applications. Repeatable directive application order is
preserved, while named arguments and input-object value fields are canonicalized.
Descriptions are a separately pinned copy fingerprint: changing them requires
an intentional fixture update but not a breaking migration record. Source
locations and declaration order are deliberately excluded from compatibility.

The baseline has 15 query fields, 17 mutation fields, and no subscription. The
checker parses and validates 57 named in-repo operations across the web app,
developer orchestrator, eval tooling, and clean-restart smoke. It separately
tracks dynamic shell and runbook queries that cannot safely be extracted as
ordinary template literals. Unknown external GraphQL clients are assumed to exist.
Unknown external health monitors are assumed to call `GET /health`.
Unknown external REST upload clients are assumed to call `POST /api/preferences/analysis` and `POST /api/form-fill/pdf`.

`me` is the retained current-principal outcome. The redundant self-only
`user(id)` is deprecated in Step 08 but remains self-only and callable throughout the compatibility window; no removal date is claimed.

### HTTP

[`http-contracts.v1.json`](../../apps/backend/test/contracts/fixtures/http-contracts.v1.json)
pins methods, paths, authentication class, content types, multipart fields,
default limits, success and error statuses, required envelopes, and important
headers for:

- `GET /health` and `POST /graphql`;
- `POST /api/preferences/analysis` and `POST /api/form-fill/pdf`;
- `POST /mcp`, the intentional `GET /mcp` refusal, four OAuth discovery paths,
  and dynamic client registration.

Production guard composition currently rejects an anonymous
`preferenceCatalog` selection even though the method also has an optional-auth
guard. That contradiction is characterized as observed-not-promised. The clean
restart smoke uses a signed test token and does not depend on anonymous catalog
access. Dynamic client registration also pins the production-default 60-second,
30-request rate limit and its exact 429 envelope on request 31.

### MCP

[`mcp-contract-baseline.json`](../../apps/backend/test/contracts/fixtures/mcp-contract-baseline.json)
contains the complete runtime-collected server, tool, resource, OAuth, DCR,
challenge, client, callback, and visibility descriptors. It pins six tools and
the sole `schema://graphql` resource. Five read tools have full output schemas
and return matching structured content plus JSON text. `mutatePreferences`
intentionally has no output schema or structured content and exposes exactly
six mutation operations.

Claude and Codex client buckets can see all six tools. The fallback and a
read-narrowed recognized client can see the five read tools. Unknown clients
see no tools or resources. The original baseline's absent/empty/unrecognized
scope fallback was observed-not-promised, not a permission guarantee. Step 07
replaced it with explicit denial; local authority is separately per-instance.

`MCP_HTTP_PATH`, `MCP_HTTP_REQUIRE_AUTH=false`, and `MCP_STDIO_ENABLED=true`
look configurable but are not complete working modes. They are explicitly
listed as configuration-shaped non-capabilities.

The pilot correction `pilot-nullable-search-confidence` declares existing
nullable confidence in the active/suggested outputs of `searchPreferences` and
`smartSearchPreferences`. Four descriptor fields change from number to
number-or-null; payload/storage values and mutation input requirements remain
unchanged. The exact fixture transition is reviewed through the existing registry
mechanism because output-domain widening requires review. Same-client discovery
then call regressions cover direct HTTP and stdio, with deterministic smart-search
selection and no live model. The [plan evidence](../plans/active/colleague-pilot/plan.md#plan-amendment-nullable-search-confidence-2026-10-11-approved)
and [consumer guidance](../useful/MCP_LOCAL_SETUP.md#search-result-confidence-compatibility)
record compatibility, explicit descriptor refresh and rollback limits. Unknown
external-client entries mean guidance was migrated, not that their deployments
were tested. Auth/tool/resource visibility and authority remain unchanged.

### Catalog And Seed

[`preference-catalog.v1.json`](../../apps/backend/test/contracts/fixtures/preference-catalog.v1.json)
pins all 19 source entries. Value type, scope, sensitivity, ordered options,
default, and validation are semantic. Category, display name, and description
are maintained as a separate copy surface with fingerprint
`sha256:42c01ee95658be04340b9c64109d0683f0e8df0eadf81da54349152250d27832`.

The seed characterization proves the current helper:

- updates a changed active global definition without changing its ID;
- creates a global beside a colliding personal definition while lookup remains
  personal-first;
- retains an archived global and creates a new active replacement;
- retains stale globals absent from the source catalog;
- is non-transactional across catalog entries; and
- is ID-stable and duplicate-free across repeated successful runs.

The exported definition helper and actual production seed entrypoint create no
users. Step 04 removed the sample-user block and added executable tests that run
the require-main path twice, verify the exact catalog and stable active IDs,
and preserve existing principals/bindings. The direct canonical-data import also
fixes the prior plain-ts-node JSON/TypeScript filename ambiguity. See
[storage boundaries](STORAGE_BOUNDARIES.md) for retained per-entry semantics.

### Developer Orchestrator Manifest

[`run-manifest-v3.schema.json`](../../apps/local-orchestrator/contracts/run-manifest-v3.schema.json)
is a strict schema for the current developer-only manifest. Valid empty and
mixed partial/failure fixtures and focused invalid fixtures live under
[`apps/local-orchestrator/test/fixtures`](../../apps/local-orchestrator/test/fixtures).
The TypeScript literal, schema ID and `const`, registry, and fixtures must move
together when the version changes.

Manifest v3 can contain absolute paths, snippets, values, backend URLs, command
arguments, and errors. A dry run still reads and uploads files. These are
privacy boundaries of temporary developer tooling, not installed-product
requirements. The current analysis/apply clients also accept some HTTP-success
JSON values that the canonical schema rejects; the permissiveness is recorded,
not promoted.

## Outbound And Trust Boundaries

Normal hosted operation can contact PostgreSQL, the configured hosted issuer's
JWKS endpoint, Google Vertex and credential endpoints, and the configured
web/backend origin. The backend no longer embeds Auth0 Management or
Authentication SDK clients.
The PostgreSQL reference preview contacts only literal `127.0.0.1` PostgreSQL over direct verified TLS. The SQLite local preview has no database network connection. Neither performs Auth0/JWKS, Vertex/model, web or MCP transport calls or opens a listener. Their private bearer authenticates only the in-process local human guard; it is not an MCP or browser credential.
Opt-in tooling can additionally contact an arbitrary orchestrator backend,
spawn commands with inherited environment, and invoke hosted model/evaluation
providers. The exact data classes, default status, disposition, and owner are
machine-readable in the registry.

Important observed boundaries include:

- raw document bytes and memory values can be sent to Vertex, including on a
  structured retry;
- hosted M2M compatibility tokens still materialize synthetic account rows, but
  those rows cannot carry a human `ExternalIdentity` binding;
- human principals resolve only by exact `(provider, issuer, subject)` identity;
  verified email is a non-authoritative profile hint and may be shared by
  multiple principals;
- the default backend listener is not code-confined to loopback;
- MCP Origin checks do not cover the entire browser trust boundary, and proxy
  headers are trusted for DCR rate limiting;
- Step 07 replaces rejected DCR redirect-URI logging with fixed rejection class and count; query strings and raw URI arrays are not logged. Its local composition does not mount OAuth/DCR. Signed hosted tokens with absent/empty/unrecognized scopes now have empty authority; local authority is explicitly provisioned per instance. The exact [LM-008](LOCAL_MIGRATION_CLOSEOUT.md#referenced-decision-ids) transition and affected consumers are recorded in the registry;
- provider prompt prefixes, extracted old/new preference values, and upload
  filenames/user IDs can enter untouched current logs; the Step 03 hosted
  identity, Auth0, user, Prisma, JWT, and MCP-auth paths use fixed diagnostics,
  while Steps 06, 08, and 09 still own centralized value-aware redaction before
  the remaining paths become local-product surfaces;
- audit snapshots contain values, while sensitivity masking is derived from the
  live catalog; and
- the authenticated web debug route renders a complete bearer token.

These facts motivate later replacements and removals. They are not claims that
unsafe behavior must be preserved.

Step 03's identity boundary stores the exact provider, canonical issuer, and
subject as ongoing authentication authority. Auth0 remains only the current
JWT/JWKS claim adapter, so another verified provider can feed the same resolver.
New principals use a unique non-routable `.invalid` compatibility email when no
verified email exists, and account email is deliberately non-unique. The Step 03
migration is a fresh-data transition: it locks the identity tables, deletes all
user-owned data, and installs the required provider-neutral keys atomically.

## Package Scope

- `apps/backend` and `apps/web` are the current hosted product composition.
- `apps/local-orchestrator` is temporary developer tooling, not installed
  product scope.
- `examples/eval` is deterministic developer/evaluation tooling; live provider
  variants are opt-in and never a migration gate dependency.
- `examples/eval-harbor` is research tooling. Its static checks are deterministic;
  live Harbor/provider runs are not product gates.

## Local Migration Baseline Gate

`pnpm migration:gate` remains a supported full local diagnostic and scoped
qualification command. Its twelve-phase manifest, six supported compositions,
command allowlist, source copying, verified-base comparison, resource ownership,
cleanup and integrity checks are unchanged. Program closure did not remove
hosted/reference surfaces. The [validation policy](../useful/AGENT_WORKFLOW.md#default-and-exceptions)
selects when the full local command adds necessary evidence; it is not the routine
PR execution strategy.

### CI Qualification Profiles

Main uses one [Product CI workflow](../../.github/workflows/local-migration-baseline.yml).
The historical `local-migration-baseline` job name is the final verdict. The
[standard workflow](../../.github/workflows/ci.yml) now serves only
`hosted-v1-maintenance`; it no longer repeats main's suites.

Draft pull requests run a `draft-linux-preview` on open, reopen and new
commits. A preview never supplies the final
verdict. Marking a PR ready for review starts a fresh Product CI run against
the current test merge, including every selected Linux check. Subsequent
commits to a ready PR follow the same rules. [Apple Silicon qualification](#mac-capacity-and-releases)
runs separately on tag pushes and manual dispatches only.
Changing the draft state does not change the evidence from an earlier run.

Every main PR and push runs the public-contract checker against a verified base,
Markdown/overview checks, actual maintained-document consumers and the gate's
mechanism tests. The [contract test list](../../scripts/local-migration/ci-contract-tests.sh)
and [private cache setup](../../scripts/local-migration/ci-private-caches.sh) for
packaging and restart live in scripts. Changes to these scripts select all Linux jobs.

Independent jobs run affected suites once:

| Job | Evidence and selection |
| --- | --- |
| Backend | Generate Prisma and build on Linux, then run unit tests. [Run the full local model and MCP suites together](../../scripts/local-migration/ci-backend-pair.mjs) in separate process groups and temporary directories. Each retains its own five-minute deadline and two-file limit. Both must finish successfully before the complete local browser suite runs. |
| SQLite | Always selected alongside Backend. Three Linux jobs independently generate Prisma and build the backend. All three partition the same `test:local-database:tests-only` Jest discovery. The [suite runner](../../scripts/local-migration/ci-sqlite-suites.mjs) in the HCP job runs write HTTP and durable writes concurrently in separate serial Jest processes. Read starts when durable writes finish. MCP runs after read and write HTTP both settle. Another runs governance HTTP and source alongside the complete portable desktop suite with up to two desktop files at once. The [runner](../../scripts/local-migration/ci-governance.mjs) uses separate temporary directories and deadlines and requires both commands to pass. The third job runs top-level bootstrap and backup serially, then HCP OAuth in a fresh Jest process. A parallel process runs every remaining SQLite suite serially, including new files. None receives a hosted database/admin environment or PostgreSQL service. |
| PostgreSQL | Backend and evaluation inputs select both Linux jobs. Each prepares a separate migrated PostgreSQL fixture. One runs the full local identity repository suite with its direct TLS, deployment and recovery fixtures. The other runs every remaining integration suite, including new files, seed typechecking, hosted end-to-end tests and both deterministic stored-state I-9 scenarios with explicit `NODE_ENV=test` for the plain Node eval harness. Both partitions use serial Jest integration discovery. These are real database tests, not live model evaluations. |
| Web | Four Linux jobs start Prisma generation and the web prebuild (toolchain check and GraphQL generation) together after the frozen install. Both must succeed before the two production builds start. Next uses the remainder of the five-minute web budget after prebuild. Disposable hosted Linux web builds enable memory-only Webpack caching and keep parallel compilation, file tracing and standalone output. Pinned Chromium installation waits for the frozen install, verified font restore or fallback, and mirror selection. [Three jobs](../../scripts/local-migration/ci-frontend-overlap.mjs) can start backend-only browsers once the backend and validated Chromium are ready. One starts OAuth, then Activity after the web build. The next available slots take permissions and then client names. Another starts HCP source, then MCP grants and two serial historical demo workers after the web build. The first free web slot runs the contributor temporary-access journey and the next free slot takes all five uncertain refresh cases. Historical workers share one deadline and exclude home and recovery. The dashboard job runs historical recovery alone, then historical home at nice level 10 alongside two web workers. The workers take the demo dashboard, launch and contributor profile switch before session. Dashboard and uncertain refresh files report CPU pressure per case. The remaining job starts three contributor journeys and runs AI, client history and other files after the web build. The second slot starts the contributor boundary checks during compilation when possible. If Next finishes first, the second slot starts the remaining tests and the next free worker takes the boundary checks. The four saved snapshot cases run serially with separate fixtures. The job checks generated-client determinism against the tracked SDL hash captured before generation. [Concurrent commands](../../scripts/local-migration/ci-frontend-pair.mjs) use separate temporary roots and process groups. Each job allows ten minutes for web tests. The two jobs with historical demos each allow five minutes for those commands, including recovery on the dashboard job. Every build, installation and test command must succeed. Web steps report file durations, worker idle time, browser startup, contributor server launches, compilation and restarts, historical fixture timings and CPU pressure by phase. Build logs stay in runner temp. |
| Packaging | Supported standalone sealed-package smoke, including relocated production dependency closure, all six compositions, retained state, process ownership, cleanup and caller integrity. Product/runtime changes still select it because changed imports can affect deployed closure. |
| Desktop | The Mac job uses a frozen install of the workspace root, backend, desktop and their transitive dependencies. Linux keeps the full workspace install. After Prisma generation, [build the backend and native guardian and shell concurrently](../../scripts/local-migration/ci-build-desktop.mjs) on Apple Silicon macOS. Both must pass before the [native runner](../../apps/desktop/test/run-native.mjs) starts four concurrent groups of serial headless fixtures. The default group uses ports 3210–3213 and includes new files. Six suites use the maintenance fixture on ports 3220, 3221 and 3223. The third group uses no guardian ports. The fourth runs publication faults, model processes, setup recovery and sleep clocks, using ports 3230, 3231 and 3233 for its guardians. Tag and manual qualification runs include every native group. |
| Source restart | Complete existing source restart smoke for hosted boot/composition/config/catalog/MCP/authentication and web auth/middleware/support-route changes. It adds hosted OAuth/MCP response and Auth0 redirect/discovery assertions beyond the staged package's probes. Unrelated runtime edits no longer run this additional matrix/rebuild. |
| Developer tools | Eval fixture verification, orchestrator tests/lint/build and Harbor static checks are selected and reported independently on one runner. The Node checks share one frozen install. Harbor alone needs only Python. |

[The fixed selector](../../scripts/local-migration/ci-validation-policy.mjs) owns
the exact mapping. Shared dependencies and toolchains, workflows, gate and
installation scripts, HCP helpers, frozen evidence, unknown inputs and
uncertain comparisons select all Linux jobs. Evaluation inputs also select backend tests because model and package
closure fixtures consume them. The I-9 PDF additionally selects both smokes;
Maya corpus validation reports select Harbor. Direct source-smoke contract/SDL
and model fixtures select restart. Edits confined to web `test/*.test.mjs`
entrypoints run the complete web suite without the unrelated packaged smoke.
Policy v16 computes the union of affected consumers before applying
`CI_MAC_SCHEDULE=release-only`. Selection and aggregation bind that decision
to the event, exact checkout and draft status. Desktop changes retain all
applicable Linux checks, including portable desktop tests. Routine PRs and
pushes to `main` must report the native job as skipped. A failed selection
or unexpected job outcome still fails the aggregate.

Each job checks out the same immutable `github.sha` and owns separate runner
resources. Node jobs use pinned Node 24.21.0; jobs using packages select pnpm
10.25.0 and frozen dependencies. Harbor uses Python 3.12. No
build outputs move between jobs. PostgreSQL URLs are synthetic loopback fixtures
and scoped to the jobs/steps needing them. The PostgreSQL services probe TCP on
127.0.0.1 every two seconds with the configured role and database. This waits for
the final server even if the bootstrap Unix socket is available earlier. The
five-second probe timeout and 50-second retry window remain in place.

Browser/client fixtures retain pinned
Chromium/private Node; smoke jobs retain private caches, offline Corepack and
Prisma engine prerequisites. macOS and Linux remain distinct evidence.

The four web jobs, all three SQLite jobs, Desktop and Packaging fetch the
tested commit at depth one. They read the current tree, including the tracked SDL at HEAD. Selection, the
independent aggregate, contract comparisons and all other jobs retain full Git history.

Native suites with identical driver inputs can [compile once per suite](../../apps/desktop/test/fixtures/suite-driver.mjs).
Each case runs a separate executable copy in its private fixture. Different
compiler inputs still require separate builds.

The HCP and persistence jobs each give every Jest process a private
temporary directory and share one ten-minute deadline within that job.
A failing group still lets the others run within the deadline. Every
group must pass. The [HCP runner](../../apps/backend/test/local-database/hcp-experiment/qualify-boundary.ts)
starts two serial groups of three MCP files under one 180-second deadline.
Each file runs in a fresh process. The separate HTTP and MCP runs of the
read and recovery cases exercise both transports.

The [Jest reporter](../../scripts/local-migration/ci-hcp-timings.cjs) adds
`hcp-timing: suite` records. `hcp-timing: file` measures the child files,
including process startup and exit. The HCP and persistence jobs also
report a recognized CPU model or `unknown`. Each `hcp-pressure` sample
covers one full HCP Jest command, including launch and shutdown. Linux host
CPU pressure and cgroup throttling can overlap and include other work.
Missing or reset counters appear as a dash. All timings are optional.

The governance job reports elapsed milliseconds per command and per paired
HCP child suite. Each pair still settles before the next starts, including
failures. Timing records contain only fixed suite names and durations.

When all Linux suites are selected, `tooling` waits for contracts to finish
so longer suites can get a runner first. A contract failure still allows the
tooling checks to run. On narrower changes, `tooling-selective` starts after
selection if any tooling check applies. A selection failure schedules all
three immediately and still fails the verdict. Each suite has its own step
and deadline. Failure of one suite does not suppress the others.

The dashboard and browser jobs use fresh private pnpm stores, as does the
web build on PRs. All four jobs still restore verified font archives. The
demo job and the web build on pushes to main restore a dedicated pnpm
download store keyed by platform, toolchain, lockfile, workspace and cache
configuration. Only the web build on a push to main can publish it, after
a successful frozen install, builds and browser setup. The
[cache helper](../../scripts/local-migration/ci-web-store.mjs) clears pnpm's
file verification timestamps before publication. Restore reads the indexes
without rewriting them and discards partial matches, unusable stores and
indexes with cached timestamps. Every install rechecks file integrity. Strict package checks
stay enabled and cached build side effects are disabled. The cache excludes
installed modules and build outputs. Packaging and restart use separate stores. Every web job still performs the frozen install and builds
both applications. See [browser setup](../useful/LOCAL_UI.md#automated-and-human-validation)
for process prestart, scheduling and timing details.

The six Product CI jobs that install Chromium can reuse downloaded Ubuntu font
archives, including X font encodings, Cyrillic and scalable fonts. The
hosted Ubuntu runners skip APT translation catalogs and still refresh signed
package indexes. Verification runs alongside the frozen workspace install. Each runner
checks the package name, version, architecture, size and
SHA-256 against its APT index before copying the archive into APT's cache.
The optional APT index lookup gets ten seconds during restore alongside
dependency installation and two seconds during save. A timeout, missing file
or invalid archive falls back to normal installation. An older cache key on
the same runner image can supply downloads subject to the same checks.

A [read-only warm-up](../../scripts/local-migration/ci-warm-dpkg.mjs) runs
alongside these installs on hosted Linux runners. It reads up to 16 MiB from
at most 4,096 regular, root-owned dpkg file lists at low priority without
elevation. A four-second timeout or an unavailable list leaves installation
unchanged. No package checks depend on its output.

During dependency setup a [bounded probe](../../scripts/local-migration/ci-apt-mirrors.mjs)
compares the updates index from the runner's regional and Ubuntu archive
mirrors. If the regional probe takes at least 500 ms and trails by more
than 200 ms without a decisive ratio, compare the first 192 KiB of both
package indexes within the same three-second deadline. Only equal ranges
with matching content and total index size count. Only a clear win can swap
priorities on a recognized hosted runner. All original mirrors remain
available. Unrecognized configuration or an inconclusive probe leaves APT
unchanged. Once setup finishes, the
pinned Playwright CLI installs system dependencies and downloads
browser binaries concurrently. The [download helper](../../scripts/local-migration/ci-install-chromium.mjs)
first asks the pinned CLI to fetch FFmpeg with a five-second socket idle
timeout. This limit applies only to that prefetch. If it exits unsuccessfully,
the helper sets aside any partial FFmpeg directory before retrying through
the normal Chromium installation. Cancellation or termination stops the
operation. The normal download always runs with the original settings.
Only downloads defer host validation. Both the normal download and system
dependencies must succeed before the final install with host validation enabled.
Each job requires fresh validation markers for the pinned Chromium revision
in a new private directory. Web jobs also require the headless shell. The
real browser tests still run. All four frontend jobs run the Chromium installer
at nice level 10 and the backend build at nice level 5 to yield CPU to Next.
OAuth and Activity keep their usual priority.
Packaging and restart seed Corepack and Prisma
first. Packaging installs Chromium from the checkout alongside the isolated
backend and web builds, after the caller snapshot and before the built source
snapshot. Hosted Ubuntu packaging runs the installer at nice level 10.
The direct packaging job also runs the shorter backend build at nice level 5
so the web build has first access to contested CPU time. Both builds and
the installer must finish successfully before the source snapshot.
Restart starts the installer alongside disposable workspace preparation.
Compilation can start while installation finishes. The first hosted probe
waits for the installer’s private completion marker and verifies the executable
path and pinned version. The installer receives no database credentials.
Failure cancels the peer and both settle before cleanup. Local smokes still
require an already installed browser.

The optional `chromium-install` line reports dependency, download, validation
and total milliseconds. The first two overlap. Download time includes the
FFmpeg prefetch. Each `chromium-artifact` line names a pinned download,
counts observed attempts and retries, and totals milliseconds from the
CLI’s download announcements to completion, retry or command exit. The
time excludes work on other artifacts. An incomplete sample means no
matching completion was observed. Compare total elapsed time across runners. The mirror and font summaries include probe durations and
metadata failures. The `chromium-apt` line measures the observed index
refresh and installation separately. The dpkg database read, unpacking,
configuration and trigger intervals are part of installation. Times between
visible phase markers are estimates. Repeated intervals accumulate, and the
last runs through process exit. The trigger breakdown covers libc-bin, man-db,
fontconfig and the combined remainder. Over the complete installer window,
`cpuPressureMs` measures host CPU pressure and `throttledMs` measures throttling
of the current cgroup. These counters can overlap. A dash means unavailable.

The aggregate independently recomputes selection from Git and requires success
from selection, contracts and every selected job. It also verifies the scheduled
tooling job and each individual suite outcome. Unselected jobs and suites
must be skipped. Failure, cancellation, missing results or unexplained skips fail.
The aggregate names failed or cancelled jobs and reports the checkout and base
identities and selection binding. The PR head and actual
test-merge SHA remain distinct; final PR reporting records both. Successful jobs
from an earlier attempt of the same immutable Actions run may be retained by a
failed-job rerun.

Overlapping Product CI runs queue matching SQLite HCP, PostgreSQL,
PostgreSQL identity and restart jobs in four distinct groups. Each uses
[GitHub’s maximum queue](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idconcurrency)
of 100 pending jobs without cancelling an active job. This leaves more room
for long jobs to start. New commits to a PR still supersede its older runs.
Every selected check remains required.

The aggregate [reports job timings](../../scripts/local-migration/ci-mac-queue.mjs)
from the current attempt's metadata. The Mac entry reports `skipped` on
routine Product CI runs. Queue time starts
at job creation, excluding the wait for prerequisites like selection or contracts.
Execution starts at runner assignment. A cancelled job
with no runner or steps reports unassigned time through cancellation. Skips
and missing or retained results yield no timing sample. Timing data has
no effect on the verdict.

The `linux-concurrency` line samples assigned `ubuntu-latest` jobs in this
repository from the first selected Linux job’s creation through the last
completion. It counts other runs and jobs with overlapping execution,
the combined peak and the peak from other runs alone. `at20Seconds`
measures wall time with at least 20 active jobs. `queuedAt20Seconds`
counts the portion when at least one sampled job in this run was also
waiting. This cannot identify the cause of a wait or see other repositories.
The report looks back six hours for earlier starts, reads one page of runs
and samples up to six other runs in parallel. It flags partial data for
truncation, retries or incomplete job reads and reports unavailable on
lookup failure.

The optional [Mac runner trial](../../.github/workflows/mac-runner-trial.yml)
requires a confirmed manual branch dispatch. By default it compares
`macos-15` with `macos-26` on the same commit using the same Apple Silicon
checks and separate queue timings. Both trial jobs compile the app and native
fixtures for the [declared minimum](../../apps/desktop/src/package.mjs) of
macOS 15.1.1 with each runner's own SDK, compiler and runtime. Targeting 26
by default makes the deprecation of `posix_spawn_file_actions_addchdir_np`
a build error under `-Werror`. The trial keeps that flag and does not
qualify a build targeting macOS 26 as its minimum. Selecting the
[billed larger runner](https://docs.github.com/en/actions/concepts/runners/larger-runners)
`macos-15-xlarge` is limited to `main`. Trial results cannot replace the
`macos-15` qualification job.

Routine CI no longer copies the entire checkout/dependencies into an outer gate
workspace for ordinary source/browser tests, transports three qualification
receipts, compares runner-image releases across independent jobs, or repeats
client generation in every lane. Those assertions added little protection for
fresh isolated hosted runners without shared build artifacts. The standalone
package smoke still performs its own isolation, integrity and lifecycle checks;
removing the outer wrapper is not removal of those protections. Optional gate
JSON failure-artifact uploads are also retired from routine CI; direct test
failures remain visible in the failing Actions step. A green result is source CI,
not installed-artifact qualification or a full local gate receipt.

The old fixed `--ci-source`, `--ci-ui` and `--ci-packaging` runner profiles and
receipt validator remain available to their existing code/tests; their receipt
meaning has not changed. They are no longer main's required execution or artifact
transport protocol. Historical receipts stay historical. The local full command
still has its independent outer lifecycle/source/cleanup proof when a scoped
risk calls for it.

Superseded runs of the same PR/workflow are cancelled. Push runs use unique
concurrency groups so GitHub cannot coalesce pending pushes. Cancellation cannot
qualify a candidate; fixture cleanup remains bounded and hosted ephemeral runners
are disposed even if cancellation interrupts cleanup. No personal state or
persistent self-hosted runner is part of these jobs.

### Mac Capacity And Releases

The [Mac native qualification workflow](../../.github/workflows/native-qualification.yml)
treats every tag push except a deletion as a release candidate. It also
accepts a manual dispatch on a selected branch or tag. These are the only
triggers. Each run checks out the event commit and runs the full Apple
Silicon build and headless suite without path filters. The routing tests
compare the runner, timeouts and every step against the native job definition
in Product CI. The workflow has read-only access.

Removing scheduled runs avoids routine failure notifications when GitHub
cannot assign a Mac. A native regression can now go undetected until the
next tag or manual run. Keep [targeted local checks](../useful/AGENT_WORKFLOW.md#default-and-exceptions)
for changes that affect the Mac.

Push the candidate tag **before** publication, or manually run **Mac native
qualification** on the candidate ref before creating a release. Verify that the
run's commit matches the exact release commit and that the `native-qualification`
job completed successfully. Record the SHA and run URL in the release evidence.
If the tag moves or the candidate changes, qualify the new commit. If no tag
run was created, use manual dispatch. A skipped, cancelled or missing job leaves
release qualification pending. Publication is a separate manual decision.
Mac qualification and runner trials cannot substitute for required PR checks.

The read-only [Mac qualification report](../../.github/workflows/mac-qualification-report.yml)
runs on Linux after an unsuccessful tag or manual attempt. It uses pinned
actions and trusted default-branch code. A capacity notice requires a
cancelled job with no runner or steps and both GitHub acquisition and
capacity annotations. A failure after assignment with recorded steps produces
an error. Incomplete evidence produces a warning. The report links to the
source attempt and cannot retry the job or change its result. GitHub may
still email workflow results according to personal notification preferences.

### Nonruntime CI Selection

Policy v3 permits maintained Markdown additions, deletions, renames and content
changes to use only the always-running contracts/documentation job. Maintained
prose is the named root documentation and `.md` files under `docs/IMPORTANT`,
`docs/current`, `docs/useful` and `docs/plans`. Regular non-executable files and
bounded ASCII paths are required; the original exact-file content exemptions
retain their regular/executable modes. Type/permission changes and unusual names
conservatively run all jobs. Both endpoints of a rename are classified with rename
detection disabled. Frozen evidence, registry/config files and evaluation prompts
are not prose exemptions.

All paths still trigger the workflow. Selection requires a clean full-history
checkout matching the event. PRs compare both branch changes from their unique
merge base and the actual tested merge from the event base. Advanced or ambiguous
bases select all jobs. Pushes require the verified ancestor `before` and actual
`after`. Unsupported events, unavailable/shallow history, malformed or incomplete
Git output and failed commands fail selection and the final verdict. A failed
selector does not authorize skipping expensive jobs.

Actual document consumers remain mandatory: the backend runtime-composition
suite, web runtime-config suite, orchestrator operator-doc suite, public-contract
checker and strict Markdown links. The old repository-wide README-basename
inventory heuristic and tests pinning exact retired workflow layout/budget/receipt
transport strings were removed. They produced maintenance work without reliably
finding new document readers. New prose readers still require adding their real
check to the contracts job or excluding their input from prose routing. Test the
behavior and dependencies rather than preserving obsolete topology assertions.

Nonruntime success does not attest a runtime run on this candidate or transfer
another candidate's qualification. Release/pilot claims still require applicable
platform, source and actual-artifact evidence. No branch-protection, repository
admin setting, hosted adapter, supported product surface or human safety approval
is changed by this CI policy.

The Step 03 restart and sealed-package evidence starts the compiled local
preview twice around a credential rotation, preserves one principal and its
provider bindings, exercises both clean recovery entrypoints, proves fixed
SIGTERM/SIGINT exits and zero listeners, and leaves the canonical state bytes
unchanged across each preview run. The packaged run uses the relocated sealed
backend with a hostile working directory and environment; its journal owns and
cleans the exact TLS database fixture, private state root, and child processes.

The repository toolchain contract is exact Node.js 24.21.0 and pnpm 10.25.0.
The tracked `.nvmrc`, strict root engine/package-manager metadata, standard and
dedicated workflows, and both backend Docker stages select that pair. Install,
each package build, direct and package-script LMBG entry, and Docker build
evidence run `scripts/check-toolchain.mjs`; unsupported Node majors, other Node
24 patches, and other pnpm versions fail with one remediation message. The
direct LMBG check runs before diagnostic directories, disposable workspaces,
Corepack clones, databases, containers, or other owned resources are acquired.
The unreferenced root `Dockerfile.dev` was removed instead of retaining its
stale Node 20/npm path; supported backend container builds use
`apps/backend/Dockerfile`.

The checked contributor and gate path currently covers macOS and Linux only.
The implemented Step 02E staged-artifact smoke uses platform-specific listener
evidence: exact owned-PID/port native socket-table rows prove the bind tuple on
macOS, while exhaustive nonloopback interface connection probes on Linux prove
only runner-local negative reachability and are not authoritative bind-address
evidence. Neither observes arbitrary outbound sockets or provides an offline or
zero-egress guarantee.
Earlier 2026-09-17 pre-correction runs passed the direct packaged-composition
smoke on macOS arm64 with Node 24.21.0 and pnpm 10.25.0. They recorded exact
owned-PID/port `/usr/sbin/lsof` loopback rows for both staged generations and
verified the sealed target-native stage, source inputs, Corepack copy, generated
outputs, and caller-owned paths remained within their declared integrity
contracts. Those runs are historical rather than final-tree acceptance evidence
after the subsequent review-finding corrections. On 2026-09-18 the corrected
final tree passed the direct macOS arm64 smoke in 167.223 seconds with manifest
`4b72d2f23dbc3dc41ffc7d023f9254acfbc1bb6201a53c6726e6ae940d5ff871` and stage
`05ba11662cbae3c72a72898f1c2abd3833998ba045518ea9000f2d82bf47c5b1`.
Linux staged-artifact evidence from the dedicated remote workflow remains
pending; no unrun target is promoted.
Windows remains analysis-only because the credential-free version probe
deliberately uses no shell and therefore does not execute the `.cmd` pnpm shims
commonly installed by Corepack/npm; no Windows support claim exists without a
native safe executable-resolution design and full gate evidence.

Vercel is an external build topology, not a repository-controlled exact-version
selector. It exposes a Node major selection and may roll minor/patch releases,
so it cannot durably select Node 24.21.0. [LM-014](LOCAL_MIGRATION_CLOSEOUT.md#referenced-decision-ids) therefore excludes Vercel
preview builds from the supported local-first `main` product and its required
merge evidence. The external Vercel project uses `Only build production`: a
local-first push may create a canceled preview deployment record or
informational status, but the ignored-build check must cancel it before the
configured application build proceeds. The canceled record still consumes a
deployment and concurrent-build slot; that cost is accepted because hosted
deployments are infrequent. On 2026-09-16, PR 02B head
`e84e39867797801c2ab8cbfe1547ebb4d34c1a1f` received a successful Vercel status
labeled `Canceled by Ignored Build Step`; separate repository inspection found
no rulesets and no `main` branch protection that required Vercel. Production
was last operator-confirmed on `hosted-v1-maintenance`; follow the
[branch policy](../useful/HOSTED_DEVELOPMENT.md#branch-and-deployment-ownership)
and reverify that external topology before a
branch-role change. GitHub Actions provides the required exact Node and pnpm
final-head evidence; an informational Vercel status cannot replace it. No
repository `vercel.json` branch allowlist is added for this infrequent hosted
deployment topology. The checker is not bypassed or silently loosened.

The local aggregate runner requires Python 3.12 and PostgreSQL 15. A run
requires installed frozen dependencies, an offline Corepack cache containing
pnpm 10.25.0, and full Git history containing the selected base SHA. Supply a
safe loopback or local Unix-socket administration connection through
`MIGRATION_TEST_ADMIN_URL`. If it is absent, the runner may start only an
already cached `postgres:15-alpine` image with `--pull=never` and a
loopback-published random port. It never downloads packages, images, datasets,
or model assets.

The runner validates the merge base and caller whitespace, then copies tracked
and nonignored inputs into a private disposable workspace with its own Git
repository. Ignored untracked environment files and credentials are not copied; tracked inputs remain included even if ignore rules now match them. Installed
dependency trees and the Corepack cache are cloned into private workspace-owned
copies, using copy-on-write file cloning when the filesystem supports it, and
no installer runs. Generators and build tools therefore have no write path
through shared dependency trees. All generation, build, database, and process
activity stays in the disposable workspace. Before preparation, the gate writes
a private external recovery record and then a nonce-bearing internal
`.git/lmbg-workspace-owner.json` marker. Cleanup requires both mode-`0600`
regular JSON records to agree on their exact canonical paths, nonce, device,
and inode, so immediate directory inode reuse cannot make a replacement
workspace look owned. The 12 fail-fast phases cover the contract checker,
documentation, backend
generation/typecheck/production-build/unit, isolated-database integration/e2e, developer
orchestrator, deterministic eval verification and scenarios, web production
build, Harbor static checks, hosted restart smoke, staged packaged-composition
smoke, and final generated-output/caller integrity.

Full and smoke-only summaries include `source.headSha` (the actual caller Git HEAD), `source.dirty` (observed porcelain status), and `source.copiedInputsSha256`. The digest hashes the exact deduplicated sorted copied input list from the destination before Git setup, dependencies or builds: versioned records bind relative path, file kind, regular-file permission bits and content SHA-256, or literal symlink target. Random ownership markers, Git home, absolute paths and timestamps are excluded by input-list membership. A disposable synthetic commit is never reported as caller HEAD. Caller HEAD/status are rechecked around copying; these observations do not promise an atomic working-tree snapshot. The digest identifies the inputs actually copied, including tracked-but-ignored files. Unknown pre-capture fields are `null`, and known fields survive failed preparation and finalization.

When external summary export is configured (`MIGRATION_GATE_CI_SUMMARY_PATH` or `RUNNER_TEMP`), both modes persist nonterminal external evidence before removing owned diagnostics and publish `passed` only after cleanup. Summary `callerIntegrity` retains its narrower meaning: selected generated Prisma, GraphQL SDL and web-generated paths are unchanged in the caller; it does not certify every source file or Git state. Final review evidence separately binds a frozen clean candidate and the actual CI checkout.

Run the production-process proof independently with:

```sh
pnpm migration:smoke:restart
```

The Hosted Baseline Clean-Restart Smoke generates Prisma, then starts the
web build using the tracked SDL while the backend branch migrates a random,
server-verified `context_router_<hex>_test` database. That branch seeds the
exact 19-entry catalog twice in sequence and verifies its snapshot before
building the backend. Each app builds once. The builds have
separate homes, caches, temporary directories and logs. Only the backend build
receives the test database URL. A failed build cancels its peer and both settle
before cleanup. Once the backend and browser are ready, the smoke starts
`node dist/main.js` from `apps/backend` twice in sequence against the same
state while Next.js can finish building. An ephemeral loopback HTTPS
OIDC/JWKS server and short-lived signed read-only M2M token exercise the
production GraphQL and MCP verifiers without Auth0 or model-provider egress.
After both branches finish, the built Next.js server is started on loopback
and its unauthenticated chat and debug-token envelopes plus login redirect/OIDC
discovery are probed. Each backend generation checks health, public and guarded
GraphQL behavior, the full authenticated catalog, exact OAuth/DCR metadata,
headers and success/error variants, MCP initialization/descriptors/resource
SDL/read tool envelope, loopback-only reachability, and stable catalog/principal
identity through restart.

The local UI and SQLite database suites run in sequence alongside a second
group that runs identity, model and MCP in order. Each suite keeps its own
home, temporary directory and state. The smoke serializes lifecycle journal
updates and waits for both groups to settle before parent cleanup.

The standalone command reports optional `restart-timing` records with a fixed
phase name, elapsed milliseconds and available CPU pressure and throttling
deltas. The optional `restart-next` record breaks down the production build,
including trace collection and time spent waiting for it when available.
The workspace interval includes the
dependency clone. The smoke interval includes database setup, builds, probes
and runtime cleanup. Compare each interval independently because some overlap.
Only recognized numeric timing records from child output are forwarded.

Run the target-native staged-artifact proof independently with:

```sh
pnpm migration:smoke:packaging
```

The Step 02 Packaged Composition Smoke builds in an owned disposable workspace,
stages an offline production-only backend closure and Next standalone output,
seals both read-only, and launches both generations from a hostile
non-repository working directory with private mutable roots. It seeds the exact
catalog before each generation, exercises the hosted health, GraphQL, MCP,
OAuth protected-resource metadata, CORS, and web-support behavior through a
stable loopback proxy, and proves target-native package resolution,
stage/source/caller integrity, platform-appropriate loopback isolation, bounded
shutdown, and no live owned descendants. The backend deploy environment forces
`npm_config_package_import_method=copy`, and the smoke rejects regular-file
inodes shared between its private pnpm store and staged payload before sealing.
A worker scans every staged inode and compares possible hardlinks against
both the mutable source and the store without descending through symlinks.
Packaging captures and verifies the caller's paths in two independent slots,
retaining input order and each directory's original digest format. In direct
packaging, each slot can use two workers for the root `node_modules/.pnpm`
or the pnpm store's `files` directory. They check ancestor identities, claim
entries from a fresh listing and restore sorted depth-first order, including
all siblings such as the store index. Small and linked layouts use the normal
walk. Errors stop new reads and all active workers settle before cleanup.
The disposable workspace copies up to four regular dependency files at once
across all roots. Standalone packaging and restart drain the normal file queue before
splitting the root pnpm virtual store across four workers. Each worker claims
one top-level entry at a time using a shared atomic cursor over the same
directory listing. The copy and link rules apply to every entry. The aggregate
gate supplies its existing private clone. Failure or cancellation drains
outstanding copies before cleanup.

Hosted Linux packaging and restart jobs can each use a private, executable,
nodev/nosuid tmpfs for the disposable source clone, dependencies and build
outputs. Packaging also uses it for the Corepack copy, deployments and sealed stage.
It requires 12 GiB of available memory after applicable cgroup limits and caps
the mount at 6 GiB and 600,000 inodes. Insufficient capacity or a failed mount
selects the existing disk path before the smoke. A failure during the smoke
still fails the job. Runtime state, PostgreSQL and diagnostics stay on disk.
Packaging journals the additional root and checks ownership and browser cleanup
before removal. Restart retains its workspace ownership checks and external
marker. The shell unmounts only the original empty mount.
Local and aggregate runs retain the disk workspace.

Source snapshots and rechecks distribute the top-level entries of the root
pnpm virtual store across three workers. The first also reads the rest of the
source tree. Each pass reads all file bytes and literal link targets again,
checks store ancestry and restores the original sorted depth-first order before
hashing. Small stores and non-directory layouts use the single-worker walk.

Packaging runs Prisma generation alongside the web prebuild, which checks
the toolchain and generates the GraphQL client from the tracked SDL.
Both must pass before Nest and Next build concurrently. Each branch uses
separate outputs, homes, caches, temporary files and logs. Packaging runs
the pinned Next entry point directly so prebuild runs exactly once. The
two web steps share the original ten-minute budget and contribute two
intervals to the `web-build` total. Next compiles server and edge code concurrently and
runs server file tracing alongside the rest of the build.
The [web build entry point](../../scripts/local-migration/build-next.mjs)
runs the Next CLI with a process-local fix for 15.5.7. It waits for the
parallel tracing worker to exit on success and failure and records separate
spans for collection and the final wait. The fix matches
only the pinned compiler file, leaves installed packages and deployment
metadata unchanged, and requires review if the compiler changes.
The generated `.next/package.json` can be absent from the two server
trace lists. Packaging requires a regular CommonJS marker in both the standalone
app and local UI before sealing. The web build receives no database URL. Failure
cancels the other build, and both commands settle before the source snapshot,
deployment or cleanup. After the source snapshot, the two production pnpm
deployments run concurrently with separate destinations, homes, caches,
temporary directories and logs. Both retain offline copy mode. A third
task copies the independent Next standalone, static and optional public
files into `stage/web`. All three settle before copying the local UI
deployment, auditing hardlinks or sealing. Failure cancels the other tasks
and cleanup waits for any in-flight copy to finish.
During cleanup a worker checks the root identity and prepares only directories
for removal. The coordinator checks the root again before asynchronous removal.
The seal worker validates the full stage before changing permissions and
inventories it afterward. Both passes use the parallel traversal described
below, with fresh listings and independent work queues. Each excludes the
stage root row. After writing the manifest atomically the worker uses the
independent reference traversal to compute the final digest including the root.
Each recheck reads the entire stage again while independently parsing, hashing
and comparing the manifest. For a frozen seal owned by the runner, the
comparison checks the fresh bytes against the exact indented JSON and
trailing newline reconstructed from the expected object. External or
mutable expectations still use parsed content comparison. The seal uses up to three scanners. On hosts with
at least four available CPUs, rechecks with all three payloads and a shared
store delegate web to a fourth scanner. The coordinator retains the root,
manifest and other entries. Otherwise it also walks web. The scanners share
one root listing, read regular files synchronously and validate links against
the whole stage. The worker traversal handles directories and links synchronously.
Rechecks validate the canonical POSIX root once and append single entry
names to those paths. Other inputs retain normal path joining. Each recheck
worker reuses a private buffer for files up to 64 KiB and allocates another
on demand for files over 64 KiB through 4 MiB. It checks EOF at the observed
size and hashes the bytes before the next read. Files over 4 MiB still get
separate buffers. No listing, content or hash
carries over between checks. Sealing and the reference walk retain their
independent readers. Each walks its assigned payload first, including its own
pnpm store directory and parents. All scanners then claim entries from fresh
backend and local UI store listings, each with an independent atomic cursor.
They check ancestor identities before the fixed walk, immediately
before claiming entries and after scanning. Smaller stores and other layouts
use the normal traversal. For each recheck the smoke runner starts the
coordinator and delegated scanners together. Each delegated scanner appends fields
directly during traversal and transfers one flat UTF-8 JSON buffer. Each record contains the path
and mode followed by null for directories, the target for links, or the size
and SHA-256 for files. Once the scanners exit successfully, the runner transfers
those buffers to the coordinator. It restores the original field names and
order, sorts all entries by path and hashes the same inventory format as
the reference. Both checks settle
and all workers exit before cleanup.

The optional `packaging-smoke: seal` record separates initial validation,
permission changes, inventory collection, manifest publication and hashing,
and the final reference digest. Milliseconds exclude worker startup and exit.

The optional `packaging-smoke: filesystem` record reports clone workers,
logical file and byte counts, files per second and private root removal time.
Stage rates count each payload file once per verification, excluding the
separately checked manifest. Clone counts are zero when the gate has already
prepared the workspace. Copy-on-write can avoid physical writes. These rates
measure logical work and do not determine the verdict. Concurrent operation
times overlap, so use milestone differences for elapsed time.

Each optional `packaging-smoke: probe=` line reports a fixed local probe
name and four durations. Startup runs through command activation or service
readiness. Execution runs until a one-shot command returns or the smoke
requests shutdown. Shutdown covers process exit checks and work before
verification. Verification measures the existing stage recheck. Browser
probes finish after cleanup and have no separate stage check. The parent
server clock pauses for nested browser and revocation probes. Standalone
identity and model rechecks have their own labels. These records omit
unfinished probes and exclude setup outside the probes. They never determine
the verdict.

Each UI generation launches a fresh Chromium profile alongside server startup.
Navigation waits for the server and MCP checks. Browser probe startup measures
only the remaining wait for the connection. Optional `packaging-smoke: detail=`
records separate Chromium launch, CDP connection and that wait from Next
preparation, backend loading, store wait and UI initialization. Model details
time application startup, readiness and each synthetic request. PDF worker
lifetime falls inside the document request. In parallel, the copied parser
must parse successfully and drain before worker removal and the negative
control. Both branches settle before cleanup. These times overlap and should
not be added to the probe totals.

The optional `packaging-smoke: workers` record contains cumulative milliseconds
per slot. The backend, local UI, web and root scans time traversal and file
hashing across all rechecks. When web is not delegated its time is included
in `stageRootMs`. Older records included root work in `stageWebMs`. The four dependency copies, two caller slots and hardlink
audit include scheduling and worker shutdown. Unused slots report zero.
These fixed numeric fields exclude paths and never affect success.

The optional `packaging-smoke: verify` record totals regular file reads,
SHA-256 file row creation, global sorting, worker message delivery and the
final JSON serialization and digest across rechecks. `transferMs` measures
delivery from each scanner to the smoke runner after encoding. Older records
measured delivery directly to the coordinator, including any wait for its scan.

The optional `packaging-smoke: reads` record breaks down file counts, bytes
and read milliseconds by those three size ranges (`small`, `medium`, `large`).
It counts repeated reads, including the manifest, across the verification
workers. Their read times overlap and exclude hashing.

The optional `packaging-smoke: file-io` record totals scanner time in
`lstat`, open, synchronous read (including EOF checks) and close calls.
Buffered reads time the complete read loop between open and close. For
lengths through 4096 bytes, each scanner can reuse a view of its scratch
buffer only after reading fresh bytes and checking EOF. Every file still
gets a new digest on each verification.

The optional `packaging-smoke: overhead` record counts buffered I/O clock
calls, calls avoided relative to timing each operation separately, and view
reuses. `estimatedClockUs` estimates the cost of the remaining buffered I/O
clock calls using the fastest of three 1024-call calibration batches per
verification. It excludes streamed reads, allocation and other instrumentation.
No estimate is subtracted from measured durations.

The optional `packaging-smoke: manifest` record totals independent manifest
read, parse, hash and comparison times. File I/O and manifest times are
cumulative milliseconds across rechecks. The intervals overlap other
measurements. These diagnostics exclude file names and never determine success.

Each recheck starts the manifest and full tree checks together and waits for
both to settle. The optional `packaging-smoke: verify-wait` record totals the
time after the first check settles. `treeWaitMs` counts time waiting for the
tree when the manifest finishes first. `manifestWaitMs` counts the reverse.
These times are already included in `stage-verify`.

The optional `packaging-smoke: transport` record totals worker launch through
module initialization (`startupMs`), scanner encoding (`encodeMs`), delivery
from the runner to the coordinator (`handoffMs`), coordinator decoding
(`decodeMs`) and encoded bytes (`messageBytes`) across rechecks. Handoff
includes any wait for the coordinator's own scan. Timings overlap across
threads and cannot be summed to get wall time. Every recheck still reads
and hashes the full tree.

The optional `packaging-smoke: cpu-model` record identifies a recognized
processor family and model or reports `unknown`. It omits raw host strings.
The optional `packaging-smoke: cpu` record reports available parallelism,
host CPU utilization in thousandths during the paired builds and repeated
stage checks, and process CPU milliseconds during those checks. Process time
includes the scan threads and can exceed elapsed time. Host load includes
other work on the runner.

On Linux the optional `packaging-smoke: pressure` record measures host CPU
pressure during the paired builds and across the individual verification
windows. `buildPressureMs` and `verifyPressureMs` count milliseconds when
at least one runnable task waited for CPU. Gaps between checks are excluded.
An unavailable or decreasing pressure counter suppresses this record.

On Linux the optional `packaging-smoke: throttle` record reports elapsed
quota periods, throttled periods and throttled microseconds for the process's
cgroup v2 during the same build and verification intervals. Counters include
other work in that group. Missing counters, changes in group membership and
counter resets during a sample omit the record. Zero recorded throttling does
not rule out contention elsewhere on a runner.

On Linux the optional `writes-clone`, `writes-deploy` and `writes-remove`
records measure elapsed time, host CPU utilization in thousandths, process
CPU milliseconds and changes in the kernel's logical write and storage
byte counters. The deploy interval covers both concurrent commands and the standalone copy. Process
CPU excludes child processes. Storage accounting can differ from logical
bytes on tmpfs or copy-on-write filesystems and does not prove durability.
Missing counters or malformed records do not affect the verdict.

The optional `packaging-smoke: next` and `frontend-build: next` records project
numeric durations from the most recent Next build trace. The phases can
overlap. `postStaticMs` measures the gap between static generation finishing
and standalone copying starting. `traceCollectionMs` covers parallel file
tracing through worker shutdown. `traceWaitMs` measures how long the build
waited for that work when it needed the result. Older traces omit both
fields. Additional records separate the following timings in frontend,
packaging and restart builds.

- `webpack` measures compilation and closing each compiler. Closing includes
  pending cache writes and other shutdown work.
- `file-trace` measures the server plugin, file collection and asset creation
  inside Webpack. `entries` counts trace entry points.
- `trace-worker` separates parallel collection before shutdown from the time
  spent ending the worker.
- `trace-cache` counts callbacks avoided during collection. `statHits` and
  `readlinkHits` include the first lookup when the worker's metadata check
  already proved the answer. `packageHits` counts repeated package manifest
  reads served by an existing result or an in-flight read.

Hosted Linux frontend, direct packaging and restart web builds use a
memory-only Webpack cache. The pinned trace worker reuses metadata and
package manifests only during one traversal of the frozen pnpm store.
An exact repeat of a validated path can return immediately from that
callback's own cache. The worker still checks new paths and drops failed
or missing package reads.
For the canonical workspace root, `node_modules` and `.pnpm`, only a verified
nonlink answer is reused. Directory stats still go to Next. Mutable output,
application files, unresolved entries and symlinks bypass reuse. The worker retains the complete trace and standalone output.

Missing, oversized or malformed traces can omit diagnostics without changing
the build outcome.

Both staged Node entrypoints disable global module lookup with
`--no-global-search-paths`. Its exact dependency-materializer allowlist excludes
installers and downloads, while an explicit source census covers every reviewed
direct and imported-helper `runCommand`, `spawn`, and `execFile` callsite and
pins the Git, Node, lsof, OpenSSL, and optional Docker-helper categories. This
remains staged-hosted feasibility evidence, not an installed product, offline,
or zero-egress claim. When the aggregate gate supplies its existing disposable
workspace, the packaging smoke independently reads the bounded non-symlink
ownership records and cross-validates the same canonical path, nonce, device,
inode, regular-file type, and private mode before using that workspace.

Database names, connected peers, and `current_database()` are validated before
destructive operations. Duplicate connection-routing parameters fail before a
PostgreSQL client receives credentials. Generated databases carry an
independent per-run ownership nonce in their comment and fallback containers
carry a separate per-run ownership label; cleanup refuses a known name
conflict, rechecks database identity/marker immediately before `DROP`, and
removes a verified container by immutable ID rather than mutable name.
Timed-out command trees receive bounded SIGTERM then SIGKILL, and nested phase
scripts forward cancellation into their own command groups. Diagnostics are
written mode `0600` only after streaming redaction of URL credentials,
bearer/JWT values, secret assignments, and test canaries. Every owned database,
container, listener, process, secret directory, and private temporary home is
recorded in the aggregate, restart, or linked web-subprobe mode-`0600`
lifecycle journal before or as it is acquired, with an exact recovery
instruction. Journal replacements are private, flushed, and atomically renamed.
Lifecycle serialization validates the schema and preserves control fields such
as resource IDs, types, ownership, status, cleanup state, and timestamps while
redacting only dynamic identity, recovery, and error values; a secret-canary
collision therefore cannot corrupt structural lifecycle evidence. After the
packaged-smoke command settles on either success or failure, the outer gate
independently verifies the diagnostics-directory identity, requires a regular
non-symlink mode-`0600` JSON journal, and rejects any nonterminal resource or
recovery-required state. A successful command additionally requires the exact
fixed resources, both backend generations, web-attempt evidence for both
generations, and exactly one administration source. Incomplete evidence reports
the persisted redacted recovery identities but does not automatically signal a
process named only by journal content.
Before loading the in-process Next build, the web subprobe snapshots the caller
environment, removes every inherited key, installs only its explicit allowlist
and synthetic credentials, and restores the exact snapshot after bounded
Next/listener cleanup.
SIGINT/SIGTERM cancel the active command tree and still run bounded cleanup;
the parent grants the web subprobe more termination grace than the sum of its
listener, Next preparation/closure, and temporary-home cleanup bounds. Failure
diagnostics live in a mode-`0700` directory that is retained and printed with
both primary and cleanup errors; success removes it together with the
disposable workspace and exact generated database/container. No production
database or persisted user state is a gate target.

Step 08 P3 retains the Step 02E cooperative signal-aware design with its internal
budget at T+113. The legacy full CI profile used a 118-minute gate-step timeout as its
hard process-execution fail-safe; it does not claim that arbitrary in-process
code which ignores cancellation can still complete scoped cleanup. Cleanup
never races resource-owning work that has not settled, and any outer-timeout
recovery is limited to exact identities already persisted in private journals.
The packaging phase retains its 180-second termination grace, 120-second cleanup
signal and all child-operation deadlines; aggregate cleanup still gets one lazy
three-minute window. Fixed packaging milestones expose only a finite label and
monotonic elapsed milliseconds through the existing sanitized capture. They locate
completed boundaries in failure tails without replacing lifecycle/success evidence
or enabling live streaming. Unknown labels and reporting errors cannot expose
private input or interrupt cleanup. The
[P3 plan](https://github.com/loyalagents/context-router/blob/7e8f1c5a90084ba6a5623bf48f3c1186fb64422f/docs/plans/active/local-migration/08-local-ui/plan.md#p3-validation-budget-addendum)
records the timeout evidence, affected review and required renewed validation.

On 2026-09-18, the Step 02E correction tree passed all 244 local-migration tests.
The dedicated Linux run had exposed zombie-only process groups that remained
observable to `kill(0)` after every member was non-executable; the correction
now treats only Linux `Z`/`X`/`x` members as quiescent, fails closed on ambiguous
`/proc` evidence, and bounds post-`SIGKILL` settlement. A subsequent Linux
phase-1 run exposed immediate device/inode reuse after a disposable workspace
was deleted and recreated on overlay storage. The gate now writes the external
recovery record first, binds it to a nonce-bearing internal `.git` marker, reads
both through bounded non-symlink regular-file checks, and independently
cross-validates canonical path, nonce, device, and inode before cleanup and in
the packaging consumer. Fresh read-only reviews approved both CI corrections
with no remaining findings. All seven focused Linux cleanup regressions and all
three focused workspace-identity regressions passed in the network-disabled
Node 24 image. The corrected final tree then passed the direct
packaged-composition smoke in 167.223 seconds with manifest
`4b72d2f23dbc3dc41ffc7d023f9254acfbc1bb6201a53c6726e6ae940d5ff871` and stage
`05ba11662cbae3c72a72898f1c2abd3833998ba045518ea9000f2d82bf47c5b1`.
The exact-base 12-phase aggregate gate then passed in 454.088 seconds, including
phase 11 in 180.580 seconds, with merge-base comparison performed and caller
integrity preserved. Final-head standard and dedicated remote workflows are
still required before human landing.

The superseded 128-test, 227.805-second, and remote-green results were collected
at head `493bf49` before independent review found a production-entrypoint
regression; they are not current acceptance evidence. On 2026-09-15, the
remediated focused migration suite passed 133/133 tests and committed
implementation head `b568834` passed all 11 aggregate phases in 231.787 seconds,
including its 35.256-second clean-restart phase, with Node 20.19.5, pnpm 10.25.0,
Python 3.12.8, and PostgreSQL 15.15. It reported
`baseComparison=performed`, preserved caller integrity, and removed its exact
generated databases and fallback container. Two consecutive backend builds and
an independent 76.980-second restart smoke also proved the restored
`dist/main.js` production entrypoint. On 2026-09-16, PR #156's remediated head
`d68dd6c` passed its Node 20/pnpm 9 remote gate and all applicable standard
checks. The path-filtered `eval-harbor-checks` job skipped, while the aggregate
gate's Harbor static phase passed. Required checks on the final documentation
head must remain green at human review.

## Updating A Contract

Run the checker without update flags during ordinary validation:

```sh
node scripts/local-migration/check-contract-baseline.mjs
```

The `--update-derived-fixtures` flag rewrites only the schema-derived GraphQL,
catalog, named-consumer, public-reference census, and outbound-sink census
sections. It never adds semantic boundary classifications or source
fingerprints; those remain explicit review decisions. MCP has a separate
runtime collector:

```sh
cd apps/backend
node -r ts-node/register -r tsconfig-paths/register \
  test/contracts/update-mcp-contract-fixture.ts
```

Fixture updates are review actions, not fixes for a failing compatibility test.
The same change must update its evidence, classification and owner; public
breakage must follow the compatibility policy in
[interface evolution](../useful/INTERFACE_EVOLUTION.md). The
aggregate migration gate compares semantic fixtures to a validated merge base
and fails on unreviewed breaking drift or a manifest shape change without a
version bump.

Every migration-record consumer entry carries both `consumerId` and `path`.
The stable IDs are `fp:<fingerprint-consumer-id>` for curated HTTP/MCP/external
boundaries, `graphql:<path>:<kind>:<operation>:<sorted-root-fields-json>` for
static or dynamic GraphQL documents, and
`ref:<path>:<contract>:<kind>:<reference>` for derived public references. The
checker unions identities from both sides of a transition, verifies the exact
ID-to-path mapping, rejects duplicate evidence IDs, and prints every missing or
path-mismatched identity. Static and declared dynamic GraphQL consumers resolve
root fields through named and inline fragments with cycle-safe traversal, and
the four restart-smoke probes are named members of that census. External-client
buckets/callbacks plus explicit unknown- and known-MCP-client contract
affinities are protected as normalized sets. MCP auth/config rows derive their
GraphQL-schema and catalog affinities from the exact tool/resource visibility
fixture; zero-capability unknown clients remain unaffected by those two
contracts. Adding a declaration is compatible, while deletion or retargeting
requires a versioned exact registry migration record.

HTTP evolution fails closed for new constraints on an existing route except
strictly optional request/multipart field growth; response-domain and accepted
upload MIME changes require review. MCP evolution likewise requires review for
new client/visibility buckets; existing-client capability, target-rule and
redirect changes; OAuth, DCR, and challenge metadata changes; visibility and
tool/resource authority changes; tool task-execution changes; tuple/constant
and other constraining input-schema arrays; and output-schema domain changes.
Proven input widenings such as added `enum`, `type`, or `anyOf` members remain
additive. Existing GraphQL enum, union, and interface possible-type widenings
require review because generated or exhaustive clients can treat those output
domains as closed.

## Explicit Local Model Integration

`local-model-preview` selects the actual SQLite composition with one manually provisioned pinned llama.cpp/Qwen3.5-9B session behind both AI ports. It opens no application listener and owns no inference process. Ordinary no-model previews retain their original denial proof. A separate source/sealed-package smoke verifies two fresh authenticated TLS fixture sessions, actual lazy configured CLI startup, text/structured/PDF calls, unsupported images, fixed credential claims, SQLite worker denial controls and exact owned parser/process cleanup. Deterministic CI uses no model weights or external provider.

See [manual configuration](../useful/LOCAL_MODEL.md) for the qualified Mac, private session requirements, unavailable recovery, limits, accepted email omission and user-accepted cancellation-recovery limitation. A cancelled model operation can permanently disable its session when fresh idle is not verified within five seconds; manual fresh-session recovery is required, with unknown frequency. The native failed qualification remains failed under the explicit H selection exception. Text and qualified PDF processing are local capabilities; local images/OCR and live Harbor comparison remain unsupported/unrun as documented in the [selection](https://github.com/loyalagents/context-router/blob/7e8f1c5a90084ba6a5623bf48f3c1186fb64422f/docs/plans/active/local-migration/06-local-model/selection.md). Public wire fixtures, hosted behavior, grant narrowing, protected definitions and domain validation remain unchanged. Managed assets/processes are implemented; further platform/hardware qualification is owned by the [pilot and backlog](../plans/README.md), not another Step 09 activation.

## Step 07 Local MCP Evolution

`local-mcp` is an additive supported mode under the same twelve gate phases. Direct literal-loopback Streamable HTTP exposes the six registered tools, six mutation operations, schema resource and a local capability resource. The hosted transport remains separate. The reviewed least-privilege visibility transition is recorded as `step07-local-mcp-least-privilege`, including exact fixture fingerprints and the union of 53 affected consumer identities. Unknown external clients receive migration guidance, not an invented claim of live-client verification.

[Local setup](../useful/MCP_LOCAL_SETUP.md) covers explicit v1→v2 upgrade, matching-pair rollback, token generation races and client setup. [Step 07's plan](https://github.com/loyalagents/context-router/blob/7e8f1c5a90084ba6a5623bf48f3c1186fb64422f/docs/plans/active/local-migration/07-local-mcp/plan.md) records minimal dispositions for combined writes, no-op/partial responses, definition restore, audit rollback and narrowing. Scoped user-run Claude Code/Codex CLI acceptance is recorded in the [closeout](LOCAL_MIGRATION_CLOSEOUT.md); cancellation and automatic reconnect limits remain, and Desktop integrations are not qualified.

## Step 08 Local UI Evolution

`local-ui` is an additive custom Next/Nest composition with a separate browser
session, the same principal/SQLite/services/model owner as MCP, and unchanged
native MCP Origin denial. The [runbook](../useful/LOCAL_UI.md) gives build, explicit
upgrade and launch commands. [Consumer guidance](https://github.com/loyalagents/context-router/blob/7e8f1c5a90084ba6a5623bf48f3c1186fb64422f/docs/plans/active/local-migration/08-local-ui/consumers.md)
retains `me`, deprecated `user(id)`, legacy apply and absent/v1 form-fill semantics.
The new reviewed apply, history clear, event-time sensitivity, optional safe AI
failure categories and form-fill v2 are bound to canonical fixtures and exact
consumer evidence. The Step 08 HTTP transition requires independent approval;
a derived-fixture refresh alone is not approval.

Source and relocated smoke reuse the existing common MCP setup/restart/recovery
proof with an explicit UI-only hook. The custom launcher and production web/backend
closure are materialized by one additional exact offline `web deploy --prod`;
immutable `.next` output excludes cache/nested standalone. Hosted standalone proof
remains. Both payloads are sealed and verified. UI mode alone admits exactly two
readiness-matching loopback app listeners; parser/SQLite worker restrictions stay.

Each UI smoke requires two authenticated Chromium generations, browser/MCP
credential separation, a browser write read back through MCP, literal and selected
smart search, confirmed both-stream clear, fresh unlock after restart, CSP and raw
upgrade/CONNECT denial. The gate independently validates nine common lifecycle
records plus two browser records; successful exit alone cannot satisfy it.
A gated Node wrapper owns Chromium in its process group. CDP close is followed by
explicit signal/reap/group absence before profile removal; failed browser cleanup
retains the private root. HTTP/WebSocket page-routing evidence is not OS-wide
browser egress or live model quality evidence. Full final gate, CI and user
acceptance remain required on the final candidate.
