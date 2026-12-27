import test from 'node:test';
import assert from 'node:assert/strict';
import { browserFixture } from './browser-fixture.mjs';

for (const kind of ['grant', 'revoke'])
  for (const outcome of ['confirmed', 'lost-response'])
    test(
      `passive invalidation retains a ${outcome} MCP ${kind} outcome after server commit`,
      { timeout: 60000 },
      async (t) => {
        const f = await browserFixture(t);
        const client = JSON.parse(f.cli('local-mcp.js', 'list').stdout)
          .result[0];
        await f.page.goto(f.ready.origin + '/dashboard/permissions');
        await f.page.getByLabel('Unlock token').fill(f.bootstrap);
        await f.page
          .getByRole('button', { name: 'Unlock local dashboard' })
          .click();
        await f.page
          .getByRole('button', { name: `Inspect ${client.id}`, exact: true })
          .click();
        await f.page
          .getByRole('region', { name: 'Selected client authority' })
          .waitFor();
        const peer = await f.context.newPage();
        await peer.goto(f.ready.origin + '/dashboard');
        await peer.evaluate(() => {
          window.managementPeer = new BroadcastChannel(
            'context-router.mcp-management.v1',
          );
          window.managementInvalidations = 0;
          window.managementPeer.onmessage = () =>
            window.managementInvalidations++;
        });
        await f.page.evaluate(() => {
          window.managementObserver = new BroadcastChannel(
            'context-router.mcp-management.v1',
          );
          window.managementInvalidations = 0;
          window.managementObserver.onmessage = () =>
            window.managementInvalidations++;
        });
        let reads = 0,
          writes = 0,
          release;
        f.page.on('request', (request) => {
          if (/\/api\/local\/mcp\/(list|inspect)$/.test(request.url())) reads++;
        });
        let committed;
        const reached = new Promise((resolve) => {
          committed = resolve;
        });
        const held = new Promise((resolve) => {
          release = resolve;
        });
        await f.page.route(`**/api/local/mcp/${kind}`, async (route) => {
          writes++;
          const response = await route.fetch();
          assert.equal(response.status(), 200);
          committed();
          await held;
          if (outcome === 'confirmed') await route.fulfill({ response });
          else await route.abort('failed');
        });
        let releaseRefresh;
        try {
          if (kind === 'revoke')
            f.page.once('dialog', (dialog) => dialog.accept());
          await f.page
            .getByRole('button', {
              name: kind === 'grant' ? 'Save grant' : 'Revoke this instance',
            })
            .click();
          await reached;
          const before = reads;
          await peer.evaluate(() =>
            window.managementPeer.postMessage('invalidate'),
          );
          await f.page.waitForFunction(
            () => window.managementInvalidations > 0,
          );
          await f.page.evaluate(() => {
            window.dispatchEvent(new Event('focus'));
            window.dispatchEvent(new Event('pageshow'));
          });
          await f.page.evaluate(
            () =>
              new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(resolve)),
              ),
          );
          assert.equal(
            reads,
            before,
            'read refresh waits for mutation settlement',
          );
          assert.equal(
            await f.page
              .getByRole('region', { name: 'Selected client authority' })
              .count(),
            0,
          );
          assert.equal(
            await f.page
              .getByRole('button', { name: 'Inspect selected instance' })
              .isDisabled(),
            true,
          );
          const failedRefresh = kind === 'grant' && outcome === 'confirmed';
          let refreshed, refreshedAgain, refreshes = 0;
          const refreshStarted = new Promise((resolve) => { refreshed = resolve; });
          const refreshRestarted = new Promise((resolve) => { refreshedAgain = resolve; });
          const refreshHeld = new Promise((resolve) => { releaseRefresh = resolve; });
          if (failedRefresh)
            await f.page.route(
              '**/api/local/mcp/list',
              async (route) => {
                if (++refreshes === 1) refreshed();
                else refreshedAgain();
                await refreshHeld;
                await route.fulfill({ status: 503, body: '{}' });
              },
              { times: 2 },
            );
          release();
          await f.page
            .getByText(
              outcome === 'lost-response'
                ? 'Change was not confirmed.'
                : kind === 'grant'
                  ? 'Grant saved.'
                  : 'Client instance revoked.',
              { exact: false },
            )
            .waitFor();
          await peer.waitForFunction(() => window.managementInvalidations > 0);
          const feedback = f.page.getByRole(
            outcome === 'confirmed' ? 'status' : 'alert',
            {
              name: outcome === 'lost-response'
                ? 'Change not confirmed'
                : kind === 'grant'
                  ? 'Grant saved'
                  : 'Client instance revoked',
              exact: true,
            },
          );
          assert.equal(await feedback.getAttribute('aria-atomic'), 'true');
          assert.ok((await feedback.innerText()).includes(client.label));
          assert.ok((await feedback.innerText()).includes(client.id));
          assert.ok((await feedback.innerText()).includes(
            kind === 'grant' ? '* · READ · DENY' : 'Attempted action: Revoke this instance',
          ));
          if (failedRefresh) {
            await refreshStarted;
            await f.page.evaluate(() => window.dispatchEvent(new Event('focus')));
            await refreshRestarted;
            assert.equal(await feedback.evaluate(
              (element) => element === document.activeElement,
            ), false, 'focus waits while the post-mutation list is unsettled');
            assert.ok((await feedback.innerText()).includes('Grant saved.'));
            releaseRefresh();
            await f.page
              .getByRole('alert')
              .filter({ hasText: 'Unable to load client instances.' })
              .waitFor();
            await f.page.waitForFunction(() =>
              document.activeElement?.getAttribute('aria-labelledby') === 'mcp-change-title');
            assert.equal(
              await f.page
                .getByText('Grant saved.', { exact: false })
                .isVisible(),
              true,
            );
            await f.page
              .getByRole('button', { name: 'Reload clients' })
              .click();
            await f.page.getByRole('button', {
              name: `Inspect ${client.id}`, exact: true,
            }).waitFor();
            await f.page.route('**/api/local/mcp/inspect',
              (route) => route.fulfill({ status: 503, body: '{}' }),
              { times: 1 });
            const inspectSelected = f.page.getByRole('button', {
              name: 'Inspect selected instance',
            });
            await inspectSelected.click();
            await f.page.getByRole('alert').filter({
              hasText: 'Authority could not be inspected.',
            }).waitFor();
            assert.equal(await feedback.isVisible(), true);
            assert.equal(await feedback.evaluate(
              (element) => element === document.activeElement,
            ), false, 'read failure does not refocus the mutation result');
          }
          await f.page
            .getByRole('button', { name: `Inspect ${client.id}`, exact: true })
            .click();
          const inspected = f.page.getByRole('region', {
            name: 'Selected client authority',
          });
          await inspected
            .getByText(
              kind === 'grant'
                ? '* · READ · DENY'
                : 'Revoked: no effective access.',
              { exact: true },
            )
            .waitFor();
          assert.equal(
            writes,
            1,
            'an uncertain write is never retried automatically',
          );
          assert.ok((await feedback.innerText()).includes(client.id));
          assert.equal(
            await inspected
              .getByRole('cell', { name: 'Denied', exact: true })
              .count(),
            4,
          );
        } finally {
          release();
          releaseRefresh?.();
          await peer.close();
        }
      },
    );

for (const submission of ['Save grant', 'Remove grant', 'Revoke this instance', 'keyboard Save grant'])
  test(
    `MCP outcome focuses after ${submission} without later interaction`,
    { timeout: 60000 },
    async (t) => {
      const f = await browserFixture(t);
      await f.page.setViewportSize({ width: 390, height: 844 });
      const client = JSON.parse(f.cli('local-mcp.js', 'list').stdout).result[0];
      if (submission === 'Remove grant')
        f.cli('local-mcp.js', 'grant', '--id', client.id,
          '--target', '*', '--action', 'READ', '--effect', 'DENY');
      await f.page.goto(f.ready.origin + '/dashboard/permissions');
      await f.page.getByLabel('Unlock token').fill(f.bootstrap);
      await f.page.getByRole('button', { name: 'Unlock local dashboard' }).click();
      const slugs = f.page.getByLabel('Exact slugs to inspect', { exact: false });
      await slugs.fill('profile.first_name');
      await f.page.getByRole('button', { name: `Inspect ${client.id}`, exact: true }).dispatchEvent('click');
      const submit = f.page.getByRole('button', {
        name: submission === 'keyboard Save grant' ? 'Save grant' : submission,
        exact: true,
      });
      await submit.waitFor();
      assert.equal(await slugs.evaluate((element) => element === document.activeElement), true);
      let writes = 0;
      f.page.on('request', (request) => {
        if (/\/api\/local\/mcp\/(grant|revoke)$/.test(request.url())) writes++;
      });
      if (submission === 'Revoke this instance')
        f.page.once('dialog', (dialog) => dialog.accept());
      if (submission === 'keyboard Save grant') await submit.press('Enter');
      else await submit.dispatchEvent('click');
      const feedback = f.page.getByRole('status', { name:
        submission === 'Revoke this instance' ? 'Client instance revoked'
          : submission === 'Remove grant' ? 'Grant removed' : 'Grant saved', exact: true });
      await feedback.waitFor();
      await f.page.getByRole('button', { name: `Inspect ${client.id}`, exact: true }).waitFor();
      await f.page.evaluate(() => new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await feedback.evaluate((element) => element === document.activeElement), true,
        'focus retained from before submission must not suppress result presentation');
      const bounds = await feedback.boundingBox();
      assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 844);
      assert.equal(writes, 1);
    },
  );

for (const phase of ['mutation', 'refresh'])
  test(
    `MCP outcome preserves typing in the already focused input during ${phase}`,
    { timeout: 60000 },
    async (t) => {
      const f = await browserFixture(t);
      const client = JSON.parse(f.cli('local-mcp.js', 'list').stdout).result[0];
      await f.page.goto(f.ready.origin + '/dashboard/permissions');
      await f.page.getByLabel('Unlock token').fill(f.bootstrap);
      await f.page.getByRole('button', { name: 'Unlock local dashboard' }).click();
      await f.page.getByRole('button', { name: `Inspect ${client.id}`, exact: true }).click();
      const slugs = f.page.getByLabel('Exact slugs to inspect', { exact: false });
      await slugs.fill('profile.');
      await f.page.evaluate(() => {
        window.outcomeFocusCount = 0;
        document.addEventListener('focusin', (event) => {
          if (event.target.getAttribute('aria-labelledby') === 'mcp-change-title')
            window.outcomeFocusCount++;
        });
      });
      let release, started, writes = 0;
      const held = new Promise((resolve) => { release = resolve; });
      const reached = new Promise((resolve) => { started = resolve; });
      f.page.on('request', (request) => {
        if (request.url().endsWith('/api/local/mcp/grant')) writes++;
      });
      await f.page.route(`**/api/local/mcp/${phase === 'mutation' ? 'grant' : 'list'}`, async (route) => {
        const response = await route.fetch();
        started();
        await held;
        await route.fulfill({ response });
      }, { times: 1 });
      try {
        await f.page.getByRole('button', { name: 'Save grant' }).dispatchEvent('click');
        await reached;
        assert.equal(await slugs.evaluate((element) => element === document.activeElement), true);
        await f.page.keyboard.type('first_');
        release();
        await f.page.getByRole('status', { name: 'Grant saved', exact: true }).waitFor();
        await f.page.getByRole('button', { name: `Inspect ${client.id}`, exact: true }).waitFor();
        await f.page.evaluate(() => new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await slugs.evaluate((element) => element === document.activeElement), true);
        await f.page.keyboard.type('name');
        assert.equal(await slugs.inputValue(), 'profile.first_name');
        assert.equal(await f.page.evaluate(() => window.outcomeFocusCount), 0);
        assert.equal(writes, 1);
      } finally {
        release();
      }
    },
  );

for (const focusTarget of ['slugs input', 'dashboard link'])
  test(
    `MCP outcome respects deliberate focus on the ${focusTarget} during refresh`,
    { timeout: 60000 },
    async (t) => {
      const f = await browserFixture(t);
      const client = JSON.parse(f.cli('local-mcp.js', 'list').stdout).result[0];
      await f.page.goto(f.ready.origin + '/dashboard/permissions');
      await f.page.getByLabel('Unlock token').fill(f.bootstrap);
      await f.page.getByRole('button', { name: 'Unlock local dashboard' }).click();
      await f.page.getByRole('button', { name: `Inspect ${client.id}`, exact: true }).click();
      const releases = [], started = [], held = [], reached = [];
      for (let index = 0; index < 2; index++) {
        held.push(new Promise((resolve) => { releases.push(resolve); }));
        reached.push(new Promise((resolve) => { started.push(resolve); }));
      }
      let reads = 0, writes = 0;
      f.page.on('request', (request) => {
        if (request.url().endsWith('/api/local/mcp/grant')) writes++;
      });
      await f.page.route('**/api/local/mcp/list', async (route) => {
        const index = reads++;
        const response = await route.fetch();
        started[index]();
        await held[index];
        await route.fulfill({ response });
      }, { times: 2 });
      try {
        await f.page.getByRole('button', { name: 'Save grant' }).click();
        await reached[0];
        const feedback = f.page.getByRole('status', { name: 'Grant saved', exact: true });
        await feedback.waitFor();
        await feedback.evaluate((element) => {
          window.outcomeFocusCount = 0;
          element.addEventListener('focus', () => window.outcomeFocusCount++);
        });
        const control = focusTarget === 'slugs input'
          ? f.page.getByLabel('Exact slugs to inspect', { exact: false })
          : f.page.getByRole('link', { name: 'Back to Dashboard', exact: true });
        if (focusTarget === 'slugs input') await control.fill('profile.first_');
        else await control.focus();
        const scrollBefore = await f.page.evaluate(() => window.scrollY);
        releases[0]();
        await f.page.getByRole('button', { name: `Inspect ${client.id}`, exact: true }).waitFor();
        await f.page.evaluate(() => new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await control.evaluate((element) => element === document.activeElement), true,
          'settling a read must not interrupt the user’s new focus');
        if (focusTarget === 'slugs input') {
          await f.page.keyboard.type('name');
          assert.equal(await control.inputValue(), 'profile.first_name');
        } else {
          assert.equal(await f.page.evaluate(() => window.scrollY), scrollBefore,
            'settlement must not scroll away from the focused navigation link');
        }
        assert.equal(await f.page.evaluate(() => window.outcomeFocusCount), 0);
        assert.ok((await feedback.innerText()).includes(client.id));
        assert.ok((await feedback.innerText()).includes('* · READ · DENY'));

        await f.page.getByRole('button', { name: 'Reload clients' }).click();
        await reached[1];
        await f.page.evaluate(() => document.activeElement?.blur());
        assert.equal(await f.page.evaluate(() => document.activeElement === document.body), true);
        releases[1]();
        await f.page.getByRole('button', { name: `Inspect ${client.id}`, exact: true }).waitFor();
        await f.page.evaluate(() => new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await f.page.evaluate(() => window.outcomeFocusCount), 0,
          'a skipped focus is consumed, not deferred to a later read');
        assert.equal(await f.page.evaluate(() => document.activeElement === document.body), true);
        assert.equal(writes, 1);
      } finally {
        releases.forEach((release) => release());
      }
    },
  );

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }])
  test(
    `rejected MCP grant feedback retains attempted context and focus at ${viewport.width}px`,
    { timeout: 60000 },
    async (t) => {
      const f = await browserFixture(t);
      await f.page.setViewportSize(viewport);
      const first = JSON.parse(f.cli('local-mcp.js', 'list').stdout).result[0];
      f.cli('local-mcp.js', 'provision', '--label', first.label,
        '--out', f.root + '/second.token');
      const second = JSON.parse(f.cli('local-mcp.js', 'list').stdout)
        .result.find((client) => client.id !== first.id);
      f.cli('local-mcp.js', 'grant', '--id', first.id,
        '--target', 'profile.first_name', '--action', 'READ', '--effect', 'DENY');
      const storedGrants = () => {
        const connection = f.database.connect();
        try {
          return connection.all('SELECT * FROM permission_grants ORDER BY id');
        } finally {
          connection.close();
        }
      };
      const before = storedGrants();
      assert.equal(before.length, 1);
      let writes = 0;
      f.page.on('request', (request) => {
        if (request.url().endsWith('/api/local/mcp/grant')) writes++;
      });
      await f.page.goto(f.ready.origin + '/dashboard/permissions');
      await f.page.getByLabel('Unlock token').fill(f.bootstrap);
      await f.page.getByRole('button', { name: 'Unlock local dashboard' }).click();
      await f.page.getByRole('button', { name: `Inspect ${first.id}`, exact: true }).click();
      const attemptedTarget = 'profile.' + 'outside_maximum_'.repeat(6);
      await f.page.getByLabel('Target', { exact: true }).fill(attemptedTarget);
      await f.page.getByLabel('Action', { exact: true }).selectOption('DEFINE');
      await f.page.getByLabel('Effect', { exact: true }).selectOption('ALLOW');
      await f.page.getByRole('button', { name: 'Save grant' }).click();
      const feedback = f.page.getByRole('alert', { name: 'Grant not saved', exact: true });
      await feedback.waitFor();
      await f.page.getByRole('button', { name: `Inspect ${first.id}`, exact: true }).waitFor();
      await f.page.waitForFunction(() =>
        document.activeElement?.getAttribute('aria-labelledby') === 'mcp-change-title');
      assert.equal(await feedback.getAttribute('aria-atomic'), 'true');
      assert.equal(await feedback.evaluate((element) => element === document.activeElement), true);
      const bounds = await feedback.boundingBox();
      assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= viewport.height,
        'settled feedback is in the viewport without the test scrolling to it');
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= viewport.width);
      assert.equal(await feedback.evaluate((element) => element.scrollWidth <= element.clientWidth), true);
      const content = await feedback.innerText();
      assert.ok(content.includes(first.label));
      assert.ok(content.includes(first.id));
      assert.ok(!content.includes(second.id));
      assert.ok(content.includes(attemptedTarget + ' · DEFINE · ALLOW'));
      assert.ok(content.includes('ALLOW was not saved:'));
      assert.ok(content.includes('Reload and inspect before editing again.'));
      assert.equal(await f.page.getByRole('button', { name: 'Save grant' }).count(), 0);
      assert.deepEqual(storedGrants(), before);
      await feedback.evaluate((element) => {
        window.outcomeRefocusCount = 0;
        element.addEventListener('focus', () => window.outcomeRefocusCount++);
      });

      await f.page.route('**/api/local/mcp/list',
        (route) => route.fulfill({ status: 503, body: '{}' }), { times: 1 });
      await f.page.getByRole('button', { name: 'Reload clients' }).click();
      await f.page.getByRole('alert').filter({ hasText: 'Unable to load client instances.' }).waitFor();
      assert.equal(await feedback.innerText(), content);
      assert.equal(await feedback.evaluate((element) => element === document.activeElement), false);
      await f.page.route('**/api/local/mcp/inspect',
        (route) => route.fulfill({ status: 503, body: '{}' }), { times: 1 });
      const inspectSelected = f.page.getByRole('button', { name: 'Inspect selected instance' });
      await inspectSelected.click();
      await f.page.getByRole('alert').filter({ hasText: 'Authority could not be inspected.' }).waitFor();
      assert.equal(await feedback.innerText(), content);
      assert.equal(await f.page.evaluate(() => window.outcomeRefocusCount), 0);

      await f.page.getByRole('button', { name: 'Reload clients' }).click();
      const peerButton = f.page.getByRole('button', { name: `Inspect ${second.id}`, exact: true });
      await peerButton.click();
      const authority = f.page.getByRole('region', { name: 'Selected client authority' });
      await authority.getByText(second.id, { exact: true }).waitFor();
      assert.equal(await feedback.innerText(), content, 'another same-label instance cannot relabel the outcome');
      assert.equal(await f.page.evaluate(() => window.outcomeRefocusCount), 0);
      await f.page.getByRole('button', { name: `Inspect ${first.id}`, exact: true }).click();
      await authority.getByText('profile.first_name · READ · DENY', { exact: true }).waitFor();
      assert.deepEqual(storedGrants(), before);
      assert.equal(writes, 1, 'rejection and failed reads never retry a mutation');
    },
  );

test(
  'MCP clients show per-instance maximum and effective grants, reject stale edits and revoke only the selected instance',
  { timeout: 60000 },
  async (t) => {
    const f = await browserFixture(t);
    const first = JSON.parse(f.cli('local-mcp.js', 'list').stdout).result[0];
    f.cli(
      'local-mcp.js',
      'provision',
      '--label',
      first.label,
      '--out',
      f.root + '/second.token',
    );
    f.cli(
      'local-mcp.js',
      'permissions',
      '--id',
      first.id,
      '--capabilities',
      'preferences:write',
      '--targets',
      'profile.*',
    );
    await f.page.goto(f.ready.origin + '/dashboard/permissions');
    await f.page.getByLabel('Unlock token').fill(f.bootstrap);
    await f.page
      .getByRole('button', { name: 'Unlock local dashboard' })
      .click();
    await f.page
      .getByRole('button', { name: `Inspect ${first.id}`, exact: true })
      .click();
    const selected = f.page.getByRole('region', {
      name: 'Selected client authority',
    });
    await selected
      .getByRole('cell', { name: 'Allowed', exact: true })
      .first()
      .waitFor();
    await f.page.getByLabel('Action', { exact: true }).selectOption('DEFINE');
    await f.page.getByLabel('Effect', { exact: true }).selectOption('ALLOW');
    await f.page.getByRole('button', { name: 'Save grant' }).click();
    await f.page.getByText('ALLOW was not saved:', { exact: false }).waitFor();
    await f.page
      .getByRole('button', { name: `Inspect ${first.id}`, exact: true })
      .click();
    await selected
      .getByText('No database grants; maximum policy applies.', { exact: true })
      .waitFor();
    await f.page.getByLabel('Action', { exact: true }).selectOption('READ');
    await f.page.getByLabel('Effect', { exact: true }).selectOption('DENY');
    await f.page.getByLabel('Target', { exact: true }).fill('profile.*');
    await f.page.getByRole('button', { name: 'Save grant' }).click();
    await f.page.getByText('Grant saved.', { exact: false }).waitFor();
    await f.page
      .getByRole('button', { name: `Inspect ${first.id}`, exact: true })
      .click();
    await selected
      .getByText('profile.* · READ · DENY', { exact: true })
      .waitFor();
    assert.equal(
      await selected.getByRole('cell', { name: 'Denied', exact: true }).count(),
      4,
    );
    await selected.getByRole('button', { name: 'Remove grant' }).click();
    const removed = f.page.getByRole('status').filter({ hasText: 'profile.* · READ · REMOVE' });
    await removed.waitFor();
    assert.equal(await removed.getByRole('heading', { name: 'Grant removed', exact: true }).count(), 1);
    assert.ok((await removed.innerText()).includes('Grant removed. Reload to inspect current authority.'));
    assert.ok((await removed.innerText()).includes(first.label));
    assert.ok((await removed.innerText()).includes(first.id));
    assert.equal(await f.page.getByRole('button', { name: 'Save grant' }).count(), 0);
    await f.page
      .getByRole('button', { name: `Inspect ${first.id}`, exact: true })
      .click();
    await selected
      .getByText('No database grants; maximum policy applies.', { exact: true })
      .waitFor();
    f.cli(
      'local-mcp.js',
      'grant',
      '--id',
      first.id,
      '--target',
      '*',
      '--action',
      'READ',
      '--effect',
      'DENY',
    );
    await f.page.getByRole('button', { name: 'Save grant' }).click();
    await f.page
      .getByText('Change was not saved because authority changed.', { exact: false })
      .waitFor();
    await f.page
      .getByRole('button', { name: `Inspect ${first.id}`, exact: true })
      .click();
    await selected.getByText('* · READ · DENY', { exact: true }).waitFor();
    f.cli('local-mcp.js','permissions','--id',first.id,'--capabilities','preferences:read','--targets','profile.*');
    f.page.once('dialog', (dialog) => dialog.accept());
    await f.page.getByRole('button', { name: 'Revoke this instance' }).click();
    await f.page.getByRole('heading',{name:'Revoke not saved',exact:true}).waitFor();
    assert.equal(JSON.parse(f.cli('local-mcp.js','list').stdout).result.find(row=>row.id===first.id).revoked,false);
    await f.page.getByRole('button',{name:`Inspect ${first.id}`,exact:true}).click();
    f.page.once('dialog', (dialog) => dialog.accept());
    await f.page.getByRole('button', { name: 'Revoke this instance' }).click();
    await f.page
      .getByText('Client instance revoked.', { exact: false })
      .waitFor();
    const final = JSON.parse(f.cli('local-mcp.js', 'list').stdout).result;
    assert.equal(final.find((client) => client.id === first.id).revoked, true);
    assert.equal(final.find((client) => client.id !== first.id).revoked, false);
    assert.deepEqual(f.outbound, []);
    assert.deepEqual(f.errors, []);
  },
);

for (const kind of ['grant', 'revoke'])
  test(
    `locking during a delayed MCP ${kind} discards publication`,
    { timeout: 60000 },
    async (t) => {
      const f = await browserFixture(t);
      const first = JSON.parse(f.cli('local-mcp.js', 'list').stdout).result[0];
      await f.page.goto(f.ready.origin + '/dashboard/permissions');
      await f.page.getByLabel('Unlock token').fill(f.bootstrap);
      await f.page
        .getByRole('button', { name: 'Unlock local dashboard' })
        .click();
      await f.page
        .getByRole('button', { name: `Inspect ${first.id}`, exact: true })
        .click();
      await f.page
        .getByRole('region', { name: 'Selected client authority' })
        .waitFor();
      let release;
      let entered;
      const started = new Promise((resolve) => {
        entered = resolve;
      });
      await f.context.route(`**/api/local/mcp/${kind}`, async (route) => {
        await new Promise((resolve) => {
          release = resolve;
          entered();
        });
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ changed: true }),
        });
      });
      if (kind === 'revoke') f.page.once('dialog', (dialog) => dialog.accept());
      await f.page
        .getByRole('button', {
          name: kind === 'grant' ? 'Save grant' : 'Revoke this instance',
        })
        .click();
      await started;
      await f.page.getByRole('button', { name: 'Lock dashboard' }).click();
      await f.page.getByLabel('Unlock token').waitFor();
      release();
      await f.page.waitForTimeout(100);
      assert.equal(
        await f.page.getByText(/Grant saved|Client instance revoked/).count(),
        0,
      );
      assert.deepEqual(f.errors, []);
    },
  );
