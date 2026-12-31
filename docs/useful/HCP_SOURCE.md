# Synthetic HCP Source Dashboard

Use `hcp-source` for protocol fixtures and the provider's HTML management pages.
For React development, use the [contributor app](CONTRIBUTOR_APP.md) in its
own synthetic store. The [alignment brief](../plans/active/hcp-alignment/README.md)
tracks protocol decisions and qualification.

**Use this dashboard only for offline work with synthetic data.** Stop before
further host or client setup, live use or personal data. Earlier trial
approvals do not carry forward.

Keep the dashboard separate from the installed Mac app, its documents,
identities, models and client settings.
The [supervised Desktop trial](../plans/active/hcp-alignment/c8d-demo-profiles.md#checkpoint-2b-trial-evidence)
used a separate local Permissions dashboard. Claude Desktop received no HCP grant.
The [offline HCP checks](../plans/active/hcp-alignment/c8d-offline-recovery.md)
have separate evidence. HCP conformance and the full C6 roadmap remain open.

The source targets [HCP Draft 4](https://github.com/loyalagents/hcp-spec/tree/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad)
at the December 25 working revision. See the
[C8a adoption record](../plans/active/hcp-alignment/c8a-draft4-adoption.md)
and [remaining requirements](../plans/active/hcp-alignment/gap-analysis.md#draft-4-adoption).
[C8b](../plans/active/hcp-alignment/c8b-grants-and-permissions.md) requires a
**new, empty synthetic sandbox**. Both lease and data files use version 5.
Prior stores are refused without migration or reset. Preserve all previous
stores and receipts, including earlier trial roots.

Send `HCP-Version: 2.0-draft-4` on HTTP operations. The content entry schema is
`https://hcp.example/spec/entry/2.0-draft-4`. General Context and export identifiers
remain at `2.0`. The optional `narrowPurposes` request field can restrict future
use. A correction inherits the current principal restriction, even when no
purpose can use the content. A replacement requires an explicit `supersedes`
relationship and authority over every current category of each target. It
inherits the intersection of their restrictions. A matching author alone
does not replace a statement.

Create, revise and soft withdrawal require a current `purpose`. The person editor
asks for it before the exact approval. Soft withdrawal uses POST
`/v2/entries/{ref}/withdrawal` with JSON `{purpose, reason}`; legacy soft DELETE
refuses the request. CR supports idempotency keys on these three HTTP writes.
Keep the original method, target, key and exact request bytes for bounded recovery;
do not substitute a fresh key or grant after a lost reply. A fixed HTTP 200
completion confirms a committed write without returning its content or identifier.
An authorized temporary `idempotency-unresolved` response uses HTTP 503 and
`Retry-After`. Generic operational failures use `about:blank` HTTP 503 without
retry instructions and do not establish the earlier outcome. Older saved write
receipts lacking the current recovery proof receive an opaque denial; their keys
remain consumed, while unrelated requests remain usable. The browser
continues to require an explicit action and never automatically resends a save.
MCP exposes query and get only. Hard deletion remains unavailable.

Complete [contributor setup](../../README.md#contributor-start) and have
OpenSSL and [Playwright 1.63.0 / Chromium 153.0.8010.12](LOCAL_UI.md#automated-and-human-validation)
available. The source launcher never downloads dependencies or a browser.
The backend build needs the generated Prisma client even for this SQLite
workflow. Generate it from the checked-in schema first. This step needs no
PostgreSQL server or database migration.

```sh
pnpm check:toolchain
pnpm --filter backend prisma:generate
pnpm --filter backend build
```

Create a new, empty directory you own with mode `0700`, beneath a private parent.
Pass its canonical absolute path explicitly; `/tmp` on macOS is a symlink, so use
the canonical `/private/tmp` path. A suitable disposable example is:

```sh
umask 077
HCP_SOURCE_SANDBOX="$(mktemp -d /private/tmp/hcp-source.XXXXXX)"
pnpm --filter backend hcp-source initialize --sandbox "$HCP_SOURCE_SANDBOX" --port 9443
```

The initializer prints the complete synthetic fixture bundle, its digest, and a
prompt naming the Synthetic context subject. Read the bundle, then type exactly
`approve <displayed-digest>` to authorize that bundle as that synthetic persona.
The prompt expires after five minutes. Any other input, EOF, cancellation or
interruption leaves a private partial instance that cannot serve. Initialization
does not bind the port or open a browser. The readiness descriptor is published
only after approval and durable initialization finish.

Keep the printed sandbox path. The launcher reports the human credential **file
path**, never its value. Use the terminal to handle this directory: browsing it in
Finder can add `.DS_Store`, which the strict root inventory refuses. Do not delete
unexpected files to bypass admission.

On macOS, this user-run command copies the credential to the system clipboard
without printing it or putting its value in command arguments:

```sh
pbcopy < "$HCP_SOURCE_SANDBOX/launcher/human.credential"
```

Paste only into the owned browser's sign-in password field, then clear the clipboard
with `printf '' | pbcopy`. Do not paste the credential in URLs or chat messages.
These are manual instructions; the launcher does not access the clipboard.
Signing in establishes management identity. It does not authorize a content write.

Start the provider in one terminal, then open its browser in a second terminal:

```sh
pnpm --filter backend hcp-source serve --sandbox /absolute/private/sandbox
pnpm --filter backend hcp-source open --sandbox /absolute/private/sandbox
```

The provider listens only at `127.0.0.1` on the initialized port, with origin
`https://as.hcp.test:<port>`. The browser uses a dedicated profile, profile-local
trust for this instance's CA, and a resolver mapping to loopback. Ordinary CA,
hostname and certificate-expiry checks stay enabled. The launcher changes no OS
trust, hosts file, personal browser profile or installed application configuration.
`open --headless true` is available for owned automated source checks.

The `data/` directory contains only the strict HCP store and its ownership files.
`launcher/` holds the ready descriptor and stable private credential, `tls/` the
private fixture identity, and `browser/` the separately owned browser profile,
browser lease and browser-local files. Do not move, copy into, chmod, repair or
replace these files as a recovery shortcut. A/B registrations are fixed synthetic
clients with complete redirect URIs recorded in the descriptor; callback clients
are not launched in this journey.

The entry list shows every retained lifecycle state, including expired and
withdrawn/deleted entries. Inspect an entry to see content versions, current
lifecycle/classification, provenance, and human-readable history with expandable
full documents and audit events. A previous content version always carries the
current lifecycle and categories. You can edit the principal rule for that
specific version. Open the current version to change content or categories.
**Edit categories and purposes** keeps category changes entry-wide. Choose
**Edit purposes for version N** on an older version to change its use rule alone.
A checked **Remove principal restriction** means the rule is absent. Clearing
the checkbox with an empty list denies every purpose. The latest version's rule
also limits disclosure of older versions.

For principal administration, GET `/v2/entries/{entryId}/purposes?version=N`
using management credentials. Omitting `version` selects the latest. PUT to the
same path without the query, supplying `version`, `rule: "principal"`,
`expectedVersion` from `latestVersion`, `expectedRuleToken` from `ruleToken` and
`permittedPurposes` as a distinct URI list or `null` to remove the restriction.
A stale guard returns 409. After a lost reply, authenticate and read again.
This operation has no keyed replay or content-write completion response.

To withdraw an ordinary entry, choose its purpose and **Review withdrawal**,
then approve the exact action. A conflicted statement can instead be rejected
through its conflict review. Confirming a deprecated statement leaves it
deprecated.

The text editor accepts string-valued General Context with person-declared or
model-inferred assertions in active, conflicted, expired or deprecated states.
Other records remain inspectable and view-only in this editor. Review shows the
exact replacement, target version, selected purpose, deadline and retained
principal restrictions. The revision becomes a new person-declared assertion.
It starts without prior evidence, basis, deadline or confirmations.
Unknown content members are preserved without gaining assurance. Cancel returns
to the list without a content write; approval grants one exact, short-lived write.

Use **Inspect the entry and history** after saving. If a response is lost, do not
repeat the mutation to guess whether it committed. Make a separate authenticated
inspection of current state and history. Reopening always starts a fresh GET of
the entry list; it never resubmits a pending form. Existing valid sessions/reviews
keep their original deadlines and bindings, and expired sessions require sign-in.
Any new correction needs a new exact review. Existing bounded recovery of an
original reviewed request keeps its original operation key and authority checks.

Press Ctrl-C in the browser terminal to stop it; the provider remains running.
On macOS, Cmd-Q requests Chromium Quit. Closing its last window is not a guaranteed
process shutdown; visible window behavior remains part of the human retest.
Ctrl-C or SIGTERM during browser startup requests graceful close after the bounded
startup settles; repeated signals do not abandon its ownership proof. Allow that
cleanup to finish. Genuine launch failure still refuses conservatively.
Press Ctrl-C in the provider terminal to close it. Browser close uses
the pinned Playwright 30-second graceful-close bound, then its owned process-group
kill and child reaping. After a protocol disconnect, a separate five-second
monotonic deadline allows the event loop to observe that the recorded browser PID
is absent. The browser lease stays held during this wait; no signal is sent using
that recorded PID. Only stopped-process proof publishes a closed lease. Refusal
prints a bounded message and preserves the ownership record. A rejected launch
without a returned context and stopped-process proof retains its unproven startup
record, including when the profile was previously trusted.
This slice has no supported browser recovery from that unproven startup record,
even if its processes later disappear. Preserve the sandbox and retained store
for diagnosis; a new experiment requires a new empty directory. This refusal does
not erase the store or authorize deleting profile/lock metadata.
Store and browser ownership are separate. A second live
owner refuses. After an unclean stop, recorded controller/browser processes must
be proved stopped; reused PIDs or a partial/unproven browser startup refuse.
Never delete a lock, ownership row or SQLite journal to force reopening.

Reopen with the same `serve` and `open` commands. There is no create-on-open,
alternate-port fallback, reset, migration or automatic credential/TLS rotation.
The fixture certificate lasts seven days; an expired instance refuses rather
than regenerating identity. Missing/changed descriptors, credentials, registrations,
TLS files, roots or store identity also refuse. Preserve that sandbox for diagnosis;
a new experiment uses a new explicitly selected empty private directory. There is
no launcher deletion/disposal command.

The existing experimental grant/revoke, confirmation/conflict, classification,
rules/directives, disclosure/audit and v2 transfer pages remain reachable with their
existing C5 limits. Export retains relationships as evidence. The bounded importer
rejects an entry with nonempty relationships, including those in its supplied
history. It never interprets a transferred link as fresh replacement authority.
Hard deletion is unavailable. Withdrawal retains history and
is not erasure. Legacy GraphQL/MCP/local-admin, uploads/document analysis, PDFs,
profile/schema/location workflows, reset, history clear and old prompt/export/eval
paths are absent from this source composition. No model executes here. Broader
import standing/history, notifications/reporting, OAuth/dormancy, real hosts,
installed delivery and full package/profile qualification remain outside this slice.

## C7b Host Profile

The default profile above remains the controlled `as.hcp.test` A/B experiment.
The historical [C7b trial](../plans/active/hcp-alignment/c7b-host-brief.md#completion-and-merge-2026-11-25)
records the query, get, scope denial and manual revocation, including the
earlier failed get and the final CI results. Its profile
defines `initialize --profile claude-code --callback-port 19444 --port 19443` in a
new empty sandbox. It creates a distinct immutable localhost provider, one Claude
registration, an IP-host HTTPS callback and exactly two synthetic entries. Existing
instances are not converted. The owned browser permits only the exact registered
callback's POST beyond the provider origin; provider cookies must stay on localhost.

C8b exercises the loopback helper under test. Any fresh real-host rehearsal
requires separate approval, an isolated source and a reviewed credential path.
Follow the [P3 decisions and client checks](../plans/active/hcp-app-migration/README.md#p3-connect-claude-desktop-and-claude-code).
The ordinary `serve`/`open` commands do not start a host or model. Offline probes
are preparation evidence; they do not authorize or attest live subscription use.

The offline source and installed-browser decline tests give the click, expected
callback navigation where applicable and helper refusal one five-second deadline.
On failure, the `context-router.hcp-decline-failure` record identifies the phase,
elapsed time, callback count and completed steps. It omits raw errors, URLs,
credentials and request content. The tests close the helper and owned browser
independently. Helper shutdown stops accepting connections and releases unfinished
TLS connections as well as HTTP sessions. Live consent deadlines are unchanged.

## UI Contributor Handoff

Start with the initialization, serve and open commands above. Root `pnpm dev`
starts [hosted development](HOSTED_DEVELOPMENT.md). Only the backend build
is needed for the provider's `/manage/entries` pages. Keep `serve` and `open`
in separate terminals. After a source edit, stop the owned provider, rebuild
and serve the same sandbox. Do not initialize it again. Reopen a closed
browser with the same `open --sandbox` command.

The first demo keeps the existing correction flow:

1. Sign in, then choose **Memories**. All retained states are visible; open a
   memory to inspect its content, current lifecycle and immutable versions.
2. On a supported current text entry, choose **Edit as your own statement**.
   Enter synthetic text, select its current purpose, and choose **Review my statement**.
3. Read the exact proposed text and replacement effects, purpose and deadline.
   **Cancel without saving** leaves the content unchanged. Only the person's
   **Approve and save my statement** act authorizes the exact write.
4. From a committed result, choose **Inspect the entry and history**. Version
   links show historical content with current lifecycle/classification labels.
5. Choose **Grants** to inspect active or all retained grants, their approved
   actions, categories, purposes, deadlines and history. Registration alone grants
   no access. Add/create and other existing experimental management controls stay
   under the expandable section on this page; they are outside the correction
   demo's human acceptance.

Pages use normal browser loading and form navigation, with no client JavaScript,
background requests or automatic retries. A denied/stale review requires separate
inspection and a fresh review. A server failure after submission can leave the
outcome uncertain: do not resubmit to test whether it committed. If the browser
loses the response entirely, use **Memories** or reopen the browser for a fresh GET,
then inspect current state and history. A known committed result with withheld
details still says committed; it does not invite another save.

### Activity And Permission History

Choose **Activity** in the main navigation (`/manage/audit`) to inspect durable
HCP events. Permission grants, revocations and expiry, access-rule/directive
changes, memory changes and disclosure attempts share one timeline. Expand
**Recorded details** for event IDs, participants, exact grant references,
categories, purposes, copy deadlines and recorded before/after classification.
**Link to this event** opens that event directly, including after restart and
when it falls outside the first page. If sign-in is required, the exact event is
retained through sign-in. Missing identifiers show an unavailable
record; they do not reconstruct an event from current permissions.

Client, category, exact event-type and inclusive RFC3339 date filters combine.
Opening `/manage/audit?grantId=…` or `/manage/audit?entryId=…` applies a visible
grant or entry filter; **Reset filters** removes it. These scoped URLs are supported
directly; current grant and memory links open their separate inspection pages.
Historical category filters also accept a foreign
category URI recorded before a reviewed import mapping.
Rows follow oldest-first append order, including when timestamps tie. **Next
activity page** advances within the same snapshot; its cursor lasts ten minutes.
Keep the caller, view and all filters the same, including which filters were
omitted. Only the page size may change. Start a fresh view for newer events
or an expired cursor. Pagination is a display
limit, not retention: there is no 50-event cap or session/whole-history clear.

Actor and affected client are distinct. Client filters also include policies
whose recorded selectors matched that client's then-active recorded grants,
using the issuance snapshot's operator/claims and expiry. These are scope matches,
not proof of changed effective access, causal revocation, actual use or delivery.
Missing historical facts do not create associations. Category changes match both
recorded old and new categories; later state does not rewrite their details.

Grant cards show **Approved scope**. Current rules and entry restrictions may
further limit it; current grant/rule inspection is linked separately. A grant
event does not establish a read. Disclosures, including write-result copies and
interrupted responses, remain attempts with unconfirmed receipt. Abandoned
notifications establish no acknowledgement, not absence of client receipt;
acknowledgement never proves remote erasure. Completed imports show recorded
imported/skipped/rejected entry counts. The view presents supported recorded
fields, excluding arbitrary extensions, raw request text, free-text task/reason
descriptions and memory content. This display restriction applies to Activity
(`/manage/audit`), including its exact-event view. Linked grant and memory
inspection pages retain escaped **Full recorded audit events**, including recorded
free-text fields. Authenticated JSON audit and export also return full records.
These are separate management-only inspection surfaces, not extensions of
Activity's field allowlist. The Activity page and exact-event view require management
authority again at final HTML handoff. Context-client tokens cannot read them.

For `GET /v2/audit` and `GET /v2/audit/export`, client filters match a
recorded grant beneficiary or a context or management client initiator.
A management client can see a revocation it initiated for another client.
Only Activity includes historical policy matches. Protocol category filters
use recorded top-level `categories`. Exact grant filters use recorded grant
IDs. Filtered export uses the protocol predicates without pagination, then
records its own export attempt outside that snapshot.

**Copies and notices.** Check each grant's `notification` in
`GET /v2/disclosures` for `none`, `pending`, `delivered` or `abandoned`.
Each grant's last possible copy use ends at its last recorded deadline
or earlier observed acknowledgement. The client summary takes the latest
of those bounds. Expiration alone does not shorten an existing copy.
The Claude Code profile has no notice endpoint. For controlled receivers
the source re-signs each attempt with the same event and `jti`. A retry
after an uncertain send can reach the receiver twice. Deduplicate by `jti`.
A 202 acknowledges delivery. A 400 ends delivery as abandoned.
If the grant shows a local signing or destination problem, delivery stays
pending. The worker defers that grant for a minute without counting a send.
Activity preserves the original deadline for that event. Inspect the grant
for the current cutoff.

Focused C7c checks after the backend build:

```sh
node --test --test-concurrency=1 apps/backend/test/local-database/hcp-experiment/activity.test.cjs
node --test --test-concurrency=1 --test-name-pattern=C7c apps/web/test/hcp-oauth-browser.test.mjs
```

### Small View And Action Contract

The UI owner can edit
[`management-presentation.ts`](../../apps/backend/src/infrastructure/hcp-experiment/management-presentation.ts)
and focused presentation/browser assertions. It holds CSS, escaped HTML and small
structural input types. It receives admitted snapshots and explicit form fields;
it never opens a store, authenticates, creates authority, generates operation keys,
performs requests or sends responses. Unknown stored members remain inspectable
in expandable full documents, without acquiring assurance.

| View              | Data supplied by the HTTP owner                                                       | Supported action                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Memories          | `managementEntries`; HTTP-computed text-editor eligibility                            | GET `/manage/entries/:id`                                                                        |
| Entry and history | `managementEntry`, `audit`, current/selected versions and session CSRF                | GET version/history links; existing reviewed actions                                             |
| Text editor       | Current supported entry and CSRF                                                      | POST `/manage/person/review`: `csrf`, `entryId`, `expectedVersion`, `value`, `purpose`                      |
| Exact review      | Previous entry, `reviewPersonWrite` result, subject, CSRF and generated operation key | POST `/manage/person/approve`: `csrf`, `reviewId`, `reviewCsrf`, `operationKey`; cancel is a GET |
| Saved             | Only the representation supplied inside `releaseWrite`, possibly without an ID        | Separate GET inspection; no replay                                                               |
| Grants            | `listGrants`, last possible copy deadlines and filtered `audit`                       | Existing inspect/all/revoke routes, with unchanged authority                                     |

[`http.ts`](../../apps/backend/src/infrastructure/hcp-experiment/http.ts) remains
owned by the integrator for route/body validation, eligibility enforcement,
session/origin/CSRF checks, exact request construction, authority calls and final
render/release checks. The presentation eligibility flag only controls a link;
it cannot authorize an edit. Coordinate changes to these contracts with the
[application integrator](../plans/active/hcp-app-migration/README.md#ownership-and-handoffs).
Keep one writer for shared routes and authority. Presentation changes alone
leave `authority.ts`, schema, launcher and browser ownership unchanged.

### Source browser test timings

With `LOCAL_UI_TEST_PRESTART=1`, the C6 lifecycle tests can initialize one
independent synthetic source for the next case. A worker creates its own
certificates and store while the test process reserves the loopback port.
The worker must finish before the provider starts. Each case still opens
its own browser, establishes any required trust and checks shutdown.
Custom profiles initialize in their own tests. Coverage runs and disabled
compile caches turn off advance preparation.

With `LOCAL_UI_TEST_TIMING=1`, `context-router.hcp-source-timing` records
phase durations in milliseconds. Compare `initialize-ahead` with `claim`
to see how much preparation remained at handoff. Separate records cover
inline initialization, provider startup, browser opens, trusted browser
close and lifecycle teardown. Both `cli-ready` and `cli-exit` start at the
observed open command. A launch that never reaches readiness has no ready
sample. These times can overlap.

Focused verification after a backend build uses the existing tests:

```sh
node --test --test-concurrency=1 apps/backend/test/local-database/hcp-experiment/dashboard.test.cjs
node --test --test-concurrency=1 apps/web/test/hcp-source-browser.test.mjs
```

The automated tests create and approve their own disposable synthetic fixtures;
that is automated test evidence, never a person's fixture/content approval or
human acceptance. Keep the pinned toolchain/browser prerequisites and run affected
OAuth/governance/portability consumers when changing shared management presentation.
The [validation policy](AGENT_WORKFLOW.md#validation-and-context-discipline) governs
final review/CI; source UI evidence does not qualify the installed Mac app.

## Controlled MCP Read Checks (C7a)

The isolated provider exposes `/v2/mcp` over its existing verified HTTPS identity.
Only `hcp_queryContext` and `hcp_getEntry` are implemented. It speaks MCP
2026-07-28 with per-request metadata/headers and authorization, public static
`server/discover`, and protected `tools/list`/`tools/call`. It issues no MCP session.
The experimental discovery reference makes no HCP conformance claim; three methods
do not establish complete MCP or Provider/Agent Interop qualification.

After the exact toolchain check and backend build above, run the controlled tests:

```sh
node --test --test-concurrency=1 apps/backend/test/local-database/hcp-experiment/mcp.test.cjs apps/backend/test/local-database/hcp-experiment/mcp-parity.test.cjs apps/backend/test/local-database/hcp-experiment/mcp-release.test.cjs apps/backend/test/local-database/hcp-experiment/query-json.test.cjs apps/backend/test/local-database/hcp-experiment/read-wire.test.cjs apps/backend/test/local-database/hcp-experiment/read-contract.test.cjs
```

The `mcp.spec.ts` wrapper includes this coverage in existing local-database/CI
qualification without changing routing. Tests create their own synthetic OAuth
A/B clients, TLS identities and SQLite roots and clean up owned resources. The
test peer is exactly `@modelcontextprotocol/client` 2.4.0, with
`versionNegotiation: {mode: {pin: "2026-07-28"}}`. Fixture-local name resolution
and CA verification change no OS trust, personal client or model. The provider
does not import the SDK peer; unrelated legacy SDK resolutions remain unchanged.

Both interfaces share selection, projection, Core/disclosure result validation,
final authorization and durable `context.read` auditing. Invalid retained results
fail only that request without a read audit or global store latch; management and
revocation remain available. Unexpected serializer/storage/audit faults retain the
existing fail-closed latch. Entry, classification, directive and import admission
also checks Core shapes. New mutation, import and fixture admission rejects
top-level evidence-item `revealed`, which this slice reserves for provider
disclosure metadata. Query/get projection omits that member from retained evidence
without rewriting storage; nested opaque fields and other unknown evidence fields
remain intact. This slice performs no credential derivation. Previously committed
mutation retries preserve their original stored response bytes; this projection
rule applies to query/get, not those durable receipts. MCP serializes its complete envelope and
both content representations before commit. Final handoff is synchronous;
interrupted committed attempts remain `attempted`/`unconfirmed`. A separate read
is a new authorized retrieval, never automatic replay. HTTP query and MCP accept
bounded UTF-8 JSON and reject duplicate decoded member names at every depth
(32 KiB body, at most 64 nested objects/arrays, including empty containers).

Omitted categories expand to all purpose-approved categories. A standing rule
denying any of them denies the whole query. An explicit empty list is invalid
(HTTP 422 or an MCP `malformed-request` tool error) and creates no read.
A valid query with zero matches succeeds with a durable empty disclosure.
JSON null for `purposeDescription` means omission. Explicit null for categories,
maxEntries or version is invalid. Private audit preserves all category memberships
at disclosure time, including on historical gets. The entry classification
shows only permitted categories. Applicable directives can name other categories
under §6.4. CR-Q9 must be resolved before using sensitive real data.
Missing/private/foreign/withheld refs have the same generic tool denial.
Request categories must match Core syntax. Request-only grant denials use a
host-visible challenge, with scope hints restricted to requested advertised read
scopes; unknown valid category identifiers add no scope hint. Stored-policy denials
never challenge. Calls are limited to 60 per registered client per 60-second
monotonic window, shared across that client's grants/tokens and reset on process
restart. Governance/revocation is outside this limiter.

The controlled test client follows the public MCP discovery pointer to
`/experiment/capabilities` and checks the provider, Draft 4 version, category
registry `"2"`, lexical query ordering, endpoints and protected resource
metadata. The [installed C8c controller](../plans/active/hcp-alignment/c8c-installed-claude-demo.md)
runs discovery before authorization. Its fixed two-memory instance uses a separate
seal, disables writes and performs fresh discovery for each attempt. The standalone
C7b launcher remains a historical script. The formal HCP well-known document remains unpublished.

Send the exact provider
base URL as `resource` on authorization, code exchange and refresh. Use
`/v2/mcp` for tool calls. A missing or foreign resource yields `invalid_target`
before exchange or rotation. A scope-only request requires a purpose choice.
For a verified registration, exact callback, state and form-post flow, the
authorization endpoint posts the error, state and issuer to the callback.
Unsafe destinations and ambiguous states fail locally. The helper stops
on a verified error without exchanging a code. Token errors remain JSON.

For `claude-code-c7b`, review the single temporary read permission for
`general_preferences` and the synthetic review purpose. The default and
maximum are **900 seconds**. Check the fixed deadline and approve or decline.
The provider rejects expansion and persistence before issuance. It issues
no refresh token. Other test registrations retain their own consent terms.
The category can cover multiple entries. The supplied fixture has just one
eligible preference. The installed demo pins the reviewed inventory and checks it again at issuance and read release.

A damaged standing rule or directive that could apply blocks affected
reads, grant inspection by that client and demo issuance. An independently
valid selector can prove the restriction does not apply. Only confirmed
standing denials count toward automatic revocation. Management can still
inspect and remove a damaged record by its stored ID or revoke a grant.
Removing an uncertain rule can restore access under an otherwise active
grant. A revoked grant stays revoked.
Management deletion of a known ended grant returns 204 without another
event or notice. A client can relinquish only its own active grant.
A subsequent request using its invalidated bearer returns 401.

The Context Client receives `{grant, directives}` from `GET /v2/grants`.
Delivery endpoints stay out of this projection. Management receives
`{grants: [...]}` and retains exclusive access to audit. The trial opens
`/manage?grantId=…` for the approved grant. Revocation remains a manual action.

One integrator owns `http.ts`, `authority.ts`, `disclosure.ts`, `mcp.ts`,
`mcp-contract.ts`, `core-contract.ts`, `request-json.ts`, schemas and shared fixtures. The nine bundled
Core schemas and 28 independent test schemas are pinned to
`3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad`. MCP tool schema comments
identify the source documents and this revision.
Source IDs are retained and descriptor references are local. Runtime/build never
reads the sibling repository or fetches schemas. Preserve structured/text equality,
hidden-entry denials and the whole-envelope release boundary.

Actual host configuration/model use requires separate authorization naming the
exact Claude Code executable/version, fresh localhost TLS/profile/port and
registration, temporary read-only consent, host-held OAuth delivery inaccessible
to model tools, synthetic prompt/destination and human evidence. Never reuse the
retained C6 human sandbox or A/B credentials. Controlled checks establish no
installed-artifact, human host, copy/directive enforcement or full HCP claim.
