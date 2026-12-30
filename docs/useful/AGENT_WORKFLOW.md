# Agent Workflow And Model Selection

- Status: repository working preferences and validation policy
- Read when: choosing models, coordinating agents, or selecting detailed checks under [AGENTS.md](../../AGENTS.md#changes-and-verification)
- Last reviewed: 2026-12-29

Start with [AGENTS.md](../../AGENTS.md) and any applicable task brief. Preserve
the plan's required reading, reviews and outstanding gates. This guide grants
no additional scope, permissions or authority to publish or merge.

## Model Selection And Delegation

- Use the available default for bounded, reversible work with clear checks.
  A single agent is usually enough.
- Reserve deeper reasoning for consequential decisions or unclear failure
  modes. Choose a model that can handle the relevant code, tools and evidence.
  Match reviewers to risks they can assess independently, such as authorization,
  compatibility or recovery.
- Delegate a bounded question when the answer can change a decision or test.
  Give each agent the relevant constraints, files, contracts and revision.
  Ask for concise findings with source pointers. For checks, include commands,
  results, limits and paths to retained logs. Verify primary sources independently.

When delegating, record the requested model and effort for each role in the
existing task or plan. Check what the client supports and what actually ran.
Report observable settings and mark the rest unverified. Agents may inherit
settings, and similarly named options can differ across clients. State any
fallback and get the user's agreement before downgrading a specifically
requested configuration for sensitive work.

## Parallel Work And Ownership

Name one writer per checkout, including for plans, docs, staging and commits.
If the coordinator delegates writing, the coordinator and reviewers stay
read-only and send corrections to that writer. Preserve the user's branch,
builds and running app in the main checkout. Read-only investigation and
review can share a checkout.

Parallel writers need stable contracts, separate branches, worktrees and resources,
non-overlapping ownership and one integrator. Agree on the base and integration
order first. Serialize changes to lockfiles, generated output, schemas, composition
roots, shared test setup, and CI/gate edits. Independent test runs must not share
writable databases, ports, state roots, or build outputs. Dedicated concurrency
tests may intentionally share an isolated fixture under one test owner.

## Review Without Repeated Full Approval Cycles

[AGENTS.md](../../AGENTS.md#changes-and-verification) and the applicable plan
define when independent plan and full-diff reviews are required. Routine edits
outside those triggers need no separate agent review. Human PR review and
merge remain required. If a required reviewer is unavailable, report the review
as pending and stop at that gate.

Use the following steps when independent review is required.

1. Establish the behavior and risk first. For durable state, enumerate the
   transitions, interruption points, concurrent actors, and recovery outcomes
   before choosing the mechanism.
2. Give fresh reviewers the relevant requirements, accepted decisions, exact
   revision/diff, and evidence. Do not rely only on the writer's interpretation.
   Cover architecture, compatibility, tests, security/privacy, and scope as
   applicable; add persistence or packaging expertise where needed.
3. Require findings to identify the affected behavior, plausible trigger,
   consequence, file/contract, and missing evidence or proposed fix. Label
   uncertainty. Hard-to-reproduce risks can still block when their consequence
   and evidence gap are material; a cosmetic preference is not automatically a
   blocker.
4. The coordinator records each disposition: fixed, rejected with evidence, or
   explicitly deferred with owner and any required approval. Unresolved blocking
   findings prevent approval. Resolve disagreement through evidence, not votes.
5. Bind approvals to a revision and named review areas/contracts. For changes,
   record the delta and affected dimensions. Re-review those dimensions; do not
   invalidate unrelated approvals just because the whole document hash changed.
   If impact is uncertain or cross-cutting, broaden the review. Never relabel a
   substantive change as editorial to preserve an approval.
6. Obtain fresh independent final review covering the complete base-to-candidate
   diff across the required dimensions. Keep the candidate frozen during review
   and validation. Subsequent fixes require impact assessment, affected tests,
   and reviewer rechecks; explicitly carry forward only unaffected coverage.

Use as many reviewers and waves as the findings justify. There is no arbitrary
two-reviewer or one-wave limit. Fresh agents can still share blind spots;
executable evidence and human review remain essential.

## Validation And Context Discipline

This policy governs every change. For routine iteration, use the
[checks in AGENTS.md](../../AGENTS.md#changes-and-verification). When a trigger
there or in the plan applies, read the relevant sections below and apply every
applicable matrix row.

Use focused local checks plus all applicable CI on the final candidate. Identify
remaining platform, artifact and manual evidence. Run the full local
`pnpm migration:gate` only for a named evidence gap or current scoped requirement.
Main CI runs each affected suite once under the
[current CI policy](../current/LOCAL_MIGRATION_CONTRACT_BASELINE.md#ci-qualification-profiles).

### Default And Exceptions

Record the applicable rows and any evidence gaps in the existing task or plan.
For backend changes, consider Mac-specific risks such as paths, locking,
rename/fsync, permissions, child processes and signals. Broaden focused testing
and review when impact is broad or uncertain. Before a full local run, name the
evidence it adds beyond applicable CI and focused checks.

| Change or delivery | Required local and final evidence | When the full local migration gate is required |
| --- | --- | --- |
| Every runtime change (baseline) | Backend tests first; focused tests for changed behavior and affected consumers, including real integration/browser/native/persistence/recovery coverage as needed; all applicable CI on the final candidate. | When another row identifies additional evidence the full run supplies, or a current scoped commitment below requires it. No automatic local duplicate of full CI. |
| Mac filesystem, process, persistence, native dependency, toolchain, packaging or composition behavior | Identify what CI does and does not prove on the target Mac; run supported affected Mac checks below and record remaining platform evidence. | When a named gap requires aggregate lifecycle/cross-phase evidence or other Mac coverage supplied by the full run beyond those checks and CI. |
| Gate or CI mechanism | Test routing, selection, failure handling and affected consumers. Run all Linux Product CI jobs for CI, gate or shared input changes. The full native suite runs daily and on release candidates. Any change to CI requirements, including removing or demoting a check, needs explicit task scope, rationale, focused tests and independent review. Preserve what retained checks prove. | When local runner behavior/coverage changes need its aggregate evidence beyond focused checks and CI, or another named gap needs that evidence. A CI-only delta with unchanged local inputs does not by itself require a full local run. |
| Artifact delivered for testing or release | Verify the actual artifact and compare its source/build inputs with the source CI tested, as specified below; perform applicable installed, replacement, recovery and manual acceptance checks. Green source CI does not qualify a delivered artifact. | Apply the other relevant rows and current scoped delivery commitments; installed-artifact qualification remains separate. |
| Documentation or tests only | Affected readers/checkers/tests, links and whitespace, plus exact-candidate CI under existing routing. Carry forward only evidence with unchanged relevant inputs and an explicit impact assessment. | When an exception above applies; otherwise no full local gate or application build beyond what the affected tests require. |

New or amended requirements for a full local run must identify the task or delivery,
triggering risk, relevant source/artifact and evidence CI misses. Existing requirements
for still-outstanding work, including pilot delivery, remain binding as written
until explicitly reconciled with their owner; they do not lapse for lacking those
new rationale fields. Completed or merged implementation-candidate
requirements do not govern new PRs merely because their documents remain under
`active/`; separately outstanding delivery, recovery or manual acceptance may
survive a code merge, which does not attest their completion. Backlog requirements
are proposals to reconcile at activation, not current task approval. Current
operation-specific runbook requirements still apply. Generic instructions to run
a full local gate for every runtime PR are superseded by this matrix. Plans should
record only scoped additions and link here; preserve historical receipts.

Linux Product CI and a Mac full local run are not interchangeable. Mac-specific staged dependencies, filesystem/process
behavior and browser execution need relevant target-platform evidence. The existing
macOS native CI lane remains required when applicable; the full local migration
gate does not itself run `build:native`/`test:native` or qualify the real installed
Mac bundle. Select the missing evidence explicitly rather than treating either
source CI or the full local command as complete platform/artifact qualification.

Select supported Mac checks for the named gap, with isolated state and prerequisites:

- Native changes: `pnpm --filter desktop build:native` and
  `pnpm --filter desktop test:native`, with the Apple compiler/SDK and generated
  Prisma client plus backend/worker build required
  by the fixtures, as in the existing macOS CI lane.
- Persistence and UI: `pnpm --filter backend test:local-database` includes its
  generation/build prerequisite; `pnpm --filter web test:local-ui` needs backend
  and web builds and the [pinned browser](LOCAL_UI.md#automated-and-human-validation).
- Restart and staged composition: supported `pnpm migration:smoke:restart` and
  `pnpm migration:smoke:packaging`, with the pinned toolchain, frozen dependencies,
  browser and isolated database prerequisites in the
  [gate reference](../current/LOCAL_MIGRATION_CONTRACT_BASELINE.md#local-migration-baseline-gate).
- Actual artifact: [isolated packaging](INSTALLED_MAC_APP.md#build-and-evidence)
  with trusted pinned archives, then the
  [installed smoke](../../scripts/local-migration/installation/installed-smoke.mjs)
  and applicable delivery checks on that verified bundle, using the approved
  synthetic-state boundaries.

Standalone packaging smoke is supported target-native staged evidence with its
own source, lifecycle, cleanup and integrity checks. It does not supply the
full local gate's independent outer lifecycle verification or terminal summary with
source binding and merge-base comparison. Legacy lane qualification receipts are produced
only by the explicit CI profiles; ordinary Product CI uses job outcomes instead.
If the change needs that boundary or cross-phase Mac evidence, require the full
local gate and name what it adds. Do not invent arbitrary phase skipping or treat
every web/docs edit included in a package as a change to that boundary.

### Iterative Correction

Run the smallest sufficient checks for changed behavior and affected consumers.
Include real integration, browser, native, persistence, or recovery coverage when
the risk requires it; a small diff is not proof of low risk. Docs-only edits normally
need link/consistency and whitespace checks **plus affected tests/checkers that read
the edited or moved files**, with builds only as those checks require and a full
local gate only under the matrix exceptions. Discover those consumers with `rg`
across tests/scripts and other repository readers: search the
old/new paths, filename alone, and distinctive asserted content. Full-path searches
alone miss readers such as `read("README.md")` and constructed paths. Preserve
content assertions when updating a reader to an intentionally moved document.
Changes to a gate require that gate's own targeted tests too.

Batch related corrections from a review/acceptance round. Renew affected reviews
and tests; do not automatically restart every independent review, rebuild the
entire package, or run the full migration gate after each edit. An approved plan
may require an earlier broad check for a concrete risk: identify that requirement,
or obtain an affected plan amendment rather than silently bypassing it.

### Trial Build For Human Retesting

If feedback needs a new app, rebuild it and perform the artifact verification and
risk-appropriate checks/reviews necessary for the named retest. Record source
revision, dirty status/copied-input identity where applicable, artifact identity,
permitted test scope, passed checks and remaining qualification in the existing
handoff or evidence record. Report: "Targeted checks passed; final validation pending."

A trial label does not authorize unsafe testing, additional live-model runs,
downloads, personal-state/client changes or recovery shortcuts. Use isolated
synthetic state unless separately authorized. Relevant credential, persistence,
process-ownership and recovery checks precede exposure, even during iteration.
Trial observations are scoped evidence, not complete human acceptance or merge/
release readiness. Keep known failures and untested cases visible.

### Final Candidate Qualification

A routine PR can enter final qualification once the intended changes, focused
checks and corrections are complete. No separate milestone agreement is needed.
Follow any plan-specific milestones. During an active acceptance round, agree
once with the user when exploratory testing ends and which checks remain for
final qualification. Do not defer required checks beyond merge.

Do not start final qualification while a known blocking finding still requires
a candidate change. A broad run diagnosing a named integration risk may come
earlier; record its purpose and input revision. It is diagnostic, not final
qualification; carry forward only unaffected results under the evidence rules
below.

Freeze the source and relevant build, runtime and test inputs. Identify the actual
artifact when delivering one. Complete the matrix and plan requirements, including
focused checks, any required full local gate, applicable installed-artifact checks,
manual acceptance and exact-candidate CI. Include independent complete-diff review
where [AGENTS.md](../../AGENTS.md#changes-and-verification) or the plan requires it.
Reuse trial results only after checking inputs and impact. An unchanged trial
artifact needs no rebuild solely to label it final.

When authorized to publish, commit and open the draft PR promptly once the
candidate and documentation are stable. Run applicable remote CI, local
qualification and required reviews concurrently when their inputs and resources
are isolated. Record the local source, PR head and tested merge checkout
separately. Put final run links and results in the PR description or receipts
where possible to avoid commits solely to announce a pass.

If corrections follow, return to targeted iteration and renew affected review;
then renew affected final evidence on the corrected frozen candidate. Reassess
the matrix and scoped obligations to decide whether a full local rerun is needed;
if an exception still applies and a correction changes its relevant inputs, renew
that full local evidence. Unrelated prose does not invalidate it. Explicitly carry
forward only unaffected coverage; do not require a full rerun merely because a
migration runtime file changed. Cover affected
consumers and applicable artifact qualification, not just the formerly failing
test. Existing CI triggers still run during iteration. Superseded PR runs may be
cancelled by the reviewed concurrency policy; only the final candidate can qualify.
Never change routing or tests to hide failures. Changes to CI requirements
need independent review under the [matrix](#default-and-exceptions).

CI green means every applicable required job/status and receipt succeeds for the
final PR head and actual tested merge/source identity. Record those identities
separately; one green job or a previous head's pass is insufficient. Required
native CI remains part of that assessment. Missing Mac, artifact or manual evidence
stays explicit even when all source CI is green.
Unavailable or unbound required CI remains pending; a full local run, including
a named diagnostic run, never substitutes for it.

For a delivered artifact, record the actual source commit, dirty status and
copied-input identity where applicable, build/runtime/dependency/toolchain inputs,
and artifact digest. Compare those relevant inputs with the actual CI-tested
source/test-merge checkout, not just its PR head label. Transfer evidence only for
matching inputs or an explicit delta/impact assessment with coverage for the
differences. Product source-code changes in a final artifact must be included in
the final candidate covered by applicable CI. Local evidence may close assessed
PR-head/test-merge, build or platform gaps; it cannot qualify additional dirty
product changes against another candidate's green CI. Do not claim final
artifact qualification until the gaps are resolved. Bounded dirty/copied trial
builds remain permitted for named retests; their observations alone are not final
source/package qualification.

### Evidence And Expensive Runs

Keep a compact change-to-evidence record in the existing task/plan, not a new
process document per fix. Record revision, relevant inputs (code, configuration,
dependencies, toolchain, fixtures, environment and artifact), command, result and
limitations. Reuse only unaffected evidence with an explicit impact assessment;
never present an older pass for changed inputs. Do not repeat valid identical
checks solely for each reviewer. Broaden focused checks/review when impact is
uncertain; that alone does not select a full local run.

Product CI binds every job to the immutable Actions checkout and independently
checks selection and actual job outcomes in `local-migration-baseline`. Require
all selected jobs and contracts checks to succeed on the final candidate. Unknown,
shared and CI/gate inputs select all jobs except the listed Linux-only CI helpers. Maintained prose additions, deletions,
renames and content edits can use the contracts/documentation job; it must retain
actual document consumers. Failure, cancellation and missing outcomes never mean
not applicable. See the [selection and evidence policy](../current/LOCAL_MIGRATION_CONTRACT_BASELINE.md#ci-qualification-profiles).

Routine main CI has no three-receipt transport or same-attempt requirement; a
failed-job rerun can retain successful jobs within the same immutable run.
Portable desktop tests run on Linux. Product CI schedules the full Apple
Silicon build and headless suite separately on the daily main snapshot.
This includes native inputs and workflow changes. Review-ready PRs still
require a fresh verdict for their test merge. Each daily run can cover
several merged changes together, and intermediate revisions may never run
on Apple Silicon. Keep targeted local Mac checks for affected behavior and
any explicit pre-merge requirement in an active plan.

The legacy profiles' receipts and full local aggregate evidence retain their original
meanings when explicitly used. Installed-artifact evidence stays separate from
source CI. Use the matrix above to select CI and local evidence for gate changes.

Before an expensive run, state its command/purpose, what relevant inputs changed
since the previous pass, and why it is needed now, including any approved-plan
requirement. Preflight the pinned toolchain and required resources before starting.
The explanation is not a new permission gate; existing approval boundaries remain.

Run review and validation concurrently only against a stable snapshot with
isolated resources. Stronger models cannot replace real database, crash/restart,
browser, network, or supported-OS evidence. Report untested platforms honestly.

### Mac Capacity And Release Checks

If the only outstanding work is a queued Apple Silicon runner, finish reporting
the other checks and stop polling. Include the PR head, tested merge, run link
and attempt. Report required Mac coverage as pending. A cancellation without
an assigned runner or any steps can mean a capacity failure. Check the Actions
annotations. Leave the [single guarded retry](../../.github/workflows/retry-macos.yml)
to the workflow for the latest daily Mac qualification.
Tag and manual runs are excluded. Do not manually requeue jobs, dispatch comparisons, or push
commits to obtain another runner. If a build or test actually failed, diagnose
that failure. A missing required pass still blocks qualification.
Routine PR merges do not wait for the daily run. The separate Mac report
identifies unassigned capacity, a failed job or unverified evidence.

Before publishing a release, verify the successful `native-qualification` job
from a tag push or manual run on the exact release commit. Record the SHA
and run link. Follow the [release procedure](../current/LOCAL_MIGRATION_CONTRACT_BASELINE.md#mac-capacity-and-releases)
alongside the existing artifact and manual checks.

## Adjusting The Tradeoff

For faster delivery, narrow scope, remove duplicate work and overlap independent
checks where safe. For more assurance, identify failure modes early and test
them directly, for example by exercising recovery on the target platform.
Compare approaches on the same base with the same acceptance checks. Track
elapsed time, human effort, rework, accepted findings, coverage, regressions
and usage where available.

## Reusable Task Brief

For routine work, state the outcome and how to verify it. For larger tasks, use
the relevant items below in the existing task or plan.

- Define the scope, non-goals, risks, base revision and supported state.
- Identify the writer, reviewers, delegated roles and agent settings.
- List required references, contracts, owned paths, dependencies and any shared
  resources. Agree how independent changes will be integrated.
- Set testable checkpoints, review scope and the evidence needed for iteration,
  trial delivery and final qualification. Record any agreed milestone.
- Track outstanding decisions, approvals, findings and checks. Explain which
  results carry forward after a correction and which must be renewed.
