import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { prepareDraftPair, runContributorTabs } from './browser-processes.mjs';
import { launchTiming, post, repo, run, stage, startContributorPair } from './contributor-fixture.mjs';
import { localUiBrowserPrerequisite } from '../../../scripts/local-migration/local-ui-browser.mjs';

function startJourney(t, fixture, args = [], approve = true) {
  const timing = launchTiming(t, fixture);
  return startContributorPair(t, () => run(t, fixture, args, approve, timing), async () => {
    const launched = timing.phase('browserLaunchMs');
    const browser = await chromium.launch({
      executablePath: localUiBrowserPrerequisite(repo).executable,
      headless: true,
    });
    launched();
    return browser;
  });
}

async function navigate(server, tab, route = '/dashboard') {
  const first = server.timing.firstRoute();
  const navigated = server.timing.phase('navigationMs');
  await tab.goto(server.origin + route, { timeout: 65000 });
  navigated();
  first();
}

const focusTab = (page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));

test(
  'Connections keyboard focus follows the acting assistant and respects a later move',
  { timeout: 120000 },
  async (t) => {
    const fixture = stage();
    const { browser, server } = await startJourney(t, fixture);
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1')
      t.diagnostic('Retained synthetic keyboard journey in ' + fixture.root);
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === server.origin) return route.continue();
      errors.push('Unexpected browser destination');
      return route.abort();
    });
    const client = (id) => page.getByRole('region', { name: 'Controlled client ' + id });
    const button = (card, name) => card.getByRole('button', { name, exact: true });
    const heading = (id) => client(id).getByRole('heading', { name: 'Controlled client ' + id });
    const idle = () => page.locator('main.flow-page [aria-busy="false"]').waitFor();
    const focusFailures = [];
    const checkFocus = async (target, step) => {
      await idle();
      const other = await target.evaluate((node) =>
        document.activeElement === node ? null : document.activeElement?.tagName || 'none',
      );
      if (other) focusFailures.push(step + ' focused ' + other);
    };
    await navigate(server, page, '/dashboard/permissions');
    const loggedIn = server.timing.phase('authenticationMs');
    await page.getByLabel('Unlock code').fill(server.code);
    await button(page, 'Unlock dashboard').press('Enter');
    await client('A').waitFor();
    loggedIn();
    const a = client('A');
    const b = client('B');
    for (const id of ['A', 'B']) {
      await button(client(id), 'Enroll').press('Enter');
      await button(client(id), 'Simulate request').waitFor();
      await checkFocus(heading(id), 'Enroll ' + id);
    }
    const select = async (id) => {
      const card = client(id);
      await button(card, 'Simulate request').press('Enter');
      const entry = card.getByRole('checkbox', { name: /numbered checklist/ });
      await entry.waitFor();
      await checkFocus(heading(id), 'Simulate request ' + id);
      await entry.press('Space');
      await page.keyboard.press('Tab');
      await checkFocus(card.getByLabel('Access duration'), 'Tab after selection ' + id);
      await page.keyboard.press('Tab');
      await checkFocus(button(card, 'Review access'), 'Tab after duration ' + id);
    };
    await select('A');
    await page.keyboard.press('Enter');
    await button(a, 'Approve access').waitFor();
    await checkFocus(a.getByRole('heading', { name: 'Review access' }), 'Review A');
    await page.keyboard.press('Tab');
    await checkFocus(button(a, 'Approve access'), 'Tab after review A');
    await page.keyboard.press('Enter');
    await button(a, 'Revoke access').waitFor();
    await checkFocus(heading('A'), 'Approve A');

    const search = b.getByLabel('Search words');
    await search.focus();
    const refreshed = page.waitForResponse('**/manage/app/connections');
    await focusTab(page);
    await refreshed;
    await checkFocus(search, 'Session refresh while typing in B');
    await button(a, 'Revoke access').press('Enter');
    await button(a, 'Simulate request').waitFor();
    await checkFocus(heading('A'), 'Revoke A');

    await select('B');
    const review = await holdReply(page, 'reviewAccess');
    await page.keyboard.press('Enter');
    assert.equal(await review.captured, 200);
    const link = page.getByRole('link', { name: 'Activity', exact: true });
    await link.focus();
    await review.resume();
    await button(b, 'Approve access').waitFor();
    await checkFocus(link, 'Review B after moving to navigation');
    const approval = await holdReply(page, 'approveAccess');
    await button(b, 'Approve access').press('Enter');
    assert.equal(await approval.captured, 200);
    approval.drop();
    await button(b, 'Revoke access').waitFor();
    await checkFocus(page.getByRole('alert').filter({ hasText: /outcome unknown/i }), 'Lost approval B');

    await select('A');
    await page.keyboard.press('Enter');
    await button(a, 'Approve access').waitFor();
    const stale = await holdReply(page, 'approveAccess', { stale: true });
    await button(a, 'Approve access').press('Enter');
    assert.equal(await stale.captured, 409);
    await stale.resume();
    await button(a, 'Decline').waitFor();
    await checkFocus(page.getByRole('alert').filter({ hasText: /Request refused/ }), 'Stale approval A');

    // Deliver the action or its follow-up read while the dashboard is inert.
    // Only a fresh read after the same session resumes can settle the action.
    const order = [];
    let approvalPosts = 0;
    page.on('request', (request) => {
      if (request.url().endsWith('/manage/app/approveAccess')) approvalPosts++;
      if (request.url().endsWith('/manage/app/connections')) order.push('read');
    });
    page.on('response', (response) => {
      if (response.url().endsWith('/manage/app/session')) order.push('verified');
    });
    const overlap = async (control, action, expected, { drop = false, move = false } = {}) => {
      const held = await holdReply(page, action);
      await control.press('Enter');
      assert.equal(await held.captured, 200);
      if (move) await link.focus();
      const session = await holdReply(page, 'session');
      await focusTab(page);
      assert.equal(await session.captured, 200);
      order.length = 0;
      if (drop) {
        const failed = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/manage/app/' + action));
        held.drop();
        await failed;
      } else await held.resume();
      await page.evaluate(() => new Promise(requestAnimationFrame));
      const fresh = page.waitForResponse('**/manage/app/connections', { timeout: 5000 });
      await session.resume();
      assert.equal((await fresh).status(), 200);
      await idle();
      assert.deepEqual(order, ['verified', 'read']);
      const focused = await expected.evaluateAll(
        (nodes) => nodes.length === 1 && document.activeElement === nodes[0],
      );
      if (!focused) focusFailures.push(action + (drop ? ' lost' : ' received') + ' during recheck');
    };
    await overlap(button(a, 'Decline'), 'connections', heading('A'), { drop: true });
    await overlap(button(b, 'Revoke access'), 'connections', heading('B'));
    await select('B');
    await page.keyboard.press('Enter');
    await button(b, 'Approve access').waitFor();
    await idle();
    await overlap(
      button(b, 'Approve access'),
      'approveAccess',
      page.getByRole('alert').filter({ hasText: /outcome unknown/i }),
      { drop: true },
    );
    assert.equal(approvalPosts, 1);
    await button(b, 'Revoke access').waitFor();
    await overlap(button(a, 'Simulate request'), 'simulateRequest', link, { move: true });
    const selected = a.getByRole('checkbox', { name: /numbered checklist/ });
    await selected.press('Space');
    await overlap(button(a, 'Review access'), 'reviewAccess', a.getByRole('heading', { name: 'Review access' }));
    assert.deepEqual(errors, []);
    assert.deepEqual(focusFailures, []);
    assert.match(await a.innerText(), /numbered checklist/);
    await button(a, 'Back to selection').press('Enter');
    await selected.waitFor();
    assert.equal(await selected.isChecked(), true);
  },
);

test(
  'reviewed creation, temporary access, corrections and withdrawal in an empty profile',
  { timeout: 150000 },
  async (t) => {
    const fixture = stage();
    const { browser, server } = await startJourney(t, fixture, ['--profile', 'empty'], false);
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1')
      t.diagnostic('Retained synthetic access journey in ' + fixture.root);
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === server.origin) return route.continue();
      errors.push('Unexpected browser destination');
      return route.abort();
    });
    const button = (name, within = page) => within.getByRole('button', { name, exact: true });
    const visit = (name) => page.getByRole('link', { name, exact: true }).click();
    const detail = page.getByRole('complementary', { name: 'Memory details' });
    const marker = 'Offer a printed checklist.';
    await navigate(server, page, '/dashboard/permissions');
    const loggedIn = server.timing.phase('authenticationMs');
    await page.getByLabel('Unlock code').fill(server.code);
    assert.doesNotMatch(await page.locator('body').innerText(), /Controlled client/);
    await button('Unlock dashboard').click();
    await page.getByRole('region', { name: 'Controlled client A' }).waitFor();
    loggedIn();
    await visit('Context');
    await page.getByText('No memories yet').waitFor();
    await button('Add memory').click();
    await page.getByLabel('Memory text').fill(marker);
    await button('Review memory').click();
    await detail.getByText(marker, { exact: true }).waitFor();
    await button('Back to editing').click();
    assert.equal(await page.getByLabel('Memory text').inputValue(), marker);
    await button('Review memory').click();
    let approvals = 0;
    page.on('request', (r) => {
      if (r.url().endsWith('/manage/app/approve')) approvals++;
    });
    await page.route(
      '**/manage/app/approve',
      async (route) => {
        assert.equal((await route.fetch()).status(), 200);
        await route.abort();
      },
      { times: 1 },
    );
    await button('Approve and save').click();
    await page.getByText(/Save outcome unknown/).waitFor();
    await button('Check saved memories').click();
    await detail.getByText(/matches your draft/i).waitFor();
    await button('Discard draft').click();
    await button(marker).waitFor();
    assert.equal(approvals, 1);
    await button('Add memory').click();
    await page.getByLabel('Category', { exact: true }).selectOption('work_context');
    const work = 'Project checklist for Thursday.';
    await page.getByLabel('Memory text').fill(work);
    await button('Review memory').click();
    await detail.getByText(/Plan the synthetic person's work/).waitFor();
    await button('Approve and save').click();
    await button(work).waitFor();
    await detail.getByText(work, { exact: true }).waitFor();

    await visit('Connections');
    const client = (id) => page.getByRole('region', { name: 'Controlled client ' + id, exact: true });
    const a = client('A'),
      b = client('B');
    const action = (card, name) => button(name, card).click();
    const read = async (card, expected, category = 'general_preferences') => {
      await card.getByLabel('Read category').selectOption(category);
      await card.getByLabel('Search words').fill('checklist');
      await action(card, 'Run query and get');
      await card.getByRole('status').filter({ hasText: expected }).waitFor();
      await page.locator('main.flow-page [aria-busy="false"]').waitFor();
    };
    const prepare = async (card) => {
      await action(card, 'Simulate request');
      const entry = card.getByRole('checkbox', { name: /printed checklist/ });
      assert.equal(await entry.isChecked(), false);
      assert.equal(await button('Review access', card).isDisabled(), true);
      await entry.check();
      await card.getByLabel('Access duration').selectOption('300');
      await action(card, 'Review access');
      await page.getByRole('heading', { name: 'Review access' }).waitFor();
      const terms = await card.innerText();
      assert.match(terms, /Synthetic fixture operator/);
      assert.match(terms, /1 hour/);
      assert.match(terms, /read.only/i);
      assert.match(terms, /version \d/i);
      assert.match(terms, /printed checklist/);
      assert.doesNotMatch(terms, /Project checklist/);
      assert.match(terms, /directives/i);
      if (process.env.CR_KEEP_TEST_ARTIFACTS === '1') {
        await page.screenshot({
          path: path.join(fixture.root, 'access-' + Date.now() + '.png'),
          fullPage: true,
        });
      }
    };
    for (const card of [a, b]) await action(card, 'Enroll');
    await action(b, 'Simulate request');
    await action(b, 'Decline');
    await read(b, /Access denied/);
    await prepare(a);
    // A second person session declines the request before the first
    // session can approve. The stale review must disappear on refusal.
    const peerReady = server.timing.phase('peerPrepareMs');
    const peer = await (await post(server.origin, 'unlock', { code: await server.nextCode() })).json();
    peerReady();
    const auth = { 'x-cr-session': peer.session, 'x-cr-csrf': peer.csrf };
    const { clients } = await (await post(server.origin, 'connections', {}, auth)).json();
    const { clientId, stateKey } = clients.find((c) => c.clientId === 'a');
    assert.equal(
      (await post(server.origin, 'connection', { clientId, stateKey, action: 'decline' }, auth)).status,
      200,
    );
    await button('Approve access').click();
    await page
      .getByRole('alert')
      .filter({ hasText: /refused/i })
      .waitFor();
    await button('Simulate request', a).waitFor();
    await read(a, /Access denied/);
    // Closing this tab's review cannot deny an approval in another tab.
    await prepare(a);
    const next = await (await post(server.origin, 'connections', {}, auth)).json();
    const pending = next.clients.find((c) => c.clientId === 'a');
    const review = await (
      await post(server.origin, 'reviewAccess', {
        clientId,
        stateKey: pending.stateKey,
        entries: pending.pending.entries.map(({ id, version }) => ({ id, version })),
        durationSeconds: 300,
      }, auth)
    ).json();
    assert.equal(
      (await post(server.origin, 'approveAccess', { handle: review.handle }, auth)).status,
      200,
    );
    await button('Back to selection').click();
    await button('Revoke access', a).waitFor();
    assert.doesNotMatch(await page.locator('main').innerText(), /No access granted/i);
    // A delayed snapshot taken before revocation must not swallow the fresh
    // access check requested when this tab gets focus again.
    const captured = Promise.withResolvers();
    const resume = Promise.withResolvers();
    await page.route('**/manage/app/connections', async (route) => {
      const response = await route.fetch();
      captured.resolve(await response.json());
      await resume.promise;
      await route.fulfill({ response });
    }, { times: 1 });
    await button('Refresh').click();
    const stale = (await captured.promise).clients.find((c) => c.clientId === 'a');
    try {
      const revoked = await post(server.origin, 'connection', {
        clientId, stateKey: stale.stateKey, action: 'revoke',
      }, auth);
      assert.equal(revoked.status, 200);
      await page.evaluate(() => new Promise((resolve) => {
        window.addEventListener('context-router.session-resumed', () => resolve(true), { once: true });
        window.dispatchEvent(new Event('focus'));
      }));
    } finally {
      resume.resolve();
    }
    await page.locator('main.flow-page [aria-busy="false"]').waitFor();
    assert.equal(await button('Revoke access', a).count(), 0);
    await button('Simulate request', a).waitFor();
    await prepare(a);
    // Lose a successful approval. Refresh the current grant without replay.
    let accessApprovals = 0;
    page.on('request', (r) => {
      if (r.url().endsWith('/manage/app/approveAccess')) accessApprovals++;
    });
    await page.route(
      '**/manage/app/approveAccess',
      async (route) => {
        assert.equal((await route.fetch()).status(), 200);
        await route.abort();
      },
      { times: 1 },
    );
    await button('Approve access').click();
    await page
      .getByRole('alert')
      .filter({ hasText: /outcome unknown/i })
      .waitFor();
    await button('Revoke access', a).waitFor();
    assert.equal(accessApprovals, 1);
    await read(a, /printed checklist/);
    await read(a, /Access denied/, 'work_context');
    await action(a, 'Reconnect');
    await read(a, /printed checklist/);
    await read(b, /Access denied/);
    await prepare(b);
    await page.locator('main.flow-page [aria-busy="false"]').waitFor();
    assert.equal(await button('Revoke access', a).isEnabled(), true);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.setViewportSize({ width: 1280, height: 800 });
    await button('Approve access').click();
    await action(a, 'Revoke access');
    await read(a, /Access denied/);
    await read(b, /printed checklist/);
    await b.getByLabel('Search words').fill('absent-phrase');
    await action(b, 'Run query and get');
    await b.getByText(/No matching memories/).waitFor();
    await page.locator('main.flow-page [aria-busy="false"]').waitFor();
    await visit('Context');
    await button(marker).click();
    for (const value of ['Use a spoken summary.', marker]) {
      await button('Edit memory').click();
      await page.getByLabel('New wording').fill(value);
      await button('Review change').click();
      await button('Approve and save').click();
      await button(value).waitFor();
    }
    await visit('Connections');
    await read(b, /Access denied/);
    await action(b, 'Block');
    await button('Unblock', b).waitFor();
    assert.equal(await button('Simulate request', b).count(), 0);
    await action(b, 'Unblock');
    await action(b, 'Disconnect');
    await button('Enroll', b).waitFor();
    await visit('Context');
    await button(marker).click();
    await button('Withdraw memory').click();
    await detail
      .getByText(/history/i)
      .first()
      .waitFor();
    await button('Confirm withdrawal').click();
    await detail.getByText('Withdrawn', { exact: true }).waitFor();
    assert.equal(await button('Edit memory').count(), 0);
    await visit('Activity');
    await page.getByText('Memory withdrawn', { exact: true }).waitFor();
    await button('Inspect version').first().click();
    await page.getByText(marker, { exact: true }).waitFor();
    await button('Access').waitFor({ timeout: 5000 });
    await button('Access').click();
    const log = page.getByRole('list', { name: 'Activity' });
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1')
      await page.screenshot({ path: path.join(fixture.root, 'access-activity.png') });
    assert.equal(await button('Inspect version').count(), 0);
    assert.doesNotMatch(await page.locator('main').innerText(), /checklist|absent-phrase/i);
    const rows = log.getByRole('listitem');
    for (const [action, detail] of [
      ['Request declined', /Controlled client B · Enrollment 1/],
      ['Access approved', /1 version/],
      ['Access denied', /Work context/],
      ['Query attempted', /0 matches.*receipt unconfirmed/i],
      ['Get attempted', /1 version.*receipt unconfirmed/i],
      ['Access revoked', /Controlled client A · Enrollment 1/],
      ['Disconnected', /Controlled client B · Enrollment 1/],
    ]) {
      assert.ok(await rows.filter({ hasText: action }).filter({ hasText: detail }).count(), action);
    }
    await button('Memory').click();
    assert.doesNotMatch(await log.innerText(), /Controlled client/);
    assert.ok(await button('Inspect version').count());
    await button('All').click();
    await log.getByText('Memory withdrawn').waitFor();
    await log.getByText('Get attempted').first().waitFor();
    assert.equal(await page.getByText(marker, { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
  },
);

async function holdReply(tab, action, { stale = false } = {}) {
  const pattern = '**/manage/app/' + action;
  const captured = Promise.withResolvers();
  const pause = Promise.withResolvers();
  const guard = setTimeout(() => {
    captured.resolve('Timed out waiting for ' + action);
    pause.resolve('drop');
  }, 14000);
  const release = (outcome) => {
    clearTimeout(guard);
    pause.resolve(outcome);
  };
  await tab.route(
    pattern,
    async (route) => {
      const response = await route.fetch(stale ? { postData: { handle: 'stale' } } : {});
      captured.resolve(response.status());
      if ((await pause.promise) === 'drop') return route.abort();
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  return {
    captured: captured.promise,
    drop: () => release('drop'),
    async resume() {
      const late = tab.waitForResponse(pattern);
      release();
      const response = await late;
      if (response.ok()) await response.finished();
    },
  };
}

test(
  'profile switch notifications only retire the outgoing activation',
  { timeout: 120000 },
  async (t) => {
    const fixture = stage();
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1')
      t.diagnostic('Retained synthetic peer switches in ' + fixture.root);
    const { browser, server } = await startJourney(t, fixture);
    const button = (tab, name) => tab.getByRole('button', { name, exact: true });
    for (const [name, outcome] of [
      ['Rowan', 'success'],
      ['Marina', 'dropped'],
      ['Rowan', 'locked'],
      ['Marina', 'before commit'],
      ['Marina', 'refused'],
    ]) {
      await t.test(outcome, async (sub) => {
        const context = await browser.newContext();
        sub.after(() => context.close());
        context.setDefaultTimeout(5000);
        await context.route('**/*', (route) =>
          new URL(route.request().url()).origin === server.origin ? route.continue() : route.abort(),
        );
        async function openLocked() {
          const prepared = server.timing.phase('peerPrepareMs');
          const tab = await context.newPage();
          await navigate(server, tab);
          prepared();
          return tab;
        }
        async function enter(tab, held = false) {
          const loggedIn = server.timing.phase('authenticationMs');
          const reply = held && (await holdReply(tab, 'unlock'));
          await tab.getByLabel('Unlock code').fill(await server.nextCode());
          await button(tab, 'Unlock dashboard').click();
          if (reply) assert.equal(await reply.captured, 200);
          else await button(tab, 'Edit memory').waitFor();
          loggedIn();
          return { tab, reply };
        }
        async function draft(tab) {
          await enter(tab);
          await button(tab, 'Edit memory').click();
          await tab.getByLabel('New wording').fill('Keep this live draft');
        }
        const options = {
          prestart: process.env.LOCAL_UI_TEST_PRESTART === '1' && !!fixture.cacheEnv.NODE_COMPILE_CACHE,
          timing: server.timing,
        };
        const [old, tab] = await prepareDraftPair(options, openLocked, draft);
        await enter(tab);
        await tab.getByRole('link', { name: 'Profiles' }).click();
        await button(tab, 'Switch to ' + name).click();
        if (outcome === 'before commit') {
          const opening = await enter(await openLocked(), true);
          const recheck = await holdReply(opening.tab, 'session');
          await tab.route('**/manage/app/approveProfile', (route) => route.abort());
          const checked = old.waitForResponse('**/manage/app/session');
          const switched = server.timing.phase('profileSwitchMs');
          await button(tab, 'Confirm switch').click();
          await tab.getByText(/Switch outcome unknown/).waitFor();
          assert.equal((await checked).status(), 200);
          assert.equal(await old.getByLabel('New wording').inputValue(), 'Keep this live draft');
          // Leaving during the extra verification cannot resurrect the
          // pending unlock, even though its server-side session is live.
          await opening.reply.resume();
          assert.equal(await recheck.captured, 200);
          await opening.tab.evaluate(() => window.dispatchEvent(new Event('pagehide')));
          await recheck.resume();
          await button(opening.tab, 'Unlock dashboard').waitFor();
          switched();
          return;
        }
        // A real refusal sent just before another tab switches must not
        // return an overtaken session to the previous profile.
        if (outcome === 'refused') {
          const refusal = await holdReply(tab, 'approveProfile', { stale: true });
          const switched = server.timing.phase('profileSwitchMs');
          await button(tab, 'Confirm switch').click();
          assert.equal(await refusal.captured, 409);
          const other = await openLocked();
          await enter(other);
          await other.getByRole('link', { name: 'Profiles' }).click();
          await button(other, 'Switch to ' + name).click();
          await button(other, 'Confirm switch').click();
          await old.getByLabel('Unlock code').waitFor();
          await refusal.resume();
          await tab.getByLabel('Unlock code').waitFor();
          switched();
          return;
        }
        const switchReply = await holdReply(tab, 'approveProfile');
        const switched = server.timing.phase('profileSwitchMs');
        await button(tab, 'Confirm switch').click();
        assert.equal(await switchReply.captured, 200);
        // These two sessions belong to the new profile before the approving
        // tab has received its response. One unlock is still in transit.
        const [fresh, pending] = await prepareDraftPair(options, openLocked, draft);
        const opening = await enter(pending, true);
        if (outcome === 'locked') await button(tab, 'Lock dashboard').click();
        if (outcome === 'success') await switchReply.resume();
        else switchReply.drop();
        try {
          await old.getByLabel('Unlock code').waitFor();
        } finally {
          await opening.reply.resume();
        }
        await opening.tab.getByLabel('Active profile').getByText(name).waitFor();
        await fresh.getByLabel('Active profile').getByText(name).waitFor();
        assert.equal(await fresh.getByLabel('New wording').inputValue(), 'Keep this live draft');
        switched();
      });
    }
  },
);

test(
  'switches reviewed profiles, retires other tabs and reopens isolated access Activity',
  { timeout: 140000 },
  async (t) => {
    const fixture = stage();
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1')
      t.diagnostic('Retained synthetic profile journey in ' + fixture.root);
    const { browser, server: initial } = await startJourney(t, fixture);
    let server = initial;
    const context = await browser.newContext();
    const errors = [];
    context.on('weberror', (e) => errors.push(e.error().message));
    await context.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === server.origin) return route.continue();
      errors.push('Unexpected browser destination');
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const button = (name, within = page) => within.getByRole('button', { name, exact: true });
    const visit = (name) => page.getByRole('link', { name, exact: true }).click();
    const unlock = async (tab, code) => {
      await navigate(server, tab);
      const loggedIn = server.timing.phase('authenticationMs');
      await tab.getByLabel('Unlock code').fill(code);
      await button('Unlock dashboard', tab).click();
      await tab.getByRole('heading', { name: 'Your context' }).waitFor();
      loggedIn();
      server.timing.authenticated();
    };
    const active = (name) =>
      page.getByLabel('Active profile').getByText(name, { exact: true }).waitFor();
    const review = async (name) => {
      await button('Switch to ' + name).click();
      await page.getByRole('heading', { name: 'Switch to ' + name + '?' }).waitFor();
    };
    const confirm = async (name) => {
      const switched = server.timing.phase('profileSwitchMs');
      await button('Confirm switch').click();
      await active(name);
      await page.getByText('Current', { exact: true }).waitFor();
      switched();
    };
    await unlock(page, server.code);
    await page.getByRole('link', { name: 'Profiles' }).waitFor({ timeout: 5000 });
    await button('Edit memory').click();
    await page.getByLabel('New wording').fill('Do not switch yet');
    page.once('dialog', (dialog) => dialog.dismiss());
    await visit('Profiles');
    assert.equal(await page.getByLabel('New wording').inputValue(), 'Do not switch yet');
    await button('Discard draft').click();
    await visit('Connections');
    const a = page.getByRole('region', { name: 'Controlled client A' });
    await button('Enroll', a).click();
    await button('Simulate request', a).click();
    await a.getByRole('checkbox', { name: /numbered checklist/ }).check();
    await button('Review access', a).click();
    await button('Approve access', a).click();
    await button('Revoke access', a).waitFor();
    await visit('Profiles');
    await button('Switch to Rowan').waitFor();
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1')
      await page.screenshot({ path: path.join(fixture.root, 'profile-list.png') });
    await review('Rowan');
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1')
      await page.screenshot({ path: path.join(fixture.root, 'switch-review.png'), fullPage: true });
    const main = page.locator('main');
    const terms = await main.innerText();
    assert.match(terms, /one-sentence recommendation/);
    assert.match(terms, /fictional observatory/);
    assert.match(terms, /synthetic persona statements/);
    assert.match(terms, /temporary access/i);
    assert.match(terms, /other tabs/i);
    assert.match(terms, /copies/i);
    await page.getByText('Exact sample', { exact: true }).click();
    assert.match(await main.innerText(), /permittedPurposes/);
    await button('Cancel').click();
    await active('Marina');
    await visit('Connections');
    await button('Revoke access', a).waitFor();
    await visit('Profiles');
    await review('Rowan');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.setViewportSize({ width: 1280, height: 800 });
    const peerReady = server.timing.phase('peerPrepareMs');
    const peer = await context.newPage();
    await unlock(peer, await server.nextCode());
    peerReady();
    await button('Edit memory', peer).click();
    await peer.getByLabel('New wording').fill('Another tab private draft');
    // A valid session reply already in flight must never restore the previous
    // profile or its draft after another tab switches.
    const held = await holdReply(peer, 'session');
    await focusTab(peer);
    assert.equal(await held.captured, 200);
    const changing = await holdReply(page, 'approveProfile');
    const switched = server.timing.phase('profileSwitchMs');
    await button('Confirm switch').click();
    try {
      assert.equal(await changing.captured, 200);
      await focusTab(page);
    } finally {
      await changing.resume();
    }
    await active('Rowan');
    switched();
    try {
      await peer.getByLabel('Unlock code').waitFor({ timeout: 5000 });
    } finally {
      await held.resume();
    }
    await peer.getByLabel('Unlock code').waitFor();
    assert.equal(await peer.locator('textarea').count(), 0);
    await visit('Context');
    await page.getByRole('button', { name: /one-sentence recommendation/ }).waitFor();
    assert.doesNotMatch(await main.innerText(), /checklist/);
    await visit('Connections');
    await button('Enroll', a).waitFor();
    await visit('Activity');
    await button('Access').click();
    await page.getByText('No access activity yet').waitFor();
    await visit('Profiles');
    const label = page.getByLabel('Profile name');
    await label.fill('marina');
    await button('Review new profile').click();
    await page
      .getByRole('alert')
      .filter({ hasText: /unique/i })
      .waitFor();
    await label.fill('Practice');
    await button('Review new profile').click();
    await page.getByRole('heading', { name: 'Create Practice and switch?' }).waitFor();
    // This time the peer is unlocking when the profile changes. Discard
    // the superseded login but keep the tab usable with a fresh code.
    const opening = await holdReply(peer, 'unlock');
    await peer.getByLabel('Unlock code').fill(await server.nextCode());
    await button('Unlock dashboard', peer).click();
    assert.equal(await opening.captured, 200);
    try {
      await confirm('Practice');
    } finally {
      await opening.resume();
    }
    await peer.getByLabel('Unlock code').waitFor({ timeout: 5000 });
    await peer.getByLabel('Unlock code').fill(await server.nextCode(), { timeout: 5000 });
    await button('Unlock dashboard', peer).click();
    await peer.getByLabel('Active profile').getByText('Practice').waitFor({ timeout: 5000 });
    await peer.close();
    await visit('Context');
    await page.getByText('No memories yet').waitFor();
    await visit('Activity');
    await page.getByText('No activity yet').waitFor();
    await visit('Profiles');
    await review('Marina');
    assert.equal(await page.getByText('Exact sample', { exact: true }).count(), 0);
    await confirm('Marina');
    await visit('Connections');
    await button('Simulate request', a).waitFor();
    assert.equal(await button('Revoke access', a).count(), 0);
    await visit('Activity');
    await page.getByText('Access revoked').waitFor();
    await visit('Profiles');
    await review('Practice');
    let approvals = 0;
    await page.route('**/manage/app/approveProfile', async (route) => {
      approvals++;
      assert.equal((await route.fetch()).status(), 200);
      await route.abort();
    });
    const dropped = server.timing.phase('profileSwitchMs');
    await button('Confirm switch').click();
    await page
      .getByRole('alert')
      .filter({ hasText: /switch outcome unknown/i })
      .waitFor();
    assert.equal(await page.getByLabel('Active profile').count(), 0);
    await unlock(page, await server.nextCode());
    await active('Practice');
    dropped();
    assert.equal(approvals, 1);
    await page.unroute('**/manage/app/approveProfile');
    await page.goto('about:blank');
    await server.stop();
    server = await run(t, fixture, [], false);
    await page.clock.install();
    await page.route('**/manage/app/unlock', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), remainingMs: 120000 } });
    });
    await unlock(page, server.code);
    await active('Marina');
    await visit('Activity');
    await page.getByText('Access revoked').waitFor();
    await button('Refresh').click();
    await page
      .getByText(/Controlled client A · Enrollment 1/)
      .first()
      .waitFor();
    await visit('Profiles');
    await review('Practice');
    await confirm('Practice');
    // A new credential does not reset the local lock deadline.
    await page.clock.fastForward(120001);
    await page.getByLabel('Unlock code').waitFor();
    assert.deepEqual(errors, []);
  },
);

// Wait for the second public probe even if Chromium dispatches the first
// request before dispatchEvent returns to the test.
async function waitForProbeRetry(page) {
  let probes = 0;
  const retry = page.waitForRequest(
    (req) => req.url().endsWith('/manage/app/instance') && ++probes === 2,
    { timeout: 5000 },
  );
  await Promise.all([retry, focusTab(page)]);
}

async function checkTransientFocus(page, wording, marker, failure) {
  if (failure === 'body') {
    // Keep the real 200 headers. The network stream then fails before any
    // JSON arrives, a different fetch failure from aborting the request.
    await page.evaluate(() => {
      const original = window.fetch;
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (!response.url.endsWith('/manage/app/session')) return response;
        window.fetch = original;
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError('Interrupted body'));
            },
          }),
          { status: response.status, headers: response.headers },
        );
      };
    });
  }
  const release = Promise.withResolvers();
  const calls = [];
  const intercept = async (route) => {
    const action = route.request().url().split('/').at(-1);
    calls.push(action);
    if (action === 'instance') assert.equal(route.request().headers()['x-cr-session'], undefined);
    if (failure === 'headers' && calls.length === 2) return route.abort();
    if (calls.length === 3) await release.promise;
    return route.fallback();
  };
  await page.route('**/manage/app/*', intercept);
  await wording.focus();
  try {
    await waitForProbeRetry(page);
    await page.getByText(/Rechecking this session/).waitFor({ timeout: 5000 });
    await focusTab(page);
    assert.equal(await wording.isVisible(), false);
    assert.equal(await page.locator('[inert] textarea').count(), 1);
  } finally {
    release.resolve();
  }
  await wording.waitFor({ timeout: 5000 });
  assert.equal(await wording.inputValue(), marker);
  assert.deepEqual(calls, ['instance', 'session', 'instance', 'session']);
  await page.unroute('**/manage/app/*', intercept);
}

async function checkSessionLoss(browser, server, prestart) {
  const outcomes = ['changed', 'lock', 'pagehide', 'expired', 'denied', 'malformed', 'late'];
  const options = { prestart, timing: server.timing };
  await runContributorTabs(browser, server.origin, outcomes, options, async (outcome, tab) => {
    const sessionReply = ['denied', 'malformed', 'late'].includes(outcome);
    const release = Promise.withResolvers();
    try {
      if (outcome === 'expired') {
        // Shorten only the browser deadline so the delayed probe can still
        // complete within its own five-second network timeout.
        await tab.clock.install();
        await tab.route('**/manage/app/unlock', async (route) => {
          const response = await route.fetch();
          await route.fulfill({ response, json: { ...(await response.json()), remainingMs: 3500 } });
        });
      }
      await tab.getByLabel('Unlock code').fill(await server.nextCode());
      await tab.getByRole('button', { name: 'Unlock dashboard' }).click();
      await tab.getByRole('button', { name: 'Edit memory' }).click();
      await tab.getByLabel('New wording').fill('Private until locked');
      const calls = [];
      let attempts = 0;
      await tab.route('**/manage/app/*', async (route) => {
        const req = route.request();
        if (req.headers()['x-cr-session'] || req.headers()['x-cr-csrf'])
          calls.push(req.url().split('/').at(-1));
        if (sessionReply) {
          if (req.url().endsWith('/session')) {
            if (outcome === 'denied') return route.fulfill({ status: 401 });
            if (outcome === 'malformed') return route.fulfill({ status: 200, body: '{' });
            const response = await route.fetch();
            await delay(75);
            return route.fulfill({ response, json: { ...(await response.json()), remainingMs: 20 } });
          }
        } else if (req.url().endsWith('/instance')) {
          attempts++;
          if (attempts === 1) return route.abort();
          if (outcome === 'changed') return route.fulfill({ json: { instance: 'another-run' } });
          if (attempts === 2) await release.promise;
        }
        return route.fallback();
      });
      if (sessionReply || outcome === 'changed') await focusTab(tab);
      else {
        await waitForProbeRetry(tab);
        if (outcome === 'lock') await tab.getByRole('button', { name: 'Lock dashboard' }).click();
        else if (outcome === 'pagehide')
          await tab.evaluate(() => window.dispatchEvent(new Event('pagehide')));
        else await tab.clock.fastForward(3501);
        const lateResponse = tab.waitForResponse('**/manage/app/instance', { timeout: 5000 });
        release.resolve();
        await (await lateResponse).finished();
      }
      if (outcome === 'denied') await tab.getByLabel('Unlock code').waitFor({ timeout: 5000 });
      else await tab.getByRole('heading', { name: 'Dashboard disconnected' }).waitFor({ timeout: 5000 });
      assert.equal(await tab.locator('textarea').count(), 0);
      assert.deepEqual(calls, sessionReply ? ['session'] : []);
      if (!sessionReply) assert.equal(attempts, 2);
    } catch (error) {
      throw new Error('Session probe case ' + outcome, { cause: error });
    } finally {
      release.resolve();
    }
  });
}

test(
  'contributor uses real React Fast Refresh, exact review, Activity and isolated reopens',
  { timeout: 240000 },
  async (t) => {
    const fixture = stage();
    const browser = await chromium.launch({
      executablePath: localUiBrowserPrerequisite(repo).executable,
      headless: true,
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    let expectedOrigin;
    await page.route('**/*', async (route) => {
      if (new URL(route.request().url()).origin !== expectedOrigin) {
        errors.push('Unexpected browser destination');
        return route.abort();
      }
      return route.continue();
    });
    page.on('pageerror', (e) => errors.push(e.message));
    const start = async (args = [], approve = true) => {
      const server = await run(t, fixture, args, approve);
      expectedOrigin = server.origin;
      const loaded = server.timing.firstRoute();
      await page.goto(server.origin + '/dashboard', { timeout: 65000 });
      loaded();
      const loggedIn = server.timing.phase('authenticationMs');
      await page.getByLabel('Unlock code').fill(server.code);
      await page.getByRole('button', { name: 'Unlock dashboard' }).click();
      await page.getByRole('heading', { name: 'Your context' }).waitFor();
      loggedIn();
      server.timing.authenticated();
      return server;
    };
    const first = await start();
    const target = path.join(fixture.app, 'contributor/Context.tsx');
    const original = fs.readFileSync(target, 'utf8');
    await page.getByLabel('Search your context').fill('checklist');
    const refreshedContext = first.timing.phase('contextRefreshMs');
    fs.writeFileSync(target, original.replace('Your context', 'Edited context'));
    await page.getByRole('heading', { name: 'Edited context' }).waitFor();
    assert.equal(await page.getByLabel('Search your context').inputValue(), 'checklist');
    fs.writeFileSync(target, original);
    await page.getByRole('heading', { name: 'Your context' }).waitFor();
    refreshedContext();
    if (process.env.CR_KEEP_TEST_ARTIFACTS === '1') {
      t.diagnostic('Retained synthetic journey in ' + fixture.root);
      await page.screenshot({ path: path.join(fixture.root, 'library.png') });
    }
    await page.getByLabel('Search your context').clear();
    const marker = 'Only Marina sees this.\nUse a very short summary.';
    const button = (name) => page.getByRole('button', { name, exact: true });
    const wording = page.getByLabel('New wording');
    const focused = async (locator) => {
      await locator.waitFor();
      await page.waitForFunction(
        (node) => document.activeElement === node,
        await locator.elementHandle(),
        { timeout: 5000 },
      );
    };
    const key = (name) => page.keyboard.press(name);
    const status = await page.getByRole('status').elementHandle();
    const reviewHeading = page.getByRole('heading', { name: 'Review change' });
    await page.getByRole('button', { name: /Start with a numbered checklist/ }).click();
    await button('Edit memory').focus();
    await key('Enter');
    await focused(wording);
    await key('ControlOrMeta+a');
    await page.keyboard.insertText(marker);
    // Editing the session component itself must preserve the tab and draft.
    const sessionFile = path.join(fixture.app, 'contributor/Session.tsx');
    const sessionSource = fs.readFileSync(sessionFile, 'utf8');
    const refreshedSession = first.timing.phase('sessionRefreshMs');
    fs.writeFileSync(
      sessionFile,
      sessionSource.replace('profile={access.label}', "profile={access.label + ' preview'}"),
    );
    await page.getByText('Marina preview', { exact: true }).waitFor();
    fs.writeFileSync(sessionFile, sessionSource);
    await page.getByText('Marina', { exact: true }).waitFor();
    refreshedSession();
    assert.equal(await wording.inputValue(), marker);
    const retried = first.timing.phase('focusRetryMs');
    await checkTransientFocus(page, wording, marker, 'headers');
    await checkTransientFocus(page, wording, marker, 'body');
    retried();

    const reviewWithKeyboard = async () => {
      await focused(wording);
      await key('Tab');
      await focused(button('Review change'));
      await key('Enter');
      await focused(reviewHeading);
      await page.getByText(/applies this change once/i).waitFor();
      assert.doesNotMatch(await page.locator('body').innerText(), /0 evidence/);
      await key('Tab');
      await focused(page.locator('summary'));
      await key('Tab');
      await focused(button('Approve and save'));
    };
    await reviewWithKeyboard();
    await key('Tab');
    await focused(button('Back to editing'));
    const cancelled = page.waitForResponse('**/manage/app/cancel');
    await key('Enter');
    assert.equal((await cancelled).status(), 200);
    await focused(wording);
    assert.equal(await wording.inputValue(), marker);

    // Lost before commit. A failed read cannot discard the draft or auto-submit it.
    await reviewWithKeyboard();
    await page.route('**/manage/app/approve', (route) => route.abort(), { times: 1 });
    await key('Enter');
    await focused(page.getByRole('alert').filter({ hasText: 'Save outcome unknown' }));
    await page.route('**/manage/app/entry', (route) => route.abort(), { times: 1 });
    await button('Check saved version').click();
    await page.getByText(/Could not check the saved version/).waitFor();
    await page.getByText(/Only Marina sees/).waitFor();
    await button('Check saved version').click();
    await button('Continue editing').click();
    await focused(wording);
    assert.equal(await wording.inputValue(), marker);
    await reviewWithKeyboard();
    await key('Enter');
    await page.getByRole('button', { name: /Only Marina sees/ }).waitFor();
    await focused(page.getByRole('status'));
    assert.equal(
      await status.evaluate((node) => node.isConnected && node.textContent.includes('Memory saved')),
      true,
    );
    const activity = async () => {
      await page.getByRole('link', { name: 'Activity', exact: true }).click();
      await page.getByRole('heading', { name: 'Activity', exact: true }).waitFor();
    };
    // Strict Mode can issue multiple reads on mount. Restore the connection
    // only once the retry control is visible.
    const offline = (route) => route.abort();
    await page.route('**/manage/app/activity', offline);
    await activity();
    await button('Retry activity').waitFor({ timeout: 5000 });
    await page.unroute('**/manage/app/activity', offline);
    await button('Retry activity').click();
    await page.getByText('Memory revised', { exact: true }).waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(), /Only Marina sees/);
    await page.route('**/manage/app/entry', offline);
    await page.getByRole('button', { name: 'Inspect version' }).first().click();
    await button('Retry version').waitFor({ timeout: 5000 });
    await page.unroute('**/manage/app/entry', offline);
    await button('Retry version').click();
    await page
      .getByRole('complementary', { name: 'Version details' })
      .getByText(/Only Marina sees/)
      .waitFor();
    const checkedLoss = first.timing.phase('sessionLossMs');
    await checkSessionLoss(browser, first,
      process.env.LOCAL_UI_TEST_PRESTART === '1' && !!fixture.cacheEnv.NODE_COMPILE_CACHE);
    checkedLoss();
    const locked = await browser.newPage();
    await locked.goto(first.origin + '/dashboard');
    await locked.getByLabel('Unlock code').fill('no-code-should-be-sent');
    let submitted = false;
    locked.on('request', (request) => {
      if (request.url().endsWith('/manage/app/unlock')) submitted = true;
    });
    await first.stop();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await locked.getByRole('button', { name: 'Unlock dashboard' }).click();
    for (const tab of [page, locked]) {
      await tab.getByRole('heading', { name: 'Dashboard disconnected' }).waitFor({ timeout: 5000 });
      assert.equal(await tab.getByLabel('Unlock code').count(), 0);
    }
    assert.equal(submitted, false);
    await locked.close();
    await page.goto('about:blank');
    for (const id of ['marina', 'rowan', 'empty']) {
      const server = await start(['--profile', id], id === 'rowan');
      if (id === 'marina') await page.getByRole('button', { name: /Only Marina sees/ }).waitFor();
      if (id === 'rowan')
        await page.getByRole('button', { name: /one-sentence recommendation/ }).waitFor();
      if (id === 'empty') await page.getByText('No memories yet', { exact: true }).waitFor();
      if (id !== 'marina')
        assert.doesNotMatch(await page.locator('body').innerText(), /Only Marina sees|lighthouse/);
      await activity();
      await page
        .getByText(
          id === 'empty' ? 'No activity yet' : id === 'marina' ? 'Memory revised' : 'Memory created',
          { exact: true },
        )
        .first()
        .waitFor();
      assert.equal(
        await page.getByText('Memory revised', { exact: true }).count(),
        id === 'marina' ? 1 : 0,
      );
      if (id === 'marina') {
        await page.getByRole('link', { name: 'Context', exact: true }).click();
        await page.getByRole('button', { name: /Only Marina sees/ }).click();
        await page.getByRole('button', { name: 'Edit memory' }).click();
        await page.getByLabel('New wording').fill('Check this once after a lost response.');
        await page.getByRole('button', { name: 'Review change' }).click();
        // Drop a real committed response. No automatic replay of an approval.
        let approvals = 0;
        page.on('request', (request) => {
          if (request.url().endsWith('/manage/app/approve')) approvals++;
        });
        await page.route(
          '**/manage/app/approve',
          async (route) => {
            const response = await route.fetch();
            assert.equal(response.status(), 200);
            await route.abort();
          },
          { times: 1 },
        );
        await page.getByRole('button', { name: 'Approve and save' }).click();
        await page.getByText(/Save outcome unknown/).waitFor();
        await page.getByRole('button', { name: 'Check saved version' }).click();
        await page.getByText(/matches your draft/i).waitFor();
        assert.equal(await page.getByText(/Memory saved/).count(), 0);
        await button('Discard draft').click();
        await page.getByRole('button', { name: /Check this once/ }).waitFor();
        await activity();
        await page.getByText('Memory revised', { exact: true }).nth(1).waitFor();
        assert.equal(approvals, 1);
        // Fast Refresh must never rebase an edit onto a competing version.
        await page.getByRole('link', { name: 'Context', exact: true }).click();
        await page.getByLabel('Search your context').fill('Check this once');
        await page.getByRole('button', { name: 'Edit memory' }).click();
        await page.getByLabel('New wording').fill('Keep this draft');
        const peer = await (
          await post(server.origin, 'unlock', { code: await server.nextCode() })
        ).json();
        const peerCall = async (action, data = {}) => {
          const result = await post(server.origin, action, data, {
            'x-cr-session': peer.session,
            'x-cr-csrf': peer.csrf,
          });
          assert.equal(result.status, 200);
          return result.json();
        };
        const memory = (await peerCall('entries')).entries.find((row) =>
          row.value.startsWith('Check this once'),
        );
        const review = await peerCall('review', {
          id: memory.id,
          expectedVersion: memory.version,
          purpose: memory.purpose.code,
          value: 'Competing edit',
        });
        await peerCall('approve', { handle: review.handle });
        const refreshedConflict = server.timing.phase('competingRefreshMs');
        fs.writeFileSync(target, original.replace('Your context', 'Edited context'));
        await page.getByRole('heading', { name: 'Edited context' }).waitFor();
        refreshedConflict();
        assert.equal(await page.getByLabel('New wording').inputValue(), 'Keep this draft');
        await page.getByRole('button', { name: 'Review change' }).click();
        await page.getByText(/Could not review this version/).waitFor({ timeout: 5000 });
        await page.getByRole('button', { name: 'Check saved version' }).click();
        const details = page.getByRole('complementary', { name: 'Memory details' });
        await details.getByText('Competing edit', { exact: true }).waitFor();
        await details.getByText('Keep this draft', { exact: true }).waitFor();
        await button('Continue editing').click();
        await focused(wording);
        assert.equal(await wording.inputValue(), 'Keep this draft');
        await button('Review change').click();
        await focused(reviewHeading);
        await details.getByText('Competing edit', { exact: true }).waitFor();
        await details.getByText('Keep this draft', { exact: true }).waitFor();
        assert.equal(approvals, 1);
        await page.route('**/manage/app/cancel', (route) => route.abort(), { times: 1 });
        await button('Back to editing').click();
        await page.getByText(/Unable to confirm cancellation/).waitFor();
        await button('Check saved version').click();
        await button('Continue editing').click();
        assert.equal(await wording.inputValue(), 'Keep this draft');
        await button('Discard draft').click();
        await page.getByRole('button', { name: /Competing edit/ }).waitFor();
        await focused(button('Edit memory'));
        const restoredConflict = server.timing.phase('competingRefreshMs');
        fs.writeFileSync(target, original);
        await page.getByRole('heading', { name: 'Your context' }).waitFor();
        restoredConflict();
      }
      if (id === 'rowan') await page.route('**/manage/app/lock', (route) => route.abort(), { times: 1 });
      await page.getByRole('button', { name: 'Lock dashboard' }).click();
      if (id === 'rowan') {
        await page.getByText(/Could not confirm lock/).waitFor({ timeout: 5000 });
        assert.equal(await page.getByLabel('Unlock code').count(), 0);
      } else await page.getByLabel('Unlock code').waitFor();
      await page.goto('about:blank');
      await server.stop();
    }
    assert.deepEqual(errors, []);
  },
);
