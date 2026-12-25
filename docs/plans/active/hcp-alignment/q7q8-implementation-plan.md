# CR-Q7/Q8 Implementation Plan

- Status: **Context Router only** is active in draft
  [PR #227](https://github.com/loyalagents/context-router/pull/227). The initial
  candidate passed local checks and Product CI; Lucas authorized the review cleanup
  below and renewed validation. **hcp-spec is parked**, including its local
  candidate, coordination and proposed adoption work. Do not merge.
- Activation: Lucas requested implementation and recording of the reviewed plan
  on 2026-12-18 (local date; 2026-12-19 UTC). Earlier discussion-only restrictions
  are superseded for local work. No publication, merge, live trial, installed-app
  change, personal-state change or evidence cleanup is authorized here.
- Scope correction: Lucas subsequently directed this chat to keep hcp-spec parked
  and update this plan to make the active scope Context Router only. This direction
  supersedes the earlier authorization to continue local work in both repositories.
- Publication authorization: Lucas authorized pushing the CR candidate, opening a
  draft PR and running required CI. Keep hcp-spec parked and HCP pins unchanged;
  do not merge. This supersedes the earlier CR publication hold only.
- Owner: this focused CR-Q7/Q8 chat is sole writer in its isolated CR checkout.
  The original orchestrator `01a1b827-ae7c-7b23-9160-d7b69d0ee2b0` retains sequencing;
  C8 chat `01a2153f-fefa-70b3-8d89-a76fff0ae2ba` retains broader C8 and its checkouts.
- Parent: [C8](c8-resolution-brief.md), [alignment](README.md),
  [questions](spec-questions.md), [matrix](gap-analysis.md#draft-4-adoption),
  [integration reference](../../../useful/HCP_INTEGRATION.md).

## Baselines And Delivery Boundaries

CR main was verified at merged [#226](https://github.com/loyalagents/context-router/pull/226),
`bfcc96a7c12bfe0c1356752313feee447b5c5dd1`. Its normative and materials pins both
select HCP `2.0-draft-4` at merged [#93](https://github.com/loyalagents/hcp-spec/pull/93),
`ae20d35c95ebbd53c5b29956b11cdebcf80475c5`. Upstream main still matched that commit
on the activation check. Older Draft 3 and pending-#49 adoption notes are historical.

Preserve #221/#226's known committed completion, authorized retry, permanent
invalidation, named write purpose, version-specific use policy, protected
replacement and authorized correction/withdrawal independent of disclosure.
Preserve C7's N4 parser decisions and query/get-only MCP exposure. The parked
reusable six-tool descriptors do not activate additional tools in CR.

The active delivery is one cohesive **CR-only change using the current HCP pin**:
safe static read-validation guidance in HTTP/MCP, descriptions of the existing
UTF-16 runtime limits, and affected Q7/Q8 regression coverage and documentation.
Query selection, authorization rules, accepted inputs, Core schema bundles and
normative/materials pins remain unchanged. Existing role-specific read results,
matching JSON copies and Q8 denial behavior are preserved, not newly introduced.
No management-interface implementation or additional runtime tool is selected.

This CR candidate can proceed independently through review, authorized publication
and applicable CI. Upstream coordination, draft routing, spec merge, resolution of
reporting authorization and a pin change are **not prerequisites for this CR change**.
CR publication and CI are now authorized; merge remains unauthorized. Local
validation does not make the candidate merge-ready or establish a new HCP
conformance claim.

Preserve the hcp-spec candidate and its evidence as parked local work. Do not edit,
publish or advance it unless Lucas explicitly resumes that scope. Any future
upstream proposal and explicit CR adoption are separate decisions: verify the
actual upstream merge and intervening requirements, obtain pin-change approval,
and qualify affected consumers then. The historical cross-repository checkpoints
below record that possible work; they are not the active CR delivery sequence.

D3 must be implemented before any personal-data expansion. CR-Q9 must be resolved
and explicitly adopted before sensitive real data. #90 application follow-through,
#75, D3, CR-Q9 and C9's full runtime coverage, Provider Interop and qualification
remain separately owned. Existing app, demo, C7 host receipts and retained evidence
are outside this work.

## Agreed Decisions

These decisions preserve the discussion record. The active CR scope above covers
query/get and their affected validation and regression tests. Six-tool reusable
descriptors, write/report examples and exact reporting `{}` belong to the parked
spec candidate; they do not authorize new CR tools or settle reporting credentials.

### CR-Q8

For an admitted query, omitted categories expand to all categories approved by
the grant for the named purpose before standing rules are applied. Any blocked
requested category denies the whole query. Explicit blocked categories also deny.
An allowed-only request can succeed, but an entry with any denied category remains
withheld, even when it also has an allowed category.

With preferences and work approved and work later blocked: omission denies;
explicit work denies; explicit preferences can succeed; `[]` gives an audited
empty query result. Empty categories still require valid authentication, an active
grant and an approved purpose. They do not bypass revocation; combined standing
rules covering the entire grant retain the adopted revocation rule.

Client denials stay generic. Category-specific explanations belong in the
authorized management interface, not a new effective-category discovery endpoint.
Retain the existing request-only challenge for a category/action/purpose the
request itself names outside the grant. A stored-policy denial never uses that
challenge. This does not promise that comparative probing reveals no information.

### CR-Q7

- Reusable descriptors cover query, get, create, revise, withdraw and reportSharing
  using role-appropriate Core shapes. Context Client outputs exclude stored-entry
  alternatives and management-only identifiers. Preserve legitimate profile,
  evidence and extension data; forbid identifiers by path, not recursively by name.
- Query returns the full result shape even when empty. Get returns its disclosure
  and Core metadata. Create/revise return a disclosure directly or the fixed
  completion-only object. Withdraw returns its ordinary ref/status/timestamp
  representation or that completion object.
- Successful reporting returns exactly `{}`. Its schema must enforce an empty
  object; an unrestricted empty schema is insufficient. Reporting a prohibited
  share is still an error although audited; an identical duplicate retains the
  original result without a second audit. No read/report completion-only branch.
- Preserve exact completion `{"outcome":"committed","representation":"not-included"}`,
  with no extra members. Ordinary extension members with those names do not by
  themselves turn an ordinary result into completion.
- Success and tool errors carry the same authorized JSON value in
  `structuredContent` and JSON-serialized text. Complete MCP envelopes use
  `resultType: "complete"`; validate the branch selected by `isError`, not only
  membership in a success/error union. Schema validity proves neither authority
  nor durable commit.
- Malformed HCP arguments may receive static, field-specific guidance such as
  `purpose must be an absolute URI.` Never echo submitted values, dynamic property
  names, raw validator output or stored facts. Authorization denials remain generic.

| Condition over MCP Streamable HTTP | Boundary and visibility |
| --- | --- |
| Missing/invalid/expired/revoked credentials on ordinary operations | HTTP 401 bearer challenge, not a tool result; reporting exception remains unresolved below |
| Category/action/purpose mismatch evident from the request alone | HTTP 403 `insufficient_scope`; hints contain only requested scopes/purpose |
| Invalid Origin | HTTP 403 transport refusal; not OAuth insufficient scope |
| Valid recognized tool call with invalid HCP arguments | HTTP 200 tool error, `isError: true`, `malformed-request`, safe guidance |
| Malformed MCP framing, non-object `arguments`, unknown tool | JSON-RPC protocol error, no tool-result envelope |
| Missing/out-of-grant/inactive/unknown ref or stored-policy denial | HTTP 200 generic `scope-denied` tool error, no challenge or existence signal |
| Version conflict | Opaque conflict, no current stored values or version disclosure |
| Internal storage/audit/serialization failure | Generic server/protocol failure; no private exception dump, false success or replay instruction |

Known committed completion remains eligible under the adopted original-response
rule; uncertain outcomes do not imply rollback or permission to repeat a write.
HTTP binding status and MCP status can differ while preserving semantic parity.
The host receives the wire response; it generally handles auth and supplies tool
errors to the model, but may also forward protocol failures. Do not promise exactly
what every host renders to a model.

## Checkpoints

These are the active **Context Router-only** checkpoints. Each preserves the
current Draft 4 pins and the query/get-only MCP surface.

| Checkpoint | Work and validation | Status |
| --- | --- | --- |
| A. Confirm scope and baseline | Record the CR-only boundary; verify runtime and independent fixture schema contents against the adopted merge; check the amended plan and routing links. | Schema provenance verified; this scope amendment supersedes the former cross-repository sequence. |
| B. Implement and validate the bounded CR change | Tests first for static read diagnostics; document existing UTF-16 limits; protect empty-query admission, generic denials, result packaging and the two-tool surface. Run focused tests, the affected MCP wrapper and independent complete-diff review. | Initial implementation, local checks and independent review complete; authorized review cleanup and renewed validation are recorded below. |
| C. Review the local CR handoff | Inspect the final CR-only diff and this plan. Run documentation checks for this scope amendment; carry forward runtime evidence only while its inputs remain unchanged. Any substantive fix needs affected tests and review. | Lucas authorized a CR-only push and draft PR; local checks passed. |
| D. Qualify CR; keep the PR in draft | Freeze the publication candidate and run all applicable exact-candidate Product CI under the validation policy. Record PR head and test-merge identities; resolve findings and renew affected evidence. | Publication and CI authorized; human merge approval remains separate. No merge, release or live trial. |

The unresolved expired/revoked-token reporting conflict stays open and outside
this delivery. No credential workaround is selected. D3, CR-Q9, C9 and the app,
personal-state and retained-evidence boundaries above remain in force.

## Historical Cross-Repository Checkpoints — Parked

The original six checkpoints below are retained for traceability. Spec work,
upstream coordination and pin adoption are parked; their instructions and gates
do not activate work or block the CR-only checkpoints above. Resuming them requires
an explicit scope decision, including a fresh assessment of upstream changes.

### 1. Record Scope And Coordinate Upstream

Record the accepted plan, review dispositions and baseline in CR. Prepare a
reusable, non-normative hcp-spec packet with the concrete cases, proposed clauses,
artifact changes and acceptance matrix. Prepare exact issue/comment text for review.
Local edits to the current Draft 4 sources/schemas are an unadopted candidate;
do not seed Draft 5 or claim the editor has assigned the contribution to Draft 4.

| Upstream work | Coordination and decision needed |
| --- | --- |
| [#82](https://github.com/loyalagents/hcp-spec/issues/82) | Editor confirms draft/batch and ownership. Decisions unsettled by December 18 are expected in Draft 5 except changes that must ship together. No comments or routing disposition existed at activation. Draft 5 is the planning default, not a locally created draft. |
| [#62](https://github.com/loyalagents/hcp-spec/issues/62) item 4 | Reuse the existing empty-categories discussion; distinguish omission from `[]`. Do not absorb its audit/export/directive questions. |
| [#29](https://github.com/loyalagents/hcp-spec/issues/29) | Coordinate role-safe stored/disclosure/audit examples and legitimate extensions; avoid duplicate example ownership. |
| [#15](https://github.com/loyalagents/hcp-spec/issues/15) | Selected artifacts must fail checks when missing/malformed. This scoped fix must not claim all example-parser defects resolved. |
| [#95](https://github.com/loyalagents/hcp-spec/pull/95) | Reconcile accepted report recipient inputs and category-registry changes before freezing descriptors. |
| [#98](https://github.com/loyalagents/hcp-spec/pull/98) | Reconcile the accepted query ceiling before freezing examples; do not impose CR's current ceiling on reusable artifacts. |
| Reporting authorization | Separately owned editor disposition of HCP §5.2.8 versus HCP §10.4 and MCP 2026-07-28 authorization; do not silently decide precedence or invent credentials. |

Reporting blocker: HCP §5.2.8 requires accepting a token that fails only due to
revocation/expiry until the latest disclosed-copy `useUntil`; §10.4 and MCP require
HTTP 401 for invalid/expired tokens. Exact `{}`, descriptor syntax and valid-credential
examples can proceed with that limitation. Expired-token transport examples,
complete six-tool authorization claims and runtime reporting must wait for an
accepted upstream resolution and explicit adoption. This does not block Q8 or
query/get packaging and does not silently activate broader #90 implementation.

**Local exit:** reviewed packet, exact local base, sole-writer ownership and
acceptance cases; explicit reporting dependency. This permits checkpoint 2.
External coordination and eventual publication/routing remain pending approval
and editor response; they do not block local implementation or validation.

### 2. Implement The Scoped Spec Change

Edit the current Draft 4 candidate's owning §§5, 6, 10 and Appendix A as needed. Use existing
schema generation in `tools/make_schemas.py`, example validation in
`tools/check_schemas.py`, and generated reading pages. Keep reusable tool-descriptor
and exchange artifacts separate from Core schema documents; record canonical
inputs and deterministic generation/extraction commands.

Add six complete descriptors and ordinary/error examples, write completion
examples and exact empty reporting success. Replace the prose-only §10.4 error
text with the matching JSON copy. Preserve adopted write/policy/retry semantics.
Clarify Q8 defaults, explicit denial, empty success and mixed-category withholding.

Acceptance checks must cover:

- All six descriptors, both schema directions, local reference closure, required
  artifact inventory and missing/malformed artifact failures.
- Normal, empty, completion and error branches; reject `{}` as query/get success,
  reporting data, completion on reads/reporting, wrong `isError` and mismatched
  structured/text values. Include ordinary extensions sharing completion member names.
- Role-specific prohibited paths; legitimate nested evidence identifiers and
  profile extensions remain valid. No management alternative in Context Client output.
- Omitted/explicit denied/allowed-only/empty categories; valid purpose admission,
  fully denied grant revocation and mixed-category withholding as behavioral cases.
- Request-only challenges versus stored-policy errors, static validation advice,
  invalid Origin and protocol framing, known commit versus uncertain outcome.
- Valid-credential reporting examples only until the reporting dependency is resolved.

**Exit:** reproducible checked artifacts and scoped behavioral test requirements;
no runtime conformance claim from structural checks.

### 3. Qualify And Land The Spec Change

Freeze the complete candidate. Run focused checker tests, `make check` and
`make pages` for the selected target, generated-output consistency, links and
whitespace. Shared generator changes also need Draft 2/3 regression evidence
without changing their frozen outputs. Obtain fresh independent complete-diff
review and all applicable exact-candidate CI. Publish only when authorized;
human merge is separate. Reporting limitations remain explicit if delivered
scope is partial.

**Local exit:** checked candidate, exact artifact inventory, independent review
and documented limitations. Publication/CI/human merge are a later landing gate;
no waiting for them before independently authorized CR candidate work.

### 4. Reconcile And Explicitly Adopt In CR

Compare the actual upstream merge against `ae20d35…`, including intervening
requirements. Classify each delta as already implemented, a bounded CR change,
or a separately owned obligation. Record old/new normative and materials pins.

Inventory every consumed upstream schema, its deterministic extraction/bundling
and actual content. Compare both `mcp-core-schemas.json` and the independent test
fixture against upstream, not only their revision metadata. Trace changed
definitions through reads, writes, policy, directives, management, fixtures and
import/portability before selecting affected tests. A diagnostics-only CR change
is conditional on that comparison; a new upstream limit requires scope review.

Preserve CR's advertised two-tool subset, supported input fields and output
restrictions. Do not replace its descriptors wholesale with reusable six-tool
descriptors. Upstream extension-positive cases and CR unsupported-field negatives
serve different contracts and need separate checks.

**Local exit:** candidate delta, unchanged-pin provenance and consumer/test
inventory. Proceed with unaffected CR work; do not replace bundles or pins with
unmerged spec artifacts. After upstream landing, repeat the merged-content delta
and adopt only with explicit approval. Changed definitions can broaden validation.

### 5. Implement Bounded CR Changes, Tests First

This bounded local checkpoint may run before upstream coordination/landing.
Write failing regressions before backend edits. Introduce read-specific, typed,
static validation guidance if required; do not expose `AuthorityError.message`
through the shared HTTP handler. Update exact-message assertions only for the
agreed requirement while retaining no-echo/no-challenge/no-false-success-audit checks.

Keep N4 normalization and accepted-input limits stable. Test Unicode length,
whitespace, URI, integers, unknown fields, duplicate/empty/omitted categories and
framing versus HCP arguments. Current JavaScript limits count UTF-16 code units,
where JSON Schema `maxLength` counts code points: 4,097 supplementary characters
fit schema `maxLength: 8192` but exceed runtime 8,192 code units. Describe this
runtime constraint and test the boundary; do not silently broaden accepted inputs
or claim schema acceptance guarantees execution acceptance.

Use exact Node 24.21.0 / pnpm 10.25.0, isolated dependency/build outputs and disposable
HTTPS/SQLite fixtures. The focused `mcp.spec.ts` wrapper covers query JSON, read wire,
read contract, MCP, parity and release cases. Renew affected Q8, text/flag, opaque
error, release and recovery coverage and assert exactly query/get in the actual
tool list. The checkpoint 4 inventory determines additional write/policy/import/
management suites. The pinned official MCP client 2.4.0 checks this bounded peer
exchange, not all six tools or actual host/model rendering. No new live trial.

**Exit:** targeted checks pass, affected findings resolved, remaining final
validation named. Report: "Targeted checks passed; final validation pending."

### 6. Freeze, Qualify And Hand Off

Local finalization milestone: bounded candidate implementation/docs complete,
focused checks passed and known delivered-scope findings resolved, with independent
complete-diff review. Upstream publication/merge, exact-candidate CI and explicit
pin adoption are separate later qualification gates, not blockers to this local
milestone. They must complete before an adoption/merge-ready claim.
Any reporting limitation has an explicit owner and scoped acceptance; do not
describe partial delivery as complete CR-Q7 authorization resolution.

Freeze the candidate; independently review the full base-to-candidate diff and
run applicable exact-candidate Product CI under the
[validation policy](../../../useful/AGENT_WORKFLOW.md#validation-and-context-discipline).
Run docs readers/checkers and links for docs changes. Rerun affected evidence after
fixes; explicitly carry forward only unchanged coverage. No automatic full migration
gate, package build or installed/live test: add one only for a named evidence gap.

Handoff distinguishes upstream resolution, CR adoption and affected-consumer
evidence, with exact commits, pins, tests, CI and remaining limits. No automatic
merge, release or conformance claim.

## Review Dispositions And Execution Record

This section records the earlier cross-repository round. Its spec assignments and
proposed external actions are historical; only the CR-only checkpoints above are
active now.

Sensitive/quality-first profile: authorization, information disclosure and consumer
contracts justified focused independent review. The coordinator owned CR writing;
the separately assigned spec writer owned edits in the spec candidate checkout.
Reviewers were read-only. Requested plan-review efforts were `xhigh` for
`q7q8_protocol_privacy_review` and `high` for `q7q8_consumer_review`, using the
inherited model. Actual model/effort were unobservable, not verified by the request.
Writer runtime model/effort are also unverified; no tier change is claimed.

For that local implementation round, `q7q8_spec_writer` was the sole writer of the
isolated spec candidate (requested inherited model / `xhigh`, actual settings unobservable).
The root coordinator remains the sole CR writer. No cross-repository generated
inputs or pins were shared. The spec assignment is now parked; its previous review
and validation are retained as evidence, not authorization to resume work.

| Review finding | Disposition |
| --- | --- |
| Reporting-auth contradiction | Accepted; checkpoint 1 editor dependency; valid-credential artifacts may proceed, expired-token claims/runtime cannot |
| Empty categories could bypass admission | Accepted; normal authentication, active grant and approved-purpose checks remain |
| Overbroad identifier removal | Accepted; path-specific Context Client rules with positive nested evidence/extension cases |
| Union-only validation and completion member collisions | Accepted; explicit `isError` branch and ordinary extension cases |
| Selected malformed examples silently skipped | Accepted; inventory and negative checker cases, scoped to selected collection |
| Reusable descriptors broaden CR | Accepted; retain application subset and separate acceptance tests |
| Pin metadata mistaken for content provenance | Accepted; deterministic extraction, both copies and all shared-definition consumers |
| UTF-16/code-point mismatch | Accepted; preserve runtime limits, characterize boundary, qualify schema claims |
| Raw shared validation messages | Accepted; typed read-only safe messages; shared authorization handler stays opaque |
| Official peer mistaken for full host/qualification evidence | Accepted; bounded query/get scope, no live trial or migration gate by default |

Activation work used `codex/hcp-q7q8` in isolated CR and spec worktrees, based on
the exact commits above. Shared checkouts and C8 branches are unchanged. The
hcp-spec packet is `docs/proposals/mcp-results-and-query-categories.md`; its
publication text is `docs/proposals/mcp-results-and-query-categories-coordination.md`.
These are local candidate artifacts, not published links or accepted draft sources.

### Checkpoint 1 Local Packet Verification (2026-12-19 UTC)

At the initial packet checkpoint, the five-file packet was prepared and independently
reviewed; checkpoint 1's publication/routing exit remained open and checkpoints
2–6 were pending. No runtime, official draft, schema generator, bundled schema,
pin or retained evidence had changed at that checkpoint.

- CR's full Markdown link check passed across 174 files. Explicit checks of its
  three changed/new documents and the two spec proposal documents also passed.
  Nine local heading/explicit anchors in the new documents were checked.
- All three proposal JSON fences parsed; both structured/text pairs were equal.
  The exact-empty reporting schema, six tool rows and 13 acceptance-case IDs
  were checked. This is proposal consistency evidence, not descriptor or runtime
  validation; the complete generated descriptors are checkpoint 2 work.
- Whitespace checks passed, including the new untracked documents. Searches of
  scripts/apps/CI found no direct readers of the changed plan/question paths or
  asserted headings. Existing general documentation checks still apply.
- With Node 24.21.0, CR's non-runtime contract checker passed against `bfcc96a7…`:
  41 capabilities, 58 GraphQL types, 59 consumers, 19 catalog entries and
  `baseComparison=performed`. Its first invocation lacked `graphql` in the new
  worktree. The successful run used read-only `NODE_PATH` access to already-installed
  GraphQL 16.12.0/Ajv 8.20.0. Package manifests and lockfile are identical between
  that dependency checkout and the reviewed CR base; no install or build occurred.
- Fresh read-only reviewer `q7q8_activation_review` approved the complete five-file
  documentation/proposal diff with no substantive findings, including protocol,
  privacy, consumer boundaries and the stop at editor routing. Requested inherited
  model / `xhigh`; actual settings unobservable. Review covered the substantive
  plan/packet; only this verification record was appended afterward, with that
  carry-forward explicitly allowed by the reviewer.

Targeted documentation checks passed; final validation remains pending. No spec
`make check`/`make pages`, backend runtime suite, package or live trial was run for
this docs-only checkpoint. Exact-candidate CI awaits authorized publication.
The next external actions are the prepared #82/#62 coordination comments; the
reporting issue is prepared for editor routing. None has been posted. The later
local-implementation authorization below supersedes that checkpoint's waiting gate.

### Local Candidate Implementation And Validation (2026-12-19 UTC)

Lucas explicitly instructed this chat to revise the plan and continue local
implementation without waiting for upstream coordination. Publication, pushes
and CR normative/materials pin changes remain pending approval. The work is an
unadopted candidate; upstream routing is a later coordination/landing step.

**CR candidate.** The shared read validator now throws a dedicated typed error
whose public guidance comes only from a fixed field-to-message map. HTTP and MCP
expose that advice for read validation while keeping other authority/input failures
generic. A malformed write control verifies that the shared HTTP refusal handler
does not expose general exception messages. No query selection, grant/rule check,
entry projection, release transaction, normalization or accepted-input predicate
changed. Both MCP tools remain query/get.

Descriptors now explain the existing runtime UTF-16 length limits. JSON Schema
`maxLength` still counts code points; descriptor acceptance is not a guarantee of
request admission. Tests exercise both sides of the query and purpose-description
supplementary-character boundaries without broadening acceptance. Common query
validation advice matches across HTTP/MCP; malformed HTTP URL versions can retain
generic N4 parser refusals while MCP supplies static version guidance. This is
semantic parity, not a claim of universal error-text equality.

**Consumer and provenance assessment.** All nine runtime schemas in
`mcp-core-schemas.json` and all 19 independent test schemas in
`fixtures/spec-93-schemas.json` were compared by parsed JSON value to each original
file obtained with `git show ae20d35…:schemas/2.0-draft-4/<name>`. Both inventories
and revision fields match the adopted merge. Neither bundle changed. Therefore
no new Core definition flows into write/policy/directive/import/management consumers
in this candidate. The affected runtime paths are shared read validation, its
HTTP/MCP refusal adapters and descriptor annotations. Future upstream adoption
still requires the full merged-definition consumer inventory in checkpoint 4.

**Tests-first evidence.** Before source edits, the new field-guidance assertion
failed against the old generic message and the UTF-16 descriptor assertion failed
against a missing description. The new Q8 empty-selection admission/revocation
control already passed. It verifies full empty result/audit, unapproved-purpose and
invalid-token refusal, and refusal after combined rules cover the entire grant.
Existing mixed-category and omitted/explicit denial tests are preserved.

**Validation completed:**

- Frozen backend dependencies installed in this isolated worktree; Node 24.21.0,
  pnpm 10.25.0, Prisma generation and backend build passed. No package manifest or
  lockfile changed. A cached matching Prisma engine was copied to task-owned
  temporary storage to avoid writing the shared cache.
- Four focused Node tests passed after the fix: transport errors; raw query/get
  bounds, safe diagnostics and HTTP query parity; Unicode length boundaries;
  Q8 empty-selection admission. Negative cases retain no echoed canaries, revealing
  challenge, false successful-read audit or new tool exposure.
- The existing `mcp.spec.ts` Jest wrapper passed in 80.993 seconds. It runs
  `query-json`, `read-wire`, `read-contract`, `mcp`, `mcp-parity` and `mcp-release`;
  parity also loads the established read and read-recovery scenarios. Coverage
  includes the pinned official MCP 2.4.0 test peer, full JSON copies, schema/role
  checks, denial boundaries, recovery and final release. This is controlled peer
  evidence, not another live-host trial or all-six-tool runtime qualification.
- The full Markdown link check passed across 174 files; whitespace checks passed.
  The original packet's non-runtime baseline comparison remains unaffected.

Initial attempts blocked by missing offline packages, shared Prisma-cache access,
unbuilt output and sandbox loopback admission were prerequisite failures, not
behavioral regression evidence. Dependencies and isolated engine setup resolved
them; the successful HTTPS tests used disposable loopback/SQLite fixtures under
approved execution. No installed app, personal state or retained evidence changed.

Fresh independent reviewer `q7q8_cr_candidate_review` approved the complete CR
base-to-candidate source/test/docs diff with no blocking findings. Requested
inherited model / `xhigh`; actual settings unobservable. The reviewer confirmed
unchanged admission predicates, limits, authorization/release and pins, scoped
shared-handler behavior, and the intentionally generic HTTP URL-parser limitation.
Only this evidence appendix was added after that review, with explicit permission
to carry its findings forward. Substantive fixes require affected re-review.

Targeted checks passed; final validation pending. CR publication and exact-candidate
Product CI are not complete. Upstream resolution/merge and explicit pin adoption
are parked work, not gates for this CR candidate. Spec candidate validation and
review are recorded in its proposal; the expired-token reporting conflict remains
unresolved. No full migration gate, package build,
live/model trial, additional MCP runtime tool or personal-data expansion is selected.

### Historical Local Handoff And Parked Spec Evidence

The CR implementation is saved in `e23c454812632a1b5501c90613b4d9b1d72173dd`,
following the initial recorded plan in `dbfa573a`. The spec implementation is
saved locally in `024a873dee6a5fc42443478e155926e2cf9bc2c7`; subsequent handoff or
authorization-wording records are documentation only. Both use their separately
owned `codex/hcp-q7q8` branches. Neither branch has been pushed or published.

The spec candidate adds owning-source Q8 clarification, role-specific reusable
descriptors for all six tools and 17 complete response examples, matching JSON
success/error copies, exact reporting `{}`, and selected artifact/CI checks.
Core schemas remain unchanged. Projected disclosure containers are closed under
§7.4 while public content/assertion/evidence extensions and authorized provenance
remain supported. Selected checks reject malformed/missing artifacts, invalid
branches/flags, unequal JSON values and nonfinite non-JSON constants. CI checks
include untracked regenerated files so a missing committed artifact cannot be
silently repaired into a pass.

Fresh spec reviewer `q7q8_spec_candidate_review` found three P2 defects: inherited
MCP input snippets omitted existing Core constraints; query examples used get's
`none` minimization method; and inferred artifact directories could escape an
arbitrary schema output directory. All were fixed with failing-first regressions
and re-reviewed. Inputs now follow existing Core constraints without adopting a
new ceiling or recipient contract; query examples use `lexical` and get uses
`none`; an explicit optional artifact-output argument preserves the existing
Core-only CLI behavior. The final review approved the scoped candidate, carrying
forward unaffected protocol/privacy/output/CI coverage. Requested inherited model
and `xhigh`; actual settings unobservable.

Spec validation: 463 checks and 18 focused tests passed; the reviewer independently
ran the 18 tests and explicit-artifact checker and verified all 22 freeze-file
digests. Draft 2/3 checks passed 36/42 assertions with identical generated schemas.
All 51 generated schema/artifact/page files reproduced identically; 81 affected
Markdown links and whitespace passed. Commands and detailed findings are recorded
in the spec proposal. Evidence-only review records and clarification that routing
may be sought through an authorized proposal/PR do not change tested technical
inputs. No additional backend run is required for those doc-only updates.

### Current CR-Only Handoff

The active candidate contains the bounded CR diagnostics, descriptor descriptions,
regression tests and documentation already described above. It uses the existing
HCP pin and schema bundles. Lucas authorized its push, draft PR and required CI.
Its remaining landing gates are all applicable exact-candidate Product CI and
human merge approval. Keep the PR in draft and do not merge in this task.
Upstream resolution, spec landing and explicit pin adoption are not part of this
candidate's landing gates.

The spec candidate, proposal text, generated artifacts and prior evidence remain
parked and unpublished. No coordination or editor-routing action is selected now.
Future resumption must reconcile the actual upstream state, including #95/#98 and
the unresolved reporting-auth conflict, before any adoption claim. The unchanged
D3, CR-Q9 and C9 gates continue to apply; no app, demo, personal-state,
retained-evidence or live-host changes occurred.

The CR-only scope amendment changes this plan, the alignment index and the Q7/Q8
routing notes only. The full Markdown link check passed across 174 files and
whitespace checks passed; no direct script/app/CI readers of these plan paths were
found. Runtime, test, dependency, schema and pin inputs are unchanged, so the
existing focused-test and technical-review evidence carries forward. That earlier
review did not review this later documentation amendment. No backend rerun, spec
edit, push or publication was performed for the scope correction.

For the subsequently authorized publication round, main was fetched and remains
`bfcc96a7c12bfe0c1356752313feee447b5c5dd1`. The runtime/test inputs reviewed and
tested above remain unchanged; only scope and authorization documentation changed.
The PR will retain exact-candidate CI results and both head/test-merge identities,
without another evidence-only commit invalidating those results. hcp-spec stays
parked; its files and refs are outside the publication operation.

### Authorized Review Cleanup

Lucas authorized the accepted review corrections, affected tests, fresh CI and an
update to the existing draft PR. The prior candidate `709b4f59` passed
[Product CI run 50446858234](https://github.com/loyalagents/context-router/actions/runs/50446858234)
on test-merge `65df8aea89b836ff296e5a797bcaa23cbc8d18c9` against `bfcc96a7`:
nine jobs passed and three were skipped by the affected-suite selector. This is
historical evidence; a changed candidate requires its own CI.

The old system-temporary worktree became unavailable. Its committed source remains
in Git; the cause of the missing checkout is unverified. The same CR branch was
restored in an isolated, ignored worktree outside system `/tmp`, with separate
dependencies and build outputs. No old remnants, app state or evidence were removed.

| Review item | Disposition |
| --- | --- |
| Ambiguous non-whitespace wording | Clarify query/purpose-description text to require at least one non-whitespace character; keep all acceptance predicates and limits. |
| Empty-query audit assertions | Check empty searched/disclosed arrays, purpose and lexical minimization in the existing scenario. Its parity wrapper already exercises MCP and validates matching JSON copies; do not duplicate that scenario. |
| Invalid-Origin call ordering | Add a tools/call that would otherwise get a request-only scope challenge; require the Origin protocol refusal without that challenge. |
| Get validation coverage | Strengthen ref/version envelopes and JSON-copy checks; add HTTP get no-echo cases for unknown fields, unsafe integer versions and malformed URL versions. Check descriptor guidance on both tools. |
| Explicit purpose property | Retain it: object validation narrows the input to a generic record, whose spread alone does not establish the required TypeScript property. |
| CI record | Update the draft PR description with the final head, test-merge and run results; avoid a pass-only commit. |

Tests were extended before the descriptor edit. The focused pre-fix run passed
four checks (including the empty-category scenario over both bindings) and failed
only the new wording assertion. Frozen dependencies, Prisma generation and the
initial backend build used Node 24.21.0 / pnpm 10.25.0.

Finalization for this cleanup is the small source/test/docs diff, the affected
`mcp.spec.ts` and `read.spec.ts` wrappers, documentation checks, independent review
and all applicable exact-candidate Product CI. No full local migration gate,
installed artifact or live host trial is selected. A focused independent reviewer
will inspect the complete candidate, concentrating on the cleanup delta; requested
inherited model / `high`, actual settings unverified. The coordinator remains sole
writer. Unchanged authorization/release, input limits, pins and schema bundles keep
their prior review coverage; new wording and assertions require renewed evidence.
Results and review disposition belong in the PR description. Keep hcp-spec parked,
query/get-only exposure and both HCP pins unchanged, and do not merge.
