# HCP application migration

**P0 cleanup is ready for owner review. P1 is on hold.** The product owner
chose a clean break. The HCP coordinator will confirm the next scope, base and
writer after the [P0 handoff](#p0-clean-up-before-building). Further cleanup,
implementation, client setup, live use and release need separate decisions.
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
Both pins stay at `3b35be43`. Return to the product owner and HCP coordinator
before assigning P1.

## P1 Give contributors a working app

1. Agree on profile identity, the management interface, startup and the way
   an enrolled assistant can request access **before** a grant exists. Today's
   [Desktop tools](../../../../apps/desktop/src/profiles/protocol.mjs) include an
   access request. The [HCP provider](../../../../apps/backend/src/infrastructure/hcp-experiment/mcp.ts)
   requires a token even to list protected tools. Keep requests separate from reads.
2. Add **`pnpm dev:demo`** after standard dependency setup. This command is
   planned. Today `pnpm dev` starts [hosted development](../../../useful/HOSTED_DEVELOPMENT.md).
   Start React with hot reload and a real local provider. Require no installed
   Mac app, Claude account, model download, hosted credentials or sibling checkout.
3. Seed fictional Marina and Rowan and support an empty synthetic profile.
   Use one active profile at a time, with separate SQLite stores, credentials,
   connections and history. Make sample reset explicit and limited to the
   selected disposable profile. Ordinary startup preserves edits.
4. Reuse the [React shell](../../../../apps/web/components/local/DemoShell.tsx).
   Document setup, where to edit each screen, how to reset a sample and the
   smallest browser check. Remove legacy dependencies from each migrated screen.

**Exit:** From a clean checkout, a contributor follows the guide, sees a UI edit
reload, reviews and saves a Marina memory, sees its Activity and verifies both
after restart. Rowan and an empty profile show none of Marina's data. Repeat with
legacy services stopped. Frontend and design contributors can now work independently.

## P2 Complete the shared product flows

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
