import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { navigate, startJourney } from './contributor-browser.mjs';
import { post, stage } from './contributor-fixture.mjs';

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
