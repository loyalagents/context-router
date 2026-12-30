import { createSignalAbortController } from './gate-runner.mjs';
import { runIsolatedPair } from './ci-backend-pair.mjs';

export function runGovernance(signal, run) {
  return runIsolatedPair('governance', [
    ['backend', 600_000, ['pnpm', '--filter', 'backend', 'test:local-database:tests-only',
      '--filter=../../scripts/local-migration/ci-sqlite-filter.cjs'], 'governance'],
    ['desktop', 480_000, ['pnpm', '--filter', 'desktop', 'test']],
  ], signal, run);
}

if (import.meta.main) {
  const controller = createSignalAbortController();
  try { await runGovernance(controller.signal); }
  finally { controller.dispose(); }
}
