# Work on Context, Connections, Activity and Profiles

Use **fictional information only**. This source app runs the React dashboard
and the local HCP provider in one process. It needs no installed app, Claude,
model, hosted account, database service, environment file or sibling repository.
Connections simulates two local assistants. The provider makes the access
decisions and reads the actual profile. No external client connects. Use a
trusted local checkout and browser. Development builds serve source and allow
hot reload.

**P2 starts with fresh synthetic profiles.** The first launch in a checkout
uses `.cr-dev-demo-v2/`. The launcher leaves the earlier `.cr-dev-demo/`
directory alone. Your P1 edits and Activity stay there. A sample with the same
name in P2 has a separate identity. Keep both directories private and in place.

## Start and unlock

Complete [contributor setup](../../README.md#contributor-start) once. In an
interactive terminal at the repository root, run

```sh
pnpm dev:demo
```

The command checks the toolchain, generates the Prisma client the backend
build needs, compiles the provider and starts Next in development mode.
There is no database migration or PostgreSQL connection. Leave the terminal
open. Switch profiles in the dashboard. Stop with Ctrl-C before restarting.

Use a checkout you own under a trusted path. The launcher checks the checkout
and its parents for symlinks, ownership and group or world write access.
If the path fails that check, start in a private checkout. Leave any
existing private directory and journals in place.

1. On first use review Marina's two fictional statements and the initialization
   notice in the terminal. Type `approve` within five minutes to load that
   exact sample. A different answer cancels cleanly. If review times out,
   run the command again. Subsequent starts keep your edits.
2. Open the printed `http://127.0.0.1:…/dashboard` address. It changes on
   restart. Open the private file named on the next line locally. Copy its
   contents into **Unlock code** and choose **Unlock dashboard**. Keep the file
   and code out of URLs, chat, screenshots and logs.
3. Each code works once for five minutes. Type `unlock` in the running
   terminal for a new one. Unlock again after a full page reload, lock or
   session expiry. Sessions last at most one hour.

## Try one change

1. Search for `checklist`. Change the **Your context** heading in
   [Context.tsx](../../apps/web/contributor/Context.tsx) and save the file.
   React Fast Refresh should update the heading and keep the search text.
   Undo the heading edit.
2. Select the checklist memory. Choose **Edit memory**, enter a new fictional
   preference and choose **Review change**. Compare the versions and expand
   **Exact change and restrictions**. **Back to editing** cancels the pending
   approval and keeps your wording. Review it again, then choose **Approve and
   save** to apply this one change. **Discard draft** exits the editor.
3. Open **Activity**. Find **Memory revised** and inspect its version. Stop,
   run `pnpm dev:demo` again and unlock. Verify the wording and history remain.
4. In **Profiles** choose **Switch** beside Rowan. Check the two fictional
   memories on first use and choose **Confirm switch**. Inspect Context and
   Activity. Neither should show Marina's changes. Switch back to Marina.

If a review fails or a save reply gets lost, choose **Check saved version**.
Compare the current wording with your draft. Matching text alone cannot
confirm who saved it. **Continue editing** keeps your draft and uses the
saved version as the starting point for a fresh review. The app never
retries an approval automatically. Opening **Activity** asks you to discard
the draft, so leave the comparison only when you are ready. **Retry activity**
and **Retry version** repeat just the failed read.

Returning to the tab briefly hides the dashboard while it checks the launcher
and session. An interrupted connection gets one retry. Only the same live
session can resume the edit. Locking, expiry, disconnection or a full page
reload clears the browser draft. Reviewed wording can remain in private storage.

## Create and withdraw a memory

In **Context**, choose **Add memory**. Select **General preferences**, enter
“Offer a printed checklist.” and choose **Review memory**. Check the wording,
category and purpose before choosing **Approve and save**. This works in an
empty profile. If the reply gets lost, use **Check saved memories** and
inspect **Activity** before submitting another change.

Choose **Withdraw memory** and **Confirm withdrawal** to stop future assistant
reads. Context marks the memory as withdrawn. You can still inspect older
versions in Activity. Withdrawal does not erase the record or recall copies.

## Try temporary access

1. Start with Marina’s checklist or create the preference above. In
   **Connections**, enroll **Controlled client A** and **Controlled client B**.
   Neither can read yet. Under A, choose **General preferences** and
   **Simulate request**. Try **Decline**, then request again. Each client can
   submit up to five requests per minute and have one pending request or
   active approval at a time.
2. Select just the checklist version. Choose a duration and **Review access**.
   Check the recipient, operator, purpose, selected versions, processing and
   deadline. **Approve access** allows reads until that time, at most 15 minutes
   from review. Already released copies have a separate use limit of up to one
   hour after each read. No data goes to a real assistant.
3. Enter `checklist` under **Search words** and choose **Run query and get**.
   The simulator queries the provider and retrieves the first match using its
   returned reference. Try **Work context** and repeat under B. Both should
   be denied. **Reconnect** under A keeps the original limits and deadline.
4. Give B its own approval. **Revoke access** under A ends all A connections’
   access. Try both reads again. B can still read. **Block** stops requests and
   access. **Unblock** allows new requests. **Disconnect** ends enrollment.
   If a reply is lost, refresh and inspect current access before acting again.
5. Edit the checklist and save. Restoring its original wording in another edit
   creates another version. Every approval that included the changed memory
   has ended. Request and approve again to read it. Restarting keeps enrollment
   and ends pending requests and temporary access.

When using a keyboard, press Space to select a version and Tab to reach
the duration and **Review access**. Review opens at its heading. After a
change, focus returns to the control if it still exists or to the
assistant's heading. A failed request focuses the alert. Moving elsewhere
while waiting keeps focus there. If you return to the tab during an
approval, the app checks the session and refreshes the card. It never
resubmits your decision.

## Check who had access

In **Activity** choose **Access** to see requests, decisions, read attempts,
denials and how access ended. Choose **Memory** to inspect saved versions or
**All** to follow both in order. The newest event comes first.

- A matching search normally shows a query followed by a get. A search with
  no matches shows only a query. The provider records its attempt to release
  each result. It can still withhold the response, and cannot confirm receipt.
  The timeline omits search words, memory text, references and credentials.
- **Access denied** identifies the enrolled assistant. For a single known
  category, the event can show what it requested. A refused reference
  never identifies another assistant's memory. An invalid bearer alone
  cannot identify an enrollment. The simulator can identify its enrolled
  assistant even before approval or after access ends.
- To bound repeated events, Activity records up to 120 denials per assistant
  in a rolling minute while the profile is active. Reconnecting or enrolling
  again does not reset this limit. The limit affects recording only.
- Disconnect A, enroll it again and try a read. Look for **Access denied**
  under the new enrollment number. Earlier events keep their original
  enrollment. Reconnecting during the same enrollment keeps its number.
- Leave a request open for five minutes or let an approval reach its deadline.
  Refresh Activity. Expiry is recorded when the provider observes it, including
  on restart. A request ended by a switch, restart, block or disconnect is
  separate from a request you declined.

## Replay the two-assistant exit checks

To revoke access at a precise moment without racing the dashboard, run the
[two P2 scenarios](../../apps/backend/test/local-database/hcp-experiment/app-connections.spec.ts)
from the repository root after contributor setup and the provider build.
They use private temporary profiles. No running app or assistant is needed.

```sh
pnpm --filter backend test:local-database:tests-only --runTestsByPath test/local-database/hcp-experiment/app-connections.spec.ts -t 'P2 exit'
```

Expect two passes. Omit `-t 'P2 exit'` to run the whole connection suite.

1. A and B each get approval for the same checklist version. Neither can
   use the other's reference, read work context or change purpose.
   Activity must attribute each refusal once. The test pauses A's
   query, A's get on a second connection and B's query after admission.
   It revokes A with time left. Both of A's replies and fresh retries
   must contain only a denial. B's pending query and next query and get
   succeed. Reopening preserves Activity and ends B's access.
2. A controlled clock reaches the original deadline after reconnect.
   A new approval ends on edit, even after restoring the wording.
   Switching profiles ends active access and a pending request. Restarting
   preserves enrollment and history while ending temporary access.

The dashboard uses the provider's read transactions and MCP serialization.
These tests also call the bearer-protected MCP handler in process. Only the
test controls timing. Separate [HTTPS tests](../../apps/backend/test/local-database/hcp-experiment/mcp.spec.ts)
exercise the protocol listener on loopback. The contributor app exposes
no such listener.

## Create and switch profiles

1. In **Profiles**, enter a unique fictional name of up to 80 characters and
   choose **Review new profile**. Check the destination and choose **Confirm
   switch**. This creates a separate blank profile. Canceling the review
   leaves the current profile and its access unchanged.
2. Check that Context and Activity are empty and neither assistant is enrolled.
   Add a memory, switch away, then use **Switch** to return to the saved
   profile. Its memories and Activity stay here. **Empty** is also a saved
   profile and keeps anything you add to it.
3. Try switching away from a profile with A approved and B waiting for a
   decision. Switch back. Both remain enrolled. Check Activity for A's
   revocation and B's ended request. Each needs fresh approval to read.
   Switching cannot recall previously released copies.

One profile is active across all tabs. Save your drafts first. The server
invalidates other sessions and unused codes on switch. Other tabs in the same
browser can recheck immediately. A separate browser or a tab without shared
notifications may still display the previous screen until you focus it or make
a request. The switching tab gets a new session with the original deadline.
An assistant connection cannot follow the switch. On first use of a sample,
expand **Exact sample** to check the initialization details.
Each switch review lasts up to five minutes.

If the reply is lost, open the running dashboard address again and type
`unlock` in the terminal for a fresh code. Check **Profiles** before trying
again. If the launcher cannot issue a code, preserve the directory and restart
the command. The default launch always selects Marina. Use
`pnpm dev:demo --profile rowan` or `pnpm dev:demo --profile empty` to start
elsewhere. Select named profiles in the dashboard after unlocking.

## Change the interface

Edit [Connections.tsx](../../apps/web/contributor/Connections.tsx) for access,
[Activity.tsx](../../apps/web/contributor/Activity.tsx) for history,
[Profiles.tsx](../../apps/web/contributor/Profiles.tsx) for profile review,
[Session.tsx](../../apps/web/contributor/Session.tsx) for unlock and
[contributor.css](../../apps/web/contributor/contributor.css) for styles.
[DemoShell](../../apps/web/components/local/DemoShell.tsx) and
[ContextList](../../apps/web/components/local/ContextList.tsx) also serve
the existing dashboard. The [typed management interface](../../apps/backend/src/infrastructure/hcp-experiment/app-contract.ts)
connects React to [the provider](../../apps/backend/src/infrastructure/hcp-experiment/app-management.ts).
Restart the command after editing provider or launcher code.
Run `pnpm --filter web lint` to check the contributor entry and shared UI.

## Start a sample over

Only one profile can run per checkout. To replace **only** an existing Marina
sample, stop the app and run

```sh
pnpm dev:demo --profile marina --reset-sample
```

Type `reset marina`, then review and approve the new sample. For Rowan substitute
`rowan` in both places. Empty has no sample to reset. Activation replaces the
selected identity, memories, history and credentials. Other profiles stay
unchanged. Cancellation before activation keeps the previous selection.

The private, Git-ignored `.cr-dev-demo-v2/` in this checkout holds selection
metadata, credentials, unlock files and separate SQLite stores. Inactive and
interrupted copies remain on disk. Reset provides no erasure guarantee.
Keep this directory private and in place. If startup refuses ownership,
check for another terminal serving the same checkout. Preserve the directory
and journals for investigation if startup still fails. Never copy in data or
keys from other stores, force a reset or edit the database to recover it.
If a tab disconnects, close it and open the current address from the terminal.
If locking cannot be confirmed, stop the command to invalidate all sessions.

## Focused browser check

Stop the command after its first successful build. With the
[pinned Chromium prerequisite](LOCAL_UI.md#automated-and-human-validation)
installed, run from the root

```sh
CR_KEEP_TEST_ARTIFACTS=1 node --unhandled-rejections=strict --test --test-concurrency=2 \
  apps/web/test/app-contributor-browser.test.mjs \
  apps/web/test/profile-switch-browser.test.mjs \
  apps/web/test/contributor-access-browser.test.mjs \
  apps/web/test/contributor-boundary-browser.test.mjs
```

The browser suite edits private source copies and checks Context and Session hot reload,
keyboard focus on both assistant cards, draft recovery, competing edits,
interrupted connections,
one-use approval, temporary reads, revocation, access Activity, profile
switches, competing tabs, lost replies and isolated reopens. The boundary suite probes the
legacy routes and interrupts a reset during review. The launcher test blocks
outbound socket connections, including to other local services. Private test copies remain
in the system temporary directory. Treat them as synthetic evidence.

Relaunches of the same private copy reuse a Node compile cache outside the
watched source and profile. Coverage runs and `NODE_DISABLE_COMPILE_CACHE=1`
disable it. Set `LOCAL_UI_TEST_TIMING=1` to report `contributor-timing` for
each launch. `startupMs` ends at server readiness. `firstRouteMs` measures
the first dashboard request or navigation. `compileMs` sums Next's rounded
compiler reports over the launch, including hot reloads. `restartMs` runs
from relaunch through authenticated access. These times overlap. A phase
that never ran or finished has a null duration, including on the deliberately
interrupted launch.

With `LOCAL_UI_TEST_PRESTART=1` and the private cache enabled, the seven
session-loss cases can prepare one locked dashboard tab ahead. Each uses
a fresh browser context with the same origin guard. The next case requests
its own one-use code only after the previous tab closes.

The optional `contributor-phases` record measures the launch's unlock,
Context and Session Fast Refresh, competing edit refresh, focus retries,
session loss and process shutdown. Refresh times include edits and restores.
`sessionLossMs` includes all seven cases. Within that interval, `tabPrepareMs`
sums page creation and navigation, and `tabWaitMs` measures how long the
test waited for those pages. These intervals overlap. Unmeasured phases are
null. The records omit paths, URLs, profile data and credentials.

The four P2 journeys start a fresh Chromium process alongside their private
provider. The launcher waits for complete output before reading each new
unlock file. No dashboard navigation starts until both processes are ready
and the origin guard is in place. Compare these overlapping phase totals
within each launch.

- `browserLaunchMs` includes the pinned executable check and browser launch.
- `navigationMs` sums dashboard navigations, including the first route.
- `authenticationMs` measures unlock through the expected UI or intercepted reply.
- `peerPrepareMs` measures preparing peer clients or tabs, including any
  navigation or authentication performed during that preparation.
- `peerWaitMs` measures the remaining wait for the second locked tab in each
  profile notification pair after the first tab has a draft. With the private
  cache and `LOCAL_UI_TEST_PRESTART=1`, navigation can overlap the draft.
  Unlock codes remain sequential. New-profile tabs open only after the
  server confirms the switch.
- `profileSwitchMs` measures confirmation through the observed outcome,
  including deliberately held, refused and dropped replies.

See [P2 scope and limits](../plans/active/hcp-app-migration/README.md#p2-complete-the-shared-product-flows)
for remaining work.
