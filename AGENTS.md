# Context Router

Use the Node and pnpm versions pinned in `package.json`. Verify with `pnpm check:toolchain`.
Root `pnpm dev` starts the hosted backend and web dev servers. The installed Mac app runs separately.
PostgreSQL integration, end-to-end and eval runs truncate tables. Use an
[isolated test database](docs/useful/HOSTED_DEVELOPMENT.md#testing).

## Scope and safety

- Preserve the user's work, running app and personal state. Use isolated synthetic fixtures.
- For synthetic Mac tests that stage apps, runtimes or dependencies, including one-off
  checks, follow [synthetic test retention](docs/useful/INSTALLED_MAC_APP.md#synthetic-test-retention).
  Use a documented runner. If none supports a one-off check, keep the entire run
  directory for separate review. Set `CR_KEEP_TEST_ARTIFACTS=1` before launch for
  qualification, named evidence, manual review or replay. Preserve failed or uncertain
  runs. Only the runner may remove its verified disposable copies after a routine
  test passes, shutdown is confirmed and evidence is saved.
- Get explicit, bounded approval before using personal data, sending app data off-device,
  running live models, downloading models, changing installed assistants or personal client
  settings, or resetting app or user state. Routine client code edits and resets of verified
  disposable test databases need no separate approval under this rule.
- Follow the [pilot reset policy](docs/plans/active/colleague-pilot/README.md#pilot-reset-policy).
  Preserve source documents and compatible weights. Never bypass ownership checks
  or delete journals to force recovery.
- The numbered migration is closed. Closure does not authorize removing supported
  surfaces (including hosted and reference paths) or their regression coverage.
- Keep one writer per checkout. Isolate parallel worktrees and resources. Prefer one cohesive PR.
- A brief or backlog entry alone does not authorize implementation. Never merge or publish automatically.

## Read what the task needs

- For orientation, use [README](README.md) or `./print-repo-structure.sh --depth 2` as needed.
- For planning or priorities, consult the [portfolio](docs/plans/README.md).
- If a brief covers the task, read its current status, relevant sections and required
  references. Honor outstanding gates. Skip history unless relevant or required.
- For local app or pilot work, read [current state](docs/IMPORTANT/CURRENT_STATE.md),
  [local application](docs/current/LOCAL_APPLICATION.md) and the relevant runbook.
- Before changing or removing a route, GraphQL field, MCP tool or other supported
  interface, follow [interface evolution](docs/useful/INTERFACE_EVOLUTION.md).
- For hosted production fixes, branch from and target
  [`hosted-v1-maintenance`](docs/useful/HOSTED_DEVELOPMENT.md#branch-and-deployment-ownership).
- For HCP planning, mapping or conformance, read the [integration reference](docs/useful/HCP_INTEGRATION.md)
  and relevant pinned spec sections. Keep app evidence here and protocol proposals and reusable
  guidance in `hcp-spec`. Planned alignment does not establish conformance.
- For documentation edits, follow the [docs guide](docs/README.md).
- For model selection or substantive delegation, use the [agent workflow](docs/useful/AGENT_WORKFLOW.md#model-selection-and-delegation).
  Give each agent the relevant limits.

## Changes and verification

- Get **independent review** for any sensitive change or substantive local app or pilot work.
  Review the plan before implementation and the full diff before handoff. Sensitive areas
  include identity, credentials, authorization, persisted data, recovery, trust boundaries
  and CI requirements. Honor plan-specific reviews. If a required reviewer is unavailable,
  report the review as pending and stop at that gate.
- For **backend behavior**, write or update tests first. Reproduce bugs with a failing
  regression test. Change existing expectations only when requirements change.
  Run affected tests after each change and report results and pending checks at each checkpoint.
- Work in small, testable checkpoints. Run focused checks for changed behavior and affected consumers.
  Include integration, browser, native, persistence or recovery tests as risk requires.
- For **docs**, check links and whitespace. Run tests and checkers that read changed files.
  Find them with `rg` by old and new paths, filename and distinctive text.
- The [validation policy](docs/useful/AGENT_WORKFLOW.md#validation-and-context-discipline)
  governs every change. The checks above cover routine iteration. Read and apply the
  relevant sections and matrix rows when any of these conditions apply.
  - The work is sensitive, the impact is unclear or a plan requires it.
  - Changes affect CI, gates, dependencies, toolchains, packaging, native code,
    filesystem or process behavior, persistence or composition.
  - You're planning a costly run, delivering a build or qualifying a final PR.
- Batch related corrections. Explain costly runs first. Run `pnpm migration:gate` only for
  a named evidence gap or current scoped requirement.
- Never weaken tests or CI to hide failures. Removing or demoting CI checks requires
  explicit task scope, rationale, focused tests and independent review.
- Routine PRs and pushes to `main` skip native Mac CI by design. Judge them by
  their own Product CI results. Keep targeted local checks and any pre-merge
  platform checks required by a plan.
- [Mac qualification](docs/useful/AGENT_WORKFLOW.md#mac-capacity-and-release-checks)
  runs only on tag pushes or manual dispatch. Require a pass on the exact release
  commit before publication. If GitHub cannot assign a Mac, finish other checks
  and report pending qualification with the SHA, run link and attempt. There is
  no automatic retry. Do not poll, requeue or push empty commits for capacity.
  Investigate actual build and test failures.
- For final qualification, freeze the candidate and complete required reviews, checks and all
  applicable CI on that revision. Distinguish trial results from final qualification. Report
  outstanding Mac, artifact and manual checks. Source CI alone cannot qualify a delivered app.
