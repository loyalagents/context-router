# Work portfolio

The product owner sets priority. Each brief owns the details and limits of
its evidence. A row here grants no implementation, trial or release approval.

## Current decisions

| Priority and outcome | Decision owner | Next decision or blocker |
| --- | --- | --- |
| **First** · [Assisted colleague pilot](active/colleague-pilot/README.md) | Product owner with pilot and attribution owners | Resolve the rejected PDF and original attribution incident or approve a narrow exception. Select the participant, helper, exact kit and trusted delivery route for one synthetic read-only trial. |
| [HCP application migration](active/hcp-app-migration/README.md) | Product owner and HCP coordinator | P1 merged. The [local P2 checks](active/hcp-app-migration/README.md#p2-exit-evidence) passed with [two simulated assistants](../useful/CONTRIBUTOR_APP.md#replay-the-two-assistant-exit-checks). The coordinator owns the next decision. Publication and real client use remain separate. |
| Protocol · [HCP alignment](active/hcp-alignment/README.md) | HCP coordinator | [C8d checkpoint 2B](active/hcp-alignment/c8d-demo-profiles.md#checkpoint-2b-trial-evidence) used local permission. Keep both Draft 4 pins. Resolve operator and processing decisions before external access. C9 owns formal qualification. |
| Demo follow-up · [Assistant connections and Activity](active/demo-sidebar-redesign/README.md) | Demo owner | Decide whether to rehearse the merged changes on a specific build. The offline package checks have limited scope. |
| Demo follow-up · [Sensitive reads and call details](active/demo-health-access/README.md) | Demo owner | Full documentation remains deferred. Human and release qualification are separate decisions. |

For shipped functionality, start with the [application](../current/LOCAL_APPLICATION.md)
and [build-specific limits](../current/LOCAL_APPLICATION.md#qualification-and-known-limits).
Some records remain under `active/` because contracts or acceptance evidence
depend on their paths, including [client names](active/mcp-client-names/README.md).
Their earlier implementation assignments are historical.

## Backlog

| Area | Briefs awaiting explicit activation |
| --- | --- |
| Stabilization | [Correctness, recovery and diagnostics](backlog/stabilization/README.md) · [UI usability](backlog/ui-usability/README.md) |
| Future capabilities | [MCP onboarding](backlog/mcp-onboarding/README.md) · [Agent-assisted onboarding](backlog/agent-assisted-onboarding/README.md) · [AI scheduling](backlog/local-ai-scheduling/README.md) · [Provider choice](backlog/model-provider-selection/README.md) · [Evaluation](backlog/evaluation/README.md) · [Platforms and hosting](backlog/platform-and-hosting/README.md) |

## Starting a task

Read the brief's current status, relevant sections, required references and
open gates. Consult history when relevant or required. For routine work, name
the outcome and check. For larger work follow the
[task brief](../useful/AGENT_WORKFLOW.md#reusable-task-brief) and
[plan lifecycle](../README.md#maintain-a-plan). Agree on scope, owner and
acceptance before promotion. Apply the [validation policy](../useful/AGENT_WORKFLOW.md#default-and-exceptions).
Reconcile outstanding delivery, recovery and human checks with their owners.

Priority and parallel eligibility are separate. A pilot blocker may need
serialized work. Protect the user's main checkout, app and state. Use one
writer per checkout, isolated resources and a reviewed landing order. Prefer
one cohesive PR. Human review and merging remain required.
