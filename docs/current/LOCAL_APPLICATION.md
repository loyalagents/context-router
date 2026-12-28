# Local Application

- Status: foundation and alpha kit implemented; demo setup and bounded personal acceptance passed; colleague compatibility trial awaits owner decisions
- Sources: `apps/desktop/`, backend local composition and storage modules,
  `apps/web/`; [migration closeout](LOCAL_MIGRATION_CLOSEOUT.md)

## Runtime And Data Boundaries

The installed Apple Silicon Mac application owns a native menu/guardian, bundled
Node backend, Next.js dashboard and selected llama.cpp inference process. SQLite
stores application data; a separate private identity root holds a stable human
principal and independent human credential. Browser unlock/session, per-instance
MCP credentials and private inference credentials are distinct authorities.

The dashboard and MCP use the same application services, SQLite store and one
model admission owner. MCP is loopback Streamable HTTP at
`http://127.0.0.1:8787/mcp` in personal mode and 8790 in demo by default; the dashboard uses a current ephemeral loopback address.
GraphQL `/graphql` is exposed only through the selected UI/hosted compositions,
not the MCP-only preview. Local mode has no Auth0 or hosted-model dependency and
no silent cloud fallback. Hosted PostgreSQL/Auth0/Vertex composition remains
available for reference/development; `pnpm dev` still selects that hosted path.

Uploaded raw files are not retained as product records. Extracted proposals,
accepted preferences, definitions and history may contain personal information.
History remains until explicitly cleared; clearing it does not undo mutations.
Local storage is not a promise that an external MCP assistant processes results
on-device. Use narrow per-client grants and explain off-device assistant use.

No product telemetry is authorized. Preserve offline behavior after explicit
asset acquisition; broaden network/telemetry claims only with dependency evidence
and review. A future hosted-provider option needs separate opt-in, never fallback.

The installed envelope keeps data/identity, model assets, private sessions/exports
and ownership metadata separate. See [installed administration](../useful/INSTALLED_MAC_APP.md)
for actual commands; never bypass failed ownership checks or edit managed metadata.
The [pilot reset policy](../plans/active/colleague-pilot/README.md#pilot-reset-policy)
permits only product-owner-designated releases to reset; others preserve state or
refuse incompatibility without modifying it. This is a future delivery policy,
not a new command or a waiver of filesystem/process safety.

## Current User Flows

- Preferences, definitions/schema, profile, grants, history and AI-assisted
  document proposals/search use the existing dashboard. Mutations retain domain
  validation and propose-before-apply behavior; no UI redesign is required.
- The authenticated dashboard shows each MCP client's maximum policy and,
  when available, a summary of effective access across active fields in scope.
  Specific rules can create exceptions. The user can inspect activity, rename
  the instance, edit access or revoke it. History and live attribution show
  current names. Renaming preserves the stable client ID and credentials.
- The [combined permissions editor](../useful/MCP_LOCAL_SETUP.md#shared-dashboard-composition)
  requires a server preview. One Save commits the maximum and grant edits
  together. The editor preserves unrelated concurrent changes and asks the
  user to resolve conflicts. Individual grant changes under **Inspect authority**
  use separate Save and Remove actions without this preview. See the
  [authorization rules](MCP_AUTHORIZATION.md#local-human-permissions-administration).
  Provisioning and rotation use the CLI.
- Claude Code and Codex CLI have
  scoped user-run evidence. Claude Desktop 2.31226.1 Pro ordinary chat passed
  discovery, permitted/denied operations, shared dashboard checks, restart,
  credential independence and over 35 minutes idle with explicit recovery using
  the standalone stdio bridge. The controlled actual-Claude lost-reply follow-up
  also passed: one committed mutation, no replay and one explicit recovery read.
  This qualifies the recorded retained app/bridge/client pair on the measured Mac;
  D carries unchanged-boundary compatibility evidence, not a new live-client run;
  ChatGPT desktop remains unqualified.
  See the [historical pilot evidence](../plans/active/colleague-pilot/plan.md).
  On November 1, unchanged `674750a` with Claude Desktop 4.4212.0 Pro ordinary
  chat passed a separate read-only personal journey: narrow cuisine retrieval,
  filtering of a known saved seat fact, normal Quit/reopen and 37.17-minute
  idle/explicit recovery. See the
  [current acceptance](../plans/active/colleague-pilot/assisted-alpha.md#personal-acceptance-and-remaining-actions-2026-11-01);
  earlier write/revoke/uncertain-mutation evidence does not transfer as a new
  observation on this pair.
- Model download is explicit and verified, about 5.7 GB; compatible assets live
  outside the app bundle for reuse. Menu Restart enables/recovers AI and opens the
  current dashboard with a fresh unlock. Browser close leaves the app running;
  Quit drains owned processes. There is no automatic updater or login service.
- Manual developer compositions and matching-pair backup/restore remain
  documented in [identity](../useful/LOCAL_IDENTITY_ADMIN.md),
  [model](../useful/LOCAL_MODEL.md) and [UI](../useful/LOCAL_UI.md) runbooks.

## Installed Historical Demo

The CR menu enters/reopens a separate persistent demo store, returns to personal,
and resets demo through a new store/identity. The current source sample has 192
active memories from 201 records: a historical 2024–2025 snapshot plus the
[fictional I-9 supplement](../../examples/demo-10-2026/README.md#richards-fictional-i-9-demo-details).
Older installed bundles retain their original seed until updated.
Reopen preserves presenter edits and grants;
reset imports the bundled sample with new import history and fresh A/B/C credentials,
retaining old stores and stable isolated provider profiles. Demo reuses verified
installed model weights with a fresh owned inference session. Missing or invalid
weights keep the no-model path; demo downloads remain disabled. Assets are retained.

The original demo shared personal-mode navigation. Current source uses a
**Synthetic demo** sidebar with Context, Connections and Activity. The
optional walkthrough is on Connections. **Demo setup…** offers native Sign in/Open,
qualified executable selection and exact reviewed Desktop apply, with packaged
Terminal commands as a secondary fallback. Codex (A) starts with write access.
Claude Code (B) and Desktop (C) start as readers with health and finance
restrictions. Check the current rules in Connections. The user starts provider
sessions explicitly. The menu owns only bounded inspect, prepare and apply
helpers. External assistants remain independent. See the
[installed helper workflow](../useful/INSTALLED_MAC_APP.md#historical-demo-mode).
In builds containing the later Connections changes, Claude Code and Codex
can open independent chats for a chosen project. Access review selects the
specific assistant. Activity can show session permission changes alongside
requests. See [trial coverage and outstanding checks](../plans/active/demo-sidebar-redesign/README.md).
Manual source UI does not advertise native menu controls.

For [PR #183](https://github.com/loyalagents/context-router/pull/183), the user
confirmed Codex, Claude Code and Desktop connectivity, permission restrictions,
Quit/reopen persistence, reset and return to personal mode. On October 29
the user also confirmed full demo setup on the delivered `674750a` app, including
Claude Code 2.1.299, Claude Desktop and Codex connections. See the
[current acceptance record](../plans/active/colleague-pilot/assisted-alpha.md#current-delivery-and-demo-acceptance-2026-10-29).
That confirmation does not enumerate a new local-model, permission-denial,
idle/restart or reset matrix, or qualify personal-mode onboarding/distribution.

## Qualification And Known Limits

Do not turn merged code or automated checks into a broader support/release claim.

**MCP permissions.** [PR #187](https://github.com/loyalagents/context-router/pull/187)
merged as `b6664e0d`. The PR records the final results after the
[integration checkpoint](https://github.com/loyalagents/context-router/blob/1550579395806a810950846280847a1da8e2c794/docs/plans/active/mcp-client-permissions/README.md#subsequent-main-integration-native-demo-and-local-search).
Source `1550579` passed the local gate and CI. A fresh sealed Mac package
from that revision passed installed smoke, demo and all five offline assistant
setup phases with synthetic state. Native UI and Terminal interaction, provider login,
live inference and human client acceptance need separate evidence for the
build in use. See the [pilot record](../plans/active/colleague-pilot/README.md)
for later observations and open decisions.

| Area | Current evidence or limitation |
| --- | --- |
| Installed platform | Measured MacBookPro18,2, M1 Max, 64 GiB, macOS 15.1.1 (24B91). Other Apple Silicon configurations need compatibility evidence; Windows/Linux installers are not qualified. |
| Distribution | Integrated `674750a` app/kit passed package/archive/full-byte verification, automated artifact checks and the bounded personal journey on the user's Mac. This does not establish a fresh download/quarantine route or another Mac. No Developer ID, notarization or publisher authentication; colleague acquisition/approval remains open. See [current acceptance and actions](../plans/active/colleague-pilot/assisted-alpha.md#personal-acceptance-and-remaining-actions-2026-11-01); [D's observations](../plans/active/colleague-pilot/plan.md#d-results-and-review-follow-up-2026-10-12) remain historical. |
| Model | Pinned llama.cpp b11146 and Qwen3.5-9B Q4_K_M. One active operation, no queue. Text and qualified PDF text subset; no image/OCR support. See the exact configuration in the model runbook. |
| Quality exception E | Known personal-email omission in the frozen adversarial extraction fixture; 18/21 recall (85.71%). The original quality scorer verdict remains FAILED. Not permission for wrong-person facts or other quality failures. |
| Recovery exception H | A repeat production cancellation failed the five-second settlement requirement and latched AI unavailable. Later recovery observations do not erase that failure. Whole-generation owned-process shutdown and fresh inference credentials are required; retain data and compatible weights. |
| Lifecycle | Normal restart/Quit and scoped sleep/wake observations exist. Candidate 14 fixes sleep consuming the shutdown budget; real sleep during shutdown, forced owner loss and cross-boot recovery remain unqualified. Fail closed on uncertain ownership. |
| MCP | Credentials remain until revoked/rotated; sessions expire after 30 minutes idle and have bounded IDs/capacity. The November 1 `674750a`/Desktop 4.4212.0 read-only exercise observed expiry after 37.17 minutes, no automatic replay, then one separate explicit recovery read. This is a bounded observation, not general replay proof. Never repeat an uncertain mutation before inspecting state/history. The earlier controlled lost-reply check passed on retained B and its bridge; writes/revoke/rotate/uncertain mutations were not retested on the current pair. |
| Upload/UI findings | Stale post-apply display was addressed in merged [PR #173](https://github.com/loyalagents/context-router/pull/173); D's packaged UI evidence and C's earlier failures retain their scope. [PR #195](https://github.com/loyalagents/context-router/pull/195) adds installed-app AI setup/recovery guidance. [PR #198](https://github.com/loyalagents/context-router/pull/198) added native guidance on model location and executable versions. Installed acceptance is tracked in [UI usability](../plans/backlog/ui-usability/README.md). November 1 synthetic extraction/review/save and a preview-only labeled mixed-person spot-check passed. Rejected PDF and remaining attribution disposition stay separate: neither that spot-check nor the merged bounded [PR #177](https://github.com/loyalagents/context-router/pull/177) correction diagnoses the unavailable original incident or broader cases. |
| Replacement/storage | `674750a` passed 15 installed, 4 prior-artifact replacement and 11 synthetic demo phases, including isolated persistence/authority checks. November 1 local extraction reused the verified model in the selected default root without downloading; normal Quit/reopen retained facts and access. Same-envelope model reuse remains the contract; weights in an older trial envelope are not automatically used by the default installation. Earlier transition evidence retains its scope; complete colleague disk budgets remain open. See [current acceptance](../plans/active/colleague-pilot/assisted-alpha.md#personal-acceptance-and-remaining-actions-2026-11-01). |

Exact receipts and negative evidence remain in the
[evidence index](../evidence/local-migration/README.md). Candidate 13 live-model
observations do not qualify changed Candidate 14 lifecycle inputs. Signing,
complete original human acceptance, all hardware, and whole-system zero egress
were not established by migration completion.

## Where Work Goes Now

Use the [portfolio](../plans/README.md): assisted colleagues first, stabilization
in risk-appropriate slices, wanted future capabilities kept separately. Public
contracts, compatibility windows and executable gate modes still apply; consult
[interface evolution](../useful/INTERFACE_EVOLUTION.md) before changing them.
