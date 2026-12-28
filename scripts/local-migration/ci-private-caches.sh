#!/usr/bin/env bash
set -euo pipefail

: "${RUNNER_TEMP:?}" "${GITHUB_ENV:?}"
[[ "$RUNNER_TEMP" == /* && "$RUNNER_TEMP" != *$'\n'* && "$RUNNER_TEMP" != *$'\r'* ]] || exit 1
{
  echo "COREPACK_HOME=$RUNNER_TEMP/corepack"
  echo "npm_config_store_dir=$RUNNER_TEMP/pnpm-store"
  echo "npm_config_cache=$RUNNER_TEMP/npm-cache"
  echo "XDG_CACHE_HOME=$RUNNER_TEMP/xdg-cache"
  echo "PLAYWRIGHT_BROWSERS_PATH=$RUNNER_TEMP/playwright"
} >> "$GITHUB_ENV"
