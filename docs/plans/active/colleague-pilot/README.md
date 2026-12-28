# Assisted colleague pilot

**First priority · awaiting owner decisions.** The product owner holds
delivery and invitation authority. The assisted kit at `674750a` includes
#194 and #195. Automated artifact checks, demo setup and the bounded
November 1 personal rehearsal passed on the measured M1 Max, 64 GiB,
macOS 15.1.1. The [current acceptance record](assisted-alpha.md#personal-acceptance-and-remaining-actions-2026-11-01)
identifies which client and build each observation covers.

## Next decision

1. Pilot and attribution owners must resolve the [rejected PDF and original
   attribution report](../../backlog/stabilization/README.md) or explicitly
   accept a narrower trial exception.
2. The product owner must choose a participant and helper and approve the
   exact artifact, scope and trusted delivery route for one synthetic-text,
   read-only compatibility trial. No invitation or distribution is authorized.

Use the [operator procedure](../../../../scripts/local-migration/installation/ASSISTED_ALPHA_OPERATOR.md)
and [reset policy](#pilot-reset-policy) for any approved trial. Own-document
use, another Mac and wider distribution require separate decisions.
[Historical trials](plan.md) retain earlier build-specific results, including
the incomplete downloaded-menu cleanup and Ready/dashboard checks.
See [support limits](../../../current/LOCAL_APPLICATION.md#qualification-and-known-limits)
for remaining recovery, acquisition, disk and model issues.

## Outcome And Agreed Choices

Colleagues can obtain an identifiable app, upload their own documents, inspect
and approve suggestions, use saved preferences from **Claude Desktop**, and
return useful feedback without fighting setup or accumulating large downloads.
Assistance is acceptable; an installer framework or public launch is not required.
GitHub access helps distribution and feedback, but does not by itself solve
signing, Gatekeeper, artifact trust, account entitlement or app compatibility.

Claude Desktop integration is required for the first pilot. Claude Code is a
valuable regression client, not a substitute. ChatGPT desktop support is wanted
next but does not block the first Claude-capable cohort. Qualify the exact app,
version, account/tier, mode and data path; do not equate a Codex connection with
ordinary ChatGPT conversation support. Do not promise either desktop app works
until a real supported-client test demonstrates it.

Keep CR's managed local model as the default. Data sent as MCP tool results to
Claude/ChatGPT may be processed by their hosted models. Clearly distinguish CR's
local storage/inference from the assistant's processing and retention. The user
chooses appropriate documents and grants; never promise end-to-end offline use
of a cloud-backed assistant.

## Pilot Reset Policy

The product owner must explicitly designate each reset release in its release
handoff before distribution; an agent must not infer designation from "pilot" or
a version number. Other releases must preserve existing state on replacement or
refuse incompatible state without modifying it; never silently reset it. This
does not require supporting arbitrary backwards migrations or cross-version restores.
Decide and record whether the first pilot release is a reset release at activation.

Early designated pilot releases may intentionally reset all **CR-managed user
state**. Backwards data migration and cross-version restore are not requirements
for those releases. Warn before installation/reset, obtain confirmation before
destruction, state which data/history/credentials are lost, and explain client
reprovisioning/reconnect. Never delete original source documents or unrelated
files. Preserve and reuse compatible verified model weights unless the user
explicitly chooses to remove them. This policy is not an implemented reset
command and does not authorize deleting uncertain ownership metadata.
Preserve the persisted security floor and process-ownership checks; resetting
user data must not lower rollback protection or recreate the entire envelope.
The reviewed reset plan must explicitly disposition backups, pending stores and
credential export files, including the authority they could restore or expose.

## Requirements for broader delivery

These are internal checkpoints, not a required PR count. Prefer one cohesive PR
for a bounded outcome; split only when each merge is independently useful and
keeps a supported runtime. Do not create separate planning or closeout PRs.

1. **Pin the cohort and acceptance contract.** Record target Mac/RAM/macOS,
   exact clients and account constraints, download source, supported inputs,
   data/privacy warning and reset policy. Assess the
   [known limits](../../../current/LOCAL_APPLICATION.md#qualification-and-known-limits).
   Treat new hardware as compatibility testing until measured. Review the plan
   across implementation, packaging/trust, persistence/recovery and client security.
2. **Verify Claude Desktop on the selected pair.** Retain the
   [source bridge](../../../useful/MCP_LOCAL_SETUP.md#claude-desktop-assisted-source-bridge-trial)
   and loopback HTTP. Check current first-party guidance and the actual client
   against the [checklist](#claude-desktop-acceptance). Broader
   [onboarding](../../backlog/mcp-onboarding/README.md) remains backlog.
   Preserve CLI coverage. Do not add a second backend, public or LAN listeners,
   OAuth infrastructure or automatic third-party configuration edits without
   separate trust review and explicit consent.
3. **Make install/replacement/reset tolerable.** Identify source/artifact/checksum
   and publisher trust; qualify the actual download/quarantine/launch route on the
   measured Mac and record prior security decisions that limit first-launch evidence.
   Decide signing/notarization or another supported
   assisted path before inviting users. A pinned-source build with the existing
   packager is an assisted fallback candidate, not a qualified route; assess its
   exact toolchain prerequisites, trust/launch behavior and colleague effort.
   Disabling Gatekeeper/stripping quarantine is not acceptance evidence.
   Measure old-to-new app replacement and peak/retained
   disk usage, including model reuse, partial downloads, previous app archives,
   logs and backups. Name safe cleanup ownership/retention and any explicit reset.
   A same-candidate fixture replacement is not real version A-to-B evidence.
4. **Resolve pilot-blocking stabilization, then invite a small cohort.** Triage
   [stabilization](../../backlog/stabilization/README.md) against the agreed journey.
   Independent bounded fixes may use worktrees; process ownership, resets, shared
   credentials and packaging need an integration owner. Do not require every
   cosmetic backlog item before testing. Finish a supported end-to-end rehearsal,
   freeze a candidate, complete applicable final qualification, then obtain human
   approval to share the artifact. Publication is not authorized by this brief.
5. **Use feedback to choose the next slice.** Expand ChatGPT desktop support or
   other capabilities from evidence, not as an automatic expansion of checkpoint 2.

## Minimum Pilot Rehearsal

This checklist covers the broader own-document pilot. The proposed synthetic
read-only trial cannot establish these wider results or authorize writes.

- Exact artifact and supported Mac: obtain/open, unlock, download with consent,
  cancel/fail safely, restart with retained weights, show non-AI behavior without
  a model. Confirm actual disk use and a documented uninstall/reset boundary.
- Upload representative supported text/PDF inputs, handle rejected formats
  honestly, review proposals before apply, show the applied values without a
  misleading stale display. Investigate possible wrong-person attribution as a
  separate correctness/privacy issue; the accepted email omission is not a waiver.
- Complete the [Claude Desktop acceptance](#claude-desktop-acceptance) below.
- Ordinary Quit/reopen and explicit restart preserve state. Exercise occupied
  port, duplicate launch and interrupted startup; classify sleep/owner-loss/reboot
  honestly. Provide a supported safe recovery or explicitly supported reset path
  for expected pilot failures before relying on resets as the escape hatch.
  Never tell colleagues to delete journals or force-kill an unidentified process.
- Confirm credentials/unlock codes/private documents do not enter diagnostics,
  shared screenshots, GitHub issues or committed fixtures. Collect app revision,
  hardware/OS/client versions, attempted action, expected/observed result and
  sanitized diagnostics; ask separately before accessing a colleague's data.

Use deterministic synthetic fixtures for automated tests; the human pilot is
explicitly for colleagues' own data. Repository work itself does not authorize
agents to upload private files, download weights, spend provider credits, configure
personal clients or reset personal state. Request bounded approvals when needed.

### Claude Desktop Acceptance

This is the canonical minimum client checklist; the onboarding brief links here.
On the exact supported client/version/account mode and installed artifact, verify:

- Tool discovery, reads, explicitly permitted writes and denied writes.
- Independent revoke/rotate and reconnect, with shared app state visible correctly.
- More than 35 minutes idle, app/client restart, stale sessions and uncertain
  mutation outcomes. Never automatically replay ambiguous writes; a transport
  connection is not durable authority.

## Execution And Handoff

Follow the [model selection and delegation guidance](../../../useful/AGENT_WORKFLOW.md#model-selection-and-delegation).
This pilot specifically prefers Astra Ultra for coordination, Extra High for
trust, persistence, client boundaries and sensitive writing or review, and
High for routine inventory, docs and bounded fixes. Match independent reviewers
to the risks and repeat review as findings warrant.

Work in a new `codex/` branch in the existing main checkout unless the user
requests otherwise. Read-only investigation can run in parallel; worktree writers
need distinct approved scopes/resources. Keep the user able to try the integrated
app without shared test ports, state or build artifacts being overwritten.

Preserve backend tests first. During correction, run targeted affected checks and
batch fixes. Label trial builds with exact inputs and **Targeted checks passed;
final validation pending.** Agree when human iteration ends; then freeze and run
the full applicable local gate, installed-artifact qualification, independent
complete-diff review and exact-head CI. Do not weaken or skip existing CI gates.
No automatic merging, releases, resets or broad recovery operations.

The user selected the assisted unsigned-publisher route, the standalone bridge
with separately pinned Node, and qualification on the measured Mac. The agreed
milestone includes seal repair, compatible replacement, downloaded launch and
required final validation. The [current checkpoint](assisted-alpha.md#personal-acceptance-and-remaining-actions-2026-11-01)
records the integrated kit, demo confirmation and bounded personal acceptance. The
[historical D results](plan.md#d-results-and-review-follow-up-2026-10-12)
retain D's scoped acceptance and remaining manual limits; the
[dated freeze checkpoint](plan.md#integrated-candidate-freeze-2026-10-12) preserves
the earlier pending state. Subsequent immutable receipts remain in
[PR #174](https://github.com/loyalagents/context-router/pull/174). Cohort invitation,
trusted acquisition, complete disk accounting and supported recovery limits remain
separate dependencies. Wrong-person attribution has a separately activated owner;
neither that implementation nor a reset is part of this milestone.
