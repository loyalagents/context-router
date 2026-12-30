# Docs guide

Start with the [project overview](../README.md) for orientation,
[installed support and limits](IMPORTANT/CURRENT_STATE.md) for the Mac app or
[work portfolio](plans/README.md) for priorities and open decisions.
[Agent instructions](../AGENTS.md#read-what-the-task-needs) direct contributors
to the required reading for each task.

## Find the right reference

| I want to… | Start here |
| --- | --- |
| Install, update or troubleshoot the Mac app | [Installed Mac runbook](useful/INSTALLED_MAC_APP.md) · [App behavior and limits](current/LOCAL_APPLICATION.md) · [Pilot acceptance](plans/active/colleague-pilot/README.md) |
| Connect a client or change access | [MCP setup](useful/MCP_LOCAL_SETUP.md) · [Edit permissions](useful/MCP_LOCAL_SETUP.md#shared-dashboard-composition) · [Authorization](current/MCP_AUTHORIZATION.md) · [Build-specific results](current/LOCAL_APPLICATION.md#qualification-and-known-limits) |
| Run a local development session | [React with synthetic HCP profiles](useful/CONTRIBUTOR_APP.md) · [Existing dashboard](useful/LOCAL_UI.md) · [Identity and backup](useful/LOCAL_IDENTITY_ADMIN.md) · [Manual model](useful/LOCAL_MODEL.md) |
| Trace an upload or AI operation | [Document analysis and review](current/DOCUMENT_ANALYSIS.md) · [PDF form fill](current/FORM_FILL.md) · [AI workflows](current/WORKFLOWS.md) |
| Understand stored data | [Storage boundaries](current/STORAGE_BOUNDARIES.md) · [Preference schema](current/PREFERENCE_SCHEMA.md) · [Audit and history](current/AUDIT_AND_ACCESS_HISTORY.md) · [Reset boundaries](current/DATA_RESET.md) |
| Develop or operate the hosted service | [Setup, branch and tests](useful/HOSTED_DEVELOPMENT.md) · [Login](useful/AUTH0_LOGIN_GATING.md) · [Prisma](useful/PRISMA_COMMANDS.md) · [Cloud Run deployment](useful/CLOUD_RUN_DEPLOY.md) |
| Run imports against the hosted backend on a development machine | [Local orchestrator overview](../apps/local-orchestrator/README.md) · [Import commands](useful/local-orchestrator-commands.md) |
| Find an evaluation harness | [Product evaluations](../examples/eval/README.md) · [Harbor memory experiments](../examples/eval-harbor/README.md) |
| Follow the HCP migration | [Application plan P0–P4](plans/active/hcp-app-migration/README.md) · [Protocol alignment and gaps](plans/active/hcp-alignment/README.md) · [Integration and spec pin](useful/HCP_INTEGRATION.md) · [Synthetic source runbook](useful/HCP_SOURCE.md) |
| Plan a change or check compatibility | [Agent workflow and validation](useful/AGENT_WORKFLOW.md) · [Interface evolution](useful/INTERFACE_EVOLUTION.md) · [Contract baseline](current/LOCAL_MIGRATION_CONTRACT_BASELINE.md) · [Migration closeout](current/LOCAL_MIGRATION_CLOSEOUT.md#remaining-decision-ownership) |

## Where to write

Keep one maintained answer per question. Link to it from other entry points.
Code and tests establish behavior. Use prose for decisions, consequences,
limits and procedures that a reader would have to reconstruct.

- `IMPORTANT/CURRENT_STATE.md` gives a short summary of installed support,
  safety and open acceptance. Put detailed behavior in `current/` and
  repeatable procedures in `useful/`.
- `plans/README.md` sets priority and routes work. Keep one brief per outcome
  in `plans/backlog/` until the owner explicitly activates it. A brief grants
  no authority to implement, distribute or use data.
- `evidence/` holds [frozen inputs and receipts](evidence/local-migration/README.md)
  for tests and audits. Preserve their bytes, including failures. Update
  readers together if an approved move changes a path.

Keep secrets, raw client identifiers, private logs and machine-specific values
out of docs. Prefer the [structure script](../print-repo-structure.sh) or
source links to inventories copied from code.

## Maintain a plan

For routine fixes, state the outcome and how to verify it. For longer work,
use the [task brief](useful/AGENT_WORKFLOW.md#reusable-task-brief).
Keep the opening of `plans/active/<outcome>/README.md` useful to a new reader.

1. **Where are we?** Give the outcome, current milestone, owner and revision.
2. **What can happen next?** Name the next action, scope, blockers, approvals
   and required reading. Link a separate milestone file if details are long.
3. **How will we know?** Give acceptance checks, results and gaps. Distinguish
   merged source, an installed build, human observations and distribution.
   Keep failures, untested cases and exceptions visible.

| When | Responsibility |
| --- | --- |
| Activation | The coordinator moves the brief, updates links and confirms the writer, scope and reviews. Set priority separately from parallel eligibility. |
| Checkpoint or handoff | The writer updates the opening in place, preserving decisions and reasons. Leave session transcripts out. |
| Review and merge | The writer updates affected references and runbooks with the change. Reviewers check the evidence and follow-up owners. The coordinator reconciles the actual merge result. |
| Pause or close | Keep open acceptance with its owner. Move unactivated follow-ups to the backlog. Once obligations and readers are accounted for, retire superseded prose to Git history. Pin a revision for history that still needs a citation. |
| Priority change or milestone close | The coordinator compares active folders with portfolio links and checks for missing owners, conflicting status and unreachable references. Correct each at its source. |

## Check a documentation change

Before moving or retiring text, search with `rg` for old and new paths, names,
anchors and distinctive wording. Check tests, scripts, registry references and
inbound links. Note where material moved and who owns unresolved questions in
the PR. Run `node scripts/check-markdown-links.mjs`, verify changed heading
links, check whitespace with `git diff --check` and run the
[affected readers and checks](../AGENTS.md#changes-and-verification).
