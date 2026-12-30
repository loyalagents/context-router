# Context Router

A local-first preference/context application: import documents, review suggested
preferences, manage scoped access, and share context with MCP clients. The managed
Apple Silicon Mac candidate runs its database, dashboard and selected model locally.

For frontend work, run **`pnpm dev:demo`** after [contributor setup](#contributor-start).
The [contributor app](docs/useful/CONTRIBUTOR_APP.md) runs React with Fast Refresh,
the local HCP provider and fictional profiles on SQLite.
The [Human Context Protocol (HCP)](https://github.com/loyalagents/hcp-spec)
defines an open interface for person-governed memory and context. See the
[integration reference](docs/useful/HCP_INTEGRATION.md) for the pinned draft
and open requirements. HCP conformance remains unverified.

The assisted Mac kit is available for a bounded pilot. See
[current support and safety limits](docs/IMPORTANT/CURRENT_STATE.md) and
[remaining pilot decisions](docs/plans/active/colleague-pilot/README.md)
before planning a trial. General distribution remains unqualified.

## Use Or Work On The App

For source work, complete [contributor setup](#contributor-start) first.

| Goal | Where to start |
| --- | --- |
| Work on the React contributor app | [Start with a fictional profile](docs/useful/CONTRIBUTOR_APP.md), edit a memory, try temporary access with two simulated assistants, inspect Activity and switch profiles. |
| Exercise HCP protocol and consent fixtures offline | The [synthetic source dashboard](docs/useful/HCP_SOURCE.md) serves HTML from the provider. Use `hcp-source` with a fresh synthetic sandbox. |
| Maintain the existing local React dashboard | The [manual dashboard](docs/useful/LOCAL_UI.md) uses the existing SQLite application. [Local MCP](docs/useful/MCP_LOCAL_SETUP.md) defaults to `http://127.0.0.1:8787/mcp`. |
| Run the hosted service | Root `pnpm dev` starts the hosted backend and web dev servers. See [hosted development](docs/useful/HOSTED_DEVELOPMENT.md) for configuration, branches and tests. |
| Use the installed Mac app | The [Mac runbook](docs/useful/INSTALLED_MAC_APP.md) covers the menu, dashboard, historical demo, model and administration. It runs separately and lacks Developer ID signing and notarization. |

See the [application plan](docs/plans/active/hcp-app-migration/README.md)
and [work portfolio](docs/plans/README.md) for scope and remaining decisions.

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

From the repository root, install **Node 24.21.0 and pnpm 10.25.0 exactly**
and the locked workspace dependencies.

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
