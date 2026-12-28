# Demo session permission activity

[PR #215](https://github.com/loyalagents/context-router/pull/215) merged at `195a5421`.
See [connections and Activity](README.md) for CI, the later combined
package and open human checks. This historical design retains the registered
interfaces. The [review and trial record](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/demo-sidebar-redesign/activity-session.md#implementation-review-and-trial-checkpoint)
ties earlier tests to their original inputs.

## Scope and design

Show real dashboard permission changes interleaved with assistant requests in
Activity. This is explicitly bounded app-session history, not durable audit.
No database/schema migration, search/withheld-count changes, HCP implementation,
provider calls, or changes to permission enforcement. Keep presentation separate
from the temporary log so a future backend can replace the event source.

1. LocalUiManagement owns at most 50 permission events for its store/principal
   lifetime. Record the timestamp, unique ID, monotonic sequence, affected client,
   dashboard human actor, action, and bounded setting/rule differences. Record
   only after a successful main-editor Save, advanced grant edit or revocation;
   no preview, conflict, failure or no-op events. Save's revision check binds the
   before snapshot; compute after from the accepted policy/edits, not a later
   read that could describe another writer. No credentials or memory values.
   Log failures cannot turn an acknowledged committed mutation into an error.
   A lost browser response does not remove a server-recorded event. A process
   failure or uncertain storage acknowledgement can omit an event; no durable
   completeness claim is made. CLI edits are outside the recorded scope.
2. Add authenticated bounded POST read `/api/local/mcp/changes` and explicit
   `/api/local/mcp/changes/clear` routes through the existing local transport.
   Clear binds a random app-session ID and observed sequence cutoff so newer
   events survive and an old-runtime confirmation cannot clear a new session. Apply the
   existing session/origin/body checks. Update HTTP contracts and consumer census.
3. In demo Assistant access, merge session rows with loaded requests by recorded
   time and deterministic IDs. Include newest changes and change-only activity;
   older changes beyond the loaded request range wait for Load more. Respect
   client/date filters; hide changes under request-specific filters and explain
   why. Distinct permission styling, no request outcome badge, concise changed
   settings and expandable exact before/after. Current client names are display
   only. Show the latest-50/session-only limitation and distinguish recorded time
   from causality. Preserve current request labels and sensitive memory history.
4. After a confirmed permission Save that returned a session event ID, show
   View change in Activity. Extend the validated exact-client fragment with optional `&change=<eventId>`
   for highlighting/expansion; page query parameters are deliberately restricted.
   Preserve old client-only links, sidebar reset and Back/Forward handling. Expired/evicted direct links show an explicit unavailable notice; never select
   another event as a substitute. No
   automatic navigation, mutation replay or success inferred from later reads.
5. Keep clearing explicit: rename demo's existing control to Clear stored history,
   explain its two durable streams, and offer a separate Clear session permission
   changes control with confirmation. Each operation reports its own outcome.
   Refresh other windows and discard stale reads after clearing/lock/unmount.
