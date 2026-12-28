# Demo connections and Activity

**Source merged. Human rehearsal remains open.** The demo owner decides
whether to select a build and schedule a rehearsal. No new setup, account
access or live trial is authorized here. Use the [installed demo runbook](../../../useful/INSTALLED_MAC_APP.md#historical-demo-mode)
for operation and [current app behavior](../../../current/LOCAL_APPLICATION.md#installed-historical-demo)
for the distinction between demo and personal mode.

## What still needs a person

Record the chosen build, client versions and scope. Keep signing and
distribution acceptance separate.

- **Native setup (#198).** On each launch path check the menu, tooltip,
  alert focus, selectable paths and model root. Check version refusal,
  then select a qualified executable in a hidden folder and confirm the
  connection. [October setup](../../backlog/ui-usability/README.md#shipped-work-and-evidence-limits)
  predates these changes.
- **Claude Code (#213).** Restart into the selected build. Open two fresh
  chats, read context, run a command under normal permissions, exit one chat
  and check the other and Activity. Native picker and alert behavior, sign-in
  and sleep/wake remain open.
- **Activity (#215).** Change permissions in the dashboard. Use a fresh Claude
  chat and verify the change and resulting requests in Activity.
- **Codex (#216).** Check project selection, Terminal handoff, actual sign-in,
  interruption with Ctrl-C during login and independent coding conversations.
- [Sensitive access and call details](../demo-health-access/README.md) have
  their own deferral. [Supervision and retained guards](../../backlog/mcp-onboarding/README.md#native-demo-follow-ups)
  remain backlog. Do not clear uncertain ownership evidence.

## Recorded evidence

| Merged change | PR head and successful runs |
| --- | --- |
| [Sidebar and Claude Code #213](https://github.com/loyalagents/context-router/pull/213) | `d419790d` · [CI](https://github.com/loyalagents/context-router/actions/runs/45081556310) and [gate](https://github.com/loyalagents/context-router/actions/runs/45081556251) |
| [Session Activity #215](https://github.com/loyalagents/context-router/pull/215) | `2a44b938` · [CI](https://github.com/loyalagents/context-router/actions/runs/45092360872) and [gate](https://github.com/loyalagents/context-router/actions/runs/45092360865) |
| [Combined connections and Codex #216](https://github.com/loyalagents/context-router/pull/216) | `45cd6ce9` · [CI](https://github.com/loyalagents/context-router/actions/runs/45237358803) and [gate](https://github.com/loyalagents/context-router/actions/runs/45237358738) |

The owner confirmed overlapping Claude Code reads, independent exit and
Activity on `f47c9620` before later permission changes. The #215 focus and
Save test failed twice during seed setup before passing. The cause remains
unknown. A #216 UI timeout also remains unexplained despite later green CI.

The combined package from `e861b91a` passed browser, MCP and native checks
including Save to Activity, reload, assistant-specific drawers and overlapping
offline coding sessions. Later CI diagnostics did not rebuild that package.
Earlier trials retain their own source bindings. See the [Activity record](activity-session.md),
[original sidebar trials](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/demo-sidebar-redesign/README.md)
and [combined trial and corrections](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/demo-codex-launch/README.md#combined-activity-and-connection-demo-delivery).
