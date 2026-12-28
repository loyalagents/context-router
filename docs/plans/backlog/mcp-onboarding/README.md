# MCP Onboarding Product Follow-Up

**Backlog.** The product owner and pilot coordinator will select any broader
onboarding work. The [source bridge](../../../useful/MCP_LOCAL_SETUP.md#claude-desktop-assisted-source-bridge-trial)
has [bounded real-client evidence](../../active/colleague-pilot/plan.md#actual-claude-acceptance-and-cleanup).
The later [personal rehearsal](../../active/colleague-pilot/assisted-alpha.md#personal-acceptance-and-remaining-actions-2026-11-01)
covered read-only use on a different pair. The pilot owns remaining acceptance.

This is the canonical onboarding brief, prioritized by the
[assisted pilot](../../active/colleague-pilot/README.md). Claude Desktop is a
first-pilot requirement. ChatGPT desktop is wanted next, not a first-pilot blocker.
Broader C/C+ conveniences below are not automatically required for the minimum
slice. This is product work after the completed migration, not another numbered step.

## Starting Point And Future Options

Step 07 provides CLI-managed, independently revocable client instances over
loopback HTTP. Merged Step 08 reuses the dashboard for listing those
instances, explaining effective authority, editing narrowing grants and
revoking access (discussion option B). The permissions editor now adds maximum-policy
and grant editing in one previewed atomic Save. Credential issuance and rotation
remain CLI operations; Step 09 packages that supported manual administration path
without activating full onboarding.

Full onboarding (option C) would add UI creation, rotation and secure one-time
credential delivery with client-specific setup
guidance. This can remove terminal use for Context Router's credential tasks;
it does not automatically eliminate terminal use required by a third-party CLI.

Optional C+ conveniences could add consent-based external-client configuration,
connection diagnostics and assisted reconnect/rotation. Choose these only for
demonstrated needs. Do not promise one-click support across clients without
verifying their supported configuration and credential-handling mechanisms.

## Boundaries To Preserve

- UI is additive to a supported CLI, never its replacement. Both use the same
  backend operations, durable client records and authority rules. CLI-created
  clients appear in UI; UI-created clients remain CLI-manageable. No credential
  migration is required merely because a UI is added.
- Keep per-instance identity and independent revocation. Product labels are not
  authority; narrowing grants cannot exceed credential maximum policy.
- Never send human-file or inference credentials to the browser. Review local
  session authorization, secret display/export, clipboard lifetime, logs,
  rotation ambiguity, failure/recovery and explicit consent before implementation.
- Creating credentials, configuring third-party apps, and starting the
  application/model are separate responsibilities. The installed app owns managed startup,
  installation and explicit replacement; the implemented app retains a documented
  manual MCP setup and does not include an automatic updater.
- No implicit OAuth server, LAN exposure, automatic edits of external app
  configuration, second client registry or general plugin framework.

## First Pilot Slice

Qualify client versions/account modes with current official docs and a real
installed-app test. Retain loopback HTTP and the supported source bridge for clients that need it. Do not build a second backend,
registry or OAuth service as an incidental adapter. No public/LAN exposure or
automatic personal-client edits without reviewed scope and consent.

Prefer a guided dashboard connect/reconnect flow if it is the smallest reliable
experience. Assistance and documented commands remain acceptable for the initial
few Git-capable colleagues; full zero-terminal C+ is not an agreed requirement.
Any bridge needs bounded startup/exit, private credential handling, version/asset
ownership, clear errors and explicit reconnect behavior without replaying writes.
Use the canonical [Claude Desktop acceptance checklist](../../active/colleague-pilot/README.md#claude-desktop-acceptance)
for the minimum pilot slice rather than maintaining a second test list here.

Explain that CR is local while a cloud-backed assistant may send tool results
off-device. ChatGPT qualification must name the actual desktop app/mode/account;
support in Codex does not prove support in ordinary ChatGPT conversations.

## Native demo follow-ups

The [native setup work](https://github.com/loyalagents/context-router/pull/184)
shipped finite helpers and same-envelope model reuse. The product owner can
activate the following [separate proposals](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/native-demo-assistant-setup/plan.md#separate-unactivated-follow-ups)
individually. Check the [current launcher boundaries](../../../useful/INSTALLED_MAC_APP.md#historical-demo-mode)
and later [connection changes](../../active/demo-sidebar-redesign/README.md) first.

- **Deeper supervision** needs a supported foreground and descendant lifetime
  model, independent ownership review and tests for shutdown, owner loss,
  reconnect, leaked descriptors, duplicate profile use and false status.
- **Retained-guard recovery** needs positive lifetime proof and independent
  review. A missing PID, timeout or guess is insufficient. Preserve guards and
  profiles. Never delete or copy them, switch profiles to bypass refusal or
  replay a mutation.
- **Transient `accept()` error** remains an unconfirmed report. Reproduce with
  an owned fixture, capture native readiness and error evidence, then prove safe
  recovery or refusal without relaxing admission.
