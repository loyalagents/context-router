# Work Portfolio

- Status: current priorities; individual briefs are not implementation approval
- Owner: product owner, with a named coordinator/writer assigned at activation

The cloud-to-local migration foundation is delivered through merged Step 09.
Use the [current application](../current/LOCAL_APPLICATION.md) and
[scoped closeout](../current/LOCAL_MIGRATION_CLOSEOUT.md), not the old numbered
steps, to understand the starting point. Historical plans remain in Git.

The [assisted alpha kit](active/colleague-pilot/assisted-alpha.md) shipped in
[PR #194](https://github.com/loyalagents/context-router/pull/194); dashboard AI
guidance shipped in [PR #195](https://github.com/loyalagents/context-router/pull/195).
The integrated `674750a` artifact passed automated qualification. The user
confirmed full demo setup and Claude Code 2.1.299, Claude Desktop and Codex demo
connections on October 29. The [November 1 checkpoint](active/colleague-pilot/assisted-alpha.md#personal-acceptance-and-remaining-actions-2026-11-01)
records successful personal synthetic document review/save, narrow Claude reads,
normal Quit/reopen, idle/explicit recovery and a preview-only attribution
spot-check on the unchanged app. Next are owner disposition of the PDF/attribution
dependencies and approval of one helper-led synthetic read-only colleague
compatibility trial; the kit implementation and this bounded rehearsal are complete.

The [in-app demo mode](active/in-app-demo-mode/plan.md) shipped in
[PR #183](https://github.com/loyalagents/context-router/pull/183), followed by
[native demo assistant setup](active/native-demo-assistant-setup/plan.md) in
[PR #184](https://github.com/loyalagents/context-router/pull/184). Native Sign
in/Open, reviewed Desktop apply and same-envelope model reuse are implemented.
Deeper assistant supervision and retained-guard recovery remain separate
follow-ups. Demo acceptance is not personal-mode Claude onboarding evidence.
The latest user report closes the unconfirmed demo setup/connections status.
It does not enumerate every native control, permission or lifecycle test; the
[native setup plan](active/native-demo-assistant-setup/plan.md) retains those
historical requirements and points to the current scoped acceptance.

The [MCP client permissions slice](active/mcp-client-permissions/README.md)
shipped in [PR #187](https://github.com/loyalagents/context-router/pull/187):
clearer cards, server previews, atomic maximum-policy/grant editing and draft
reconciliation. Final source validation is recorded in the merged PR; it does
not qualify a newer installed artifact. Those plans' earlier writer assignments
and pending implementation checkpoints are historical.

The [sensitive-data demo slice](active/demo-health-access/README.md) is implemented
and independently reviewed. Fresh installed samples mark all health memories
Sensitive, preserve other category access, and offer a selected agent 30 minutes
of sensitive reads from its permissions drawer. Session Activity records grants
and endings, and demo request details show captured request/response JSON.
Focused source and isolated installed-trial checks pass. The PR integrates the
classification changes from #222; exact-candidate CI and final manual/release
qualification remain pending. This does not change HCP or pilot priorities.

## Three Lanes

| Lane                                      | Purpose                                                                                                                    | Canonical brief                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Assisted colleague pilot — first priority | Get a few Git-capable colleagues using their own data, with Claude Desktop and tolerable install/update/reconnect friction | [Pilot](active/colleague-pilot/README.md)                                                                                                                                                                                                                                                                                                                                                                            |
| Stabilization                             | Bounded correctness, recovery, diagnostics and usability fixes; eligible slices can run in parallel worktrees              | [Stabilization](backlog/stabilization/README.md), [UI usability](backlog/ui-usability/README.md)                                                                                                                                                                                                                                                                                                                     |
| Future capabilities                       | Wanted features and individually activated experiments                                                                     | [HCP alignment](active/hcp-alignment/README.md), [MCP onboarding](backlog/mcp-onboarding/README.md), [agent-assisted onboarding](backlog/agent-assisted-onboarding/README.md), [AI scheduling](backlog/local-ai-scheduling/README.md), [provider choice](backlog/model-provider-selection/README.md), [evaluation](backlog/evaluation/README.md), [platform/network/hosting](backlog/platform-and-hosting/README.md) |

Priority and parallel eligibility are separate attributes. A stabilization item
can be a pilot blocker; that does not make it safe to implement concurrently.
Keep one canonical item, link it from the pilot, and assign a named owner and
landing order. Do not copy tasks between lists or activate every backlog brief.

HCP's canonical brief is [active](active/hcp-alignment/README.md). C1–C5 bounded
work is human-merged in PRs #204–#208. The
[C5 merge record](active/hcp-alignment/README.md#c5-merge-and-c6-planning-ownership-2026-11-15)
binds final review/CI to `c3c953a769596930b5b760735344f3f89626fd55`, preserving
both unexplained local aggregate crashes and scoped passing evidence.
**C6's bounded source-only synthetic slice merged in [PR #209](https://github.com/loyalagents/context-router/pull/209).**
The [current status and sequence](active/hcp-alignment/README.md#demo-first-continuation-2026-11-19)
records green source CI and the accepted bounded November 19 human correction
journey; human Ctrl-C/full stop-reopen remain deferred. The bounded C6 demo UI
and contributor handoff merged in [PR #211](https://github.com/loyalagents/context-router/pull/211)
at `f92260060152b6872b5732587027bd161bc4f590`; its
[merge record](active/hcp-alignment/README.md#c6-demo-ui-merge-and-c7a-planning-2026-11-21)
binds final review and green CI without upgrading human/artifact acceptance.
C7a synthetic query/get merged in [PR #212](https://github.com/loyalagents/context-router/pull/212).
The [current C7 sequence](active/hcp-alignment/README.md#c7-sequence-and-activity-visibility-2026-11-22)
records C7b's implementation and bounded live trial complete in merged
[PR #217](https://github.com/loyalagents/context-router/pull/217). The
[C7b handoff](active/hcp-alignment/c7b-host-brief.md#completion-and-merge-2026-11-25)
retains the successful query/get, scope-denial and explicit-revocation/read-denial
evidence, the earlier failed get and separate CI-qualification status.
[C7c activity and permission visibility](active/hcp-alignment/README.md#c8-activation-and-c7c-merge-2026-11-25)
merged in PR #218 at `98fe60f`, with final selected Product CI jobs and aggregate
passed. Its durable timeline preserves historical grant attribution, policy-scope
relevance, filters and restart-stable navigation. Completed trial evidence and the
existing-app demo remain unchanged. [C8 is active](active/hcp-alignment/c8-resolution-brief.md) and delivers
protocol fixes **and CR adoption**; C9 verifies C7c coverage and completes selected
capabilities and qualification (formerly C8 qualification).
Broader C6 workflows and mandatory C5 gaps remain owned. Installed Mac delivery
is a separate selected milestone if needed; D3 erasure precedes any personal-data
extension and CR-Q9 resolution/adoption precedes sensitive real data. The
orchestrator retains sequencing; the C7b chat retains its separately scoped worktree
and trial evidence. C8 uses fresh managed spec and CR worktrees; the completed C7c
branch and separately owned spec encryption work remain untouched. No full C6,
artifact or conformance claim is made.

[C8a](active/hcp-alignment/c8a-draft4-adoption.md) advances both synthetic
source pins to the [December 25 Draft 4 working revision](https://github.com/loyalagents/hcp-spec/tree/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad).
[C8b](active/hcp-alignment/c8b-grants-and-permissions.md) covers the bounded
grant, Activity and revocation. [C8c](active/hcp-alignment/c8c-installed-claude-demo.md)
covered the offline installed Claude Code fixture. [C8d](active/hcp-alignment/c8d-demo-profiles.md)
separates the supervised synthetic Claude Desktop demo from
[offline HCP verification](active/hcp-alignment/c8d-offline-recovery.md).
[CR #226](https://github.com/loyalagents/context-router/pull/226) selected
[merged HCP Draft 4](active/hcp-alignment/c8-resolution-brief.md#draft-4-adoption-2026-12-18)
for the synthetic source and its adoption materials. The [requirements matrix](active/hcp-alignment/gap-analysis.md#draft-4-adoption)
tracks remaining capabilities and earlier data gates. The assisted pilot's
priority and the installed app remain unchanged.

`active/` contains currently coordinated work. `backlog/` holds useful but
unactivated briefs; promotion requires an explicit scope/owner/acceptance decision.
After shipping, distill actual behavior into current docs/runbooks and remove
obsolete plans. Git is the prose archive; [frozen evidence](../evidence/local-migration/README.md)
is retained separately where tests or audit bindings still need it.

## Starting A Task

Read the applicable brief's current status, relevant sections and required
references. Follow outstanding gates. Consult history only when relevant or
required. For routine tasks, state the outcome and how to check it.

For larger tasks, use the [workflow task brief](../useful/AGENT_WORKFLOW.md#reusable-task-brief).
Record priority, risk, ownership, scope, dependencies, checkpoints and acceptance
evidence. Agree on a finalization milestone for active acceptance rounds or when
the plan requires one. Prefer one cohesive PR. Split only for independently
useful outcomes. Human review and merging remain required.

The [validation matrix and scope rules](../useful/AGENT_WORKFLOW.md#default-and-exceptions)
govern new work. Completed or merged implementation requirements do not carry into
new PRs merely because a document remains under `active/`. Separately outstanding
delivery, recovery and manual acceptance commitments can survive merge; reconcile
those explicitly with their owner. Reconcile backlog proposals at activation and
retain current operation-specific runbook requirements and historical receipts.

The [MCP client names slice](active/mcp-client-names/README.md) shipped in merged
[PR #181](https://github.com/loyalagents/context-router/pull/181), verified at
`071b329731103ef3be5113ff79faf12b856aa68e`: shared current names, browser/CLI
rename and exact-client activity navigation. Native demo assistant setup integrates
that main revision and preserves its behavior; other usability items stay backlog.

The main checkout is the user's playground: one writer/integrator owns it.
Worktree tasks need separate resources and a reviewed integration order. Default
to read-only parallel investigation/review until independent boundaries exist.
Do not launch, reset or change the user's app/state/client configuration as a
side effect of repository work.

The [historical pilot record](active/colleague-pilot/plan.md) retains the merged
Claude bridge, interruption and sealed C/D delivery evidence. D's installed,
replacement, packaged UI and source validation passed; its
[scoped results](active/colleague-pilot/plan.md#d-results-and-review-follow-up-2026-10-12)
retain downloaded-menu cleanup and Ready/dashboard limits. Those passes remain
bound to the original artifacts. The current kit plan explicitly reconciles the
remaining human, acquisition and disk commitments. Attribution/PDF investigation
and colleague guidance have separate ownership and are not duplicated here.
