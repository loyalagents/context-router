# Context Router

A local-first preference/context application: import documents, review suggested
preferences, manage scoped access, and share context with MCP clients. The managed
Apple Silicon Mac candidate runs its database, dashboard and selected model locally.

Context Router is intended to adopt the
[Human Context Protocol (HCP)](https://github.com/loyalagents/hcp-spec), an open
interface for person-governed memory and context. Alignment is planned; current
HCP conformance has not been established. See the
[HCP integration reference](docs/useful/HCP_INTEGRATION.md) for the relationship,
draft baseline, source gap analysis, proposed alignment plan, and open spec questions.

The migration foundation and assisted install kit are delivered.
**Assisted pilot acceptance is active.** The integrated `674750a` app passed its
automated artifact checks. On October 29 the user confirmed full demo setup,
including Claude Code 2.1.299, Claude Desktop and Codex connections in demo mode.
On November 1, the bounded personal document/Claude read-only journey passed,
including normal Quit/reopen and idle/explicit recovery on that unchanged app.
See the [current acceptance and remaining actions](docs/plans/active/colleague-pilot/assisted-alpha.md#personal-acceptance-and-remaining-actions-2026-11-01).
An approved colleague compatibility trial is next; this is not a qualified
general release. See
[current support and limitations](docs/current/LOCAL_APPLICATION.md).

## Use Or Work On The App

- [Installed Mac runbook](docs/useful/INSTALLED_MAC_APP.md): menu, model download,
  unlock, installed CLI, restart, backup/restore and removal. The current candidate
  has no Developer ID or notarization; broader hardware and distribution still need qualification.
- [Local dashboard](docs/useful/LOCAL_UI.md) and [MCP setup](docs/useful/MCP_LOCAL_SETUP.md):
  explicit manual/developer paths. Local MCP uses `http://127.0.0.1:8787/mcp`;
  the installed dashboard opens at its current loopback address.
- [Work portfolio](docs/plans/README.md): colleague pilot, parallel stabilization,
  wanted future features. Active briefs are not blanket implementation approval.
- [Contributor/hosted development](docs/useful/HOSTED_DEVELOPMENT.md) covers
  branch ownership, toolchain, setup and testing. Root **`pnpm dev` starts the
  hosted backend and web dev servers**. The installed Mac app runs separately.

## Architecture

- `apps/backend`: NestJS application services, GraphQL `/graphql`, MCP and
  storage/model/identity adapters. Local SQLite and retained PostgreSQL reference
  paths share application-owned persistence boundaries.
- `apps/web`: existing Next.js dashboard with separately selected local browser
  sessions or hosted Auth0 integration.
- `apps/desktop`: native Mac menu/guardian, managed inference lifecycle and
  installed-app packaging.
- `apps/local-orchestrator`, `examples/eval*`: developer/evaluation tooling,
  not bundled product dependencies.

The dashboard and MCP share data and domain services but use separate credentials.
Local inference has no silent hosted fallback. Cloud-backed MCP assistants may
send tool results to their providers; local storage is not a claim that those
assistants operate offline.

## Contributor Start

Start with [AGENTS.md](AGENTS.md) for the reading and checks your task requires.
For a quick overview, run `./print-repo-structure.sh --depth 2` if needed.
Read [Current State](docs/IMPORTANT/CURRENT_STATE.md) for local app or pilot
work and the [Docs Guide](docs/README.md) for documentation changes.

Use **Node 24.21.0 and pnpm 10.25.0 exactly**:

```sh
nvm install 24.21.0
nvm use 24.21.0
corepack enable
corepack prepare pnpm@10.25.0 --activate
pnpm check:toolchain
pnpm install --frozen-lockfile
```

Write tests first for backend behavior changes. Use the
[validation matrix](docs/useful/AGENT_WORKFLOW.md#default-and-exceptions)
for final PR checks, including [applicable Product CI](docs/current/LOCAL_MIGRATION_CONTRACT_BASELINE.md#ci-qualification-profiles).
The [migration closeout](docs/current/LOCAL_MIGRATION_CLOSEOUT.md) preserves
supported interfaces and regression coverage.

## License

Original Context Router code, documentation and examples are licensed under
**Apache-2.0 AND MIT**: both licenses apply together. See [LICENSE](LICENSE) for
the complete terms. Third-party material retains its own licenses and notices;
this includes dependencies, model assets, fonts and external datasets.
Rights previously granted under the earlier ISC package metadata are preserved.

Unless explicitly agreed otherwise, contributions intentionally submitted for
inclusion are offered under these same combined terms, including Apache 2.0's
applicable patent grant. Contributors retain their copyright and must have
authority to license their contributions. Identify any third-party material and
its license when contributing.

The root `LICENSE` is canonical; identical copies in each workspace package keep
the complete terms with packed and deployed code. Update these copies together.
