# HCP Integration

- Status: relationship and design reference; source gaps documented, conformance not established
- Read when: planning HCP alignment or changing an HCP mapping or conformance claim
- Last reviewed: 2026-12-25

## Relationship And Ownership

Context Router is a personal memory application intended to adopt the
[Human Context Protocol (HCP)](https://github.com/loyalagents/hcp-spec). HCP defines
an interface through which applications and assistants exchange personal context
under the person's control. Context Router provides a practical setting for
implementing that interface and testing the specification's assumptions.

| Repository       | Owns                                                                                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context-router` | The application, its current behavior and interface contracts, its HCP assessment and implementation plans, and evidence for any future conformance claims. |
| `hcp-spec` | Normative protocol requirements and schemas; general implementation guides, skills, and tooling as adoption experience makes them useful. |

Application code and tests establish what Context Router does today. The chosen
HCP draft establishes the requirements for intended HCP behavior; its normative
text governs where schemas differ. This document records the relationship and
assessment questions, not a second copy of the specification or a claim that the
current app implements it. The spec's implementation list links here for details.

## Reference Baseline

[C8a](../plans/active/hcp-alignment/c8a-draft4-adoption.md) advances the
synthetic source from [CR #226](https://github.com/loyalagents/context-router/pull/226)
to the December 25 working revision of **`2.0-draft-4`**. Both the normative
requirements and adoption materials use
[`3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad`](https://github.com/loyalagents/hcp-spec/tree/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad).
Use the [specification](https://github.com/loyalagents/hcp-spec/blob/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad/spec/2.0-draft-4/specification.md)
and [schemas](https://github.com/loyalagents/hcp-spec/tree/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad/schemas/2.0-draft-4)
at this commit. The draft can change. Select later revisions explicitly.

The synthetic source keeps the completion and retry behavior from
[CR #221](https://github.com/loyalagents/context-router/pull/221) and
[spec #49](https://github.com/loyalagents/hcp-spec/pull/49). It separates
authority to edit content, administer one version's principal rule and release
results. The [first Draft 4 adoption](../plans/active/hcp-alignment/c8-resolution-brief.md#draft-4-adoption-2026-12-18)
records the earlier pin. The [source runbook](HCP_SOURCE.md) covers the
singular client grant, distinct management list, invalid empty categories,
private audit snapshots, resource validation and experimental discovery. The [matrix](../plans/active/hcp-alignment/gap-analysis.md#draft-4-adoption)
tracks remaining Draft 4 requirements, including #90.
The repositories can be checked out independently. Build and runtime use
bundled schemas and require no sibling checkout.

### Initial exploration

- **HCP v2, `2.0-draft-3`**, at
  [`2e2939c9bebcefb3bed7bb3522231c0e4d65a315`](https://github.com/loyalagents/hcp-spec/tree/2e2939c9bebcefb3bed7bb3522231c0e4d65a315).
  The original adoption materials were at
  [`b764a058eac15a4cd843892e60473089b2e835bb`](https://github.com/loyalagents/hcp-spec/tree/b764a058eac15a4cd843892e60473089b2e835bb).
- **Context Router**, at
  [`a5d6a4d`](https://github.com/loyalagents/context-router/tree/a5d6a4d564de83e963ac7956c2c4efcb872575b3).
  See [Local Application](../current/LOCAL_APPLICATION.md) for the product and
  [the work portfolio](../plans/README.md) for current priorities.

## Assessment And Proposed Alignment

The detailed [source gap analysis](../plans/active/hcp-alignment/gap-analysis.md)
records the reviewed revisions, current code/test evidence, HCP requirements,
gaps and proposed acceptance scenarios. It supersedes the initial six-area map
in this reference; it is not runtime conformance evidence.

The canonical [active alignment brief](../plans/active/hcp-alignment/README.md)
owns the proposed architecture, package/profile scope, historical-data policy,
activation decisions, and testable checkpoints. The accepted direction is to
redesign directly around HCP without backwards compatibility: APIs, tools, schemas,
and application consumers may change together, with no required legacy adapters
or compatibility projections. All existing CR application data and database
migration history may be deleted; preservation and historical conversion are not
required. Start with a fresh HCP schema and isolated synthetic stores. Prioritize
working HCP behavior quickly and concrete adoption findings that lead to reusable
specification, guidance, or tooling fixes. Deployment/adapter support is a separate
C0 decision, now settled as SQLite only. C1–C4 merged in PRs #204–#207. The
[C4 merge record](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#c4-merge-and-c5-planning-ownership-2026-11-14)
binds final review/CI to merge `666f9d1b5ff3dde322ad4c368b44d2f4399f203e`.
C4 implements isolated person/model writes, immutable versions, confirmation and
lifecycle history, private staging, structural conflicts and durable retries.
Permission changes permanently invalidate affected response candidates while
preserving duplicate suppression. Known committed writes can acknowledge minimal
success on their original channel, with response data authorized separately.
These are bounded application contracts, not full pinned-spec conformance.

**Bounded C5 merged in [PR #208](https://github.com/loyalagents/context-router/pull/208).**
The [merge record](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#c5-merge-and-c6-planning-ownership-2026-11-15)
records exact source/CI identities, final independent review, successful CI and the
two unexplained local aggregate crashes. C5 provides synthetic governance,
persistent rotating refresh, summaries/reporting, signed revocation delivery and
reviewed v2 portability within its selected contracts. D3 hard deletion remains
deferred; broader import/reporting/OAuth/dormancy and full Core remain incomplete.
Earlier candidate-era pending/writer wording is historical.

**C6's bounded first source slice merged in [PR #209](https://github.com/loyalagents/context-router/pull/209).**
The [November 19 record](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#demo-first-continuation-2026-11-19)
binds green source CI and the accepted November 19 human correction journey to
its scope; human Ctrl-C/full stop-reopen remain deferred. The
[source runbook](HCP_SOURCE.md) describes the isolated synthetic dashboard.
This is partial C6, not installed-artifact or conformance qualification.

The [alignment plan](../plans/active/hcp-alignment/README.md) owns the
current milestone and open decisions. The C6 UI and
[C7c Activity](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/hcp-alignment/README.md#c7c-activity-and-permission-visibility)
handoffs have merged. C8 covers protocol fixes and CR adoption. C9 owns the
remaining mandatory capabilities and qualification, including C7c coverage.
Older references to C8 qualification mean C9.

C7 initially selects synthetic read-only query/get; useful writes are optional and
need completion/retry evidence. Concrete provisional output/error/query-default/N4
parsing contracts precede affected implementation or trial. Shared contracts and
isolated ownership/resources permit UI/MCP overlap; real-host setup and off-device
synthetic use need scoped activation. Pinned §18.3 requires Provider Interop for
independently operated clients, so the bounded C7 experiment is incomplete against
that requirement. “No claim” does not satisfy it, and a local bridge does not make
a host first-party. C9 closes the gap before qualification.

[CR #227](https://github.com/loyalagents/context-router/pull/227) delivered
the bounded CR-Q7/Q8 diagnostics and regressions. C8a keeps whole-query denial
on an omitted set containing a denied category. Review concrete cases,
select a bounded fix, verify any upstream merge, adopt the target explicitly
and renew affected evidence. D3 erasure resolution and implementation precede **any personal-data
extension**; CR-Q9 resolution and explicit adoption precede sensitive real data.
The [C7a brief](../plans/active/hcp-alignment/c7-read-brief.md) records controlled
query/get evidence. The bounded November 25 C7b trial verified query/get,
scope denial and read denial after explicit revocation. The
[C7b handoff and final CI results](../plans/active/hcp-alignment/c7b-host-brief.md#completion-and-merge-2026-11-25)
preserve the initial failed get, repaired semantic checks, stopped host/browser
and revoked HCP grants. CI and source qualification passed for PR #217 at
`318a2793`. Those automated results do not extend the trial's scope.

C7c reuses the
demo Activity presentation patterns over the existing durable HCP grant/rule/disclosure
audit foundation, closing event-mapping/coverage gaps and verifying retained history.
The demo's temporary dashboard permission events supply a UX baseline; they do not
establish HCP durability or complete event coverage. C7c distinguishes permission
granted from used and recorded disclosure
attempts from confirmed receipt or erasure. Pinned §8 already requires the core
permission events; this UI checkpoint needs no upstream amendment in advance.
C7c merged in PR #218 with final selected Product CI and aggregate passed. Its
freeze-time records retain their original scope. Earlier trial evidence and
the existing-app demo remain untouched.

Lucas's bounded C4 publication authorization produced permission-cache feedback
on [#34](https://github.com/loyalagents/hcp-spec/issues/34#issuecomment-6817416594),
committed-write [#36](https://github.com/loyalagents/hcp-spec/issues/36),
conflict-lifecycle [#37](https://github.com/loyalagents/hcp-spec/issues/37),
mutation-purpose [#38](https://github.com/loyalagents/hcp-spec/issues/38), and
extension-presentation evidence on [#29](https://github.com/loyalagents/hcp-spec/issues/29#issuecomment-6885856155).
The Draft 4 snapshot includes the #34/#36 and #38 resolutions. The original
issue submissions remain historical evidence.
[C8b](../plans/active/hcp-alignment/c8b-grants-and-permissions.md) retains
the C8a pin. The controlled Claude Code registration gets one temporary
read scope with a 900-second maximum. Own-grant, query and get withhold
affected results when the source cannot validate retained directives.
Activity keeps policy matches for people. Protocol filters use recorded
client participation and categories. Copy deadlines reflect the individual
grant's notice outcome. C8b requires version 5 data and lease files.
Use a fresh synthetic sandbox for C8d and leave prior stores untouched.
Incompatible formats are refused without migration or reset. SQLite hot-journal recovery
may precede application admission.

[C8d HCP verification](../plans/active/hcp-alignment/c8d-offline-recovery.md)
uses a fixed local client or an offline Desktop rehearsal registration.
The [separate profile demo](../plans/active/hcp-alignment/c8d-demo-profiles.md)
pairs a local stdio connection with permission to read one reviewed version
of a fictional preference. The [checkpoint 2A follow-up](../plans/active/hcp-alignment/c8d-demo-profiles.md#checkpoint-2a-follow-up-evidence)
verified that Claude Desktop could read the approved edit and that a fresh
read after revocation was denied. Recovery testing used offline fixtures.
The demo has no HCP token, HCP grant or access to the provider store. Keep
[local client authorization and external processing](../plans/active/hcp-alignment/c8d-demo-profiles.md#open-alignment-decisions)
separate when evaluating interoperability. Neither pin changes.

[Draft 3 observations and current dispositions](../plans/active/hcp-alignment/spec-questions.md)
stay in Context Router while the upgrade tests the current HCP specification,
schemas, guides, and tooling. The plan's [adoption approach](../plans/active/hcp-alignment/README.md#test-the-current-adoption-experience)
records what works, unanswered questions, and manual work before proposing focused
upstream improvements. C2 uses issue-first handoffs to separately owned spec work;
reusable protocol work stays separate from adoption in this repository.

The notes do not amend the pinned requirements. Local deployment does not establish
first-party operation; accepting inferred entries requires Memory Manager; whole
binding/profile claims need full evidence. Schema/example checks alone do not
establish that evidence.

## Implementation Feedback And Reusable Guidance

As alignment proceeds, classify findings by where they belong:

- **Application work:** keep Context Router's mapping, rollout, contract-change
  decisions, tests, and acceptance evidence in this repo.
- **Reusable adoption guidance:** contribute implementation-neutral examples,
  guides, skills, and tooling to `hcp-spec` as working integrations reveal useful
  patterns. Build on its existing schemas and guides, and coordinate with the
  planned conformance suite. Skills should route to the guidance and normative
  requirements rather than become a separate protocol definition.
- **Specification questions:** capture the draft/section, concrete example and
  observed ambiguity in the local question record first. Use the existing HCP
  materials; distinguish application adaptation from missing guidance, unclear
  requirements, or reusable tooling needs. Raise focused hcp-spec questions or
  changes when evidence warrants. Record safe provisional contracts before affected
  synthetic implementation; resolve earlier only if no safe local contract exists
  or the selected capability/data boundary requires it. C8 owns deeper resolution
  and adoption; unresolved selected requirements still block conformance.
  Do not silently redefine the protocol to match this app. Reassess accepted
  changes and adopt a new target revision explicitly.

Use synthetic, reproducible examples for shared feedback. The
[HCP pilot guide](https://github.com/loyalagents/hcp-spec/blob/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad/spec/2.0-draft-4/guides.md)
distinguishes protocol conformance from memory quality and task outcomes; retain
that distinction when using Context Router's evaluations as evidence.

## Working Across The Repositories

Keep the [canonical alignment brief](../plans/active/hcp-alignment/README.md)
under the [work portfolio](../plans/README.md). Update it in place. Link to this reference for repository
ownership. These documents do not change pilot priorities or authorize a migration.

The plan records an HCP-specific exception to legacy-contract preservation and
compatibility windows in [interface evolution](INTERFACE_EVOLUTION.md). Coordinate
producer/consumer changes and test the new contracts under
[the validation policy](AGENT_WORKFLOW.md#validation-and-context-discipline).
Backend behavior changes remain tests first. The redesign must preserve credential
separation, privacy, truthful provenance, persistence, and recovery guarantees.
The accepted redesign includes discarding old CR data/migrations without another
preservation decision; the plan scopes reset mechanics and checks. New HCP data
retains its lifecycle guarantees. Policy for unrelated work is unchanged.

For changes in `hcp-spec`, follow its
[build instructions](https://github.com/loyalagents/hcp-spec#building-and-checking):
the specification pages are generated from section sources, and schemas are
generated from tooling. Edit the owning sources and validate affected outputs.
