# MCP Client Setup

This guide covers the existing local MCP service, assisted bridge and hosted
OAuth clients. For controlled HCP query and get, use the [source checks](HCP_SOURCE.md#controlled-mcp-read-checks-c7a).
The [Desktop profile trials](../plans/active/hcp-alignment/c8d-demo-profiles.md)
used a separate local permission. They issued no HCP grant to Claude.

For the unsigned installed Mac candidate, use the [installed runbook](INSTALLED_MAC_APP.md). Its menu app uses the same loopback port 8787; run its bundled native CLI after Quit. The source commands below do not administer managed installation roots.

Local Claude Code/Codex CLI evidence does **not** qualify Claude Desktop or
ChatGPT desktop. Those integrations are [pilot/onboarding work](../plans/active/colleague-pilot/README.md).
The hosted recipes later in this document are a separate Auth0-backed composition;
do not use them as proof or instructions for the installed SQLite app.

- Status: useful
- Read when: connecting Codex, Claude, or another MCP client to local or remote MCP
- Source of truth: `apps/backend/src/mcp/**`, `apps/backend/src/config/mcp.config.ts`, `apps/backend/src/mcp/auth/mcp-client-registry.service.ts`
- Last reviewed: 2026-10-03

Step 07 adds `local-mcp`, one manually started SQLite backend for Claude Code and Codex CLI on the same Mac. It exposes only direct Streamable HTTP at `http://127.0.0.1:8787/mcp` by default. This server composition has no browser UI, GraphQL listener, OAuth/DCR endpoint, public tunnel or LAN mode. The separate source-only stdio bridge below adapts that same HTTP edge for assisted Claude Desktop trials. The hosted composition remains separately supported below.

The [Step 07 acceptance checklist](https://github.com/loyalagents/context-router/blob/7e8f1c5a90084ba6a5623bf48f3c1186fb64422f/docs/plans/active/local-migration/07-local-mcp/acceptance.md) gives isolated synthetic setup, both client launches, expected results, restart/revocation, model readiness and cleanup. User-run acceptance is recorded for `d7e9d65` in [PR #166](https://github.com/loyalagents/context-router/pull/166), including its inconclusive live cancellation outcome. Steps 07 and 08 are merged; the [Step 08 acceptance disposition](https://github.com/loyalagents/context-router/blob/7e8f1c5a90084ba6a5623bf48f3c1186fb64422f/docs/plans/active/local-migration/08-local-ui/acceptance.md) preserves its accepted evidence limits. Installed qualification and remaining pilot limits are recorded in [current closeout](../current/LOCAL_MIGRATION_CLOSEOUT.md).

## Local SQLite Administration

Use Node 24.21.0, pnpm 10.25.0 and the built backend. Select existing canonical private `LOCAL_DATABASE_ROOT` and `LOCAL_IDENTITY_STATE_ROOT` as described in [identity administration](LOCAL_IDENTITY_ADMIN.md). Initialize only fresh state. Existing v1 data and identity must be preserved.

Before upgrade, stop and reap all applications/administrators using these roots and make a matching-pair backup into a new private destination:

```sh
pnpm --filter backend local-mcp backup --out /absolute/private-parent/pre-mcp-backup
pnpm --filter backend local-mcp upgrade
```

Upgrade explicitly and transactionally adds the MCP credential table and advances SQLite schema v1 to v2. It is repeatable, retains identity/catalog/preferences/history, rejects unknown schemas, and never downgrades. Updated ordinary previews accept v1/v2; MCP requires v2. Old v1-only binaries reject v2. To roll back, stop/reap current processes and restore a pre-upgrade matching pair to new roots with compatible code; do not alter `user_version` or remove tables manually.

Provision one credential for **each configuration/instance**, even for two Codex instances. Token export destinations must be new absolute paths under an existing `0700` directory outside both strict application roots. Exports are exclusive `0600` files, fsynced before database authority commits; only a SHA-256 digest is stored in SQLite. Commands print summaries, never tokens.

```sh
pnpm --filter backend local-mcp provision --label claude-code --out /absolute/private-parent/claude.token
pnpm --filter backend local-mcp provision --label codex-cli --out /absolute/private-parent/codex.token
pnpm --filter backend local-mcp list
pnpm --filter backend local-mcp rename --id CLIENT_ID --label 'Personal laptop'
pnpm --filter backend local-mcp permissions --id CLIENT_ID --capabilities preferences:read --targets 'synthetic.*'
pnpm --filter backend local-mcp grant --id CLIENT_ID --target synthetic.private --action READ --effect DENY
pnpm --filter backend local-mcp rotate --id CLIENT_ID --out /absolute/private-parent/new.token
pnpm --filter backend local-mcp revoke --id CLIENT_ID
```

Defaults are READ, **no allowed targets**, and no sensitive access. `permissions` replaces the entire static policy; `--allow-sensitive` explicitly enables sensitive access, omission disables it. Empty `--capabilities ''` or `--targets ''` denies that dimension. WRITE implies read/suggest; DEFINE is independent. Grant actions are READ/SUGGEST/WRITE/DEFINE and effects ALLOW/DENY/REMOVE. Database ALLOW cannot enlarge the static policy; existing grant fallback/deny layering remains. The production local guard rereads credential/policy for every request. Product labels, submitted principal/client fields and session IDs confer no authority. Sensitive stored values are checked against their actual definition IDs, including archived definitions; ambiguous sensitive/nonsensitive slug collisions are conservatively hidden.

`--sensitive-read-denied-targets 'health.demo001.*'` adds scoped restrictions to
the policy, using the same comma-separated target grammar. Global sensitive
denial still wins. Replacements must include this option when a scoped restriction
already exists; omission is rejected to prevent older writers from dropping it.
An explicit empty value removes the scoped restrictions permanently. The demo's
30-minute button changes only effective access in memory, never this saved policy.

Rename changes only an instance's display name and update time. It preserves the
full stable ID, token, generation, active sessions, maximum policy and grants.
Names can repeat; choose by the full instance ID. A name is trimmed, nonempty,
at most 64 UTF-16 code units before trimming, and contains no C0 controls
(U+0000–U+001F) or DEL (U+007F). That rule applies to browser and source CLI rename.
The [installed CLI](INSTALLED_MAC_APP.md) additionally rejects Unicode control
and format characters in arguments, including the zero-width joiner in some emoji;
use browser rename for names containing format characters.
Revoked instances can be renamed for historical identification and remain revoked.
The CLI compares the name and generation it read before committing; an overlapping
rename/rotation/revocation can fail instead of silently overwriting it. No token
export is created. If the result is unconfirmed, list current state before deciding
whether to issue another explicit rename. Current names also label older history;
stored actor/client keys and event payloads are never rewritten.

Rotation retains the client ID, grants and policy but invalidates old tokens and sessions. Revocation is durable, terminal and independent; provision a new instance to replace one. Concurrent changes use expected generations and fail instead of retrying or reviving revoked authority. An interrupted or losing export can leave a private inert token file. Preserve exports until the result is understood; list durable state and use a new export path for the next rotation. A committed but unacknowledged token can be active. Never infer success from a file alone.

Administrative backup/restore are thin wrappers over the existing matching-pair mechanism. Stop/reap every user of the roots before either command:

```sh
pnpm --filter backend local-mcp backup --out /absolute/private-parent/new-backup
pnpm --filter backend local-mcp restore --from /absolute/private-parent/new-backup --out /absolute/private-parent/new-restored-root
```

Restore selects new `data` and `identity` children. It restores credential digests, policies, grants and revocations as of the snapshot. An older backup can revive old MCP/human credentials; rotate/revoke before reconnecting. Token delivery files are separate private artifacts and are not inside the bundle. Preserve user state and follow [identity recovery](LOCAL_IDENTITY_ADMIN.md), rather than deleting roots to recover from ambiguity.

Browser permissions Save and CLI policy/grant/rotation/revocation use a complete
content revision over the store/principal/client and all stored grant content.
Same-generation policy edits can conflict; read and decide again instead of
retrying a stale command. Rotation compares before replacing authority after
export, so a losing export may be inert. Revocation is terminal; old browser
callers may still supply generation alone. The complete revision uses bounded
chunks even when the browser's 512-rule editable projection is unavailable.
Exact A→B→A restored content may match again: this is a content comparison, not an
event counter. Renaming invalidates permission drafts without changing credentials.
After a fresh browser read, untouched settings follow current authority; deliberate
changes remain in the draft. Concurrent changes to the same setting or rule require
an explicit choice and new preview. Cosmetic definition labels do not change the
catalog authority revision. Valid long definition slugs/labels stay editable within
the complete catalog budget; shortened display text is never a rule selector.
The browser selector limit remains 128 characters, with CLI/revoke recovery
available when the complete catalog exceeds its documented bounds.

## Local Listener And Model

```sh
pnpm --filter backend local-mcp serve --port 8787
# After the manual model prerequisites and health=200 check:
pnpm --filter backend local-mcp serve-model --port 8787
```

The fixed ready record means the application/listener started, not that inference is ready. `serve` ignores model selection. `serve-model` uses the existing [manual model contract](LOCAL_MODEL.md); malformed/missing selection yields honest unavailable AI while non-AI tools remain usable. Human identity, MCP instance tokens and inference keys remain separate. Only MCP tokens may be loaded into the dedicated client environment variable; never substitute human/inference credentials. Avoid shell tracing, printing tokens or putting token bytes in argv/config/Git.

Only literal `127.0.0.1` Host with the bound port is accepted; Origin-bearing requests are denied, including same-origin browser requests. HTTP headers/body/request IDs and session/request counts are bounded. Local protocols are **2025-06-18 and 2025-11-25**, using pinned SDK **1.27.1**. Unsupported initialize versions negotiate 2025-11-25; subsequent headers must match. No batching, resumable GET stream or server-initiated requests are advertised. Existing six tool descriptors and `schema://graphql` remain; `context-router://capabilities` adds bounded local readiness. The SDL resource is a compatibility type description, not a local GraphQL endpoint.

Cancellation notifications route within a live authenticated session using exact typed IDs. They return 202; the original POST ends with 200 and empty event-stream content. Handler ownership remains until terminal output, and native model settlement may continue independently. Disconnect alone does not cancel under these pinned protocols. DELETE cancels only its live authenticated session. Neither disconnect nor DELETE stops the shared backend or implies a committed mutation rolled back. Never retry an ambiguous mutation automatically.

The listener allows 64 sessions total and eight per credential, with 32 active requests total and eight per credential. A valid initialize at either session limit retires that credential's least-recently-used idle session when one exists, preserving active sessions and all other credentials. An initialize rejected by active-request capacity does not evict anything. If capacity cannot be reclaimed, it returns 429; let existing work settle before reconnecting. Idle sessions expire after 30 minutes. Use separate credentials for separate client instances so reconnects do not displace another instance's idle session.

A session retains up to 4096 typed request IDs, including initialization. A duplicate ID returns 400 while the session is live. A new ID beyond that bound retires the session and returns 404 without dispatching the request. Retired session IDs return 404, including for cancellation and DELETE. Already-admitted work may still finish and remains counted until terminal settlement. On 404, initialize a fresh session without the old session ID; reconnect through your client's normal controls if it does not do this automatically. Retirement never clears history for reuse of the old session ID and never authorizes replay of an uncertain mutation. Automated HTTP tests cover recovery; automatic recovery in Claude/Codex has not been newly observed.

Both AI tools share one model admission owner: one active operation, no queue. Workflow/operation/readiness/settlement bounds remain 180/120/5/5 seconds, with a ten-second process shutdown bound. Client tool timeouts should exceed 180 seconds. Busy/unavailable AI leaves ordinary tools running. Cancellation can trigger accepted H: unavailable until both old backend and inference processes exit and fresh model-session credentials are provisioned. Never remove claims or reuse consumed model credentials; keep database, identity and MCP credentials. Accepted E remains limited to the known personal-email omission in Step 06's adversarial extraction fixture.

Domain audit remains atomic with each mutation; access append is best effort. Local access metadata retains bounded operation/count/outcome/actor/correlation data, excluding queries, values, evidence and raw exceptions. No combined define-and-set, definition restore, cross-call rollback, new no-op shape or per-call/session permission narrowing was added. Separate successful calls can partially commit.

## Verified Client Surface

Initial help/version inspection and user setup reported Claude Code **2.1.284** and Codex CLI **0.142.3**; Codex **0.160.0** was installed by later closeout, with the per-call transition unknown. Automated compatibility uses SDK 1.27.1 against the production local guard/HTTP/SQLite path. PR #166 records the user-run functional checks against `d7e9d65`, including durable shared state, permissions, independent revocation and bounded model checks. A client interruption and a successful result were both displayed during the cancellation attempt; server/native cancellation remains unconfirmed. Both clients and the backend/model processes were subsequently stopped. Official references: [Claude MCP](https://code.claude.com/docs/en/mcp), [Codex MCP](https://learn.chatgpt.com/docs/extend/mcp), [2025-11-25 transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports), [cancellation](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/cancellation).

Cloud-backed CLI assistants may send tool results to their model providers.
Use synthetic data for repository tests. The [next assisted pilot decision](../plans/active/colleague-pilot/README.md#next-decision)
covers one read-only trial with synthetic text. Own-document use requires
separate approval, explicit destination and privacy guidance, and narrow grants.
Those client tests do not prove the whole assistant is offline. The local
application is separately tested under source and relocated-package policies
that deny hosted providers, DNS and other endpoints and permit only its literal
loopback listener and selected pinned synthetic TLS peer.

## Search Result Confidence Compatibility

`searchPreferences` and `smartSearchPreferences` return stored confidence as a
number or `null` in both active and suggested results. Null means confidence was
not recorded; preserve it rather than treating it as zero or changing storage.
The pilot schema correction declares this existing behavior in tool discovery.
Reconnect/restart explicitly to refresh cached tool schemas when upgrading the
backend; discovery-first SDK tests cover both direct HTTP and the stdio bridge.
Older candidates can reject a read containing null after discovery, even when the
preceding mutation succeeded. Inspect the result/state before deciding to repeat
a write. This metadata correction changes no grants, mutation requirements,
transport, OAuth, stored data or return values; known numeric responses remain
valid. Unknown external clients must support nullable confidence and refresh
cached descriptors; their deployed behavior has not been observed.

## Claude Desktop: Assisted Source Bridge Trial

The source bridge is implemented for the [first pilot connection slice](../plans/active/colleague-pilot/plan.md).
The retained confidence-corrected app and durable bridge completed the scoped
Claude Desktop 2.31226.1 Pro ordinary-chat checklist on the measured Mac, including
controlled lost-reply uncertainty, no mutation replay and an explicit recovery
read. See the [actual-client evidence](../plans/active/colleague-pilot/plan.md#actual-claude-acceptance-and-cleanup).
This acceptance does not qualify a changed app, client, configuration or platform.
This bridge is not bundled in the installed app. Persistent client configuration
requires a commit-bound copy of all three modules (`bridge.mjs`, `cli.mjs` and
`credential.mjs`) and its receipt, plus a trusted absolute Node **24.21.0**
executable. Place the copy in a new, durable, user-owned private `0700` directory
outside `managed-v1`, such as a versioned directory beneath the user's private
application-support area. Do not configure persistent clients to execute from
`/tmp`, `/private/tmp` or other shared temporary locations; earlier temporary
trial snapshots are historical evidence, not persistent installation guidance.

Before configuring Claude, verify the snapshot directory, modules and receipt
belong to the user, resolve without symlink components, and have no group/other
write permissions; retain the module/receipt files read-only and unchanged.
Check every higher ancestor for trusted user/root ownership and no group/other
write permission. Require the absolute Node binary to be a regular file owned by
the user or root, without group/other write permission, under the same trusted
ancestry; verify its version/hash against the trusted receipt. Verify the receipt's
source revision and all three module hashes against independently reviewed source;
a receipt found beside executable files is not itself a trust anchor. Create only
a new private directory under already trusted ancestry; do not chmod existing
roots to make them qualify. Use actual resolved absolute paths, without shell
expansion, in client configuration. If any input disappears or changes, stop and
verify a new copy from the reviewed source before explicitly updating/restarting
Claude; do not silently recreate a predictable temporary path or switch inputs.
Claude launches only the bridge; open Context Router separately through its menu.
No local model is needed for ordinary preference reads/writes.

After successfully quitting CR, use its installed `mcp provision` command to issue
one new credential for this Desktop instance into a new file beneath an existing
private `0700` directory. Narrow its policy with the same installed `mcp permissions`
and `mcp grant` commands described above, then reopen CR. Defaults allow no targets.
Use a separate credential for another client/instance. The bridge accepts only
same-user `0600` regular single-link files under a canonical private `0700` parent;
symlink aliases, relative paths, extra token lines and unsafe permissions fail.
Do not move an export into the managed database/identity directories.

With the user's approval, preserve existing Claude Desktop configuration and add
one entry through **Settings → Developer → Edit Config**, using actual absolute
paths in this example. Account/organization policy must permit local development
MCP. This is an assisted manual edit, not an automatic configuration step:

```json
{
  "mcpServers": {
    "context-router-pilot": {
      "command": "/absolute/path/to/node-v24.21.0/bin/node",
      "args": [
        "--no-global-search-paths",
        "/absolute/private/context-router-bridges/<source-commit>/cli.mjs",
        "--credential-file",
        "/absolute/private/claude-desktop.token"
      ],
      "env": { "NODE_OPTIONS": "", "NODE_DEBUG": "", "NODE_DEBUG_NATIVE": "" }
    }
  }
}
```

Fully quit and reopen Claude Desktop to start/restart the bridge, then inspect
its local server status and tool menu. The connection is always authenticated
HTTP to `127.0.0.1:8787/mcp`; URL/port/proxy overrides and redirects are unsupported.
There are no token bytes in the config. Clear the three Node environment settings
shown above: inherited Node debugging can print HTTP credentials before the bridge
can redact them. The bridge refuses nonempty debug/options settings before reading
the credential; it does not try to disable already-cached debug behavior. The
credential is read once at process startup; rotation must export a new file and
update only the credential-file path
before explicitly restarting Claude. Revocation of one instance leaves others'
authority unchanged. Do not rewrite a live token file expecting credential reload.

For a valid ordinary tool call after initialization, bridge operational failures
are tool results with `isError: true` and one fixed text block, without
`structuredContent`. A discovered-schema SDK client resolves `callTool()` with
that error result; callers must inspect `isError` rather than treating every
resolved Promise as success. Lifecycle, malformed/duplicate/task-related requests,
non-tool methods and sanitized backend protocol errors retain protocol errors.
The recorded actual-Claude follow-up displayed the fixed uncertainty text and
made no mutation replay. That bounded observation does not guarantee how the
model chooses later calls; changed client/artifact inputs need affected acceptance.

After thirty minutes idle, the first call can report **Session expired; this
request was not dispatched**. Make an explicit new request to establish a fresh
session; the bridge never replays the original. A missing/lost/invalid response,
timeout or cancellation instead reports **Outcome unknown**: a mutation may have
committed. Inspect preferences/history before deciding whether to issue another
write. A cancellation or cleanup response does not prove rollback. Backend restart
can produce either stale-session or uncertain-transport outcomes. If initialization
or authority fails, inspect the fixed message, open CR/check grants as appropriate,
then explicitly reconnect. Never delete state or ownership journals to recover.

The bridge uses bounded messages/requests, a 190-second operation deadline and
bounded shutdown. Closing Claude stops its bridge and attempts to close its MCP
sessions; it does not stop CR or the managed model. It emits protocol messages
only to stdout and fixed error categories to stderr. Tool results necessarily
reach Claude and may be sent to its hosted provider; do not include credentials,
private documents or result payloads in shared diagnostics/screenshots.

A trial needs separate approval for the exact installed app, client config and
synthetic cloud-backed requests. Verify and select that app before stopping,
administering or restarting anything; a retained candidate integrity receipt does
not identify the app currently running. Follow the [canonical acceptance checklist](../plans/active/colleague-pilot/README.md#claude-desktop-acceptance),
including real inactivity exceeding 35 minutes and dashboard visibility. Synthetic
age manipulation is not evidence of actual Desktop idle recovery. Extension
packaging, ordinary ChatGPT support and installed bridge delivery remain separate.

## Hosted Composition Copy/Paste Summary

Here, "local" means the retained hosted-baseline backend running on a
development machine. It does not mean either the SQLite `local-database-preview` or PostgreSQL
`local-identity-preview`: both have no listener, exclude `McpModule`, and never accept their human bearer
as an MCP credential.

Use these commands to add the backend as an MCP server. The server name convention is:

- `context-router-local`: local backend at `http://localhost:3000/mcp`
- `context-router-remote`: Cloud Run backend at `https://context-router-tvvjziqt3a-uc.a.run.app/mcp`

## Authentication Required

Adding the MCP server only registers the server URL with the client. You still need to authenticate before protected tools can work.

- Claude Code: there is no separate `mcp login` command. Add the server with `--callback-port 8081`, then use it in Claude; Claude should start the browser/Auth0 login flow when the server needs auth.
- Codex: run `codex mcp login <server-name>` after `codex mcp add <server-name>`.

## Claude Code

Claude Code does not have a separate `mcp login` command. Add the server with the OAuth callback port, then use it in Claude; Claude will start the browser/Auth0 flow when needed.

If Claude does not prompt automatically, run `/mcp` inside Claude Code, select the `context-router-local` or `context-router-remote` server, and choose the authenticate option.

### Claude Local

```bash
claude mcp add \
  --scope user \
  --transport http \
  --callback-port 8081 \
  context-router-local \
  http://localhost:3000/mcp
```

### Claude Remote

```bash
claude mcp add \
  --scope user \
  --transport http \
  --callback-port 8081 \
  context-router-remote \
  https://context-router-tvvjziqt3a-uc.a.run.app/mcp
```

### Claude Checks

```bash
claude mcp list
claude mcp get context-router-local
claude mcp get context-router-remote
```

If an entry already exists and you want to recreate it:

```bash
claude mcp remove context-router-local --scope user
claude mcp remove context-router-remote --scope user
```

If `claude mcp get <name>` says the entry is in local project scope, use `--scope local` for the matching remove command.

## Codex

Codex needs the OAuth callback settings in `~/.codex/config.toml` once:

```toml
mcp_oauth_callback_port = 8082
mcp_oauth_callback_url = "http://127.0.0.1:8082/callback"
```

### Codex Local

```bash
codex mcp add context-router-local \
  --url http://localhost:3000/mcp

codex mcp login context-router-local
```

### Codex Remote

```bash
codex mcp add context-router-remote \
  --url https://context-router-tvvjziqt3a-uc.a.run.app/mcp

codex mcp login context-router-remote
```

### Codex Checks

```bash
codex mcp list
codex mcp get context-router-local
codex mcp get context-router-remote
```

If an entry already exists and you want to recreate it:

```bash
codex mcp remove context-router-local
codex mcp remove context-router-remote
```

Hosted tokens must contain recognized scopes. Absent, empty or entirely unrecognized scopes now yield empty authority; they never restore configured maxima. For affected hosted clients, log out and request explicit scopes:

```bash
codex mcp logout context-router-remote

codex mcp login context-router-remote \
  --scopes preferences:read,preferences:suggest,preferences:write,preferences:define,offline_access
```

## Assumptions

- Local backend is running at `http://localhost:3000`.
- Remote backend is deployed at `https://context-router-tvvjziqt3a-uc.a.run.app`.
- Exact Auth0 application IDs and other environment-specific values are intentionally omitted from this repo doc.

## Client Buckets

The backend maps clients into internal buckets. Today the important local callbacks are:

- Claude local callback port: `8081`
- Codex local callback port: `8082`
- OpenAI/ChatGPT use remote callbacks and usually need a tunnel for local development

The DCR shim and client registry map callback URLs to these buckets. Read the source files above if you need the exact logic.

## Hosted Claude Desktop Connections

The old URL-only `mcpServers` example did not establish supported Desktop setup.
Use Anthropic's [remote connector guidance](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
for a separately configured hosted endpoint. Remote connectors originate from
Anthropic's cloud and cannot reach this Mac's loopback-only installed app. Use
the source bridge above for the local pilot, subject to real-client acceptance;
existing Claude Code/Codex direct HTTP and hosted OAuth remain separate paths.

## ChatGPT or Other Remote Clients

Remote clients cannot reach `localhost` directly. Expose the backend through a tunnel:

```bash
ngrok http 3000
```

Then update the local backend configuration that advertises the MCP server URL before retrying the OAuth flow.

## Notes

- MCP uses HTTP JSON-RPC. `POST /mcp` is the main transport.
- OAuth metadata and DCR shim behavior live in `apps/backend/src/mcp/auth/`.
- See [MCP authorization](../current/MCP_AUTHORIZATION.md) for the access rules and tool inventory.

## Shared Dashboard Composition

[Local dashboard](LOCAL_UI.md) starts the same MCP edge alongside its independent
browser listener. Use that one process instead of a second `local-mcp serve`
instance. Its browser bearer never authenticates MCP, and MCP retains native
Origin denial. Provision and rotate credentials with the CLI.

To edit the maximum and rules together in the personal dashboard, use the
combined editor. Individual **Save grant** and **Remove grant** actions under
**Inspect authority** are separate and do not use this preview.

1. Identify the instance by its full ID. Names can repeat. Compare the maximum
   policy with the effective access summary when available. Choose **Edit permissions**.
2. Review the proposed maximum and rules together. Choose **Preview resulting
   access** and check for any widening before choosing **Save permissions**.
3. If another edit conflicts, read current permissions, resolve the differences
   and preview again. If Save was unconfirmed, inspect current access before
   deciding what to do. A read cannot prove that the earlier request failed.
   Do not replay it automatically.

See [dashboard editing and recovery](LOCAL_UI.md#memory-schema-clients-and-history)
for exceptions, draft handling and limits.

## Installed Historical Demo

Use [installed demo mode](INSTALLED_MAC_APP.md#historical-demo-mode) for
generation-bound login, launch and reviewed Desktop setup. Keep the installed
demo's client credentials and settings separate from the source commands above.
