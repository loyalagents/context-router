# HCP alignment plan

**Application work now follows the [P0–P4 migration plan](../hcp-app-migration/README.md).**
Start with [P0 cleanup](../hcp-app-migration/README.md#p0-clean-up-before-building)
before building the shared app. This brief retains the pinned protocol target,
adoption decisions, prior evidence and C9 qualification. The application can
complete its migration at the existing pin while those obligations remain open.
Planning grants no cleanup or implementation authority.

**C8d checkpoint 2B is complete for the synthetic dashboard demo.**
After [PR #278](https://github.com/loyalagents/context-router/pull/278)
merged, the [supervised Claude Desktop trial](c8d-demo-profiles.md#checkpoint-2b-trial-evidence)
on `85a68b5b` verified one approved preference read, a work denial while
access was active and a fresh denial after manual revocation. The dashboard
retained all five events on clean reopen. The [offline recovery decision](c8d-demo-profiles.md#phase-4c3-recovery-decision)
leaves backup activation and permanent erasure open.

The HCP coordinator
(`01a1b827-ae7c-7b23-9160-d7b69d0ee2b0`) owns sequencing and assigns one
writer per checkout at activation. The assisted pilot remains first priority.

**Stop before further recovery work, host or client setup, live use or personal data.**
The synthetic profile design is selected. External assistant access still
depends on [local authorization and external processing](c8d-demo-profiles.md#open-alignment-decisions)
(1A and 1B). Any personal-data extension requires D3 erasure resolution and
implementation. Sensitive real data also requires resolution and explicit
adoption of CR-Q9. No HCP conformance or distribution claim is established.

## Start here

| Question | Current record |
| --- | --- |
| Which requirements apply? | [Integration reference](../../../useful/HCP_INTEGRATION.md#reference-baseline) and [C8a adoption](c8a-draft4-adoption.md). Both the normative and adoption pins select [Draft 4 at `3b35be43`](https://github.com/loyalagents/hcp-spec/tree/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad). Read the affected pinned sections before changing a mapping. |
| Which gaps and decisions remain? | [Draft 4 requirements matrix](gap-analysis.md#draft-4-adoption), [C8 resolution and ownership](c8-resolution-brief.md), [questions and dispositions][questions]. The earlier Draft 3 analysis and December 18 target are historical. |
| Which Desktop path was tested? | The [standalone profile trials](c8d-demo-profiles.md#supervised-evidence), [in-memory dashboard fixture](c8d-demo-profiles.md#checkpoint-2b-offline-dashboard) and [supervised dashboard relay](c8d-demo-profiles.md#phase-6-supervised-dashboard-relay) have separate evidence. Claude Desktop received no HCP grant. |
| What exercised HCP itself? | [C8b grant and revocation](c8b-grants-and-permissions.md), [C8c offline Mac trial](c8c-installed-claude-demo.md#pr-237-review-corrections) and [C8d sealed offline checks](c8d-offline-recovery.md). Use the [synthetic source runbook](../../../useful/HCP_SOURCE.md) for the source dashboard with fresh version 5 data and lease files. Preserve prior stores. The API route is parked. |

C8a through C8c merged in [#229](https://github.com/loyalagents/context-router/pull/229),
[#231](https://github.com/loyalagents/context-router/pull/231) and
[#237](https://github.com/loyalagents/context-router/pull/237). Their assignments,
approvals and pending reviews are historical. C8d's fixed local review
supersedes the earlier host instructions for the ordinary HCP demo.

## Work still owned

- **P0–P4** own the local application cutover, including contributor setup,
  shared profiles, real provider flows, both Claude integrations and legacy
  cleanup. Use the [migration exit checks](../hcp-app-migration/README.md) for
  those decisions. Keep prior trial receipts bound to their original scope.
- **C8** covers protocol fixes and explicit CR adoption. Follow the
  [checkpoint reviews](#hcp-adoption-reviews-and-upstream-work) below. Keep
  #75 separate. The [CR-Q7/Q8 work](q7q8-implementation-plan.md) merged in
  #227. For omitted categories, deny the whole query if a standing rule blocks
  any purpose-approved category. An empty array is invalid under #103.
- **C5 and C6 owners** retain mandatory governance, erasure, sharing reports,
  damaged-policy export and portability gaps. Use the migration's review of the
  [access-path inventory](gap-analysis.md#c6-current-access-path-inventory-2026-11-15)
  to revisit remaining document/model, location, category, schema and reset
  workflows before C9. Complete or explicitly exclude optional work.
  Any further installed delivery needs its own scope.
- **C9** owns remaining selected capabilities, C7c coverage, formal discovery,
  Provider Interop and applicable profiles. Close the requirement/evidence matrix
  before qualification. Older references to “C8 qualification” mean C9.

## Prior evidence

| Scope | Results and limits |
| --- | --- |
| C0–C5 | [Initial choices](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#c0-decisions-d1d8), [synthetic foundation through writes](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#c4-merge-and-c5-planning-ownership-2026-11-14), [bounded governance and portability](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#c5-merge-and-c6-planning-ownership-2026-11-15). C1–C5 merged in #204–#208. Two C5 aggregate runs crashed. Reopen investigation if focused tests, CI or the application or fixture server reproduce the crash. |
| C6 | [Source #209 and correction trial](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#demo-first-continuation-2026-11-19) and [UI #211](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#c6-demo-ui-merge-and-c7a-planning-2026-11-21). Human checks remain deferred for Ctrl-C, full stop and reopen, expired sessions and pending forms. The correction trial did not cover adding entries. |
| C7 | [Controlled query/get #212](c7-read-brief.md), [isolated host #217](c7b-host-brief.md#completion-and-merge-2026-11-25) and [Activity #218](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#c8-activation-and-c7c-merge-2026-11-25). Preserve the initial failed get, the later successful trial and C7b's separate CI status. The C7b owner retains that checkout and evidence. |
| C8 | [December 18 adoption](c8-resolution-brief.md#draft-4-adoption-2026-12-18) and [December 25 revision](c8-resolution-brief.md#c8a-working-revision-2026-12-25). Keep the [original research](../../../../hcp_committed_write_authorization_research.md) and linked #49 review snapshots with their historical targets. |

Use the [prior plan](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md) for dated decisions, implementation contracts,
test evidence, failures and handoffs. Its writer assignments and approval
requests applied to those checkpoints.

## Outcome And Scope

These decisions concern the design of a fresh synthetic HCP store. They
grant no permission to reset an installation, delete a trial store or change
a client. Follow the [pilot reset policy](../colleague-pilot/README.md#pilot-reset-policy)
for the installed app.

Redesign Context Router directly around a deliberately selected HCP revision,
with shared entry, authorization, disclosure, and audit services. Preserve the
local application's credential separation, inference privacy, and persistence
correctness while replacing interfaces and data structures where useful.

Use one authoritative transactional SQLite store per local profile for HCP
entries, grants, relationships, disclosures, audit and idempotency records.
Only one profile is active at a time. Keep hosted paths isolated.
Adding another authority for the same profile requires an explicit
cross-store commit and recovery design. Require exact consent, distinct
management and grant credentials, and authority checks at admission and
immediately before release coordinated with revocation. Distinguish confirmed
commits from uncertain outcomes. Never automatically replay an uncertain mutation.

The product owner chose a fresh local SQLite schema (D8) and accepted
breaking changes for this redesign. APIs, tools, schemas, preference tables
and data formats may change together with their consumers. Legacy adapters,
data conversion and deprecation windows are optional. Hosted HCP and
PostgreSQL support for HCP remain outside scope. Preserve existing hosted
runtime paths and CI.

Prioritize working HCP behavior and reusable adoption improvements. Keep this
repository's findings and evidence here. Upstream proposals and reusable
guidance belong in `hcp-spec`. Its separately owned worktrees, including
encryption work, remain outside this effort.

The proposed end target is **Agent Interop plus Memory Manager**, conditional on
serving independently operated assistants and accepting model-inferred entries:

- Agent Interop comprises Core, General Context, HTTP Binding, OAuth Interop, and
  MCP over Streamable HTTP. A stdio bridge does not itself satisfy that package.
- Accepting model-inferred HCP entries requires Memory Manager.
- First-Party is an alternative only if every HCP Client is operated by the
  Provider Operator. Local installation or bridge authorship does not establish
  that relationship.
- VC Evidence, delegated authorization, and issuer-attested health/education are
  outside the proposed initial scope. Their profiles become applicable when their
  triggering features are accepted. Ordinary personal health statements alone
  do not trigger the credential profiles.

Initially issue no onward-sharing permissions. Keep required sharing-report
operations even without those permissions. Host enforcement needs evidence.
Never put management, access or refresh credentials in tool content or prompts.

## Historical Data And Shared Paths

The redesign allows discarding legacy CR data and migration history.
It requires no backup, conversion or upgrade path for those legacy records.
Limit any approved reset to exact manifest-owned CR targets after verifying
that their owners have stopped. Preserve unrelated files and new HCP history.
Test with isolated synthetic stores and verify that old authority and data do
not reappear in a fresh store.

HCP-native export/import in C5 remains part of the selected protocol scope.
Persistence, truthful provenance, erasure, and recovery obligations for the new
HCP store still apply. If historical adoption is requested later, it is additional
scope: existing CR records are not HCP v1 exports, and missing grants, model facts,
confirmations, or assertion history must never be invented.

Keep document proposals in a pre-entry staging area until applied. HCP has no
`suggested` state; neither automatic activation nor invented conflict is a faithful
mapping. A direct authorized HCP create has its own entry-creation semantics.
Capture server-owned model/source metadata for new proposals where those facts
will be asserted; raw source files are not retained by the existing product.

Before sharing HCP-managed data, account for ordinary GraphQL/profile operations,
legacy MCP tools, both document-apply versions, identity/profile seed writes,
definition edits, location cascades, reset/history-clear, and import tools. The
same inventory covers legacy reads, exports, resources, and AI prompt builders.
Shared mutation rules alone cannot protect a disclosure through an old read path.
Remove, disable, or rebuild those paths before they can bypass HCP controls.
An inventory establishes coverage; it does not require keeping every old workflow.

For this HCP effort, the accepted breaking-change direction supersedes the legacy
contract-preservation, additive-transition, and compatibility-window requirements
in [interface evolution](../../../useful/INTERFACE_EVOLUTION.md) for superseded
interfaces in the fresh HCP application. This exception does not retire a
supported deployment or authorize resetting an installation. The
[pilot reset policy](../colleague-pilot/README.md#pilot-reset-policy) continues
to govern installed state. Keep the consumer inventory, coordinated changes, tests,
and filesystem/process ownership checks. No compatibility adapter is required
for a superseded interface.
Authority, disclosure, provenance, erasure, and recovery invariants still apply;
the exception does not change policy for unrelated work.

## Test The Current Adoption Experience

Use the current pin above and the [initial assessment](gap-analysis.md#baseline-and-method)
for comparison. Use existing materials first. For each requirement, record
the source and revision, attempt, result, workaround, remaining impact and
supporting fixture, command or test. Distinguish inspection from execution and
experienced-team friction from unaided onboarding. Assess adoption separately
from conformance, memory quality and task outcomes.

Classify each finding as application adaptation, a guidance or specification
gap, or a tooling opportunity. Select a safe provisional contract and state
its limits before implementation. Escalate early if that is impossible or
a capability or data boundary requires resolution. Open requirements still
block the corresponding claim.

## HCP Adoption Reviews And Upstream Work

### Review At Every Checkpoint

Every C0–C9 and P0–P4 closeout includes a lightweight **HCP adoption findings and upstream disposition**
review. The step owner records what the existing materials made straightforward,
what required interpretation or a workaround, and what repeated work could help
other implementers. Classify findings using the categories above and identify the
smallest useful application, guidance/tooling, or specification change. Explicitly
record **none** when there is no justified upstream work.

Keep detailed findings, stable question IDs, evidence, and dispositions in the
[local question record][questions]; keep checkpoint status and links in this brief.
The coordinator reconciles findings across steps and checks that closeout includes
a disposition, rather than just a list of observations:

- Record concrete findings and the smallest justified correction at each checkpoint;
  no upstream PR is mandatory at every closeout. The orchestrator owns deferred
  follow-through at C8, with an earlier trigger if a safe local contract cannot be
  chosen or a selected capability requires it.
- The initial C8 priorities included [#36](https://github.com/loyalagents/hcp-spec/issues/36),
  [#34](https://github.com/loyalagents/hcp-spec/issues/34), CR-Q7, CR-Q8 and
  [#38](https://github.com/loyalagents/hcp-spec/issues/38), plus feature-relevant
  questions. Check [current dispositions](c8-resolution-brief.md) before
  reopening work. Record the case, options and decision for each change.
  Implement and independently review the smallest justified upstream fix.
  After merge, explicitly decide whether to adopt the new pin and renew
  evidence for the affected application and consumer contracts. Adapt CR
  where HCP is clear. Keep protocol changes tied to demonstrated needs.
- Track **submitted**, **merged**, and **adopted by CR** separately, with links and
  owners. Nonrelevant questions may defer with an owner/revisit condition; an
  unresolved requirement of the selected capability cannot become conformance.

This workflow is a plan, not upstream-write or runtime authorization. The
orchestrator assigns the spec and CR adoption owners when those tasks activate.

Use [issue-first handoffs](spec-questions.md#issue-first-handoffs) for
separately assigned spec work. Include pinned clauses, a reproducible case,
CR behavior and acceptance tests. Retain the [earlier reviews](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#deeper-review-checkpoints)
and [initial evaluation](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#test-the-current-adoption-experience).

### Deeper Review Checkpoints

| Pause | Required review and output |
| --- | --- |
| End of C0 / C3 (historical) | Preserve the first experiment's role/contract decisions and experienced-team adoption findings; see the earlier reviews above. |
| C6 / C7 demo handoff | Capture UI and actual host friction with reproducible synthetic examples and provisional contracts. Raise only capability-specific blockers early; do not require all upstream issues to merge before independent UI/client work. |
| C8 resolution and adoption | Produce justified fixes and adopted CR realignment, with the concrete case/options/decision and affected checks. Keep upstream merge distinct from new-pin adoption; assign nonrelevant deferrals. |
| C9 closeout | Complete mandatory selected capabilities, verify materials against the adopted target, and renew affected qualification for any candidate/target change. Record final upstream statuses and owner/revisit for nonblocking follow-up. |

These reviews deepen the regular findings record. Reusable guidance or a skill is
appropriate only when demonstrated need warrants it; coordinate checks with the
existing conformance tooling rather than building a parallel framework.

### Preserve Evidence When HCP Evolves

Retain the original adoption baseline and observations. Record later guidance,
tooling, and skill revisions used at each checkpoint so their benefit can be
distinguished from the initial experience. For a merged normative change, explicitly
decide whether and when CR adopts it; record the old/new target revisions, affected
gap/requirement rows, contract/client impact, and tests/reviews to renew. Update the
current target in this brief and the handoff before dependent work proceeds.
Neither an upstream merge nor a chat transition silently changes the target.

## Step Chats And Handoffs

The coordinator confirms scope, dependencies, exit criteria and the next writer.
Use the [application plan](../hcp-app-migration/README.md) for P0–P4 and
the [original checkpoints](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#testable-checkpoints)
for the corresponding C-series obligations.
The step owner handles implementation, tests, documentation, adoption review
and handoff. Keep one writer per checkout, with read-only reviewers. Use
isolated resources and an agreed integration order. Reuse the handed-off
branch and revision for continuing work. Do not start dependent implementation
before technical and adoption review.

Record exact base and head, worktree, owned paths, required references,
authorized scope and exclusions, decisions, original and current HCP targets,
reviewers and acceptance checks in the existing brief. At handoff give the
coordinator the outcome, changes, PRs and uncommitted work, review findings
and dispositions, commands, results, evidence limits, adoption findings,
upstream status, blockers, next owner and starting revision. Use bounded
independent review. Human merge and release decisions stay separate.

## Validation, Ownership, And Finalization

At activation, name the coordinator, sole writer, reviewers, owned paths,
resource isolation, and requested versus observable model/effort settings under
the [agent workflow](../../../useful/AGENT_WORKFLOW.md). One writer owns the main
checkout. Read-only investigation and review can run concurrently; shared storage,
schema, authority, composition, UI consumers, and lockfiles need one integration
order. Review the concrete plan before runtime implementation and the complete
candidate before handoff.

Use existing local-MCP transport/tool/bridge/lifecycle tests, workflow filtering
tests, reviewed-apply and storage contracts, and local UI permission/session tests
as starting points. Replace obsolete assertions and contract baselines when the
accepted HCP requirements change; write meaningful new-contract tests first.
Retain coverage for unchanged authority, privacy, persistence, and recovery
invariants, and prove superseded paths cannot bypass them. Intentional breaking
changes do not justify weakening CI gates or dropping relevant safety coverage.
Add binding-neutral synthetic scenarios and run them through both HCP interfaces.
The gap analysis identifies inspected starting evidence; those tests were not run
as part of that source assessment and do not prove future behavior.

Follow the [validation matrix](../../../useful/AGENT_WORKFLOW.md#default-and-exceptions).
Select focused checks for each changed behavior and consumer, including real
concurrency, persistence/recovery, browser, and Mac behavior where needed. A full
local migration gate needs the policy's named evidence gap or scoped requirement;
this plan adds no automatic duplicate broad run. Exact-candidate CI remains
required when a PR is prepared. Source CI does not qualify an installed artifact.

The finalization milestone is the scoped candidate with known corrections and
affected reviews resolved, the agreed exploratory acceptance round closed or its
remaining checks explicitly assigned, and the requirement/evidence matrix ready
for qualification. Freeze source and relevant inputs then. Changed inputs renew
affected checks/reviews; carry forward only explicitly unaffected evidence.
Report outstanding platform/artifact/manual evidence without treating it as a pass.

[questions]: spec-questions.md
