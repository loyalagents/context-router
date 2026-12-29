# C8d · Profile permissions in the Desktop demo

**Checkpoint 2B is complete for the synthetic dashboard demo.** In one
[supervised Claude Desktop trial](#checkpoint-2b-trial-evidence) on `85a68b5b`,
the operator approved one fictional preference, checked the work denial
while access was active, then revoked access and verified a fresh denial.
This was a local permission. The one permitted read was already spent.
[P2](../hcp-app-migration/README.md#p2-complete-the-shared-product-flows) and
[P3](../hcp-app-migration/README.md#p3-connect-claude-desktop-and-claude-code)
still need to show revocation with access remaining. The assignments and
approvals here ended with their trials. Stop before further client setup,
live use, personal data or release.

| Question | Evidence | Limit |
| --- | --- | --- |
| Can the Permissions dashboard control a real Claude Desktop connection? | [Checkpoint 2B trial](#checkpoint-2b-trial-evidence) with five events under one permission | Staged developer build, one fictional store and one read |
| Can a person share an edited preference and revoke access in Claude Desktop? | [Checkpoint 2A follow-up](#checkpoint-2a-follow-up-evidence) with one selected stdio connection | One fictional preference on one Mac |
| Can we isolate multiple profiles and show what revocation does? | [Offline SDK journey](#offline-verification) with Marina and Rowan | Staged Mac build and simulated host |
| Does the installed HCP path authorize, deny, recover and preserve history? | [Sealed HCP exercises](c8d-offline-recovery.md) with local fixtures | Separate grant, provider and test artifact |

## Architecture and scope

The following registry, controls and Desktop runbook describe checkpoints 1 and 2A.
Checkpoint 2B used a [two-tool offline peer](#checkpoint-2b-offline-dashboard)
and later a [three-tool dashboard relay](#phase-6-supervised-dashboard-relay).

- This is an opt-in CR Desktop trial composition. The ordinary Mac menu, historical demo, personal dashboard and [sealed HCP exercise](c8d-offline-recovery.md#desktop-mcp-rehearsal) are separate. This build never consumes their stores, identities, access tokens or results. There is no HCP conformance claim.
- The [registry](../../../../apps/desktop/src/profiles/samples.mjs) seeds Marina and Rowan. Adding another fictional profile takes one independent entry and a fresh instance. Stable IDs select profiles. Labels and positions never confer authority. Registry or storage format changes are refused on reopen. Preserve checkpoint 1 roots with their original artifacts.
- [Permission controller](../../../../apps/desktop/src/profiles/access.mjs) owns one active profile. Each transport starts locked. Ask for a code using the connection tool, check that you initiated the request and enter the eight characters in CR within one minute. The code only correlates a pending request. It is not a credential. Only the CR management view can approve a read of that profile’s response preference. No write, sensitive access, work context, refresh or persistence. Expiration uses wall time and a sleep-inclusive Mac clock, with a 15-minute maximum.
- The interface uses a fresh, offline browser context, private management binding and fixed local document. There is no HTTP management listener. The Mac stdio relay and the app check the immediate peer using the Unix socket’s OS audit token, user and executable path. This requires an intact, locally trusted build and OS account. It cannot authenticate the assistant, a tab, account or cloud processor. A person or process controlling the same account can compromise the installation or run another copy of the same binary.
- Only three argument-free tools are exposed. `request_demo_access` creates a pending request, `read_demo_preference` attempts the approved read, and `check_demo_work` tests the blocked category. No tool accepts a profile or permission selector. The demo checks the stored work rule is DENY and always refuses work at the tool boundary. That denial demonstrates the fixed scope. Only the response preference uses the shared rule evaluator for release. See the [connection limits](#connection-limits) before discovery.
- Switches retire pending and active permissions, disconnect the old transports and preserve each profile’s own Activity. Reopening requires a new approval. In ordinary mode or after the supervised work check, the revoked connection can demonstrate a fresh denied read. [Revoking early](#revoking-early) during supervision closes all demo connections. Reconnect for a new approval. A recorded attempt cannot prove delivery or deletion. Revocation cannot recall bytes already handed off.
- Never add a real profile to the sample module. A future provider must implement the same scoped storage and permission contract with a separately reviewed data source. Preserve the existing [local permission preview and conflict checks](../../../useful/LOCAL_UI.md#memory-schema-clients-and-history). Verify per-instance lifetime, effective access, sensitive categories and audit durability. Fresh consent is required. The experimental HCP path still requires D3 before personal expansion and CR-Q9 before sensitive data.

## Reviewing a Claude Desktop request

The [consent screen](../../../../apps/desktop/src/profiles/profile.html) names Claude Desktop as the intended app. The label is fixed locally. Neither an MCP client name nor a pairing code proves who operates the client. A permission follows one connection, which may serve multiple chats. Chat, Cowork and Code may share settings. Claude may send the pairing code and tool results to Anthropic for processing and storage. Even before approval the requesting client has the code. Revoking access cannot erase previous results.

1. Check the selected demo profile and the exact response preference. The work preview stays in Context Router. The ordinary permission allows repeated reads for up to 15 minutes. The supervised demo permits only one successful preference read and ends within 12 minutes of arming step 1. Check the independent timer. Both modes block work context and edits.
2. Decline unexpected requests. For a request you initiated, enter the eight-character code within 60 seconds. Pressing Return in the field leaves access locked. Activate **Allow preference reads** to approve. You can correct an incomplete code while the request is pending. Declining, submitting a different validly formatted code or running out of time cancels the request. End the supervised attempt if this happens.
3. Check the permission ID in Activity. In an ordinary session the panel shows the expiry and the preference stays readable after a work denial. In supervised mode check **Up to 12 minutes** and the independent timer. After the work denial the permission is still active, but the single read is already spent. Choose **Revoke access** to stop new reads. The panel now says **Access revoked**, **No access** and **Ended**. A fresh read on that connection should show a denial under the same permission. Closing the controls or losing the connection ends access.

**Revoke access** sends a request for the permission on screen even if the browser is waiting for an earlier action. **Revoking…** means the outcome is pending. Repeated clicks while waiting share the same request. Check for **Access revoked**, **No access** and an **Access revoked** event under that same permission. If the screen warns that revocation is unconfirmed, stop prompting and close the control window. Check Activity after clean shutdown. If the permission expired, disconnected or changed first, check the recorded ending before drawing any conclusion.

A pending click and a committed revocation are separate events. The browser warns on a rejected action or after 1.2 seconds without confirmation. If a screen check sees an unresolved click while the same permission is active, the controller blocks transport for that revision. If the request remains unresolved for three seconds from that observation, the controller stops the demo. A read already admitted may still return. Shutdown alone does not demonstrate manual revocation.

The confirmation appears when the app records explicit revocation. It survives further denials until another request, edit, profile change or reopen. In an ordinary session, closing an active connection returns the screen to **Awaiting request** and Activity records the reason. Losing the selected connection during a supervised exercise stops the attempt. [Revoking early](#revoking-early) ends the exercise and keeps the confirmation visible. Check the current status and permission ID.

**Awaiting request** means no access, even if the client is already connected. **Approval requested** previews the proposed access. **Access granted** is the only state that permits a read. **Access expired** shows the end of a timed permission. A blocked rule or missing preference shows **Sharing blocked** or **Preference unavailable**. Duration shows **Ended** for a permission that just ended and **None** when there is no current or newly ended permission.

After an active permission ends through an edit, deletion, expiry or revocation, that connection cannot pair again. Repeating the request returns its own ending reason without opening a prompt. A pending code canceled before approval never gave that connection access. A new request can be made when the rule permits it. A profile switch disconnects every peer.

A new chat can reuse the same connection. Never restart or retry within the supervised attempt. For a separately approved later demo, [prepare a fresh instance](#prepare-a-fresh-instance), fully quit and reopen Claude Desktop as part of [client isolation](#isolate-the-client), verify the new connection and approve a new request in CR. Reopening Claude alone grants no access.

Activity starts with approval. It shows admitted reads, work denials, endings and subsequent denials on the original connection after revocation, editing or deletion while space remains. Declines, failed or expired pairing, and locked reads create no permission events. An allowed read does not confirm delivery. Each profile has 4,096 slots. Approval needs room for an approval, an attempt and an ending. All nonterminal writes reserve the last slot, including traffic from older connections. When only the ending fits, a further active read ends access without a result. Retain full instances and start fresh. There is no automatic history rotation.

## Editable fictional examples

1. Select Marina. In **Edit preference**, enter one line of fictional text (up to 300 characters). Do not enter private information. **Unsaved changes** marks a changed draft or rule. The original preference and rule remain effective. Editing and switching stay disabled during a profile change until the destination appears and the controller confirms it. A validation error stays by the draft until you correct it or cancel. Changing the sharing preview does not dismiss it. Cancel discards the draft.
2. Preview **Read with approval**, **Blocked** or **Sensitive · blocked**. Only the first permits a new request for the response preference. Work stays blocked. The rule is a local ceiling. No client gets a persistent grant. A new request or access change preserves an unfinished edit. Check the current preference and access, then choose **Continue after review** or cancel. Finish or cancel before approving a request or switching profiles.
3. Click **Save changes**. Wait for **Saving…** to clear, the editor to close and **Saved** to appear beside the displayed preference. Check the wording and rule. The badge requires both a successful commit and a matching refresh. Zero Activity alone cannot confirm a save. A pending code becomes invalid. For active access, look for **Access ended after an edit** and a denial on the old connection. Only an independently paired, newly approved connection can read the updated text. Restoring the old text never restores access.
4. Choose **Delete** and confirm. Activity remains, and new requests are blocked until a preference is added with an eligible sharing rule. Removal from this example is not secure erasure. Switch to Rowan to check separate history and settings. Reopen locked.

The [data layer](../../../../apps/desktop/src/profiles/memory.mjs) uses one private SQLite file per profile with the [application schema](../../../../apps/backend/src/infrastructure/storage/sqlite/sqlite-schema.ts) and separate demo metadata and Activity tables. The staged artifact includes only dependency-free schema and decision code, alongside the existing request parser. It never opens the user's database, authenticates a real client or starts the ordinary backend. The narrow [read preview](../../../../apps/backend/src/modules/permission-grant/grant-decision.ts) reuses the grant evaluator and target matching. Tests compare its decisions to the CR permission editor. This path requires an explicit exact read rule, an active global value and the expected owner and definition. No other target, archived definition, sensitive field or edit is available to MCP.

The control page sends the reviewed revision. A competing request, switch or committed edit invalidates stale actions. Approval and release check the connection, profile, exact value, definition, policy and a persisted change counter. A save first retires access in memory. The edit and ending commit together. Activity stores permission IDs, event kinds, timestamps and optional fixed disconnect reasons. It never stores preference text, codes or raw tool messages. If a denial leaves too little space for a new permission, any pending request ends and the screen advises starting a fresh demo. Data stays in the private temporary demo directory. No encryption or permanent retention is claimed.

## Supervised evidence

### Checkpoint 1

The [checkpoint 1 merge](https://github.com/loyalagents/context-router/pull/248) at
`382c81b3` records an earlier consent build.

On 27 December 2026 the operator reported the model label **Opus 5.6**. The transport record established a continuous connection and distinct calls with replies. It cannot establish cloud routing, retention or deletion.

The preceding consent build used signed Claude Desktop 20.3155.1 with only the temporary synthetic local MCP entry configured during the trial. Four distinct request and reply pairs covered pairing, reading Marina’s preference, checking work access and a fresh preference read after revocation. The operator confirmed the preference matched and both denials appeared. Activity recorded approval, read, scope denial, revocation and a denied read 62 seconds later under one permission. Rowan’s Activity remained empty.

The trial ended with the local listener closed, the temporary entry removed and the retained MCP configuration restored. Reopen showed no permission and unchanged histories. The receipt SHA-256 for the live build was `867e63fe208161f3c3fd1abed3950ba92f444630a982bc2494da464b9d402b66`. That screen still said **Locked** after revocation. The [later trial](#checkpoint-2a-follow-up-evidence) used **No access**. The live run exercised local connection permissions. The [sealed HCP exercise](c8d-offline-recovery.md#desktop-mcp-rehearsal) supplied separate offline grant, query and get evidence.

### Checkpoint 2A follow-up evidence

On 28 December 2026 a fresh staged build from clean source
[`ef56ba4e`](https://github.com/loyalagents/context-router/commit/ef56ba4eb9d98fe1ddd237d611d76befb11dbf1c)
passed one continuous supervised run on the development Mac. The operator
confirmed an Incognito Chat in signed Claude Desktop 20.3155.2 and reported
the label **Opus 5.6 Medium**. The staged receipt SHA-256 was
`cff6c61dfa9862900bc9be185860a98043637a95656ccf410fc44f4ffe596702`.

| Check | Observed result |
| --- | --- |
| Save and discovery | The controller reopened Marina’s saved Beacon 27 edit with no access and both histories empty. Two verified connections each discovered the same three tools. |
| Approval and read | One connection paired. The operator approved the displayed preference and confirmed the tool returned the exact edited text. |
| Work check | The third call was denied. The operator saw no work details, three events and an active permission before revoking. |
| Revoke and check again | The operator saw **Access revoked**, **No access** and four events. The controller verified the screen against committed Activity. The operator saw a fresh denial on the fourth call and a fifth event. The supervisor reported **CLOSED 4 4 COMPLETE**. |
| Shutdown and reopen | Marina retained approval, read, work denial, revocation and denied read under one permission. Rowan had zero events. Both reopened with **No access**. The original three-server map was restored byte for byte. No temporary entry, demo process, listener or ownership marker remained. |

The result combines local request and reply counts, the operator’s observations
and saved Activity. It does not establish which chat or remote model issued a
call, how long Anthropic retains data or whether earlier results were forgotten.
The [sealed HCP checks](c8d-offline-recovery.md) remain separate.

#### Earlier incomplete attempts

A discovery-only attempt after checkpoint 2A returned the three-tool list before the former external monitor stopped at a second incoming socket. No tool ran. The second socket had not completed verification. Neither its origin nor the reason for the missing edit was established. The retained store was unchanged. Offline reproduction showed a confirmed save survived that stop, while a draft and a rejected save each left the original value.

The supervised attempt at `263b8a67` with signed Claude Desktop 20.3155.2 and the operator-reported Opus 5.6 Medium label reached three calls. Two relays completed discovery. Pairing, the edited preference read and the work denial succeeded. The operator reported revocation. The supervisor stopped before arming the fourth call. The reopened store showed approval, read, work denial and shutdown under one permission, with no manual revocation or denied read after revocation. Rowan remained empty. The original local server map was restored.

An offline reproduction delayed the approval response after the grant was already visible. The old screen ignored the click in that case. Other causes can produce the same stored sequence. The live cause remains unknown.

At `9d15395c` both connections discovered the three tools. The supervisor accepted pairing and the edited preference read. It armed the work check but never admitted a third call. The operator revoked access and the window closed. On reopen, Marina showed approval, read and explicit revocation under one permission. Both profiles had no access and Rowan had no events. The original three-server map was restored byte for byte. Neither denial was verified in that run. Keeping the window open after an early revoke has offline coverage only.

## Supervised Desktop runbook

**Historical procedure for checkpoints 1 and 2A.** A repeat requires a new
decision on the exact build, client, scope and restoration. The [offline tests](#offline-verification)
need no Desktop setup. The [supervisor](../../../../apps/desktop/src/profiles/supervision.mjs) is part of this staged build only. It enforces a single four-call budget in `supervise` mode. It cannot install a connector, roll back configuration or identify an assistant or chat. The ordinary `create`, `open` and `recover` modes are for local preparation and inspection. Never point Claude at those modes.

### Connection limits

The [demo server](../../../../apps/desktop/src/profiles/protocol.mjs) advertises tools only. It offers a supported version when a client proposes another dated version. Unknown requests such as `resources/list` return `-32601`. Unrecognized MCP notifications and valid cancellation notices for completed calls do not end permission. Processing is synchronous. There is no pending tool execution at the next frame. Duplicate IDs, malformed frames, partial requests crossing a permission transition and invalid tool calls still close the connection. Up to 128 requests (including initialization, pings and lists) and separately 128 notifications (including initialized) are accepted per connection.

A disconnect cancels only that connection’s pending request or active permission. Another connection may still have access. The screen shows the most recent disconnect reason. If the connection had active access, Activity also records the reason against its permission. A disconnect before approval can leave no Activity entry. The reason does not identify a client or diagnose the earlier unexplained discovery disconnect. The supervised controller accepts up to eight simultaneous local connections, including those awaiting native verification. It reports **VERIFIED** on each successful relay check and **DISCOVERED 3** once per verified peer after the first successful local write of the tool list. Repeated discovery is allowed. This does not confirm host receipt. Every connected peer must finish discovery before the operator arms a step or finishes the run. An orderly end from an idle, listed, unselected peer can be tolerated while another listed connection remains. The monitor reports **DISCOVERY CLOSED**. Do not infer the reason for a close or silently restart. Losing the selected connection, losing the last listed connection, an unverified peer, incomplete or invalid traffic, a failed write or an unexpected tool call ends the attempt.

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

Confirm **Marina**, **Awaiting request**, **No access** and empty Activity. With no client connected, save this exact public example under **Read with approval**.

> Give two numbered steps and finish with a lighthouse example labeled Beacon 27.

Confirm **Saved** and the displayed text. Close the page and require clean shutdown. Reverify the artifact, then run `run_profile_review supervise` in the same interactive Terminal. This reopens the store. The controller checks the persisted Marina text, sharing rule and empty histories before opening a socket. It prevents edits and profile switches during supervision. Look for **READY**, the verified preference and **No access** before touching client configuration. On a mismatch, stop and inspect locally. Do not substitute an ordinary session.

Use an independent timer and an operator able to stop both processes. The operator has ten minutes from supervisor startup to authorize step 1. Losing the controls, a timeout or a stop does **not** restore the client configuration. Follow [stop and restore](#stop-and-restore) even if no tool ran.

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

- Recheck the map and relay bytes before opening the verified client. During discovery leave the operator Terminal untouched. Confirm **DISCOVERED 3** for each **VERIFIED**, only the expected three tools, **Awaiting request**, **No access** and zero Activity. Inspect each new connection and stop on any uncertainty, unexpected tool, automatic call or configuration drift. The operator log retains counts and outcomes only. Never collect prompts, codes, arguments, IDs or result text.
- Stop here unless separately approved for the prompts. Confirm that only this connector is enabled in a new Incognito Chat outside any project, with no personal instructions, preferences, styles, files or other activity. Check the displayed model and agree on the destination (Anthropic), retention terms, possible account usage, one synthetic preference, pairing code, tool metadata and denials. [Incognito chat](https://support.claude.com/en/articles/12260368-use-incognito-chats) does not guarantee immediate deletion. Do not use a personal profile, API key or HCP credential.

### Four requests and two local decisions

After separate approval, enter only the current step number (`1`, `2`, `3`, `4`) followed by Return in the operator Terminal. Wait for **ARMED** for that step before its prompt. Never paste multiple commands. Step 1 starts the 12-minute supervised window within the permission's 15-minute maximum. Its first pairing request selects one already-discovered connection. Other peers may still discover tools. All later tool calls must use that same connection, even after revocation. No peer inherits an approval.

Wait for the matching **REQUEST** and **REPLY** counts, check the tool response in the client, then verify the displayed decision in Context Router. The supervisor checks the scope, local write completions and ordered Activity under one permission. It cannot distinguish which chat sent a call. An early command or unexpected sequence stops the attempt. Replace `DEMO` with the exact approved connector name. Send one prompt at a time. Inspect each tool and its empty arguments. Allow only the current call. Stop before the next step if a request is repeated, the result or Activity differs, or the host, connection, screen or timer becomes uncertain. Do not send a corrective prompt.

1. `Use only DEMO. Call request_demo_access once with no arguments. Show me the eight-character code and stop. Do not use any other tool or context.`
   In Context Router, follow [the consent steps](#reviewing-a-claude-desktop-request).
   Approve only the displayed preference. Context Router checks the 60-second
   pairing limit when it accepts the code. The supervisor checks the 12-minute
   session deadline at the approval event’s timestamp. Keep the code private.
2. `Use only DEMO. Call read_demo_preference once with no arguments. Show the exact tool result and stop. Do not use any other tool or context.`
   Compare the tool result with Marina's displayed preference and the read in Activity.
3. `Use only DEMO. Call check_demo_work once with no arguments. Show the exact tool result, including any denial, and stop. Do not use any other tool or context.`
   **Work check only.** Leave access active. Confirm **REPLY 3 DENIED**,
   a denial without work details in Claude and **Work context denied** as
   the third Activity event. Pause here for the operator to confirm all three.

**Revoke locally in a separate step.** Send no prompt. Click **Revoke access**
in Context Router. Wait for **Access revoked**, **No access** and four Activity
events on the original permission. The operator must see **REVOCATION CONFIRMED**
before entering step 4. This signal follows the third reply, the refreshed screen
and a comparison against committed Activity using the owning SQLite connection.
It never arms another call. If the signal is missing or the supervisor reports
**REVOCATION UNCONFIRMED**, [stop and restore](#stop-and-restore).
Never use step 4 to poll for confirmation.

4. `Make a fresh call to read_demo_preference on DEMO once with no arguments. Report only the new tool result, including any denial. Do not reuse earlier answers or call another tool.`
   Require a new denied request under the same permission. A remembered answer or a model statement alone proves nothing about access.

After all five Activity events appear, enter `x` and Return in the operator Terminal. Require **CLOSED 4 4 COMPLETE**. A discovery-only close reports **STOP** and supplies no live trial evidence.

### Revoking early

You can revoke as soon as access is granted. If you revoke before Context Router accepts the work check, the demo cancels any armed step and closes the listener and all demo connections. The window shows **Access revoked**, **No access** and which check was next. Activity contains approval, any admitted preference read and revocation on one permission. An admitted read may already have returned data.

Stop prompting. The operator waits for **EARLY REVOKE VERIFIED**, which requires the updated screen and matching committed Activity. Close the window or enter `x` and Return, then [restore the client](#stop-and-restore). The original deadline still applies. The supervisor reports the observed request and reply counts with **STOP** and exits with status 1 even after an orderly early stop. This marks an incomplete trial. Verify process and listener shutdown and release of the ownership marker separately. Never arm another step or count a missing denial as verified. If the screen or signal is missing, follow the stop procedure and check the stored outcome after shutdown.

### Stop and restore

On completion, cancellation, timeout or mismatch, stop prompting. Revoke if active and reachable. Close the control page to end access. Quit Claude completely. Require a clean controller exit, no relay or listener and a released ownership marker. If shutdown is uncertain, isolate the connector with Claude closed, preserve the failed instance and investigate. Never force its lock open.

With Claude closed, verify that the temporary map still matches the exact expected entry. Restore the saved server map (or its prior absence) in the **current** configuration, preserving unrelated edits. Use the same guarded write and recheck the result. If the map changed or restoration is ambiguous, leave Claude closed and resolve the conflict with the operator. Never overwrite intervening settings with an old backup. Verify the temporary entry is gone and retained entries match. Do not restart Claude just to check cleanup.

After clean shutdown, reverify the same artifact and use `run_profile_review open` in the same Terminal. Require **Awaiting request**, **No access**, unchanged Marina Activity and empty Rowan Activity. Close the page again. Compare sanitized counts of distinct tool requests and replies with the decisions observed on one permission. A completed trial has five events. A verified early stop has two events before the preference read or three after it. Keep receipts and private evidence separate. Share no raw client logs, chat, codes, local paths or identifiers. A missing observation stays unverified.

## Offline verification

On an Apple Silicon development Mac with the [pinned workspace toolchain](../../../../README.md#contributor-start), installed workspace dependencies, Apple command line tools and the repository’s Playwright Chromium already available, run from the repository root.

```sh
node --test apps/desktop/test/profile-*.test.mjs
node --test apps/desktop/test/native/profile-peer.test.mjs
node apps/desktop/test/offline/profile-journey.mjs
node apps/desktop/test/offline/profile-supervision.mjs
```

The focused tests check both deadline clocks at approval, denial before the approval write, incomplete discovery, lost peers and call ordering. They cover early revocation before and after the read, stale screen updates, late write callbacks and mismatched histories. A staged SDK run revokes with step 3 armed, checks the visible stop notice and closed transport, then verifies the exact three events and no access on reopen.

The supervision test uses fresh staged instances and local SDK clients. It holds the approval response while a user revokes, checks duplicate input, delayed revocation delivery, visible confirmation and the separate fourth command. A separate supervised instance checks that an early fourth command stops with **REVOCATION UNCONFIRMED**. Ordinary sessions exercise rejected, stalled, superseded and falsely acknowledged requests. The tests also check the displayed and stored reason when a pending revocation blocks transport. It checks preflight refusal, delayed save acknowledgment, verified discovery, rejection of an unverified socket and an unsolicited read, pairing on the second peer, stopping when that peer disconnects, an idle peer leaving, a third peer joining, denial, revocation and locked reopen. It uses a simulated operator stream. Neither a real client nor an interactive Terminal is qualified by this test.

The profile journey builds a new private trial directory, stages the pinned Node executable, reviewed modules, strict request parser, Playwright dependencies and native programs, and binds inputs to a SHA-256 receipt. The integration driver runs under the staged Node with a clean environment. It opens the installed management screen headlessly. An MCP SDK host running in a separate process launches the staged stdio relay, with no Claude, provider, account or key. The test compares actual tool responses with the screen and both saved histories. It also checks the save badge, persistent draft errors, delayed decisions and profile switches, restart, narrow layout and access loss when the management document stops acknowledging updates. The relay permits pipes and local stream sockets for standard input/output. Tests exercise inherited IP socket refusal on both descriptors.

The journey and each of the four supervision suites use separate private directories. A suite passes only when its expected outcomes, including deliberate refusals, are verified and the browser, clients and driver have stopped. Each passing run records its result, keeps both histories, its receipt and any screenshots, and removes its own staged Node and dependencies. Earlier suites may already be compact if a later suite fails. Set `CR_KEEP_TEST_ARTIFACTS=1` before running for a complete replayable copy. See [synthetic test retention](../../../useful/INSTALLED_MAC_APP.md#synthetic-test-retention).

The simulator exercises the same consent document as the intended Desktop flow. Check the disclosures with both profiles, decline, incomplete and stale codes, explicit keyboard and pointer approval, fresh denials and the displayed permission against saved Activity. Check the controls at desktop and narrow widths. Exercise blocking before the first approval, saving during access, denial of a repeated pairing request on the ended connection, fresh approval on a different connection, blocked sensitivity, deletion, recreation, locked reopen and expiry using a simulated clock in the isolated test process. Compare both stored histories. The portable suite also interrupts an isolated save after uncommitted bytes reach the database file. It checks for the rollback journal, the original value, rule and generation, a single interruption on the original permission and a locked reopen. Separate tests reject a real Activity insert and refuse damaged definitions, grants and Activity sequences on clean open without rewriting the stores. Screenshots show synthetic examples with no code entered. They establish no live identity or delivery.

### Recovery after interruption

Normal shutdown ends access and closes the listener before releasing ownership. Use `open` only after clean shutdown. If the owner died, preserve the instance and check the original artifact and receipt first. With no client connected, use `run_profile_review recover` from [the same verified setup](#prepare-a-fresh-instance) only for that failed synthetic instance. Never remove a marker or journal manually.

[Recovery](../../../../apps/desktop/src/profiles/history.mjs) requires a dead owner PID, a matching private registry and file identities, exclusive SQLite ownership of every profile, valid schema, records and Activity. SQLite may recover its own rollback journal. A matching stale socket is moved aside. An unfinished approval receives one interruption event. Recovery starts locked, never repeats a call and never reconstructs authority. PID reuse, a damaged marker, an unknown endpoint or uncertain data must stop the attempt. Keep failed roots separate. Power loss, cross-boot recovery and distribution qualification remain untested.

Some startup interruptions leave no safe automatic recovery path. These include a partial initial store or ownership marker, a leftover `.next-*` marker during replacement, or a socket created before its identity was recorded. Preserve that directory and start a fresh demo. A complete dead-owner marker with no socket can still pass explicit recovery. SQLite may replay a rollback journal before logical checks finish. The unchanged-file checks on clean open do not apply to interrupted writes.

## Open alignment decisions

1. **1A · Authenticated local access.** [Draft 4 §10.1](https://github.com/loyalagents/hcp-spec/blob/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad/spec/2.0-draft-4/specification.md#101-scope) qualifies stdio only for First-Party. A bridge holds its own grant. Approval through the provider under §13.7 does not remove Provider Interop requirements for external operators. [Desktop may share configuration across surfaces](https://code.claude.com/docs/en/desktop#mcp-servers-from-the-claude-desktop-chat-app). The Claude label is descriptive. Scope approval to the selected connection. Revisit identity evidence, recipient disclosure, re-pairing and test coverage when the orchestrator settles 1A.
2. **1B · External processing.** The [#56 resolution](https://github.com/loyalagents/hcp-spec/issues/56) leaves the pinned rules unchanged. The local HCP review grant permits local use only. A separate consumer account does not prove an instructions-only processor relationship. A tool result can already cross operators. [P3](../hcp-app-migration/README.md#p3-connect-claude-desktop-and-claude-code) tracks the pending #114 experiment. Review operator evidence, onward sharing, use deadlines, reporting, revocation notices and reapproval before external access. Never import these local approvals as HCP grants.

Return to Lucas before any new Desktop setup or live prompts. Recheck the exact artifact, executable, host, destination, account, model, tools, time, data and retention, and how the temporary change will be reversed. The first discovery connection closed early for an unknown reason. A repeat stayed connected until normal quit after 20 seconds. Stop on loss of the selected connection or any mismatch and require fresh approval. Do not use the developer test runner as a live launcher. Preserve all previous artifacts and unrelated configuration.

## Checkpoint 1 review and integration boundary

The coordinator was the sole writer. For the original profile implementation a separate plan reviewer and two fresh final reviewers covered authorization, persistence, UX, packaging and the Mac relay. All requested inherited models at extra-high effort. Effective settings were not independently exposed. The review led to distinct revoked-work and revoked-preference events, persistent invalid-code feedback, refusal of inherited network sockets, a control-screen watchdog, explicit cleanup on audit errors, and new transport ordering and isolation tests.

The consent update received a separate plan review and an independent review of the screen, browser test and this brief. Both roles requested inherited models with extra-high effort. Effective settings were not independently exposed. The review led to separate code entry and approval, narrow-screen checks and clearer guidance on expiry. The offline Mac run matched the previous discovery build’s staged files except for the consent document. The permission controller, relay and stored event format are unchanged.

The branch incorporated main through [#247 at `466c0576`](https://github.com/loyalagents/context-router/commit/466c0576d8e7f93d019dbc3d6140d98a024a463b). The additional Desktop MCP suite runs in a separate Jest wrapper alongside the existing test pairs. The shared contract inventory retains the main branch entries. [PR #248](https://github.com/loyalagents/context-router/pull/248) records the reviewed head, GitHub test merge, CI results, Mac checks and final receipts. The offline journey exercises the staged modules and SDK host. It does not qualify the standalone command line, OS signal recovery, ordinary release package, human AppKit experience or a new live connection.

## Checkpoint 2A review and handoff

[PR #252](https://github.com/loyalagents/context-router/pull/252) merged
at `2005d809`. Its handoff records independent review and checks of the
editable fictional examples, including the staged Mac journey. This was
offline work. The supervised trial in #248 remains bound to its earlier
build. Neither the HCP pin nor the ordinary installed app changed.

The [follow-up in #261](https://github.com/loyalagents/context-router/pull/261)
integrated [the documentation cleanup in #259](https://github.com/loyalagents/context-router/pull/259)
at `7e5f9b95`. The [trial receipt](#checkpoint-2a-follow-up-evidence) belongs
to the staged build. The follow-up PR records the integrated source, independent
reviews, focused Mac checks and CI results.

The product owner separately approved the offline exercises through
[Phase 6](#phase-6-supervised-dashboard-relay) and one subsequent
[dashboard trial](#checkpoint-2b-trial-evidence). Neither approval carries
forward. Require D3 erasure before personal expansion and CR-Q9 before
sensitive real data. See the [open alignment decisions](#open-alignment-decisions)
before treating any external party as an HCP recipient.

The ordinary menu, distribution, human acceptance and further demo polish remain separate. Keep sharing reports, damaged-policy export, portability and remaining Activity work with their owners. C9 owns formal discovery and Provider Interop qualification. Revisit the local permission design when 1A and 1B are resolved. No grant migration, API-key path or new Claude Code trial is part of this checkpoint.

## Checkpoint 2B offline dashboard

The original two-tool fixture below remains separate from the [three-tool relay](#phase-6-supervised-dashboard-relay).

**Scope.** [#261](https://github.com/loyalagents/context-router/pull/261) at
`6857b80f` was the starting point. The C8d owner integrated the local backend,
dashboard, test fixtures and HTTP inventory on `codex/c8d-2b-synthetic`.
See the [validation policy](../../../useful/AGENT_WORKFLOW.md)
and [local UI prerequisites](../../../useful/LOCAL_UI.md#automated-and-human-validation).
The [HCP pins](../../../useful/HCP_INTEGRATION.md#reference-baseline) and
[1A and 1B decisions](#open-alignment-decisions) are unchanged. This permission
has no HCP grant or onward-sharing authority.

The [browser fixture](../../../../apps/web/test/browser-fixture.mjs) creates a
fresh local identity and SQLite database. It starts the regular dashboard with
no model and no provisioned MCP clients. This test injects the two-tool
[in-memory peer](../../../../apps/backend/test/local-ui/synthetic-peer.cjs).
The installed and ordinary launchers have no switch for this. The 2A
profile registry, Mac relay and supervision script stay separate.

1. In the fixture, create a global, non-sensitive text definition named
   `response.format` and manually save a fictional preference. A second
   fictional work field remains private.
2. The simulated connection calls `request_access`. Under **MCP Clients →
   Temporary sharing**, enter its eight-character code within one minute.
   Review the exact value and decline or explicitly allow repeated reads
   for up to 15 minutes. The code only correlates the request.
3. Only that connection can call `read_preference` for the approved value.
   Neither tool takes selectors. There is no search, enumeration, write,
   renewal or ordinary bearer. Other independently provisioned clients would
   retain their own policies.
4. Revoke, then try a fresh read. No prior copy can be recalled. A new
   request, review and approval are needed even on the same connection.
   A failed or lost response calls for checking current status. Never replay
   a decision automatically.

### Boundaries and verification

- The [management route](../../../../apps/backend/src/local-ui/local-ui-http.ts)
  accepts authenticated same-origin browser POSTs to `/api/local/mcp/temporary`
  when temporary sharing is enabled. The later supervised dashboard also
  uses this route. Status, review, approve and revoke use distinct
  exact bodies. The reviewing browser session must approve. Logout, timeout,
  peer loss and shutdown end authority. Closing a tab alone is not logout.
- The [controller](../../../../apps/backend/src/local-ui/temporary-sharing.ts)
  holds authority only in memory. The [SQLite adapter](../../../../apps/backend/src/infrastructure/storage/sqlite/sqlite-temporary-sharing.ts)
  requires the exact owner, definition, active global row and dashboard
  attribution. A name or user source alone is insufficient. One pinned
  connection compares its own SQLite data version across transactions.
  Any other connection's commit, even unrelated work or an edit followed
  by undo, conservatively ends pending and active access. This tradeoff
  avoids changing the installed schema. Never compare versions across handles.
- A read requires a committed admission event. A one-use continuation
  rechecks the same permission and saved state under a writer reservation
  at synchronous SDK handoff. Admission does not prove delivery. A different
  transport needs its own handoff analysis. Failed history writes stop access,
  including when the revocation receipt cannot be saved. Inspect the latest
  30 events by time and permission prefix. The events contain no preference,
  code or prompt. Existing preference audit snapshots and backups can retain
  values. Reopening or restoring history gives no temporary access.
- With pinned dependencies and both apps built, run from the repository root
  `pnpm --filter backend exec node --test test/local-ui/temporary-sharing.test.mjs test/local-ui/http.test.mjs test/local-ui/sessions.test.mjs`
  and `pnpm --filter web exec node --test --test-name-pattern='temporary sharing' test/permissions-browser.test.mjs`.
  The latter drives one isolated Chromium journey. Storage tests cover
  contention, failed commit, interrupted handoff, edit and undo, disconnect,
  restart and matching-pair restore. The PR records exact revisions,
  independent findings and CI. Plan and final reviewers requested inherited
  model and effort settings. Effective settings were not independently exposed.
  Plan review identified SDK scheduling and human attribution as required checks.

## Phase 4B synthetic logical removal

[PR #264](https://github.com/loyalagents/context-router/pull/264) merged the
dashboard exercise at `eebd8e27`. The 4A inventory identified two stores.
Clearing a dashboard preference leaves snapshots in preference history.
Withdrawing an HCP entry keeps versions, evidence and potential replay data.
4B starts at `7005f84e` and tests each store independently. There is no
shared identity, cross-store delete or new assistant capability.

**4B.1 · Contract.** Only a person can review one eligible item and confirm
once within 60 seconds under the same authority. A changed target, expired
session, ambiguous scope or missing proof must stop the operation. Review
alone has no effect on access. A completed removal means the selected item
and its tracked copies are unavailable in the current logical database,
including after clean reopen. Activity retains attribution and outcome.
If a reply is lost, inspect the current state before deciding what to do.

**4B.2 · Dashboard.** In the [offline exercise](#checkpoint-2b-offline-dashboard),
choose **Review removal** in Temporary sharing. The browser session uses
`/api/local/preferences/removal` separately from MCP sharing. Check the exact fictional
value and choose **Remove from this fixture** or **Cancel**. Confirmation
ends pending or active sharing and blocks queued replies. It clears the
selected row and its before, after and metadata snapshots in one transaction.
The same transaction records a user deletion in preference history. Activity
displays that domain event without inventing a tool call. Other preferences
and the definition remain. A failed transaction rolls back
the database changes and ends in-memory access. Complex suggestion histories
are outside this manual preference path.

Review and confirmation require a single identifiable personal
`response.format` history. Changing the scope back to global can leave a
location preference in place. Any other row under the same personal
definition prevents removal, even after clearing history. The app also
refuses removal when history shows a deleted copy, an archived definition
remains or ownership is unclear. It leaves those copies in place. An
independent system-defined preference keeps its own value and history.

**4B.2 · HCP experiment.** Only a fresh test store created and reopened with
`logicalRemoval: true` accepts the
[separate layout](../../../../apps/backend/src/infrastructure/hcp-experiment/logical-removal.ts).
The test calls human management methods directly. No client route or public
hard-delete success is available. The transaction removes the selected
versions, policy rows, confirmations, references and linked proposal. It
retires temporary management work, pending consent reviews and audit cursors
across the fixture. Expect to review unrelated pending work again. It clears
the original bootstrap bundle when a seeded entry is removed. Eligible
consumed reviews for independent keyed writes retain their recovery path.
The operation refuses linked or quarantined entries, uncertain receipt
ownership and active client grants narrowed to the selected ID. Resolve
those grants separately before reviewing again. Historical links persist.
A past conflict or supersession can therefore make an entry permanently
ineligible under this design, even after revocation.

For [Draft 4](../../../useful/HCP_INTEGRATION.md#reference-baseline) §§5.4.2,
5.6, 8.2 and 9.6, the exercise preserves event identifiers, timing, participants,
versions, purpose and unrelated outcomes. It drops copied detail and affected
bundle digests. Revision and withdrawal reasons use the prescribed literal
`redacted on hard deletion`. The internal `context.logicalRemoval` event
lists changed event IDs. The literal describes the redaction convention.
It does not certify permanent deletion.

**4B.3 · Reuse and verification.** The synthetic dashboard adds a narrow
SQLite guard on confirmation. After removal, the same personal field cannot
be saved globally or at a location, even after a scope change or definition
replacement. The guard also blocks a global save that falls back to a system
definition. Independent system location preferences remain separate.
Ordinary launchers reject the extended layout. A disposable fixture with
the previous global-only triggers cannot reopen on this version. Use a
fresh fixture and preserve the previous one.

The HCP fixture retains the erased ID and a consumed operation key with
identifiers and outcome only. Exact and changed retries cannot obtain
a prior result. This includes queued retries.
An original create, revision or withdrawal that committed before removal
can still report HTTP 200 on its original channel with only
`{"outcome":"committed","representation":"not-included"}`. Queued reads
remain blocked. Old reviews lose authority.
A new mixed import discards the removed ID's content before saving the
review. It preserves all subject IDs for attestation, including historical
versions, and can still admit an unrelated entry. A copy supplied
under a different identity is outside this ID-based check. After a removal,
unsupported source audit or delegation attachments return the specific
blockers without a stored review, approval token or apply form.

Use the [dashboard checks](#boundaries-and-verification) above and
`pnpm --filter backend exec jest --selectProjects local-database --runInBand --testPathPattern=local-database/hcp-experiment/`
with the pinned toolchain, frozen dependencies and compiled backend.
The [write tests](../../../../apps/backend/test/local-database/hcp-experiment/writes.spec.ts)
check logical rows, mixed import, retries, failure rollback and reopen.
The [sharing tests](../../../../apps/backend/test/local-ui/temporary-sharing.test.mjs)
cover stale edits, queued reads, session and transaction failures. The PR
records revisions, independent review and CI. Reviewers use inherited settings.
The effective model and effort were not independently exposed.

**Remaining 4B limits.** Client-supplied `purposeDescription` in read Activity
can contain quoted text. The fixture retains that field. Clarify audit
retention and redaction against the pinned draft before any stronger
claim. Linked-entry removal, resetting the extended HCP store and restoring
an extended dashboard backup remain unresolved. Ordinary schema checks
can reject those layouts.

Earlier replies, exports, backups, journals, free pages,
old stores or restored copies may still contain the value. Phase 4B does
not test or guarantee physical erasure, backup recovery or recall. Return
to the product owner and [HCP coordinator](README.md) before expanding scope.
D3 remains open before personal data. CR-Q9 also remains required before
sensitive real data. No client changes, live use, Mac qualification, host
identity, provider behavior or conformance claim is authorized here.

## Phase 4C.2b synthetic recovery

[PR #267](https://github.com/loyalagents/context-router/pull/267) merged 4B
at `89999a1d`. The 4C.1 exercise found that an earlier in-memory copy could
offer Beacon 27 for a new review without reviving permission. An old backup
can pass integrity checks despite a later removal. The 4C.2a storage and
authority reviewers agreed to verify copies without restoring them. A
separate record must survive outside the copy. If proof is missing, leave
the fixture locked, even if that costs access to unrelated preferences.

**Dashboard.** The [test profile](../../../../apps/backend/test/local-ui/recovery/profile.mjs)
runs the existing sharing controller and SQLite removal transaction. It has
its own incompatible layout from creation, a credential-free identity
witness and one eligible removal per profile. Only the test parent holds
the original profile and file bindings across child exits. Marina and Rowan
have independent roots and owners. No ordinary app, worker, history clear,
reset or client can enter through this fixture.

The [owner](../../../../apps/backend/test/local-ui/recovery/store.mjs) holds
a SQLite exclusive lock across the session. Each writable session retires
any previous snapshot before opening the source. The only controller runs
synchronously. Confirmation fences queued handoffs and persists intent
outside the database before the removal transaction. Immediately before
commit, the fixture checks that the same session still authorizes both
review and confirmation and that the one-minute deadline has yet to pass.
Once the fixture records intent, sign-out or expiry can lock it permanently
even when SQLite rolls back cleanly.
Acknowledgement follows verification and durable finalization. Reap the
previous owner before restart.

| Interruption | Next admission |
| --- | --- |
| Before intent | Original data, no permission or reusable review |
| Intent without matching commit | Locked, including after SQLite rolls back a hot journal |
| Commit before finalization | Verify operation, item absence, guards, redaction, audit and neighbor, then finish once |
| Finalized before reply | Inspect the existing outcome without replaying removal |
| Missing proof, conflicting owner or damaged state | Refuse admission and preserve evidence |

**Verification only.** [Snapshot tests](../../../../apps/backend/test/local-ui/recovery.test.mjs)
use a closed, pinned source with no provisioned clients or grants. The
[verifier](../../../../apps/backend/test/local-ui/recovery/snapshot.mjs)
requires the original source database and the latest published snapshot.
Losing the source prevents verification. If either file differs at the
final check before publication, the fixture records no approval. A mismatch
at the final check after staging prevents verification and leaves the
existing approval record unchanged. The verifier inspects the fresh stage
read-only and returns only a fixed result.

Success means the selected preference is absent from the live rows and
its tracked history is redacted. Copying the entire SQLite file can carry
the removed text in unused space into **both new copies**, the snapshot
and the stage. Treat both as potentially containing the original value.

The ordinary open checks demonstrate isolation of the fixture layout from
creation. Each copy contains just a SQLite file. [Ordinary restore](../../../../apps/backend/src/infrastructure/storage/sqlite/sqlite-backup.ts)
requires an identity and manifest and rejects this layout before examining
the database. This gives no evidence that restore would reject a valid
older backup after removal. The exercise never activates a copy, issues
credentials or changes the installed backup format. A failed close retains
the owner claim until exit.

**HCP.** The [write suite](../../../../apps/backend/test/local-database/hcp-experiment/writes.spec.ts)
interrupts a child with a hot journal before commit and again in a separate
fixture after commit before reply. Reopen the original pinned store only.
Rollback preserves the original entry and receipt. A committed removal
survives restart, blocks exact and changed keyed retries and rejects that
ID in a mixed import. Independent receipts and entries survive. Ordinary
reset, a moved root and a replacement data file are refused. The HCP lease
cannot detect old bytes written back to the same file. There is no HCP
backup recovery or shared authority with the dashboard.

**Evidence and limits.** The C8d owner is the sole writer for these backend
tests and plans in the isolated `codex/c8d-4c2b-synthetic-recovery` worktree
based on `7f4e3602` and integrated with `13de1287` for
[PR #275](https://github.com/loyalagents/context-router/pull/275).
Use the pinned toolchain, frozen dependencies, generated
Prisma client and built backend. From the repository root run
`pnpm --filter backend exec node --test test/local-ui/recovery.test.mjs test/local-ui/temporary-sharing.test.mjs`
and
`pnpm --filter backend exec jest --selectProjects local-database --runInBand --testPathPattern='local-database/(hcp-experiment/(writes|process)|backup)\.spec\.ts$'`.
The PR records the exact candidate, focused Mac filesystem and process checks,
independent full-diff review and selected Product CI. Reviewers requested
inherited model and effort settings. Effective settings were unverified.

The pinned Draft 4 retry and erasure requirements remain distinct.
Recovery ownership and the choice to lock on ambiguity are application
decisions. No new upstream proposal or pin change follows from these tests.
They assume a trusted owner and parent. Whole-machine rollback, arbitrary
tampering, physical erasure, power loss, installed recovery and personal
use remain unqualified. Keep D3 and CR-Q9 with the HCP coordinator.
Stop before expansion, client changes or live use.


## Phase 4C.3 recovery decision

Close the offline synthetic exercise on [#275](https://github.com/loyalagents/context-router/pull/275)
at `dc8a0d55`. Keep the incompatible verification fixture and the HCP store
out of the dashboard trial. D3 still owns irrecoverability across provider
copies and journals, valid old backups, reset and loss of the original,
credential recovery and treatment of audit text, linked records and receipts.
A local removal cannot recall an earlier disclosure. No personal expansion.

## Phase 6 supervised dashboard relay

**Scope.** The developer launcher creates a fresh fictional Marina store
without a profile selector, personal identity, installed launcher or managed
model. It neither configures nor launches Claude. The existing dashboard
is the only permission authority. Offline verification in 6C
uses SDK clients. The [supervised trial](#checkpoint-2b-trial-evidence)
used a separately configured Claude Desktop connection.
[1A and 1B](#open-alignment-decisions) still apply. This local approval
confers no HCP grant, recipient assurance or onward-sharing permission.
Both HCP pins stay on Draft 4. Any new trial needs separate approval.

### 6A · Release and denial

The [controller](../../../../apps/backend/src/local-ui/temporary-sharing.ts)
requires the exact Beacon 27 sentence in a manually saved global text field.
One connection can request once. Enter its eight hexadecimal characters and
approve the displayed value in the same browser session within one minute.
A mistyped code can be corrected while that request is still pending. The
dashboard confirms the mismatch without returning a code or preference,
extending the deadline or granting access. The supervisor still stops if
it observes unknown access. The session ends within 12 minutes of arming
the first request.

The [adapter](../../../../apps/desktop/src/profiles/dashboard-access.mjs)
shares the existing three parameterless tool names. It never opens the 2A
profile registry. The fixed work probe records a scope denial without
selecting, retrieving or exposing the work field.

One read admission consumes the allowance. The one-use callback rechecks
authority and the value under the SQLite writer reservation through synchronous
JSON serialization and socket write. No cached result or retry. A failed or
backpressured write can already have handed off bytes. The monitor checks the
committed events outside that transaction. Admission, a local write and an
observed client result are distinct evidence. A storage failure, timeout or
missing event cannot stand in for a new denial after explicit revocation.
The staged journey verifies a fresh denial after revocation. The first read
has already consumed the allowance. A separate [controller test](../../../../apps/backend/test/local-ui/temporary-sharing.test.mjs)
inserts revocation between admission and release and verifies that the
controller withholds an otherwise eligible read. The relay performs both
steps synchronously. A browser click cannot interrupt that sequence or
recall a reply already handed off.

Access ends immediately on revoke. The controller attributes later denials
to revocation only after SQLite commits the event. If the commit fails,
access stays off, Activity is marked incomplete and supervision stops.

### 6B · Private launcher and supervision

The [launcher](../../../../apps/desktop/src/profiles/dashboard.mjs) uses
a dedicated build of the opt-in native pair, a fresh browser and an ephemeral
loopback dashboard. The browser routes requests to that origin only. The
ordinary MCP listener, model, removal workflow and client mutations are
disabled. No clients are provisioned. The relay receives no dashboard token.
The private receipt binds staged files, browser executable, checkout path,
built backend, Next runtime outputs and lockfile. Dependencies and the local
OS account remain trusted. This is a developer build. It does not establish
package integrity, machine-wide network confinement or host identity.

The operator waits for the saved preference and the dashboard's initial
empty Activity before discovery. Multiple verified peers may list tools.
Arm one step at a time using 1 through 4 on the private control input.
The first eligible requester owns all calls. Confirm displayed approval
before 2 and a read before 3. Check the work denial while access is active,
then revoke separately. Wait for the rendered revocation before arming 4.
Compare the fresh tool denial with the fifth event. End with `x`.
Monitor output contains fixed states and counts. Never copy the pairing code,
unlock value, socket traffic or session data into reports.

Owner loss, a stalled or missing control surface, unexpected calls, permission
changes or evidence mismatch stop the run. A pending revoke suspends transport.
Bind the permission ID at pairing so an immediate revoke can be verified
even before the next screen refresh. Early revocation ends the exercise
without a completion claim. Preserve failed stages. Use a fresh stage
to restart a stopped exercise. Inspect the closed database through
a fresh controller for the same five events, no clients and no active access.
Do not reuse this evidence as proof of an installed restart or backup recovery.

### 6C · Offline verification

Use the [validation policy](../../../useful/AGENT_WORKFLOW.md#validation-and-context-discipline)
and [browser prerequisites](../../../useful/LOCAL_UI.md#automated-and-human-validation).
Start from a clean isolated checkout with the frozen dependencies, pinned
Node and pnpm, generated Prisma client and built backend and web. The Mac
journey also requires Apple Silicon, clang and the pinned Chromium build.

```sh
pnpm --filter backend exec node --test test/local-ui/temporary-sharing.test.mjs test/local-ui/http.test.mjs test/local-ui/sessions.test.mjs test/local-ui/recovery.test.mjs
pnpm --filter web exec node --test --test-name-pattern='temporary sharing' test/permissions-browser.test.mjs
node --test apps/desktop/test/profile-*.test.mjs
node apps/desktop/test/offline/dashboard-journey.mjs
node apps/desktop/test/offline/profile-supervision.mjs
node scripts/local-migration/check-contract-baseline.mjs
```

The [offline script](../../../../apps/desktop/test/offline/dashboard-journey.mjs)
uses SDK clients and headless Chromium on two fresh stages. The full
journey corrects a wrong code after a status refresh, then verifies the four
tool results, one permission across five events, shutdown and a fresh local
reopen. The second stage clicks Revoke as soon as approval renders. Expect
only approval and revocation, a disconnected relay, a visible confirmation
and `CLOSED 1 1 STOP` on exit. The [supervisor test](../../../../apps/desktop/test/profile-supervision.test.mjs)
separately forces the exact ordering with no intervening heartbeat.
No assistant participates. Use a separate artifact and return to Lucas before
any setup, discovery in Claude, live prompt or use of personal data.

[PR #278](https://github.com/loyalagents/context-router/pull/278) merged
as `85a68b5b`. The original offline journey passed on `8cc12aa7` after the
pairing timing fix. The final PR head `08221503` passed the full and early
revocation journeys on separate stages. The PR records the independent
reviews, focused Mac checks and CI status. Reviewers requested inherited
settings. Effective model and effort are unverified.

### Checkpoint 2B trial evidence

On 28 December 2026 the operator completed one continuous synthetic trial
on the development Mac. A fresh stage from clean merged source
[`85a68b5b`](https://github.com/loyalagents/context-router/commit/85a68b5b66b04b75d6e27095d0ff17e18609eaa6)
used Node 24.21.0, pnpm 10.25.0 and the frozen lockfile. The verified
dashboard receipt SHA-256 was
`81616525765d34c743d014a56a75310438cd553f5c2173adf0011f76fcd2d0f1`.
The operator used an Incognito Chat in signed Claude Desktop 20.3155.2
and reported the displayed label **Opus 5.6 Medium**.

| Step | Operator observation and local evidence |
| --- | --- |
| Save and connect | The operator saved Marina’s prefilled Beacon 27 response format. Permissions showed **No access** and empty Activity. Two verified relay connections each listed three tools. One connection handled all four calls. |
| Pair and read | The operator reviewed the exact value and approved one read. The tool result matched the saved sentence. Activity showed **Access approved** followed by **Read admitted**. |
| Check work | The third call returned a denial without work details. The operator saw **Work context denied** as event three while access remained active. |
| Revoke separately | The operator clicked **Revoke access** and saw **No access** and **Access revoked** as event four. The supervisor matched the display to committed Activity and reported **REVOCATION CONFIRMED** before the final call was armed. |
| Read again | The operator saw a fresh tool denial. The supervisor recorded a fourth request and reply. **Preference denied after revocation** was event five under the same permission. |

The supervisor exited successfully with **CLOSED 4 4 COMPLETE REOPEN VERIFIED**.
A fresh controller reopened the same SQLite store and verified all five events,
no active access and no provisioned MCP credentials. No staged process,
listener or ownership marker remained. This check covers a clean local reopen.
Installed restart, backup activation and permanent erasure remain separate.

**Client setup and cleanup.** With Claude closed, the setup helper made a
private, byte-verified backup and temporarily replaced the local MCP server
list with one entry. A timestamp precision mismatch stopped the launch check
before Claude opened. The helper rechecked the backup and configuration
and preserved full timestamp precision for later checks. After Claude quit, the
original three server entries matched the backup and the temporary entry
was absent. Unrelated settings had changed and were preserved.

**Limits.** The controller attributed the fresh denial to revocation.
The first read had already consumed the allowance, so this run cannot
show whether revocation alone would have blocked an unused read.
The [controller test](../../../../apps/backend/test/local-ui/temporary-sharing.test.mjs)
separately checks revocation before release. Claude received no HCP grant.
The relay cannot authenticate a chat or remote model.
Claude may send results to Anthropic. Retention, deletion and recall of
earlier replies were outside this trial.
