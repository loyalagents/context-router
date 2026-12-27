#!/usr/bin/env bash
# Ubuntu only. Prisma is ready and web codegen reads the tracked SDL.
# All three commands write independent outputs. Join them before testing.
set -euo pipefail
: "${RUNNER_TEMP:?missing runner temp directory}"

# Consult this shell's running jobs even if interrupted between a launch
# and its PID assignment. Each timeout forwards TERM to its process group.
cancel() {
  trap - INT TERM
  local pid
  for pid in $(jobs -pr); do
    kill -TERM "$pid" 2>/dev/null || true
  done
  wait
  exit 1
}
trap cancel INT TERM

PLAYWRIGHT_BROWSERS_PATH="$RUNNER_TEMP/playwright" \
  timeout --kill-after=10s 10m pnpm --filter web exec playwright install --with-deps chromium &
install_pid=$!
NODE_ENV=production timeout --kill-after=10s 5m pnpm --filter backend build &
backend_pid=$!
NODE_ENV=production timeout --kill-after=10s 5m pnpm --filter web build &
build_pid=$!

install_status=0
build_status=0
backend_status=0
wait "$install_pid" || install_status=$?
wait "$build_pid" || build_status=$?
wait "$backend_pid" || backend_status=$?
trap - INT TERM
printf 'Chromium install exit %d, web build exit %d, backend build exit %d\n' \
  "$install_status" "$build_status" "$backend_status"
if (( install_status || build_status || backend_status )); then
  exit 1
fi
# Report only after all mandatory work succeeds.
node scripts/local-migration/build-diagnostics.mjs || true
