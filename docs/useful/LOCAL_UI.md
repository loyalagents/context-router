# Local Dashboard

- Status: merged in Step 08 PR #167; independent reviews, full local gate and final-head CI passed; user-run acceptance completed with explicit evidence limits
- Read when: starting the dashboard, unlocking a browser, managing local MCP clients or testing local AI
- Source of truth: `apps/web/local-ui.mjs`, `apps/backend/src/bootstrap/local-ui.ts`, `apps/backend/src/local-ui/`, `apps/web/components/local/`
- Last reviewed: 2026-10-04

Use this guide for the existing React dashboard and its local GraphQL session.
For provider-rendered HCP pages use the [synthetic source runbook](HCP_SOURCE.md).
For React work with the HCP provider, start the [contributor app](CONTRIBUTOR_APP.md).

The reused dashboard runs on literal IPv4 loopback with SQLite and one local
principal. Browser and MCP requests enter the same application services and model
admission owner. No Auth0 account, hosted database or hosted inference service is
required. The separately selected hosted application and earlier local commands
remain available. This is a manual production launch, not an installer or desktop app.

## Build And Start Without A Model

Complete [contributor setup](../../README.md#contributor-start), then build
the backend and web app from the same checkout.

```sh
pnpm --filter backend prisma:generate
pnpm --filter backend build
pnpm --filter web build
```

For a fresh synthetic test only, create a private parent and fresh roots:

```sh
export STEP08_ROOT="$(python3 -c 'import os,tempfile; print(os.path.realpath(tempfile.mkdtemp(prefix="context-router-ui-")))')"
export LOCAL_DATABASE_ROOT="$STEP08_ROOT/data"
export LOCAL_IDENTITY_STATE_ROOT="$STEP08_ROOT/identity"
mkdir -m 700 "$STEP08_ROOT/exports"
pnpm --filter backend local-identity initialize
pnpm --filter backend local-mcp upgrade
pnpm --filter web local-ui serve --unlock-dir "$STEP08_ROOT/exports"
```

For existing state, select its same canonical database/identity roots. **Do not
initialize again.** If it is schema v1, first stop every owner, make an offline
matching-pair backup and explicitly upgrade following
[MCP administration](MCP_LOCAL_SETUP.md). Schema v2 is required. The export
directory must already exist, be private `0700`, and be outside both strict roots.

Open [the local dashboard](http://127.0.0.1:3002/dashboard). The launcher's
readiness JSON prints the browser origin, MCP URL and a new private `0600` unlock
file path. Read that exact file locally and paste its content into **Unlock token**.
The token itself is never printed by the launcher. Do not use the human identity
file, an MCP token or model credentials in the browser. The Next standalone
advisory is expected for this explicit custom server; use the `local-ui` command.

The default ports are UI **3002**, MCP **8787**. Both must be distinct and bind to
`127.0.0.1`; `--port 0 --mcp-port 0` selects owned test ports and reports them.
`localhost`, LAN addresses, tunnels and reverse proxies are not supported.
Do not start another `local-mcp serve` owner for this dashboard's MCP endpoint.

## Browser Sessions And Shutdown

An unlock token is single-use and expires after five minutes. Enter the literal
line `unlock` in the running launcher's terminal to export a fresh token for
another browser session. A successful export invalidates the previous unused
unlock token. An export failure leaves the earlier token's original lifetime intact.

Each browser session has an absolute eight-hour lifetime and is kept in that tab's
`sessionStorage`. Cookies and `localStorage` are not used. The session is a local
browser credential; scripts running in the same origin and the same OS user are
inside its trust boundary. Do not paste untrusted scripts into developer tools.
**Lock dashboard** clears the private view immediately and revokes the session;
expiry, rejected authentication and a server restart require a fresh unlock.
Closing the browser does not stop the backend or model. Closing terminal input
alone also leaves the application running. Use Ctrl-C (SIGINT) or SIGTERM and
wait for process exit; shutdown is bounded to ten seconds.

Returning to a dashboard tab revalidates its browser session without probing the
model. The authenticated, empty-body JSON `POST /api/local/session` returns only
the remaining session lifetime and never renews it. Unlock/restoration and
**Check model status** still use `/api/local/capabilities` for full qualification.
The displayed AI state is the last checked result; completing or cancelling an
operation does not start another model check. Every AI request still performs
its own qualification and shares the existing one-operation admission limit.

The HTTP boundary admits only documented page/static/API paths, exact Host/Origin
and an explicit browser header. It rejects raw upgrades and CONNECT. Browser
credentials cannot authenticate MCP; native MCP retains its Origin rejection.
Plain HTTP does not authenticate a preexisting or replacement listener at the
same exact origin, or a service worker already controlling that origin. Use
exclusive free loopback ports and a trusted browser profile; this boundary does
not defend against an attacker controlling that origin or the same OS account.

## Memory, Schema, Clients And History

Use the existing dashboard for profile, manual preferences, literal search,
personal schema creation/edit/archive and JSON export. Definition changes validate
future writes; they do not rewrite older saved values. Location-scoped manual
creation remains outside the existing preference form.

**MCP Clients** identifies actual instances by stable ID and shows each maximum
value level, allowed scope, independent DEFINE maximum, sensitivity, rule count
and effective access across current active definitions in that scope. Mixed means
those fields have different value access. Prefixes also apply to future fields;
a current summary is not a guarantee of uniform future access.

**Edit permissions** changes the maximum and related rules with one atomic Save.
Choose Blocked, Read, Suggest changes or Write; Write includes Suggest and Read.
Definition management independently allows creating, updating and archiving field
definitions subject to scope and rules. Search categories (explicit slug prefixes)
or readable fields instead of typing identifiers; existing custom targets survive.
A scope default preserves more-specific exceptions and DEFINE rules. Advanced
rules offer explicit removal/inheritance, which can widen access. Reducing a
maximum retains inert ALLOW rules; expansion or sensitive access can reactivate
them. New ALLOW rules must fit the proposed final maximum.

Preview shows server-evaluated before/after access and possible widening and
narrowing, including scope, value level, definition management, sensitivity and
rules affecting future fields or archived-definition values. Every draft change
invalidates its preview. Save requires that exact preview and current authority
and catalog revisions. Fresh reads preserve deliberate draft edits and use current
saved settings for untouched dimensions. Target additions/removals preserve other
concurrent targets. If the same setting or rule changed elsewhere, choose **Keep
draft** or **Use current** before Preview/Save. Returning a control to its earlier
value is still a deliberate choice when a prior request may have changed authority;
it is not silently discarded. Every resolution needs a new preview.
Only an acknowledged commit confirms Save. Transport/malformed/generic failures
remain uncertain, even beside a fresh state read; reads cannot prove the earlier
attempt rolled back or cannot settle later. There is no automatic mutation retry.
A failed reconciliation marks the previous authority stale and offers read-only
retry. Focus/broadcast refresh preserves drafts; lock, expiry, navigation and
session replacement clear them.

Complete summaries/preview/editing are unavailable if grants or catalog metadata
cannot be safely projected (512 editable rules; 2048 definitions/2 MiB metadata).
Definition slugs remain exact within that complete budget, independently of the
128-character rule-selector limit. Long labels and displayed identifiers are
marked as shortened; a long exact identifier cannot be selected as a truncated
rule. Choose a legal listed prefix or an explicit advanced target instead. Label
changes do not invalidate an authority preview; slug, ownership, sensitivity and
archive changes do. No omitted rules are treated as allow. Revocation and CLI
recovery remain usable. Known precommit conflicts in the older grant/revoke panel
say the change was not saved; generic or transport failures remain uncertain.
Sensitive values follow their actual stored definition IDs, including archived
ones; global/personal fields sharing a slug share rules. Revoke affects only the
selected instance. Issuance and rotation remain [CLI operations](MCP_LOCAL_SETUP.md);
no client configuration is written. The older exact-slug inspection/grant routes
remain compatible.

**Rename** edits the selected instance's current display name, with Save/Cancel
and an explicit read after a conflict or unconfirmed response. Duplicate names
remain separate instances; full IDs are shown in management and filter chips,
accessible labels, and expanded history. Names are plain text, trimmed and limited
to 64 UTF-16 code units before trimming, with no C0 controls (U+0000–U+001F) or DEL
(U+007F). The [installed CLI](INSTALLED_MAC_APP.md) has a stricter argument rule
that also rejects Unicode format characters, including joiner emoji; these names
can be set in the browser. Renaming also works for revoked
instances and never restores authority. Credentials, active MCP sessions, grants
and policy remain unchanged. Open grant snapshots require reinspection after a
rename. A lost reply is never automatically resubmitted: a fresh read reports the
present name, not whether that particular attempt committed.

**View activity** opens MCP Access filtered to the exact full instance ID; Audit
retains the same client filter when switching tabs or refreshing. Removing/resetting
or manually applying a different client filter updates the selected instance.
The fragment in the history link contains the instance ID, never its name or token.
The browser resolves current names for loaded history and visible preference
attribution in bounded batches, including revoked clients. A renamed client uses
its current name on older events; stored keys and snapshots are unchanged. Missing
or unavailable names fall back to full IDs, with a read-only retry. Returning to
the window refreshes names after CLI changes; management changes invalidate other
windows. Lock, expiry and navigation discard the page's private names and drafts.

Both history streams are retained until explicitly cleared. Sensitive and UNKNOWN
legacy audit payloads are masked by default using the stored event-time marker,
including archived definitions. Reveal is a presentation control; authenticated
history APIs still return owned snapshots. **Clear both history streams** requires
an exact `CLEAR HISTORY` confirmation and deletes both in one serializable
transaction. Live preferences, provenance, schema, identity, clients and grants
survive. Other windows invalidate stale views. An uncertain response is never
retried automatically: reload and inspect before deciding what to do next.

**Clear memory** is separate: it removes preference memory while retaining both
history streams and writes a reset event. History clear has no undo, per-record
delete or TTL. It is logical deletion from the current database, not secure media
erasure; older backups retain their histories and restoring one restores those
records. See [history](../current/AUDIT_AND_ACCESS_HISTORY.md) and
[reset contracts](../current/DATA_RESET.md).

## Optional Qualified Local AI

First provision a fresh manually operated selected model session using
[Local Model](LOCAL_MODEL.md). With its explicit `LOCAL_MODEL_SESSION_ROOT` and
`LOCAL_MODEL_PORT`, launch `local-ui serve-model` with the same unlock directory.
The dashboard does not download/start/stop inference or silently fall back to
hosted inference. One owner serves UI and MCP; one operation is admitted at a
time, with no queue. Busy/unavailable AI leaves manual flows usable.

Readiness and formats come from the selected adapters and configured limits.
Local document analysis accepts supported UTF-8 text, Markdown, JSON, YAML and
text-bearing PDF within the selected maximum (at most 10 MiB). It rejects images
and offers no OCR. Consent is required, with additional confirmation for detected
secret-like files. Raw files remain bounded browser/server memory and are released
after completion/cancellation. Proposals require review; per-item results distinguish
applied, invalid, changed saved state and uncertain outcomes. No write retry is
hidden behind the interface.

Document-analysis PDF structure/text extraction stays in the existing owned
parser child with cancellation, deadlines and reaping. Its wire/heap/output limits
provide a responsiveness boundary, not a total-RSS guarantee. The existing
pdf-lib AcroForm extraction/fill pipeline still parses in the shared process;
this step does not add parser isolation or decompression limits to that pipeline.

Local PDF form fill always uses policy v2. Existing nonempty fields remain unless
the user explicitly names fields to overwrite. This still enforces types, domains,
source slugs and field policy. Inspect partial/skipped outcomes and the downloaded
PDF. Existing field values are not added to the model prompt.

[Smart search](../current/WORKFLOWS.md#surfaces-and-authorization) uses the
same selected model and can include readable stored values. For MCP requests,
value permissions apply before local inference, including for archived
sensitive definitions. If a catalog exceeds the model's context limit, use
literal search. It needs no model.

The UI offers cancellation and shorter deadlines (5/30/180 seconds). Requests also
end on disconnect/logout/expiry, and late results cannot repopulate a locked view.
Cancellation does not prove a committed write rolled back. The selected model's
existing E omission and H recovery limitation remain: the known adversarial email
omission is accepted; native cancellation was inconclusive/failed qualification,
and an unsettled session latches unavailable. Stop and reap the old backend and
inference owners and provision fresh session credentials following the model
runbook. Never delete a claim or reuse consumed model-session credentials.

## Automated And Human Validation

Install the pinned test browser explicitly before browser tests or migration gate:

```sh
pnpm --filter web exec playwright install chromium
pnpm --filter backend test:local-ui
pnpm --filter web test:local-ui
```

For iteration, `pnpm --filter web test:helpers` runs the browser-independent
helpers without builds or Chromium. `pnpm --filter web test:browser` runs the
complete browser group with the prerequisites above. The existing `test:local-ui`
umbrella and root `pnpm test:web` include both. The focused selector refuses a
changed file census until every new suite is explicitly classified.
The umbrella runs at most two isolated test files concurrently; tests within each
file and the focused commands remain serial. Fixtures own separate temporary
state, browser instances and ephemeral ports. Application builds are read-only.
Each dashboard fixture starts its own UI process before preparing its private
store. Next.js prepares first, then the backend modules load. An independent
pipe signals that identity, any demo import and client provisioning succeeded.
Only then may the application open the database, listen or issue an unlock.
Ordinary CLI launches have no such pipe. The test waits for a complete ready
line on stdout and Chromium launch before opening a page. It keeps stdin
available for unlock and closes even a late browser on startup failure.
The fixture's CLI and UI children reuse a private Node compile
cache within one test file, removed at file teardown. The HCP source CLI
children use a separate file-local cache. Teardown waits for those children
to close before deleting it. Chromium gets no cache path. Coverage runs and
`NODE_DISABLE_COMPILE_CACHE=1` disable these caches.

In Product CI, `LOCAL_UI_TEST_PRESTART=1` lets a plain manual fixture start
[one spare UI process](../../apps/web/test/fixture-server.mjs) in a fresh
directory while its test body runs. The next eligible fixture takes it once.
Grant, Activity, permissions, session, the manual AI cases and both client
name suites also initialize, upgrade and provision that spare store in a
fresh child. Its UI stays gated until the next eligible
test claims it and the child exits successfully with validated receipts.
The claiming test still sets up its own demo roles. Other manual fixtures prepare
their own stores after claiming the UI.

Before selected AI, saved snapshot and uncertain refresh cases, the fixture can prepare one
fresh synthetic TLS peer, gated UI and private store for the next model
case. In the AI suite the last manual case prepares the file-picker fixture.
The file-picker case then prepares a fresh fixture for document analysis.
Only a model case without demo or sharing can claim them. Demo and
temporary sharing fixtures start their own processes. File teardown drains
unused work, stops leftover peers and UIs and removes spare workspaces
before removing the compile cache. Disabling the cache disables prestart.

The temporary sharing browser test advances the browser clock through the
two-second polling interval and waits for the actual status response. The
service, peer and authorization expiry continue to use real time.

Main Product CI runs the [web suite in four groups](../../scripts/local-migration/ci-test-partitions.mjs).
All four jobs are required together. Each runs up to two web files at once.
[OAuth, HCP source and isolated contributor journeys](../../scripts/local-migration/ci-frontend-overlap.mjs) can start
as soon as the backend build and validated Chromium installation finish.
The other suites wait for the production web build as well. All three
prerequisites must pass in each job. After the frozen install, Prisma and GraphQL
generation run together while font verification continues. Both generators
must finish before either build. Chromium waits for the install and font
verification. The installer runs at nice level 10 and the backend build at
level 5. The four disposable hosted Linux builds use memory-only Webpack
caching with the same tracing, compilation and standalone output checks.

- `frontend-browser-tests` starts OAuth and Activity as their prerequisites
  finish. After the web build, the next available slot runs permissions,
  including both demo session permission changes and their Activity checks.
  Either slot can take client-name changes next. Activity and permissions
  each prepare a fresh compact `readable-work` store during a preceding
  manual test. Only a matching demo can claim it. The importer must exit
  successfully before provisioning the peer.
  Independent manual Activity cases run between the full demo exchange
  cases. Only one fresh full import can be prepared ahead of time.
- `frontend-dashboard-tests` runs historical recovery alone, then historical
  home at nice level 10 alongside two normal-priority web workers. The demo
  dashboard and launch files start first. The first free worker takes the
  contributor profile-switch journey before the shorter session file.
  Independent compact cases run while a full demo store is prepared.
  Connection details starts the full health import. Client rename starts
  the full model import. Personal and demo navigation request the same spare
  if earlier tests were filtered out. Each mode can queue one fresh store
  and only a matching fixture
  can claim it. The claiming test still owns its UI, provisioning, browser
  and any model peer. In the launch file each eligible manual case except
  the last prepares the next manual store. Demo roles are set up after
  claim. Filtered runs create missing stores on demand and drain unused
  preparations at teardown.
  Recovery and home share five minutes. The manifest case checks
  the first completed record and every 32nd record through 192. Each record
  requires two validated MCP mutations. Each half of the import, manifest
  publication and signal acknowledgement still has a 20-second limit.
  Intermediate counts never restart those timers. Only this case can take
  up to 45 seconds, and only if record 128 arrives within 30 seconds of test
  start, including prior home setup.
- `frontend-demo-tests` runs MCP grants and HCP source browsers alongside the
  historical demo files other than home and recovery, including new files.
  When HCP source starts before Next finishes, it runs at nice level 10 to
  yield CPU to the build. The contributor temporary-access journey runs
  when the first of the two web slots opens, independently of historical
  imports. The next free slot runs all five uncertain refresh cases together
  in their own process and temporary directory. Both commands share the
  original web deadline and inherit the scheduling priority of HCP source.
  See [source preparation and timings](HCP_SOURCE.md#source-browser-test-timings).
- `frontend-build` starts the three remaining contributor journeys after
  the backend and Chromium are ready. If Next is still building, the second
  worker starts the contributor launcher and HTTP boundary checks. The first
  free worker after Next finishes runs AI, client history, saved snapshots
  and the remaining tests. If Next is already built, the second worker starts
  those tests first and the next free worker runs the boundary checks.
  One file runs all four saved snapshot cases in order. The first three each
  request a fresh prepared model fixture for the next case. Both workers share ten
  minutes from backend readiness and must pass before the generated client
  checks. Compare `suite=contributor`, `suite=web-rest` and `suite=boundary`
  within `suite=web`. See the
  [contributor timings](CONTRIBUTOR_APP.md#focused-browser-check) for individual phases.

Dashboard and uncertain refresh files report `dashboard-pressure` for each
case. Match the ordinal to test order within the file for that run. Compare
elapsed time with host CPU pressure and cgroup throttling. A dash indicates
an unavailable counter. Overlapping cases sample the same host, so avoid
adding their pressure times.

For a slow recovery, compare `phaseMs` and host `cpuPressureMs` between
checkpoints. Write and publication `elapsedMs` start at child launch. The
first write includes startup and publication includes verification and
provisioning. At records 32 and 128, `scratchWriteSyncMs` measures a separate
4 KiB write and flush on the fixture filesystem. It approximates filesystem
latency. SQLite commit times may differ. A dash means the sample was
unavailable. The probes run asynchronously and never touch the database.

[Paired commands](../../scripts/local-migration/ci-frontend-pair.mjs) use
isolated temporary directories. Historical commands run from the repository
root. Two serial workers share one five-minute deadline in the demo job.
One runs demo integration and both desktop suites. The other runs the
historical browser, durable integration and all remaining files in this job.
The local web umbrella still runs every web file.

The `frontend-file` records show Node's elapsed time for each test file,
including its child process startup and teardown. The `frontend-worker`
records measure two slots from the first start to the last exit in each
group. Compare `startWaitMs` before a slot's first command, `busyMs` running
commands, `gapMs` between commands and `tailIdleMs` after its last command.
The web, browser and demo jobs measure whole commands, including their
launchers. The dashboard measures Node's concurrent files. The two historical
demo slots have their own group. These intervals can overlap.

Compare `frontend-timing` with `frontend-pressure` for each setup phase and
suite. `setup=graphql` includes the prebuild toolchain check and code
generation. `setup=next` covers the Next command. `setup=web` measures wall
time from prebuild through Next, including any wait for Prisma. Only active
prebuild and Next time consume the shared five-minute build budget.
`cpuPressureMs` measures time that runnable work waited for host CPU.
`throttledMs` measures cgroup throttling. A dash means unavailable. Windows
overlap across workers, so compare them individually. The demo job sets
`CR_HISTORICAL_TIMING=1` only for the two historical workers. Their
`historical-fixture` records time individual preparation, server readiness
and verification calls, including expected failures.

Each fixture runs the compiled identity initialization, MCP upgrade and initial
provisioning commands in order in a fresh child process. Seeded demos import
between upgrade and provisioning, so they provision the peer separately.
Unseeded demo connections batch writer rename, writer permissions, reader
provisioning and reader permissions in another child. The child reads the
reader ID from the newly issued test credential. The parent verifies the
ordered receipts, distinct IDs and read-only policy.
A failed command stops its batch. Tests read live client state for subsequent
renames, permissions and revocation checks.

Eight UI cases (structured editing, connection details, access summaries,
Review access, failed refresh, client rename, focus refresh with drafts and
sensitivity refresh) import one verified active record per category under a
test-only seed identity. Three more (live Activity polling, Claude launch and
isolated demo permission Save) add a verified non-sensitive Work record so
the reader has a real search result. The filtered edit and automatic selection
tests add a second Career record as well. Reversing the list then moves the
selected record within its category, and editing one project match leaves
two alternatives. All three samples have separate identities, use real MCP
imports with fresh clients and preserve the original policies and importer
revocation. Health, model and full-list scenarios keep the complete seed.

The four web test steps enable browser fixture timing in Product CI.
To enable it locally, run `LOCAL_UI_TEST_TIMING=1 pnpm --filter web test:browser`.
Each fixture reports setup, body and cleanup milliseconds. The body runs from
fixture return to teardown. Failed setup has no body interval. A separate
startup record measures administration, demo import, separate provisioning,
model setup, UI readiness, Chromium launch, page setup and final fixture reads.
UI readiness runs from process launch through the ready line. For an early
launch, `prestartMs` measures the lead before fixture setup began. For
prepared manual stores, `adminMs` covers the full batch and `adminWaitMs` measures
the portion the next fixture waited for. Compare
`setupMs` to measure the wait seen by the test. A dedicated
fixture pipe reports four intervals within it. `nextPrepareMs` includes Next
import and preparation. `backendLoadMs` measures loading the UI bootstrap,
`storeWaitMs` includes time waiting for the next test to claim the process
and finish store preparation, and `backendInitMs`
measures application creation. These omit process launch and unlock delivery.
The full UI readiness interval overlaps
store setup and Chromium launch. Use total setup time for comparisons across
that change and avoid adding overlapping intervals. Demo role setup happens after the
fixture returns and counts toward the body. Unused or unfinished phases are
`null`. These records contain fixed fields and modes, with no test names,
paths, URLs, credentials or state. Reporting does not affect test verdicts or
resource cleanup.

Run the full local gate only when the
[validation matrix](AGENT_WORKFLOW.md#default-and-exceptions) or a current scoped
commitment requires it, with isolated resources and the verified merge base for
the current candidate. Replace the quoted placeholder before running:

```sh
MIGRATION_GATE_BASE_SHA='<verified-merge-base-sha>' pnpm migration:gate
```

Linux CI installs Chromium system dependencies with `playwright install --with-deps
chromium` before the gate. Playwright is pinned to 1.63.0 and Chromium to its
153.0.8010.12/revision-1243 prerequisite. The gate never downloads a browser. It
validates and passes the canonical executable to test harnesses before isolating
HOME; product processes receive no browser tooling configuration.
Linux harness runs need a short temporary parent (normally `TMPDIR=/tmp`):
Chromium appends its Unix socket name to the owned temporary directory. The
sealed smoke uses the short `runtime/ui` child to stay within Linux's socket
path limit. Each generation owns a short `1` or `2` child there for its browser
temporary files. Each browser uses its private profile as HOME, keeping browser
caches outside the application HOME. The journal records the browser's exact
temporary path before launch; confirmed group reaping precedes removal. Failed
reaping, removal or journaling retains the existing private recovery boundary.
Startup failures expose fixed categories only; raw browser stderr
and private paths are not copied to gate diagnostics.

Source and relocated production smokes use synthetic state, pinned TLS inference
fixtures and authenticated Chromium. App policy checks restrict exact module
closures, listeners and model destination, including SQLite workers. Browser
routing confines page HTTP/WebSocket requests; it is not an OS-wide browser or
zero-egress claim. macOS arm64 and Linux CI evidence do not expand native model
qualification. Windows, LAN and installers remain outside Step 08.

The consolidated [human acceptance disposition](https://github.com/loyalagents/context-router/blob/7e8f1c5a90084ba6a5623bf48f3c1186fb64422f/docs/plans/active/local-migration/08-local-ui/acceptance.md)
records the completed 2026-10-04 user-run walkthrough and explicitly accepted
unverified observations. Its reusable checklist does not turn those observations
into independently passing tests. Use synthetic data and isolated client
configuration for future runs; Step 09 managed installation and native model
qualification require their own evidence and applicable authorization.

## Installed Historical Demo

For the native menu, persistent sample store and **Demo setup…** panel, use
[installed demo mode](INSTALLED_MAC_APP.md#historical-demo-mode). Keep the
manual dashboard's database and identity roots separate.
