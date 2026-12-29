import test from 'node:test';
import assert from 'node:assert/strict';
import { browserFixture } from './browser-fixture.mjs';
import { unlock, savedPreferences, analyzeSynthetic, applyCounter, holdSavedRead } from './saved-snapshot-fixture.mjs';

for (const action of ['newer read', 'manual save', 'manual delete', 'manual create']) {
  test(`delayed saved snapshot cannot overwrite ${action}`, { timeout: 60000 }, async t => {
    const f = await browserFixture(t, { model: true });
    await unlock(f);
    await f.graphql('mutation { setPreference(input:{slug:"profile.first_name",value:"Initial manual value"}) { id } }');
    await f.page.reload();
    await analyzeSynthetic(f, [['profile.last_name', 'Confirmed document last']]);
    const held = await holdSavedRead(f.page);
    t.after(held.release);
    const mutations = applyCounter(f.page);
    await f.page.getByRole('button', { name: 'Apply 1 Preference', exact: true }).click();
    await held.reached;
    const list = savedPreferences(f.page);
    if (action === 'newer read') {
      await f.graphql('mutation { setPreference(input:{slug:"profile.first_name",value:"Newer saved value"}) { id } }');
      await f.page.getByRole('button', { name: 'Reload saved preferences' }).click();
    } else if (action === 'manual save') {
      await list.getByTitle('Edit', { exact: true }).click();
      await list.getByLabel('Value for profile.first_name').fill('"Newer saved value"');
      await list.getByRole('button', { name: 'Save', exact: true }).click();
    } else if (action === 'manual delete') {
      f.page.once('dialog', dialog => dialog.accept());
      await list.getByTitle('Delete', { exact: true }).click();
    } else {
      await f.page.getByLabel('Slug', { exact: true }).fill('profile.badge_name');
      await f.page.getByLabel('Value', { exact: true }).fill('Newer saved value');
      await f.page.getByRole('button', { name: 'Save Preference', exact: true }).click();
    }
    await list.getByText('"Confirmed document last"', { exact: true }).waitFor();
    if (action !== 'manual delete') await list.getByText('"Newer saved value"', { exact: true }).waitFor();
    await held.finish();
    await f.page.getByText('Refreshing saved preferences…', { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(await list.getByText('"Confirmed document last"', { exact: true }).isVisible(), true);
    if (action !== 'manual delete') assert.equal(await list.getByText('"Newer saved value"', { exact: true }).isVisible(), true);
    assert.equal(await list.getByText('"Initial manual value"', { exact: true }).count(), action === 'manual create' ? 1 : 0);
    assert.equal(mutations.length, 1);
    assert.equal(await f.page.getByText('Applied.', { exact: true }).count(), 1);
  });
}
