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
