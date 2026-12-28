import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const script = path.join(import.meta.dirname, 'ci-packaging-scratch.sh');
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'packaging-mount-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return {
    root,
    run: source => promisify(execFile)('bash', ['-eu', '-c', 'source "$1"\n' + source, 'test', script], {
      cwd: root, env: { PATH: process.env.PATH, GITHUB_ACTIONS: 'true', RUNNER_OS: 'Linux', PACKAGING_RUNNER: 'github-hosted' },
    }),
  };
}

test('packaging storage checks available host and cgroup memory before reserving scratch', async t => {
  const { root, run } = await fixture(t);
  const write = (file, value) => writeFile(path.join(root, file), value + '\n');
  const fits = () => run('packaging_has_room meminfo .');
  await write('meminfo', 'MemAvailable: 12000000 kB');
  await assert.rejects(fits());
  await write('meminfo', 'MemAvailable: 14000000 kB');
  await fits();
  await write('memory.max', 'max');
  await fits();
  await write('memory.max', 14 * 1024 ** 3);
  await write('memory.current', 3 * 1024 ** 3);
  await assert.rejects(fits());
  await write('memory.current', 1024 ** 3);
  await fits();
  await write('memory.max', 'invalid');
  await assert.rejects(fits());
});

test('packaging mount falls back before the smoke, preserves exit status and refuses retained files', async t => {
  const { root, run } = await fixture(t);
  const stubs = `
    packaging_has_room() { return 0; }
    mktemp() { mkdir scratch; echo "$PWD/scratch"; }
    stat() { echo identity; }
    mountpoint() { return 0; }
    sudo() { echo "$*"; }
  `;
  const prepared = stubs + 'prepare_packaging_mount\n';
  for (const guard of ['RUNNER_OS=macOS', 'PACKAGING_RUNNER=self-hosted', 'packaging_has_room() { return 1; }']) {
    const { stdout } = await run(stubs + guard + '\nprepare_packaging_mount\ntest -z "${CI_PACKAGING_SCRATCH:-}"');
    assert.doesNotMatch(stdout, /mount/);
    assert.match(stdout, /tmpfs=0/);
  }
  const fallback = await run(stubs + 'sudo() { return 1; }\nprepare_packaging_mount');
  assert.match(fallback.stdout, /tmpfs=0/);
  const { stdout } = await run(prepared + 'test -d "$CI_PACKAGING_SCRATCH"');
  assert.match(stdout, /size=6G,.*mode=0700,uid=\d+,nodev,nosuid,exec/);
  assert.match(stdout, /tmpfs=1/);
  assert.match(stdout, /umount --/);
  await assert.rejects(run(prepared + 'exit 23'), error => error.code === 23 && error.stdout.includes('umount --'));
  for (const unsafe of ['stat() { echo changed; }', 'mountpoint() { return 1; }', 'touch scratch/.retained']) {
    await assert.rejects(run(prepared + unsafe), error => error.code === 1 && !error.stdout.includes('umount --'));
    await rm(path.join(root, 'scratch'), { recursive: true });
  }
});
