# Current state

The [assisted colleague pilot](../plans/active/colleague-pilot/README.md)
is the first priority. The [work portfolio](../plans/README.md) routes other
work. The [numbered migration](../current/LOCAL_MIGRATION_CLOSEOUT.md) is closed.

## What has been verified

The assisted kit at `674750a` passed automated artifact checks on the measured
M1 Max, 64 GiB, macOS 15.1.1. The October 29 demo connections and November 1
personal rehearsal covered different journeys. The latter included synthetic
document review and save, narrow Claude Desktop reads, Quit/reopen and
explicit recovery after idle expiry. See the [acceptance record](../plans/active/colleague-pilot/assisted-alpha.md#personal-acceptance-and-remaining-actions-2026-11-01)
for evidence and the decisions required before a helper-led read-only trial.

The app lacks Developer ID signing and notarization. Launch after download,
another Mac, complete disk budgets, forced loss and cross-boot recovery
remain open. Keep model exceptions E and H and the original PDF and attribution
issues visible. [Support and limits](../current/LOCAL_APPLICATION.md#qualification-and-known-limits)
distinguish later source changes from tested builds.

## Before operating the app

- Use the [installed Mac runbook](../useful/INSTALLED_MAC_APP.md). The native
  menu manages a local SQLite app, dashboard and selected model. The loopback
  MCP server uses `/mcp`. The UI also exposes `/graphql`. Root `pnpm dev`
  starts the separate [hosted development servers](../useful/HOSTED_DEVELOPMENT.md).
- Human, browser, MCP and inference credentials serve distinct purposes.
  Local inference has no silent hosted fallback. External assistants can send
  results off-device. Never replay an uncertain mutation automatically.
- Follow [approval boundaries](../../AGENTS.md#scope-and-safety) and the
  [pilot reset policy](../plans/active/colleague-pilot/README.md#pilot-reset-policy).
  Preserve state or refuse an incompatible replacement unless the product
  owner designates a reset release. Preserve source documents, compatible
  weights and ownership checks. Never delete journals to force recovery.
