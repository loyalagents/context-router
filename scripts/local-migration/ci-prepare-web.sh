#!/usr/bin/env bash
# Ubuntu only. The build (including codegen) and Playwright install have
# independent outputs. Preserve each deadline and join both before testing.
set -euo pipefail
: "${RUNNER_TEMP:?missing runner temp directory}"

PLAYWRIGHT_BROWSERS_PATH="$RUNNER_TEMP/playwright" \
  timeout --kill-after=10s 10m pnpm --filter web exec playwright install --with-deps chromium &
install_pid=$!
NODE_ENV=production timeout --kill-after=10s 5m pnpm --filter web build &
build_pid=$!

cancel() {
  trap - INT TERM
  kill -TERM "$install_pid" "$build_pid" 2>/dev/null || true
  wait
  exit 1
}
trap cancel INT TERM

install_status=0
build_status=0
wait "$install_pid" || install_status=$?
wait "$build_pid" || build_status=$?
trap - INT TERM
printf 'Chromium install exit %d, web build exit %d\n' "$install_status" "$build_status"
(( install_status == 0 && build_status == 0 ))
