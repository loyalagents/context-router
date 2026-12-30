# HCP application migration

**P1 merged in [#295](https://github.com/loyalagents/context-router/pull/295).
The [local P2 exit checks](#p2-exit-evidence) passed on the uncommitted
candidate based on `ddadde79`.** Lucas approved fresh synthetic storage,
Context, Connections, access Activity, in-app profile switching, the
two-assistant checks and [three review corrections](#p2-review-corrections).
The HCP coordinator owns the exit assessment.
Publication, P3, client setup, live use and release need separate decisions.
The [portfolio](../../README.md) keeps the assisted pilot separate.

Build one local application that contributors can run, change and test with
fictional memories. Use the same React screens, HCP provider and SQLite schema
for every profile. A demo profile supplies sample data. It needs no separate
permission system, backend or user journey.

| Step | What becomes possible | Exit check |
| --- | --- | --- |
| [P0](#p0-clean-up-before-building) | Find the current work without guessing which instructions, checkouts or demos matter | Reviewed cleanup complete, protected items accounted for |
| [P1](#p1-give-contributors-a-working-app) | Edit the real frontend against a local HCP store | A new contributor saves a change, sees Activity and reopens it |
| [P2](#p2-complete-the-shared-product-flows) | Exercise the full permission journey without Claude | Two simulated assistants use real authorization and MCP reads |
| [P3](#p3-connect-claude-desktop-and-claude-code) | Connect Claude Desktop and Claude Code independently | Both clients pass independently and their permissions stay isolated |
| [P4](#p4-finish-the-cutover) | Use the new app by default and remove superseded paths | The app works with legacy services unavailable |

## Starting point and decisions

The planning baseline is [CR `bd28c85f`](https://github.com/loyalagents/context-router/commit/bd28c85fbc0f786e1e6382b5d14a94eb296ee7dc).
Keep both [HCP Draft 4 pins at `3b35be43`](../../../useful/HCP_INTEGRATION.md#reference-baseline).
This plan supersedes the application sequence in [HCP alignment](../hcp-alignment/README.md).
That brief retains protocol decisions, adoption findings, evidence and qualification.

- Reuse the [HCP provider](../../../../apps/backend/src/infrastructure/hcp-experiment/)
  for versioned entries, consent, disclosure, revocation and durable Activity.
  The [installed rehearsal](../../../../apps/backend/src/infrastructure/hcp-experiment/installed.ts)
  pins two fixed memories. Keep that constraint in its tests. The application
  must support editing and a profile with no memories.
- Give React a typed, session-based management interface over those services.
  Preserve origin checks, CSRF protection and exact write review. Keep client
  credentials out of the browser. HCP HTTP and MCP share the same authority.
  The [current HTTP server](../../../../apps/backend/src/infrastructure/hcp-experiment/http.ts)
  distinguishes human sessions from bearer-authenticated protocol requests.
- Use fresh profile stores. Skip historical conversion, duplicate writes and
  legacy API adapters. Existing installations and retained stores stay intact.
  Review D3's deletion and recovery requirements before fixing the storage layout.

## P0 Clean up before building

After a read-only inventory, the product owner approved the documentation
changes and two individual checkout removals below. The P0 writer used one
isolated checkout on `codex/hcp-p0-cleanup` from
[CR `95f3af4b`](https://github.com/loyalagents/context-router/commit/95f3af4b2fdd6614cfa32a45cd3f7b1c8e52f592)
including [the merged plan](https://github.com/loyalagents/context-router/pull/289).
The writer and independent plan and full-diff reviewers used inherited
defaults. Exact model and effort settings were unverified.

| Disposition | Outcome and owner |
| --- | --- |
| Clean up now · D | P0 consolidated [contributor setup](../../../../README.md#contributor-start) and updated the hosted, [HCP source](../../../useful/HCP_SOURCE.md), local UI, MCP and [installed Mac](../../../useful/INSTALLED_MAC_APP.md#choose-a-demo) guides. The portfolio and this brief route application work. C8a–d retain earlier decisions, failures and limits. The [consumer inventory](../hcp-alignment/gap-analysis.md#p0-application-consumer-inventory) assigns replacements and isolation checks. |
| Clean up now · W1 and W2 | The Mac retry owner released the [#271](https://github.com/loyalagents/context-router/pull/271) checkout at `c1315bc1`. The planning owner released the #289 checkout at `c450efc2`. P0 verified each tree against its squash merge (`0beadabc` and `a05733d2` respectively), checked activity, unique work, tracked, untracked and ignored files, then removed each with normal Git safeguards. Both branches retain their original tips for recovery. |
| Keep with owner and reason | Checkout owners retain active or uncertain work, local plan copies and ignored files. The P0 writer retains the review checkout. Evidence owners keep the [offline checks](../hcp-alignment/c8d-offline-recovery.md), [Desktop trials](../hcp-alignment/c8d-demo-profiles.md), earlier builds and failed runs. Pilot, hosted and reference owners retain independent stores, supported clients and tests. None needs to move for a fresh synthetic profile. |
| Retire after replacement | P1–P2 own the competing source launcher, dashboard dependencies and permission flows. P3a and P3b own their respective client harnesses. P4 checks remaining consumers and shared helpers. Keep working code and regression fixtures until the [mapped checks](../hcp-alignment/gap-analysis.md#p0-application-consumer-inventory) and applicable interface reviews pass. |

Follow [synthetic test retention](../../../useful/INSTALLED_MAC_APP.md#synthetic-test-retention)
and the [pilot reset policy](../colleague-pilot/README.md#pilot-reset-policy).
Protect active checkouts, local plan copies, trial roots, failed runs, installed
apps, client settings, personal data and sibling repositories. A clean Git status
alone says nothing about retained evidence or an active process. Keep uncertain
or locked worktrees. Never force removal, prune broadly or delete branches as
a side effect. Keep local paths and private identifiers out of Git.

**Verification.** Local checks passed for navigation from the root README,
Markdown links, whitespace, documentation readers and the contract baseline.
P0 rechecked remaining worktrees and the two retained branch tips. The handoff
identifies the reviewed diff and final results. Publication still needs
authorization. Qualification needs the applicable candidate CI. P0
left code and retained receipts unchanged and repeated no trials.

**Adoption finding.** The current provider requires a bearer even to list
protected MCP tools. The Desktop trial had a separate local access request.
P1 needs to define how an enrolled assistant requests access before a grant
and test isolation against the [full legacy route list](../hcp-alignment/gap-analysis.md#keep-isolated-from-first-startup).
This is a CR integration decision. New upstream work from P0 is **none**.
Both pins stay at `3b35be43`. Lucas subsequently authorized P1.

## P1 Give contributors a working app

**Assignment.** The dedicated P1 chat was the sole writer and integrator in an
isolated worktree on `codex/hcp-p1-contributor-app` from
`48cc81d71636e48c3996d05e4d62b4b00ecd56f8`. It owns the root command,
HCP storage and management composition, React entry and shared components,
their tests and contributor docs. The portfolio, integration reference,
P0 inventory, source and local UI runbooks, pinned Draft 4 sections
3.2.3, 5.2.4, 5.4.2, 6.1, 8, 9.6, 10, 13.7 and 18.3 and validation
matrix govern this step. Both pins stay at `3b35be43`.

Independent storage and browser/authority reviewers approved the plan before
implementation. Adopt their requirements for manifest separation, binding checks
before reconciliation, atomic selection, guarded hot reload and one-use reviews.
Use inherited defaults for the writer and reviewers. Exact model and effort
are unverified. Write backend tests first. Check runtime, persistence, process,
browser, documentation and composition changes on isolated fixtures. Review
the frozen full diff independently before handoff. Candidate CI needs separate
publication authorization.

**Checkpoints and decisions.**

1. [Profile ownership](../../../../apps/backend/src/infrastructure/hcp-experiment/app-profiles.ts)
   uses one checkout lock across review, selection and serving. Each
   generation owns a directory, immutable identity, authorization settings
   and provider store. One private SQLite catalog selects complete generations.
   Ordinary startup validates the existing binding before reconciliation.
   Empty creates no initializer authority or events. Reset stages a new
   sample under a fresh identity, confirms its exact contents and activates
   it atomically. Interruptions before activation leave the old pointer intact.
   Inactive generations stay private. This is local synthetic storage only.
   [D3](../hcp-alignment/c8d-demo-profiles.md#phase-4c3-recovery-decision)
   still requires durable deletion across data, history, results, journals,
   retries and recovery before personal use. No backup, restore, device
   transfer or erasure claim. CR-Q9 remains open before sensitive data.
2. The [launcher](../../../../apps/web/dev-demo.mjs) serves the
   [shared React shell](../../../../apps/web/components/local/DemoShell.tsx)
   and a private API at one ephemeral loopback origin. `pnpm dev:demo`
   handles generation, build and startup. See the
   [contributor guide](../../../useful/CONTRIBUTOR_APP.md) for Fast Refresh,
   review, reopen, explicit reset and the focused browser check. Root
   `pnpm dev` still starts [hosted development](../../../useful/HOSTED_DEVELOPMENT.md).
3. The [browser contract](../../../../apps/backend/src/infrastructure/hcp-experiment/app-contract.ts)
   lets FE and provider tests target the same operations. A single-use
   unlock exchanges for an in-memory browser handle and CSRF. Before sending
   a code the tab checks a public run identifier with no authority. The server
   enforces the origin and retains provider credentials, session and review
   secrets. The provider reviews the exact person revision. Approval uses
   the single pending handle and returns a commit acknowledgment. A fresh
   read supplies the result. A lost reply requires an explicit comparison.
   Drafts survive a return to editing and a single interrupted focus check
   within the same session. Activity projects memory changes only.
   [Isolation checks](../hcp-alignment/gap-analysis.md#keep-isolated-from-first-startup)
   cover the full legacy route list. The HTML source launcher, installed
   two-memory harness and hosted, pilot and reference consumers remain.

**Access request before a grant, design only.** The
[Desktop trial](../../../../apps/desktop/src/profiles/protocol.mjs) had a local
request tool. The [provider](../../../../apps/backend/src/infrastructure/hcp-experiment/mcp.ts)
allows public `server/discover`. Both `tools/list` and `tools/call` require a
bearer. Keep those rules and the separate OAuth path. Under Draft 4 §13.7,
P2 can accept a narrowly authenticated request from an enrolled connector
bound to its registered profile. Resolve client, operator and recipient
from the registration. Reject unknown, disconnected, blocked or wrong-profile
callers. Limit repeat requests and allow the person to block them.
Return only an opaque request reference and status to that enrollment.
A request grants no read, token or management rights. The person reviews
the exact scope, versions, purpose, processing and lifetime in the provider
UI. Only the approved client receives access through the provider's
authorization channel. P3 must verify real operator and external processing
details separately. P1 adds no client, request endpoint or protocol change.
No upstream work or conformance claim follows from this integration.

**Review and verification.** The initial local candidate passed the browser
journey and supported dashboard regressions. Independent review found gaps
in staged data exclusion, authorization settings validation, catalog ownership
loss, draft refresh and disconnected tabs. Regression checks now cover those
failures, changed bootstrap content, response loss and process interruption.
Keep failed and successful synthetic runs private. The coordinator receives
the reviewed revision and local results. Product CI, independent human
acceptance and release qualification remain separate.

**Exit:** From a clean checkout, a contributor follows the guide, sees a UI edit
reload, reviews and saves a Marina memory, sees its Activity and verifies both
after restart. Rowan and an empty profile show none of Marina's data. Repeat with
legacy services stopped. Frontend and design contributors can now work independently.

## P2 Complete the shared product flows

**Storage checkpoint.** The P2 writer owns the private app composition, provider
storage, launcher paths, tests and guides in the isolated `codex/hcp-p2-storage`
checkout from [P1 at `ddadde79`](https://github.com/loyalagents/context-router/commit/ddadde790dc0c4896a52a0fb3ec126b90f42b7ef).
Independent storage/recovery and authorization reviewers approved the plan
before implementation. They required validation before reconciliation, checks
on direct provider calls, stale decision invalidation and interrupted commit
tests. Writer and reviewers use inherited defaults. Exact settings are unverified.

- A regression test reproduced a refused reopen after OAuth added keys to
  a previously selected profile. The [app store](../../../../apps/backend/src/infrastructure/hcp-experiment/store.ts)
  now prepares keys before selection. Reopen and reset verify ownership,
  identity, fixed A/B registrations, pseudonyms, credentials and enrollment
  history before changing application state. Native SQLite journal recovery
  can precede admission. Preserve suspect or incomplete stores for review.
- The [catalog](../../../../apps/backend/src/infrastructure/hcp-experiment/app-profiles.ts)
  publishes one complete generation and its inventory together. Named blank
  profiles use generated IDs. The [contributor app](../../../useful/CONTRIBUTOR_APP.md)
  starts in a separate directory without migrating, resetting or opening P1 data.
- [Enrollment](../../../../apps/backend/src/infrastructure/hcp-experiment/app-enrollment.ts)
  is private application state. A management decision checks the generation and
  enrollment revision. Its durable event records the transition without granting
  access. Blocking or disconnecting ends that client's grants and pending consent.
  On reopen, retire prior sessions, pending decisions and remaining grants before
  serving. Keep memory versions, enrollment history and duplicate protection.
  These checks do not detect a complete rollback or defend against the machine
  owner. [D3 and CR-Q9](#p4-finish-the-cutover) remain open.

**Verification and handoff.** Use isolated SQLite, OAuth, ownership, interruption
and contributor browser checks, then independent full-diff review. The storage
checkpoint exposes no connector, protocol listener or new browser action. The
next checkpoint returns to the coordinator. These are application changes at
both existing Draft 4 pins. No upstream change is proposed.

**Context and Connections checkpoint.** The backend writer integrates the
reviewed storage work and parallel React changes from a separate checkout on
the same P1 base. Both writers and the independent plan and full-diff reviewers
use inherited defaults. Exact settings are unverified. The plan review required
one-use decisions, stale tab checks, the separate copy lifetime and explicit
version checks through final release. Use the [agent workflow](../../../useful/AGENT_WORKFLOW.md#validation-and-context-discipline)
runtime, persistence, composition and documentation rows. Run focused synthetic
SQLite, OAuth, MCP, browser and shared dashboard checks. Publication, CI and
release qualification remain separate.

- Extend the existing [private management contract](../../../../apps/backend/src/infrastructure/hcp-experiment/app-contract.ts)
  and serve the new React page at `/dashboard/permissions` behind the same
  unlock. The existing dashboard and protocol servers keep their routes.
  Creating, correcting and withdrawing memories use the provider’s person
  review. Withdrawal preserves history. Changes revoke affected approvals
  in the mutation transaction.
- The two [simulated assistants](../../../../apps/backend/src/infrastructure/hcp-experiment/app-connections.ts)
  have separate provider-side capabilities bound to the current profile,
  registration and enrollment revision. Only authenticated management can
  pair them. A request yields a reference and status. The person chooses exact
  versions and sees a one-purpose, read-only review before approval.
  A registration may have one pending request or approval at a time.
  Pending requests last up to five minutes. Reconnecting cannot extend
  approval or reset the request limit. Copies have a separate one-hour ceiling.
- [Provider checks](../../../../apps/backend/src/infrastructure/hcp-experiment/app-access.ts)
  apply at review, approval, token validation and the two read boundaries.
  In-process query and get use the provider’s read transactions and MCP tool
  serialization. Tests also drive the bearer-protected MCP handler. The
  contributor origin exposes no MCP or OAuth listener. Read audit records
  an attempted release with receipt unconfirmed.

**Activity and Profiles checkpoint.** The P2 writer owns provider code,
management types, launcher, SQLite tests, docs and integration in
`tmp/hcp-p2-storage`. The React writer owns contributor UI, the shared shell
and browser tests in `tmp/hcp-p2-activity-ui` on `codex/hcp-p2-activity-ui`.
Both start from the local Context and Connections snapshot on the P1 base
above. HEAD stays at that commit with the changes uncommitted. Separate
reviewers cover storage and authorization, and Activity and browser behavior
at plan and full-diff review. All roles use inherited defaults. Exact
settings are unverified.

- The plan reviews identified two risks. A request could expire and later
  appear declined. Opening a destination during review could change its
  stored state before confirmation. Tests reproduced missing outcomes and
  controls before implementation.
- [Activity](../../../../apps/backend/src/infrastructure/hcp-experiment/app-activity.ts)
  follows the provider's chronological snapshot across pages. Assign a
  number per assistant at enrollment. Resolve historical requests and grants
  against that enrollment, including after disconnection. Record expiry or
  interruption of a pending request once, with its state change. An attempted
  release can remain in history even when the provider withholds the response.
- [Profiles](../../../../apps/web/contributor/Profiles.tsx) uses the private
  management interface. Hold the catalog lock through review and switching.
  Open or create the target only on approval. Check the exact sample against
  the provider before initialization. Refusal before retirement preserves
  the source. Once retirement begins, an interrupted transition requires a
  verified restart. A lost reply requires checking the current profile with
  a fresh unlock. Preserve both stores and all journals.
- Full-diff review found delayed tab notifications could discard newer drafts.
  Scope each notification to the outgoing profile activation and verify the
  session with the server. The provider must also enforce the dashboard's
  original one-hour deadline at approval commit, including after a switch.
  Deny unavailable simulator controls without assigning a read attempt to
  a previous enrollment.
- Apply the same runtime, persistence, composition and documentation checks
  as for Context and Connections. Local SQLite and provider checks passed
  for interrupted commits, pending reads, enrollment history, session expiry
  and restart. Repeat the [isolated browser journeys](../../../useful/CONTRIBUTOR_APP.md#focused-browser-check)
  for stale tabs, lost replies, drafts and profile isolation after integrating
  React. The coordinator owns the exit assessment. Product CI, installed
  build qualification and human acceptance remain separate.

**HCP adoption.** Draft 4 §8 supplies grant events and attempted read history.
Attributing those events to a particular enrollment and distinguishing a
decline from the end of a pending request needed private application events.
The [connection tests](../../../../apps/backend/test/local-database/hcp-experiment/app-connections.spec.ts)
cover those distinctions across pages, switches and reopen. This is an
application adaptation. Upstream work proposed at this checkpoint is **none**.

**Product flows and exit criteria**

- **Context** supports browsing, creating, reviewing changes and withdrawing
  memories. Editing an approved version requires fresh approval, even if the
  original text returns. Withdrawal is distinct from permanent erasure.
- **Connections** separates persistent enrollment from temporary access. Start
  with decline or read-only approval for one purpose and exact reviewed versions
  for up to 15 minutes. Show recipient and possible external processing. Recheck
  scope, version and authority at admission and immediately before disclosure.
  The [old demo registration](../../../../apps/backend/src/infrastructure/hcp-experiment/policy.ts)
  rejects entry narrowing. A query result limit cannot enforce this permission.
- **Activity** attributes requests, decisions, reads, denials, expiry and
  revocation to the correct enrollment without logging raw content or secrets.
- **Profiles** lets people create and switch isolated profiles. End temporary
  access on switch or provider restart. Bind each connector to its profile so
  switching cannot redirect an existing connection. Disconnect invalidates
  enrollment. Revocation ends access across its connections.

**Exit:** Simulate only the two assistants. Exercise real requests, approval,
MCP query and get by returned reference. Approve A, keep B and work data denied,
then approve B independently. Verify reconnect within scope, expiry, concurrent
reads, edits, restart and switching. Revoke A while another read is available.
Withhold any pending result overtaken by revocation, deny a fresh read and
verify B still works. Reopen and check Activity. Give contributors a repeatable
way to trigger these states without a live assistant.

### P2 exit evidence

The P2 writer used the same checkout and P1 base for the
[connection tests](../../../../apps/backend/test/local-database/hcp-experiment/app-connections.spec.ts),
this brief, portfolio and [replay instructions](../../../useful/CONTRIBUTOR_APP.md#replay-the-two-assistant-exit-checks).
The independent plan review called for checking every response write and
grant isolation for the same version. The original scenarios passed but
missed denial attribution for authenticated MCP calls. The writer, plan
reviewer and independent reviewers of the complete provider and browser
changes use inherited defaults.
Exact model and effort settings are unverified.

- The offline React journey exercised creation, review, correction, undo,
  withdrawal, temporary access, profile isolation and Activity on reopen.
  The launcher refused all 28 legacy routes. The app and SQLite isolation
  checks covered ownership, interrupted switches, disconnection and blocking.
- The protected MCP handler ran in process with the real profile authority.
  A queried and retrieved one approved version while B and work data stayed
  denied. After independent approval, B received its own reference for
  the same version. Neither could use the other's reference. Both A
  connections and B could read concurrently.
- The test paused three reads after admission. With 890 seconds left,
  revoking A withheld A's query and get on different connections. Both
  replies and fresh retries returned `401 invalid_token` without a result.
  B's pending query and subsequent query and get succeeded. Only B added
  a read attempt when the three calls resumed. Reopening preserved the
  timeline and recorded the end of B's approval.
- A controlled clock confirmed that reconnect kept the original deadline.
  Restoring edited text required fresh approval. Switching ended an active
  grant and a pending request. Restart kept enrollment and ended access.
  Separate loopback HTTPS tests covered MCP, reads and OAuth. The
  contributor launcher still serves only the dashboard and management API.

**Adoption finding.** Both pins remain at `3b35be43`. Draft 4 §§5.2.1–2
define query and get with references scoped to a grant. §6.2.2 places
the final check at transport handoff. The test controls timing at that
boundary and checks the actual replies alongside §8 audit events. Activity
alone cannot prove delivery. This is application test coverage. Upstream
work proposed is **none**. Product CI, installed builds, real clients,
formal conformance, D3 and CR-Q9 remain outside these checks.

### P2 review corrections

Lucas approved three corrections on the local P2 snapshot `0c5e95b5` on
the P1 base above. The P2 writer owns the provider, tests, guides and final
integration in `tmp/hcp-p2-storage`. The parallel React writer used
`tmp/hcp-p2-activity-ui` for Connections, session checks and the browser
test. Independent plan reviews covered authorization, history and keyboard
behavior before the failing tests. Final review covers the full provider,
storage, UI and documentation changes. All roles use inherited defaults.
Exact model and effort settings are unverified.

- **Denials.** The original MCP checks verified the replies but missed
  six absent Activity events. The [provider](../../../../apps/backend/src/infrastructure/hcp-experiment/authority.ts)
  now revalidates the app grant before recording the refusal. The simulator
  separately knows its enrolled caller when there is no live bearer.
  Invalid credentials alone, malformed calls, empty results and transport
  errors never establish a permission denial. The replay checks the actor,
  redaction and history after restart. The [guide](../../../useful/CONTRIBUTOR_APP.md#check-who-had-access)
  explains the per-registration limit.
- **Activity.** The dashboard used to rebuild all history on every page.
  At 5,000 events it fetched 250,000 rows. The private management read
  now projects one ordered snapshot with ownership and deadline checks.
  The regression counts rows and checks that public pagination still works.
  The dashboard still displays the complete timeline. Browser pagination
  and changes to enrollment storage are outside these corrections.
- **Connections.** Keyboard actions lost focus when a card changed or
  a refresh disabled its controls. The [browser test](../../../../apps/web/test/app-contributor-browser.test.mjs)
  checks both cards, a stale approval, a lost reply and focus moved to
  navigation during a delayed review.

Independent review found two more cases. Both follow-up plans were
reviewed and both failures reproduced before the fixes.

- When a profile file disappeared during the history read, restoring it
  allowed the old session to resume. Activity now uses the same ownership
  check as other reads. Losing the file shuts down that activation, so
  even a pending read or a reviewed change cannot proceed.
- A reply could arrive while the dashboard was hidden for a session
  check. Connections now waits for the same session to resume, refreshes
  its view and restores focus. It preserves the warning if an approval
  reply was lost. Only the read can repeat, never the decision.

These changes affect the application at the same Draft 4 pins. They add
no protocol endpoint or new upstream requirement. The coordinator owns
the next decision.

## P3 Connect Claude Desktop and Claude Code

Use one connection and permission design with separate enrollments. Before
implementing external access, agree on the [operator and processing decisions](../hcp-alignment/c8d-demo-profiles.md#open-alignment-decisions).
The proposed [#114 experiment](https://github.com/loyalagents/hcp-spec/issues/114)
would allow explicitly reviewed fictional data with an unverified operator
and a clear warning that results may reach Anthropic. This decision is pending.
Never forward a local review grant, assume a processor exception or identify
the user as responsible for another operator. Keep permission selection inside
the connector. Verify which clients can share credentials before promising
isolation by host, surface or chat. The upstream [#56 resolution](https://github.com/loyalagents/hcp-spec/issues/56)
does not change the pinned rules. Treat this experiment separately from
standardized HCP authorization.

| Parallel work after P2 | Reuse | What remains to prove |
| --- | --- | --- |
| P3a Claude Desktop | [Relay and approval experience](../hcp-alignment/c8d-demo-profiles.md#checkpoint-2b-trial-evidence) | Ordinary conversation through the new provider. The earlier live trial used a separate local permission. |
| P3b Claude Code | [Discovery, authorization and read checks](../hcp-alignment/c8c-installed-claude-demo.md#pr-237-review-corrections) | Ordinary coding session through the new provider. The earlier offline run used a fake model service. |

**Exit:** Verify setup, request, approval, read, work denial, revocation with
access remaining, fresh denial, Activity and disconnect for each client.
Run offline first. Obtain separate bounded approval before changing client
settings, sending data off-device or running live models. Record the exact
artifact, client, destination, data, limits and restoration plan. Verify
restoration afterward. Leave unrun client checks open. One client's success
cannot qualify the other.

## P4 Finish the cutover

Retire obsolete code alongside each replacement from P1 onward. At P4, reconcile
the P0 inventory with the actual startup paths, supported consumers and tests.

- Make this app the primary local development and demo path. Update navigation,
  runbooks and contributor instructions. Remove superseded local storage,
  GraphQL consumers, permission handlers, MCP tools and redundant demo paths
  once replacements are covered. Follow [interface evolution](../../../useful/INTERFACE_EVOLUTION.md)
  for supported surfaces. Keep hosted, reference and pilot paths isolated and
  tested until their owners explicitly retire them.
- Prove the new flows work without legacy services. Check that old credentials,
  document and model workflows, direct seed and reset tools, exports and
  maintenance paths cannot reach the new stores or bypass review.

**Close the application migration** only after the P0–P2 exit checks pass,
Claude Desktop and Claude Code each pass P3 on an approved synthetic journey,
and the same app passes the seeded and empty profile checks without legacy
services. Failed or unrun checks stay open. Record the disposition of every
legacy path, the exact revision, evidence, limitations and follow-up owners.
Keep formal HCP conformance, new pins,
distribution and personal-use readiness separate. D3 erasure and recovery must
be implemented and verified before personal expansion. Sensitive real data
also requires resolution and adoption of CR-Q9.

## Ownership and handoffs

The coordinator prepared this brief against `bd28c85f`. Independent reviewers
reviewed the cutover, both Claude integrations and the final brief. All
reviewers were asked to use inherited defaults. Exact settings were unverified.

Use [step handoffs](../hcp-alignment/README.md#step-chats-and-handoffs) and
[independent reviews](../../../useful/AGENT_WORKFLOW.md#review-without-repeated-full-approval-cycles).
At activation, record the base, assigned writer, owned paths, reviewers,
requested and observable settings and scope. Review each concrete plan before
implementation and the full diff before handoff. Write backend tests first.
After agreeing on the P1 interfaces, frontend and provider work can proceed
in isolated worktrees. One integrator owns shared schemas, authorization,
startup and landing order. Keep test stores, ports and build outputs separate.

At each exit, record the checks, results, unresolved decisions, next owner and
[HCP adoption findings](../hcp-alignment/README.md#review-at-every-checkpoint).
Use the [validation policy](../../../useful/AGENT_WORKFLOW.md#validation-and-context-discipline)
for browser, protocol, persistence, recovery, Mac and CI evidence as applicable.
Source checks cannot qualify an installed build or a live client.
