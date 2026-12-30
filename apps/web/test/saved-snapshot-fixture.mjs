export async function unlock(f, route = '/dashboard/preferences') {
  await f.page.goto(f.ready.origin + route);
  await f.page.getByLabel('Unlock token').fill(f.bootstrap);
  await f.page.getByRole('button', { name: 'Unlock local dashboard' }).click();
  await f.page.getByRole('button', { name: 'Lock dashboard' }).waitFor();
}

export function savedPreferences(page) {
  return page.getByRole('heading', { name: 'Active Preferences', exact: true }).locator('../..');
}
export async function analyzeSynthetic(f, suggestions, names = ['refresh.txt']) {
  f.peer.state.reply = JSON.stringify({
    suggestions: suggestions.map(([slug, newValue]) => ({ slug, newValue, operation: 'CREATE', confidence: 1, sourceSnippet: 'Synthetic refresh fixture' })),
    documentSummary: 'Synthetic refresh fixture',
  });
  await f.page.getByLabel('I reviewed the files', { exact: false }).check();
  await f.page.getByLabel('Choose documents', { exact: true }).setInputFiles(names.map(name => ({ name, mimeType: 'text/plain', buffer: Buffer.from('Synthetic refresh fixture') })));
  await f.page.getByRole('button', { name: 'Try Another Upload', exact: true }).waitFor();
}
export function applyCounter(page) {
  const requests = [];
  page.on('request', request => {
    if (request.url().endsWith('/graphql') && request.postData()?.includes('mutation ApplyReviewed')) requests.push(request.postDataJSON());
  });
  return requests;
}

// Hold a real authoritative snapshot, not a fabricated GraphQL response.
export async function holdSavedRead(page) {
  let release, entered, settled;
  const finished = new Promise(resolve => { settled = resolve; });
  const held = new Promise(resolve => { release = resolve; });
  const reached = new Promise(resolve => { entered = resolve; });
  let heldOnce = false;
  await page.route('**/graphql', async route => {
    if (!route.request().postData()?.includes('query LocalSavedPreferences') || heldOnce) return route.fallback();
    heldOnce = true;
    const response = await route.fetch();
    entered();
    await held;
    try { await route.fulfill({ response }); } finally { settled(); }
  });
  return { reached, release, finish: async () => {
    release();
    await finished;
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  } };
}
