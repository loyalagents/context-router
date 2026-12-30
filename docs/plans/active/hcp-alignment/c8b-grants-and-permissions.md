# C8b — Grants and permissions for the synthetic HCP demo

**Historical implementation record.** [#231](https://github.com/loyalagents/context-router/pull/231)
merged at `dd85352a`. Lucas approved the revised plan after two independent
reviews. The assignments, sequence and approvals below applied to that work.
The [results](#implementation-record) cover the synthetic provider and controlled
consumers only. For exact memory permissions see [P2](../hcp-app-migration/README.md#p2-complete-the-shared-product-flows).
A query result limit cannot restrict a grant to the reviewed version.

| Boundary | Decision |
| --- | --- |
| Source | [CR #229](https://github.com/loyalagents/context-router/pull/229) merged at [`1da45b9c`](https://github.com/loyalagents/context-router/tree/1da45b9c3c4001f0fef5b0dcd73dd07ea129757c). GitHub main matched at planning. The reviewed head `583299c0` has the same tree. C8a evidence applies to C8a only. |
| Protocol | [HCP 2.0-draft-4 at `3b35be43`][draft] for both requirements and adoption materials through C8d. All section numbers below refer to this exact draft. No spec changes. |
| Ownership | The original orchestrator retains sequencing. The C8b coordinator owns the plan. After activation use one sole writer, an isolated CR checkout from the verified base, internal checkpoints and one cohesive PR. Leave existing checkouts, the sibling repository, prior trials, installed app, personal state and client configuration alone. |
| Risk | Sensitive authorization, disclosure and SQLite recovery. Independent plan review precedes implementation. Fresh review of the full frozen diff precedes handoff. |
| Timing | Roughly 19–33 active hours across the seven checkpoints, excluding independent review, CI and material corrections. Estimates guide sequencing only. |

Read the [alignment brief](README.md), [C8 decisions](c8-resolution-brief.md),
[C8a checkpoints 6 and 9–13](c8a-draft4-adoption.md), [gap matrix](gap-analysis.md),
[integration reference](../../../useful/HCP_INTEGRATION.md), [source runbook](../../../useful/HCP_SOURCE.md)
and [workflow](../../../useful/AGENT_WORKFLOW.md). Follow root
[AGENTS.md](../../../../AGENTS.md) at the implementation revision.

## Outcome and ownership

This diagram shows the original sequence. [HCP alignment](README.md) tracks
the current owners and remaining qualification work.

```text
C8a  Draft 4 routes, OAuth, projections, experimental discovery   merged
  |
C8b  Bounded grant, enforced reads, history, termination         this plan
  |
C8c  Existing synthetic Mac demo, memories and Claude wiring
  |
C8d  Fresh isolated rehearsal on the actual host
  |
C9   Remaining capabilities and formal qualification
```

The person approves a short connection, sees one permitted preference retrieved
by query and then by its returned reference, sees a work request refused,
inspects Activity, revokes the exact grant and observes a new read fail.

**A category grant can reach multiple memories.** The controlled fixture has
one eligible synthetic preference and one work entry. Use `maxEntries: 1` for
the journey. This limits the response, never the grant. C8c must inventory the
existing demo dataset and decide whether to narrow to specific entries before
connecting a larger store. Never silently give the host access to more data.
Extra scenarios, a general permission editor and visual improvements can wait.

```text
Registered client --> /auth --> human review --> approval --> /token
                                                   |            |
                                                   v            v
Management browser --------------------------> authority <--- HTTP / MCP
  |                                              |
  |                                   owned SQLite transactions
  |                                   grants, policies, refs,
  |                                   audit events, notice queue
  |                                              |
  +---- Permissions <---- current grant -----------+
  +---- Activity    <---- recorded events ---------+
  +---- Disclosures <---- copies and outcomes -----+
```

Keep the existing provider and application services. Use the registered
provider base URL as the OAuth resource, `/v2/mcp` for tools, and separate
management credentials for governance. The host holds the bearer. No model
receives it. The dashboard login and fixture initialization confer no client
read authority.

## Checkpoint 1 — Establish the baseline and regression map

**0.5–1 hour remaining.** Reuse completed discovery. At activation verify
the base and any intervening changes, then bind the review and checks to the
actual candidate. No new framework, test harness or CI routing.

| Existing behavior to preserve | Source and executable evidence to inspect first |
| --- | --- |
| Static registrations, verified OAuth callbacks, strict form fields, resource and S256 checks, affirmative consent, singular own grant and distinct management list | `source.ts`, `oauth.ts`, `http.ts`, `authority.ts`, `oauth.test.cjs`, `persistent.test.cjs`, both HCP browser suites |
| Two-entry localhost profile, helper and exact grant controls | `scripts/hcp/{authorize-host,trial-protocol,claude-trial}.mjs`, `source-host.test.cjs`, `host-helper.test.cjs`, `mcp-observer.test.cjs` |
| HTTP/MCP selection, grant-specific references, release checks and durable attempted reads | `disclosure.ts`, `policy.ts`, `mcp.ts`, `read*.test.cjs`, `mcp*.test.cjs` |
| Reopen, revocation, summary, Activity and notification handling | `store.ts`, `schema.ts`, `audit.ts`, `notifications.ts`, `authority.ts`, both presentation modules and the recovery, governance, Activity and notification suites |

Backend paths below are relative to [the provider][src] and [its tests][tests].
Check affected consumers outside those directories as well. Use §§5–10 and
13 for the selected routes. Preserve the two-client A/B composition, fixture
initializer, person-write authority and retained write/retry protections.

**Exit.** Reviewers have independently checked the proposed contract and
failure paths. Record findings and resolve blockers before runtime work.
For each later checkpoint, first add failing cases or update only expectations
that intentionally change. Reproduce the gap, make the smallest correction,
then report focused passes, failures and pending validation. A passing existing
case is regression evidence and needs no rewrite.

## Checkpoint 2 — Enforce the demo grant before issuance

**4–7 hours. Highest priority.** Under §§6.1 and 13.3–13.6 the person
approves specific terms. The 900-second restriction is a CR demo choice.
Today the form and repository default to 14,400 seconds. The helper checks
the result only after exchange. The four-hour case in `source-host.test.cjs`
currently demonstrates a late refusal.

| Term | Approved envelope for the registered Claude Code profile |
| --- | --- |
| Client and operator | Resolve the immutable registration from the provider configuration. Never select a policy from a display name or request-supplied operator. |
| Access | One detail, `read` only, `general_preferences` only, scope `hcp:general_preferences:read`. No write, sharing, extra detail, unsupported narrowing or added authority. |
| Purpose | Exactly `https://example.test/purpose/synthetic-review` with the existing trusted description. Require it in structured details. Scope-only consent requires an explicit choice of that purpose. |
| Duration | Temporary only. Default and maximum 900 seconds. Show the fixed deadline at review. Reject larger or invalid values. Shorter positive integer durations are allowed. No refresh token or persistence election. |
| Copy terms | Explain the current one-hour maximum and earlier applicable deadlines. No notification endpoint or directive-following claim for this registration. |

Use one provider-side rule in `policy.ts` and `authority.ts`, shared by
`oauth.ts` preflight and the `http.ts` consent page. Keep the normal path
short. Show the approved scope and duration, remove irrelevant expansion
and persistence controls and preserve explicit approval and decline. Keep
the independent helper check. Reject profile-incompatible details, including
an entry selection the current helper cannot accept, without silently
clamping, dropping or rewriting requested authority.

Enforce the original request and selection at review, refuse a direct
persistence election and recheck the stored review against the trusted
registration in the approval transaction **before inserting the grant**.
Check the session, CSRF, one-use binding, current standing rules and reviewed
deadline. Use `consentPolicySequence` to detect policy changes even after
restoration. An unrelated entry change or expiry must leave consent usable.
Refuse potentially applicable malformed directives before demo issuance
using the selector rule in checkpoint 3. Never issue and then compensate by
revoking. Bound code and token lifetime by remaining authority. No zero-life
success or deadline extension. Preserve other clients' supported options.

**One decision per interaction (§6.1.7).** In `http.ts` the interaction
is captured before the body arrives. Decline finishes OIDC while approval
commits locally first. A stale approval is a risk to reproduce. After body
receipt verify the live consent prompt, session, original client and request.
In the approval transaction verify the same interaction is still pending.
Check the earliest interaction, session, review and grant deadline again
before commit. Serialize approval and decline by interaction. Record the
winner durably, even for decline without prior review. A winning decline
invalidates pending reviews before returning refusal. A losing submission
cannot reopen review or complete another callback. Keep redirects and
asynchronous OIDC calls outside SQLite transactions.

**Invalid forms.** `keys` limits field names but allows omissions. Validate
required scalar fields per action before hashing or database work. Include
persistence, approval, decline and management revoke. Reject missing, empty,
repeated and malformed fields with controlled 4xx responses. No issuance,
revocation or store failure from invalid input. A separate valid revocation
must succeed without restart. Keep genuine storage failures latched.

**Tests first.** Extend `authority.spec.ts`, `oauth.test.cjs`,
`source-host.test.cjs`, helper and browser cases. Exercise untouched default
approval, shorter duration, 900, 901, 14,400, malformed values, extra actions,
categories, purposes, details, spoofed descriptions, direct persistence POST,
changed policy, unrelated entry expiry, expired and substituted reviews.
Test both OAuth forms. Hold an approval body across decline and across
interaction expiry with a still-valid review. Reverse the race. Try a
wrong prompt, duplicate submit, back-navigation and replay after reopening.
Assert one winning decision for a completed interaction, at most one
callback, and no usable authority if declined or expired before approval.
Keep local refusal for ambiguous envelopes or untrusted destinations, exact
verified error POST with state and issuer, distinct invalid details, scope
and target errors, one decline callback, no exchange after refusal, PKCE,
correct retries after invalid token parameters and replay denial. Compare
history to the pre-existing revoked initializer. Check no usable code, grant,
token, refresh authority or read from a rejected request, including on reopen.

**Exit.** The actual loopback helper accepts the default consent without a
manual duration correction. Token, own grant, management and issuance event
agree. Test helper rejection of fabricated broad responses independently.
A lost response after valid consent is a separate recovery case. Inspect
the recorded outcome and never automatically repeat the approval.

## Checkpoint 3 — Enforce reads and isolate malformed directives

**2–4 hours.** Keep the existing shared read path and synchronous handoff
under §§5.2.1–2, 5.2.6, 6.1.5, 6.2–6.4, 7 and 10. The remaining risk is
silently discarding a retained restriction before validation.

```text
HTTP query/get ----+
                   +--> authenticate --> active grant and client
MCP query/get -----+         |                   |
                             |        action, purpose, category, ref
                             |                   |
                             |        standing rules and version policies
                             |                   |
                             |        select, minimize, apply directives
                             |                   |
                             +------> recheck and serialize entire result
                                                 |
                                       commit attempted disclosure
                                                 |
                                       final deadline checks --> handoff
```

In `policy.ts`, `disclosure.ts`, `authority.ts` and `core-contract.ts`, share
a client-output check for own-grant and both read bindings. Today
`matchingDirectives` and `readDirectives` can treat `[]` as matching nothing.
Assess each selector independently before allowing it to exclude a directive.
Omission means unrestricted. An empty or otherwise invalid selector proves
nothing. A separately valid, disjoint selector can prove irrelevance.

| Retained directive | Decision |
| --- | --- |
| Empty categories, operator matches or is absent | Refuse the potentially affected response, including an empty query where a global restriction cannot be excluded. |
| Empty operators, valid categories overlap or are absent | Refuse the potentially affected response. |
| Both empty or no reliable exclusion | Refuse. |
| Independently valid operator mismatch or disjoint category set | Skip only when that valid constraint proves the directive cannot apply. |

Use grant categories for the own grant. For reads evaluate full category
membership of actual selected entries, including categories hidden from the
client projection. A query filter alone cannot exclude a multi-category
match. Validate every applicable document. For an affected request use
the existing generic HTTP 503 or MCP 500 / JSON-RPC `-32603`, without a
scope challenge, private data, new reference or successful read audit.
Keep ordinary unauthorized and unknown-reference denials opaque. Use the
existing recoverable result-error path. Do not weaken the storage-fault
latch or make management, removal or revocation depend on projecting a
client result. Keep `policyEffects` and administrative comparisons safe
on corrupt selectors, conservatively invalidating affected saved responses.

**Separate OAuth projection.** `http.ts` calls `ownGrant` after committing
approval and `oauth.ts` also uses it for credentials. Give those paths the
same checked active-grant projection with opaque references, independent
of the client-facing directive list. Keep credential, client, scope and
lifetime checks. Never let a first directive check after commit turn a
rejected request into durable authority. Checkpoint 2 uses the same selector
validation before approval. Later corruption withholds affected own-grant,
query and get results while preserving management and revocation.

**Tests first.** Extend `read-contract.test.cjs` with each selector alone
and together, current and historical get, matched and empty query, unrelated
categories, multi-category entries, valid global directives, removal,
restart and revocation. Seed corruption before review, between review and
approval, and after issuance on closed disposable fixtures. Check no grant
on an affected demo approval, retained history, removal with active grants,
unaffected client refresh and no private IDs in OAuth results. The default
A/B registrations share an operator, so use distinct operator fixtures
for a genuine operator mismatch. Keep new policy and import rejection tests.

Run `read.test.cjs`, MCP parity/release and read recovery cases covering
wrong purposes, mixed or omitted categories, explicit empty categories,
narrowed references, cross-grant and missing references, standing rules,
selected/latest purpose restrictions, A1/A2/B and both orders of a read
racing permission loss. Verify no fallback grant, leaked private ID or
successful handoff after a deadline. A committed attempt remains recorded
if the result was withheld after commit.

**Exit.** Both bindings agree. Management can inspect, revoke and remove a
bad directive. Unaffected grants continue operating. The authorized client
recovers after removal unless its grant ended.

## Checkpoint 4 — Make expiration and revocation terminal

**4–6 hours.** Apply §§5.2.7, 5.5, 6.1.4, 6.2–6.3, 8.1–8.2, 9.4.6
and 9.8. Current reconciliation runs at open and on store reads and writes.
`expireGrants` uses `effectiveAt`. `revokeIn` skips only revoked rows, and
the grant card still offers an explicit revocation after expiration.

```text
Request --> review --> decline or refusal --> no grant
               |
          explicit approval
               |
             active
          /          \
   revoke first      deadline reached first
       |                      |
    revoked                expired
       |                      |
  no further reads      no further reads
       |                      |
  repeat authorized DELETE leaves either state unchanged
```

- Serialize the transition in `authority.ts` using one decision time. At
  or after the deadline expiration wins over a pending revocation. Centralize
  the guard across management, OAuth replay, client relinquishment and rules.
  Reconcile overdue authority before admission. Protect the transaction
  boundary against time passing during processing. Invalidate affected
  responses and credentials without disturbing sibling grants.
- Commit an active revocation, its single event and any due notice atomically.
  No network wait, shared unknown-sender budget or MCP tool limit may block
  revocation. Combined standing rules covering all grant categories revoke
  it. Partial denials withhold covered categories. Removing a rule never
  restores revoked authority.
- Authorized management DELETE returns empty 204 for active, already revoked
  and expired grants. Preserve both terminal states. Never add another event
  or notice for a terminal grant. Unknown and unreachable IDs yield the same
  403. A client can relinquish only its own grant, with no notice to itself.
  A fresh read with invalidated credentials yields 401.
- **Retry decision for CR.** §§5.2.7 and 9.4.6 describe an idempotent
  relinquishment. Apply that guarantee after authentication (§§5.5 and
  6.2.2). A valid self-relinquishment gets 204. An expired or invalidated
  bearer, including on retry, gets 401. A valid bearer naming any other
  grant gets 403. Independently authorized management retries get 204.
  Record this interpretation at closeout. No stale credential exception.
- Today `http.ts` passes only IDs into `relinquish`. Revalidate the actual
  presented evidence and its binding at the decision. Carry the credential
  deadline through the final commit guard. Do not invalidate a legitimate
  self-relinquishment by checking its own staged revocation as prior state.
  If only the credential expires, reject without changing the active grant.
  If the grant deadline wins, commit expiry and its event before replying,
  with no revocation or notice. Recheck management sessions as well.
- In `store.ts` retain atomic status and event reconciliation, including
  restart before serving, and schedule a bounded sweep in the owned
  `composition/hcp-authorization.ts` lifetime for a provider running idle.
  Enforce at the deadline, record by first affected access and within 24
  running hours, and cancel scheduled work on close or startup failure.
  Preserve side-effect-free preview paths. If reconciliation cannot commit,
  refuse service until recovery, including public discovery and MCP routes.
  Check provider health without reconciling during a preview. Never count
  stopped time or backdate events.
- New `grant.expired` carries `reason: expiresAt` and `data.expiredAt` equal
  to the original deadline. Its timestamp is actual append time. Use
  `data.validUntil` for new `context.expired` events from reconciliation and
  import. Preserve retained events as recorded. Update the management and
  Activity presenters, remove the expired grant action and handle a stale
  form submitted after expiry without claiming a revocation.

**Tests first.** Change the outdated expired-to-revoked expectations in
`activity.test.cjs` and `notifications.spec.ts`. Extend authority, expiry,
recovery, policy and browser coverage. Use controlled clocks for either
ordering, equality, 48 hours stopped, continuous idle time without another
request, repeated startup, audit failure and interrupted commits. Test
unknown IDs, valid self-relinquishment and cross-grant attempts, a saturated
tool budget, refresh denial, stale approval, write retry invalidation and
independent active siblings. Preserve actual process restart coverage.

- Advance time after token lookup and immediately before commit. Include
  a shorter-lived token on a persistent grant, grant expiry during a read
  and revocation crossing the grant deadline. Assert status, events, notice
  count and retry codes before and after restart.
- A normal store read reconciles overdue records. To prove an idle sweep,
  inspect committed SQLite rows read-only in a disposable fixture **before**
  any provider request, inspection or reopen. Inject a sweep failure. Check
  public and protected routes fail closed through recovery, then exactly one
  expiry per affected grant and entry. Keep preview regression coverage.

**Exit.** Exactly one ending per grant, accurate timestamps, immediate
denial and no resurrection. Recovery and notices agree with the durable
decision even after a lost reply.

## Checkpoint 5 — Align permissions, Activity and audit navigation

**3–6 hours.** Apply §§8.1–8.4, 9.4.7 and 9.5. Existing Activity derives
historical policy matches for people. JSON audit and export currently use
the same broad predicate. `auditPage` checks only filters supplied again,
treats an empty cursor as absent and stores no caller identity.

1. Separate the protocol predicate from Activity in `audit.ts` and
   `authority.ts`. For JSON audit and its filtered export select a client
   by a context or management client initiator or by recorded grant
   beneficiary. Exclude provider and authorization-service initiators even
   on an ID collision. Match category against recorded top-level
   `categories` only. Keep richer historical policy associations and
   category context in Activity, clearly labelled. Exact grant links
   match only recorded IDs. Never infer old events from current access.
2. Retain opaque ten-minute SQLite snapshot cursors. Bind the continuation
   to the provider, subject, authenticated principal and management client,
   view, exact normalized filter keys and values, snapshot maximum and last
   append position. Derive identity server-side independently of session
   rotation. No raw keys, credentials, content or readable offsets. Check
   current authorization at every page and final handoff. The current
   provider has one management identity. Use an isolated identity fixture
   to test another caller without introducing a new production login.
   Give each first page a fresh traversal identity. The current deterministic
   continuation can renew an expired cursor when the same page is requested
   again. Preserve stable continuation on replay within a live traversal.
   Never revive a dead cursor, even for identical filters and snapshot.
3. In `http.ts` and the presenters preserve filters in every next-page link.
   Preserve the selected historical entry version alongside its cursor.
   Distinguish empty cursors from unused browser form fields. Combine filters,
   compare inclusive date bounds, traverse in append order even on timestamp
   ties and return null at exhaustion only. A changed limit is allowed.
   Reject missing, changed or added filters and empty, repeated, unknown,
   malformed, wrong-view or expired cursors with HTTP 422 on the protocol
   route. A different authenticated caller gets 403. Preserve browser
   invalid-navigation behavior and deny context credentials access to audit.

**Category snapshots for new events.** Use the affected grant's categories
for grant lifecycle and notice events. For queries record searched categories
plus actual disclosed membership, for get record disclosed membership.
Keep `categoriesSearched` and each copy's `disclosed[].categories` separate.
A search alone never creates a disclosed category in the summary. For rules
and directives use explicit scope, with no category match for a global policy.
Record both old and new sets on recategorization, including import mappings.
Preserve existing report filtering from recorded possible categories on new
events without extending sharing support. Leave retained events intact.

**Tests first.** Separate the C7c Activity and protocol expectations in
`activity.test.cjs`, `governance.test.cjs` and `audit-summary.spec.ts`.
Verify issuer, initiator and affected client, exact event and grant links,
entry and grant history continuations, filtered export, inclusive bounds,
every cursor failure above, changed limit, session renewal, lost authority,
concurrent appends, reopening, no duplicates or omissions and final HTML
and JSON authorization. Repeat an identical first page after expiry, then
retry the old token. Check historical version links, role collisions, scoped
and global policies, mappings, empty searches and actual copies separately.
Keep the Activity allowlist for sensitive fields.

**Exit.** Management shows current status and approved scope. Activity
distinguishes permission from use, attempts from receipt and policy relevance
from causation. All views agree on exact grant IDs and historical deadlines.

## Checkpoint 6 — Account for copies and retry notices by grant

**4–6 hours.** Apply §§6.2.2–6.2.4, 7.6, 8.2, 8.6, 9.4.12 and 9.9.
The current summary already considers delivery for each copy. It collapses
notification state to one client outcome plus a pending list, and the grant
card uses the raw maximum. The worker resends cached signed bytes. The
Claude profile has no notification endpoint. Use controlled fixtures here.

**Copies.** In `audit.ts`, `authority.ts` and management presentation, use
the same grant-specific facts. For each selected grant take the latest
recorded copy deadline and cap it at earlier acknowledged delivery for that
grant. Aggregate the resulting deadlines by client. Keep null for no copies,
count empty retrievals and include content-bearing write results. Apply
disclosure filters first but retain later outcomes for selected grants.
Expose `notification` on each grant as `none`, `pending`, `delivered` or
`abandoned`. Replace the ambiguous client-wide fields and update consumers.
Preserve original recorded deadlines and the distinction between last possible
use and observed notice delivery. Report abandonment and the last copy
deadline to the person. Acknowledgement never proves erasure.

**Store format.** Plan one synthetic `schema.ts` change from v4 to v5 for
both lease and data. Apply the admission checks with the first format change
if checkpoint 2 needs it. Use fresh, disposable stores for each iteration.
Test v4 lease alone, v4 data alone and both against the candidate. Preserve
SQLite hot-journal recovery before application admission and prove refusal
without conversion or reset in ownership tests. Leave actual prior stores,
journals and trial evidence untouched.

**Delivery.** Bind one durable `jti`, event, grant, recipient, endpoint and
original last-use deadline to each due job. Use one revocation instant for
the decision, event and job. In `authority.ts` and `notifications.ts` verify
the job against that grant, client, audience and exact registered destination
before signing afresh with current `iat` immediately before each send. Today
the worker accepts any registered endpoint and resends cached signed bytes.
Preserve signing material boundaries, sequential delivery and bounded shutdown.
Invalid local destinations and signing failures count as zero sends. Surface
them for recovery without busy loops or blocking other clients.

- Preserve 5/10/20/40 minute exponential waits. Count actual attempts only.
  On retryable failures require at least five attempts spanning at least
  one hour before abandonment. Downtime never counts as an attempt.
- On a 202 capture the observed acknowledgement time immediately, before
  reconciliation or a delayed outcome write. Store that time as private
  audit metadata linked to the outcome in the same transaction. Derive
  deadlines from it. Preserve actual event append time and the fixed §8.2
  wire shape. A 400 ends delivery as abandoned with the supported receiver
  error code when available. Commit terminal state and exactly one outcome
  event together. Signing or delivery failure cannot roll back or delay
  local revocation.
- After a crash between sending and recording, retry the same notification.
  Never infer acknowledgement. Count confirmed attempts conservatively and
  verify receiver deduplication by `jti` with a controlled receiver.

**Tests first.** Replace cached-byte assertions in `notifications.spec.ts`
and `notifications.test.cjs` with verified signatures, stable event and
identity, and actual signing times using an advanced clock. Preserve crash
injection at equivalent remaining transaction boundaries. Exercise strict
receiver age after 48 hours, duplicate receipt, outages, stalls, signing
failure, exhausted retries, terminal responses and restart. Cover schema
refusal and ownership, simultaneous A1/A2/B grants, filtered histories,
late delivery and lost acknowledgements. Swap two registered destinations
in a controlled two-endpoint fixture. Assert no send to the wrong recipient.
Delay the outcome commit past copy expiry after an earlier 202 and verify
the earlier cutoff persists on reopen. Expect `none` for no endpoint, no
copies, self-relinquishment or expiry.

**Exit.** No notice or deadline leaks across grants. Expiry does not shorten
existing copies. No stale signature, duplicate outcome or claim of erasure.

## Checkpoint 7 — Prove the journey and review the candidate

**1.5–3 hours plus reviews and CI.** Extend the existing source-host and
browser fixtures, retaining the controlled discovery check and real loopback
helper. Use a fresh synthetic source and isolated HTTPS, SQLite and browser
profiles. No installed app, live client, subscription or model is required.

```text
Request --> approve default 15-minute maximum --> verify exact grant
   --> query one preference --> get by returned ref and same purpose
   --> work request denied --> inspect exact grant and Activity
   --> revoke manually --> fresh query and get denied
   --> restart --> same credential still denied
```

**Tests first and exit.** Verify semantic results and returned ref, HTTP
and MCP wire behavior and audit correlation. Separate the initializer grant.
For the short journey expect one demo issuance, two one-entry retrieval
attempts for the same private entry and one revocation. Denied calls add
no successful disclosure. No uncredentialed access, automatic reauthorization,
fallback grant or reuse of prior content as evidence. Keep C8a's separate
positive pre-revocation reopen case. Exercise independent expiry, decline,
corruption recovery and multi-grant cases outside this short journey.

### Validation and finalization

- After activation preflight Node 24.21.0, pnpm 10.25.0, frozen dependencies,
  OpenSSL and the pinned browser. Run `pnpm check:toolchain`, generate Prisma
  and rebuild the backend before compiled tests. During iteration use
  `node --test --test-concurrency=1` with the affected files above and focused
  Jest suites. Include owned real SQLite, HTTPS, process, fault and Mac
  persistence checks. Isolate state, ports and output directories.
- On stable inputs run the HCP local-database suites with
  `pnpm --filter backend test:local-database:tests-only --testPathPattern=hcp-experiment`
  after the prerequisites. Run both `apps/web/test/hcp-oauth-browser.test.mjs`
  and `apps/web/test/hcp-source-browser.test.mjs` with the pinned browser.
  Check affected write, recovery, import, helper and documentation consumers,
  contract fixtures, Markdown links, formatting and whitespace. Update the
  source runbook, integration reference, active routing and gap matrix with
  actual behavior and remaining obligations in the same PR.
- At each checkpoint record HCP adoption findings and upstream disposition
  in the local alignment records. Include evidence, the smallest justified
  correction or explicitly none, owner and revisit trigger. Flag the retry
  interpretation and delivery timestamp representation for the orchestrator.
  No spec work is authorized here.
- Agree to freeze once known corrections and affected reviews are resolved,
  scoped checks pass and documentation is ready. Record the source and test
  inputs. Obtain fresh independent full-diff review across protocol, security,
  persistence, recovery and consumers. Once publication is authorized, require
  every applicable [Product CI job and aggregate][ci] on the exact candidate.
  Record head and actual test merge separately. Run independent review and CI
  concurrently where isolated. Renew affected evidence after changes.
- Follow the [validation matrix][validation]. Name any evidence gap before
  selecting a full local migration gate. Neither source CI nor this controlled
  journey qualifies an installed bundle. Human review and merge remain separate.

### Handoff and limits

C8c can plan around the stable permission contract after checkpoints 2–4.
It needs the short journey, truthful exact-grant Activity and copy information
before connecting. Full cursor edge coverage and notification retry work can
proceed independently of C8c design. Both remain C8b completion criteria.
Finish all seven checkpoints and merge the reviewed PR before handing off
implementation. Give the orchestrator the exact base, head, merge, changed
paths, checkout state, PR, requirement IDs, decisions, checks, review results,
remaining evidence, adoption findings and next owner.

C8c owns existing demo data selection, Mac wiring, discovery before
authorization, helper-provided bearer delivery, real operator/resource and
registration checks, diagnostics, navigation, cleanup and any native OAuth
decision. C8d needs separate approval and fresh isolated real-host evidence.
Preserve earlier trials. Sharing-report compatibility precedes sharing or C9.
C9 owns broader capabilities, formal discovery and Provider Interop. Resolve
and implement D3 before any personal-data extension. Resolve and adopt CR-Q9
before sensitive real data. No approval here extends to these steps.

### Review record

The coordinator is the only writer. Two independent read-only agents reviewed
the same plan against CR `1da45b9c` and draft `3b35be43`. No model or effort
override was requested. Actual settings were unverified. Both recommended
revision and agreed with the handoff boundary. These are plan findings from
source inspection. Runtime reproduction and proof remain ahead.

Reviewed draft SHA-256
`afb3c688dd56b7506b2c0b212c4e099a3704eff3285c1364bd3c0bd072324a5d`.

| Reviewer | Finding | Coordinator disposition |
| --- | --- | --- |
| A · authorization | Competing approval and decline, stale interaction, malformed fields reaching storage | Accepted in checkpoint 2. Require one durable decision, controlled input failures and continued access to revocation. |
| A · authorization | OAuth uses the client result after approval | Accepted in checkpoints 2–3. Check directives before demo issuance and separate credential projection. |
| A and B independently | Credential can age during relinquishment. Reading the store can mask missing idle reconciliation. | Accepted in checkpoint 4. Test the presented credential at commit, observe idle expiry independently and refuse service on reconciliation failure. |
| B · history and persistence | Expired cursors can be recreated. Links lose the selected version. Audit needs roles and explicit historical categories. | Accepted in checkpoint 5. Bind traversals, preserve navigation and test snapshots separately from Activity. |
| B · history and persistence | Wrong registered destination, two revocation times, delayed outcome commits and incomplete compatibility checks | Accepted in checkpoint 6. Bind the recipient, capture observed delivery independently of append time and exercise both store files. |

**Scope at approval.** The revised plan
keeps the agreed scope and one PR. The added work is concentrated in consent
ordering, failure handling and evidence. Revisit scope before any broader
dataset, change to the pin, new external dependency or need to migrate a store.

[draft]: https://github.com/loyalagents/hcp-spec/blob/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad/spec/2.0-draft-4/specification.md
[src]: ../../../../apps/backend/src/infrastructure/hcp-experiment/
[tests]: ../../../../apps/backend/test/local-database/hcp-experiment/
[ci]: ../../../current/LOCAL_MIGRATION_CONTRACT_BASELINE.md#ci-qualification-profiles
[validation]: ../../../useful/AGENT_WORKFLOW.md#validation-and-context-discipline

**Independent recheck.** Both reviewers verified the revised plan with SHA-256
`199f12af8eaaad16b09bdc5e43acbc109aa8889aaa9f6f545a29df7717e1bd33`.
Reviewer A closed all five findings on consent, enforcement and lifecycle.
Reviewer B closed the findings on lifecycle, history, delivery and recovery.
Neither found a remaining material plan blocker. Only this recheck note
was appended to the reviewed draft before Lucas approved implementation.

## Implementation record

One writer on `codex/hcp-c8b-grants` from `1da45b9c`. The isolated branch
advanced to `5f7d210a` after [CR #230](https://github.com/loyalagents/context-router/pull/230)
changed CI selection and the contract baseline. No HCP, dependency, runtime
or test input changed in that update. Each checkpoint uses
fresh synthetic fixtures. Final review, exact-candidate CI and human merge
are separate from local checks.

### 1. Baseline

Verified GitHub main, local merge object and agreed plan digest. Toolchain
check, frozen offline install, Prisma generation and build passed. Reproduced
the source-host four-hour grant reaching the helper. The registration already
pins client, operator, callback and provider. No upstream change needed.

### 2. Grant issuance

Five new HTTPS cases initially failed, including competing consent decisions,
a changed deadline and invalid form input. Bound consent to the reviewed
document and the live session, with one terminal interaction decision. Enforced
the registered demo policy at request, review and approval. Verified 64 Jest
cases and 51 Node cases across authority, policy, persistent consent, OAuth,
source and helper. The default succeeded through the real loopback helper.
The 900-second maximum is local to this client. No upstream change needed.

### 3. Read boundaries

The tests first reproduced four silent omissions, including a hidden second
category. Shared grant and read validation now applies the independently valid
selector rule. Verified 92 HTTP, MCP and recovery cases, 22 focused Jest cases
and a separate persistent refresh under a different registered operator. The
read wrapper required loopback access and passed on rerun. Keep recovery of
invalid retained selectors local. No protocol relaxation or upstream work.

### 4. Expiry and revocation

Reproduced invalidated credential acceptance, expired-to-revoked transitions,
missing idle reconciliation and late recording on withheld reads. Established
the three retry outcomes in checkpoint 4 and proved the deadline with a
read-only SQLite observer before provider inspection. Targeted checks passed
across 74 Jest, 72 HTTPS and 25 follow-up cases (overlapping coverage).
For the orchestrator, retain the distinction between a sign-in authorized to
retry and a rejected bearer. Revisit if the binding clarifies ended grants
before C9. No upstream change required for this local decision.

### 5. Permissions and Activity

Tests exposed omitted filters, policy associations on protocol pages, lost
entry versions and renewal of an expired continuation through a different
page size. Recorded event categories now serve protocol audit and filtered
export. Activity retains policy history. Verified 69 Jest and 14 focused
HTTPS cases after correcting the fixture's cursor digest encoding. Traversal
identity and private SQLite state are local choices. No upstream work.

### 6. Copies and notices

Reproduced stale retries and delivery to a different registered endpoint.
Verified 34 Jest and 13 HTTPS tests covering ownership, compatibility, copy
deadlines, freshness, receiver deduplication, recovery and terminal outcomes.
Use fresh version 5 data and lease files. Preserve existing stores untouched.
For the orchestrator, the observed 202 time is private audit metadata while
the wire timestamp remains append time. Revisit that representation before
C9 if interoperable reconstruction of deadlines is required. No spec edits.

### 7. Controlled journey and candidate review

The real loopback helper accepted the unedited default. The controlled
client followed discovery first. The granted category reached exactly one
synthetic preference in this fixture. Query and get returned the same
content and reference. The work request failed. Management saw exactly
the two disclosures for one grant, separate from initialization. Manual
revocation left all fresh reads denied, including after restart.

Initial Mac qualification passed 27 HCP suites (374 Jest cases, including
compiled Node wrappers) and 17 browser cases. A follow-up found that the
person could not distinguish a local signing or destination failure from
a normal pending retry. Three assertions reproduced that and an ambiguous
Activity label. The corrected version 5 outbox preserves the local reason
privately until a send. Activity labels the original deadline. The grant
card shows the current cutoff. The rebuild and 43 focused cases passed.
The loopback TLS fixture still emits Node's IP server-name deprecation
warning. No change to the pinned schemas, external protocol or CI routing.

Use the PR for final head and test-merge identities, independent full-diff
review dispositions, renewed affected checks and CI. The coordinator and
reviewers use the available runtime without model or effort overrides.
Actual settings are unverified. Review authorization, compatibility, durable
state and recovery independently. Local Mac checks target owned SQLite,
process, TLS and pinned browser fixtures. No new installed, staged or
cross-phase behavior requires the full local migration gate.

The C8c owner must verify inventory before connecting and perform discovery
in the actual helper. This controlled client does not provide that evidence.
Keep both pins unchanged through C8d. The two local interpretations above
remain with the orchestrator. No spec change is needed for this journey.

### Independent implementation review

Both reviewers requested changes to `3c33e838`. Reproduced ambiguous JSON
decisions, removal of an array-like retained category selector, a stale grant
row after a deadline crossed during lookup or rollback, and an expiry event
using the sweep start time. The initial review also exposed an in-flight
MCP discovery success after a failed sweep and an empty notice poll that
could stop a crash test before revocation.

Use the bounded duplicate-aware JSON reader on approval and revoke decisions
and check structured request details before OAuth admission. Snapshot only
valid category selectors when removing policy. Reconcile before denying late
lookups, read preparation and rolled-back termination, and timestamp each
expiry separately. Recheck service health after the MCP request body arrives.
The crash fixture now waits for an actual job. Tests also hold an approval
across interaction expiry and recover a committed decline after process loss.
Read-only SQLite observations precede any follow-up provider call. These are
local corrections under the same draft pin. No upstream work needed.

The prior candidate's second local database run stopped when review identified
the need for corrections. Renew both Mac suites, independent review of these
changes and exact-candidate CI in [PR #231](https://github.com/loyalagents/context-router/pull/231).

### Follow-up review of `e55bc2cd`

Reproduced fail-open standing rules and a management failure on retained
JSON null. Use the same independent selector checks as for directives,
including valid required claims on rules. Withhold uncertain access.
Count only established denials for automatic revocation, import previews
and Activity associations. Use the row ID for inspection and removal.
Exercise both transports, historical get, unrelated clients, repair and
fresh issuance checks against closed, deliberately damaged test stores.

A failed idle sweep now preserves the HCP version on HTTP 503. A denied
transaction that definitely rolled back reconciles overdue lifecycle work.
Independent SQLite reads before any further provider request confirmed the
expiry gap for writes and rejected sharing reports, then verified the fix.
The sharing contract remains out of scope.

Exercise approval across the interaction deadline inside the transaction,
invalid decline fields and decline after losing an approved callback.
Stop the test process after staging the revocation and notice but before
SQLite commit. Verify recovery and one notice on retry. Delay the actual
worker between receiving HTTP 202 and recording its outcome. Preserve the
observed cutoff through restart. Both observation points are test-only.

Renew independent review and exact-candidate checks on the same PR.
The lost-callback page and helper timeout remain follow-ups for the
connection work. No changes to the demo scope or draft pin.

### Independent review of the correction

The two reviewers flagged a failed SQLite rollback, replay of a decided
consent request after callback loss, and Activity inferring global scope
from an ID-only removal. Reproduced one notice from an uncommitted row,
a redirect on resume after either decision and both false category matches.

Close service when rollback fails. Keep uncertain commit handling distinct.
Require a provider result for the matching resume cookie and reject a new
login or prompt against a consumed local decision. Keep ID-only removals
visible by event without assigning categories. Separate dispatch, receipt
and append clocks in the worker test. These are local fixes. No draft
changes. Renew review and CI on the corrected head of PR #231.
