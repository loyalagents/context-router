# C8 Protocol Resolution And Context Router Adoption

See the [alignment plan](README.md) for the current checkpoint and prerequisites.
This record tracks adoption decisions. Dated implementation instructions
and earlier assignments apply only to their original checkpoints.

- [CR #226](https://github.com/loyalagents/context-router/pull/226) adopts Draft 4 for the bounded synthetic source. C8 continues. C9 owns qualification.
- Coordination: the original
  orchestrator `01a1b827-ae7c-7b23-9160-d7b69d0ee2b0` retains sequencing
- Initial C8 source base: CR `98fe60ffb21c678b0d955a042ccd034db49299dd` (merged C7c #218)
- Initial C8 upstream spec base: `b790561830702c067cd7810c96ee78dd3d84741c`
- The normative and adoption-material pins both select HCP `2.0-draft-4` at
  [`3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad`](https://github.com/loyalagents/hcp-spec/tree/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad).
- Parent: [alignment plan](README.md), [questions](spec-questions.md),
  [requirement/evidence matrix](gap-analysis.md), [integration reference](../../../useful/HCP_INTEGRATION.md)

## C8a working revision (2026-12-25)

The [reviewed implementation plan](c8a-draft4-adoption.md) records the
39-commit comparison, both review dispositions and checkpoint evidence.
This synthetic slice updates query/get, client grant projection, OAuth errors,
private disclosure history and experimental discovery. The December 18 record
below describes the prior revision. [CR #227](https://github.com/loyalagents/context-router/pull/227)
has also merged. Its explicit empty-category result is superseded by #103.

[C8b](c8b-grants-and-permissions.md) retains the C8a pin and uses fresh
version 5 synthetic stores. It bounds issuance, enforces read and grant
termination, separates Activity from protocol filters and records notice
outcomes per grant. [C8c](c8c-installed-claude-demo.md) verified the
installed Claude Code fixture offline. C8d exercised a [standalone profile](c8d-demo-profiles.md#checkpoint-2a-follow-up-evidence)
and the [synthetic dashboard](c8d-demo-profiles.md#checkpoint-2b-trial-evidence)
with Claude Desktop. These local permissions do not authorize HCP access.
[Grant and recovery checks](c8d-offline-recovery.md)
remain offline. C9 owns broader capabilities and qualification.
Keep #75 and Provider Interop separate. D3 remains required before personal
data and CR-Q9 before sensitive real data.

## Draft 4 adoption (2026-12-18)

This earlier target was superseded by the [December 25 pin](#c8a-working-revision-2026-12-25).

Lucas authorized the final pin change in #226. [Spec #93](https://github.com/loyalagents/hcp-spec/pull/93)
merged at `ae20d35c95ebbd53c5b29956b11cdebcf80475c5` on December 18.
This PR selects that exact snapshot for both the requirements and the matching
guides and schemas. It replaces the Draft 3 normative pin
`2e2939c9bebcefb3bed7bb3522231c0e4d65a315` and materials pin
`b764a058eac15a4cd843892e60473089b2e835bb`. The change reaches CR main only
when a human merges #226. There is no new installed release or conformance claim.

The scope is the synthetic SQLite source, its bounded HTTP and OAuth flows,
General Context person/model entries, management UI and MCP query/get tools.
Agent Interop and Memory Manager remain qualification targets. §18.3 requires
Provider Interop for independent client operators even with a local bridge.

### Verified upstream changes

- #20 updated partner guidance. #49 introduced current write purposes, completion
  and authorized retries, implemented in CR #221. #67 carried these into Draft 4
  and froze Draft 3. #84 marked changes and updated the changelog. The wire
  identifier is `2.0-draft-4`, including the entry schema suffix.
- #90 changed release, expiry, erasure, revocation, notification and reporting
  rules. The [requirements matrix](gap-analysis.md#draft-4-adoption) records
  the handoff checks and assigns the remaining differences. The pin selects
  those requirements even where implementation remains incomplete.
  [#75](https://github.com/loyalagents/hcp-spec/issues/75) remains separate
  work on what write, import and preview outcomes can reveal.
- #93 includes #51's use-policy work. Final head `b07932a5` merged over
  `622d6765`. Both head and merge have the same Git tree
  `f031d0ca87c785e0bb91b7f126cf862d31be3410` as reviewed `418e5c7f`.
  Relative to the initial CR candidate `5b289aed`, the changes are confined
  to §§4, 5 and 17 and the generated specification.

Narrowing someone else's rule transfers no control. A delegate may undo its
own narrowing only back to the prior value while nobody else has intervened.
It cannot remove that person's rule. C8 will revisit the delegate-created rule
later tightened by the person before enabling delegation. Ordinary revisions
omitting `issuerPurposes` avoid the issuer-specific inherited-type check.
A new attested version starts unconfirmed, inherits the principal restriction
and has no mandatory Core confirmation gate. Issuer writes, issuer and
delegated policy administration and attested imports remain unsupported.

### Evidence for the pin change

The merged schema tree `3c27a80f483ec372143efe648a89acac022fd95c`
matches the original candidate. All nine runtime and 19 independently bundled
test schemas matched the corresponding Draft 4 documents by JSON value.
Only their provenance changed. A new test of the actual MCP tool list first
found the old candidate comment. It now checks both inputs, success and error
branches and referenced definitions against the independently pinned revision.
The rebuilt backend passed 77 MCP and HTTP contract cases plus 26 focused
HTTPS cases for writes, recovery, governance and import. No write, disclosure,
storage or authorization rule changed during finalization.

The independent plan review approved this scope. Requested reviewer efforts
were high for the plan, extra high for protocol and authority, and high for
consumers and tests, using the inherited model. Actual settings were
unobservable. [PR #226](https://github.com/loyalagents/context-router/pull/226)
records the final head, independent dispositions and Product CI test merge.
Previous reviews and runs apply only to unaffected behavior.

The dated checkpoints below preserve the targets, decisions and evidence at
the time. This adoption supersedes their pending-merge and pin instructions.

## Draft 4 use policy and correction authority (2026-12-16)

Lucas authorized one source-only CR PR from `d7003662a2c6d01dc5b0128a79383b9212b7d915`.
[CR #221](https://github.com/loyalagents/context-router/pull/221) merged at
`6c2897bf1e1f8d955ca03f97dc490a3bc250c303` with final review and Product CI
on `13cee6d`. [Spec #49](https://github.com/loyalagents/hcp-spec/pull/49) merged
at `324c4ee` with the reviewed `be93049` tree. Earlier freeze notes below are
historical. Both merges preceded the change to the Draft 4 pins.

The dependent implementation initially used [#93](https://github.com/loyalagents/hcp-spec/pull/93)
at `5b289aeded3a1212a73f99266e0459dcebb1585a`, over `622d676` after #67,
#84 and #90. This candidate includes #51 through `9d3a4da`. Assume provisionally
that narrowing another person's rule transfers no control, the inherited-type
issuer check applies when supplying issuer terms, and re-attestation carries no
endorsement and creates no mandatory confirmation gate. Keep issuer writes,
issuer/delegated administration and attested imports unsupported.

The independent authority/persistence and adoption/consumer plan reviewers
approved the sequence below with refinements. One CR writer owns the checkout.
Requested settings were Astra 6.3/xhigh for authority planning and implementation,
Astra 6.3/high for consumer planning, Astra 6.3/xhigh for the fresh authority
review and Astra 6.3/high for the fresh architecture and consumer review.
Actual model and effort settings were unobservable. Reviewers remained read-only.

1. Test first, use a fresh isolated SQLite instance, preserve immutable versions,
   add version-specific rule state and opaque tokens, and retain masked deprecation.
   Refuse prior formats without reset. No legacy upgrade or retained-root trial.
2. Share selected/latest policy evaluation across HTTP and MCP reads, write
   results and retries. Keep projection distinct from stored policy and preserve
   permanent invalidation, including changes to the projected list.
3. Require exact write coverage for corrections, ordinary withdrawals and all
   replacement targets. Inherit principal restrictions and settle replacement
   pairs atomically. Keep conflict rejection a governance act.
4. Select a version for principal administration in HTTP and the source UI.
   Compare latest version and rule token after authorization. Reconcile a lost
   result by rereading. Category management remains entry-wide.
5. Verify portability, activity, audit, recovery, original versus retry release,
   and real transport and browser consumers. No live host or personal data.
6. Freeze the dependent CR candidate for fresh complete-diff reviews and
   exact-candidate Product CI while #93 is open. After a human upstream merge,
   verify its actual content and intervening changes against the assumptions,
   select old/new normative and material targets explicitly, update artifacts
   and renew every affected test, review and CI result before final adoption.

C8 retains the intervening #90 notification, reporting and expiry audit comparison
with the C5 capability owners before C9 qualification. #75 remains separate.
D3 erasure precedes personal-data extension and CR-Q9 precedes sensitive real
data. C9 retains Provider Interop and remaining binding/profile evidence.

The first focused Jest run reproduced four failures before runtime changes.
The old implementation accepted the retired entry schema, refused the Draft 4
write, lacked a version-specific principal read and automatically deprecated a
contradictory same-model assertion.

### Dependent source candidate evidence (2026-12-16)

The application uses fresh schema version 4 synthetic stores. Tests cover refusal
of old formats without modification, per-version rules and persisted tokens,
guarded read/modify/write, blocked-use corrections and withdrawals, exact
replacement authority, masked deprecation and atomic audit/receipt recovery.
Export includes current rules for each supplied version. Nonempty imported
relationships are still rejected, including in history. Exported links preserve
evidence and never authorize a fresh replacement. C5/C8 portability owners must
revisit that limit when relationship import is activated, before C9 claims.

For the #90 read boundary, `read-recovery.test.cjs` and `mcp-release.test.cjs`
check revocation and policy ordering, deadlines across commit and serialization,
and handoff without waiting for a slow recipient. `writes.spec.ts` also prepares
a historical read, changes and restores the effective list on either the selected
or latest version, and proves the old ticket remains unusable even when the
purpose stayed allowed. A set-order-only change preserves the ticket. The same
suite checks matching retained writes across restart and unrelated grants.
At the initial review, the read check on a superseded peer denied every
Context Client retry after deprecation. The amendment below corrects that.

The first seven-suite iteration passed 204 tests and failed 19 while imported
policy rows, old fixtures and selective invalidation were incomplete. The next
passed 222. A later transport pass exposed three retained-evidence fixtures
missing separate policy rows. Those fixtures now copy actual held policy before
appending synthetic evidence versions. One browser startup SIGTERM case failed
once, then passed alone and in the combined rerun. After the compiled backend
build, the first review candidate passed all 345 tests across 27 HCP suites
(`pnpm --filter backend exec jest --selectProjects local-database --maxWorkers=2 --testPathPattern='hcp-experiment/'`)
and all 15 isolated OAuth and source browser tests. The nine runtime and 19
independent fixture schemas were JSON-equal to the named #93 source.

Both fresh complete-diff reviews requested changes. Regression tests reproduced
all seven findings before the corrections. Management withdrawal now returns
the original stable ID on first delivery and keyed recovery. Context withdrawal
keeps its grant-local ref. Content mutations refuse the retired top-level purpose
field, including null. Principal PUT authority failures direct the caller to a
fresh read without asserting an outcome. Approval uses one post-commit clock
decision and a trusted result envelope, so a category extension cannot control
routing. A replacement that reopens a dismissed conflict records detection and
resolution without quarantine. A malformed current entry and its associated
history are rejected together without blocking unrelated valid imports.

After those changes the rebuilt backend passed 202 tests across the six affected
Jest suites (writes, governance, conflict rules/graph, write result and
portability), 17 compiled HTTPS cases including crash/restart, and three
affected Chromium journeys. Unchanged evidence above carries forward only for
unaffected paths. Markdown links, checker tests, changed-source formatting and
whitespace passed. Both reviewers approved `092c6ae1` in
[draft CR #226](https://github.com/loyalagents/context-router/pull/226).

A final authority review note exposed different error handling for principal
PUT paths containing dot segments. Two raw HTTPS regressions reproduced the
misleading refusal and HTML response after commit. The error path now shares
the normalized endpoint match with dispatch. The rebuilt backend passed nine
focused governance HTTPS cases, including both post-commit expiry paths and
subsequent authenticated reads after restart. Both reviewers approved that
delta at `e7ba744c`, carrying forward their unaffected complete-diff coverage.

[Product CI run 49998040696](https://github.com/loyalagents/context-router/actions/runs/49998040696)
then passed backend and native checks but its browser suite passed 178 of 179.
The existing expiry-negative test unexpectedly accepted a zero-day certificate
despite waiting beyond its final second. Its fixture now uses a complete fixed
historical validity interval and a distinct serial. The isolated TLS test passed
with the exact CA, hostname and expiry errors, zero HTTP requests to invalid
servers, and the valid-provider and owned-profile controls unchanged. No
production TLS behavior or assertion was relaxed.
[Product CI run 50000574104](https://github.com/loyalagents/context-router/actions/runs/50000574104)
passed on `5d7b8e8f` (test merge `fa33aea4`), including all 179 browser cases.
No live host, model, installed artifact or personal-data trial ran.

### CR #226 review amendment

Lucas authorized a CR-only correction after two external reviews of `5d7b8e8f`.
One independent plan reviewer checked authority and recovery. The requested
efforts were extra high for that review and the fresh authority review, and
high for the fresh consumer review, all using the inherited model. Actual model
and effort settings were unobservable. The C8 owner is the sole writer.

- For `supersedes`, check the grant-local ref, category read scope, standing
  rules and named write authority across every current category. At commit,
  inherit each known principal restriction even when it prevents disclosure.
  A client can replace an expired, conflicted or deprecated target. CR continues
  to refuse deleted targets for Context Clients. C8 will check that limit at
  adoption.
- Recheck current authority on recovery without requiring the peer to remain
  active after replacement. A separate informational link or proposal still
  requires use permission and a valid deadline, even for the same peer.
  Preserve the original result, copy limits and permanent invalidation.
- The withdrawal acknowledgement contains no purpose list. A change to the
  list alone preserves the acknowledgement while a loss of permission still
  blocks it. Management completion without an entry now says “Change committed”
  and links only to general navigation.

Before the fixes, eight focused SQLite cases and four compiled HTTPS cases
reproduced the failures. All ten SQLite and eight HTTPS cases then passed,
including loss of permission, uncertain commit, crash recovery and HTML expiry.

Both independent reviewers identified a mixed-link retry at `59a4a2f0` that
could overlook a later version's independent deprecation. The authority reviewer
also found that restoring a peer's category could revive a reviewed management
replacement receipt. Tests reproduced both before correction. Recovery now
checks the recorded source and target versions before excusing deprecation for
an informational link. Reviewed replacements track their peers in the existing
grant reference index for permanent invalidation. All 14 focused SQLite cases
passed, including unknown policy at fresh replacement versus recovery.

The [PR](https://github.com/loyalagents/context-router/pull/226) tracks
the amended head, independent reviews and renewed Product CI. Earlier evidence
applies only to unchanged paths.

The amendment at `ee53013e` received both approvals. [Product CI run 50397975876](https://github.com/loyalagents/context-router/actions/runs/50397975876)
passed on test merge `20e6e376` after retrying a Node download timeout in the
aggregate. The [pin change](#draft-4-adoption-2026-12-18) requires fresh evidence.

## External Review Follow-up

Lucas authorized three bounded corrections to CR #221 after the independent Claude
review of `01632b4a7c22ff0b66098bd68afdde487d10f6a3`. The C8 coordinator remains sole
writer in the same managed tree. Spec #49 and all adopted pins are unchanged.

- An earlier receipt encoding without the current recovery proof is opaque-denied
  before exact recovery or mismatch disclosure. The key remains consumed; other
  operations and restart remain usable. No old response is reconstructed and no
  store migration/reset is added. Authentication and request-purpose validation
  still precede key lookup.
- Generic HTTP operational failures use `about:blank` 503 with an outcome-neutral
  explanation and no retry instruction. `subject-unavailable` remains reserved for
  its Core encrypted-trust-domain condition. Authorized `idempotency-unresolved`
  retains its own proof, final release checks and `Retry-After`; MCP is unchanged.
- Relationship/proposal references use current read eligibility for the peer,
  including purpose, target narrowing, lifecycle and standing rules across **all**
  its categories. They do not require permission to reveal every stored category.
  A rule change affecting a known peer's read eligibility permanently invalidates
  retained responses for that affected grant, even if the rule is later removed.
  Unrelated grants retain their responses. The stricter predicate for the written
  result is unchanged.

The bounded plan reviewer `c8_three_fix_plan` approved this direction (requested
Astra/xhigh; actual settings unobservable). Three meaningful new regressions cover
an obsolete receipt through restart, unkeyed uncertainty/closed admission, and a
query/get-issued partial-category reference through create/retry/restart followed
by a denial on its withheld category. They failed before source fixes and pass
afterward; existing uncertain-outcome assertions now require the generic type.
Only disposable test fixtures manufacture the earlier receipt encoding, restoring
its exact production immutability trigger before admission.

Fresh read-only reviewers `c8_three_fix_authority` (Astra/xhigh requested) and
`c8_three_fix_adoption` (Astra/high requested; actual settings unobservable for
both) approved the first two corrections and independently found that the partial
peer fix also needed permanent invalidation after a rule was removed. The extended
HTTP regression reproduced the stale 201 after removal/restart. Policy changes now
compare previous/current read eligibility of known grant references, including
purpose and narrowing, and use the existing affected-grant invalidation mechanism.
The regression now denies exact and changed-body recovery of the consumed key,
permits a fresh authorized key, preserves an unrelated grant's cached response,
and verifies no duplicate mutation audit. The broader consumed-precondition
self-supersession question is not changed. Correction rechecks are part of the
final review below; the PR records final commit-bound receipts.

Finalization is one follow-up commit in #221 after focused write and HTTP consumer
checks, fresh independent authority and adoption/testability review, and renewed
exact-candidate Product CI. Prior browser/source evidence is carried forward only
for unchanged presentation, launch and normal-flow behavior; CI renews applicable
coverage. No full local migration gate or installed artifact is selected. Broader
self-supersession recovery, #38 authority, erasure/directive decisions and C9 remain
separate, with their existing owners and data gates.

## Updated #49 Application Plan (2026-11-27)

Lucas authorized continuation of CR #221 before upstream merge. The managed C8
checkout was reattached; existing uncommitted plans and review snapshots are
preserved. CR source starts at `e737a4cfc899c7ecae547a98259b5372d16d271e`.
The implementation candidate is spec #49 at
`be930499c50bea7c8d551f391cb159c01ed1785d`, still open/unmerged when checked;
its exact-head spec CI run `46093275359` passed. The previously recorded CR CI
covers the earlier contract and does not qualify this revision.

The current normative/material pins above remain adopted baselines. Candidate
compatibility, upstream merge and explicit adoption are separate milestones.
The following checkpoints supersede the older implementation directions below,
without rewriting the dated observations and review records.

1. **Named execution purpose.** Require and validate request `purpose` on create,
   revise and soft withdrawal; authorize action/category/target/purpose together.
   Strip that request metadata from stored entries and record it in the existing
   operation audit. Update explicit person review/approval, its purpose selector
   and controlled staged producers. Keep bounded single-purpose read/write grant
   issuance as a declared C9 residual. Preserve provisional revision/withdrawal
   target-purpose and person-correction policies pending #38.
2. **Completion and recovery.** Establish an ordinary or fixed minimal candidate
   at commit under the caller's role and named purpose; record copy disclosure
   only when a content candidate exists. An otherwise authorized create with
   empty future purposes may commit. Context Client completion is exact HTTP 200;
   authorized management representations retain independent management authority.
   Original known completion and later current-authority recovery stay distinct.
   Exact copy-only expiry yields completion; other ineligibility and expired
   mismatches deny. Preserve current affected-grant invalidation, unrelated-grant
   isolation and permanent invalidation through restoration/restart. A withdrawal's
   own deleted transition is consumed, not a reason to reject its exact retry.
3. **Bindings and uncertainty.** Move soft withdrawal to POST
   `/v2/entries/{entryId}/withdrawal`, updating actual callers. Hard deletion stays
   separately unsupported. Use the existing single-owner synchronous SQLite
   transaction/recovery boundary to distinguish confirmed no effect from unresolved
   keyed outcomes. Typed HTTP 503 `idempotency-unresolved` plus `Retry-After` requires
   applicable authority; it cannot leak a key when authority cannot be established.
   No speculative pending-operation journal, new retention service or retry SDK.
4. **Evidence and adoption.** Backend regressions first, focused consumer/browser
   and crash/restart checks at each checkpoint, candidate schema checks on actual
   outputs, then fresh complete-diff authority/privacy/durability and
   architecture/adoption/testability reviews. Keep read MCP descriptors and
   provisional read/error behavior unchanged. After actual upstream merge, verify
   merged content and intervening changes, explicitly update old/new pins and
   consumed schemas, renew affected checks and exact-candidate Product CI. Keep
   #221 draft until adoption and required validation are complete; no automatic merge.

The coordinator is sole writer. Fresh read-only plan reviewers
`c8_updated_authority_plan` and `c8_updated_adoption_plan` were requested as
`gpt-6.2-astra` at `xhigh` and `high`, respectively; the tool accepted those
settings, with actual runtime settings unobservable. Review dispositions and
checkpoint evidence will be recorded here. Full write-only/multi-purpose issuance,
MCP writes/Provider Interop and qualification remain C9. Remaining #38, #2,
#23/#39/D3 and CR-Q9 questions keep their existing owners and data gates.

**Implementation-plan review:** Both new reviewers approved the four checkpoints
before runtime edits, subject to the concrete regressions now in progress. Their
findings added commit-time role-correct candidate selection and copy audit,
historical relationship authority on changed-key conflicts, precise permission
tracking for original replies versus conservative retained-grant invalidation,
semantic no-op policy comparison, and standing rules on management context-write
grants. Newly conflicted Context Client results receive completion; the older
own-quarantine content exception is being removed under the candidate's lifecycle
rule. A person editor may show a simple saved message, while the authorized
Management Client wire result retains its own disclosure authority. The spec does
not settle #38's remaining correction/revision/withdrawal questions.

**Checkpoint evidence:** Three new purpose regressions failed before the source
fix and then passed; the complete 78-test write suite passed at the named-purpose
checkpoint. The actual HTTP person editor exercised required selection, the second
supported purpose, exact approval and audit with no stored purpose extension.
The new POST withdrawal regression failed on the old DELETE behavior and passed
after adaptation, including an exact retry with one withdrawal event. Four new
completion/copy-expiry regressions and six authority/invalidation regressions were
observed failing and then passed after their fixes. The native-commit uncertainty
HTTP regression failed on the old generic mapping and passed with both live and
expired release authority; reopening recovered one mutation/event. These are
iteration receipts, not final complete-diff review or exact-candidate CI evidence.

**Fresh implementation review and corrections:** `c8_new_authority_review`
(Astra/xhigh requested) and `c8_new_adoption_review` (Astra/high requested) reviewed
the full base-to-working candidate read-only; actual model/effort settings were not
exposed. Both verified all 33 files in the first frozen manifest. The adoption
review independently compared all 13 test-only schemas with exact spec `be930499`.
They requested fixes for relationship authority at the last commit/uncertain-result
boundary, file identity on an uncertain native commit, withdrawal extensions,
historical classification on held replies, and overly broad invalidation from
irrelevant directive selectors or old references outside current grant reach.
The new regressions reproduced these failures before source changes. Corrections
preserve credential versus disclosure deadline errors, use a recovery-authority
proof valid in either possible native commit outcome, share the ordinary data-file
identity check, and compare actual candidate/grant scope. A write that itself
supersedes a required peer cannot emit a key-revealing uncertain outcome.

Before those corrections, 91 write tests and 150 HTTP/persistence/consumer tests
passed. Eight new focused repository regressions now pass; the HTTP fault cases
exercise peer expiry, self-supersession and replaced/missing temporary data files.
The latter restore only their own synthetic fixture file before cleanup. All
source work is confined to the managed C8 tree; no retained trial, personal state,
installed app or OS trust changes are involved. Final correction review, browser
checks and exact-candidate Product CI remain pending at this checkpoint.

**Correction recheck:** The next independent pass found an interaction between
historical and current classification: a destination-category directive must also
invalidate a held result. Both scopes are now compared; full-scope equivalent
directives remain equivalent across otherwise harmless recategorization. Two
failing destination-directive regressions and unchanged/no-directive controls cover
this. Three failing HTTP regressions also required known token/peer expiry during
an indeterminate native commit to retain 401/403, and prevented the known-commit
copy-expiry exception from authorizing a typed uncertain outcome. Final uncertainty
release uses one clock sample. A stale browser conflicted-write expectation was
updated from content-bearing 201 to the contract's exact minimal 200; a separate
first-start SIGTERM browser test is being rerun after a failed open. The preceding
local pass had 151 repository and 154 transport tests green; affected evidence is
renewed after these final corrections. Unchanged consumer and historical coverage
is retained, with no broad local migration gate selected.

**Current direction (2026-11-27):** Lucas asked to revise #49 around a small
contract for authorized requests, truthful outcomes and idempotent writes. The
[small-contract plan](spec-49-focused-revision-plan.md) separates HCP's observable
guarantees from provider storage/coordination choices and gives one caller-action
table. It retains the existing eligible result-candidate recovery promise for this
batch, with the two expressly selected exceptions below; changing delivered bodies
or references to optional otherwise is a distinct #34 contract decision.
HTTP 200 minimal completion remains selected. The
authorized correction pass specifies a single HTTP-only 503
`idempotency-unresolved` problem with `Retry-After`, authorized result recovery
after completion-only success, historical JSON-result equality, and the distinction
between at least 24 hours of duplicate protection and shorter copy eligibility.
Lucas subsequently approved completion-only recovery when original copy expiry is
the sole eligibility obstacle, and optional conservative invalidation of retained
results within an affected grant. Current authority, other eligibility checks,
sticky invalidation, release ordering and unrelated grants' recovery remain.
Reference-only outputs, new write-only handles, further policy relaxations and
erasure-marker rules remain deferred. The prior
[nineteen-card guide](spec-49-decision-guide-2026-11-26.md) is historical review
evidence, preserved unchanged. Neither plan is implemented or adopted by the
existing PR heads. On November 27 GitHub reconfirmed spec #49 open/unmerged at
`38d0c73…` and CR #221 draft/open/unmerged at `e737a4c…`.

**Selected-policy plan review (2026-11-27):** Fresh read-only reviewers
`selected_policy_authority` and `selected_policy_adoption` requested
`gpt-6.2-astra` / `xhigh` and `high`, respectively. The tool accepted those
settings; actual runtime settings remain unobservable. Both approved plan SHA-256
`86557953f195fbadb6b2317dce594006b8b976934cd13705380f9deaa9ae57ef`
and the associated brief/question annotations before this receipt was added.
Corrections made the expiry waiver exact-request-only, preserved opaque denial
before conflict on expired mismatches, scoped the revocation-denial wording to
retries and aligned the active adoption checkpoint. All material findings are
closed within their planning remits; implementation and adoption are not verified.

Selected-policy documentation checks passed: Markdown links across 172 files,
tracked/untracked whitespace and all three preserved review-snapshot hashes.
Consumer searches found no affected executable reader. No runtime checks or new
CI qualification were run; the implementation/adoption gates below remain.

**Latest rereview disposition (2026-11-27):** Claude review A (`d2865033…`) and
review B (`91ccef7f…`) both reviewed the preserved
[aaf53bd0 baseline](spec-49-review-baseline-aaf53bd0.md) and recommended approval
with small corrections. B's supplied text ends after its main findings and
placement recommendations. Neither verdict approves every proposed policy change.

The preceding clarification pass accepted bounded key-reuse guidance after confirmed
no-effect attempts, discarding replay-only content at copy expiry, explicit
presented/historical authority checks, the HTTP-only problem-schema distinction,
and comparison caveats. It preserved required invalidation, duplicate protection,
the selected `Retry-After` requirement and the D3 gate.

| Review proposal | Disposition / owner |
| --- | --- |
| A2 / B1: completion after copy expiry | Selected by Lucas on November 27 for the #49 revision: exact currently authorized retry receives fixed HTTP 200 when original copy expiry is the sole obstacle. This supersedes the earlier selected denial in that case. Completion after restoration or other ineligibility remains unselected. C8 protocol/CR owners implement and adopt it. |
| A1 / B2: broader invalidation freedom | Lucas selected the bounded affected-grant option on November 27: a genuine grant or applicable governing-policy change may invalidate all retained candidates for that grant. Mandatory affected-result invalidation, unrelated grants, sticky denial and release ordering remain. Person-wide unrelated invalidation and revival are unselected. C8 protocol/CR owners implement and document the chosen application policy. |
| A3 / B3: reference-only recovery | Keep full eligible results in this batch; #34 owns any replacement guarantee, schema and write-only identifier authority. A favors changing now; B favors deferral. |
| A5: withdrawal keys become MUST | No change to SHOULD; C8 binding owner revisits before claiming universally recoverable withdrawal. Known support can justify retry; unknown support cannot. This is a new provider obligation, not wording. |
| A4: a Core error on create, revise or withdraw establishes no effect for that attempt | Not adopted as a blanket claim for those operations; C8 Core/binding owner must resolve uncertain-outcome handling across bindings before any such guarantee. The narrow confirmed-no-effect key-reuse case is clarified. |
| B4: remove the post-erasure retry-suppression promise | Not adopted as wording; #23/#39 retain the no-resurrection objective, retention decision and combined-capability gate. No marker permission or fingerprint-retention exception is introduced. |
| B5: authorize only the presented request before non-content replies | Not adopted: it changes the historical-information boundary on mismatches. The existing two authority requirements are made explicit without prescribing internal stages. |

Read-only `rereview_scope_check` and fresh complete-diff reviewer
`rereview_small_diff` requested `gpt-6.2-astra` / `xhigh` and `high`, respectively;
the tool accepted these settings, with actual runtime settings unobservable. Both
approved plan SHA-256
`db38f60fd6862802eb820a6dfae14c392615df129d2d6c6d25ebb8239def28bd`
and the associated brief and exact review snapshot. The adoption review's sole
attribution correction limits A4 to create, revise and withdraw, as supplied;
that correction and this receipt were added after review. No behavior change or
implementation, CI or adoption approval is claimed.

For this rereview clarification pass, Markdown links passed across 172 files;
tracked/untracked whitespace and all three preserved review-snapshot hashes
passed. Consumer searches found no affected executable reader. No runtime tests
or new CI were run; publication and implementation retain their applicable gates.

**First correction-pass review (2026-11-27):** Fresh read-only reviewers
`doc_pass_authority` and `doc_pass_adoption` requested `gpt-6.2-astra` / `xhigh`
and `high`, respectively. The tool accepted the settings; actual runtime settings
remain unobservable. Both approved the corrected plan at SHA-256
`aaf53bd0b441450f379b51041453c0d5941e5318db804ce43bbd7432becbcaa7`.
The caller table now requires known idempotency support after minimal success;
the acceptance checkpoint checks original status and historical JSON values;
and the proposed random/non-content-derived key requirement is explicitly deferred
to #23/#39. Both reviewers also checked the associated question annotation,
baseline snapshot and brief before this receipt was added. All findings are closed
within their planning remits; this is not implementation, CI or adoption approval.

For this documentation pass, Markdown links passed across 171 files; tracked and
untracked whitespace and both preserved review-snapshot hashes passed. Consumer
searches found documentation links and no executable reader requiring additional
tests. Runtime checks and new CI qualification were not run; implementation and
publication retain their applicable exact-candidate validation requirements.

The earlier read-only `small_contract_authority` and `small_contract_adoption`
reviewers requested Astra/xhigh and Astra/high, respectively. The tool accepted
these settings; actual runtime settings are unobservable. They closed material
findings on their earlier planning candidate. Links (170 files), whitespace and
historical-guide integrity passed before this correction pass. Those receipts do
not approve the subsequent corrections. No runtime change, new target adoption or
renewed implementation CI is claimed. The review records below distinguish the
proposal versions and candidates.
Read-only research `independent_protocol_examples` requested Astra/high. Fresh
plan reviewers `focused_plan_authority_review` and `focused_plan_adoption_review`
requested Astra/xhigh and Astra/high respectively; explicit `gpt-6.2-astra`
settings were accepted by the tool, with actual runtime settings unobservable.
Their initial findings refined first-response versus retry behavior, final authority
checks for every revealing retry response, inactive-entry exceptions, erasure
boundaries, client retry instructions and scoped acceptance. Review of the corrected
planning candidate is separate from later implementation approval.

For the November 26 decision guide, fresh read-only advice `revision_options_advice`
requested Astra/xhigh and attribution/scope review `revised_guide_review` requested
Astra/high. The tool accepted those settings; actual runtime settings remain
unobservable. The initial Claude attachment pair (`abad20f2…` and `4da5e435…`)
reviewed the preserved earlier proposal `ba125cd0…`. The first small-contract pair (`1de08229…`
and `d5c8d650…`) both verified the [small-contract baseline](spec-49-small-contract-review-baseline.md)
`e8259bb0…`. They also report reviewing the intervening nineteen-card guide
`e812ee7b…`; those intervening Claude reviews were not separately supplied here.
The guide labels agreement, disagreement and the
remaining decisions without treating review recommendations as user approval.
The fresh attribution/scope reviewer closed all material findings after corrections
to recovery authority, key namespace/binding, crash-uncertainty mapping and review
attributions. It found no remaining material contradictions in the guide or its
assigned checks; this is not runtime, spec-implementation or adoption approval.

## Ownership And Boundaries

The app could not attach the completed C7c checkout because another chat still
owned its registration. After Lucas confirmed C7c was merged, C8 created a fresh
managed CR checkout at `/Users/lucasnovak/.codex/worktrees/hcp-c8-adoption/context-router`,
branch `codex/hcp-c8-adoption`. The separately managed spec checkout is
`/Users/lucasnovak/.codex/worktrees/hcp-c8-contracts/hcp-spec`, branch
`codex/hcp-c8-completion-replay`. Both began clean at the verified upstream bases.
The original CR checkout, completed C7c branch, separately owned encryption branch,
retained C6/C7b roots, installed app, models, personal data and client settings are
outside this work. No live host/model run, reset, release or automatic merge.

This is sensitive cross-repository authority and durability work. Requested
coordinator/writer: Astra/xhigh. Read-only investigators/plan reviewers
`c8_authority_plan` and `c8_adoption_plan` requested `gpt-6.2-astra`/`xhigh`;
the tool accepted those settings, but actual runtime model/effort is not independently
observable. Fresh agents review completed implementation. One writer owns each
worktree; reviewers do not mutate files or shared test resources.

C8 delivers protocol resolution and explicit application adoption. C9 retains
remaining mandatory capabilities and complete binding/profile qualification,
including §18.3 Provider Interop for independent hosts. Withholding a conformance
claim or using a local bridge does not satisfy that requirement. D3 erasure must
be resolved **and implemented before any personal-data extension**; CR-Q9 must be
resolved and adopted before sensitive real data. No historical experiment result
is rewritten as if these later resolutions were available at first adoption.

## Upstream Reconciliation (2026-11-25)

GitHub issue fetches verified all 41 current non-PR issues open, including every
published local question. Searches found only PRs #1, #18, #20, #27, #30, #31 and
#32; none implements the priority normative fixes. `main` remains `b790561…`.
The relevant normative section sources and schemas are unchanged from the CR pin;
intervening changes concern reviewer materials, introduction, guide/roadmap notes,
and checks. Search results omitted state; individual issue fetches supplied it.
Submitted, merged and adopted remain separate statuses.

| Batch / question | Current concrete behavior and disposition | Owner / revisit |
| --- | --- | --- |
| A: #36 / #34 | Known committed writes use a minimal original-channel acknowledgement; later requests require current authority, with permanently invalidated response candidates and retained duplicate protection. Propose one coordinated spec fix and explicit CR adoption. | C8 sole writer now; first implementation batch after plan review. |
| B: CR-Q8 | Omission expands the grant's purpose-approved categories; any later standing-rule denial rejects the whole query. Explicit allowed-only queries can succeed; `[]` is empty success; an entry with any denied category stays withheld. Lucas selected retaining this behavior on November 25. Clarify the ordering, omission versus empty, and safe error distinction. | C8; owning Core text/examples then HTTP/MCP consumer evidence. |
| B: CR-Q7 | Existing query/get use role-restricted schemas and identical structured/JSON text values. Complete public six-tool descriptors and checked success/empty/error examples are absent. Resolve JSON error text and MCP `{}` no-result mapping, preserving Core extension/profile points. | C8; freeze write descriptors after #36/#38. CR continues to advertise only implemented tools; full binding runtime remains C9. |
| C: #38 / CR-Q11 | Exact person corrections bypass the old asserter's purpose veto under separately reviewed authority; principal restrictions and response disclosure remain. Lucas selected a required explicit current purpose for every write and an otherwise-authorized person's ability to save a new assertion with no permitted future purpose, receiving completion only. | C8; choices selected November 25, then independent plan review, owning Core/bindings/schemas and tests-first CR adaptation. Not implemented or adopted by A. |
| CR-Q1 / #2 | Admission, durable audit, irreversible provider handoff and remote receipt remain distinct. No new read algorithm is needed merely to clarify wording. | C8 authority owner before final release/conformance claims; coordinate with A without solving slow physical COMMIT. |
| D3 / #23 / #39 / CR-Q12 | Actual copied payloads/fingerprints, required independently authored reasons, shared audit events and physical erasure require a distinct contract. No purge/key framework is activated by A. | C8 protocol owner; C9 capability owner, accelerated before any personal data. Mandatory hard deletion remains incomplete. |
| CR-Q9 | Applicable directive text and selectors can reveal an otherwise withheld category/association. Dropping a selector or directive alone is not a resolution. | C8 privacy owner before sensitive data: choose informed policy disclosure or withhold the underlying disclosure when required policy cannot safely accompany it. |
| #3 / CR-Q3 | Effective expiry continues while offline; event append and reconciliation cannot occur while stopped. Existing conservative catch-up does not resolve conflicting 24h text. | C8 lifecycle owner before local-provider/C9 durability claims; N3's independent final grant-expiry evidence remains C9. |
| #9 / CR-Q5 / #37 / CR-Q10 | Management inactive reads, immutable content versus current lifecycle, conflict candidates/reactivation and cross-provider ordering need scoped clarification. | C8 lifecycle owner before expanded import/reactivation or C9 Memory Manager claims. |
| #41 / CR-Q13 | Same-token notification retry, strict receiver age, terminal 400 and dormancy remain unresolved. | C8 notification owner before independent receivers or HTTP/OAuth qualification. |
| #42 / CR-Q14 | Dead grants cannot authorize reports or reads; historical report attribution needs a separate authenticated path. | C8 reporting owner before post-revocation reports, real sharing, or full binding claims. |
| #43 / CR-Q15 | Audit attempts are not receipt; empty retrievals have no copy deadline; notice affects only relevant grants. | C8 summary owner before complete summary/Core claims. A must preserve truthful write-attempt evidence. |
| #40 / CR-Q4 | Code+PKCE and rotating refresh do not settle minimum/conditional OAuth flow support. | C8 OAuth owner before C9 profile qualification; no automatic extra-flow implementation. |
| #19/#21/#24/#26 portability | Current synthetic subset preserves restrictions on foreign identity/history, collisions and imported policy/audit. | C8 portability owner before broader import; mandatory selected capabilities carried to C9. |
| #35 pagination | Existing Activity uses authorized snapshot cursors, not offset-based history or credentials encoded in cursors. Upstream consistency/authorization wording remains unresolved. | C8 history owner before full audit/binding claims; C9 retains actual snapshot/cursor coverage. |
| #33 Health | Issuer-attested health records through a provider surface have an unresolved credential requirement. | C8 profile owner before clinical/Health expansion or claim; no clinical producer activated. |
| #4–#8/#10–#17/#25/#28/#29 | Example/schema/checking and role/provenance findings remain open. Select those affected by actual edits, without presenting all as runtime defects or silently relaxing the spec. | C8 adoption owner with each relevant artifact; remaining selected requirements reviewed at C9. #22/#18 encryption remains separately owned. |
| C7b / C7c guidance | A host success requires exact query-ref → get and semantic result checks; historical rule-selector relevance is not effective access, a client action or an exact grant link. | C8 adoption owner: concise examples only if useful beside selected fixes; no new authority fields, skill or generic framework. |
| N4 parser | Duplicate keys, media and UTF-8 handling are explicit tested application choices. | CR owner preserves them; no new protocol parser policy without concrete need. |
| New #44–#48 | Commerce recipients/limits/sensitivity, conversational confirmation and inference-source navigation concern unselected flows. | Orchestrator assigns the feature owner at activation; reevaluate before enabling those flows or an affected profile claim. |

These role owners are responsibilities retained by this C8 step until explicitly
handed off, not unassigned upstream issue lists. Separately owned PR #27 adoption
guidance and #18 encryption investigation are not absorbed.

## Batch A Reviewed-Plan Candidate

**Historical candidate:** this section records the earlier implementation plan.
The November 27 small-contract proposal above guides review of the next revision; this
record and its evidence are retained without retroactively changing their claims.

**Concrete case:** a create commits once, including its required audit, then its
grant is revoked before the original reply. The provider must neither return now
unauthorized content nor imply that the committed operation failed. A later retry
must not gain the original channel's completion entitlement or execute it again.
The selected direction preserves Lucas's C4/C5 choices; it does not reopen them.

1. Define an exact closed Core completion-only object
   `{"outcome":"committed","representation":"not-included"}` for a successfully
   committed create, revision, withdrawal and non-dry-run import whose ordinary
   result cannot be released. Preserve their successful HTTP status (201/201/200/200)
   and MCP success meaning. It contains no resource identifier, version, time,
   standing, policy diagnostics, or resource-specific Location/ETag header. A known
   successful outcome and its required audit must be durable; an audit of a denied
   sharing report, a dry-run, failed transaction or uncertain commit never qualifies.
   Import completion does not assert that every candidate was imported.
2. Bound this entitlement to the original response path. Authorize additional
   representation/headers under current disclosure authority for the original
   grant/purpose for context writes, or the original principal/delegate and scoped
   management authority for import, separately from permission to execute the write
   again. No substitute grant, principal or login continues that entitlement. A write-only
   grant can receive minimal completion; this does not claim CR's current paired
   read/write implementation supports every such grant. Lost replies remain uncertain
   to the caller. No status endpoint, substitute grant, copy renewal or receipt claim.
3. Separate durable duplicate suppression from eligibility to return a response.
   §9.6 keys remain mandatory to accept for HTTP create/revise and recommended for
   DELETE; this batch selects soft withdrawal, not a new hard-delete resolution.
   Import and MCP acquire no new key or automatic-retry mechanism. §9.6 keeps at
   least 24h duplicate protection from successful commit; uncommitted failures do
   not consume a key. It cannot require retaining or
   releasing forbidden response data. Scope keys to the subject/provider, authenticated
   client and capacity; bind the original grant, operation, exact target and raw UTF-8
   body octets (without requiring storage of raw bodies). Another grant cannot make
   the same principal/key fresh. Current attempted-operation authority and historical
   candidate eligibility precede revealing a match or conflict; only then is a changed
   operation/target/body a 409. Invalid evidence is 401; insufficient authority,
   a different grant or an ineligible/discarded candidate is opaque 403. Providers may
   retain longer; clients cannot assume suppression after the retention interval.
4. Preserve affected-context sticky invalidation after effective permission changes,
   including narrowing then restoration, across restart and prepared handoff. A new
   token for unchanged authority is not a permission change. Unaffected grants keep
   their candidates. A presently authorized retry with a discarded/ineligible payload
   gets an opaque 403, never a regenerated result, new mutation or second operation
   audit. Current lifecycle/version/purpose validity and original copy deadlines apply
   to content-bearing Context Client copies. Authorized withdrawal metadata can replay
   after withdrawal; management results do not acquire a Context Client copy clock.
   C5's denial after `useUntil` remains, superseding historical C4 expired-copy replay.
5. Define the retained replay candidate as the role-correct result prepared at
   commit: the eligible representation, or the fixed completion object where the
   original operation has no representation authority (including write-only grants).
   Keep it separate from whether the original channel ultimately returned it,
   minimal completion or nothing. A fresh token under the unchanged original grant
   MUST obtain it while still eligible within the retention interval; arbitrary early
   eviction cannot turn all ordinary authorized retries into denials. Never reconstruct
   it or extend deadlines. Recheck eligibility after serialization at irreversible
   provider handoff, without waiting for drain or remote acknowledgement.
   This makes the existing C4 choice explicit instead of promising original wire bytes.
   A retained completion-only candidate needs fresh current authority over its original
   operation/target/purpose, not read reach; this is historical-result authority, not
   the original-channel entitlement. Do not reexecute one-shot/expectedVersion checks.
   Never downgrade an invalidated content candidate to completion, or upgrade a retained
   minimal candidate after widening. Write-only retry is a proposed interoperable
   consequence; CR's existing paired-grant limitation remains explicit for C9.
6. Keep hard-delete/audit-erasure resolution (#23/#39), slow physical COMMIT and
   mutation-purpose selection (#38) explicit dependencies. This batch must not
   establish a new audit redaction exception, universal infinite key retention, or
   an admission grandfathering rule. Reads retain their own final-release boundary.
   Other governance acknowledgement paths remain separately recorded application
   contracts, outside this batch's normative resolution.

The adoption review identified an affected CR correction: the consumed-import review
path currently loses whether the result is original or replayed. Both JSON and browser
handoffs can consequently use original-channel completion after a retry's authorization
expires while rendering. Carry private original-versus-consumed state to both handoffs;
only original committed import gets the fallback. Preserve authorized recovery of the
existing result, one import event, and the exact review binding. This does not add
idempotency keys to imports or authorize using an expired management credential.

Owning spec changes: §§5/6/7/8/9/10 and Appendix A only where this contract affects
them, `tools/make_schemas.py`, focused positive/negative example checks and generated
pages/schemas. Do not change the shared query/get entry union to admit completion.
Keep Draft 2 output unchanged. Separate the ordinary write result from completion
so the withheld-response path accepts only the exact closed object, regardless of
what an ordinary result's open schema admits.
Hard-delete and dry-run outcomes must be distinguished despite shared schemas.
Tests include ordinary `hardDeleted:true` and dry-run results, valid ordinary results
with matching marker fields rejected **as completion-only** (still allowed as ordinary
authorized entry extensions), and request-bound zero/all-skipped non-dry-run
imports. Exact minimal-schema validity alone does not establish an authorized commit.
No comprehensive conformance framework or unrelated schema repair.

Independent plan reviews approved A after these refinements. The adoption reviewer
approved blob `7a1373abe23d6769a4462d2ba6fdddc0e7c1a165`; the authority reviewer required
the explicit write-only retained-result distinction and exact-object completion check
now incorporated above. Both retain fresh implementation review and qualification.

## Checkpoints, Validation And Adoption

1. **Reconcile and review:** independent authority and adoption reviewers evaluate
   this plan, current clauses and CR behavior. Record decisions/findings; close blockers
   before dependent implementation. Each independently useful repo change uses one PR.
2. **Spec fix:** smallest coordinated source/schema/example/check change. Run Python
   prerequisites, focused negative fixtures, `make check`, `make pages`, local links
   and whitespace; verify historical Draft 2 and generated outputs. Fresh independent
   complete-diff review and exact-candidate spec CI; human upstream merge.
3. **CR adoption:** a dependent patch may be prepared, but no new target is adopted
   until upstream merges and its commit is verified. Record old/new normative and
   materials pins, affected matrix rows and which current behaviors already match.
   Backend behavior changes are tests first. Renew relevant write/replay/authority,
   HTTP/SQLite/recovery and management-result consumer checks; test schemas consumed
   by actual CR outputs. Include refreshed same-grant/unexpired-candidate replay after
   original minimal completion as a positive control. Apply the selected
   [small-contract plan](spec-49-focused-revision-plan.md): exact copy-only expiry
   returns closed HTTP 200; other ineligibility or mismatch with an expired
   historical result still denies. Cover both permitted invalidation strategies
   and unrelated-grant isolation, no deadline renewal, and first-versus-consumed
   import expiry at both actual handoffs.
   Do not silently bundle unmerged descriptors or broaden tools.
4. **Final handoff:** known findings closed, agreed bounded behavior and contributor
   documentation ready, then freeze source and run fresh complete-diff reviews plus
   applicable exact-candidate Product CI. Distinguish spec submitted/merged from CR
   adoption submitted/merged; give concrete next ownership and remaining C9 obligations.

Validation follows the [repository matrix](../../../useful/AGENT_WORKFLOW.md#default-and-exceptions).
Documentation changes need affected readers/checkers. Source protocol/schema work
does not itself select a full local migration gate or installed artifact. Identify
any additional Mac filesystem/recovery gap from the actual patch before selecting
more checks. No installed/native artifact or new human host trial is part of A.
Changed inputs invalidate affected evidence; only expressly unaffected coverage
carries forward. Publication follows a stable reviewed candidate; no automatic merge.

## Batch A Implementation Checkpoint (2026-11-25)

The spec proposal defines the exact completion object and separate response-release
authority, updates HTTP/MCP mappings and §9.6 replay/invalidation, and generates a
separate completion schema without changing read unions or historical Draft 2.
Its source examples and positive/negative checks distinguish an ordinary extensible
entry from the fixed minimal result. This is not upstream merge or CR adoption.

CR records import release context in a private, one-use map only after successful
durable return. Both HTML and JSON handlers consume it at final handoff, after
serialization. The original committed import retains minimal completion if its
final disclosure check cannot succeed. A consumed-review replay still needs the
original live management credential and unexpired exact review. Review expiry
alone does not forbid the authorized original result. Saved ordinary results,
one import event and restart recovery remain intact. No storage schema, retention
or installed-app change is needed.

- Red evidence: all three new consumed-import final-handoff cases returned 200
  instead of required 401 before runtime edits (API serialization, HTML result
  serialization and HTML page rendering).
- Green evidence: all 24 tests in `portability.test.cjs` pass, including existing
  original-response, uncertain outcome, audit failure and crash/reopen cases.
- The focused `writes.spec.ts` and `portability.spec.ts` suites pass 84 tests.
  The new independent token/copy deadline case proves an unchanged grant's refreshed
  token can replay the still-live candidate after original minimal completion, keeps
  its original deadline, and later denies without another mutation/event.
- Toolchain: Node 24.21.0, pnpm 10.25.0; frozen dependency install, Prisma generation
  and backend build passed. Test resources are isolated synthetic SQLite/HTTPS roots.
- Spec `make check` and `make pages` pass using Python 3.11.13/jsonschema 4.26.0.
  Regenerating Draft 2 into a temporary directory matches tracked schemas exactly.
  These are artifact consistency checks, not provider conformance tests.

Fresh independent implementation reviewers `c8_authority_implementation` and
`c8_adoption_implementation` requested Astra/xhigh (accepted by the tool; runtime
unobservable) found the following additional consequences of the selected contract.
These are adoption fixes, not new mutation-purpose or person-correction decisions.

| Finding | Correction and evidence |
| --- | --- |
| Two browser expiry checks could disagree after a known original commit | Shared one-use import release checks both paths; adjacent clock reads now preserve minimal completion. |
| Consumed import review could expire during serialization with its session still live | Final release checks the exact review deadline for recovery; three API/HTML cases were red at 200 instead of 403. Original results remain authorized after review-only expiry. |
| Unavailable final storage admission lost original completion | Known original import retains minimal completion; replay and reused/foreign result objects fail closed. Includes empty committed import, with one durable event. |
| Assertion purpose narrowing then restoration revived old responses | Invalidate affected grant response candidates transactionally before binding the new result. Prepared original/retry, restart, and an unaffected purpose are covered. Equivalent classification sets preserve candidates and existing audit behavior. |
| Final copy deadline was reported as credential expiry | Separate authority and disclosure deadlines; a valid credential with expired result gets opaque 403, while expired credentials get 401. |
| Historical key conflict escaped after authorization expired during response serialization | Bind the conflict privately to its historical authorization and recheck at final handoff. Both deadline cases were red at 409 and now deny without revealing the key. |
| A changed retry could disclose a conflict when its attempted revision/relationship target was rejected or withdrawn | Reuse read-only attempted-operation authorization before selecting the conflict and at final handoff. Eight admission/handoff cases were red, then green; no optimistic-version reexecution or mutation is introduced. |
| Exact retries skipped current relationship-target authority; rebuilding proposals then overchecked historical confidence | Exact replay resolves original relationship/proposal references under current authority at admission and handoff, including their deadlines. It preserves the original proposal and skips new-assertion, confidence-comparison, optimistic-version and one-use execution checks. Rejected/withdrawn and self-superseded targets deny; management recovery after assertion expiry and readable changed-asserter targets remain eligible. |
| Core did not explicitly bind original prepared results to sticky invalidation across bindings | Core now covers unkeyed HTTP/MCP too; the ordering table includes candidate eligibility. HTTP `ref`/`version` wording is limited to content-bearing create/revise. |

The correction tests reproduced each reported runtime boundary before its source
fix. One new audit assertion initially counted fixture-bootstrap events; it now
selects the exact grant and requires one create, preserving the intended assertion.
After this correction batch, the full focused write/portability Jest suites pass
91 tests and the HTTP/browser-handler/crash/restart suites pass all 55 tests.
The reviewer recheck follows this corrected candidate.
The last attempted-target correction adds eight focused cases. The renewed write
suites pass 68 Jest and 23 HTTP/recovery tests; the unaffected 31 portability Jest,
32 portability transport and schema checks carry forward (154 focused tests total). The
401 evidence concerns an admitted session expiring at final handoff. The existing
import admission route's 403 for a non-current management bearer remains a separate
C9 binding-qualification item; this batch does not claim uniform error mapping.
Six observed synthetic HTTP results pass eight validations (ordinary create/revise/withdraw/import,
minimal create/import and their dedicated completion-schema checks)
against the proposed schemas using JSON Schema 2020-12 plus format checking.
The schema check is provisional compatibility evidence, not an adopted pin.

Spec [PR #49](https://github.com/loyalagents/hcp-spec/pull/49) is submitted and ready
for human review, with independent approval and green
[CI run 45734368400](https://github.com/loyalagents/hcp-spec/actions/runs/45734368400).
Its source head is `38d0c73c9b04541b1df0901600f0bc161ae82bc6`, verified base
`b790561830702c067cd7810c96ee78dd3d84741c`, and actual CI checkout/test merge
`34ca607b6aed6904976f342a2d51289dbbbe5ff4`. Schema generation, checks and reading-page
consistency passed on that merge. It is not merged or adopted.

Both fresh independent reviewers approved the complete corrected CR candidate
after the exact-replay resolver correction. The final write Jest run passes 75
tests and the final affected transport run passes 23 tests against the rebuilt
source. Unaffected portability coverage remains 31 Jest and 32 transport tests:
161 focused tests in total. The local
nonruntime contract comparison against `98fe60f…`, links and whitespace pass.
No full local migration gate, installed artifact or new host trial is selected:
the patch changes authorization decisions without changing filesystem, locking,
packaging or installed composition, and isolated Mac persistence/crash/HTTPS
coverage plus applicable Product CI supplies the selected evidence.

CR final exact-candidate CI remains pending; CI will use the committed candidate. Both adopted
pins remain the old values above. A later pin change must identify the verified
human-merged spec commit and any extra delta before renewing affected evidence.
