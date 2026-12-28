# Agent workflow efficiency

- Status: workflow clarifications implemented; CI execution consolidated in the current Product CI policy
- Owner: the product owner selects the next implementation slice
- Updated: 2026-12-27
- Policy: [agent workflow](../../../useful/AGENT_WORKFLOW.md)

Reduce repeated orientation and invalidated qualification while preserving
required tests, independent review and personal-state protections. Start with
small changes whose immediate effect can be measured; no new telemetry service,
mandatory startup document or broad workflow rewrite.

The [structure script](../../../../print-repo-structure.sh) uses one Bash renderer
with a default depth of four and an explicit `--depth N` option (1–64).
It skips excluded entries before descent, preserves directory hierarchy, does
not follow symlinks, and reports traversal failures. Output does not depend on
`tree` availability. For optional orientation, `./print-repo-structure.sh --depth 2`
shows the top levels of the checkout.

[AGENTS.md](../../../../AGENTS.md#read-what-the-task-needs) routes reading by task.
Claude Code imports it through [CLAUDE.md](../../../../CLAUDE.md). The
[routine checks](../../../../AGENTS.md#changes-and-verification) also identify
when to consult the detailed validation policy. The policy governs every change.
Use the current status and relevant sections of a brief, preserving all required
reading and outstanding gates.

## Evidence and limits

Repository observations at `071b329`:

- Original structure script: `tree` limits depth
  to four; fallback `find` has no depth bound and filters excluded paths rather
  than pruning traversal. The observed fallback output was about 3,200 lines.
- The [demo plan](https://github.com/loyalagents/context-router/blob/071b329731103ef3be5113ff79faf12b856aa68e/docs/plans/active/in-app-demo-mode/plan.md) was 1,199 lines / about
  90 KB, mixing current design with successive correction and acceptance rounds.

Recent chat observations: “Set up native demo assistant” used six subagents;
[PR #184 qualification](https://github.com/loyalagents/context-router/actions/runs/38685217694)
recorded source at 19m01s and packaging at 15m40s, overlapping. Broad checks also
started on a candidate with a known review finding before its correction.
“Explore MCP client identification” spent about 72 minutes on main integration,
conflicts, a browser-test correction and renewed qualification; limited disk
headroom serialized local work. These are examples, not a time breakdown or
proof that the checks were unnecessary: review/testing found real defects.

No complete per-agent usage totals or causal speedup measurements are available.
Local test duration is not model-generation time. Repeated reading, reasoning,
tool output and coordination can consume tokens; overlap must not be counted
twice when measuring elapsed time.

## Verification and output size

Run `node --test scripts/print-repo-structure.test.mjs`. The seven fixture tests
cover depth, hierarchy, exclusions, spaces, symlinks, argument validation and
unreadable directories. PATH fixtures prove identical output with `tree` absent,
present, or failing; the renderer never invokes it. CI runs this suite alongside
the existing documentation-validator tests. Local execution used macOS Bash 3.2;
Linux execution remains for CI.

Measured on 2026-10-15 against the same file inventory (`071b329` plus this change):

| Renderer | Lines | Bytes |
| --- | ---: | ---: |
| Original fallback from `071b329` | 3,230 | 138,020 |
| New renderer, empty PATH directory | 727 | 23,968 |
| New renderer, failing `tree` stub on PATH | 727 | 23,968 |

The old `tree` path was unavailable and is unmeasured. The new outputs are
byte-identical; the stub is never called. The original fallback count includes
the added test file, explaining the difference from the earlier observation.
Output bytes fell about 83%; billed-token and elapsed-task savings remain unproved.

## CI execution follow-up

[Packaging #175](https://github.com/loyalagents/context-router/pull/175),
[split checks #179](https://github.com/loyalagents/context-router/pull/179) and
[focused commands #192](https://github.com/loyalagents/context-router/pull/192)
merged. The [earlier implementation plan](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/packaging-efficiency/README.md)
records historical measurements and review decisions. The unexplained browser
shutdown failure from #179 remains a reliability limit. An unchanged rerun
passed. The timing comparison in #192 cannot establish a guaranteed speedup.
The product owner selects any further investigation.

The earlier maintained-document exception has been superseded by the reviewed
[Product CI policy](../../../current/LOCAL_MIGRATION_CONTRACT_BASELINE.md#ci-qualification-profiles).
Main no longer duplicates standard backend/browser/tool checks and the sequential
migration source/UI profiles. Fixed affected jobs, scoped source restart and
PR-only supersession cancellation replace that arrangement; maintenance-branch
checks and the full local command remain available. Structural maintained-prose
changes now use actual document consumers without application builds.

Historical measurements above remain scoped evidence, not estimates of the new
workflow. The CI-streamlining PR records the final candidate's measured elapsed
and summed job durations, review dispositions and limits. The ongoing
[validation matrix](../../../useful/AGENT_WORKFLOW.md#default-and-exceptions)
selects focused local evidence and all applicable exact-candidate CI.

| Option | Hypothesized benefit | Boundary or cost |
| --- | --- | --- |
| Use a short current-state entry point in an existing plan | Less repeated orientation on long-running tasks | Defer substantial plan compaction until closure or an approved owner-led change. Preserve required reading, live obligations, links and evidence. |
| Use one planning/implementation owner and risk-specific independent reviews | Fewer handoffs and repeated investigations | Existing plan/final-review obligations remain; no blanket reviewer cap or automatic setting downgrade |

## Lightweight follow-up

When the product owner designates a comparison task, its coordinator adds a short
summary to the existing handoff using the workflow's
[comparison measures](../../../useful/AGENT_WORKFLOW.md#adjusting-the-tradeoff).
Identify overlap, human pauses and concrete rerun reasons; report usage only when
available. Do not create a report per fix or infer tokens from minutes. Keep this
note current rather than appending a transcript. Agent count alone does not show
waste, and resource pressure can justify serial checks. Use the existing guidance
for effort selection and qualification; defer broader experiments until measured.
