import test from 'node:test';
import assert from 'node:assert/strict';
import { browserFixture } from './browser-fixture.mjs';
import { unlock, savedPreferences, analyzeSynthetic, applyCounter, holdSavedRead } from './saved-snapshot-fixture.mjs';

for (const failRead of [false, true]) {
  test(`a single lost response refreshes without inferring no commit; first read failure=${failRead}`, { timeout: 60000 }, async t => {
    const f = await browserFixture(t, { model: true, nextModel: true });
    await unlock(f);
    await analyzeSynthetic(f, [['profile.first_name', 'Unconfirmed proposal']]);
    let reads = 0;
    await f.page.route('**/graphql', async route => {
      // Do not forward this write: the browser cannot distinguish this outcome
      // from a request that committed or may still settle after the read.
      if (route.request().postData()?.includes('mutation ApplyReviewed')) return route.abort('failed');
      if (route.request().postData()?.includes('query LocalSavedPreferences')) {
        reads++;
        if (failRead && reads === 1) return route.fulfill({ status: 503, json: {} });
      }
      return route.fallback();
    });
    const mutations = applyCounter(f.page);
    const firstRead = f.page.waitForResponse(response => response.request().postData()?.includes('query LocalSavedPreferences'));
    await f.page.getByRole('button', { name: 'Apply 1 Preference', exact: true }).click();
    assert.equal((await firstRead).status(), failRead ? 503 : 200);
    await f.page.getByText('Write outcome is uncertain.', { exact: false }).waitFor();
    await f.page.getByText('An unchanged list does not prove the write failed; it may still complete.', { exact: false }).waitFor();
    if (failRead) await f.page.getByRole('alert').filter({ hasText: 'Saved preferences could not refresh' }).waitFor();
    const retried = f.page.waitForResponse(response => response.request().postData()?.includes('query LocalSavedPreferences'));
    await f.page.getByRole('button', { name: failRead ? 'Retry saved preferences refresh' : 'Reload saved preferences', exact: true }).click();
    assert.equal((await retried).status(), 200);
    await f.page.getByText('Refreshing saved preferences…', { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(await f.page.getByText('Write outcome is uncertain.', { exact: false }).count(), 1);
    assert.equal(await f.page.getByText('Applied.', { exact: true }).count(), 0);
    assert.equal(await savedPreferences(f.page).getByText('No preferences yet.', { exact: false }).isVisible(), true);
    assert.deepEqual((await f.graphql('{ activePreferences { id } }')).activePreferences, []);
    assert.equal(reads, 2);
    assert.equal(mutations.length, 1);
  });
}

for (const exit of ['lock', 'expiry', 'navigation']) {
  test(`delayed document refresh cannot restore preferences after ${exit}`, { timeout: 60000 }, async t => {
    const f = await browserFixture(t, { model: true, nextModel: exit !== 'navigation' });
    await unlock(f);
    await analyzeSynthetic(f, [['profile.first_name', 'Protected refresh value']]);
    const held = await holdSavedRead(f.page);
    t.after(held.release);
    const mutations = applyCounter(f.page);
    await f.page.getByRole('button', { name: 'Apply 1 Preference', exact: true }).click();
    await held.reached;
    if (exit === 'lock') await f.page.getByRole('button', { name: 'Lock dashboard' }).click();
    else if (exit === 'expiry') {
      await f.page.route('**/api/local/session', route => route.fulfill({ status: 401, json: {} }));
      await f.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    } else await f.page.goto(f.ready.origin + '/dashboard/schema');
    if (exit !== 'navigation') await f.page.getByLabel('Unlock token').waitFor();
    else await f.page.getByRole('heading', { name: /Schema/ }).first().waitFor();
    await held.finish();
    assert.equal(await f.page.getByText('"Protected refresh value"', { exact: true }).count(), 0);
    assert.equal(await f.page.getByRole('heading', { name: 'Active Preferences', exact: true }).count(), 0);
    if (exit !== 'navigation') assert.equal(await f.page.evaluate(() => sessionStorage.length), 0);
    assert.equal(mutations.length, 1);
  });
}
