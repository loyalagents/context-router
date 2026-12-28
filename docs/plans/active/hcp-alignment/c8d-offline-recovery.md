# C8d local review and offline verification

This brief records the **offline HCP** work. The
[supervised Claude Desktop demo](c8d-demo-profiles.md) uses public examples
and a separate, connection-scoped permission. It does not forward data
from these grants. The one-request API experiment is parked outside this
change. This exercise never requires a Claude setup, account or key. Keep
both HCP pins on
[Draft 4 at 3b35be43](https://github.com/loyalagents/hcp-spec/tree/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad).
[C8c](c8c-installed-claude-demo.md#pr-237-review-corrections) established
the two reads and fresh denial with the pinned CLI and a fake service in a
different artifact. There is no live approval or conformance claim.

For the final local review, callback loss and Desktop SDK receipts, see
[PR #248](https://github.com/loyalagents/context-router/pull/248). The
digests below identify earlier builds and remain evidence for those runs only.

## Desktop MCP rehearsal

The goal is to see whether a Desktop-style tool call can retrieve the
allowed synthetic preference and demonstrate both denials. Claude Desktop
[supports local MCP servers](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop).
Its ordinary local transport uses [stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).
The experiment's own provider speaks stateless MCP `2026-07-28` over
loopback HTTPS. Reusing the normal product bridge would cross into a
different service and credential store.

1. Use the [sealed Mac procedure](../../../useful/INSTALLED_MAC_APP.md#offline-desktop-mcp).
   Only the dedicated fixture selects `desktop-rehearsal`. Its registered
   client is `cr-desktop-rehearsal`, displayed as **Context Router · Desktop
   MCP (offline)**, operated by **You (local demo operator)**. The controlled
   browser inspects the two synthetic memories, connects and approves
   one temporary synthetic review of general preferences, up to 900
   seconds. No persistent grant, refresh token, API planner or Claude host.
2. The [adapter](../../../../apps/desktop/src/desktop-mcp.mjs) speaks a
   restricted subset of MCP `2025-06-18` and `2025-11-25`. Each simulated
   operator action reserves one call. A fresh [SDK peer](../../../../apps/desktop/test/fixtures/desktop-peer.mjs)
   initializes, pings, lists two argument-free tools, calls one and exits.
   The app holds the token. `read_synthetic_preference` searches and opens
   the matching reference internally. It returns the checked synthetic
   value and earliest use deadline to the same operator. `check_work_access`
   returns a fixed denial only after a verified 403. Reject wrong actions,
   arguments, replays, cancellation, lost ownership, stale reads and
   transport failures. Never put credentials, references, raw errors or
   work content on the pipes.
3. Check the exact grant in Activity, prepare, revoke in the browser, then
   start a fresh peer. Repeat the preference request with the original
   bearer inside the app. Require an observed invalid-token 401 before
   reporting denial. Reopen and verify the same grant, two attributable
   reads and one revocation. Compare the three SDK outcomes with all six
   provider arrivals, the validated responses and stored events. These
   checks do not change the provider's unconfirmed receipt status.

The installed check keeps the server with the credential owner and
launches the SDK client as a child on private pipes. A separate
[portable test](../../../../apps/backend/test/local-database/hcp-experiment/desktop-mcp.test.cjs)
has the SDK launch a server on standard input and output with a fixed
in-memory substitute. Neither test establishes how a particular Claude
Desktop build negotiates, prompts, reconnects, retains data or uses tools.
No ordinary package includes this test entry. No Claude configuration
or general launch command is provided by it.

### Why the sealed exercise stays offline

The current grant authorizes local processing. A local bridge holding a
grant remains responsible for disclosure under [Draft 4 §§3.2.8, 3.12,
10.5 and 18.3](https://github.com/loyalagents/hcp-spec/blob/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad/spec/2.0-draft-4/specification.md).
Tool approval alone cannot pass the entry to Anthropic. Revocation
prevents fresh access but cannot erase an earlier model input. The narrow
onward-sharing exception is absent here.

The separate [connection diagnostic](../../../../apps/desktop/test/offline/desktop-probe.cjs)
has **no connection to the provider**. It exposes only
`context_router_connection_check`, which returns “Context Router MCP
connection confirmed.” once per process. The SDK launched it over
stdio with a cleared environment. It refused a preference read, a raw
entry request, unexpected tool arguments and a second success. Neither
this diagnostic nor the test client can register itself with Claude.
Before use, check the exact Node binary, script, dependency tree and
launch command and seek approval for the Desktop change and its removal.
Seek separate approval for any prompt,
including account, destination, model, fresh chat, retention, budget,
duration and stop conditions. This could establish native tool use
without disclosing any grant result. To let a different operator see
the actual preference, resolve its own client registration, grant,
transport and applicable interop requirements first. Keep the two
experiments separate. No real Desktop test, third-party qualification
or general conformance claim follows from this work.

### Desktop offline evidence

The sealed Desktop test passed on the target Mac with Node 24.21.0
and the pinned MCP SDK 1.27.1. A first attempt could not resolve the SDK
through the staged dependency link. The launcher now resolves the real
package location and checks both SDK modules are inside the bundle.
Another attempt counted the fixture initializer as a user grant. The
runner now requires exactly that revoked write grant and the separate
read grant. Retain failed attempts separately. Each attempt used a new
instance. The earlier API and Claude Code evidence does not transfer.

The pre-integration run checked the reviewed access object before approval,
one exchange, provider discovery, list, query and get of the same
preference, 403 on work and a fresh 401 after explicit revocation.
Each SDK child confirmed the expected result and exited cleanly before
its receipt. A second launch confirmed two reads and one revocation for
that exact grant, with no new exchange or MCP traffic. The earlier
local review path also passed a separate two-launch check.

| Desktop test evidence | SHA-256 |
| --- | --- |
| Selected inputs and instance binding | `1fa4ab161d25faae29f3b3a730bb3251b81e4d21767e98599950b8695aba7686` |
| Test manifest | `6adeb003f25e717900ff4626f54e0f006524e7ee9df8f4115dae1e6b82907c92` |
| Sealed byte receipt | `a4456ca1334b88cc0d9dd490468e38180546c9214b34d82863137ab79fa08c87` |
| Separate public diagnostic source | `57f158aa1b533b21116d5ea55aa66e91f5009db9281c3dbd23290ad5114b0656` |

Independent plan and complete change reviews covered the local
authorization and process boundaries. The coordinator wrote the changes.
Reviewers used inherited models with extra-high effort requested for the
two final reviews. Effective settings were not independently verified.
Both reviewers cleared the Desktop candidate at `b07a186b` after the
source browser and pipe cancellation fixes. The separate public probe
and its portable tests arrived afterwards and do not enter the sealed
bundle. Both reviewers cleared the follow-up at `b016b4f2`. The subsequent
evidence update changes only this note. The changed non-Markdown file
digest against `e42c09cb` is
`8b078e7baa352397f3d0e2d9b47d2fc82b5515506c65c46254871bbdcc2ae56e`.

Four focused backend suites passed (72 Jest cases). After the follow-up
fixes, 13 portable Desktop cases, 21 browser and instance cases and 18
manifest cases passed. The six selected Mac supervision checks ran before
the additional source-browser refusal. The final sealed Desktop run
exercised the installed path after that fix. Rechecking saved hashes
matched the then-current inputs and completed two-launch result. Ordinary
HCP staging excluded the Desktop adapter and peer. Links, formatting,
contract baseline and documentation checks passed. No exact-candidate CI,
distribution qualification or human acceptance with Claude Desktop.

## Local review with a fixed plan

1. Before staging, a [one-shot planner](../../../../apps/desktop/src/hcp-planner.mjs)
   submits only a fixed abstract task description to a test service on
   loopback. No memory, reference, identifier from a session, tool result,
   credential from a user or follow-up can enter that request. The simulated
   Messages request names `claude-sonnet-4-6` with a limit of 192 output
   tokens. The request body SHA-256 is
   `593050959bc3c94f5caee91a59396c4cdc725b08b2e20d34114668deef4decfb`.
   A TLS or authentication failure, redirect, timeout, incomplete answer
   or invalid plan stops preparation. This earlier rehearsal has no retry
   or live transport.
2. Accept only the reviewed sequence of symbols for search, open match
   and probe work. The app gets the canonical plan alone. The test service
   has already closed. The manual build uses that static plan directly.
   This demonstrates the boundary for planning. A successful live call
   would show a model can produce the expected sequence. It would not
   demonstrate model reasoning over the user's context.
3. The [local client](../../../../apps/desktop/runtime/hcp/local-review.mjs)
   is `cr-local-review`, operated by the person in this synthetic session.
   Registration, discovery and consent must agree on the exact identity.
   Use a new installed instance, both existing memories and the C8b
   temporary read limit. Only `general_preferences` for synthetic review,
   up to 900 seconds. No persistence election or refresh. Never reopen a
   Claude-bound instance as the local client.
4. Follow the [Mac walkthrough](../../../useful/INSTALLED_MAC_APP.md#isolated-hcp-demo-verification).
   The app binds tool arguments locally, opens only the returned reference
   and checks responses against provider observations. Demand exactly two
   attributable reads, a work denial (403), explicit revocation, then a new
   preference call with the original unexpired bearer (401). Clear the
   display before revoking. Stop on mismatches, cancellation, lost ownership
   or expiry. Inspect the same grant on reopen. Revocation invalidates
   access while retaining protocol records in the private provider store.
   The loss run must show an unconsumed code and no access or refresh token.

The native HCP path refuses the former live switch and has no subscription
input. The old controlled-host fixture remains separate. The manual path
has no free-form messages, guest launch or model relay. The recovery app
tests the local client with automated decisions and a dedicated entry
point. Ordinary signing, distribution, full AppKit acceptance, demo polish,
the source-only real host and the API transport are separate.

One writer integrated the work. Independent plan review required exact
identities, bounded commands, independent observations, and separation of
the local client from planner, relay and guest. Coordinator and writer
settings were inherited. Reviewers requested the inherited model with
Extra High effort. Actual settings are unverified.

## Recovery on the Mac

Use the [offline procedure](../../../useful/INSTALLED_MAC_APP.md#offline-callback-loss).
The [test entry](../../../../apps/desktop/test/offline/recovery/main.m)
calls the compiled native HCP owner with one bound instance and the offline
profile. The dedicated, ad hoc sealed app uses the installed controller,
provider, helper and owned Chromium. It omits the ordinary application,
model and package admission path. Its external inventory, signature and
byte checks support this experiment only. It supplies no evidence for the
ordinary package, human AppKit acceptance or any future trial binary.

On the original build, Back after code expiry resubmitted a POST.
The provider refused it with 403. A refusal prevented a second decision,
but the form still went out. The installed browser now closes interaction
routes on submission of a decision, allows the provider to resume, then
closes authorization navigation on the first callback attempt, including
when that POST is lost. Outside an active Connect only management remains
available to the browser. The separate helper owns exchange. Keep provider
enforcement in place even with browser interception.

- Create a fresh synthetic pair. After scoped approval drop only the main
  frame's exact callback POST. Never record the body, navigation URLs,
  headers, secrets or a trace. Wait out the code. Inspect the saved decision
  and exact-grant Activity even though Connect failed.
- Check Back, quit cleanly, reopen without Connect, inspect the same active
  grant, choose **Revoke grant** and reopen again. Demand one issuance, one
  explicit revocation and zero reads. Reject other authorization attempts,
  token exchange, guest startup, a retained listener or uncertain ownership.
- The source helper defaults to five minutes. The installed helper already
  selects 21 minutes, with up to ten minutes for each interaction, subject
  to the overall cap and earlier review, session and code expiry. Check
  those timers separately. A dropped approved callback should reach the
  roughly 60-second code deadline, without extending the grant or retrying.
  Keep existing timeouts.

## What network isolation buys us

The recovery app restricts direct outbound connections to the Mac sandbox's
IPv4 localhost filter for the two fixed ports. The network test starts
responsive IPv4, IPv6, datagram and Unix peers first so an absent service
cannot pass as a policy denial. It requires permission errors and checks
actual arrivals. The second profile denies new networking to a synthetic
child. A preconnected inherited channel still exchanges a challenge and
reply. After the owner closes, the child observes EOF, fails a new TCP
connection and exits.

These are controlled socket checks. The Mac's localhost filter can include
other addresses on the machine. Neither profile establishes comprehensive
IPC isolation, DNS confinement, exact loopback ownership across replacement
or compatibility with Claude Code. The second profile is a transport
experiment and is never selected by a product launch.

## Earlier local review verification on the target Mac

These historical checks used changes based on `e42c09cb`. Two independent reviewers
found no blocking issues in the full change including the outbound registry at
`e3b3c27d71717f05f1de72803ca7893c5a80b8c319946658df6e35a8f6fa0b62`.
They requested stronger evidence of attribution and native argument
refusal. The follow-up exposed a test wait that stopped on session end
before the Activity page loaded. Only that explicit management wait
can now continue after the final denial. Both reviewers cleared the
affected changes at
`fcf7aff4529f618940d37eb5e74c81518d814cc6bbfdddd2b1ff7c9240207e19`.
These digests cover sorted SHA-256 listings of changed tracked and new
files in this worktree. The final evidence note changes only Markdown.
The same listing excluding Markdown hashes to
`a2c39a4b2cf3fc1cca03552306259f6486f55b5b846aefb0707f0ec2073f8531`.

Two freshly sealed, automated test apps used separate new roots. Each
checked 66 selected inputs, including the clock header. The same synthetic
planner request preceded each staging. Planner traffic ended before the app
started. Both scenarios verified clean browser and provider shutdown,
free ports and no guest. Preserve private roots and failed attempts.
Only the following complete runs count.

| SHA-256 | Review, two launches | Callback loss, three launches |
| --- | --- | --- |
| Selected inputs and instance binding | `b9d7a8aba9d520575a544d304f8042be062345c73f0f2657238e146f5b9bc882` | `1ff119fc8174da642d6cf5dfecbfe38abd191351a0f875b5a5af1e264324f663` |
| Test manifest | `a0edb67d6d6768820b5108e6d4c90cb1fbef76596873e6aa3fc70d6b9d6b4c4d` | `43dd13687c87e00754fa849838a8e3ed3f9dc9bf16fcfc5b69d886f066b38f22` |
| Sealed byte receipt | `e9939247bae2f4b30dd28983f711a5b32a9cd7821b749938a331bcfc573a7ed1` | `2549321e6781c0cfdb10af9b552cd1c0f686492a8ba66b76104e9118f83684b2` |

- The controller accepted the button commands, including a preference
  request during grant navigation. One exchange and six MCP requests
  covered discovery, listing, query, get, work denial and a fresh denial
  after explicit browser revocation. The provider and client agreed.
  Activity retained two reads and one revocation. Both saved reads matched
  the same grant, client, operator, purpose, preference and version in
  query then get order. Provider receipts remain unconfirmed.
- The separate callback loss reached the code deadline. Back was blocked.
  The active grant survived restart. Explicit browser revocation persisted
  across the final reopen with no exchange, access token, refresh or read.
- The backend and desktop builds passed. Local checks passed for 78 provider
  and browser cases, 23 instance and manifest cases, six helper and relay
  cases, seven planner, clock and socket cases, 250 headless native tests
  and 31 separate HCP supervision cases. The latter include rejection of
  the retired switch before profile access. An ordinary HCP staging check
  verified the static plan and absence of a planner and automated fixture.
  The contract comparison against the base passed. No exact-candidate CI,
  ordinary app delivery, manual acceptance, real credential or model run.

## Earlier recovery and network evidence

These results predate Option A and apply only to the earlier browser
change and its separate controlled test artifacts.

One writer owns this change from [e42c09cb](https://github.com/loyalagents/context-router/commit/e42c09cbfd8ecf1b8aac695b831a6c353e54ed14).
The [passing push run](https://github.com/loyalagents/context-router/actions/runs/52002720558)
covers the base only. Independent recovery and network plan reviews called
for a real code timeout, grant continuity, separate socket controls and
explicit limits on the transport result. The follow-up review added
coverage while the controller is still waiting. Both approval and decline
regressions failed before the fix and passed after it. A separate test
delivered a decline to the helper.

The sensitive review profile applies to the authorization and network
boundaries. Coordinator, writer and plan reviewer settings were inherited.
Two independent reviewers checked the complete change at digest
`5a298fe53208568496956b42d0423f83a8e1e80014d74fb543c1658e44e531cd`.
Requested inherited model and Extra High effort for both. Actual runtime
settings are unverified. The delivered-decline test now allows five seconds
for the helper to report refusal. The loss tests also stopped a second
synthetic callback before it could reach the listener. The coordinator
verified the saved input digest against the original receipt and the native
clock header against the base and added both checks to the runbook. Both
reviewers cleared the follow-up at
`e4af933aeb4de776760d89664793459d12ef45c3c6230c352cbba5f504030c1d`.
The final wording and evidence update leaves runtime, tests and sealed app
unchanged.

### Target Mac evidence

The three-launch sequence passed with the two fixed synthetic entries.
The provider saw one pre-authorization discovery and no token request.
The browser blocked the Back POST. The same active grant survived the first
restart. Automated selection of **Revoke grant** produced one recorded
revocation. The last reopen confirmed it and zero reads. All three launches
exited cleanly with closed browser leases, ports free, no active markers,
no guest or relay startup and no issued access or refresh token.
An independent comparison matched the staged scripts and compiled HCP
modules to the reviewed sources and local build. Preserve failed runs and
their separate roots. No real credential, model traffic or vendor launch.

| SHA-256 | Value |
| --- | --- |
| Selected inputs and instance binding | `fcb3952711c441502afaae56b00678d15a28f57e07e0154a887cb94b620f994d` |
| Test manifest | `03ccd3dab311114d6539eabb651436c7bbd07c131d5faade5e1c839a9cf011cb` |
| Sealed byte receipt | `cf9ce24b95731c94e6d08599520c6d552366a36b46528de1c7d4e55624465e2d` |
| Native clock header | `837aa5146e87e58691f55da4274959e17a0eb9753ad34b1cfef99d85e7ebfb50` |

The four clock tests and socket controls passed, as did 41 installed
provider and conversation tests, five focused TLS, helper and relay tests
and both HCP browser suites (20 tests). The three affected browser tests
passed again after review. All 30 Mac supervision cases passed separately,
including the controlled conversation, process loss, refusal to reopen
uncertain instances and a headless AppKit check. The 103 documentation,
structure, CI selection and contract tests passed. These checks use local
synthetic services where needed.
No exact-host model TLS or credential recovery claim follows. Exact-candidate
CI for the integrated candidate is tracked on its PR. Live HCP qualification remains separate.
