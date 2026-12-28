# Stabilization Backlog

- Status: triage candidates, not implementation authorization
- Owner: pilot coordinator assigns bounded task owners at activation

Prioritize blocked tasks, misleading results, private-data exposure and unsafe
recovery before inviting colleagues. A real-data pilot may accept scoped limits;
it must not discover avoidable silent corruption or require unsafe repair.
Track each fix once here or in its linked canonical brief. Mark **pilot blocker**
and **worktree eligible** independently after investigation.

| Candidate | First evidence and likely boundary | Parallelism caution |
| --- | --- | --- |
| Rejected PDF | Reproduce with consent or a minimal synthetic equivalent; distinguish supported-subset rejection from parser defects | No private document committed or uploaded externally |
| Wrong-person attribution | [PR #177](https://github.com/loyalagents/context-router/pull/177) merged the bounded synthetic correction. The [original incident and coverage gaps](attribution.md) still need pilot and attribution owner disposition before invitation. | Coordinate parser and model work. No private inputs or live runs without explicit scope. |
| Recovery from interrupted startup/owner loss/reboot | Review fail-closed lifecycle and a supported recovery or explicitly consented pilot reset; never clear journals as a shortcut | Sensitive native/storage ownership work, serialize with packaging/reset changes |
| Version replacement and disk budget | Measure real A-to-B change, retained weights, partial downloads, archives, backups and logs; safe bounded cleanup | Pilot release task, not independent changes to downloader/store ownership |
| Redacted feedback and actionable errors | App/version/OS/client identification, clear unsupported/busy/disconnected states, no tokens or document content in logs | Often a bounded worktree slice after logging contract is agreed |
| History and AI status | [UI usability](../ui-usability/README.md) retains the detailed backlog | Visual slices may be independent; authority/restart logic is not merely visual |
| Deterministic regression coverage | Tests for an identified defect or untested supported flow, not unrelated hardening | Separate fixtures/ports/build outputs; backend behavior remains tests first |
| Agent time and token overhead | [Efficiency note](agent-efficiency.md): bounded overview and reading/workflow clarifications implemented; broader experiments deferred | Coordinate script/docs changes with other AGENTS.md/workflow editors |

Not every candidate is an established defect or an automatic pilot blocker.
Record reproduction, consequence, intended fix, acceptance and owner before
implementing. For model changes, preserve frozen negative evidence and evaluate
the affected quality/cancellation contract rather than silently lowering thresholds.

Parallel worktree tasks need exact path/contract ownership and one main-checkout
integrator. Shared schemas, lockfiles, native guardian, credential code, generated
files and gate configuration are serialized. Use the
[validation policy](../../../useful/AGENT_WORKFLOW.md#validation-and-context-discipline):
focused checks during correction, then required qualification on a frozen candidate.
