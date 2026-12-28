# MCP client names

**Merged.** [PR #181](https://github.com/loyalagents/context-router/pull/181) landed at
`071b3297`. The tested head was `7a9f6a3`. Source checks passed, and the
package passed 13 installed smoke phases and 10 demo phases using synthetic
state. See the [pilot record](../colleague-pilot/README.md) for subsequent
human and installed acceptance. No implementation assignment remains here.

For the product, see [current client behavior](../../../current/LOCAL_APPLICATION.md#current-user-flows)
and [rename and recovery](../../../useful/MCP_LOCAL_SETUP.md#local-sqlite-administration).
The [original plan and reviews](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/mcp-client-names/README.md)
retain the integration history. The interface registry still references the
following design sections. They describe the merged change.

## Smallest Design And Contracts

### Rename Is Metadata

Add `rename(id, label, expected?)` to the concrete SQLite administration store.
Only `label` and `updated_at` may change. Preserve ID, principal, token digest,
credential generation, revoked flag, maximum policy, grants, identity and active
MCP sessions. No new audit event is needed for this display-only metadata change;
existing audit/access/attribution rows remain byte-for-byte unchanged.

For a new name, require a string of at most 64 UTF-16 code units, no C0/DEL control
characters and a nonempty trimmed result; save its trimmed form. Validate the raw
length before trimming. Keep provision's existing accepted-input behavior and
legacy labels readable. Render names as escaped text, with wrapping; never as
HTML, authority, route identifiers or grant keys. Empty legacy labels fall back
to the full stored key/ID.

Browser rename supplies exact `{id, label, expectedLabel, generation}`. Validate
the expected label against the bounded existing-label domain, without trimming
it. In the existing `BEGIN IMMEDIATE` transaction, compare both expected label
and credential generation before updating. A stale mismatch is a conflict, with
no write. Same-name submission is a successful no-op after the expected-state
check. An A-to-B-to-A name cycle may pass expected-label comparison: that is
acceptable because only current display metadata is being replaced. No new
revision column or generic idempotency framework is justified.

Permit renaming a revoked instance so retained history can still be identified;
it stays revoked. Rotation/revocation races fail a stale generation comparison.
Policy/grant changes can coexist because rename never writes those columns.
Keep the current authority revision `digest({client, grants})`: it includes label,
so a rename conservatively invalidates an open grant editor. Do not remove label
from the revision contract or increment generation. A fresh authority read is
required before the next grant edit; effective permissions remain identical.

The additive browser endpoint is `POST /api/local/mcp/rename`, under the existing
exact local route, Host/Origin, browser header, session, JSON and body-size checks.
Return a small confirmed current-client identity/name response, not secrets.
Reject extra/missing/wrongly typed fields and unknown IDs; classify stale state
as 409. A failed/lost HTTP response is unconfirmed, never automatic retry. Read
the current name to reconcile; a read establishes present state, not whether the
particular unacknowledged submission committed. A transaction exception before
commit rolls back; an interrupted reply after commit leaves the new name durable.

Source CLI adds `local-mcp rename --id CLIENT_ID --label 'Name'`. It reads the
current expected label/generation then calls the same transactional method;
overlapping changes fail instead of retrying. Preserve generic failure output,
summary-only stdout and IDs beginning with hyphens. Installed CLI adds `mcp rename`
through both native and runtime allowlists/help. It retains Quit/exclusive-owner
requirements and managed admission, including explicit pending-store selection.
The installed wrapper retains its broader Unicode control/format argument
restriction, including rejection of joiner emoji; browser/source rename only
rejects C0/DEL. Command support does not imply identical Unicode acceptance.

### Resolve Only Visible Names

Add `POST /api/local/mcp/labels` with exact `{ids}`: 1–100 distinct valid 22-character
base64url IDs, bounded JSON input, and a bounded response of `{items: [{id,label}]}`.
Use a dedicated principal-scoped, parameterized SQL projection with SQL-level
type/byte bounds before materialization. Include revoked rows. Missing rows are
omitted; malformed/unusable label rows fall back to the caller's stable ID rather
than requiring an authority snapshot. Return no token/digest, generation, grants,
maximum policy, timestamps or history payload. This lookup must work even when
grants exceed the authority-inspection bound. It must not call list/inspect or
crawl the complete client registry.

Use one local presentation helper/component for label + an 8-character stable ID
suffix, with the complete stable key available in accessible text/details. Short
IDs are a visual aid, never a key or uniqueness claim; full-ID inspection must
remain usable for same-label/same-prefix clients. With missing, blank, malformed
or unavailable names, display the full original ID/key. Preserve hosted client
labels and non-MCP attribution behavior; only exact `local:<valid ID>` actors
participate in this lookup. Do not add GraphQL label fields or change existing
history/attribution query shapes.

A small local-only shared hook/map batches IDs from loaded rows and active filter
chips. Request at most 100 per batch, fetching only additional IDs as pages load;
never one request per row. Its cache belongs to the mounted authenticated view,
not persistent storage or a module-global cross-session cache. Clear/abort it on
lock, expiry, logout and unmount; discard late reads by generation. Invalidate
on management BroadcastChannel messages, focus/pageshow and confirmed rename,
so another window/CLI rename is seen on refresh. Refresh names without replacing
event payloads, changing filters, revealing masked snapshots or replaying writes.
Failed name reads retain usable history with full-ID fallback and read-only retry.

Use this presentation for client rows, selected authority, action context,
history rows/filter chips and existing visible live preference attribution in
PreferenceItem. Do not nest a new interactive control inside
the existing expandable history row button. The outcome panel keeps the captured
attempted ID/name/new name so a later refresh cannot misattribute a mutation.

### Rename And View Activity UX

Provide an inline Rename form with explicit Save/Cancel, associated label,
64-character limit, error/status announcement and keyboard focus. Save disables
duplicate submissions. Cancel only discards an unsubmitted draft. Capture the
selected instance when opening; never retarget a draft after paging/selection.
Passive invalidation must not cancel a submitted operation or erase its outcome.
Preserve a draft on a failed submission; require a fresh read before resubmitting
stale/uncertain state. On lock/expiry/navigation, abort and discard all private
view/draft state; late responses cannot repopulate it. Apply current client names
after confirmed save and broadcast invalidation. Keep existing grant/revoke
outcome visibility, focus protection and authority-unavailable behavior intact.

View activity links to `/dashboard/history#mcp-client=<full ID>`. Strictly parse
that one fragment format and derive `local:<ID>`; reject malformed/duplicate or
unexpected fragments. Do not widen the HTTP page-query allowlist (currently only
the Next `_rsc` query is accepted). Show MCP Access initially and initialize both
history streams' exact-client filters, preserving the instance when switching
tabs or when HistoryTabs remounts children after focus/clear. The visible filter
chip shows name + ID while requests always use the exact full actor/client key.
Reset/removing or manually changing the client filter updates/clears the fragment
and shared selection so a later remount cannot silently restore it. Back/forward
and navigation between client links must update the selected filter, reset the
cursor and cancel stale history reads. Empty activity still identifies the client.
