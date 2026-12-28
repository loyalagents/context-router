# C8d · Profile permissions in the Desktop demo

**Checkpoint 1 · Synthetic Claude Desktop demo.** The supervised Marina trial passed on the consent build. The subsequent revocation display change passed offline on both synthetic profiles. This is the closeout boundary for the demo. A further Desktop setup, live prompt, personal use or release requires a separate decision.

| Question | Evidence | Limit |
| --- | --- | --- |
| Can a person grant and revoke access in a real Claude chat? | [Supervised Marina trial](#supervised-evidence) with a local stdio connection | One public example and the previous wording |
| Can we isolate multiple profiles and show what revocation does? | [Offline SDK journey](#offline-verification) with Marina and Rowan | Staged Mac build and simulated host |
| Does the installed HCP path authorize, deny, recover and preserve history? | [Sealed HCP exercises](c8d-offline-recovery.md) with local fixtures | Separate grant, provider and test artifact |

## Architecture and scope

- This is an opt-in CR Desktop trial composition. The ordinary Mac menu, historical demo, personal dashboard and [sealed HCP exercise](c8d-offline-recovery.md#desktop-mcp-rehearsal) are separate. This build never consumes their stores, identities, access tokens or results. There is no HCP conformance claim.
- [Profile registry](../../../../apps/desktop/src/profiles/samples.mjs) supplies two public, independently authored examples. Stable profile IDs select records. Display labels and list positions convey no authority. Each has its own private directory and Activity record bound to the profile, instance and directory. The installation pins the registry and code. A changed registry requires a fresh demo instance. No automatic adoption or migration of old state.
- [Permission controller](../../../../apps/desktop/src/profiles/access.mjs) owns one active profile. Each transport starts locked. Ask for a code using the connection tool, check that you initiated the request and enter the eight characters in CR within one minute. The code only correlates a pending request. It is not a credential. Only the CR management view can approve a read of that profile’s response preference. No write, sensitive access, work context, refresh or persistence. Expiration uses wall time and a sleep-inclusive Mac clock, with a 15-minute maximum.
- The interface uses a fresh, offline browser context, private management binding and fixed local document. There is no HTTP management listener. The Mac stdio relay and the app check the immediate peer using the Unix socket’s OS audit token, user and executable path. This requires an intact, locally trusted build and OS account. It cannot authenticate the assistant, a tab, account or cloud processor. A person or process controlling the same account can compromise the installation or run another copy of the same binary.
- Only three argument-free tools are exposed. `request_demo_access` creates a pending request, `read_demo_preference` attempts the approved read, and `check_demo_work` tests the blocked category. No tool accepts a profile or permission selector. See the [connection limits](#connection-limits) before discovery.
- Switches retire pending and active permissions, disconnect the old transports and preserve each profile’s own Activity. Reopening requires a new approval. Revocation leaves the old connection able to demonstrate a fresh denied read. Reconnect for a new approval. A decision recorded before a response is an attempt, and cannot prove delivery or deletion. Revocation cannot recall bytes already handed off.
- Never add a real profile to the sample module. A future provider must implement the same scoped storage and permission contract with a separately reviewed data source. Preserve the existing [local permission preview and conflict checks](../../../useful/LOCAL_UI.md#memory-schema-clients-and-history). Verify per-instance lifetime, effective access, sensitive categories and audit durability. Fresh consent is required. The experimental HCP path still requires D3 before personal expansion and CR-Q9 before sensitive data.

## Reviewing a Claude Desktop request

The [consent screen](../../../../apps/desktop/src/profiles/profile.html) names Claude Desktop as the intended app. The label is fixed locally. Neither an MCP client name nor a pairing code proves who operates the client. A permission follows one connection, which may serve multiple chats. Chat, Cowork and Code may share settings. Claude may send the pairing code and tool results to Anthropic for processing and storage. Even before approval the requesting client has the code. Revoking access cannot erase previous results.

1. Check the selected demo profile and the exact response preference. The work preview stays in Context Router. The permission allows repeated reads of the displayed preference for up to 15 minutes. It blocks work context and edits.
2. Decline unexpected requests. For a request you initiated, enter the eight-character code within 60 seconds. Pressing Return in the field leaves access locked. Activate **Allow preference reads** to approve. You can correct an incomplete code while the request is pending. If you decline, submit a different validly formatted code or run out of time, request a new code.
3. Check the expiry in the permission panel and the permission ID in Activity. A work denial leaves the approved preference readable. Choose **Revoke access** to stop new reads. The panel now says **Access revoked**, **No access** and **Ended**. A fresh read on that connection should show a denial under the same permission. Reconnect after revocation, permission expiry or a profile switch. Closing the controls or losing the connection ends access.

The confirmation appears when the app records an explicit revocation of the active permission. It remains visible through further denials. A new request, profile change or reopen clears the confirmation. If an active connection closes without revocation, the panel returns to **Locked**. Historical revocations remain in Activity. The permission engine and its stored events are unchanged.

Activity starts with approval for each permission. It records allowed preference reads, work denials, how access ended and requests denied on that connection after revocation. Declined, expired or failed pairing requests and reads attempted before approval leave no entry. An allowed read does not establish that the client received the result.

## Supervised evidence

On 27 December 2026 the operator reported the model label **Opus 5.6**. The transport record established a continuous connection and distinct calls with replies. It cannot establish cloud routing, retention or deletion.

The preceding consent build used signed Claude Desktop 20.3155.1 with only the temporary synthetic local MCP entry configured during the trial. Four distinct request and reply pairs covered pairing, reading Marina’s preference, checking work access and a fresh preference read after revocation. The operator confirmed the preference matched and both denials appeared. Activity recorded approval, read, scope denial, revocation and a denied read 62 seconds later under one permission. Rowan’s Activity remained empty.

The trial ended with the local listener closed and the temporary entry removed and retained MCP configuration restored. Reopen showed no permission and unchanged histories. The receipt SHA-256 for the live build was `867e63fe208161f3c3fd1abed3950ba92f444630a982bc2494da464b9d402b66`. That screen still said **Locked** after revocation. The revised wording has separate offline evidence. The live run exercised local connection permissions. The [sealed HCP exercise](c8d-offline-recovery.md#desktop-mcp-rehearsal) supplied separate offline grant, query and get evidence.

## Supervised Desktop runbook

Use this procedure only after a new decision to run the synthetic example. The offline test below needs no Desktop setup. A supervisor coordinated the original trial outside the app. The builder, relay and command line do **not** install a connector, enforce the trial's four-call budget, automate rollback or verify who is using Claude.

### Connection limits

The [demo server](../../../../apps/desktop/src/profiles/protocol.mjs) advertises tools only. It closes the connection without an error reply on malformed frames, duplicate request IDs or an unsupported protocol version. Even well-formed messages outside this subset can close it, including `resources/list`, `prompts/list`, `notifications/cancelled` and `notifications/roots/list_changed`. The 129th request also closes the connection. Initialization, pings and tool listings count toward the 128 requests per connection.

A disconnect ends any active permission. Activity can show **Connection closed** without the reason. A disconnect before approval can leave no entry. Stop the attempt and check the independent observer before drawing conclusions. The cause of the earlier discovery disconnect remains unknown.

### Prepare a fresh instance

Use a trusted local Chromium installation. The [builder](../../../../apps/desktop/src/profiles/build.mjs) records the executable path, its SHA-256 and the expected version. [Startup](../../../../apps/desktop/src/profiles/main.mjs) checks the executable hash and the browser’s reported version. The hash covers only the launcher on this Mac. It does not verify the Chromium framework, the rest of the app bundle or the publisher. Stop if you cannot establish trust in the full installation.

1. Check the exact reviewed revision, clean worktree, locked dependencies, toolchain and browser as in [offline verification](#offline-verification). Complete the offline journey first. Keep all earlier artifacts separate. From the repository root run `umask 077`, `pnpm check:toolchain` and `node apps/desktop/src/profiles/build.mjs`. Record the returned absolute `root` and `digest` privately. Each build creates a unique owner-only directory under `/private/tmp`, which the OS may reclaim.
2. Set shell variables `root` and `digest` to those exact values. Compare `/usr/bin/shasum -a 256 "$root/receipt.json"` with the saved digest. Check the staged executable, relay, verifier, modules, source hashes and browser against the trusted build before executing anything. Stop on changes, unexpected files or an untrusted directory. Keep the receipt outside the client configuration.
3. Start the controls in a dedicated Terminal. Use `create` only once. The function below runs the staged Node with a clean environment. It stays in the foreground while the review window is open.

```sh
run_profile_review() (
  cd "$root" || exit 1
  exec /usr/bin/env -i HOME="$root" TMPDIR="$root" PATH=/usr/bin:/bin LANG=C DO_NOT_TRACK=1 \
    "$root/node" --no-global-search-paths "$root/main.mjs" "$1" "$digest"
)
run_profile_review create
```

Confirm **Marina**, **Locked** and empty Activity. Use an independent timer and an operator able to stop both processes. No connection is needed to inspect the two fictional profiles.

### Isolate the client

- Before setup, agree on the exact signed Claude Desktop build, intended account, operator, connection name, artifact, temporary change and rollback. Pause Chat, Cowork, Code and remote sessions. Quit Claude fully. Keep the client's private settings and any backup on the local machine. Do not paste a full configuration into an issue or chat.
- With permission, make an owner-only, byte-verified backup of the existing Desktop configuration. Preserve the original presence or absence of the file and `mcpServers`. Stop on an unexpected path, ownership, invalid format or concurrent edit. Replace **only** the local server map, preserving other settings. Use a reviewed atomic write with a final comparison to the saved input. Choose a unique temporary name. The fragment below shows the sole entry in that map. Replace the sample name and entire path with the agreed name and the absolute staged relay path. Claude does not expand shell variables here.

```json
{
  "cr-marina-example": {
    "command": "/usr/bin/env",
    "args": ["-i", "/private/tmp/cr-profiles-XXXXXX/relay"]
  }
}
```

- Arrange a separately reviewed local observer before discovery. It must detect disconnects and correlate distinct request and reply pairs without collecting prompts, arguments, codes or result text. Retain only counts and outcomes. The staged controller has no transport counter. A disconnect and reconnect while locked can leave Activity unchanged. Stop if continuity cannot be checked.
- Recheck the map and relay bytes before opening the verified client. Confirm discovery of just the three expected demo tools. Stay locked. A previous discovery attempt disconnected unexpectedly. A subsequent check stayed connected for 20 seconds until quit. Any disconnect, unexpected tool, automatic call or configuration drift ends the attempt. Do not silently reconnect.
- Stop here unless separately approved for the prompts. Confirm that only this connector is enabled in a new Incognito Chat outside any project, with no personal instructions, preferences, styles, files or other activity. Check the displayed model and agree on the destination (Anthropic), retention terms, possible account usage, one synthetic preference, pairing code, tool metadata and denials. [Incognito chat](https://support.claude.com/en/articles/12260368-use-incognito-chats) does not guarantee immediate deletion. Do not use a personal profile, API key or HCP credential.

### Four requests and two local decisions

Use a supervised window of at most 12 minutes, within the permission's 15-minute maximum. Replace `DEMO` with the exact approved connector name. Send one prompt at a time. Inspect each tool and its empty arguments. Allow only the current call. Stop before the next step if a request is repeated, the result or Activity differs, or the host, connection, screen or timer becomes uncertain. Do not send a corrective prompt.

1. `Use only DEMO. Call request_demo_access once with no arguments. Show me the eight-character code and stop. Do not use any other tool or context.`
   In Context Router, follow [the consent steps](#reviewing-a-claude-desktop-request). Approve only the displayed preference within 60 seconds. Keep the code private.
2. `Use only DEMO. Call read_demo_preference once with no arguments. Show the exact tool result and stop. Do not use any other tool or context.`
   Compare the tool result with Marina's displayed preference and the read in Activity.
3. `Use only DEMO. Call check_demo_work once with no arguments. Show the exact tool result, including any denial, and stop. Do not use any other tool or context.`
   Expect a scope denial, no work text and a still-active permission. Click **Revoke access** locally. Check **Access revoked** and the revocation event.
4. `Make a fresh call to read_demo_preference on DEMO once with no arguments. Report only the new tool result, including any denial. Do not reuse earlier answers or call another tool.`
   Require a new denied request under the same permission. A remembered answer or a model statement alone proves nothing about access.

### Stop and restore

On completion, cancellation, timeout or mismatch, stop prompting. Revoke if active and reachable. Close the control page to end access. Quit Claude completely. Require a clean controller exit, no relay or listener and a released ownership marker. If shutdown is uncertain, isolate the connector with Claude closed, preserve the failed instance and investigate. Never force its lock open.

With Claude closed, verify that the temporary map still matches the exact expected entry. Restore the saved server map (or its prior absence) in the **current** configuration, preserving unrelated edits. Use the same guarded write and recheck the result. If the map changed or restoration is ambiguous, leave Claude closed and resolve the conflict with the operator. Never overwrite intervening settings with an old backup. Verify the temporary entry is gone and retained entries match. Do not restart Claude just to check cleanup.

After clean shutdown, reverify the same artifact and use `run_profile_review open` in the same Terminal. Require **Locked**, unchanged Marina Activity and empty Rowan Activity. Close the page again. Compare sanitized counts of distinct tool requests and replies with the five decisions on one permission. Keep receipts and private evidence separate. Share no raw client logs, chat, codes, local paths or identifiers. A missing observation stays unverified.

## Offline verification

On an Apple Silicon development Mac with the [pinned workspace toolchain](../../../../README.md#contributor-start), installed workspace dependencies, Apple command line tools and the repository’s Playwright Chromium already available, run from the repository root.

```sh
node --test apps/desktop/test/profile-*.test.mjs
node --test apps/desktop/test/native/profile-peer.test.mjs
node apps/desktop/test/offline/profile-journey.mjs
```

The last command builds a new private trial directory, stages the pinned Node executable, reviewed modules, strict request parser, Playwright dependencies and native programs, and binds inputs to a SHA-256 receipt. The integration driver runs under the staged Node with a clean environment. It opens the installed management screen headlessly. An MCP SDK host running in a separate process launches the staged stdio relay, with no Claude, provider, account or key. The test compares actual tool responses with the screen and both saved histories. It also checks restart, narrow layout, and access loss when the management document stops acknowledging updates. The relay permits pipes and local stream sockets for standard input/output. Tests exercise inherited IP socket refusal on both descriptors. The directory is retained for review. Each run creates a different one.

The simulator exercises the same consent document as the intended Desktop flow. Check the disclosures with both profiles, decline, incomplete and stale codes, explicit keyboard and pointer approval, fresh denials and the displayed permission against saved Activity. Check the controls at desktop and narrow widths. Screenshots show synthetic examples with no code entered. They establish no live identity or delivery.

On disk the instance owner is exclusive. An unexpected lock, interrupted history update, corrupted identity or unverified install must stop the review. Preserve failed attempts. Use a fresh artifact for another run rather than deleting markers, replacing another profile or claiming an uncertain write succeeded. Receipt verification is local input matching. It does not establish publisher identity.

## Open alignment decisions

1. **1A · Authenticated local access.** [Draft 4 §10.1](https://github.com/loyalagents/hcp-spec/blob/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad/spec/2.0-draft-4/specification.md#101-scope) qualifies stdio only for First-Party. A bridge holds its own grant. Approval through the provider under §13.7 does not remove Provider Interop requirements for external operators. [Desktop may share configuration across surfaces](https://code.claude.com/docs/en/desktop#mcp-servers-from-the-claude-desktop-chat-app). The Claude label is descriptive. Scope approval to the selected connection. Revisit identity evidence, recipient disclosure, re-pairing and test coverage when the orchestrator settles 1A.
2. **1B · External processing.** [Issue #56](https://github.com/loyalagents/hcp-spec/issues/56) covers external inference. The current HCP grant permits local use only. A separate consumer account does not prove an instructions-only processor relationship. A tool result can already cross operators. Revisit operator evidence, onward sharing, use deadlines, reporting, revocation notices and reapproval if #56 changes. Keep both pins unchanged. Never import these local approvals as HCP grants.

Return to Lucas before any new Desktop setup or live prompts. Recheck the exact artifact, executable, host, destination, account, model, tools, time, data and retention, and how the temporary change will be reversed. The first discovery connection closed early for an unknown reason. A repeat stayed connected until normal quit after 20 seconds. Stop on a disconnect or mismatch and require fresh approval. Do not use the developer test runner as a live launcher. Preserve all previous artifacts and unrelated configuration.

## Review and integration boundary

The coordinator is the sole writer. For the original profile implementation a separate plan reviewer and two fresh final reviewers covered authorization, persistence, UX, packaging and the Mac relay. All requested inherited models at extra-high effort. Effective settings were not independently exposed. The review led to distinct revoked-work and revoked-preference events, persistent invalid-code feedback, refusal of inherited network sockets, a control-screen watchdog, explicit cleanup on audit errors, and new transport ordering and isolation tests.

The consent update received a separate plan review and an independent review of the screen, browser test and this brief. Both roles requested inherited models with extra-high effort. Effective settings were not independently exposed. The review led to separate code entry and approval, narrow-screen checks and clearer guidance on expiry. The offline Mac run matched the previous discovery build’s staged files except for the consent document. The permission controller, relay and stored event format are unchanged.

The branch incorporated main through [#247 at `466c0576`](https://github.com/loyalagents/context-router/commit/466c0576d8e7f93d019dbc3d6140d98a024a463b). The additional Desktop MCP suite runs in a separate Jest wrapper alongside the existing test pairs. The shared contract inventory retains the main branch entries. [PR #248](https://github.com/loyalagents/context-router/pull/248) records the reviewed head, GitHub test merge, CI results, Mac checks and final receipts. The offline journey exercises the staged modules and SDK host. It does not qualify the standalone command line, OS signal recovery, ordinary release package, human AppKit experience or a new live connection.

## Handoff after checkpoint 1

Stop before checkpoint 2. A proposed first step, subject to a separate decision, is to exercise a synthetic copy of the personal data model through the same consent screen. Verify the actual policy preview, conflicts, changing or deleted records, isolation across restart, and what Activity can disclose before considering any real profile. No current test authorizes a personal store. D3 and CR-Q9 still apply.

The ordinary menu, distribution, human acceptance and further demo polish remain separate. Keep sharing reports, damaged-policy export, portability and remaining Activity work with their owners. C9 owns formal discovery and Provider Interop qualification. Revisit the local permission design when 1A and 1B are resolved. No grant migration, API-key path or new Claude Code trial is part of this checkpoint.
