#!/usr/bin/env bash
set -euo pipefail

exec node --test \
  scripts/check-markdown-links.test.mjs \
  scripts/print-repo-structure.test.mjs \
  scripts/local-migration/check-contract-baseline.test.mjs \
  scripts/local-migration/gate-runner.test.mjs \
  scripts/local-migration/gate-phases.test.mjs \
  scripts/local-migration/restart-smoke.test.mjs \
  scripts/local-migration/test-database.test.mjs \
  scripts/local-migration/web-support-smoke.test.mjs \
  scripts/local-migration/eval-test-discovery.test.mjs \
  scripts/local-migration/toolchain-contract.test.mjs \
  scripts/local-migration/ci-path-filters.test.mjs \
  scripts/local-migration/runtime-process.test.mjs \
  scripts/local-migration/web-runtime-config.test.mjs \
  scripts/local-migration/runtime-resources.test.mjs \
  scripts/local-migration/packaging-smoke.test.mjs \
  scripts/local-migration/local-database-smoke.test.mjs \
  scripts/local-migration/local-model-smoke.test.mjs \
  scripts/local-migration/local-mcp-smoke.test.mjs \
  scripts/local-migration/local-ui-smoke.test.mjs
