# Installed Mac Pilot

Status: foundation and assisted alpha kit implemented. The integrated `674750a`
app passed automated installed/replacement/demo/support checks. On October 29 the
user confirmed full demo setup, including Claude Code 2.1.299, Claude Desktop and
Codex connections. On November 1, local synthetic document review/save, separate
narrow personal Claude reads, normal Quit/reopen and idle/explicit recovery passed
on that unchanged app. See the [current acceptance record](../plans/active/colleague-pilot/assisted-alpha.md#personal-acceptance-and-remaining-actions-2026-11-01)
for exact identities and scope, and [migration closeout](../current/LOCAL_MIGRATION_CLOSEOUT.md)
for historical foundation evidence.
This private build has no Developer ID signing or notarization. Reported launch
and bounded personal acceptance do not qualify every recovery scenario,
own-document use or a fresh download/quarantine route. The declared pilot is MacBook Pro
18,2, M1 Max, 64 GiB, macOS 15.1.1 (24B91). Other Macs and native Windows/Linux
remain unqualified. The source/manual modes remain available.

## Choose a demo

| Goal | Procedure and limits |
| --- | --- |
| Use the installed sample | [Historical demo mode](#historical-demo-mode) owns its persistent store and A/B/C setup. The [source example](../../examples/demo-10-2026/README.md) has its own launcher and state. |
| Inspect editable HCP statements offline | Use the [source dashboard](HCP_SOURCE.md) in a fresh synthetic sandbox, separate from the app. |
| Check the Mac HCP provider | [Isolated verification](#isolated-hcp-demo-verification) uses two fixed statements and a local reviewer. The [offline Desktop peer](#offline-desktop-mcp) and [pinned Code check](#repeating-the-pinned-offline-check) require their own test artifacts. |
| Understand the earlier Claude Desktop trials | [Standalone and dashboard evidence](#separate-claude-desktop-profile-demo) covers local permission on staged developer builds. New client setup or live use requires separate approval. |

## Install And Use

Obtain the complete `Context Router.app` and its build receipt from the trusted
local build. Compare the archive's SHA-256 with that receipt before extracting.
The v2 inventory hashes ordinary payload files; mandatory strict platform
verification covers the fixed main executable, resource seal and signed manifest.
Neither an ad-hoc seal nor a colocated receipt authenticates a publisher. New
native candidates reject old v1 manifests; retained old apps keep their own
verifier. Preserve an independently trusted archive checksum and full external
byte receipt. A v2 manifest checksum alone does not pin the final executable or
resource seal: ad-hoc re-signing can change them without changing the manifest.
Artifact-bound execution must also match the complete external byte receipt using
its independently trusted digest. Do not modify anything inside a sealed bundle. The 2026-10-11 Safari-quarantined B archive was
refused as damaged: its executable-only ad-hoc signature does not seal the complete
app bundle. That archive is not ready to share. Do not
disable Gatekeeper or strip quarantine to treat this as a distributed release.

The user selected the unsigned-publisher route. The seal repair and D's scoped
Safari/menu observations are retained in the
[historical record](../plans/active/colleague-pilot/plan.md#d-results-and-review-follow-up-2026-10-12).
The current kit uses the [assisted operator instructions](../../scripts/local-migration/installation/ASSISTED_ALPHA_OPERATOR.md).
A trusted colleague acquisition channel and current downloaded-app acceptance
still need evidence. Keep the source revision,
app manifest, archive checksum and acquisition channel with each handoff. A local
build or extracted temporary copy does not demonstrate downloaded-app Gatekeeper
behavior. Scope remains the measured Mac above; another Mac is a compatibility trial.

The unbundled `legacy-package-manifest.mjs` verifier exists only for explicitly
approved retained-v1 rehearsals with an independently trusted manifest digest.
Remove it when the last approved v1 artifact rehearsal and its callers/tests are
retired together. It is not a production fallback or permission to accept v1 in a
new native candidate.

Place the whole application in a private user-owned location, then open it in
Finder. The installed application bundles Node, the backend, dashboard and selected
native inference runtime. It needs no checkout, pnpm, shell model server or OpenSSL.
The **CR** menu appears and opens the dashboard. Choose **New unlock code…** to
display a one-use code; copy it into the dashboard. Codes expire after five minutes.
**Copy unlock code** deliberately uses the system clipboard; clipboard history
software can retain it. A consumed code must be replaced with a new one.

Closing the browser leaves the runtime and MCP running. **Open dashboard** returns
to it; **Quit Context Router** drains work and stops owned children. No login item,
automatic update, background restart or external-client configuration is installed.
Quit the menu application before offline CLI administration.

The dashboard uses an available loopback port. Personal MCP defaults to
`http://127.0.0.1:8787/mcp`, matching the existing manual setup. An already occupied
requested personal port is refused before managed state is opened. A selected
demo with an occupied demo port can admit the existing quiescent envelope and
offer **Return to personal mode…** without starting demo. There is no fallback
listener or interference with the occupying process. This is a preflight, not a
reservation: a later port race or partial-startup failure can still leave uncertain
state that blocks launch. Freeing a port does not clear an uncertain generation.

## Historical Demo Mode

This candidate implements a separate persistent demo inside the same managed
envelope. **CR → Enter demo mode…** prepares its bundled historical 2024–2025
sample on first entry, then reopens that store on later entries. Current source
builds also include the [fictional I-9 supplement](../../examples/demo-10-2026/README.md#richards-fictional-i-9-demo-details);
older installed bundles keep their old seed until updated. The menu-bar
title stays compact as **CR** in both modes. Its tooltip and accessibility label,
the menu's status line and the authenticated dashboard identify demo mode. The
startup descriptions stay neutral until the mode is admitted. Verified model weights
already installed in the same envelope enable local AI, including smart search,
with fresh inference credentials. Missing or invalid weights keep demo usable
without AI. Demo does not download models; installed model files remain retained. **Return to personal mode…** restores the personal
slot. Quit/relaunch remembers the last successfully selected mode. Each switch
closes existing browser/MCP sessions; use the newly opened dashboard and fresh
client conversations.

Model reuse is scoped to the selected managed envelope. Opening the `.app`
normally uses the default envelope; a separately supplied `.command` launcher
may explicitly select an older trial envelope. Check which entry point/root the
helper configured before assuming that an earlier download is available. The
October 27 report found retained weights in a different trial envelope, with no
deletion reported; it did not demonstrate automatic migration between roots.
Do not move or merge managed directories to make the two entry points agree.

If the selected envelope has no model, the disabled download action in demo is
intentional. Use **Return to personal mode…**, explicitly download the model in
that same envelope, then **Enter demo mode…** and unlock the current dashboard.
Choosing a different envelope can require a separate download; the helper should
first establish which installation the user intends to use. No reset is needed
merely to diagnose a missing model.

Look for **Synthetic demo** in the sidebar. Use **Context** for memories,
**Connections** for assistant access and **Activity** for requests and changes.
Expand **Demo walkthrough (optional)** on Connections for the five-step script
and copyable prompts. **More tools** opens Profile, Memory fields and Form Fill.
In earlier builds with personal-mode navigation, look for the demo banner and
the walkthrough below the dashboard.

**Reset sample data…** confirms creation of a new store/principal with the
bundled sample (192 active memories in current source), definitions/import history
and fresh A/B/C credentials.
Later changes, custom clients and grants do not carry forward. Old stores/exports
and isolated provider login profiles remain retained. Reset is not secure erasure.
Use Clear memory or Clear history only for their separately described behavior.

New installed-demo generations classify all 25 active health memories as
Sensitive and preserve the other reviewed labels. Demo agents begin without
sensitive access. In **Connections → Edit access**, choose the agent and click
**Allow sensitive reads for 30 minutes**. This permits sensitive reads within
that connection's saved scope, for all chats using it; write access and explicit
denies stay unchanged. The expiration time and **End access now** show the
allowance. Ending access affects future requests, not information already returned.

The server enforces expiry even if the dashboard closes; restarting Context Router
ends the allowance. Relevant connection/permission changes also invalidate it.
Activity shows grant/end events for this app session. Demo request **Details**
offer Request and Response JSON with Copy, retained in bounded session memory;
older or oversized bodies are explicitly unavailable. Existing generations keep
their sample and saved permissions; reopening does not upgrade them. Use a
separately prepared fresh synthetic generation for the new demo. Source changes
do not qualify an older installed app or authorize resetting an existing store.
Controlled sample preparation failure offers explicit return or fresh retry.
A selected demo whose receipt/prepare validation fails, or whose application
fails with acknowledged drain and proven child/lock settlement, offers only
**Return to personal mode…** or Quit. This retains the demo for inspection;
return requires an available personal port. Uncertain ownership, pending
operations, malformed installation metadata and unacknowledged partial startup
remain refused and retained. Do not clear journals or profile guards.

**Demo setup…** groups **Codex · Agent A**, **Claude Code · Agent B** and
**Claude Desktop · Agent C**. A/B offer **Sign in**, **Open** and **Choose
executable…**. Sign in/Open asks for explicit provider consent, revalidates the
qualified native CLI and opens a fresh Terminal document. Continue in Terminal;
opening it does not confirm login or an assistant connection. Start a fresh
conversation and check the assistant's own MCP status. The picker remembers only
the qualified canonical path/hash/version for this installation and vendor; it
is checked again on every action. It never adopts personal login or MCP settings.

**Copy sign-in**, **Copy launch**, Desktop's **Copy setup command** and **Copy
status** remain secondary Terminal fallbacks. Copy reports success/failure and
keeps the panel open. Every action binds the root, store, runtime generation and
endpoint captured by the panel. Changed/stopped context refuses; reopen the panel
for current actions. While an inspect/prepare/apply helper is outstanding, native
mode/reset/restart actions are disabled and refused. **Done** can close the panel;
the menu still owns that finite operation. Reopening the panel shows its completed
Desktop outcome for the same demo. A hidden prepare requires a fresh visible
prepare/review; no old proposal or closed-Desktop confirmation is restored.
Normal Quit settles its exact owned helper group before stopping the guardian.
If ownership becomes uncertain, polling stops and actions remain blocked. Quit
offers **Cancel** by default or explicit **Quit and retain state**; this stops the
local runtime without further helper signals or claiming setup finished. The helper
may still finish changing Desktop configuration. Keep Desktop and config editors
closed, and inspect retained state before opening Desktop or retrying. Interrupted
apply can retain its guard, proposal and backup; never delete a guard or replay an
uncertain mutation. Restart is not automatic recovery.

The sidebar demo preview adds **Connections → Open Claude Code**. On first use,
choose a separate demo project folder. The app remembers it; **Change project**
opens the picker again. Terminal checks the isolated Claude demo sign-in, signs
in only when needed, then opens normal Claude coding tools with the current demo
MCP configuration. The dashboard button is the explicit provider action; no
provider authentication is inspected just by loading Connections. The retained
qualified Claude 2.1.299 executable is discovered automatically where available;
**Choose executable…** in the native panel remains the fallback.

Coding launches explicitly enable the named coding tools, including Bash and
WebFetch, and select Claude's `default` permission mode (normal prompts). Only
`context_router_demo`'s `searchPreferences` and `listPreferenceSlugs` are
preapproved for seamless reads; Context Router's actual grants still apply. Bash
and mutations are not preapproved. The restricted profile's implicit tool
defaults are insufficient. Project paths are
canonicalized; invalid selections show a native explanation and do not replace
the previous valid choice. The picker can stay open without a launch timeout.
Each chat receives a short private `/private/tmp/cr-code-*` directory for tools
that create Unix sockets. It is retained because project jobs may outlive Claude.

The dashboard distinguishes native handoff, sign-in, and recent successful context
reads by the exact B credential. A recent read is not a live connection indicator
or proof that one particular Terminal session made it. **Open Claude Code** starts
a fresh chat once setup finishes; earlier chats can stay open. Chats share the
isolated demo sign-in and B credential. Setup/sign-in is serialized, while each
foreground chat has its own invocation guard. After restarting Context Router,
open a fresh session from Connections for the current endpoint. Requests cannot
be replayed. Interrupted/uncertain invocation guards remain retained; uncertain
setup blocks further setup. A retained older A or B guard allows only an already
initialized, verified signed-in profile to be reused, never new login or profile
creation. Legacy native-panel A and B actions still hold the setup lock for their full
invocation; use Connections for overlapping chats. Normal coding can create independent project
processes such as dev servers; Context Router Quit does not stop them. This flow
is a synthetic demo preview; live sign-in and coding acceptance remain a human
trial, not broader personal-mode onboarding qualification.

Connections has **Codex** and **Claude Code** tabs. The browser tab remembers its
selected assistant across navigation and reload. **Open Codex** remembers a separate project choice, checks the
isolated demo ChatGPT sign-in, signs in only when needed and opens normal coding
in Terminal. It requires the qualified native Codex 0.160.0 executable. Coding
uses workspace-write sandboxing and on-request approvals; context mutation also
requires approval and the current Agent A grants. Shell commands exclude the MCP
bearer token from their inherited environment; this is not a same-user filesystem
isolation guarantee. Several fresh Codex chats can
stay open together. Their recent Activity uses the A credential, separately from
Claude's B credential. Choose a project without its own `.codex/config.toml`;
the demo ignores parent project configuration and never edits existing settings.
The native picker/inspection remains one operation at a
time; switching assistants never transfers a launch result or login profile.
The same picker validation, retained short per-chat temporary directory, interruption
feedback and persistent launch-error behavior apply to both assistants.

Review access opens the exact assistant's drawer with fixed Preview, Save and
Cancel actions. Returning to the window refreshes saved permissions while preserving
the draft; detailed scope and rules are under Advanced. **Blocked** is the value
access maximum, not revocation of the separate field-management maximum. Its
remaining capability is shown explicitly and still obeys scope and database rules.
Visible Assistant access activity refreshes automatically on the first page,
pausing while filters are edited, details are expanded or older pages are loaded.

The latest chat's confirmed exit and interruption have separate dashboard
messages. Uncertain invocation guard evidence remains retained; interruption
status is not proof that all child jobs stopped. Interrupted sign-in has its own
message without clearing uncertain setup guards. Launch errors remain visible
until an explicit retry or a newly observed request supplies updated launch status.
Context quietly reloads values and field definitions on focus/return when no
memory edit is open; an in-flight passive refresh is cancelled when editing
starts. Selection stays on the displayed memory while it remains in the results.
New-memory drafts retain their field definitions until Clear or successful save.
Background failures show a muted stale-data notice with read-only retry. This
improves freshness but does not provide simultaneous-edit conflict detection.

Terminal handoffs use unique private retained `demo/launch-requests/.../open.command`
files. They contain quoted helper arguments and no credentials, use a clean
Terminal environment, and are never overwritten, reused or automatically removed.
They are diagnostic records, not proof of client lifetime. External assistants
remain independent of the menu; the app does not close them on reset or Quit.
Run each intended action separately. They use
the bundled runtime and need no checkout, pnpm, handwritten MCP config or copied
tokens. `status` validates native readiness and immutable receipts only; it does
not assert unchanged current memories/grants. Inspect actual state in the app.
After Quit, the same bound command with `verify` runs native offline baseline
verification; edits may correctly cause a baseline mismatch. Offline authority
commands use `--root ROOT --mode demo mcp ...`; other maintenance defaults to the
personal slot, even when demo was selected. Demo recovery/backup/restore is not
exposed. Existing personal restore rules and pending-operation exclusion remain.
Admitted offline commands print their nonsecret mode on stderr; stdout JSON stays
available to scripts.
Rotating or revoking a built-in A/B/C client invalidates its packaged connection.
Reopening preserves that changed authority; prepare/apply does not repair it.
There is no in-place export refresh or rebinding: do not delete, overwrite or adopt
exports. An explicitly confirmed **Reset sample data…** creates new baseline
credentials, but also resets demo edits, custom clients and grant changes; the old
store is retained. It is not a credential-only repair.

The primary story uses Codex 0.160.0 as Agent A and Claude Code 2.1.299 subscription
as Agent B. Install these external CLIs separately. The panel explicitly selects
B's client/auth; A defaults to Codex. Run `login A` or `login B --client claude
--auth subscription` explicitly to establish fresh app-demo provider profiles,
then the corresponding `launch` command for each fresh conversation. Never copy
old demo/personal credentials. Optional `launch B --client codex` and Claude A/B
`--auth subscription` or `--auth api-key` use the same guards. API-key launch
requires the explicit `CR_DEMO_ANTHROPIC_API_KEY` environment variable; inherited
ordinary provider variables are not adopted. Provider sessions may send retrieved
sample context off-device. The user has confirmed live A/B connectivity and an
approved Codex change → fresh Claude Code read → Audit History sequence; the
artifact/version was not independently confirmed for those earlier A/B reports.
The user subsequently confirmed Desktop prepare/apply/connect/read, permission
restrictions, Quit/reopen persistence, reset and return to personal mode for
merged PR #183. On October 29 the user confirmed full demo setup with Claude Code
2.1.299, Claude Desktop and Codex on the current delivered app. The confirmation
does not enumerate every native control or repeat the historical acceptance
matrix; see the [current record](../plans/active/colleague-pilot/assisted-alpha.md#current-delivery-and-demo-acceptance-2026-10-29).

Discovery accepts the exact qualified native arm64 foreground CLI, rejecting
arbitrary shell/Node/npm wrappers. Use **Choose executable…** to select the native
payload inside an nvm/npm installation when its public command is a script shim;
the app does not execute or interpret wrappers to find it. The CLI fallback is
`--executable /absolute/native/client`. `demo client inspect --client codex|claude`
with the same current binding optionally accepts that path and returns only its
canonical path, hash and qualified version. The helper qualifies pinned
version/isolation settings with empty temporary profiles before using a stable
per-role login. Claude uses its dedicated config and workspace; macOS OS-account
HOME is retained only for Keychain discovery. Background/agent-view tasks are
disabled and behavior-probed. Only this role's MCP credential enters the client.

If the default Claude Code resolves to a newer version, a refusal does not mean
the app lost the connection settings. This alpha qualifies **2.1.299**; the
October 27 default resolved to **2.1.311** and was refused. If a trusted retained
2.1.299 native executable is available, select it with **Demo setup… → Claude
Code → Choose executable…**, then use **Sign in/Open**. Selection/inspection
alone does not prove login or retrieval. The October 29 user report confirms
the connection on 2.1.299; newer versions remain outside this qualification.

The guard covers the qualified native foreground invocation. Normal owned-client
exit is its supported completion boundary; observed ownership loss or abnormal
termination retains refusal. It does not promise arbitrary descendant extinction.
Concurrent raw launches, detached/daemon clients and manually changed executables
are unsupported. A normal nonzero exit can release its exact guard; signal death,
helper loss or replaced records cannot. The app does not stop external assistants
when switching/resetting; old commands remain pinned and become unusable.
The helper announces its preflight checks. SIGINT/SIGTERM/SIGHUP during preflight
are latched; bounded synchronous probes finish before cancellation unwinds and
releases the exact untouched guard. No profile or client session is then started.
Exit a running assistant normally while its helper Terminal remains open. Closing
the Terminal or killing a client can leave uncertain lifetime evidence: retain the
guard and profile, do not delete/copy them or bypass refusal with a fresh profile.
Demo reset does not reclaim these guards. Explicit recovery with positive lifetime
proof is tracked with the next native assistant-coordination work.

The narrow Darwin Codex Homebrew exception accepts only canonical
`/opt/homebrew/Caskroom/codex/0.160.0/bin/codex` through current-user-owned admin
(group 80) mode-0775 `/opt/homebrew/Caskroom`; all other ancestors/files remain
strict. This trusts local privileged admins and is not publisher authentication
or protection against an administrator changing a binary at execution time.
Generic source/config/proposal paths never use that exception.

For Agent C, **Prepare setup** validates the active generation and writes a
private immutable bundled-Node/bridge snapshot and proposal. The panel shows
create/replace, target configuration/entry and backup effects. **View exact
change…** shows the owned command, arguments and environment without unrelated
configuration or credentials. Close Desktop and all config editors, then check
the explicit confirmation and choose **Apply reviewed change**. Apply is disabled
until that confirmation and cannot replay a submitted proposal. No configuration
changes during prepare/review. The helper compares the exact reviewed proposal
SHA-256 and original config bytes, preserves unrelated settings, backs up the
original and verifies atomic replacement. Start Desktop normally afterward and
confirm its connection in a fresh conversation.

The Terminal fallback `desktop prepare` prints the same safe review, digest and
exact `applyCommand`, including `--proposal-sha256` and `--desktop-closed`. Review
before explicitly running it. The digest option is additive for old CLI callers;
the native panel always requires it. Neither the panel nor apply executes an
untrusted returned command or proposal-selected executable.
Changed config, unknown collisions, stale generations or uncertain application
retain evidence and refuse replay. Start Desktop normally and use a fresh
conversation. The applied entry pins installation, store, endpoint, C client ID,
credential hash and immutable snapshot. A newly started bridge may discover the
current native runtime generation only for that same installation/store/endpoint,
then verify its native readiness challenge. Ordinary Quit/relaunch or Restart at
the same endpoint needs no new apply. After reset or an explicit endpoint change,
prepare/review/apply a new entry. Built-in client rotation/revocation instead
invalidates the connection as described above; prepare/apply cannot refresh its
export. There is no automatic redirection or mutation replay.
Previously applied snapshots retain their old behavior and need one explicit new
prepare/apply to obtain this reconnect behavior. Prepare/apply commands themselves
remain bound to the runtime generation shown in Demo setup.
The envelope and config
must be durable private locations outside temporary directories. Packaged app
bytes may be temporary because snapshot copies are durable. No actual user
Desktop config has been changed by automated implementation checks.
An existing config must be a canonical current-user-owned regular file with one
link and mode **0600**, inside a trusted durable directory. If the Desktop configuration directory is absent, install/open Desktop once. A
typical 0644 config is refused; the helper does not change its permissions automatically.

For an isolated human trial, choose a **fresh durable** root such as a named
private directory under `~/Library/Application Support/Context Router Trials/`,
ending in `managed-v1`, and invoke the exact qualified artifact:

```sh
"$router_cli" menu --root /absolute/private/durable/trial/managed-v1 \
  --ui-port 0 --mcp-port 18787 --demo-mcp-port 18790
```

Choose free fixed alternate MCP ports for a C reconnect trial. Occupied ports are
refused without stopping their owner. Port `0` remains supported, but a different
effective demo endpoint on relaunch correctly requires a new C prepare/apply.

Passing `0` for a port requests an available port. Fixed nonzero choices must
be distinct and free; defaults remain UI ephemeral, personal MCP 8787, demo 8790.
The receipt/panel records actual endpoints, so never reuse old copied commands.
Do not point a trial at personal state or retained source-demo homes. New binaries
upgrade quiescent v1 installation metadata to v2/epoch2; old apps then refuse that
envelope. This is a metadata transition, not a database conversion or permission
to discard source documents, old stores or compatible weights. The unbundled
previous-epoch verifier is restricted to explicitly pinned replacement rehearsals;
production verification does not accept old package epochs.

## Model And Restart

Non-AI preferences, grants, history and MCP remain available without weights.
**Download Qwen3.5 9B model…** asks permission for the pinned Q4_K_M asset from
unsloth on Hugging Face: 5,680,522,464 bytes, about 5.7 GB. Allow at least 6.8 GB
free space. The downloader checks the exact size and digest, restricts HTTPS
redirects and publishes only complete verified bytes. Cancellation preserves
existing assets. No automatic retry, resume, hosted fallback or model substitution
occurs. An explicit new attempt needs another menu action and consent.

Weights live in the managed envelope outside the app. Compatible replacement and
normal Restart preserve them; startup verifies the pinned size and digest before
use. Replacing the app does not require another download of matching weights.
Do not copy manual model sessions or credentials into the managed envelope. A
retained file or synthetic marker alone does not qualify real model reuse.

The 6.8 GB guidance covers the model download, not the entire installation or
replacement. Account separately for downloaded archives, extracted and retained
apps, weights, incomplete downloads, state, logs, backups and credential exports.
Measure retained usage and usage while staging and replacing. Samples establish
an observed maximum, not an exact peak; APFS sharing and links can make logical,
allocated and exclusively used space differ.

If download fails immediately while the dashboard stays ready, the candidate
may predate a change to Hugging Face's CDN redirects. The current pinned URL
uses `us.aws.cdn.hf.co`, an exact host listed in Hugging Face's
[download documentation](https://huggingface.co/docs/hub/models-downloading).
Use a candidate with the updated allowlist; the pinned model size and checksum
remain required. Do not disable verification or edit the installed bundle.

After download, choose **Restart local runtime…** to enable AI. It interrupts
browser/MCP connections, drains and reaps the previous generation, then creates
new private model credentials. When ready, it opens the current dashboard; unlock
there with a fresh code. Restart can change the dashboard's local address, so an
older tab may no longer reach the app. Use **CR → Open dashboard** to return to the
current address rather than trying new codes in that old tab. When an open tab
detects a connection failure on return to the tab or while unlocking, it clears
its browser session and replaces the page with **Dashboard disconnected**, with
no unlock form. Close that tab and unlock the current dashboard. Tabs loaded by
an older app retain the older behavior until closed. A live server rejecting an
expired session still permits a fresh unlock at its current address.
Restart preserves the database, human identity, MCP
credentials/grants and model assets. Reconnect clients and obtain a fresh browser
unlock. Sleep/wake or one-day certificate expiry invalidates AI until an explicit
restart. Native process, shutdown and control-write budgets count awake time, so
system sleep cannot consume the drain allowance. Unlock codes still expire during
sleep. Real sleep during shutdown and reboot recovery remain unqualified; the
clock correction does not repair already uncertain owner journals. The retained
[model E/H limitations](LOCAL_MODEL.md) are not resolved by packaging.

## Data And Offline Administration

The default private envelope is
`~/Library/Application Support/Context Router/managed-v1`. It contains selected
`stores/<id>/data` and `stores/<id>/identity`, models, private session/export files,
ownership metadata and bounded diagnostics. Do not rename, edit or delete its
metadata to bypass exclusion. Source/manual commands cannot open managed roots.
Existing source/manual roots are not imported or modified automatically.

Set the path to your actual application, then use its native executable:

```sh
router_cli="$HOME/Applications/Context Router.app/Contents/MacOS/context-router"
"$router_cli" --help
"$router_cli" verify-package
"$router_cli" mcp list
"$router_cli" mcp rename --id CLIENT_ID --label 'Personal laptop'
"$router_cli" mcp provision --label 'My local client' --out /absolute/private/new-client.token
```

The token export must be absent and have a private parent directory. Use the
existing [manual MCP client setup](MCP_LOCAL_SETUP.md) with port 8787 and that
client's credential. For the source-only Claude Desktop trial, use the
[private-file bridge recipe](MCP_LOCAL_SETUP.md#claude-desktop-assisted-source-bridge-trial);
the installed bundle includes a generation-bound bridge for the demo workflow below; personal Desktop setup retains the source recipe. Browser unlock, human identity, MCP and inference credentials
are distinct. A client credential is not a browser unlock code. Provision/rotate
exports are sensitive; routine menu diagnostics do not contain them. Permission
and grant syntax is unchanged from the existing CLI. The installed wrapper also
provides `mcp rename`, `rotate`, `revoke`, `permissions`, `grant`, `upgrade`, and `inspect ID`.

Rename is display-only and creates no token export. It preserves credentials,
policy, grants and stable history keys, including for revoked instances. Quit and
exclusive-owner checks still apply to this offline CLI command; the browser can
rename while the app runs. Offline rename defaults to the personal store even
when demo was selected. Use `--mode demo mcp rename --id CLIENT_ID --label NAME`
to rename a demo client; the browser edits clients in its active mode.
Inspect the current name after an unconfirmed result
before making another explicit attempt. Pending-store administration supports
`mcp rename` only with the same explicit `--pending-store STORE_ID` selection.

Names are trimmed, nonempty and limited to 64 UTF-16 code units before trimming.
The installed CLI also rejects Unicode control and format characters in MCP
command arguments. This includes the zero-width joiner used in emoji such as
👩‍💻; ordinary non-ASCII names such as `Café 東京 💻` are accepted. To use a name
containing a format character, rename in the browser instead; its name validation
rejects C0 controls (U+0000–U+001F) and DEL (U+007F), a narrower rule. The installed
restriction also applies to provision and is unchanged by rename support.

Back up only after Quit, through the installed command:

```sh
"$router_cli" backup
"$router_cli" restore --from /absolute/private/completed-backup
"$router_cli" --pending-store STORE_ID mcp list
"$router_cli" --pending-store STORE_ID mcp revoke --id CLIENT_ID
"$router_cli" activate-restore STORE_ID --acknowledge-restored-authority
```

Backup reports its completed export path. Restore reports a new pending store ID
and preserves the current selection. Pending restore blocks ordinary startup and
administration. Inspect the pending pair and revoke/rotate restored authority
before activation. The acknowledgment accepts restored data, history, preferences,
human authority, MCP credentials/revocations and grants. `abandon-restore STORE_ID`
clears the pending choice while retaining its files. Never substitute copying a
live SQLite file or silently rolling back to an older backup.

Named `identity recover-initialize`, `recover-rotation`, and
`recover-database-bootstrap` retain the existing recovery rules. `resume-setup`
resumes a verified non-ready pair; `initialize-recovered` is restricted to the
same empty pair after successful named identity or bootstrap recovery. Bootstrap
recovery can be followed by recovered initialization when the original identity
directory was never created, only after proving the existing database has no
principals. Controlled drained preparation failures remain explicitly retryable;
lost completion stays uncertain. None clears an abandoned active
or uncertain owner journal. Preserve that state for explicit diagnosis. Cross-boot
abandoned-owner recovery is not qualified; no automatic repair is provided.

If ownership is uncertain, stop and preserve the app, envelope and diagnostics.
Reinstalling does not clear it. Do not remove journals, claims, exports or compatible
model assets to make launch succeed. There is no personal reset command or designated
reset release in this pilot. Demo reset is the bounded operation described below.

SIGINT (Ctrl-C), SIGTERM and terminal SIGHUP request orderly cancellation of a
running administration or setup child. A matching completion after native-owner
drain and actual normal exit records a failed but quiescent operation, so its
named recovery remains reachable. Late cancellation can report failure after an
operation has already made durable changes, or success after completion was
acknowledged. Cancellation does not promise rollback: inspect the operation's
state and use its named recovery when applicable before retrying. Forced termination, missing/mismatched
completion, malformed private control or lost ownership still preserve uncertainty
and block further commands. Do not delete the ownership journal to bypass this.

After Quit, explicitly remove interrupted model-download stages with:

```sh
"$router_cli" cleanup-downloads
```

This native-only command requires a ready installation, no pending restore, and
proven prior quiescence. It checks the entire model directory before deleting any
file, removes only private owned `.download-<generation>-<random>.part` stages,
and completes an interrupted two-link publication only when both names identify
the exact same pinned model file. Unknown names, unexpected links, symlinks or
invalid metadata cause refusal; preserve the files for diagnosis. The model's
full size/hash verification still runs on restart. This bounded synchronous
cleanup finishes its current operation on ordinary terminal signals; abrupt
termination or an I/O failure after journal publication can retain an active journal and block
re-entry. It does not recover an abandoned active or uncertain owner.

Candidate 05 predates this cleanup journal operation and refuses it. Use the
revised qualified candidate after cleanup; rollback to Candidate 05 is not a
qualified recovery procedure.

### Finder Metadata Refusal

Opening managed directories in Finder can create `.DS_Store`. The envelope root
allowlist and the complete model-cleanup inventory deliberately reject that extra
name; cleanup does not silently remove it. This refusal occurs before changing
the owner journal or deleting download stages.

After a successful **Quit Context Router**, with no installed CLI running and
proven quiescence, inspect only the exact `.DS_Store` in `managed-v1` or its
`models` directory. If it is a regular file owned by your user with exactly one
hard link, remove that single Finder metadata file and retry. A symlink, directory,
different owner, extra link or another unexpected name requires diagnosis instead.
Do not recursively clean the envelope, edit ownership metadata, or use this remedy
to bypass an active or uncertain journal. Keep Finder closed on these directories
while retrying so it does not recreate the file.

## Replacement And Removal

Quit successfully before changing code. Stage and verify a complete compatible
application outside the old bundle, then replace the whole `.app`. Do not merge
files into a running or partially replaced bundle. Retain the previous complete
candidate until verification succeeds. The native inventory refuses interrupted
or altered payloads before Node or database access. There is still a race if code
is modified after verification; a writable local candidate is a trusted local
build, not a tamper-resistant distribution.

Record both source and manifest identities. Back up through the installed command
after successful Quit; retain the managed envelope during whole-app replacement.
Launch the exact verified new app and check preserved data, grants and history.
Retaining the previous bundle preserves evidence; it does not authorize launching
it against newer state. Never substitute copying a live database for backup.

When testing separately named candidates, launch the exact newly verified app.
For example, staging a candidate in `$next_app` does not update an earlier `$app`
variable. Quit the previous CR menu successfully, close its dashboard tabs, and
launch only the new candidate against the same explicit test root.

Compatibility requires the supported platform, management/security epoch,
SQLite/identity formats and every persisted owner-journal operation name. An equal
epoch alone does not make an older candidate compatible; new operation vocabulary
must be included in future compatibility/epoch decisions. The security floor lives outside code and backups and
cannot be lowered by reinstall or restore. Binary rollback is not database
rollback; never launch an older source binary against managed roots.

Default uninstall means Quit, then remove only `Context Router.app`. Keep the
private envelope: reinstall reuses its selected pair, identity, client credentials,
models and backups. There is no destructive personal reset/removal command in this pilot.

## Build And Evidence

Contributors need the repository's pinned Node 24.21.0/pnpm 10.25.0 and the Apple
compiler. Production acquisition inputs must match the reviewed cached archives:

```sh
pnpm --filter desktop package \
  --out /absolute/absent/output \
  --node-archive /absolute/node-v24.21.0-darwin-arm64.tar.xz \
  --model-archive /absolute/llama-b11146-bin-macos-arm64.tar.gz \
  --model-license /absolute/Qwen3.5-9B-LICENSE
```

The packager copies source and dependencies to an isolated build, makes fresh
production builds, writes the v2 inventory and then ad-hoc seals the outer app
without re-signing pinned nested binaries. It verifies the platform seal and
native inventory, records final full-file hashes in external `sealed-payload.json`
and records caller integrity. No bundle content changes after sealing; the final
archive checksum is retained in the build receipt.
Weights are not bundled. The [Step 09 evidence](https://github.com/loyalagents/context-router/blob/7e8f1c5a90084ba6a5623bf48f3c1186fb64422f/docs/plans/active/local-migration/09-installation-and-packaging/implementation.md)
distinguishes deterministic fixtures, installed-artifact checks, live model tests
and unperformed human/signing/platform acceptance. Do not infer one from another.

The additive installed assistant-setup check is
`node scripts/local-migration/installation/assistant-setup-smoke.mjs APP NEW_DURABLE_ROOT`.
Use a new owned private durable fixture directory. It exercises the packaged CLI
inspect and exact proposal contracts, a compiled request writer through the
sealed native wrapper/Node to a synthetic client, and retained requests through
Quit/reopen/reset. It never opens actual Terminal, accesses provider login or edits
personal Desktop configuration. The full installed demo and replacement checks
remain separate; this narrower check does not replace them or human acceptance.

### Installed smoke deadlines

The [installed smoke](../../scripts/local-migration/installation/installed-smoke.mjs)
uses a trusted local test build and fresh synthetic state. It checks four
stages in order. Finishing early never extends the next stage's time limit.

| Stage | Limit | Work covered |
| --- | --- | --- |
| Staging | 3 minutes | Verify the source, save its inventory and verify the first copy |
| Functional | 6 minutes | Exercise the browser, CLI, MCP, permissions, backup and restore |
| Replacement | 3 minutes | Refuse an interrupted replacement, then install and verify a compatible copy |
| Reinstall | 3 minutes | Remove the temporary app, verify durable state, reinstall, reopen and stop |

Shorter operation limits still apply. The runner waits for an in-flight
filesystem operation to settle, then rejects a late result before proceeding.
It never starts a new stage to recover from a timeout. Shutdown and evidence
preservation still run on failure. Inspect `timings` in `receipt.json` for
each stage's limit and elapsed milliseconds. On a test error, `failure.stage`
identifies the stage. The existing `elapsedMs` starts after staging.
Successful [retention](#synthetic-test-retention) runs after the receipt is saved.

## Isolated HCP demo verification

The [C8d plan](../plans/active/hcp-alignment/c8d-offline-recovery.md)
covers a separate launch of the verified Mac binary. This path starts no
personal or historical demo process. It needs ports 19443 and 19444 on IPv4
loopback. The assisted build checks the pinned Playwright Chromium 1243
installation and Homebrew OpenSSL 3.6.0. Keep the private CA local to this
instance. Its seven-day lifetime does not renew on restart. The private
demo root lives under `/private/tmp`. System cleanup or a restart can remove
it sooner. Keep sanitized evidence separately. Do not rely on that location
for durable grant or Activity history.

For an **offline test artifact only**, the desktop packager accepts
`--offline-rehearsal-assets` pointing at the prior package directory instead
of `--model-archive`. It verifies the fixed external receipt, copies only the
listed runtime assets and verifies the normal license and Node hashes. Set
`PRISMA_SCHEMA_ENGINE_BINARY` to the cached, hash-checked Darwin arm64 engine.
The offline variant builds a dedicated automated fixture with a confined
destination, test subscription and controlled host. The ordinary package
does not include the fixture. Never distribute a test variant or attribute its
results to the real host. Keep the bundle, external byte receipt and source
identity together.

The following Mac supervision suite is a **required local check** for
changes to this path. Product CI's desktop and native globs exclude
`test/offline`. After the backend and native builds, run
`node --test apps/desktop/test/offline/hcp-supervision.test.mjs` on the
target Mac with both ports free. The test starts the native supervision
code with disposable fixtures, simulates loss of each process and retains
the uncertain roots. Keep those roots separate from package tests.

Each instance is bound to its package manifest and approval mode. A clean
reopen requires the same artifact. An automated fixture cannot supply a
human approval in a different package. A verified reopen can exit 2 if a
required tool is absent or port 19443 is already occupied before provider
startup. Resolve the cause and repeat `open` with the same package and path.
Exit 1 or an ownership marker means preserve the instance. Never delete a
marker to force a retry. A tool with a changed digest is an integrity failure.

For the manual local review, use the verified ordinary package with its
fixed plan. The legacy offline package uses the controlled fixture instead.
Start with an absent instance name. Preserve the final path for inspection.
Run the second command only after a clean Quit.

```sh
instance="/private/tmp/cr-hcp-$(uuidgen)"
"$bundle/Contents/MacOS/context-router" hcp-demo create "$instance"
"$bundle/Contents/MacOS/context-router" hcp-demo open "$instance"
```

1. Review the two synthetic statements and choose **Sign in** if prompted.
   Choose **Connect**. The owned browser may request another sign-in.
2. Confirm **Context Router · Local review**, **You (local demo operator)**,
   the synthetic review purpose and only general preferences for up to
   900 seconds. Inspect the exact grant before approving. Stop on any mismatch.
3. Choose **Read preference** to search and open its match locally. Choose
   **Check work** and expect 403. **View Activity** must show two reads on
   this grant. Check the entries and purpose.
4. Choose **Prepare fresh check** to clear the display and open this grant.
   Choose **Revoke grant** in the browser, then **Check again** in the app.
   Expect 401 from a new request with the same bearer before it expires.
   Inspect Activity, quit and reopen. Verify two reads and one revocation.

A failed callback may leave an active grant. Inspect **Grants** and **Activity**,
revoke explicitly or wait for expiry, then quit and reopen for another attempt.
Never delete the ownership record to clear a failed close. A clean reopen
retains provider history and restores no chat. The manual path uses a
reviewed static plan. There is no model call, guest launch, free text or
credential prompt. The old live flag is refused.

The [pinned offline check](../plans/active/hcp-alignment/c8c-installed-claude-demo.md#pr-237-review-corrections)
used a separately sealed test artifact, Claude Code 2.1.299 and a local
fake messages service. It exercised preference retrieval, work denial,
revocation and a fresh denial with the original bearer. Keep that evidence
separate from the local client. **Do not supply real credentials.**

### Synthetic test retention

Routine offline runs keep a private record of what passed. A runner may
remove **only its own fresh, verified copies** after all assertions pass,
children exit cleanly and the evidence has been written. This is permanent
teardown of disposable test outputs. No runner scans old directories.
If no runner below supports a one-off check, keep the whole directory for
separate review.

| Runner | Removed on success | Kept in the private run directory |
| --- | --- | --- |
| [Profile journey](../../apps/desktop/test/offline/profile-journey.mjs) | Staged Node and Playwright dependencies | Receipt, result, scripts, screenshots and both histories |
| [Profile supervision](../../apps/desktop/test/offline/profile-supervision.mjs) | Each passing suite’s staged Node and Playwright dependencies | Receipt, suite result, scripts and both histories for each of the four runs |
| [Offline recovery](../../apps/desktop/test/offline/recovery/run.mjs) | Sealed rehearsal app | Inputs, manifest, sealed byte receipt, results and the bound instance at its original path |
| [Fresh recovery batch](../../apps/desktop/test/offline/recovery/fresh.mjs) | Both staged dependency trees once all requested scenarios pass | Deployment metadata and each scenario’s evidence |
| [Installed smoke](../../scripts/local-migration/installation/installed-smoke.mjs) | Temporary previous and reinstalled apps | Original source app at its original path, source inventory, receipt, screenshots, backups and managed state |

Set **`CR_KEEP_TEST_ARTIFACTS=1` before launch** for qualification, named
evidence, manual follow-up or any run that must reopen. Each command prints
its private directory. Before removing anything, the runner saves
`retention-started.json` with the intended targets. This record stays in
the directory. On success, `retention.json` lists the removed targets and
reports `compact`. A run with the keep setting writes only the final
`retention.json` with status `kept` and an empty list of removals.
A compact run supports inspection.
Use a fresh run for replay. Temporary directories can expire independently.
Keep required records in approved private storage and only share sanitized
results and digests.

Keep failed and interrupted attempts, uncertain shutdowns and changed
payloads for diagnosis. A failed later scenario preserves batch staging
and the failed attempt. Earlier successes may already be compact. Stop on
a nonzero exit, a missing or invalid completion record or any
`retention-failure.json`, even if the test result says it passed. A start
record without confirmed completion means some files may already be gone.
The failure record lists only fully removed targets. Preserve the directory
as found. Never resume teardown or clear a guard or journal to finish cleanup.
The lower-level runner leaves caller-supplied deployments alone.

Review older runs separately. Preserve current, cited, live, active and
unresolved runs, original packages, sources, profiles, backups, models and
all recovery state. For a superseded success, verify the sealed inventory
and shutdown first. Preserve its manifest outside the app, receipts and
bound instance. Use Trash with a private list of original paths. Age or a
screenshot alone cannot establish success. An exception for an unknown
result requires explicit approval and a verified duplicate with a complete
retained copy. Restore missing runtime files to their original paths and
reverify before attempting to reopen.

### Separate Claude Desktop profile demo

The [standalone profile](../plans/active/hcp-alignment/c8d-demo-profiles.md#checkpoint-2a-follow-up-evidence)
and [supervised dashboard relay](../plans/active/hcp-alignment/c8d-demo-profiles.md#checkpoint-2b-trial-evidence)
used separate developer builds. Both used local permission. Neither gave Claude
Desktop an HCP grant. The [offline SDK journey](../plans/active/hcp-alignment/c8d-demo-profiles.md#offline-verification)
uses a simulated host. Preserve the original artifacts and their bound roots.
Never point Claude at a sealed fixture, an installed HCP instance or a personal
store for this demonstration.

### Offline Desktop MCP

Use the [C8d Desktop procedure](../plans/active/hcp-alignment/c8d-offline-recovery.md#desktop-mcp-rehearsal)
with the [offline prerequisites and checks](#offline-callback-loss) below.
Replace the final batch command with this invocation for Desktop alone.

```sh
node "$driver/fresh.mjs" desktop
```

This scenario uses the sealed static plan and the bundled MCP SDK.
It skips the planner service. It starts a local SDK test peer for each
action. It never reads Claude configuration or starts Claude. Expect
scope inspection, SDK preference and work denial, two Activity reads,
SDK fresh denial after revocation and a clean history check on reopen.
Require the completed result file. Stop on any failed milestone, unexpected
peer, timeout, changed bytes or port conflict. Preserve that isolated
instance and never point a Desktop connector at it. The same receipt
checks below apply.

The separate [public diagnostic](../../apps/desktop/test/offline/desktop-probe.cjs)
is tested without touching a client setup. After the offline backend
build, run `node --test apps/backend/test/local-database/hcp-experiment/desktop-mcp.test.cjs`.
The host simulation uses `/usr/bin/env -i`, the absolute Node executable,
`--no-global-search-paths` and the absolute diagnostic path alone. On
macOS the probe discards the system-added text encoding variable and
requires an empty environment. Its single tool can only return a fixed
connection message. It cannot access a grant through the adapter. No
Desktop configuration or actual host use is part of this procedure.

### Offline callback loss

Use a dedicated Mac worktree, Node 24.21.0 arm64, pnpm 10.25.0, Xcode
command-line tools and the local browser and OpenSSL pins above. Start with
the frozen, offline install and verified cached Prisma engine. Keep the two
ports free, including UDP 19443 and IPv6 TCP 19443 for the controls.
Run these checks serially, separate from the supervision suite. Stop on
any failed command. Never supply a client, model archive or credential.

```sh
pnpm check:toolchain
pnpm install --frozen-lockfile --offline --ignore-scripts
pnpm --filter backend prisma:generate
pnpm --filter backend build
pnpm --filter desktop build:native
driver=apps/desktop/test/offline/recovery
export PATH="/opt/homebrew/Cellar/openssl@3/3.6.0/bin:$PATH"
node --test --test-concurrency=1 "$driver/planner.test.mjs" "$driver/deadlines.test.mjs" "$driver/network.test.mjs"
node "$driver/fresh.mjs" review loss
```

The batch creates a new private work directory and deploys web and desktop
dependencies offline with lifecycle scripts disabled. Follow the
[retention policy](#synthetic-test-retention) before running it.

For review and loss, the [runner](../../apps/desktop/test/offline/recovery/run.mjs)
first contacts a disposable loopback planner with a fixed request. The service
closes before staging. Each scenario builds a separate HCP-only test app
with its own entry point, no vendor executable and a new private instance.
The runner checks the offline profile, ad hoc signature, manifest and byte
inventory before create and every reopen. The review scenario verifies the
two reads and both denials. The loss scenario drops the exact callback,
checks Back, reopens to revoke and reopens again to confirm. Preserve
the private evidence directory and bound root, including on failure.
Never force a reopen or copy browser data to a different trial.
Keep only sanitized milestones and digests in shared notes. A missing
`result.json` means the full sequence was not verified.

For older runs without a separate manifest, use the original
`HCP Recovery Test.app/Contents/Resources/package-manifest.json` in the trial.
For independent verification, set `evidence` to the fresh evidence directory
printed by the runner. Compare the file hashes below to its reported source,
manifest and sealed digests in that order. The selected inputs include
the native clock header. The full byte receipt covers the compiled
executable. Stop if a hash or the expected source diff changes.

```sh
shasum -a 256 "$evidence/inputs.json" \
  "$evidence/package-manifest.json" \
  "$evidence/sealed.json"
```

### Repeating the pinned offline check

The [test driver](../../apps/desktop/test/offline/pinned/stage.mjs) and
[launcher](../../apps/desktop/test/offline/pinned/run-pinned.mjs) are
test sources. Product packaging never includes these drivers. This
procedure still requires the retained, verified C8c controlled bundle and
external receipt, local pinned browser, OpenSSL and Node toolchain,
and an approved temporary copy of the pinned vendor binary. Source alone
cannot recreate those inputs. No download, personal configuration or
live credential is part of the driver.

Use a fresh private directory from
`mktemp -d /private/tmp/cr-c8c-fix.XXXXXXXX` as `$trial`. Verify ownership,
mode 0700 and a canonical path. Prepare an empty `harness-home` inside it.
Place only the verified executable at `$trial/2.1.299` with mode 0500.
Set `$controlled` to the retained controlled package directory with its
`sealed-payload.json`. Use absolute paths and a clean environment with the
pinned Node directory, system tools, `HOME=$trial/harness-home` and
`TMPDIR=$trial`. From the repository root, build the backend with the
reviewed inputs before preparing the test artifact.

```sh
driver=apps/desktop/test/offline/pinned
node "$driver/stage.mjs" "$trial" "$controlled" pinned1
```

Check the source inventory, selected changes and package identities. Record
the three reported SHA-256 values as `source`, `manifest` and `receipt`.
Only with approval for the pinned offline check, both fixed ports free,
and no concurrent native supervision tests, run

```sh
node "$driver/run-pinned.mjs" "$trial" pinned1 "$source" "$manifest" "$receipt"
```

The test seals an offline-only variant. It uses a fixed loopback fake
service, scripted browser operator and a private host directory per guest.
It checks the executable, code signature, package, local listeners and
interface reservations. It still depends on stable, cooperative local
conditions. Record the fixed outcomes and hashes. Preserve failure roots,
receipts and markers. Remove only the approved temporary executable after
verifying its exact path, ownership, single link and hash. Do not reuse a
trial for a second launch or treat a pass as live clearance.
