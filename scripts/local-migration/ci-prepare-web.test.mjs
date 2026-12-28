import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const run = promisify(execFile);
const prepare = path.join(import.meta.dirname, 'ci-prepare-web.sh');

// Substitute only the timed commands. A sequential wrapper cannot pass the
// rendezvous. Verify each command and its scoped environment before signaling.
async function start(t, scenario, phase = 'web') {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ci-web-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'timeout'), `#!/usr/bin/env bash
set -eu
case "$*" in
  '--kill-after=10s 10m pnpm install --frozen-lockfile')
    name=packages code=$PACKAGES ;;
  '--kill-after=10s 1m node scripts/local-migration/ci-chromium-fonts.mjs restore')
    name=fonts code=$FONTS ;;
  '--kill-after=10s 5m pnpm --filter backend exec prisma --version')
    name=engine code=$ENGINE ;;
  '--kill-after=10s 10m pnpm --filter web exec playwright install --with-deps --no-shell chromium')
    [[ "$PLAYWRIGHT_BROWSERS_PATH" == "$RUNNER_TEMP/playwright" && -z "\${NODE_ENV:-}" ]]
    name=chromium code=$CHROMIUM ;;
  '--kill-after=10s 10m pnpm --filter web exec playwright install --with-deps chromium')
    [[ "$PLAYWRIGHT_BROWSERS_PATH" == "$RUNNER_TEMP/playwright" && -z "\${NODE_ENV:-}" ]]
    name=install code=$INSTALL ;;
  '--kill-after=10s 5m pnpm --filter web build')
    [[ "$NODE_ENV" == production && -z "\${PLAYWRIGHT_BROWSERS_PATH:-}" ]]
    name=build code=$BUILD ;;
  '--kill-after=10s 5m pnpm --filter backend build')
    [[ "$NODE_ENV" == production && -z "\${PLAYWRIGHT_BROWSERS_PATH:-}" ]]
    name=backend code=$BACKEND ;;
  *) exit 80 ;;
esac
trap 'echo stopped > "$name.done"; exit 1' TERM
echo ready > "$name.ready"
for _ in {1..300}; do
  if [[ ( "$PHASE" == web && -f build.ready && -f backend.ready && -f install.ready ) ||
        ( "$PHASE" == dependencies && -f packages.ready && -f fonts.ready ) ||
        ( "$PHASE" == smoke && -f engine.ready && -f chromium.ready ) ]]; then
    if [[ "$CANCEL" == yes ]]; then
      echo ready
      for _ in {1..300}; do sleep 0.01; done
      exit 82
    fi
    echo "$code" > "$name.done"
    exit "$code"
  fi
  sleep 0.01
done
exit 81
`, { mode: 0o700 });
  await writeFile(path.join(root, 'node'), `#!/usr/bin/env bash
[[ "$1" == scripts/local-migration/build-diagnostics.mjs ]] || exit 80
[[ -f install.done && -f backend.done && -f build.done ]] || exit 81
echo attempted > diagnostic.done
exit 9
`, { mode: 0o700 });
  const result = run('bash', phase === 'web' ? [prepare] : [prepare, phase], {
    cwd: root, timeout: 10000,
    env: { PATH: root + ':/usr/bin:/bin', RUNNER_TEMP: root, PHASE: phase, CANCEL: 'no', BACKEND: '0', ...scenario },
  });
  if (scenario.CANCEL === 'yes') result.child.stdout.once('data', () => result.child.kill('SIGTERM'));
  const done = async name => (await readFile(path.join(root, name + '.done'), 'utf8')).trim();
  return { result, done };
}

test('web setup overlaps three bounded commands, waits for all and propagates any failure', async t => {
  for (const [install, build, backend] of [
    ['0', '0', '0'], ['124', '0', '0'], ['0', '9', '0'], ['5', '3', '0'],
    ['0', '0', '124'], ['2', '0', '1'], ['0', '2', '1'], ['3', '2', '1'],
  ]) {
    const { result, done } = await start(t, { INSTALL: install, BUILD: build, BACKEND: backend });
    if (install === '0' && build === '0' && backend === '0') {
      await result;
      assert.equal(await done('diagnostic'), 'attempted');
    } else {
      await assert.rejects(result, { code: 1 });
      await assert.rejects(done('diagnostic'), { code: 'ENOENT' });
    }
    assert.equal(await done('install'), install);
    assert.equal(await done('build'), build);
    assert.equal(await done('backend'), backend);
  }
});

test('web setup cancels and reaps all three timed commands on termination', async t => {
  const { result, done } = await start(t, { INSTALL: '0', BUILD: '0', CANCEL: 'yes' });
  await assert.rejects(result, { code: 1 });
  assert.equal(await done('install'), 'stopped');
  assert.equal(await done('build'), 'stopped');
  assert.equal(await done('backend'), 'stopped');
});

for (const [phase, first, second] of [['dependencies', 'packages', 'fonts'], ['smoke', 'engine', 'chromium']]) {
  test(phase + ' runs both bounded commands concurrently and requires both to finish successfully', async t => {
    for (const [left, right] of [['0', '0'], ['124', '0'], ['0', '9'], ['4', '124']]) {
      const { result, done } = await start(t, {
        [first.toUpperCase()]: left, [second.toUpperCase()]: right,
      }, phase);
      if (left === '0' && right === '0') await result;
      else await assert.rejects(result, { code: 1 });
      assert.equal(await done(first), left);
      assert.equal(await done(second), right);
    }
  });

  test(phase + ' cancels and reaps both commands on termination', async t => {
    const { result, done } = await start(t, {
      [first.toUpperCase()]: '0', [second.toUpperCase()]: '0', CANCEL: 'yes',
    }, phase);
    await assert.rejects(result, { code: 1 });
    assert.equal(await done(first), 'stopped');
    assert.equal(await done(second), 'stopped');
  });
}
