# HCP Draft 3 Adoption Questions

Use the [C8 resolution brief](c8-resolution-brief.md) and the
[Draft 4 matrix](gap-analysis.md#draft-4-adoption) for current decisions.
These question IDs preserve the original Draft 3 assessments and later
dispositions. See the [alignment plan](README.md) for active work.

**C8b local decisions.** [C8b](c8b-grants-and-permissions.md) treats
relinquishment as idempotent after authentication. A revoked bearer fails
authentication. An independently authorized management retry returns 204.
The source privately records observed notice acknowledgement time so a
later audit append cannot extend a copy deadline. The orchestrator should
revisit both decisions before C9 if the binding clarifies retries or external
consumers need to reconstruct that cutoff. No upstream change requested.

**December 25 update.** [C8a](c8a-draft4-adoption.md) selects a later
Draft 4 working revision. It supersedes the earlier empty-category success
case. Reusable spec work remains parked.

**December 18 disposition.** [CR #226](https://github.com/loyalagents/context-router/pull/226)
adopts [Draft 4 at the #93 merge](c8-resolution-brief.md#draft-4-adoption-2026-12-18)
for the synthetic source. Earlier Draft 3 findings, submissions and dated
decisions below describe the contracts in use at the time.

- CR-Q11 (#38) separates the named write purpose, version-specific use rules
  and release authority. An authorized correction or withdrawal can proceed
  when use is blocked. The principal can edit one version's rule independently.
  Issuer and delegated operations remain outside this implementation.
- CR-Q1 and CR-Q2 use the merged #49 completion and retry rules and #90 read
  handoff boundary. CR-Q3's stopped-time question and CR-Q12–Q14 now have
  upstream requirements. See [#90 implementation gaps and owners](gap-analysis.md#intervening-draft-4-requirements)
  for expiry, erasure, notification and sharing reports.
- C8 retains CR-Q7 descriptor work, the CR-Q8 whole-query denial when an
  omitted category set would include a denied grant category, and N4 parsing
  until deliberately changed. CR-Q9 must be resolved and adopted before
  sensitive real data. #75 remains separate.

**Earlier reconciliation (Draft 3).**
On November 25, all published questions remained open and upstream main
`b790561830702c067cd7810c96ee78dd3d84741c` retained the relevant pinned normative
clauses and schemas. C8's first proposed fix addresses #36/#34; submission and merge
are not adoption. Lucas reaffirmed CR-Q8's whole-query denial. For CR-Q11, he
selected an explicit required current purpose for every write and an otherwise-
authorized person's ability to save an assertion with no permitted future purpose,
receiving completion only. Those choices still require a reviewed implementation
and explicit adoption in the next batch.
The earlier baseline, findings and decisions below retain their historical scope.

**Later C8 selections (2026-11-27):** Lucas approved the
[current #49 plan](spec-49-focused-revision-plan.md) returning the exact HTTP 200
completion result on an authorized exact retry when original copy expiry is the
sole failed eligibility condition. He also approved optional conservative
invalidation of retained results within a grant affected by a genuine permission
or applicable governing-policy change. Unrelated grants, mandatory invalidation,
no revival after restoration and release ordering remain protected. These choices
supersede the older blanket expired-copy denial and precise-only retained-result
rules for the planned revision; they do not revise historical observations or
claim implementation, upstream merge or CR adoption.

**November 27 implementation plan.** CR #221 targeted the then-unmerged #49 candidate
`be930499` under the [updated application plan](c8-resolution-brief.md#updated-49-application-plan-2026-11-27).
It requires current purpose and POST soft withdrawal, distinguishes completion from
role-specific content disclosure, and applies the selected copy-expiry and affected-
grant rules. The brief records tests and reviews before the pin change.
Management disclosure remains independently authorized, so an authorized
person's no-use assertion can have a full management result even when the UI shows
only a saved message. At that point #38's other correction questions remained open.

- Status: CR read-revocation contract selected; dormant-expiry deadline discrepancy open; C1 evidence/guidance and later portability issues submitted; no adopted spec resolutions
- Recorded: 2026-11-07
- Draft: **2.0-draft-3**, normative baseline
  [`2e2939c9bebcefb3bed7bb3522231c0e4d65a315`](https://github.com/loyalagents/hcp-spec/tree/2e2939c9bebcefb3bed7bb3522231c0e4d65a315)
- Reviewed repository head:
  [`b764a058eac15a4cd843892e60473089b2e835bb`](https://github.com/loyalagents/hcp-spec/tree/b764a058eac15a4cd843892e60473089b2e835bb);
  specification sources and schemas are unchanged from that baseline
- Origin: Context Router's [source gap analysis][cr-analysis] and
  [proposed alignment plan][cr-plan], assessed at
  [`ca5dd77b8953b660b8e2d916d645ef690cdaf8bd`](https://github.com/loyalagents/context-router/tree/ca5dd77b8953b660b8e2d916d645ef690cdaf8bd)

These notes stay in Context Router while we test how well the existing HCP
specification, schemas, and guides support adoption. They record source-review
findings, synthetic cases, and possible resolution directions; they are not
observations from a qualified HCP integration. C1–C5 and the bounded C6 source slice
merged in #204–#209. The [November 19 record](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#demo-first-continuation-2026-11-19)
covers CI and the bounded human correction journey. The [November 21 handoff](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#c6-demo-ui-merge-and-c7a-planning-2026-11-21)
records the C6 UI merge in #211. By November 25, [C7a](c7-read-brief.md)
and C7b had merged and C7c Activity was active. [C7c later merged and C8 began](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#c8-activation-and-c7c-merge-2026-11-25).
See the [alignment plan](README.md) for current scope and deferred checks.
Earlier assignments and publication permissions do not carry forward.
Normative text governs examples and schemas.

Use the existing materials first; distinguish application adaptation from a
specification/guidance gap. Record a safe provisional contract and evidence limits
before affected synthetic implementation. A normative answer or merge for every
question is not a prerequisite for C6 UI work or a bounded C7 experiment. If no
safe contract can be selected, block that capability and escalate earlier.
D3 erasure resolution/implementation precedes any personal-data extension;
CR-Q9 resolution and explicit adoption precede sensitive real data.

### C7c Activity Adoption Findings (2026-11-25)

**Application adaptation:** pinned §8.1–8.4 and §3.9 already specify the selected
event families, participants, person-facing filters and append-only durability.
The existing producers cover this slice. C7c maps them to readable management
Activity without new recording or retention semantics. Focused tests exercise
exact grant joins, old/new classification, retained pagination and interrupted
read attempts; see the [C7c implementation contract](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#c7c-activation-and-reviewed-implementation-contract-2026-11-25).

**Guidance opportunity for C8:** a standing rule identifies operator/category/claim
selectors rather than one affected client. CR presents historical grant-selector
matches derived from prior issuance/lifecycle records and labels them separately
from effective access and actual use. An example could help adopters avoid joining
old events to current registrations or interpreting arbitrary imported extension
fields as provider-authored attribution. The concrete regressions live in
`audit-summary.spec.ts`, `activity-presentation.spec.ts` and `governance.test.cjs`.
CR's JSON audit and export share this client relevance filter, while returning
original records without derived participants or match-reason metadata. A policy
match must not be interpreted as an action by that client or an exact grant link;
the readable attribution labels are specific to Activity. The smallest potential
upstream change is an explanatory example, not a new event or authority field.
C8's orchestrator owns its relevance/disposition alongside the existing questions.
No normative amendment, reusable framework or upstream publication is justified
as a prerequisite here; `hcp-spec` and both pins remain unchanged. C9 still owns
complete selected-package evidence, including full audit/export/retention duties.

### Current Question Routing

| Owner / trigger | Work and completion boundary |
| --- | --- |
| C6 UI owner, at selected controls | Reuse exact reviewed write and release authority under current #36/#34/#38 interpretations. Add usability and failure evidence; do not call these local choices normative resolutions. UI can proceed without C7 or all upstream merges. |
| C7 binding owner, before affected implementation/trial | Fix and test provisional CR-Q7 output/error/no-result contracts for selected tools, CR-Q8 omitted-category defaults and N4 query media/duplicate-key handling. Initial query/get does not require implementing unused write/report tools. Preserve role/grant separation, final disclosure, truthful completion and no uncertain mutation replay. |
| C8 orchestrator with assigned spec and CR owners | Prioritize #36, #34, CR-Q7, CR-Q8, #38 and feature-relevant questions below. For each concrete case, compare options, decide, produce the smallest justified spec/schema/example/check/guidance/tooling fix, review/merge separately, then explicitly adopt the target and realign CR/consumer contracts with affected tests. An issue list alone is insufficient. No speculative skill or change solely to match CR. |
| C9 capability/qualification owners | Complete mandatory C5/C6/C7 gaps and resolve selected-capability requirements before claims. Nonrelevant issues may defer with owner/revisit; submitted/merged/adopted remain distinct. Old C8 qualification references below map to C9, not the new resolution phase. |

The pinned §18.3 Provider Interop requirement still applies to independently
operated clients. C7's selected-host experiment is incomplete against it; “no
claim” is not compliance, and bridge locality is not first-party operation.

| ID | Kind | Decision or correction needed |
| --- | --- | --- |
| [CR-Q1](#cr-q1) | Ordering clarification | Revocation across admission, commit, and response delivery |
| [CR-Q2](#cr-q2) | Requirement interaction | Idempotent replay after erasure or authority changes |
| [CR-Q3](#cr-q3) | Deployment clarification and deadline conflict | Individual operators, local discovery, and dormant providers |
| [CR-Q4](#cr-q4) | Support requirement clarification | Minimum and conditional OAuth grant types |
| [CR-Q5](#cr-q5) | History clarification | Lifecycle changes without content versions |
| [CR-Q6](#cr-q6) | Editorial/example consistency | HTTP success framing and stale minimization-test wording |
| [CR-Q7](#cr-q7) | Binding artifact clarification | Complete MCP outputs and no-result success |
| [CR-Q8](#cr-q8) | Request-scope interpretation | Omitted query categories after a partial standing-rule denial |
| [CR-Q9](#cr-q9) | Requirement interaction | Directive delivery can reveal withheld categories |
| [CR-Q10](#cr-q10-conflict-candidates-across-quarantine-and-reactivation) | Lifecycle interpretation | Conflict candidates across quarantine and reactivation |
| [CR-Q11](#cr-q11-mutation-purpose-and-person-corrections) | Mutation authority | Purpose-restricted person corrections |
| [CR-Q12](#cr-q12-erasure-and-append-only-personal-audit) | Requirement interaction | Content-bearing audit versus hard deletion |
| [CR-Q13](#cr-q13-notification-retry-age-and-dormancy) | Delivery interaction | Same-token retry versus token-age recommendation |
| [CR-Q14](#cr-q14-sharing-reports-after-authority-loss) | Attribution/authority gap | Reporting an already-completed share after revocation |
| [CR-Q15](#cr-q15-disclosure-summary-history-and-multiple-grants) | Summary interpretation | Attempted delivery, write results and multiple grants |

<a id="cr-q1"></a>

## CR-Q1: Revocation Ordering For In-Flight Work

**Source:** [§6.2.2, revocation propagation](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s6.md#622-revocation-propagation),
with [§6.2.3, notification](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s6.md#623-revocation-notification).

The existing rule requires immediate invalidation, current-grant checks on every
request, and no successful request under that evidence after revocation completes.
The question is the observable ordering of success, not whether an otherwise
unexpired token can authorize a new request after revocation.

**Cases:** a request passes its authority check, then revocation completes while
inference or storage work continues. Does a subsequent write commit or read
response fail? Separately, a mutation commits before revocation completes but its
reply has not been sent. May the committed result be acknowledged afterward?
What happens when bytes have already begun to reach the client?

**Requested clarification:** define the relevant boundary among admission,
authorization, durable commit, disclosure release, and response transmission.
Specify outcomes for already-committed mutations without implying that cancelling
a request can undo a committed change. Distinguish provider access revocation
from the notified recipient's obligations for copies already received.

**Possible direction:** add binding-neutral concurrency scenarios with an explicit
ordering rule. Leave locking, cancellation, and storage mechanisms to providers.
CR has now explicitly selected the read-release behavior in the C0 scope record,
rather than inheriting session admission semantics. The upstream clarification
and the later mutation/commit question remain separate work.

<a id="cr-q2"></a>

## CR-Q2: Idempotency After Erasure Or Authority Changes

**Sources:** [§9.6, idempotency](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s9.md#96-idempotency),
[§5.4.2, hard deletion](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s5.md#542-hard-deletion),
[§7.4, disclosures](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s7.md#74-disclosures-to-context-clients),
[§7.6, use-until](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s7.md#76-use-until), and §6.2.2.

**Case:** create succeeds with key K. The person hard-deletes the entry. Within
24 hours, the client retries the identical request with K. Section 9.6 requires
retaining and returning the original response, while §5.4.2 requires the entry
to be unrecoverable and never returned again. Deleting the key alone could allow
the retry to create the entry anew.

**Requested clarification:** state precedence and a replay outcome that preserves
erasure and prevents recreation. Is a content-free operation tombstone and a
defined error the intended response? Define which actors, grant, operation, and
target partition the key namespace.

Also specify replay behavior when the original grant has expired or been revoked,
policy has narrowed, or the original disclosure's `useUntil` has passed. Current
authorization remains required; a cache lookup must not bypass it. Returning an
expired disclosure is not automatically permission to use it, but the expected
wire result needs to be explicit. Section 9.6's reference to original `id` and
`record.version` also needs to account for Context Client disclosures using `ref`
and `version`.

**Possible direction:** define a replay decision table and tests for normal retry,
changed body, changed authority, expired copy, and erasure. Specify which response
content can remain in an idempotency cache after hard deletion. Clarify the MCP
retry policy separately: its tools have no corresponding idempotency-key input
in this draft, and an HTTP header does not automatically cover MCP retries.

This answer is needed before designing durable response caches and erasure;
providers should not silently choose between resurrecting content and violating
the retry contract.

### C4 Investigation And Proposed Disposition (2026-11-09)

**Decision status (updated 2026-11-13): Lucas selected permission-change cache
invalidation and a minimal successful acknowledgement of a known committed write,
with separate current authorization of response data.** The remaining
hard-erasure proposal belongs to C5 and is not adopted by the permission decision.
Pinned source inspection confirms the erasure counterexample is a real requirement
interaction, not a missing implementation trick. Section 9.6 unconditionally requires
the original response for at least 24 hours; §§5.4.1–5.4.2 require erased entries to
be unrecoverable and never returned. Revocation (§6.2.2), standing rules (§6.3),
withdrawal (§5.2.5) and content expiry (§4.2.4) also constrain later responses.
Neither the pinned schemas nor the adoption-baseline guides provide precedence.
The `create-result` schema correctly permits a disclosure; §9.6's `id`/
`record.version` wording does not override Context Client `ref`/`version` privacy.

**Selected permission rule (2026-11-11).** Lucas directed: reset the cache when
permissions change; someone who loses access cannot see the previous response.
This is denial of access to a result, not a replacement result or a reversal of the
original operation. Invalidate the affected authorization context's replay payload
when its effective permissions change, including revocation or policy/narrowing
changes. Do not reset unrelated grants/clients. A refreshed token for unchanged
authority is not itself a permission change.

“Reset” drops the cached response payload but preserves the durable record that
the operation already committed, its key and original authority/operation/target
binding. Preserve only the non-response metadata needed for duplicate suppression
and authorized conflict handling; the keyed body fingerprint remains subject to
the separate C5 erasure inventory. Removing the whole record would permit duplicate
execution. Permission-change acknowledgement must not precede durable invalidation
of affected replay eligibility; recovery must not resurrect discarded payloads.
Coordinate invalidation with the same serialized authority/store boundary. Later
restoration or widening does not restore the discarded response or make its key
fresh. A separate, currently authorized read or management inspection may inspect
retained entry/history data; it cannot regenerate the old retry response.
A prepared cached replay must recheck durable invalidation before handoff, even
when permissions were narrowed and then restored before it resumes. This is
logical cache invalidation, not physical SQLite page/journal erasure.

Check authentication and current operation/result authority before exposing a
ledger match, conflict or result. Unauthorized callers receive no key/result-existence
details. Denial bodies never echo old content or assert committed/rolled-back state;
this does not promise that an otherwise-authorized caller cannot infer anything
from duplicate-suppression behavior. This rule separates
duplicate suppression from response access. §9.6's unconditional response-retention/
replay wording still needs upstream clarification; the selected CR rule is not a
conformance claim. Lucas explicitly authorized an issue update for this decision;
the existing [hcp-spec #34](https://github.com/loyalagents/hcp-spec/issues/34#issuecomment-6817416594)
now records this feedback in a posted, verified comment. No specification source
or pin change is authorized.
For an authenticated, otherwise-authorized identical retry whose response was
invalidated, select generic 403 `scope-denied` as the CR experiment mapping: current
permission does not authorize the discarded historical response. Do not invent a
410 outcome, classify an identical body as a 409 conflict, or use a transient 503
that suggests waiting can restore it. Upstream error semantics remain open in #34.

**Separate erasure recommendation:** erasure wins over cached content release,
and an erased operation never reexecutes through its old key. A content-free
consumed-key marker remains a **proposal** under
[hcp-spec #23](https://github.com/loyalagents/hcp-spec/issues/23), not an accepted
upstream answer or permission to implement C5 erasure now. Ordinary permission
invalidation is not hard deletion of all provider-held entry/history content.

| Case | Proposed observable behavior | Durable state and evidence |
| --- | --- | --- |
| First execution with new key | Validate current authority/input; atomically commit mutation, all required transition events, refs and candidate status/body; respond 201 for create/revise, 200 for withdraw, using the original-request completion-only fallback below when representation release is denied | One operation and one set of required events, never a separate uncommitted response cache; response receipt is not promised |
| Concurrent identical retry | Serialize on the owned store; winner commits once, follower returns the original eligible response | No second version, mutation or replay audit; intentional concurrent fixture demonstrates both orders |
| Same namespace/key, different body | 409 `idempotency-conflict` after authentication/current operation authority checks | Change nothing; no body echo and no mutation event |
| Same client/key, different operation or target | 409 `idempotency-conflict` after current authority checks, even when the JSON is identical | Operation and target are bound to the original receipt; changed routes do not create another operation |
| Committed mutation, lost reply | Retry the same key/body under the same authority; return the original eligible response | Commit remains true even if no bytes were received; original event never claims receipt |
| Restart before/after commit | SQLite rollback or committed operation/result recovery; retry performs first execution only when no operation committed | Owned process kill/reap/reopen and repeated-reopen proof; never infer rollback from a missing network reply |
| Revoked/expired grant or expired token | Current invalid evidence fails with 401 `invalid-token`; never return cached content or transfer the request to another grant | Permission loss invalidates the affected replay payload; preserve committed state/audit and duplicate suppression. Token expiry alone does not change an otherwise valid grant; a fresh token for that unchanged grant may retry |
| Effective permissions changed, including policy/purpose/reach narrowing or later restoration/widening | Reset affected response caches; insufficient current authority receives 403 `scope-denied` without revealing existence or the cached result. An otherwise-authorized retry whose payload was invalidated also receives a generic denial, never reconstructed success | Durable invalidation survives restart; keep consumed key/binding and permitted conflict metadata, never reexecute. Unaffected grants/clients keep their eligible responses. Selected CR behavior, not a resolved §9.6 requirement |
| Later non-active lifecycle (including conflict/deprecation/withdrawal/content expiry) | Proposed context rule remains 403 `scope-denied` without revealing existence or the cached result | No replay/recreation; original mutation and its immutable event remain. Context content replay requires current active lifecycle; lifecycle/erasure treatment is distinct from permission-cache invalidation |
| Response `useUntil` passed, but authority/content remain eligible | Return the exact original response and original past deadline; the copy is unusable. A separately requested authorized GET may issue a fresh copy and its own read event | Do not refresh the deadline, regenerate standing or silently issue a fresh read on retry. §7.6 constrains client use; it does not expressly forbid this expired original response |
| Future C5 hard deletion within retry retention | Destroy response and body-derived fingerprint along with other erased content; retain only a consumed-key marker sufficient to refuse that retry with a generic denial | Proposed C5 prerequisite: atomic purge/marker and recovery prevent the key becoming a fresh create. No content, version document or reconstructable body survives in the marker. No hard-delete API or physical erasure claim in C4 |
| Unkeyed create/revise | One attempt only; a lost response is uncertain | No automatic client/MCP replay. The header is accepted, not made universally mandatory; exact retry safety applies only when supplied |

**Key/equivalence choice for review.** Partition by store/subject, credential
capacity, authenticated client and key. Bind the original grant (or explicit
management write authorization), operation and target (`create` collection versus
exact revise/withdraw target) immutably to that receipt. A fresh token for the same
valid grant can retry; another grant cannot retrieve or automatically reexecute
the old operation. It receives a generic authority denial, not a fresh namespace.
No grant union, body-selected actor, or cache lookup before credential validation.
Bind the key to the exact decoded route target and
exact UTF-8 request-body octets; whitespace/key-order differences count as different
bodies. This is a conservative literal interpretation of “identical body”, not a
claim that the draft mandates JSON canonicalization. Preserve original request
semantics; do not compare provider-normalized/defaulted content. Store a keyed
fingerprint, never a second raw request body. Reject malformed/duplicate key headers.
Uncommitted validation/authority errors reserve no key. A committed result survives
transport failure, and a retry checks its ledger before applying expectedVersion
again, so its own successful revision is not mistaken for somebody else's write.

Retain successful keys and permitted keyed fingerprints for the isolated
experiment's lifetime (therefore at least 24 hours), without background pruning or
backups. Retain exact response status/body only while replay eligibility has not
been invalidated by a permission change; discard affected payloads on invalidation.
This explicitly departs from unconditional content-response retention in §9.6.
Store no bearer tokens or cookies in these records. The cached
body is sensitive content in the authoritative store, included in C5's erasure
inventory. The replay source is the durable candidate status/body, independent of
which variant reached the original channel. A minimal original acknowledgement
never overwrites or reconstructs that candidate. A fresh token for the unchanged
grant may replay a still-eligible candidate after the first request's token expired;
an eligible expired-copy replay retains its past useUntil even if the original
handoff used the minimal fallback. This is an additional explicit departure from
§9.6 exact-original-wire-response replay. Test both cases across restart. Permission
invalidation still permanently removes the candidate; no fallback-triggered second
durable transaction is added. Response snapshots preserve original standing, refs,
version and deadline even after a later revision. Current authorization must still
cover that result's categories/purposes and immutable version, with any current
management narrowing. Context content replay requires both current active lifecycle
and current/selected-version authority, purposes and validity, including later
conflicted/deprecated states. Never silently reproject it into a different successful body.
Future hard-deletion markers must not retain the body fingerprint; a new key under
a fresh affirmative authorization is a new operation, not resurrection by retry.
This is not a claim to prevent a person deliberately making the same statement anew.

**Selected original-request completion contract (2026-11-13).** An authorized
write includes the limited entitlement to learn that this operation committed on
its original request channel. Once durable success is known, preserve the successful
status even if revocation, expiry or narrowing prevents release of the representation.
The C4 fallback is exactly `{"outcome":"committed","representation":"not-included"}`,
with 201 for create/revise and 200 for withdraw. It contains no generated ID/ref,
version, timestamps, target state, content, standing, provenance or policy details;
omit resource-specific Location/ETag headers too. It says the operation committed,
not that its result remains active or accessible. Do not expose this entitlement
as a reusable credential, lookup endpoint or authority on a subsequent request.
No success is promised when commit is uncertain or the channel has been lost.

**Subsequent C8 decision, recorded 2026-11-27:** Lucas later selected HTTP 200 for
the exact completion-only variant, including create/revise. Ordinary authorized
create/revise retain 201. The paragraph above records C4's historical selection;
this annotation records its later supersession in the
[current #49 plan](spec-49-focused-revision-plan.md). This planning edit does not
implement or adopt the revised mapping.

Authorize representation release separately under the same original grant and
approved purpose, current read reach/policy/narrowing and token/grant/version/copy
deadlines. Do not re-require write permission after commit when read authority still
exists. Never switch to another grant. Read authorization and sticky candidate
eligibility are conjunctive gates: an effective write-permission change still
invalidates an already-prepared candidate even if read authority remains. Test the
read-only disclosure predicate separately from this permission-change race. The
original prepared representation obeys sticky invalidation: narrow then restore
must not revive it.
Permission changes invalidate the affected ledger payloads and prepared responses;
the minimal acknowledgement remains available on the original request. A later
retry follows the current-authentication/operation/result checks and generic denial
rules above; it never repeats the mutation or manufactures a replacement response.
The scoped C4 management history is the authorized recovery path for a missing
create ref. No public operation-status endpoint is added.

Admission remains provisional: recheck current mutation authority, policy,
expectedVersion and applicable new-version validity at the last cancellable
boundary, and recheck deadlines before synchronous COMMIT. State, audit and candidate
result commit under one owner with no async/revocation interleaving. A prior ordered
revocation prevents mutation; a later one cannot undo it. If time crosses during
COMMIT but durable success becomes known, the original minimal acknowledgement
still describes that fact. This is not proof that physical COMMIT finished before
expiry. Whether admitted work may commit after authority expires is the separate
**slow-commit question**, left unresolved as a normative claim; no new admission
grandfathering policy is selected. Exercise and label this limitation explicitly.
Final data authorization and handoff do not wait for socket drain. Lost replies
never trigger automatic unkeyed retries.

This completion-only variant departs from the pinned required disclosure result
and strict success-after-revocation wording. It is an explicit CR experiment, not
an HCP conformance claim. Lucas authorized resuming C4 with this approach and filing
the focused proposal [hcp-spec #36](https://github.com/loyalagents/hcp-spec/issues/36),
which was published and read back on November 13. It covers already-committed
operations only and excludes slow-commit/admission cutoff changes. Specification
sources and pins remain unchanged; #34 still owns later retry authorization.

The supplied [research report](../../../../hcp_committed_write_authorization_research.md)
compares FHIR/SMART's separate write/read capabilities, a pinned HAPI PATCH fix
that returns success without the unreadable resource, Kubernetes's earlier write
authorization, HTTP minimal-return preferences and retry protocols. These support
separating completion from representation, but do not establish a universal
post-commit revocation rule. The HAPI source/tests were inspected, not executed;
its per-request rule caching is not evidence of live revocation handling. The issue
links the primary sources and proposes observable Core/binding behavior while
leaving invalidation/storage mechanisms to implementors.

**Result scope and purpose.** Sections 5.2.3/5.2.4 require the written entry as a
disclosure; §4.7.2's quarantine restriction explicitly names query/get. Proposed
narrow interpretation: an immediate write result may echo only the version just
written even when conflict processing quarantines it, while ordinary reads and
later content replays remain active-only. This is a one-time immediate result rule:
a lost quarantined reply needs explicit management inspection, not cached context
content replay. Name this additional §9.6 exception in the experiment record.
Do not reuse C3's whole `selectRead` predicate as write authorization.
Return no peer entry, withheld category, internal status, provenance or conflict
count. Current withdrawal/expired validity and later quarantine/deprecation still
forbid context content replay. Test both later-conflicted and later-deprecated
cases separately from the immediate quarantine acknowledgement.
This is a scoped interpretation to review, not a general non-active read permission.

For the controlled C4 composition, issue paired read/write authority in the same
detail with one explicitly approved purpose. Freeze that purpose as the operation
context; validate permitted-purpose intersections on both old target and new
version. The write request shapes do not define a purpose field, while §§6–7
constrain disclosure purpose. This scope avoids write-only/multiple-purpose cases
without claiming HCP requires the pairing or inventing a new Core request field.
Existing read-only grants remain valid for reads, never writes. Relationship targets
need independent current read reach under that same grant and purpose.

**Withdraw and MCP.** Implement §9.6's recommended key support for withdraw using
the same atomic ledger, with the original content-free deleted result on an
authorized identical retry; the deleted lifecycle itself must not prevent that
acknowledgement. A later authority denial still wins. Unkeyed repeated withdraw may
append another required withdraw event; it never restores content. C7 owns MCP
retry semantics because an HTTP header on another endpoint does not create a
binding-neutral tool key. No automatic replay of uncertain MCP mutations is added.

**Adoption disposition:** keep a minimal create→erase→retry timeline, the table,
and the write-disclosure/purpose interpretation here. Orchestrator owns any later
upstream proposal on explicit authorization. Submitted/merged/adopted remain
separate; none is claimed by this investigation.

<a id="cr-q3"></a>

## CR-Q3: Individual, Local, And Intermittently Available Providers

### Actor Mapping

**Sources:** [§3.2.4 and §3.2.8](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s3.md),
[§10.5, who holds the grant](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s10.md#105-who-holds-the-grant),
[§12.1](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s12.md), and [§18.3](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s18.md#183-when-provider-interop-is-required).

Section 3.2.4 permits an individual operating their own provider, while §3.2.8
describes Client Operators and Provider Operators as organizations. Consider a
person running a desktop memory store and connecting an independently operated
assistant through a locally installed bridge.

**Requested clarification:** provide an actor table for this deployment. How is
the individual Provider Operator identified? Which accountable operator is shown
for the credential-presenting integration, bridge, and recipient assistant, and
how is downstream processing attributed? Section 10.5 already identifies a local
stdio bridge to a remote provider as a client in its own right; explain the
related fully local-provider case and the receiving host's responsibilities.

The requirement for Provider Interop when accepting externally operated HCP
Clients remains clear. Local execution and shared code authorship do not establish
common operation or remove another organization's onward-disclosure obligations.

### Local Discovery And Authorization

**Sources:** [§19.1 and §19.3](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s19.md),
[§9.1](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s9.md), [§13](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s13.md), and informative
[§21.7](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s21.md).

Section 19.1 explicitly requires HTTPS discovery for an MCP-only implementation;
for an HTTP-binding implementation it locates discovery relative to the base URL.
Section 21.7 describes HTTPS more broadly. A loopback provider with local consent
and no always-online service needs a documented deployment pattern.

**Requested clarification:** reconcile the discovery descriptions and explain how
the normative HCP/MCP/OAuth metadata, redirect, resource and signing-key requirements
apply locally. Include the required `jwks_uri` when clients have no registered
notification endpoint. This is a request for a precise supported pattern, not an
assertion that all loopback HTTP is prohibited or that public hosting is required.

### Dormancy, Expiry, And Notification Delivery

**Sources:** [§6.1.4](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s6.md), [§8.1](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s8.md),
[§9.9](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s9.md#99-revocation-notification-delivery), and
[§7.6](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s7.md#76-use-until).

**Case:** a temporary grant expires while the desktop provider is closed for
48 hours. Section 6.1.4 permits recording expiry on the next request without a
scheduled sweep for a dormant store, while §8.1 requires the expiry audit event
at the earlier of first access or 24 hours after expiry.

**Requested clarification:** reconcile those deadlines for unavailable providers.
Also specify what happens to pending notification retries across sleep/shutdown:
§9.9 requires at least five attempts over at least an hour before abandonment.
An expired grant must still fail immediately when presented after reopening.

**Possible direction:** add a local deployment guide with an actor diagram,
discovery/authorization example, and restart timeline; correct the conflicting
normative deadline in its owning source. The existing no-endpoint rule already
caps copies at one hour and should be explained, not treated as an exemption from
other provider obligations.

<a id="cr-q4"></a>

## CR-Q4: Required OAuth Grant Types

**Sources:** [§13.2](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s13.md#132-grant-types),
[§13.3](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s13.md#133-grant-request), and
[§13.6](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s13.md#136-security-baseline).

The table lists Authorization Code + PKCE, Device Authorization, and Client
Credentials, but does not explicitly state whether every authorization server
must implement all three. Section 13.3 refers to the chosen grant type.

**Case and question:** may a user-facing provider conform using Authorization
Code + PKCE alone? Which client/deployment features require additional flows,
and how must supported types be advertised?

**Possible direction:** state minimum and conditional support requirements in a
short matrix, then align discovery/examples and conformance scenarios. This must
preserve mandatory PKCE, authorization-details acceptance, resource restriction,
and the person's preauthorized grant binding whenever Client Credentials is used.
The question concerns flow support, not permission to omit those requirements.

<a id="cr-q5"></a>

## CR-Q5: Lifecycle History Without New Content Versions

**Sources:** [§4.7.3, resolution](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s4.md#473-resolution),
[§4.2.1, mutability](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s4.md#421-mutability),
[§4.2.4, status](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s4.md#424-status), and
[§3.8, confirmation](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s3.md#38-confirmation).

Section 4.7.3 says a prior state remains available through version history after
accepting a conflict. Status and confirmation changes do not create a new version;
classification may also change without one under the other cited sections.

**Case:** a first-version entry is confirmed or deprecated while resolving a
conflict, without any content revision. What prior state must remain observable,
and through which management/export/history surface?

**Requested clarification:** distinguish prior content versions from lifecycle
transition history. Correct the reference if it means content history, or state
the additional observable history requirement if lifecycle history is intended.
Leave storage representation unconstrained. This question does not assume an
undo or restore operation is already required.

### C4 Application Decision (2026-11-09)

**Selected ordinary application design, pending independent concrete-plan review:**
keep content versions and lifecycle history separate. Sections 4.2.1 and 3.8
explicitly settle the version rule; §4.7.3's “through version history” is imprecise
surface wording, not authority to create an extra content version on confirmation.
No additional user decision is needed for this bounded history presentation.

| Change | Content version | Observable retained history |
| --- | --- | --- |
| Content/assertion/evidence revision | Increment exactly once; prior version immutable | Old content and original version provenance remain inspectable; new version starts without endorsements |
| Confirm or reject | Unchanged; expectedVersion must match | Append disposition, principal and actual time to that version; audit `context.confirmed` names version/disposition |
| Status/conflict transition | Unchanged | Existing append-only audit records before/after status and the affected version pair, action and actor, in a namespaced application detail |
| Categories/purpose narrowing | Unchanged | When C5 enables editors, `context.recategorized`/`context.restricted` retain required from/to; C4 history representation can display these without enabling those editors |
| Relationship detection/re-evaluation/resolution | Unchanged unless accompanied by revision | Retain edge identity, endpoints/version pair, disposition and transition reason; required detected/resolved events remain truthful |

The small isolated management entry detail/history view shows retained entries in
every state, immutable selected content versions, their own confirmation sequence,
current lifecycle/classification, and a separately labelled chronological transition
history from the existing paginated management audit. A historical content-version
read must not pretend current status/classification was the old lifecycle snapshot.
Record compact before/after lifecycle fields rather than content snapshots in audit;
link them to retained versions. The current row remains the authoritative state;
the implementation need not replay its log to reconstruct it. No event-sourcing
framework, undo, restore operation, new public history protocol or content-version
increment per lifecycle change is required. C5 later owns export/retention/erasure
of all these surfaces; history is not an excuse to retain erased content.

Minimal counterexample: v1 is an unconfirmed model inference, then the person
confirms v1 and later rejects it. Content remains v1, asserter remains the same
model, both confirmation records remain, and `standing.confirmed` becomes false.
The management timeline distinguishes the three states. C3's current
`disclosure.ts` uses `confirmations.length > 0`; C4 must replace that assumption
before accepting real confirmation/rejection transitions. A content edit then
creates v2 under its actual writer authority, with empty confirmations, without
rewriting v1's provenance or endorsement history.

**Lifecycle/resolution guardrails.** Confirmation cannot restore a deleted,
expired or deprecated entry contrary to §4.2.4's allowed exits. An endorsement
may be recorded without changing that terminal/restricted status. Rejection of a
conflicted entry follows §4.7.3. For rejection outside a conflict, the minimal human
action is explicitly **Reject and withdraw**: atomically append the rejection and
perform authorized withdrawal, with both required event types. This avoids claiming
that the draft universally defines rejection alone as deletion. Context Clients
cannot revise a currently rejected version, and management cannot undo deletion
by generic revision/confirmation. Editing while confirming uses a new authenticated
person assertion, not a provenance rewrite of the model's assertion.

Acceptance is entry-level in the pinned HTTP shape. The human review must show
all directly affected conflicts and bind to their displayed version/state snapshot;
apply every applicable edge transition atomically, preserving unrelated edges and
lifecycle precedence. Never infer “no open edge means active”: §4.7.3 deliberately
leaves an inference quarantined when its authoritative opponent is withdrawn.
Likewise, `conflict.resolved` describes its specified transition; it does not prove
every peer or edge was globally settled. A keep-both dismissal retains the
relationship as history and is reconsidered on revision. No automated resolution
is added beyond the pinned same-asserter rule.

**Adoption disposition:** local guidance/wording proposal to distinguish content
versions from lifecycle history, with the v1 confirm→reject example. Pinned
schemas model confirmation arrays but do not specify a lifecycle-history surface;
existing audit and management requirements supply one without a new protocol.
No upstream change or resolution is claimed. Orchestrator owns later publication
on authorization; review C5 export/history treatment before its implementation.

<a id="cr-q6"></a>

## CR-Q6: HTTP Examples And Conformance-Test Wording

**Sources:** [§9.3 and the §9.4 examples](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s9.md),
[§20.1](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s20.md#201-scope-of-the-suite), and
[§7.5](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s7.md#75-reporting).

Two editorial inconsistencies can mislead implementers or become incorrect test
fixtures:

- Section 9.3 requires successful responses to use `application/ld+json` and every
  response to carry `HCP-Version`. Concrete success examples in §§9.4.1, 9.4.2,
  9.4.5 and 9.4.11 use `application/json` and omit the header. The bodyless 204
  example in §9.4.16 also omits it. Request examples using `application/json` are
  not the problem under §9.3.
- Section 20.1 still calls for reporting `redactedFields`, while §7.5 defines a
  method-based minimization report and does not define that member.

**Requested correction:** align the examples and test description with the
operative requirements, then add suitable example-consistency checks. Do not
change implementation behavior to follow the stale examples or add withheld-data
reporting that the current disclosure contract does not authorize.

<a id="cr-q7"></a>

## CR-Q7: Complete MCP Outputs And No-Result Success

**Current implementation routing (2026-12-18):** Lucas selected exact `{}` for
successful reporting, role-specific Core results, identical structured/JSON-text
copies and safe static field validation with generic authorization denials.
The reviewed [CR-Q7/Q8 implementation plan](q7q8-implementation-plan.md) is active
for **Context Router only**, using the adopted Draft 4 pins. Its active scope is
safe read-validation guidance, descriptions of existing runtime limits and affected
regression coverage; CR still exposes only query/get. The six-tool/reporting spec
candidate and upstream coordination are **parked**. Reporting-auth resolution and
future explicit adoption remain separate, not prerequisites for the bounded CR
change. These selected decisions supersede the proposal-era choices below; they
do not establish new adopted HCP requirements. The plan records Lucas's subsequent
authorization for a CR-only draft PR and CI; hcp-spec publication stays parked.

**Sources:** [§10.3 and §10.4](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s10.md),
[§5.2.8](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s5.md#528-report-onward-sharing), and
[Appendix A.2](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/appa.md).

Section 10.3 requires input/output schema references and structured results plus
serialized JSON text. The tool examples provide input schemas only. Section
5.2.8 says reporting sharing has no result; the published schemas include
[its request](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/schemas/2.0-draft-3/operations/report-sharing-request.json)
but no corresponding result schema.

**Question:** what exact successful result and output schema should
`hcp_reportSharing` expose, and how do the successful and Core-error alternatives
fit each tool's output schema? An empty object is a possible resolution, not an
existing normative conclusion.

**Possible direction:** publish complete MCP descriptors and request/success/error
examples for every tool, including the no-result case, with checks against the
Core and MCP error mappings. Role-aware behavioral scenarios are still needed:
schema validity alone does not prove safe Context Client disclosure.

**Current routing:** C7 records and tests a provisional descriptor/result/error
contract for its selected tools before implementation or trial; an unused
report-sharing tool need not be added to the initial query/get slice. C8 owns
normative/artifact resolution and explicit CR adoption before full binding claims.
The [C7a proposed contract](c7-read-brief.md#cr-q7-provisional-descriptors-results-and-errors)
specifies query/get inputs, disclosure-only success/error alternatives and exact
structured/text JSON equality. It also records the §10.3 JSON text versus §10.4
prose-error example discrepancy for C8; no protocol amendment is adopted here.

The target MCP revision is explicitly 2026-07-28. Availability of that published
revision is not an open question in this record; actual SDK/host compatibility
remains implementation evidence.

**C7a implementation finding (2026-11-21):** the official pinned client 2.4.0
consumes the selected query/get descriptors and JSON success/error copies over
controlled HTTPS using explicit modern negotiation. This establishes a peer result,
not host qualification. Source schemas require role-specific narrowing and local
reference bundling before their generic stored-entry alternatives are safe to
publish to a Context Client. A useful C8 deliverable remains complete, closed,
role-specific tool descriptors and checked success/empty/error examples, resolving
the text-error discrepancy explicitly. No generalized integration framework is
needed for these two tools. Primary MCP review also found that identity metadata
is recommended, cache fields are required for discover/list, and unreadable IDs
are omitted in the modern schema despite a null-emitting SDK server example.
The adapter follows the schema. Full message patterns/subscriptions and host
credential/copy/directive duties remain C9 qualification gaps; neither this local
decision nor package installation adopts a protocol amendment.

## C0 Adoption Review And Dispositions

C0 source inspection used the original normative and adoption-material pins above,
plus the existing [pilot/authorization guides](https://github.com/loyalagents/hcp-spec/blob/b764a058eac15a4cd843892e60473089b2e835bb/spec/2.0-draft-3/guides.md)
(G1, G4, G5). No HCP runtime was run. CR's C0 base is
`cb9d3f9fc36a6c90dcc5bcf96dbdd33e9bf70fa2`; [D1–D8 and the bounded contracts](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#c0-decisions-d1d8)
record the resulting application decisions. D8 was explicitly selected by the
product owner: local SQLite only; hosted/PostgreSQL HCP support is out of scope.

**What the materials answered.** §§3.2–3.7 distinguish subject, authorizing
principal, client and operator; §§6.1/13 separate authentication, consent, grant
and token lifetimes. §§6.1.5/6.3 clearly settle fail-closed narrowing, purpose and
multi-category standing-rule enforcement. §§7/8 settle grant-scoped refs,
allowlisted disclosures, copy ceilings, query-text exclusion and synchronous
audit as an allowed implementation. §§4.2/A.3 permit native JSON with unknown
members; no JSON-LD processing or legacy projection is needed. These are CR
adaptation work, not requests to simplify HCP.

**Manual interpretation.** The team traced these sections into one actor table,
one C1–C3 brief and [22 requirement/test rows](gap-analysis.md#c0-requirement-and-test-matrix).
This is experienced-team source-review evidence, not unaided onboarding or a
working integration. The published schemas check shapes, not the race, consent,
disclosure and recovery obligations. G1's broad pilot sequence and G4's consent
patterns are useful, but do not provide a complete local first-slice fixture.

| Question | C0 disposition | Smallest useful upstream change / next action |
| --- | --- | --- |
| CR-Q1 | **CR read behavior selected, 2026-11-08; upstream clarification open.** Check at admission and at coordinated final release; revoke before release denies, already-sent bytes may arrive later. No slow-socket wait. Mutation boundary remains C4 work. | [hcp-spec #2](https://github.com/loyalagents/hcp-spec/issues/2) asks the spec owner to clarify/test the existing §6.2.2 rule. It need not block the chosen CR read experiment after activation; a local choice is not upstream adoption or conformance evidence. |
| CR-Q2 | **Deferred dependency, C4/C5.** No durable content-response cache, write retry or hard-delete API in C1–C3. | C4 owner produces the existing erase/retry/authority decision table before cache implementation. Do not use a content tombstone proposal as already accepted behavior. |
| CR-Q3 actors | **Nonblocking guidance/editorial gap.** §3.2.4 explicitly permits individuals. Record the actual test operator; do not invent an organization or independent operator for A/B. | Change §3.2.8 operator wording to “person or organization accountable” and reconcile name descriptions; add one fully local actor table. Orchestrator prepares focused upstream work after this planning assignment; revisit before real-host C7. |
| CR-Q3 local deployment/discovery | **Application choice + nonblocking missing example.** Local HTTPS with isolated trust avoids a loopback HTTP exception. Real OAuth metadata plus an experimental manifest suffices for this nonconformant slice. | Add a guide example of local AS/resource URLs, exact redirect/resource binding and trust setup. Explain that partial implementations must not advertise complete Parts. Revisit with C3 evidence; no normative exemption proposed. |
| CR-Q3 expiry | **Known normative deadline discrepancy.** Includes entries and grants; next-request permission conflicts with 24h audit/status deadlines. Catch-up is a proposed CR application behavior, not literal compliance. | [hcp-spec #3](https://github.com/loyalagents/hcp-spec/issues/3) hands coordinated `s4.md`/`s6.md`/`s8.md` investigation to a spec owner. C1 long-dormancy entry recovery was explicitly accepted at activation; affected conformance remains blocked until resolution/adoption. No backdating or short-restart substitution. |
| CR-Q4 | **Deferred claim blocker, C5/C8.** Choose authorization-code/PKCE now, reject unsupported flows. This does not establish that one flow satisfies the complete OAuth profile. | Clarify §13.2's minimum/conditional support in a flow/deployment matrix and metadata example. C5 owner resolves before OAuth-profile qualification; additional flows must follow the adopted answer. |
| CR-Q5 | **Deferred dependency, C4.** No conflict-resolution or confirmation workflow in this slice. Mutable lifecycle plus truthful expiry events and immutable content are clear enough for C1. | C4 owner resolves prior lifecycle-history observability before implementing the affected transitions; small wording change or explicit history scenario, not a speculative event-sourcing framework. |
| CR-Q6 | **Nonblocking concrete correction.** Operative §9.3/§7.5 govern the CR fixtures. | Orchestrator prepares the exact editorial corrections below after this planning assignment; do not stall independent CR storage work. |
| CR-Q7 | **Deferred dependency, C7.** No MCP endpoint/tool in C1–C3. | C7 owner supplies complete success/error output descriptors and no-result examples before binding implementation; coordinate with the conformance suite. |

### Proposed CR-Q1 Read-Release Resolution

The user selected this behavior for CR on 2026-11-08. The following is a
reviewable upstream clarification proposal for §6.2.2, **not adopted normative
wording**. The spec owner may clarify the existing rule/examples without using
this exact text; CR's selected read contract does not depend on that PR landing:

> For a read, the provider MUST serialize its disclosure-release decision with
> revocation of the grant. Before release it MUST check current grant authority
> and complete the audit durability required by §8.4. If revocation precedes
> release, the provider MUST release no context under that grant. Release is the
> provider's irreversible handoff of the authorized response to its transport;
> admission and audit preparation are not release. Bytes handed to the transport
> before revocation may arrive afterward; this is an earlier disclosure, whose
> use remains governed by §6.2 and §7.6. Revocation MUST NOT wait for network
> delivery or client acknowledgement.

Review/test examples to accompany it:

1. A read is admitted and paused before release; revoke durably invalidates A1;
   read resumes. No context is released; subsequent reads under A1 fail. A2 and
   B remain independently usable within their own grants.
2. A1's audited response has been handed to transport; the recipient stalls;
   revoke completes immediately without waiting for delivery. Previously released
   bytes may arrive; later A1 access fails, and that failure is itself notice.
3. Audit commit fails before release. No successful context response leaves. If
   audit commits but transport handoff fails, history must not assert receipt.
4. Pause during durable audit and cross the token, grant, entry or prepared-copy
   expiry in separate cases. A final time check after durability prevents release;
   committed history stays truthful as an attempted disclosure, never proof of
   receipt. No expiry is renewed merely to finish an in-flight request.

The implementation needs a precise atomic authority/policy/expiry recheck,
durable-audit and release boundary; holding a mutex until socket drain is not a
resolution. Time-dependent validity must also be checked after audit durability
immediately before handoff. Tests must instrument provider handoff and remote
receipt separately.
This text deliberately leaves committed mutation/lost-reply behavior to CR-Q1's
C4 extension and CR-Q2; it does not imply that revoke undoes committed writes.

### Proposed CR-Q3 Dormant-Expiry Resolution

The concrete counterexample is a temporary grant and entry validity expiring
while the local provider is stopped for 48 hours. §6.1.4 permits recording on the
next request, but §8.1 requires grant expiry audit no later than first access or
24 hours, and §4.2.4 imposes a corresponding deadline for entry status/audit.
The new entry evidence is [§4.2.4](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s4.md#424-status).

Proposed coordinated source changes, pending protocol review:

- `source/s8.md` §8.1: retain the deadline while the store is available; explicitly
  exempt unavailable/dormant intervals and require overdue grant-expiry events
  durably appended before serving requests on resumption. Expired evidence must
  never authorize access, whether or not that event has been appended.
- `source/s6.md` §6.1.4: replace the contradictory dormant-store explanation with
  a reference to that exact availability rule, not a second deadline definition.
- `source/s4.md` §4.2.4: apply the same exception to overdue entry status/events,
  preserving immediate nondisclosure after validity and existing state precedence.
- Use actual append timestamps, with original effective expiry retained in the
  grant/entry and optional event detail. Never backdate an event to simulate an
  unavailable process. Audit failure keeps service closed until reconciliation
  can commit; repeated reopen/access does not append duplicate transitions.

Acceptance example: stop before expiry, advance the test clock 48 hours, reopen
and reconcile before admitting any read; expired grant/entry cannot disclose,
new events show truthful timing, and second reopen changes nothing. Repeat with
an injected audit failure. Test ordinary availability and equality at expiry too.
Clean shutdown may revoke live test grants, but crash/sleep must still be covered.
An affected compliance claim requires explicit normative resolution/adoption;
application tests of this proposed catch-up behavior cannot waive the pinned
deadline. The November 8 C1 activation accepts that bounded synthetic entry-recovery
experiment with the discrepancy recorded; grant/HTTP enforcement remains C2/C3. The behavior does not renew a grant,
entry validity or copy deadline. Notification retry remains C5, with no endpoints now.

### Concrete Nonblocking Corrections And Examples

For CR-Q6, edit the owning `source/s9.md` success examples in §§9.4.1, 9.4.2,
9.4.5 and 9.4.11 to use `Content-Type: application/ld+json`, and show
`HCP-Version: 2.0` on them and the bodyless §9.4.16 response. Leave request
`application/json` unchanged. In `source/s20.md` §20.1 replace the obsolete
`redactedFields` test wording with checking the declared minimization method and
absence of withheld-data counts under §7.5. A small HTTP-example consistency
check should detect header/media drift; regenerate pages from sources and run
existing schema checks. This is reviewable correction scope, not an implemented
or submitted patch.

A first-slice guide should explicitly avoid a misleading discovery workaround:
§18 forbids claiming incomplete Parts; §19.3 links advertised bindings to those
claims; `schemas/2.0-draft-3/discovery.json` requires nonempty `conformsTo` and
`bindings`. `conformsTo: []` with `bindings: ["http"]` is not a conformant solution.
Until a complete binding is qualified, use an explicitly experimental manifest
and actual OAuth metadata. Eventual HCP discovery still requires `jwks_uri`
without registered notification endpoints. No schema relaxation is proposed.

Two small examples may become useful after C3: honest synthetic bootstrap
provenance versus simulated storage fixtures, and unknown JSON-member preservation
versus allowlisted Context Client disclosure. The normative rules already answer
both; only demonstrated repeated implementation work should drive reusable tooling.
**No integration skill or general adoption framework is justified by C0 alone.**
C3's owner should revisit these examples against its working fixtures, preserving
the original source-review baseline and experienced-team limitation.

### Issue-First Handoffs

Selected split from the November 8 discussion: CR owns implementation and
application tests; a separately assigned spec task investigates issues and owns
any required source/example/schema changes. The user explicitly requested these
two issues, published on 2026-11-08 with the pinned sources and cases above.
Both are open; no separate spec task or individual assignee has been assigned.

| Submitted issue | Body / resolution boundary |
| --- | --- |
| [#2 — Clarify revocation ordering for in-flight reads](https://github.com/loyalagents/hcp-spec/issues/2) | §6.2.2's “succeeds,” §6.2.3's prohibition on delaying revoke, and §8.4's durability options; ordered release/revoke timelines, audit failure and expiry during audit. Records CR's selected admission + coordinated final-check behavior. Asks whether existing wording establishes that result and requests precise examples/wording if needed. Committed-write semantics remain separate. |
| [#3 — Reconcile dormant-provider grant and entry expiry audit deadlines](https://github.com/loyalagents/hcp-spec/issues/3) | §§6.1.4, 8.1 and 4.2.4; the 48h stopped-provider counterexample. Distinguishes effective expiry from delayed status/audit processing. Proposes truthful catch-up before service resumes without renewing permission/content validity. Requests a consistent availability rule covering grants and entries, plus restart/audit-failure tests. |

Each issue links its CR question ID and pinned sources, identifies whether it
is clarification or contradictory requirements, and names its scope and ownership
handoff. The orchestrator still needs to assign a spec owner.
The spec owner should assess alternative readings and effects on other providers,
not merely copy CR's proposed wording. The orchestrator tracks the answer and any
PR, then separately decides CR adoption and which tests need renewing. An issue
is a handoff, not an amendment to the protocol or evidence the problem is fixed.
CR-Q6's concrete editorial correction can be a later issue or a focused spec PR;
this handoff does not turn every local implementation choice into a spec issue.

### Upstream State And Ownership

At the C0 handoff on 2026-11-08, **CR-Q1 read clarification: [issue #2 submitted/open](https://github.com/loyalagents/hcp-spec/issues/2);
CR-Q3 expiry deadlines: [issue #3 submitted/open](https://github.com/loyalagents/hcp-spec/issues/3)**.
Other proposals were then unsubmitted; the later C1 follow-up below records the
subsequent issue publication. For both issues at that handoff: **resolution PR submitted:
no; merged: no; spec revision adopted by CR: no**. CR's selected read behavior is a local
application contract, not an upstream resolution. The original normative and
adoption-material pins remain unchanged; the `hcp-spec` checkout remains unchanged.

The user requested planning the current-permission behavior and authorized the
issue-first division of work and publication of these two issues. Assignment to
another spec task remains pending. The orchestrator retains
coordination and can assign a spec owner when that work is activated. The CR
writer need not also be the spec writer; this selected ownership split preserves
the later workflow's obligation to resolve justified findings, not just list them.

CR-Q1 no longer blocks the chosen C2/C3 read implementation contract after runtime
activation. CR-Q3 still prevents literal deadline compliance: separately scoped
application tests of fail-closed catch-up must not be called a pass against that
requirement. Interim C1 entry-recovery scope is accepted; resolve/adopt the protocol correction
before an affected conformance claim.
Independent work need not await a spec issue or PR. Deferred CR-Q2/Q4/Q5/Q7 remain
attached to C4/C5/C7 before their affected capabilities or claims. Any merged spec
change requires an explicit target decision and affected tests/review; neither an
issue answer nor a chat transition silently updates the baseline.

[cr-analysis]: gap-analysis.md
[cr-plan]: README.md#test-the-current-adoption-experience

## C1 Adoption Findings And Disposition (2026-11-08)

The original normative pin and adoption-material head are unchanged. The C1
implementation uses §§3.5–3.7, 4.2/4.2.1/4.2.4, 8.1/8.2/8.4/8.7, 11 and A.3.
Tests are in `apps/backend/test/local-database/hcp-experiment/`; candidate-bound
commands/results belong to the canonical brief's C1 record.

- **Application adaptation:** plain native JSON and separate lifecycle suffice for
  immutable v1/v2 plus nested unknown-member round trips. Provider-owned simulated
  provenance avoids inventing real consent, assurance, model or issuer facts. The
  published prose answered these requirements; no general framework was needed.
- **Application adaptation:** SQLite DELETE/EXTRA/fullfsync, an exclusive permanent
  ownership lease and an atomic complete-initialization marker make the durability
  and filesystem boundaries explicit. These are CR storage choices, not new HCP
  requirements. Real Mac process-loss and reopen tests exercise them; physical
  power-loss certification is not claimed.
- **Known specification gap / CR-Q3:** tests now exercise entry expiry after a
  simulated 48-hour outage, with actual append time, original effective deadline,
  whole-batch rollback on audit failure, repeat reopen and no new version. This is
  the explicitly accepted application recovery experiment; it cannot satisfy the
  pinned literal 24-hour status/audit deadline while stopped. Grant/HTTP work is
  still C2/C3. No normative exception was silently adopted.
- **Guidance/tooling disposition at initial handoff:** no new upstream patch or
  general skill was prepared. The later issue-first follow-up below proposes
  focused startup/recovery durability guidance. The candidate examples recorded
  at C0 (honest fixture provenance; preservation versus disclosure) remain owned
  by the C3 writer for review against the complete HTTP journey. No unaided
  newcomer-adoption evidence is claimed.

At the initial C1 handoff, hcp-spec #2 and #3 were submitted
and open at C0 handoff, with no resolution PR submitted/merged/adopted and no
separate spec owner assigned. The initial C1 implementation made no upstream
writes or spec source changes; the authorized follow-up below adds issue evidence.
The original orchestrator owns assignment/follow-through; reassess issue status
and any explicit target adoption before affected conformance work. C1 does not
start C2, change the selected read-release contract, or resolve CR-Q2/Q4/Q5/Q7.

### Published C1 Issue Follow-Up (2026-11-08)

The user explicitly requested a subagent to update or create `hcp-spec` issues
from C1's findings. The issue publisher reviewed existing issues #2–#13 and their
comments, then published these parent-reviewed texts and verified exact readback:

| Action | Evidence and disposition |
| --- | --- |
| [Added evidence to #3](https://github.com/loyalagents/hcp-spec/issues/3#issuecomment-6730464600) | Entry-only exact-deadline and simulated 48-hour recovery; original effective deadline versus actual controlled-clock append time; atomic status/audit rollback, repeated recovery and process loss. Issue remains open; original body preserved. This does not establish grant/HTTP behavior or resolve the pinned deadline conflict. |
| [Created #14: initialization/recovery audit durability guidance](https://github.com/loyalagents/hcp-spec/issues/14) | Requests a short provider-neutral guide/checklist for implicit storage-engine writes, configuration ordering, durable admission and failure/retry tests. SQLite is an optional concrete example, not a mandated architecture or new protocol requirement. Open, with no assignee or labels. |

Issue #2 was left unchanged because C1 adds no HTTP read-revocation evidence.
The provenance/preservation examples remain deferred to C3, which should account
for existing [#5](https://github.com/loyalagents/hcp-spec/issues/5) and
[#6](https://github.com/loyalagents/hcp-spec/issues/6). Issues #4–#13 were already
present and were not created by this follow-up. The original orchestrator owns
assignment and resolution follow-through; publication does not imply a resolution
PR, merge, target adoption or conformance.

Both posts identify base `cb9d3f9fc36a6c90dcc5bcf96dbdd33e9bf70fa2` plus the
uncommitted, unpublished F2 candidate, whose 22-path manifest SHA-256 is
`74bf158561bf2f509ef8f9530165306b7c53379c989face886414682bccf64dd`.
They report 35 local C1 tests and distinguish process-loss testing from physical
power loss, with CI and artifact qualification still pending. The spec sources
and normative/adoption pins remain unchanged.

The subagent was sole issue publisher; the parent remains sole local writer.
Astra/xhigh was requested and accepted by the spawn API; underlying execution
settings are unverified. Connected GitHub access was unavailable, so authenticated
CLI performed the authorized writes. This record and the brief's status pointer
are a post-F2 documentation-only delta; runtime, test and other F2 inputs are unchanged.

### Post-C1 Portability Questions (2026-11-08)

The subsequent user discussion produced two source-analysis questions against the
same normative pin, not C1 runtime findings: C1 implements neither import nor
export. Existing open/closed issues and relevant PRs were checked before publishing
the focused issues; exact published bodies were read back. Both remain open at
the publication checkpoint, with no resolution or target adoption recorded.

| Issue | Question and implementation boundary |
| --- | --- |
| [#19 — Newer entry versions and exported history](https://github.com/loyalagents/hcp-spec/issues/19) | The current import rule rejects an already-held ID with changed content, without a higher-version exception. Asks whether this conservative policy is intentional and how optional historical versions participate; a larger number does not prove common ancestry. It does not assume synchronization is required. |
| [#21 — Subject identity binding across providers](https://github.com/loyalagents/hcp-spec/issues/21) | Asks how a foreign subject URI is associated with the destination person, which checks are required or implementation policy, and how mismatches are handled while retaining subject/provenance and assurance. It does not mandate a universal ID or permit silent subject rewriting. |

The original C1 chat completed the separately requested, repository-read-only
source review with two further issues, verified open by the orchestrator on
November 8: [#24 — categoryMap and imported policies](https://github.com/loyalagents/hcp-spec/issues/24)
and [#25 — invalid empty-export example/checker bypass](https://github.com/loyalagents/hcp-spec/issues/25).
These are source-analysis findings, not C1 runtime evidence. The exported-audit-
history import question remains a C5 revisit, not an established defect. The
orchestrator owns follow-through before C5; no resolution or revision adoption is
recorded. This investigation is not a dependency for C1 publication or the
selected C2 consent/grant slice. Import/export remains C5; any finding that affects
an earlier selected contract must be explicitly assessed before that capability
changes. No fork, issue answer or upstream merge silently changes the normative
pin, authorizes implementation, or establishes conformance.

## C3 Adoption Review Scope (2026-11-09)

C3 owns the deeper completed-journey adoption review against the unchanged pins.
The [concrete plan](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#c3-concrete-implementation-plan) requires evidence
for release ordering (#2), dormant expiry limitations (#3), startup/recovery guidance
(#14), honest authenticated versus simulated fixture provenance, and preservation
versus allowlisted disclosure. Current instruction: leave hcp-spec unchanged both
locally and remotely, including issues/comments/PRs. Record concrete proposals here;
the original orchestrator owns follow-through when upstream work is explicitly
authorized. Existing issue status is historical unless reverified; neither issue
resolution nor upstream merge changes CR's target without explicit adoption.
Portability #19/#21/#24/#25 remains C5, and CR-Q2/Q5 require C4 disposition.

### C3 Experienced-Team Findings And Local Proposals

The normative pin and original adoption baseline remain unchanged. On 2026-11-09
the writer read connected GitHub issue records and verified #2/#3/#5/#6/#14 open.
Existing C2 evidence on #3 ([comment](https://github.com/loyalagents/hcp-spec/issues/3#issuecomment-6747676430))
was written by another authorized chat; C3 made no upstream changes. #5 concerns
stored-entry/disclosure example labeling; #6 concerns the provenance summary versus
controlling §7.4. These observations do not adopt any later issue resolution.

A read-only Astra/xhigh adoption reviewer inspected the C3 implementation and the
pinned G1/G4/G5 guides, clauses and schemas; API acceptance was observed, underlying
execution unverified. The reviewer did not run tests. Three application defects
were found and given failing-first regression checks: directive IDs belong in
`data.directives` (§8.2), stored relationships need provider-recorded actor/time
(§4.2.3), and get evaluates the entry's categories rather than unrelated categories
in its grant (§§5.2.2/7.1). These are implementation corrections, not spec defects.

| Demonstrated adoption work | Concrete reusable proposal, retained locally | Owner and revisit |
| --- | --- | --- |
| §§3.5–3.7 distinguish authentication/assertion/confirmation, but truthful initialization required exact-bundle review, actual timestamps, traceable initializer authority and permanent closure. | Paired simulated-storage versus newly authenticated-statement example. Show that startup or generic migration approval cannot invent historical consent or confirmation. Use corrected C3 fixtures as evidence. | Original orchestrator; only prepare/publish upstream after explicit authorization. |
| §§7.4/A.3 answer preservation versus disclosure, but stored-entry, disclosure and audit shapes were easy to conflate. The published generic query-result schema also permits stored entries, while event `data` is unconstrained. | One checked stored-entry → Context Client disclosure → matching audit example: unknown public/private members, relationship provenance stripped to same-response refs, and directive IDs. Add a small role-specific semantic fixture check for withheld fields and event-specific data; coordinate with #5/#6. | Original orchestrator; explicit upstream authorization, with a candidate-bound corrected fixture. |
| Release ordering needs distinct admission, durable attempted audit, handoff and receipt concepts. Deadline and kill/reopen tests made these boundaries observable; the grant case crosses its bound token deadline too, so it does not independently test the explicit grant-deadline check. | Extend #2/#14 with a provider-neutral timeline/failure matrix: precommit, postcommit/pre-handoff, slow recipient, token/grant/current/selected/copy deadlines, and recovery-before-admission. Distinguish independent deadlines from coincident bounds. CR's synchronous SQLite/event-loop method is an example, not a protocol mandate. | Original orchestrator; #2 clarification and #14 guidance, on explicit upstream authorization. |
| G1's evidence ladder and G4's explicit consent patterns worked; G1/G5 do not give a complete isolated local HTTPS slice. | Small deployment example connecting actor identities, private fixture trust, OAuth/resource URLs and honest experimental capabilities. Reuse C2 material with C3's complete read journey. | Original orchestrator; revisit before C6/C7 or a second implementer's reproduction need. |

No general integration skill is justified yet; bounded examples and semantic checks
address the demonstrated friction without becoming a second protocol definition.
The existing prose was sufficient for lexical minimization, explicit whole-request
purpose/category scope checks, current-plus-selected historical eligibility,
entry-level standing-rule withholding, one-hour copies and no-endpoint limits.
Omitted-category queries under partial standing rules need the interpretation
recorded in [CR-Q8](#cr-q8); directive delivery through withheld categories raises
the separate [CR-Q9](#cr-q9) interaction. CR's shorter immutable
copy lifetime is a provider choice; it is not a new spec rule. Explicit empty query
categories search nothing, duplicate categories normalize, and positive maxEntries
is capped at 20, as recorded in the concrete plan. Omitted query categories select
the purpose-approved set; a standing rule over that requested set denies the whole
query. This is the selected experiment interpretation, not a settled answer from
the specification. A get instead checks the referenced entry. Informational fixture relationships
are limited to derivedFrom/duplicates; lifecycle effects and confirmation/rejection
semantics remain C4. In particular, C4 must derive standing from the latest
confirmation disposition before accepting confirmation/rejection records.

The 48-hour stopped-provider experiment remains atomic recovery evidence, not
compliance with the pinned deadline conflict in #3. No recipient-copy compliance,
unaided newcomer onboarding, installed-artifact qualification or full conformance
is established. C3 reproducible commands and exact candidate results belong in the
[canonical brief](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#c3-implementation-checkpoints-2026-11-09). CR-Q2/Q5
remain C4 prerequisites; portability #19/#21/#24/#25 remains C5. The orchestrator
owns all proposal follow-through; hcp-spec is unchanged locally and remotely.

<a id="cr-q8"></a>

## CR-Q8: Omitted Query Categories After A Partial Standing Rule

**Current behavior (2026-12-25).** Omission still expands to the approved
categories and denies the whole query on partial standing-rule denial. An
explicit empty array is malformed under #103. A valid search finding nothing
still records a successful empty read.

**Prior implementation (2026-12-18).** Lucas reaffirmed whole-query
denial after omitted categories expand to the purpose-approved set, allowed-only
controls, admitted audited empty success for `[]`, and generic client denials
with category-specific explanations confined to authorized management. The
[CR-Q7/Q8 implementation plan](q7q8-implementation-plan.md) now covers only CR's
affected regression tests and documentation; the upstream clarification candidate
is **parked**. The selected application behavior is preserved with unchanged HCP
pins, not presented as a newly adopted HCP requirement. No management-interface
implementation is selected; publication authorization covers only the CR draft PR.

**Sources:** [§5.2.1, query defaults](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s5.md#521-query),
[§6.3, standing rules](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s6.md#63-standing-rules).

**Case / Claude N1:** a purpose-approved grant covers `general_preferences` and
`work_context`; a later rule denies only `work_context` to its operator. C3 keeps
the grant active. A query explicitly including the denied category returns 403.
Omitting categories also returns 403 because C3 expands the request to the grant's
purpose-approved categories before applying the rule. Explicitly querying only
`general_preferences` succeeds. Reading the own grant still succeeds and lists
both approved categories; it provides no effective-category view or explanation
of the new default-query denial.

**Question:** does the §5.2.1 default include every category approved in the grant,
then fail under §6.3, or only categories currently readable after applying standing
rules? Clarify the default and what a client can discover without exposing private
governance policy. Explicit requests covering denied categories must still fail;
an allowed-category query must still withhold entries with any denied category.

**Disposition:** retain C3's fail-closed interpretation and add actual HTTP
regressions for explicit and omitted categories, with allowed-category controls.
This closes a test gap without changing runtime behavior. The original
C7 owner records/tests the provisional default before affected implementation or
real-host trial; the orchestrator routes normative resolution and adoption to C8.
Upstream publication and adoption require separate authorization. This question
is recorded locally, not submitted or resolved in hcp-spec.
The [C7a brief](c7-read-brief.md#cr-q8-and-n4) proposes carrying the same fail-closed
default through MCP, including explicit allowed-only and empty-array controls.

<a id="cr-q9"></a>

## CR-Q9: Directives Can Reveal Withheld Categories

**Sources:** [§6.4, directive delivery](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s6.md#64-directives),
[§7.4, disclosure classification](https://github.com/loyalagents/hcp-spec/blob/2e2939c9bebcefb3bed7bb3522231c0e4d65a315/spec/2.0-draft-3/source/s7.md#74-disclosures-to-context-clients).

**Case / Claude N2:** an entry has `general_preferences` and `work_context`, while
the requesting grant covers only the former. Its disclosed classification omits
`work_context`, but a directive scoped to that category is delivered with its text
and categories. In a one-entry response this reveals the withheld category's
association with the entry. The existing C3 directive test exercises this case.

**Question:** how should §6.4's delivery through every actual category interact
with §7.4's reason for withholding other categories? Clarify whether this is an
intentional disclosure exception, what the person must be told, or whether a
different directive representation/delivery rule is needed. Merely dropping the
directive could omit a required restriction and is not an adopted resolution.

**Disposition:** no C3 code change; retain the selected §6.4 interpretation in
isolated synthetic fixtures (`general_preferences` is Low; `work_context` is
Medium under the pinned §4.5 vocabulary). The original orchestrator owns resolution
and explicit adoption before sensitive real-data exposure in C6/C7. No general
claim that category withholding prevents inference through directives is made.
Keep the question local until upstream work is explicitly authorized.

## CR-Q10: Conflict Candidates Across Quarantine And Reactivation

The pinned §§15.2–15.3 require detection on writes between active candidates but
do not clearly govern new statements arriving while earlier candidates are
quarantined, or later reactivation. C4 review reproduced an unverified person
email statement and model-one phone statement becoming quarantined, then model-two
fax remaining active without those edges. Confirming email left fax readable;
rejecting email left phone and fax readable. A newer same-model inference also
failed to supersede its quarantined predecessor.

Lucas authorized correction and publication on November 14. The application now
compares new content with active and conflicted candidates before status effects;
this records all relevant pairs before human review. It retains dismissed/held
relationships, original write ordering and terminal precedence. Reactivation is
not treated as a fresh assertion. Older experimental store formats are refused
before application admission because they may lack these edges; no content migration
or automatic reset is provided. This broader candidate set is an
explicit application choice, not settled normative interpretation.

[hcp-spec #37](https://github.com/loyalagents/hcp-spec/issues/37) asks for observable
candidate/activation, same-asserter ordering, human-resolution and recovery rules,
leaving eager detection versus activation-time reconciliation to implementors.
It is separate from committed acknowledgements, replay and inactive management reads.

## CR-Q11: Mutation Purpose And Person Corrections

The pinned §1.6/§5.1 classify create/revise/withdraw as context operations, including
when performed by a Management Client. §6.1.5.2 requires grant purposes, but
§§5.2.3–5.2.5 supply no selected mutation purpose. §4.2.6 states entry-purpose
restrictions as use/disclosure rules, while §18.4 requires person-facing correction.
The interplay for old versus new assertions and multi-purpose grants is unclear.

C4's hardcoded first purpose incorrectly denied editing a work-planning-only
entry. The November 14 correction selects and persists a supported purpose allowed
by the target's assertion/classification and the new assertion; approval shows and
rechecks that same purpose. No supported intersection still denies the edit without
removing management inspection. There is no login-based write bypass. This retains
the experiment's conservative single-purpose contract pending clarification.

[hcp-spec #38](https://github.com/loyalagents/hcp-spec/issues/38) distinguishes
mutation authority from response disclosure, and asks how the subject can correct
a purpose-restricted assertion under fresh authorization. Empty/disjoint lists,
multi-purpose selection, audit and principal versus asserter restrictions need
explicit outcomes. It does not change #36's completion-only proposal.

An additional [comment on #29](https://github.com/loyalagents/hcp-spec/issues/29#issuecomment-6885856155)
requests adversarial extension examples: preserve submitted standing/fixture claims
without treating them as provider-established assurance or confirmation. This is
guidance under existing preservation/provenance rules. C4 separates recorded facts
from clearly labeled raw document claims in management presentation.

## CR-Q12: Erasure And Append-Only Personal Audit

**Support is mandatory, contract choice pending.** Pinned §5.4.2 says implementations
MUST support hard deletion at the Context Subject's request, through a Management
Client acting for the Authorizing Principal; Context Clients can only withdraw.
§18.4 requires the person-facing capability, and §18.1 requires Core for every
provider conformance claim. Key destruction is permitted only if every key copy,
including backups, and the entry's unencrypted members are removed. §5.4.1 forbids
returning hard-deleted entries under any export option. Thus deferring hard delete
leaves required capability incomplete; the outstanding decision is how to reconcile
erasure with personal audit/replay, not whether hard deletion is optional.
Lucas selected D3=A: defer hard deletion until the contract is clarified. §8.5 explicitly permits a separate content-free
controller-side log to survive deletion, but does not waive §8.7 for the personal log.

**Pinned sources:** §§5.2.4–5.2.5 require revision/withdrawal reasons in audit;
§5.4.2 requires unrecoverable hard deletion; §§8/8.7 prohibit changing or removing
personal audit events through HCP operations. The separate controller-log rule in
§8.5 does not waive those personal-log constraints.

**Cases requiring a boundary:** optional audit data can contain an actual copied
entry payload, which remains reconstructible after deleting the entry tables.
A required revision reason can independently repeat the same fact; repetition
alone does not prove it is the same entry or a reconstructible copy. The draft
must distinguish copied payloads, required event facts and independently authored
text. Shared events also require treatment that preserves unrelated history.

C4 retains optional graph/proposal snapshots and content-derived bootstrap/review
fingerprints. Its [copy inventory](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#retained-copies-erasure-and-recovery-design)
is an inventory only, not authority to add a generic erasure system.

**Selected disposition:** defer runtime erasure and keep the missing mandatory
capability explicit. [hcp-spec #39](https://github.com/loyalagents/hcp-spec/issues/39)
now requests the precise personal-audit boundary; #23 separately owns replay of
actual erased entry responses. No audit redaction exception has been implemented
or adopted. First evaluate a concrete SQLite transaction when the contract is
resolved; add extra recovery state only for a demonstrated non-atomic boundary.
No semantic duplicate scanner, key subsystem or purge machinery is activated.

## CR-Q13: Notification Retry Age And Dormancy

Published as [hcp-spec #41](https://github.com/loyalagents/hcp-spec/issues/41) under the user's C5 issue authorization.

**Pinned sources:** §§6.2.3–6.2.4 and 9.9 require independently effective revocation,
durable delivered/abandoned outcomes, and retries with the same SET for at least
five attempts across at least one hour on retryable failures. Receiving clients
SHOULD reject `iat` more than 300 seconds from their local time; 400 terminates
delivery immediately, unlike other failures.

**Counterexample:** first attempt at t0 fails to connect; the first reachable retry
at t15m contains the identical token, now older than 300s. A strict receiver returns
400; the provider must abandon rather than replace its token or continue retries.
A provider stopped for 48h has the same tension on restart. Sleep is not an attempt,
and the provider must not backdate attempts or renew grant/copy deadlines.

**Recommendation:** preserve the same-token MUST and explicit 400 terminal rule.
Use real fixture receivers with (a) strict age rejection and (b) a documented,
bounded exception to the age SHOULD with signature/audience checks and jti replay
deduplication. Keep generic receiver interoperability unqualified. Propose an upstream
freshness/retry contract specifying original event time, acceptable token age,
deduplication retention and unavailable intervals, with a restart example. Do not
silently reissue tokens on retry or call SHOULD mandatory. #3 concerns expiry
deadlines and explicitly excludes this notification question; this proposal remains
local. Endpoint replacement/removal and signing-key retention across pending jobs
also require an explicit lifecycle contract before delivery implementation.

## CR-Q14: Sharing Reports After Authority Loss

Published as [hcp-spec #42](https://github.com/loyalagents/hcp-spec/issues/42) under the user's C5 issue authorization.

**Pinned sources:** §5.2.8 requires reports when the client next reaches the provider
and durable recording even when not permitted; §9.4.16 requires the token for the
grant under which sharing occurred; §6.2.2 immediately invalidates that evidence
on revocation. Sections 8.2/8.4 govern attribution and durable acknowledgement.

**Counterexample:** A shares at t0, the person revokes A at t1 while A is offline,
and A reports at t2. C4's ordinary HTTP gate rejects revoked credentials and OAuth
revocation can remove their stored binding. Treating the token as active again
would contradict revocation. An unauthenticated body naming A is not enough to
attribute an event to A either.

**Options:** retain current denial and call post-revocation reporting incomplete;
or define fresh, limited reporting authority bound to the historical client/grant,
with no context access. A third possible design records a report on a verified
historical-credential denial path; it too needs explicit retention, replay/forgery
and authentication rules and must never restore ordinary authority. Recommend
designing the fresh reporting-authority path upstream; do not implement it as an
undocumented exception. Dependent post-revocation report behavior is blocked;
valid-grant attributable unauthorized reports can be implemented independently.

Two additional cases need disposition: the report's untrusted `sharedAt` predates
a newly restrictive rule, and mixed refs include a never-disclosed or erased entry.
Define what `permitted` evaluates (provable historical permission versus current
permission), retain reported time separately from receipt time, and never fabricate
an entry ID or disclose a foreign ref's existence. Under C5's proposed no-sharing
policy, every attributable share is unpermitted; the broader historical-permission
case stays an explicit prerequisite to issuing sharing authority. Minimal linkage
after deletion depends on C5-D3. §9.6 does not prescribe sharing-report idempotency;
identical bodies can describe different actual shares. Recommend recording each
report and labeling possible retry duplicates, pending any explicit report-ID design.

## CR-Q15: Disclosure Summary History And Multiple Grants

Published as [hcp-spec #43](https://github.com/loyalagents/hcp-spec/issues/43) under the user's C5 issue authorization.

**Pinned sources:** §§7.6, 8.2/8.4/8.6 and 9.4.12. The summary must derive from
the person's audit, but the pin leaves empty-copy and multi-grant aggregation cases
unclear. C4 durably audits attempted release before socket handoff; later authority
or deadline changes can withhold it. A write can return completion-only success.
Neither event proves the client received the proposed representation.

**Concrete cases and recommended application interpretation:**

- A1 and A2 belong to one client. A1 receives revocation notice at t10; A2 still
  holds a usable copy through t20. Aggregate `usableUntil` must not become t10.
  Apply delivered notice to the relevant grant's copies, capped by their original
  deadlines, then take the maximum. A late notice cannot extend an expired copy.
- A query succeeds with no entries. Count a retrieval, but do not invent a copy
  deadline. The schema permits null `usableUntil`; the normative table calls it a
  date-time. Define nullable no-copy behavior explicitly, rather than claiming the
  schema settles it. Filtered summaries use selected disclosure facts but later
  revocation outcomes still constrain those copies.
- A query searched two categories but disclosed only one; later management
  recategorizes the entry without a version. Current state, searched categories and
  private whole-entry categories cannot reconstruct what the client was offered.
  Record minimal exact category snapshots and named client/operator facts in audit
  prospectively before enabling editors. Do not fabricate missing historical facts.
- Create/revise can disclose content too. Include possible write copies in entry,
  category, purpose and copy-deadline accounting; recommend counting only query/get
  events as `retrievals`, with write attempts explained separately. Do not fabricate
  a second `context.read` merely to make aggregation easy. Preserve uncertainty
  after lost replies and completion-only responses; a person-facing label should
  say these are possible disclosures, not verified receipt.
- Pending notification has no exact pinned enum value. Present pending details
  truthfully as an application supplement; do not claim delivered or exhausted
  retries. Most-recent-revocation outcome and all-grant copy cutoff are distinct.

Recommend one checked audit→summary fixture set and a short wording/schema
clarification. These application interpretations need plan disposition before
dependent implementation; any exact conformance claim retains the unresolved
pin interaction. Source inspection, not new runtime evidence, established these gaps.

## C5 Planning Adoption Disposition (2026-11-14)

The original planning review changed documents only; the subsequent user
activation now permits the bounded implementation and relevant issues. Normative target stays
`2e2939c9bebcefb3bed7bb3522231c0e4d65a315`; original adoption materials stay
`b764a058eac15a4cd843892e60473089b2e835bb`. Pinned §§5.4/6/7.6/8/9/13/18.4,
G4, and export/import/grant/report/summary schemas were consulted; schemas are
structural aids and normative prose governs conflicts. Read-only source specialists
also inspected G5 and the actual C4 copy/authority paths.

Connected GitHub reads on November 14 verified **#3/#19/#21/#23/#24/#25/#34/#38
open**. #19/#21/#23/#24/#25/#38 had zero comments; #3 had three C1–C3 evidence
comments and #34 had the selected cache-invalidation comment. Those comments do
not resolve the normative questions. That original read-only review wrote no issue/comment/PR or source and adopted
no revision. The later authorized publication created #39 (personal audit erasure)
and #40 (OAuth support); further issue evidence is recorded at implementation closeout. C4's #36/#37/#29 publication record remains
historical; this check is not a claim to have refreshed every issue.

| Finding / existing material | Disposition and smallest useful improvement | Owner / revisit condition |
| --- | --- | --- |
| Persistent election and security properties: §6.1.4/§13.6 and G4 are clear | Application implementation; use two review-bound acts and rotating refresh. No new consent protocol or generic skill needed. | C5 owner at C5c; D1 selects code/PKCE plus refresh; #40/CR-Q4 still blocks full OAuth-profile claim |
| §13.2 lacks minimum/conditional flow support | Published #40 requests a support/trigger/metadata matrix preserving all security requirements. | Orchestrator assigns spec follow-through when authorized; resolve before profile qualification |
| Category/purpose edits and unchanged content version are clear; conflict reevaluation can alter standing | Application stale-review/causal-order tests; extend #37 example locally with recategorizing an older assertion. D2 selects fresh exact person-correction authority as the design direction; #38 remains a contract dependency, with principal restrictions and response disclosure separate. | C5 owner C5b; orchestrator owns authorized upstream follow-through |
| #23 replay/erasure and CR-Q12 personal audit | Prepare create→erase→retry plus required reason containing the erased content, minimal markers and shared-event cases. Hard-delete runtime deferred until the contract is clarified; no speculative erasure architecture. | D3=A selected; C5g deferred pending #23/#39; orchestrator owns future spec assignment |
| #19/#21/#24 portability | D4 selects exact-import user attestation with separate limited-assurance evidence; D5 selects unambiguous imports and rejection of ambiguous category/policy cases. Preserve source records and explicit interpretation before apply so stronger verification/translation can be added later. No silent synchronization, trust upgrade or dropped policies. | C5 owner at C5f; review #21 application disposition; #19/#24 and chronology subcases remain blocked with no general round-trip claim |
| #25 empty import example | Use a complete valid export and semantic validation; existing defect need not block exports. Proposed checked worked example stays local. | Orchestrator on future publication authorization; C5 owner verifies its own fixtures |
| CR-Q13 notification token-age/retry tension | Same-token strict-age and bounded-exception receiver timelines, sleep/restart and terminal-audit cases. | C5 owner before C5d delivery; orchestrator assigns upstream resolution on authorization |
| CR-Q14 post-revocation reporting | Attribution/authentication and historical-policy timeline; valid-grant forbidden reports remain independent. | C5 owner for limited-reporting design; product/protocol decision before dependent route; orchestrator upstream owner |
| CR-Q15 summary gaps | Checked audit→summary examples, exact disclosure snapshots, empty/multiple grants and attempted writes; no invented receipt. | C5 owner C5b/d, before mutating classification; orchestrator upstream follow-through when authorized |
| C4 expired-copy replay versus C5 handoff | D6 selects denial after original `useUntil`, retaining duplicate suppression and separate authorized fresh reads. C4 code/tests and CR-Q2 historically allow exact expired-response replay; preserve that evidence. This disputed case has valid current authority, unlike already-denied authority loss. | C5 owner before changing requirements/tests: review the selected delta and explicitly disposition §9.6's original-response requirement; no new normative resolution is implied |

**C5f import admission dependency, from independent plan review:** §§4.7/15.1–15.3
apply to accepting imported model inferences too. Existing local and accepted
intra-batch statements must participate in conflict/expiry evaluation before
exposure, with actual local effects audited atomically. An active imported inference
contradicting an authoritative local person statement cannot bypass quarantine
through import. Do not replay a foreign graph event as a local management act or
make an absent/rejected/erased relationship target live. Preserve source provenance
without assigning it new local authority. #19/#37 need a concrete cross-provider
same-asserter chronology and relationship-history disposition: import time, array
order and source timestamps alone do not establish which assertion should supersede
another. C5 owns these cases and their preview/reordered-batch/rollback tests; they
remain blocked until reviewed, independently of unambiguous import paths.

CR-Q8 remains provisional fail-closed omitted-category behavior; CR-Q9 must be
resolved before sensitive real-data C6/C7. N3's coincident grant/token expiry does
not independently isolate the grant deadline; persistent/null-expiry work renews
affected tests without overstating that evidence. N4 remains C7. Broad model
identity assurance and slow physical COMMIT remain separate from C5 permission/
erasure decisions. A proposed smaller implementation slice never closes the full
C5 governance/portability roadmap or permits a conformance claim.

## C7 HTTP Query Parsing Follow-Up (N4)

**Historical C3 interoperability limitation:** the shared request parser matched
content types exactly. C3 rejected `application/json; charset=utf-8` with 422,
accepted a simple form-encoded query, and used JSON.parse's last-value behavior for
duplicate JSON keys. These are parser choices, not an established authorization
bypass or a new normative HCP interpretation.

**Owner / revisit (planning record):** the C7 binding owner must define and test query media-type
handling before affected implementation or the bounded real-host trial: parameterized JSON, rejection of
unsupported query encodings, and an explicit duplicate-key policy. Prefer a
query-specific JSON path while retaining form parsing for OAuth/human routes;
verify compatibility with the then-selected binding. This record neither changes
the parser nor activates C7. C3's selected-client evidence does not establish
general HTTP interoperability.
The [C7a parser proposal](c7-read-brief.md#cr-q8-and-n4) selected parameterized UTF-8
JSON, rejection of other query encodings and duplicate decoded member names at every
depth, and retention of OAuth/human form parsing. That planning choice is now implemented
and tested in the [C7a implementation](c7-read-brief.md#c7a-implementation-record-2026-11-21),
published in [PR #212](https://github.com/loyalagents/context-router/pull/212).
It remains an application parser policy, not a new normative HCP interpretation;
the [Claude correction round](c7-read-brief.md#claude-review-correction-round)
renews affected validation and exact-candidate CI before merge.

## C5 Implementation Evidence (2026-11-15 UTC)

The [implementation checkpoint](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#c5-implementation-checkpoint-2026-11-15-utc)
records the selected D1/D2/D4/D5/D6 contracts, focused failure/restart/browser
evidence; final review/CI passed in [PR #208](https://github.com/loyalagents/context-router/pull/208),
with local aggregate-crash limitations preserved in the merge record. Same-token strict-age rejection and an explicit
exception receiver are both exercised (#41); attributable forbidden reports are
durable but expired/revoked credentials remain denied (#42). Summary/filter
interpretations (#43), exact subject-set association (#21), conservative
chronology/foreign-graph refusal (#19/#37), principal-preserving person correction
(#38), and expired-copy replay denial (#34) remain local experiment choices.
C5's authorized upstream evidence updates are historical; C6 planning authorizes
no upstream mutation. None of these
results adopts a new normative pin or closes hard deletion (#23/#39), broader
OAuth profile support (#40), source-audit/history translation or real-client claims.


## C6 Planning Adoption Disposition (2026-11-15)

Read-only source assessment at CR merge `c3c953a769596930b5b760735344f3f89626fd55`,
with normative `2e2939c9bebcefb3bed7bb3522231c0e4d65a315` and original adoption
materials `b764a058eac15a4cd843892e60473089b2e835bb`. Consulted pinned §§5.1/5.2.4/
5.4, 6.1/6.1.9, 8 and 18.4, the revise-request schema, and G1/G4 guidance already
used in C5. Normative text governs schema omissions and disagreements. Sibling
HEAD `5fc62a413794b5927f1251968e04381044af92c1` is not adopted. No upstream status
refresh, source/branch change, build, issue/comment/PR or publication occurred.

| Experienced-team finding / existing material | Application disposition / smallest justified upstream work | Owner and revisit condition |
| --- | --- | --- |
| §18.4 requires person enumeration; §5.1 disallows bulk Context Client retrieval. Guides leave ordinary UI design to applications. | Reuse authenticated HCP management inspection for the dashboard. Do not turn query/export into an enumeration workaround or move legacy GraphQL over the HCP database. No new protocol operation or generic integration skill is justified by this planning evidence. | C6 writer at first source journey; revisit guidance only after actual implementation friction is demonstrated |
| Existing C5 exact correction works under the selected local #38 disposition; §§5.2.4/6 keep write authority distinct from login and response authority. | Reuse the exact one-use grant and separate response-release gate; show whole replacement, new asserter, evidence/assertion effects and no inherited confirmations. String-only editor explicitly excludes structured/unsupported records. The schema is a structural aid, not permission to omit normative replacement or purpose requirements. | C6 writer/reviewer before correction implementation; orchestrator follows #38 separately when authorized |
| Current source has direct CAS, identity seed and location-cascade writers, plus old prompt/export/history readers. A preference-service wrapper is insufficient. | Full [inventory](gap-analysis.md#c6-current-access-path-inventory-2026-11-15) and isolated composition are application work. A future reusable guide example should show producer **and** consumer closure only if repeated adoption experience warrants it; no upstream change needed now. | C6 writer at each selected workflow/composition expansion |
| C5-D3/#23/#39 still lack the accepted erasure/audit/replay boundary. | Hard deletion stays unavailable; retained withdrawal or whole-envelope reset is not erasure. No purge/encryption machinery added. Synthetic-only planning can proceed. | Orchestrator assigns separately authorized protocol work; revisit **before any personal-data extension** or full Core qualification |
| CR-Q9 directive text/category association can disclose withheld categories; CR-Q8 omitted-category behavior and N4 parsing remain unresolved for broader use. | Keep present synthetic interpretations. Do not drop directives or claim category withholding eliminates inference. No new MCP/client exposure here. | Orchestrator: resolve/adopt CR-Q9 before sensitive real data; C7 owner: CR-Q8, N4 and HTTP/MCP parity before real-client qualification |
| C5 imported standing (#21), broader history/collisions (#19/#24/#37), OAuth breadth (#40), notifications (#41), reports (#42), summaries (#43), dormant expiry (#3) remain bounded. | Carry existing selected contracts and limits. Prior issue/comment submissions are not merged/adopted resolutions; no issue response silently changes the pin. N3 still lacks independent grant-deadline evidence. | Orchestrator tracks capability-specific fixes and explicit adoption before affected expansion/C8; C6 source UI must not advertise broader support |

**Upstream disposition: none newly submitted or changed in C6 planning.** This is
required by Lucas's explicit unchanged-spec boundary, not a claim that existing
questions are solved or issue tracking replaces eventual fixes. The orchestrator
owns separately authorized follow-through; dependent capabilities remain gated.
The experienced-team limitation remains: source review and a plan are not a new
team's adoption trial, runtime conformance, memory quality or task-outcome evidence.

## C6 Postimplementation Adoption Disposition (2026-11-15)

A fresh read-only adoption reviewer assessed the frozen first C6a–d candidate and
current upstream issue/comment bodies. Requested configuration was Astra/high,
accepted by the coordinator; actual execution tier is unverified. No new issue or
comment update is recommended. Source launcher, profile ownership and dashboard
presentation are application work under the existing pinned contract.

The [latest #36 completion comment](https://github.com/loyalagents/hcp-spec/issues/36#issuecomment-6900763542)
already covers expiry during rendering, withheld details, minimal original-channel
known-commit acknowledgement and uncertain-error refusal. The C6 encoded-link
correction supplies another application instance of that boundary. The
[#38 correction evidence](https://github.com/loyalagents/hcp-spec/issues/38#issuecomment-6889856407)
already covers exact one-use person authority, purpose distinctions and retained
principal restrictions. Repeating browser/UX progress would add no new protocol
question. Exact comment bodies/IDs were available; their creation/update timestamps
were not returned by the connector.

Existing issues remain unresolved, including D3 hard deletion and CR-Q9 directive/
category inference. Neither this assessment nor the browser-lifecycle review fixes
change the normative/adoption pins, authorize personal or sensitive data, close
broader C6/C7/C8 work, or establish conformance. No upstream source, issue, comment,
branch or publication was changed.
