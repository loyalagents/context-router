# Demo sensitive reads and call details

**Merged. Full documentation remains deferred by the demo owner.**
[Classification #222](https://github.com/loyalagents/context-router/pull/222) and [temporary access and details #223](https://github.com/loyalagents/context-router/pull/223)
landed at `ababac58` and `6dba6497`. [Product CI](https://github.com/loyalagents/context-router/actions/runs/47777112979)
passed on PR head `b73f0df8`. The owner reported that #222 demo testing
worked. The [earlier installed trial](#local-installed-trial--2026-12-06)
covered the sample with two Standard health memories. Before integration,
#223 recorded 15 installed smoke phases and six demo and request-detail
phases passing on source digest `d8447edb`, package manifest `fbaf5e00`.
Two earlier test attempts failed on a restart origin assertion and a retry
directory name. The corrected harness retained the strict origin check.
Live Claude, AppKit, real Mac sleep and clock behavior, and release
qualification of the combined change remain open.

The demo owner decides when to resume the deferred documentation and
rehearsal. The following historical records retain the registered contract
and evidence. Their writer assignments, trial directions and pending CI
statements describe the original checkpoints.

## Demo Request And Response Details

The next bounded human trial adds two copyable JSON panels to demo Activity
details. Only the managed demo composition retains original parsed JSON-RPC
requests and the sanitized responses submitted for publication, correlated to
existing access-history rows. This is not proof of client receipt. Headers and
transport credentials are excluded; durable audit metadata stays unchanged.
Keep at most 50 pairs, 1 MiB per pair and 8 MiB total, in process memory only.
Oversize or missing captures are explicit. Browser lookup requires the current
principal/client/correlation history row and the existing session boundary;
clearing history makes captures inaccessible. Collapse, clear, lock and navigation
discard displayed details. Personal/hosted behavior is unchanged.

Checkpoints: (1) focused backend wire/auth/retention/lifecycle tests; (2) browser
JSON/copy/error/responsive and stale-response tests; (3) frozen independent review,
new isolated artifact and a human retest. Preserve the running sensitive-demo
trial and all personal data. Exact-candidate CI and full release validation stay
pending; full documentation cleanup remains deferred. Root is sole writer.
Plan and complete-diff reviewers reuse requested GPT-6 Astra / High settings
accepted by the agent tool; runtime internals are not independently observable.

## Revised trial scope — sensitive reads per agent

The user revised this demo on 2026-12-06. This section supersedes the mixed-health,
Claude-only direction below; the earlier implementation history is retained.
Full runbook/documentation updates remain deferred at the user's request.

- Fresh installed `sensitive-v1` samples label all 25 active health memories
  Sensitive, preserving source records and every non-health reviewed label:
  87 Standard / 105 Sensitive active memories. Existing generations are unchanged.
- Fresh agents start with `allowSensitive: false`; category and capability scopes
  remain. Claude has 87 visible memories before/after End and 173 during access;
  health is 0 → 25 → 0 and finance remains excluded.
- The selected agent's permissions drawer offers **Allow sensitive reads for
  30 minutes** and **End access now**. A server-only overlay enables READ within
  saved scope. Sensitive writes, suggestions and definition edits remain blocked.
  Saved policy/drafts are unchanged; authority edits, expiry or restart end access.
- Successful Allow/End transitions appear in the existing bounded session
  Activity stream, attributed to the exact agent; Allow includes its deadline.
  Duplicate starts and rejected requests add no event. This is clearable session
  evidence, not a durable audit; no background expiry-event machinery is added.
- Root remains sole writer in main. Independent plan and audit reviewers were
  requested as GPT-6 Astra / High and accepted by the agent tool; actual runtime
  settings are not independently observable. Fresh complete-diff review and
  focused source/browser plus actual-artifact checks precede human handoff.
- Checkpoints: (1) seed and operation-specific authorization tests; (2) selected
  drawer and audit integration; (3) frozen reviewed source and a new isolated
  installed trial. Personal data and earlier trial roots are preserved. Exact
  candidate CI and full release/manual qualification remain pending.

---

## Mixed Health Sample And Temporary Claude Access

- Status: implemented and independently reviewed in the main checkout; targeted checks passed; final validation pending
- Requested: 2026-12-06, by Lucas; keep the change small and in the main checkout
- Owner: coordinator is the sole writer/integrator; reviewer is read-only
- Base inspected: `98fe60ffb21c678b0d955a042ccd034db49299dd`
- Risk profile: sensitive/quality-first for authorization; bounded demo feature

## Accepted Direction

Keep Claude Code's existing general category access and add a health demonstration:
read ordinary health memories, let the human click **Allow sensitive health for
30 minutes**, then read the additional sensitive health memories in the same MCP
session. Show an expiration time and **End access now**; the presentation does not
need to wait for expiry. The allowance applies to the demo Claude connection,
including its other chats, not just the current conversation.

This is the existing installed-app demo, independent of the HCP migration. No HCP
mapping/conformance change, protocol work, new database table/migration, background
scheduler, configurable duration, approval inbox, agent-triggered approval flow,
or durable permission-event timeline belongs in this slice. Existing MCP access
history continues. Codex and Claude Desktop connections retain their behavior.

The user's explicit choice is to preserve Claude's other category access. Those
memories are currently sensitive too: changing its global `allowSensitive` flag
to false would break the general demo. Use a small scoped sensitivity restriction
instead, persisted in the existing policy JSON so it still blocks health reads
when the temporary-access service is absent or the backend restarts.

## Sample And Observable Story

Keep all 201 source records, 192 active memories and 9 inactive records. For the
installed sample, mark precisely these two active health memories **Standard**:

| Source UUID | Memory |
| --- | --- |
| `6fe4aa5b-a90e-4fa8-b14c-733841822d0c` | I use Fitbit to record my walks. |
| `e9642ee6-0540-4393-b5e8-b3b69bdfb535` | I drink 12 oz of water in my morning routine. |

The other 23 active health memories stay **Sensitive**, including the weekly
telehealth-session memory (`8388f712-2425-4c66-bcb9-91d6487d98c9`). The 167 active
non-health memories retain their current classifications. These are deliberate
demonstration labels, not a general rule that fitness or routine data is public.

Store the two reviewed UUID exceptions and a `health-v1` profile marker in the
bundled seed manifest. `loadBundledSeed` applies them only after verifying source
hashes and membership; reject duplicate, unknown, inactive or non-health IDs.
Missing exceptions default to Sensitive. Copy the profile marker into the retained
import plan; its hash and the seed-manifest hash bind the classification choices.
Keep original JSONL text, UUIDs, historical provenance and hashes unchanged.
The source portability example keeps its current all-sensitive import behavior.

New installed-demo Claude B policy: READ only; retain all current non-health
targets, add `health.demo001.*`, continue excluding finance, and replace the old
blanket `health.*` READ DENY with the scoped sensitivity restriction below.
Codex A and Desktop C keep their existing policies and grants. In a fresh sample:

| Fresh MCP request | Before / after End or expiry | During allowance |
| --- | --- | --- |
| Existing permitted non-health memories | Same 148 | Same 148 |
| Health memories | 2 Standard | All 25 |
| Total visible memories for Claude B | 150 | 173 |
| Finance memories | 0 | 0 |
| Write, suggest or define | Denied | Denied |

Demonstration: ask Claude for a general preference, then health routines; show the
two health results; click Allow; repeat a health query and show the telehealth
memory. End access is an optional final click. Verify fresh tool results: expiry
cannot erase information Claude has already received.

## Small Implementation Contract

### 1. One optional local policy field

Add `sensitiveReadDeniedTargets?: string[]` to local credential policy JSON and
its resolved MCP representation. It uses the existing bounded target grammar,
with unique entries, at most 64 targets, and a 16,384-byte limit on the complete
serialized policy, checked before persistence. Test rejection when individually
valid target arrays together exceed that existing reader limit. Absence means
no additional restriction. The new Claude B seed sets
`['health.demo001.*']`, retaining `allowSensitive: true`. A global false still
blocks every sensitive read. Ordinary membership, capabilities, ownership and
explicit DENY grants remain mandatory and are never overridden by the allowance.

Use one shared sensitivity predicate for the global flag and scoped restrictions.
Apply it to direct target reads, schema/list/search filtering and actual value
definitions, including archived definitions. Extend the definition-reader type
to expose the actual definition's slug. Inspect all `allowSensitive` fast paths
in MCP tools so searches, suggestions and semantic-search inputs cannot skip
filtering just because the global flag is true. Missing definitions/readers fail
closed for restricted reads; mutation action chains retain their read checks.
Do not implement health filtering only in the UI or just in `searchPreferences`.

Update strict policy validators, CLI round trips, permission-editor parsing,
summaries, previews and permission-change descriptions for this optional field.
The editor displays the scoped restriction and preserves it through unrelated
saves; no new general-purpose scoped-sensitivity editor is needed. Saving an
older payload that omits an existing restriction must reject, not silently drop
it. Explicit policy replacement/removal remains an ordinary owner permission
change, shown by preview; it is not what the temporary button does.

### 2. One in-memory allowance, bound to the real demo connection

Create a small service shared by local UI administration and MCP authentication.
Instantiate its grant capability only under server-validated managed demo mode,
bound to the verified generation receipt's Claude B ID, store, installation and
principal. Require the new profile from the hash-verified retained import plan.
Do not use a client label, browser mode flag or caller-supplied connection ID as
authority. Missing/mismatched evidence disables the button and grants nothing.

The service stores one allowance with an opaque ID, an opaque state revision,
client generation, current authority revision and deadline. On each fresh MCP
dispatch, authenticate the credential again and check current authority. Only a
matching, non-revoked READ-only client with the exact health restriction can use
the allowance. Construct an effective copy of its policy with that one exact
restriction removed. Never persist this copy. Keep all other restrictions,
targets and grants, including a newly added explicit health DENY.

Bind the allowance to the existing authority fingerprint (including policy,
grants and current label) and credential generation. An observed mismatch ends
it, including after rename; missing/unreadable
authority fails closed. Browser permission edits end it before committing the
edit; rotation/revocation and a backend restart cannot retain it. Out-of-process
edits are checked by their current fingerprint, not a promised event history;
do not invent a durable epoch system for this demo.

Duration is fixed server-side at 1,800,000 ms. Store both elapsed-clock and wall
deadlines; expire when either is reached, so backward wall-clock changes cannot
extend active elapsed time and sleep counts when wall time advances normally.
Forward jumps may end access early. Use injected clocks in tests; do not rely on
a browser countdown or a scheduled callback to enforce expiry. Browser close,
refresh or lock does not renew or terminate the allowance; backend restart does.
Already-admitted requests may finish; subsequent dispatches use fresh authority.

### 3. Three small authenticated UI operations

Add status, start and end operations under the existing local administration
boundary with its session/origin/CSRF controls and revalidation at the mutation
point. Fixed server binding selects Claude B; accept no target list or duration.
Use opaque state revisions for stale start requests and allowance IDs for end
requests. A duplicate start while active returns the original deadline. An old
start cannot reactivate an ended/expired grant, and a stale end cannot cancel a
newer grant. In-memory state transitions must be atomic across concurrent tabs.

On the Claude Code tab, show **Sensitive health blocked** and **Allow sensitive
health for 30 minutes**. While active, show **Sensitive health allowed until
HH:MM**, the connection-wide scope, and **End access now**. Disable start if
current policy no longer supports this demo story; explain the reason briefly.
When saved authority actually permits sensitive health, show **Allowed by saved
permissions**, not Blocked or a temporary countdown. Use the effective evaluator,
including global sensitivity, membership and explicit DENYs; removing the scoped
restriction alone does not prove access. Label partial access as partial. End
access removes only the temporary allowance and must not imply it removes durable authority. Unknown
authority shows unavailable, never a guessed allowed/blocked state. Test manual
policy broadening and authority failure, including while an allowance was active.
Polling and focus refresh update presentation without renewing access. Clear
private UI state on dashboard lock and refresh status on unlock.

Connections summaries and effective-read inspection must use the same transient
view as MCP. The editor's saved policy and draft/preview continue to describe
durable authority, with a separate temporary-access notice. Its Save must never
convert the allowance into permanent permission. No sensitive values belong in
status responses, permission previews or diagnostic logs.

## Existing State And Compatibility

Only a newly prepared installed-demo generation gets the mixed classifications
and revised B baseline. Retained import plans without `health-v1` keep the old
baseline and verification semantics; reopening never reapplies seed permissions.
Teach importer and verifier assertions to compare each definition with its saved
plan's expected sensitivity instead of hardcoding true. Unknown profile markers
fail closed. Keep the existing receipt schema/seed family and bind changed seed
choices through its existing manifest and import-plan digests.

The new policy field is additive for the new reader: old policies remain valid.
Older binaries may reject a new policy, so do not open a new generation in an old
app or claim downgrade compatibility. A runtime without the allowance service
must still enforce the persisted health restriction. Existing demo roots, model
assets, personal state, client configurations and running applications are not
reset or edited by this work. Use a fresh isolated synthetic generation for tests
and any later trial; there is no automatic data migration or sample repair.

## Ownership, Checkpoints And Validation

Follow the [validation policy](../../../useful/AGENT_WORKFLOW.md#validation-and-context-discipline)
and [installed demo runbook](../../../useful/INSTALLED_MAC_APP.md). Keep one writer
in the main folder and one cohesive implementation change. Tests precede backend
behavior changes; each checkpoint ends with focused results and pending evidence.

| Checkpoint | Owned paths / change | Acceptance evidence |
| --- | --- | --- |
| P0: review this plan | This brief, portfolio and its contract-reference inventory entry | Independent authorization/compatibility/scope review; resolve blockers; links, affected doc readers and whitespace |
| P1: scoped restriction and mixed fixture | `apps/backend/src/mcp/{local,auth,types,tools}`, credential storage/admin validators, `apps/backend/scripts/demo`, corresponding tests | Tests first: absent/valid/malformed field; global false; scoped read and archived-definition filtering; saved-policy round trips; exact seed counts/labels; old-plan verification; source-example behavior unchanged |
| P2: temporary service and composition | Small local-UI service, `bootstrap/local-ui.ts`, MCP guard, management/routes, `apps/desktop/runtime/application.mjs` | Tests first: same-session before/during/after; fixed deadline; explicit DENY and narrower scopes win; other clients/stores/personal mode denied; rotation/revoke/restart; authority failure; stale/duplicate/concurrent start/end; CSRF/revalidation |
| P3: presentation and integrated trial readiness | `DemoClaudeConnect.tsx`, connection cards/editor, shared transport schemas, affected docs/browser fixtures | Real browser: correct B selection despite rename; 150/173/150 access; general categories unchanged; effective card/inspection matches MCP; saved draft retains restriction; reload/lock does not renew; disabled/error state |

Select focused tests from authorization unit tests, local MCP credential/tools
tests, local UI management/HTTP tests, desktop demo seeding tests, and web
transport/draft/demo/permissions browser tests. Add regression fixtures for
archived sensitive values under a now-Standard slug, new sensitive health
definitions, prefixes outside `health.demo001.*`, and a second reader client.
Check semantic-search filtering before model input, not just final results.
Use fake clocks for 30-minute expiry and forward/backward wall changes; no live
provider call or 30-minute wait is needed for these checks.

After focused corrections and affected reviews settle, freeze a complete
candidate for fresh independent diff review and all applicable Product CI.
Confirm the end of any human-feedback round before treating it as final. Use the
pinned Node/pnpm/browser and necessary backend/web builds; isolate databases,
ports and state roots. The baseline runtime, Mac composition, documentation and
artifact rows of the validation matrix apply. No named aggregate evidence gap
currently requires a full local migration gate; reassess if scope changes.

If delivering a trial app, verify its actual source-bound bundle and run affected
installed/demo smoke with fresh synthetic state on the target Mac, including
restart and End access. Record Mac suspend/clock behavior and any remaining
native/manual evidence explicitly. Existing tests do not qualify a new artifact.
Live Claude/provider use and personal-client changes remain separate bounded
actions. Until final qualification, report: **Targeted checks passed; final
validation pending.** No commit, merge, build delivery or app launch is part of P0.

## Plan Review Record

- Coordinator/writer: inherited model/effort; exact runtime setting unverified.
- Independent reviewer: `health_plan_review`; requested GPT-6 Astra, Extra High,
  per repository sensitive-authorization guidance. Tool accepted the settings;
  actual runtime internals remain unverified.
- Review scope: smallest sufficient design, preserving general access, durable
  default restriction, all read paths, policy/editor compatibility, grant
  lifecycle/concurrency, fixture compatibility and focused validation.
- Initial disposition: **approve with nits, no blockers**, bound to the source
  base above and plan SHA-256
  `5695323d37dac1491b2b38bc0d221766ad5d7aeefbb7288785b6673f1c8e4358`.
- Addressed both P3 findings: bounded combined policy bytes and truthful durable
  versus temporary UI states. Also clarified that rename changes the authority
  fingerprint. Targeted recheck: **approve, no unresolved findings**, bound to
  plan SHA-256
  `11f02264283f54e509013c95b5fa7021f3e33a3d06446b4afb63ffde2e5e0d72`.
  Unaffected initial review carries forward; subsequent edits record this review
  outcome only and do not change the implementation contract.
- P0 checks passed: Markdown links (168 files); tracked/untracked whitespace;
  nonruntime contract reader with base comparison to the inspected HEAD; contract
  baseline and web runtime-config test files. Links, whitespace and the contract
  reader were rechecked after design clarifications; unchanged test-reader
  coverage carries forward. Implementation was subsequently authorized by Lucas.

## Implementation Evidence — 2026-12-06

The coordinator implemented P1–P3 in the main checkout, with backend regression
tests written and observed failing before the corresponding behavior changes.
No application, existing demo generation, personal state or client configuration
was changed. No SQL migration, HCP migration work or background expiry task was
added. The new source-demo fixture uses test-only native admission stand-ins;
the real SQLite store, verified generation receipt, browser session and MCP
transport execute normally. This does not qualify a packaged application.

Focused checks on pinned Node 24.21.0 / pnpm 10.25.0:

- Backend production build and web production build passed. The web build retains
  the existing `DemoClaudeConnect` effect-cleanup warning and stale browser data
  notices; the new control has no lint/type errors.
- Full affected local MCP and local UI suites: **256/256 passed**. These cover
  scoped/archived reads, filtering before model input, CLI/editor preservation,
  real HTTP/MCP access changes, fixed expiry, concurrent/stale requests, explicit
  DENY, authority failure, revoke/rotate/restart and browser-session boundaries.
  After the narrow review correction below, the affected service/HTTP/management
  suites passed **78/78**, including the new regression; unaffected MCP coverage
  carries forward because its inputs did not change.
- Focused authorization/search/schema unit suites: **22/22 passed**.
- Desktop seed integration: **3/3 passed**, including exact mixed classifications,
  150 initial reads, receipt binding and source-profile compatibility.
- Source example integration and durable compatibility: **8/8 passed**.
- Web helper suites: **24/24 passed**. Contract-reader/runtime-config tests:
  **60/60 passed**.
- New Chromium journey: **1/1 passed** on the final web build. Actual MCP reads
  show 150 → 173 → 150, health 2 → 25 → 2, unchanged Desktop health exclusion,
  renamed-client binding, preserved saved policy, reload and lock behavior.
  It passed again against the corrected backend. Existing permissions browser
  coverage passed **22/22**, and five affected demo browser regressions passed
  (summaries, assistant tabs, exact connection review, drafts and focus refresh).
- Contract baseline checker passed with comparison to the inspected base;
  Markdown links (168 files) and whitespace passed. These source checks do not
  produce an installed-artifact qualification receipt.

The baseline runtime, Mac composition and documentation validation rows apply.
Affected tests run on this Mac with isolated synthetic state; localhost tests
require the sandbox's approved listener exception. No named aggregate evidence
gap requires the full local migration gate. No installed artifact was delivered
at this source checkpoint; the subsequent authorized local trial is recorded
below. Exact-candidate CI and manual Mac suspend/clock and real-Claude acceptance
are not supplied by source tests.

**Targeted checks passed; final validation pending.**

## Implementation Review Record

- Fresh independent reviewer: `health_implementation_review`; requested GPT-6
  Astra / Extra High under the repository authorization guidance. The tool
  accepted those settings; actual runtime internals remain unverified.
- Complete review covered all 46 changed/new files against the base above:
  authorization and archived reads, pre-model filtering, capability/grant limits,
  receipt binding, expiry/concurrency, saved-policy compatibility, seed/legacy
  behavior, UI/session boundaries, tests and implementation scope.
- One P2 finding: a delayed permission inspection could observe an obsolete
  authority snapshot and cancel an allowance granted against newer authority.
  The regression failed before the fix. Projection now observes fresh authority
  and rejects stale snapshots without using or canceling the current allowance.
- Affected recheck: **approved, no unresolved findings**. The reviewer reran the
  actual management-handler race and additional stale/card/unavailable-authority
  probes; the newer allowance survives stale reads, while real authority changes
  and failures still end it. Unaffected complete-review coverage carries forward.
- Corrected non-Markdown candidate SHA-256 (42 files):
  `255552273b59f0af4ece0290b8227d1e2074de4c653e9115723a29ed2d45b8dd`.
  Framing: sorted union of base-to-working-tree changed paths and untracked paths,
  excluding `.md`; concatenate each UTF-8 path, NUL, file bytes, NUL. The reviewer
  independently verified this digest. Subsequent plan/portfolio edits record
  evidence and review disposition only; runtime, tests and runbooks are unchanged.

## Local Installed Trial — 2026-12-06

Lucas authorized building the updated app, preparing a fresh demo and running
installed checks, with personal data untouched. The existing installation and
all personal/client configuration remained untouched. The new durable trial root
is under ignored `out/health-demo-20261206/trial/managed-v1`; its launcher pins that
root and separate MCP ports. It is stopped with demo selected and the allowance
ended, ready for a deliberate human launch. No model was installed or provider
session started in this fresh root.

- Isolated packaging passed with pinned cached archives, fresh backend/web/native
  builds, full external byte verification, archive creation and caller-integrity
  checks. Source HEAD is the base above, dirty with the reviewed implementation;
  copied-input SHA-256:
  `cb1fd83175566401048c80d3abaf66c3dbab9669017fd8a063971b979f2555a2`.
- Package manifest SHA-256:
  `7eab21d59e7c9929a36bfc2ae93bc6e41a36a276678522361c751b73f7a0f941`;
  external sealed-payload SHA-256:
  `11b8ef8a75245a83b4d88adc8737b045b08cdb33cf4b77a69bf23d128e127d2b`.
- Actual artifact checks passed: installed smoke **15 phases**, full demo smoke
  **16 phases**, and an additional health browser/MCP check **3 phases**. The
  latter confirms 150 → 173 → 150 reads, unchanged finance/write/other-client
  restrictions, End access, native restart clearing the allowance and preservation
  of the fresh envelope's synthetic personal pair. Offline baseline verification
  passed after clean native shutdown. All checks used isolated synthetic roots.
- The implementation reviewer independently reviewed the ignored health harness.
  A cleanup failure-path finding was corrected and fault-injection checked;
  recheck approved with no unresolved operational findings. Approved harness
  SHA-256: `4c7545dfb1f03b33b5e8feae592bde9a88d21fa3134b256d7b804b21b80d4c66`.
- Local receipts, logs and screenshots are retained under ignored
  `out/health-demo-20261206/evidence`; `trial-receipt.json` binds the artifact,
  checks and explicit launcher. These source/evidence notes do not alter its bytes.

While these checks were running, Lucas requested assessment of newly merged
[classification PR #222](https://github.com/loyalagents/context-router/pull/222).
It was inspected read-only, not integrated into this checkout or artifact. Its
97 Standard / 95 Sensitive active split includes 10 Standard / 15 Sensitive health
memories; all 201 full-record hashes match the current source corpus. Adopting it
would replace this slice's two-record classification override while retaining
the temporary permission mechanism, changing the fresh Claude count to
158 → 173 → 158. A combined artifact requires integration and a new build/checks;
this receipt qualifies only the earlier two-Standard-health candidate.

**Targeted checks passed; final validation pending.** Exact-candidate CI, live
Claude/manual AppKit acceptance, real Mac sleep/clock behavior and distribution
qualification remain separate. No release or conformance claim is made.
