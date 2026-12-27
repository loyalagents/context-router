import { browserFixture } from './browser-fixture.mjs';

export async function openDemo(f) {
  await f.page.route('**/api/local/capabilities', async (route) => {
    const response = await route.fetch(),
      body = await response.json();
    if (response.status() === 200) {
      body.runtime = {
        mode: 'demo',
        launcher: 'native',
        generation: 'c'.repeat(32),
        storeId: 'b'.repeat(32),
      };
    }
    await route.fulfill({ response, json: body });
  });
  await f.page.goto(f.ready.origin + '/dashboard');
  await f.page.getByLabel('Unlock token').fill(f.bootstrap);
  await f.page.getByRole('button', { name: 'Unlock local dashboard' }).click();
  await f.page
    .getByRole('heading', { name: 'Your context', exact: true })
    .waitFor();
}

// Each test owns its clients and permissions. Opt into an import only for
// journeys that need historical content or the original demo identities.
export async function demoClientsFixture(
  t,
  { demoSample, controlPolling = false } = {},
) {
  const seeded = demoSample !== undefined;
  const f = await browserFixture(t, { demo: seeded, demoSample });
  f.page.setDefaultTimeout(10000);
  if (controlPolling) await f.page.clock.install();
  if (seeded) {
    const { readFile } = await import('node:fs/promises'),
      receipt = JSON.parse(await readFile(f.root + '/demo/generation.json'));
    return {
      ...f,
      a: receipt.clients.agentA,
      b: receipt.clients.agentB,
      readerToken: f.root + '/demo/exports/agent-b.token',
    };
  }
  const a = JSON.parse(f.cli('local-mcp.js', 'list').stdout).result[0].id;
  f.cli('local-mcp.js', 'rename', '--id', a, '--label', 'Codex — writer');
  f.cli(
    'local-mcp.js',
    'permissions',
    '--id',
    a,
    '--capabilities',
    'preferences:write,preferences:define',
    '--targets',
    '*',
  );
  const readerToken = f.root + '/second.token';
  f.cli(
    'local-mcp.js',
    'provision',
    '--label',
    'Claude Code — reader',
    '--out',
    readerToken,
  );
  const b = JSON.parse(f.cli('local-mcp.js', 'list').stdout).result.find(
    (client) => client.id !== a,
  ).id;
  f.cli(
    'local-mcp.js',
    'permissions',
    '--id',
    b,
    '--capabilities',
    'preferences:read',
    '--targets',
    '*',
  );
  return { ...f, a, b, readerToken };
}

export async function demoConnectionsFixture(t, options) {
  const f = await demoClientsFixture(t, options);
  for (const [name, id] of [
    ['claude', f.b],
    ['codex', f.a],
  ]) {
    await f.page.route(`**/api/local/demo/${name}/status`, (route) =>
      route.fulfill({
        json: {
          available: true,
          clientId: id,
          state: 'starting',
          busy: false,
          startedAt: '2026-01-01T00:00:00Z',
        },
      }),
    );
  }
  await openDemo(f);
  await f.page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Connections', exact: true })
    .click();
  await f.page
    .getByRole('heading', { name: 'Connections', exact: true })
    .waitFor();
  return f;
}
