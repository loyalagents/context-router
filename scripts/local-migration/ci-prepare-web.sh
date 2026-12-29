#!/usr/bin/env bash
# Ubuntu only. Complete each phase before any consumer uses its outputs.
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

wait_pair() {
  local first=0 second=0
  wait "$1" || first=$?
  wait "$2" || second=$?
  printf '%s exit %d, %s exit %d\n' "$3" "$first" "$4" "$second"
  if (( first || second )); then exit 1; fi
}

case "${1:-web}" in
  dependencies)
    # The font verifier uses only Node built-ins and the runner's APT index.
    # It handles cache misses internally. Join before starting any APT install.
    install=(pnpm install --frozen-lockfile)
    if [[ -n "${WEB_PNPM_CACHE:-}" ]]; then
      node scripts/local-migration/ci-web-store.mjs
      install+=(--store-dir "$RUNNER_TEMP/web-pnpm" --config.verify-store-integrity=true
        --config.strict-store-pkg-content-check=true --config.side-effects-cache=false)
    fi
    timeout --kill-after=10s 10m "${install[@]}" &
    packages_pid=$!
    timeout --kill-after=10s 1m node scripts/local-migration/ci-chromium-fonts.mjs restore &
    fonts_pid=$!
    timeout --kill-after=2s 8s node scripts/local-migration/ci-apt-mirrors.mjs &
    wait "$!" || echo "chromium-mirror: result=unavailable"
    wait_pair "$packages_pid" "$fonts_pid" "Frozen install" "Font restore"
    exit 0 ;;
  smoke)
    # Corepack is already seeded. Both private prerequisites must settle
    # before the smoke takes its caller and dependency integrity snapshots.
    timeout --kill-after=10s 5m pnpm --filter backend exec prisma --version &
    engine_pid=$!
    PLAYWRIGHT_BROWSERS_PATH="$RUNNER_TEMP/playwright" \
      timeout --kill-after=10s 10m node scripts/local-migration/ci-install-chromium.mjs smoke &
    wait_pair "$engine_pid" "$!" "Prisma engine" "Chromium install"
    exit 0 ;;
  web) ;;
  *) echo "Unknown browser setup phase" >&2; exit 1 ;;
esac

# Both builds need Prisma. These two jobs also wait for Next before testing,
# so only their installer yields CPU to the builds. Keep the same timeout group.
PLAYWRIGHT_BROWSERS_PATH="$RUNNER_TEMP/playwright" \
  timeout --kill-after=10s 10m /usr/bin/nice -n 10 node scripts/local-migration/ci-install-chromium.mjs web &
install_pid=$!
timeout --kill-after=10s 5m pnpm --filter backend prisma:generate &
if ! wait "$!"; then
  echo "Prisma generation failed" >&2
  wait "$install_pid" || true
  exit 1
fi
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
