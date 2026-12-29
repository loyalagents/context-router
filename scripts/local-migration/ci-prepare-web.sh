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

# Smoke jobs wait for both before taking integrity snapshots. The four web
# jobs run these phases in separate process groups and join them in Node.
case "${1:-}" in
  packages|dependencies)
    if [[ "$1" == packages && "${WEB_PNPM_CACHE:-}" != hit && "${WEB_PNPM_CACHE:-}" != miss ]]; then
      echo "Expected an explicit private store mode" >&2
      exit 1
    fi
    install=(pnpm install --frozen-lockfile)
    if [[ -n "${WEB_PNPM_CACHE:-}" ]]; then
      node scripts/local-migration/ci-web-store.mjs
      install+=(--store-dir "$RUNNER_TEMP/web-pnpm" --config.verify-store-integrity=true
        --config.strict-store-pkg-content-check=true --config.side-effects-cache=false)
    fi
    timeout --kill-after=10s 10m "${install[@]}" &
    packages_pid=$!
    if [[ "$1" == packages ]]; then wait "$packages_pid"; exit 0; fi
    ;;
  apt) ;;
  smoke)
    # Corepack is already seeded. Both private prerequisites must settle
    # before the smoke takes its caller and dependency integrity snapshots.
    timeout --kill-after=10s 5m pnpm --filter backend exec prisma --version &
    engine_pid=$!
    PLAYWRIGHT_BROWSERS_PATH="$RUNNER_TEMP/playwright" \
      timeout --kill-after=10s 10m node scripts/local-migration/ci-install-chromium.mjs smoke &
    wait_pair "$engine_pid" "$!" "Prisma engine" "Chromium install"
    exit 0 ;;
  *) echo "Unknown browser setup phase" >&2; exit 1 ;;
esac

warm_pid=
if [[ "${CI_APT_RUNNER:-}" == github-hosted && "${RUNNER_OS:-}" == Linux ]]; then
  timeout --kill-after=1s 4s /usr/bin/nice -n 15 node scripts/local-migration/ci-warm-dpkg.mjs &
  warm_pid=$!
fi
timeout --kill-after=10s 1m node scripts/local-migration/ci-chromium-fonts.mjs restore &
fonts_pid=$!
timeout --kill-after=2s 8s node scripts/local-migration/ci-apt-mirrors.mjs &
wait "$!" || echo "chromium-mirror: result=unavailable"
if [[ -n "${warm_pid:-}" ]]; then wait "$warm_pid" || echo "dpkg-warm: result=unavailable"; fi
if [[ "$1" == apt ]]; then wait "$fonts_pid"; exit 0; fi
wait_pair "$packages_pid" "$fonts_pid" "Frozen install" "Font restore"
