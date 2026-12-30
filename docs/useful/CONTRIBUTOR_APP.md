# Work on Context and Activity

Use **fictional information only**. This source app runs the React dashboard
and the local HCP provider in one process. It needs no installed app, Claude,
model, hosted account, database service, environment file or sibling repository.
It exposes no client connection or sharing flow. Use a trusted local checkout
and browser. Development builds serve source and allow hot reload.

## Start and unlock

Complete [contributor setup](../../README.md#contributor-start) once. In an
interactive terminal at the repository root, run

```sh
pnpm dev:demo
```

The command checks the toolchain, generates the Prisma client the backend
build needs, compiles the provider and starts Next in development mode.
There is no database migration or PostgreSQL connection. Leave the terminal
open. Stop with Ctrl-C before restarting or changing profiles.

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
4. Stop between commands. Try `pnpm dev:demo --profile rowan` and then
   `pnpm dev:demo --profile empty`. Rowan has a separate sample to approve.
   Empty starts with no memories, grants or Activity. Neither should show
   Marina's change. Reopen Marina with the default command.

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

Edit [Activity.tsx](../../apps/web/contributor/Activity.tsx) for history,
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

The private, Git-ignored `.cr-dev-demo/` in this checkout holds selection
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
CR_KEEP_TEST_ARTIFACTS=1 node --test apps/web/test/app-contributor-browser.test.mjs
```

The test edits a private source copy, checks Context and Session hot reload,
keyboard navigation, draft recovery, competing edits, interrupted connections,
one-use approval, Activity and isolated reopens. It also probes the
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

See [P1 scope and limits](../plans/active/hcp-app-migration/README.md#p1-give-contributors-a-working-app)
for remaining work.
