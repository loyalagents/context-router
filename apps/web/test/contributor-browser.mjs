import { chromium } from 'playwright';
import { launchTiming, repo, run, startContributorPair } from './contributor-fixture.mjs';
import { localUiBrowserPrerequisite } from '../../../scripts/local-migration/local-ui-browser.mjs';

export function startJourney(t, fixture, args = [], approve = true) {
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

export async function navigate(server, tab, route = '/dashboard') {
  const first = server.timing.firstRoute();
  const navigated = server.timing.phase('navigationMs');
  await tab.goto(server.origin + route, { timeout: 65000 });
  navigated();
  first();
}

export const focusTab = (page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));

export async function holdReply(tab, action, { stale = false } = {}) {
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
