# CR-Q7/Q8 Implementation Plan

- Status: activated for local implementation; checkpoint 1 packet prepared;
  upstream publication, draft routing and later adoption remain pending.
- Activation: Lucas requested implementation and recording of the reviewed plan
  on 2026-12-18 (local date; 2026-12-19 UTC). Earlier discussion-only restrictions
  are superseded for local work. No publication, merge, live trial, installed-app
  change, personal-state change or evidence cleanup is authorized here.
- Owner: this focused CR-Q7/Q8 chat is sole writer in its isolated checkouts.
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
Preserve C7's N4 parser decisions and query/get-only MCP exposure. Publishing
reusable six-tool descriptors in hcp-spec does not activate six tools in CR.

One cohesive change per repository, with internal checkpoints, is the intended
delivery. Land upstream first, then explicitly adopt its verified merged revision
and qualify affected CR consumers. Independent preparatory artifacts may proceed
without moving pins. Do not call a local proposal an adopted protocol contract.

D3 must be implemented before any personal-data expansion. CR-Q9 must be resolved
and explicitly adopted before sensitive real data. #90 application follow-through,
#75, D3, CR-Q9 and C9's full runtime coverage, Provider Interop and qualification
remain separately owned. Existing app, demo, C7 host receipts and retained evidence
are outside this work.

## Agreed Decisions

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

### 1. Record Scope And Coordinate Upstream

Record the accepted plan, review dispositions and baseline in CR. Prepare a
reusable, non-normative hcp-spec packet with the concrete cases, proposed clauses,
artifact changes and acceptance matrix. Prepare exact issue/comment text for review.
Do not edit official draft sources or seed Draft 5 before routing is confirmed.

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

**Exit:** reviewed packet; confirmed target/base, owners and acceptance cases;
explicit reporting dependency. External coordination remains pending publication
authorization and editor response. Checkpoint 2's draft-specific changes depend
on this exit; preparation is not fulfillment of that dependency.

### 2. Implement The Scoped Spec Change

Edit the selected draft's owning §§5, 6, 10 and Appendix A as needed. Use existing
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

**Exit:** verified upstream merge, exact artifact inventory, resolved delivered-scope
review findings, CI evidence and documented limitations.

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

**Exit:** reviewed adoption delta, exact provenance and consumer/test inventory;
pin change only to a verified merge with explicit adoption authorization.

### 5. Implement Bounded CR Changes, Tests First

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

Finalization milestone: verified upstream merge and explicit adoption selected,
bounded implementation/docs complete, known delivered-scope blockers resolved.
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

Sensitive/quality-first profile: authorization, information disclosure and consumer
contracts justify focused independent review. The coordinator is sole writer;
reviewers are read-only. Requested plan-review efforts were `xhigh` for
`q7q8_protocol_privacy_review` and `high` for `q7q8_consumer_review`, using the
inherited model. Actual model/effort were unobservable, not verified by the request.
Writer runtime model/effort are also unverified; no tier change is claimed.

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

Activation work uses `codex/hcp-q7q8` in isolated CR and spec worktrees, based on
the exact commits above. Shared checkouts and C8 branches are unchanged. The
hcp-spec packet is `docs/proposals/mcp-results-and-query-categories.md`; its
publication text is `docs/proposals/mcp-results-and-query-categories-coordination.md`.
These are local candidate artifacts, not published links or accepted draft sources.

### Checkpoint 1 Local Packet Verification (2026-12-19 UTC)

The five-file packet is prepared and independently reviewed; checkpoint 1's
publication/routing exit remains open. Checkpoints 2–6 are pending. No runtime,
official draft, schema generator, bundled schema, pin or retained evidence changed.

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
reporting issue is prepared for editor routing. None has been posted.
