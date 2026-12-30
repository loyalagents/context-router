import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { browserFixture } from './browser-fixture.mjs';

test(
  'disconnected authenticated and locked tabs retire their unusable unlock forms',
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t, { nextManual: 'prepared' });
    await f.page.goto(f.ready.origin + '/dashboard');
    await f.page.getByLabel('Unlock token').fill(f.bootstrap);
    await f.page.getByRole('button', { name: 'Unlock local dashboard' }).click();
    await f.page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
    const locked = await f.context.newPage();
    await locked.goto(f.ready.origin + '/dashboard');
    await locked.getByLabel('Unlock token').waitFor();
    // Stop the actual fixture runtime, without navigating or reloading either tab.
    const closed = once(f.child, 'close');
    f.child.kill('SIGTERM');
    assert.deepEqual(await closed, [143, null]);
    await f.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await locked.getByLabel('Unlock token').fill('fresh-code-cannot-reach-old-address');
    await locked.getByRole('button', { name: 'Unlock local dashboard' }).click();
    for (const page of [f.page, locked]) {
      await page.getByRole('heading', { name: 'Dashboard disconnected' }).waitFor({ timeout: 3000 });
      assert.equal(await page.getByLabel('Unlock token').count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Unlock local dashboard' }).count(), 0);
      assert.equal(await page.getByRole('heading', { name: 'Dashboard', exact: true }).count(), 0);
      assert.equal(await page.evaluate(() => sessionStorage.length), 0);
      assert.equal(await page.getByText('CR → Open dashboard', { exact: false }).count(),0);
      await page.getByText('current dashboard address from your running launcher', { exact: false }).waitFor();
      await page.getByText('Close this tab', { exact: false }).waitFor();
    }
  },
);

test(
  'disconnected session restoration retires the unlock form',
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t, { nextManual: 'prepared' });
    await f.page.goto(f.ready.origin + '/dashboard');
    await f.page.getByLabel('Unlock token').fill(f.bootstrap);
    await f.page.getByRole('button', { name: 'Unlock local dashboard' }).click();
    await f.page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
    await f.page.route('**/api/local/capabilities', (route) => route.abort('connectionrefused'));
    await f.page.reload();
    await f.page.getByRole('heading', { name: 'Dashboard disconnected' }).waitFor({ timeout: 3000 });
    assert.equal(await f.page.getByLabel('Unlock token').count(), 0);
    assert.equal(await f.page.evaluate(() => sessionStorage.length), 0);
  },
);

test(
  'live session rejection permits a fresh unlock and ignores a delayed failure after Lock',
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t, { nextManual: 'prepared' });
    const unlock = async (code) => {
      await f.page.getByLabel('Unlock token').fill(code);
      await f.page.getByRole('button', { name: 'Unlock local dashboard' }).click();
      await f.page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
    };
    const newCode = async () => {
      const before = f.stdout().length;
      f.child.stdin.write('unlock\n');
      const deadline = Date.now() + 5000;
      for (;;) {
        const line = f.stdout().slice(before).split('\n').find((value) =>
          value.startsWith('{"type":"context-router.local-ui.unlock"'),
        );
        if (line) return readFileSync(JSON.parse(line).unlockFile, 'utf8').trim();
        assert.ok(Date.now() < deadline, 'fresh unlock export deadline');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    await f.page.goto(f.ready.origin + '/dashboard');
    await unlock(f.bootstrap);
    const token = await f.page.evaluate(() => sessionStorage.getItem('context-router.browser-session.v1'));
    const revoked = await f.context.request.post(f.ready.origin + '/api/local/logout', {
      headers: { origin: f.ready.origin, 'x-context-router-ui': '1', authorization: `Bearer ${token}` },
      data: {},
    });
    assert.equal(revoked.status(), 200);
    await f.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await f.page.getByLabel('Unlock token').waitFor();
    assert.equal(await f.page.getByRole('heading', { name: 'Dashboard disconnected' }).count(), 0);
    await unlock(await newCode());

    // Delay an old generation's connection failure until a new session is active.
    await f.page.evaluate(() => {
      const original = window.fetch;
      window.fetch = (input, options) => {
        if (input === '/api/local/session') {
          window.fetch = original;
          return new Promise((_, reject) => {
            window.releaseOldCapability = () => reject(new TypeError('Failed to fetch'));
          });
        }
        return original(input, options);
      };
      window.dispatchEvent(new Event('focus'));
    });
    await f.page.waitForFunction(() => typeof window.releaseOldCapability === 'function');
    await f.page.getByRole('button', { name: 'Lock dashboard' }).click();
    await f.page.getByRole('button', { name: 'Unlock local dashboard' }).waitFor();
    await unlock(await newCode());
    const current = await f.page.evaluate(() => sessionStorage.getItem('context-router.browser-session.v1'));
    await f.page.evaluate(async () => {
      window.releaseOldCapability();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.equal(await f.page.getByRole('heading', { name: 'Dashboard', exact: true }).isVisible(), true);
    assert.equal(await f.page.evaluate(() => sessionStorage.getItem('context-router.browser-session.v1')), current);
    assert.equal(await f.page.getByRole('heading', { name: 'Dashboard disconnected' }).count(), 0);
  },
);

test(
  'unlock capacity feedback permits retry of the same unconsumed token',
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t, { nextManual: 'prepared' });
    await f.page.goto(f.ready.origin + '/dashboard');
    let attempts = 0;
    await f.page.route('**/api/local/unlock', (route) => {
      attempts++;
      if (attempts === 1)
        return route.fulfill({
          status: 429,
          contentType: 'application/json',
          body: '{"error":"Local UI request rejected"}',
        });
      return route.continue();
    });
    await f.page.getByLabel('Unlock token').fill(f.bootstrap);
    await f.page
      .getByRole('button', { name: 'Unlock local dashboard' })
      .click();
    await f.page
      .getByRole('alert')
      .filter({ hasText: 'same unexpired unlock token' })
      .waitFor();
    assert.equal(attempts, 1);
    await f.page.getByLabel('Unlock token').fill(f.bootstrap);
    await f.page
      .getByRole('button', { name: 'Unlock local dashboard' })
      .click();
    await f.page
      .getByRole('heading', { name: 'Dashboard', exact: true })
      .waitFor();
    assert.equal(attempts, 2);
  },
);

test(
  'capability failure after unlock does not suggest reusing a consumed token',
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t, { nextManual: 'prepared' });
    await f.page.goto(f.ready.origin + '/dashboard');
    await f.page.route('**/api/local/capabilities', (route) =>
      route.fulfill({ status: 429, body: '{}' }),
    );
    await f.page.getByLabel('Unlock token').fill(f.bootstrap);
    await f.page
      .getByRole('button', { name: 'Unlock local dashboard' })
      .click();
    await f.page
      .getByRole('alert')
      .filter({ hasText: 'Use a fresh unlock code' })
      .waitFor();
    const replay = await f.context.request.post(
      f.ready.origin + '/api/local/unlock',
      {
        headers: { origin: f.ready.origin, 'x-context-router-ui': '1' },
        data: { bootstrap: f.bootstrap },
      },
    );
    assert.equal(replay.status(), 401);
  },
);

test(
  'production dashboard hydrates with nonce CSP, unlocks without Auth0 and edits local profile',
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t, { nextManual: 'prepared' });
    const response = await f.page.goto(f.ready.origin + '/dashboard');
    assert.equal(response.status(), 200);
    assert.match(response.headers()['content-security-policy'], /nonce-/);
    const shell = await response.text();
    assert.equal(shell.includes(f.identity.principalId), false);
    assert.equal(shell.includes(f.bootstrap), false);
    await f.page.getByLabel('Unlock token').fill(f.bootstrap);
    await f.page
      .getByRole('button', { name: 'Unlock local dashboard' })
      .click();
    await f.page
      .getByRole('heading', { name: 'Dashboard', exact: true })
      .waitFor();
    assert.equal(
      await f.page.getByRole('link', { name: 'Debug Token' }).count(),
      0,
    );
    assert.equal(
      await f.page.getByRole('link', { name: 'Test AI Chat' }).count(),
      0,
    );
    await f.page
      .getByRole('link', { name: 'Edit Profile', exact: true })
      .click();
    await f.page
      .getByLabel('Full Name', { exact: true })
      .fill('Synthetic Browser Person');
    await f.page
      .getByLabel('Contact Email', { exact: true })
      .fill('synthetic@example.invalid');
    await f.page
      .getByLabel('First Name', { exact: true })
      .fill('Remove after first save');
    await f.page.getByRole('button', { name: 'Save Changes' }).click();
    await f.page.getByText('Profile updated successfully.').waitFor();
    await f.page.getByLabel('First Name', { exact: true }).fill('');
    const savedAgain = f.page.waitForResponse(
      (response) =>
        response.url().endsWith('/graphql') &&
        response.request().postData()?.includes('SetProfilePreference'),
    );
    await f.page.getByRole('button', { name: 'Save Changes' }).click();
    await savedAgain;
    await f.page.getByText('Profile updated successfully.').waitFor();
    assert.equal(
      (
        await f.graphql('{ activePreferences { slug value } }')
      ).activePreferences.some((p) => p.slug === 'profile.first_name'),
      false,
    );
    await f.page.getByRole('link', { name: /Back to Dashboard/ }).click();
    await f.page
      .getByText('Synthetic Browser Person', { exact: false })
      .waitFor();
    assert.equal((await f.context.cookies()).length, 0);
    assert.equal(await f.page.evaluate(() => localStorage.length), 0);
    let releaseLogout;
    await f.context.route('**/api/local/logout', async (route) => {
      await new Promise((resolve) => {
        releaseLogout = resolve;
      });
      await route.continue();
    });
    await f.page.getByRole('button', { name: 'Lock dashboard' }).click();
    await f.page.getByLabel('Unlock token').waitFor({ timeout: 2000 });
    assert.equal(await f.page.evaluate(() => sessionStorage.length), 0);
    // Private UI and storage disappear even while server acknowledgement is delayed.
    while (!releaseLogout)
      await new Promise((resolve) => setTimeout(resolve, 5));
    releaseLogout();
    assert.deepEqual(f.outbound, []);
    assert.deepEqual(f.errors, []);
    assert.deepEqual(f.policyViolations, []);
    assert.equal(f.stdout().includes(f.bootstrap), false);
  },
);

test(
  'an idle browser clears private state at the authenticated absolute lifetime',
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t, { nextManual: 'prepared' });
    await f.page.clock.install();
    await f.page.goto(f.ready.origin + '/dashboard');
    await f.page.getByLabel('Unlock token').fill(f.bootstrap);
    await f.page
      .getByRole('button', { name: 'Unlock local dashboard' })
      .click();
    await f.page
      .getByRole('heading', { name: 'Dashboard', exact: true })
      .waitFor();
    await f.page.clock.fastForward(8 * 60 * 60 * 1000 + 1000);
    await f.page.getByLabel('Unlock token').waitFor();
    assert.equal(await f.page.evaluate(() => sessionStorage.length), 0);
    assert.equal(
      await f.page
        .getByRole('heading', { name: 'Dashboard', exact: true })
        .count(),
      0,
    );
  },
);

test(
  'history masks archived and legacy payloads, confirms both-stream clear and preserves live memory',
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t, { nextManual: 'prepared' });
    await f.page.goto(f.ready.origin + '/dashboard');
    await f.page.getByLabel('Unlock token').fill(f.bootstrap);
    await f.page
      .getByRole('button', { name: 'Unlock local dashboard' })
      .click();
    await f.page
      .getByRole('heading', { name: 'Dashboard', exact: true })
      .waitFor();
    const created = await f.graphql(
      'mutation { createPreferenceDefinition(input: {slug:"synthetic.private",description:"Private synthetic",valueType:STRING,scope:GLOBAL,isSensitive:true}) { id } }',
    );
    await f.graphql(
      'mutation { setPreference(input:{slug:"synthetic.private",value:"private-value-canary"}) { id } }',
    );
    await f.graphql(
      'mutation($id: ID!) { archivePreferenceDefinition(id:$id) { id } }',
      { id: created.createPreferenceDefinition.id },
    );
    await f.graphql(
      'mutation { setPreference(input:{slug:"profile.first_name",value:"Preserved synthetic"}) { id } }',
    );
    const c = f.database.connect();
    try {
      c.run(
        'INSERT INTO preference_audit_events(id,user_id,subject_slug,occurred_at,target_type,target_id,event_type,actor_type,origin,correlation_id,before_state,metadata) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        [
          'legacy-event',
          f.identity.principalId,
          'synthetic.legacy',
          Date.now(),
          'PREFERENCE',
          'legacy-value',
          'PREFERENCE_SET',
          'USER',
          'GRAPHQL',
          'legacy',
          JSON.stringify({
            value: 'legacy-value-canary',
            evidence: 'legacy-evidence-canary',
          }),
          JSON.stringify({
            consumedSuggestion: { value: 'legacy-consumed-canary' },
          }),
        ],
      );
      c.run(
        'INSERT INTO mcp_access_events(id,user_id,occurred_at,client_key,surface,operation_name,outcome,correlation_id,latency_ms) VALUES(?,?,?,?,?,?,?,?,?)',
        [
          'access-event',
          f.identity.principalId,
          Date.now(),
          'synthetic-instance',
          'TOOLS_CALL',
          'syntheticRead',
          'SUCCESS',
          'legacy',
          1,
        ],
      );
    } finally {
      c.close();
    }
    await f.page
      .getByRole('link', { name: 'Audit History', exact: true })
      .click();
    await f.page.getByRole('button', { name: /synthetic.legacy/ }).click();
    assert.equal(
      (await f.page.textContent('body')).includes('legacy-value-canary'),
      false,
    );
    await f.page.getByLabel('Show sensitive values').check();
    await f.page.getByText('legacy-value-canary', { exact: false }).waitFor();
    await f.page.getByLabel('Show sensitive values').uncheck();
    await f.page.getByRole('tab', { name: 'MCP Access' }).click();
    await f.page.getByText('syntheticRead', { exact: true }).waitFor();
    await f.page
      .getByRole('button', { name: 'Clear both history streams' })
      .click();
    await f.page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await f.page.getByText('syntheticRead', { exact: true }).waitFor();
    await f.page
      .getByRole('button', { name: 'Clear both history streams' })
      .click();
    await f.page
      .getByLabel('Type CLEAR HISTORY to confirm')
      .fill('CLEAR HISTORY');
    await f.page
      .getByRole('button', { name: 'Clear history permanently' })
      .click();
    await f.page
      .getByText('Both history streams cleared.', { exact: false })
      .waitFor();
    assert.equal(
      await f.page.getByText('syntheticRead', { exact: true }).count(),
      0,
    );
    await f.page.getByRole('tab', { name: 'Audit', exact: true }).click();
    await f.page.getByText('No audit history yet.', { exact: true }).waitFor();
    assert.equal(
      (await f.page.textContent('body')).includes('legacy-value-canary'),
      false,
    );
    const data = await f.graphql(
      '{ activePreferences { slug value } preferenceAuditHistory(input:{first:20}) { items { id } } mcpAccessHistory(input:{first:20}) { items { id } } }',
    );
    assert.ok(
      data.activePreferences.some((p) => p.value === 'Preserved synthetic'),
    );
    assert.deepEqual(data.preferenceAuditHistory.items, []);
    assert.deepEqual(data.mcpAccessHistory.items, []);
  },
);

test(
  'history clear invalidates hidden tabs and rejects an older response in another browser window',
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t, { nextManual: 'prepared' });
    // Seed before navigation so the direct SQLite write cannot race dashboard requests.
    const c = f.database.connect();
    try {
      c.run(
        'INSERT INTO mcp_access_events(id,user_id,occurred_at,client_key,surface,operation_name,outcome,correlation_id,latency_ms) VALUES(?,?,?,?,?,?,?,?,?)',
        [
          'cross-window-access',
          f.identity.principalId,
          Date.now(),
          'synthetic-instance',
          'TOOLS_CALL',
          'hidden-access-canary',
          'SUCCESS',
          'cross-window',
          1,
        ],
      );
    } finally {
      c.close();
    }
    await f.page.goto(f.ready.origin + '/dashboard/history');
    await f.page.getByLabel('Unlock token').fill(f.bootstrap);
    await f.page
      .getByRole('button', { name: 'Unlock local dashboard' })
      .click();
    await f.page.getByRole('tab', { name: 'Audit', exact: true }).waitFor();
    await f.graphql(
      'mutation { setPreference(input:{slug:"profile.first_name",value:"Cross-window retained memory"}) { id } }',
    );
    const second = await f.context.newPage();
    const token = await f.page.evaluate(() =>
      sessionStorage.getItem('context-router.browser-session.v1'),
    );
    await second.addInitScript(
      (token) =>
        sessionStorage.setItem('context-router.browser-session.v1', token),
      token,
    );
    await second.goto(f.ready.origin + '/dashboard/history');
    await second.getByRole('button', { name: /profile.first_name/ }).waitFor();
    await second.getByRole('tab', { name: 'MCP Access' }).click();
    await second.getByText('hidden-access-canary', { exact: true }).waitFor();
    await second.getByRole('tab', { name: 'Audit', exact: true }).click();
    let release, captured;
    const intercepted = new Promise((resolve) => {
      captured = resolve;
    });
    let once = true;
    await second.route('**/graphql', async (route) => {
      if (
        !once ||
        !route.request().postData()?.includes('preferenceAuditHistory')
      )
        return route.continue();
      once = false;
      const response = await route.fetch();
      captured();
      await new Promise((resolve) => {
        release = resolve;
      });
      await route.fulfill({ response }).catch(() => {});
    });
    await second.evaluate(() => window.dispatchEvent(new Event('focus')));
    await intercepted;
    await f.page
      .getByRole('button', { name: 'Clear both history streams' })
      .click();
    await f.page
      .getByLabel('Type CLEAR HISTORY to confirm')
      .fill('CLEAR HISTORY');
    await f.page
      .getByRole('button', { name: 'Clear history permanently' })
      .click();
    await f.page
      .getByText('Both history streams cleared.', { exact: false })
      .waitFor();
    release();
    await second.getByText('No audit history yet.', { exact: true }).waitFor();
    assert.equal(
      (await second.textContent('body')).includes('hidden-access-canary'),
      false,
    );
    assert.equal(
      await second.getByRole('button', { name: /profile.first_name/ }).count(),
      0,
    );
    await second.getByRole('tab', { name: 'MCP Access' }).click();
    assert.equal(
      await second.getByText('hidden-access-canary', { exact: true }).count(),
      0,
    );
    assert.ok(
      (
        await f.graphql('{ activePreferences { value } }')
      ).activePreferences.some(
        (p) => p.value === 'Cross-window retained memory',
      ),
    );
  },
);

test(
  'locking during a history clear discards the delayed result without publishing into a closed view',
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t, { nextManual: 'prepared' });
    await f.page.goto(f.ready.origin + '/dashboard/history');
    await f.page.getByLabel('Unlock token').fill(f.bootstrap);
    await f.page
      .getByRole('button', { name: 'Unlock local dashboard' })
      .click();
    await f.page.getByRole('tab', { name: 'Audit', exact: true }).waitFor();
    let release, reached;
    const captured = new Promise((resolve) => {
      reached = resolve;
    });
    await f.page.route('**/graphql', async (route) => {
      if (!route.request().postData()?.includes('mutation ClearHistory'))
        return route.continue();
      const response = await route.fetch();
      reached();
      await new Promise((resolve) => {
        release = resolve;
      });
      await route.fulfill({ response }).catch(() => {});
    });
    await f.page
      .getByRole('button', { name: 'Clear both history streams' })
      .click();
    await f.page
      .getByLabel('Type CLEAR HISTORY to confirm')
      .fill('CLEAR HISTORY');
    await f.page
      .getByRole('button', { name: 'Clear history permanently' })
      .click();
    await captured;
    await f.page.getByRole('button', { name: 'Lock dashboard' }).click();
    await f.page.getByLabel('Unlock token').waitFor();
    release();
    await f.page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    assert.deepEqual(f.errors, []);
    assert.equal(
      await f.page
        .getByText('Both history streams cleared.', { exact: false })
        .count(),
      0,
    );
  },
);

test(
  'no-model browser creates, edits, exports and archives a personal definition while manual memory remains separate',
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t, { nextManual: 'prepared' });
    await f.page.goto(f.ready.origin + '/dashboard/schema');
    await f.page.getByLabel('Unlock token').fill(f.bootstrap);
    await f.page
      .getByRole('button', { name: 'Unlock local dashboard' })
      .click();
    await f.page
      .getByRole('button', { name: '+ Add Definition', exact: true })
      .click();
    await f.page
      .getByLabel('Slug', { exact: true })
      .fill('synthetic.browser_crud');
    await f.page
      .getByLabel('Description', { exact: true })
      .fill('Synthetic browser schema');
    await f.page.getByRole('button', { name: 'Create', exact: true }).click();
    await f.page.getByText('synthetic.browser_crud', { exact: true }).waitFor();
    const download = f.page.waitForEvent('download');
    await f.page.getByTitle('Download PERSONAL definitions as JSON').click();
    const artifact = await download;
    const chunks = [];
    for await (const chunk of await artifact.createReadStream())
      chunks.push(chunk);
    const exported = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    assert.ok(
      exported.some(
        (d) =>
          d.slug === 'synthetic.browser_crud' &&
          d.description === 'Synthetic browser schema',
      ),
    );
    await f.page.goto(f.ready.origin + '/dashboard/preferences');
    await f.page
      .getByLabel('Slug', { exact: true })
      .fill('synthetic.browser_crud');
    await f.page
      .getByLabel('Value', { exact: true })
      .fill('Manual synthetic value');
    await f.page
      .getByRole('button', { name: 'Save Preference', exact: true })
      .click();
    await f.page.getByTitle('Edit', { exact: true }).click();
    await f.page
      .getByLabel('Value for synthetic.browser_crud')
      .fill('"Edited synthetic value"');
    await f.page.getByRole('button', { name: 'Save', exact: true }).click();
    await f.page
      .getByText('"Edited synthetic value"', { exact: true })
      .waitFor();
    f.page.once('dialog', (dialog) => dialog.accept());
    await f.page.getByTitle('Delete', { exact: true }).click();
    await f.page.getByText('No preferences yet.', { exact: false }).waitFor();
    const result = await f.graphql(
      '{ preferenceCatalog { id slug description } activePreferences { slug } }',
    );
    assert.ok(
      result.preferenceCatalog.some((d) => d.slug === 'synthetic.browser_crud'),
    );
    assert.deepEqual(result.activePreferences, []);
    await f.page.goto(f.ready.origin + '/dashboard/schema');
    await f.page.getByTitle('Edit', { exact: true }).click();
    await f.page
      .getByLabel('Description', { exact: true })
      .fill('Edited synthetic schema');
    await f.page
      .getByRole('button', { name: 'Save Changes', exact: true })
      .click();
    await f.page
      .getByText('Edited synthetic schema', { exact: true })
      .waitFor();
    f.page.once('dialog', (dialog) => dialog.accept());
    await f.page.getByTitle('Archive', { exact: true }).click();
    await f.page
      .getByText('synthetic.browser_crud', { exact: true })
      .waitFor({ state: 'hidden' });
    assert.equal(
      (
        await f.graphql('{ preferenceCatalog { slug } }')
      ).preferenceCatalog.some((d) => d.slug === 'synthetic.browser_crud'),
      false,
    );
  },
);

test(
  'hostile browser origin and ambient cookies cannot access either authority; RSC shells contain no private data',
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t, { nextManual: 'none' });
    await f.page.goto(f.ready.origin + '/dashboard');
    await f.page.getByLabel('Unlock token').fill(f.bootstrap);
    await f.page
      .getByRole('button', { name: 'Unlock local dashboard' })
      .click();
    await f.page
      .getByRole('heading', { name: 'Dashboard', exact: true })
      .waitFor();
    const canary = 'RSC_PRIVATE_SYNTHETIC_CANARY';
    await f.graphql(
      'mutation($value:JSON!){setPreference(input:{slug:"profile.first_name",value:$value}){id}}',
      { value: canary },
    );
    const token = await f.page.evaluate(() =>
      sessionStorage.getItem('context-router.browser-session.v1'),
    );
    const mcpToken = readFileSync(f.root + '/mcp.token', 'utf8').trim();
    const mcpOrigin = new URL(f.ready.mcpOrigin).origin;
    await f.context.addCookies([
      {
        name: 'context-router.browser-session.v1',
        value: token,
        url: f.ready.origin,
        httpOnly: true,
        sameSite: 'Lax',
      },
      {
        name: 'mcp_session',
        value: mcpToken,
        url: mcpOrigin,
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);
    const cookieReplay = await f.page.evaluate(async () => {
      const result = await fetch('/graphql', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'application/json',
          'x-context-router-ui': '1',
        },
        body: JSON.stringify({ query: '{me{userId}}' }),
      });
      return result.status;
    });
    assert.equal(cookieReplay, 401);
    // A native client with only the same ambient cookies has no MCP bearer authority.
    const nativeReplay = await f.context.request.post(mcpOrigin + '/mcp', {
      data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    assert.equal(nativeReplay.status(), 401);
    for (const route of [
      '/dashboard',
      '/dashboard/profile',
      '/dashboard/preferences',
      '/dashboard/schema',
      '/dashboard/history',
      '/dashboard/permissions',
      '/dashboard/form-fill',
    ]) {
      const response = await f.context.request.get(
        f.ready.origin + route + '?_rsc=synthetic',
        {
          headers: {
            RSC: '1',
            'Next-Router-Prefetch': '1',
            'Next-Url': '/dashboard',
          },
        },
      );
      assert.equal(response.status(), 200);
      assert.match(response.headers()['content-type'], /text\/x-component/);
      const body = await response.text();
      for (const secret of [
        canary,
        token,
        mcpToken,
        f.bootstrap,
        f.identity.principalId,
      ])
        assert.equal(body.includes(secret), false);
      assert.match(response.headers()['cache-control'], /no-store/);
    }
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end('<!doctype html><title>Owned hostile origin</title>');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(
      () =>
        new Promise((resolve) => {
          server.closeAllConnections();
          server.close(resolve);
        }),
    );
    const hostileOrigin = `http://127.0.0.1:${server.address().port}`;
    assert.notEqual(hostileOrigin, f.ready.origin);
    await f.context.route(hostileOrigin + '/**', (route) => route.continue());
    await f.context.route(mcpOrigin + '/**', (route) => route.continue());
    const hostile = await f.context.newPage();
    await hostile.goto(hostileOrigin);
    const result = await hostile.evaluate(
      async ({ ui, mcp }) => {
        const attempt = async (url, options) => {
          try {
            const response = await fetch(url, options);
            return { type: response.type, status: response.status };
          } catch {
            return { rejected: true };
          }
        };
        return {
          storage: sessionStorage.length,
          preflight: await attempt(ui + '/graphql', {
            method: 'POST',
            credentials: 'include',
            headers: {
              'content-type': 'application/json',
              'x-context-router-ui': '1',
            },
            body: JSON.stringify({ query: '{me{userId}}' }),
          }),
          csrf: await attempt(ui + '/graphql', {
            method: 'POST',
            mode: 'no-cors',
            credentials: 'include',
            headers: { 'content-type': 'text/plain' },
            body: JSON.stringify({
              query:
                'mutation{clearMyHistory(confirmation:"CLEAR HISTORY"){preferenceAuditEventsDeleted mcpAccessEventsDeleted status}}',
            }),
          }),
          native: await attempt(mcp + '/mcp', {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          }),
        };
      },
      { ui: f.ready.origin, mcp: mcpOrigin },
    );
    assert.equal(result.storage, 0);
    assert.deepEqual(result.preflight, { rejected: true });
    assert.deepEqual(result.native, { rejected: true });
    assert.ok(result.csrf.rejected || result.csrf.type === 'opaque');
    assert.equal(
      (
        await f.graphql('{activePreferences{slug value}}')
      ).activePreferences.find((p) => p.slug === 'profile.first_name').value,
      canary,
    );
    assert.ok(
      (await f.graphql('{preferenceAuditHistory(input:{first:10}){items{id}}}'))
        .preferenceAuditHistory.items.length > 0,
      'hostile clear did not commit',
    );
    await hostile.close();
  },
);
