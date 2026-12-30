import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { focusTab, holdReply, navigate, startJourney } from './contributor-browser.mjs';
import { run, stage } from './contributor-fixture.mjs';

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
