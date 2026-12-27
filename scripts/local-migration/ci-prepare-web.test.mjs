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
async function start(t, scenario) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ci-web-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'timeout'), `#!/usr/bin/env bash
set -eu
case "$*" in
  '--kill-after=10s 10m pnpm --filter web exec playwright install --with-deps chromium')
    [[ "$PLAYWRIGHT_BROWSERS_PATH" == "$RUNNER_TEMP/playwright" && -z "\${NODE_ENV:-}" ]]
    name=install other=build code=$INSTALL ;;
  '--kill-after=10s 5m pnpm --filter web build')
    [[ "$NODE_ENV" == production && -z "\${PLAYWRIGHT_BROWSERS_PATH:-}" ]]
    name=build other=install code=$BUILD ;;
  *) exit 80 ;;
esac
trap 'echo stopped > "$name.done"; exit 1' TERM
echo ready > "$name.ready"
for _ in {1..300}; do
  if [[ -f "$other.ready" ]]; then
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
  const result = run('bash', [prepare], {
    cwd: root, timeout: 10000,
    env: { PATH: root + ':/usr/bin:/bin', RUNNER_TEMP: root, CANCEL: 'no', ...scenario },
  });
  if (scenario.CANCEL === 'yes') result.child.stdout.once('data', () => result.child.kill('SIGTERM'));
  const done = async name => (await readFile(path.join(root, name + '.done'), 'utf8')).trim();
  return { result, done };
}

test('web setup overlaps both bounded commands, waits for both and propagates either failure', async t => {
  for (const [install, build] of [['0', '0'], ['124', '0'], ['0', '9'], ['5', '3']]) {
    const { result, done } = await start(t, { INSTALL: install, BUILD: build });
    if (install === '0' && build === '0') await result;
    else await assert.rejects(result, { code: 1 });
    assert.equal(await done('install'), install);
    assert.equal(await done('build'), build);
  }
});

test('web setup cancels and reaps both timed commands on termination', async t => {
  const { result, done } = await start(t, { INSTALL: '0', BUILD: '0', CANCEL: 'yes' });
  await assert.rejects(result, { code: 1 });
  assert.equal(await done('install'), 'stopped');
  assert.equal(await done('build'), 'stopped');
});
