import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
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
  await write('cgroup', '0::/');
  const fits = () => run('packaging_has_room meminfo . cgroup');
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
  await write('memory.max', 'max');
  await mkdir(path.join(root, 'slice/job'), { recursive: true });
  await write('cgroup', '0::/slice/job');
  await write('slice/job/memory.max', 'max');
  await write('slice/memory.max', 14 * 1024 ** 3);
  await write('slice/memory.current', 3 * 1024 ** 3);
  await assert.rejects(fits());
  await write('slice/memory.current', 1024 ** 3);
  await fits();
  await write('slice/job/memory.max', 8 * 1024 ** 3);
  await write('slice/job/memory.current', 0);
  await assert.rejects(fits());
  await write('cgroup', '0::/missing');
  await assert.rejects(fits());
  await write('cgroup', '0::/../escape');
  await assert.rejects(fits());
  await mkdir(path.join(root, 'memory/job'), { recursive: true });
  await write('cgroup', '7:memory:/job\n0::/');
  await write('memory/memory.limit_in_bytes', 12 * 1024 ** 3);
  await write('memory/memory.usage_in_bytes', 1);
  await assert.rejects(fits());
  await write('memory/memory.usage_in_bytes', 0);
  await fits();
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

test('only the hosted Linux restart mount exports a separate workspace and retains failed cleanup', async t => {
  const { run } = await fixture(t);
  const stubs = `
    GITHUB_JOB=restart
    CI_RESTART_INSTALL_CHROMIUM=github-hosted
    packaging_has_room() { return 0; }
    mktemp() { mkdir scratch; echo "$PWD/scratch"; }
    stat() { echo 7:11; }
    mountpoint() { return 0; }
    sudo() { echo "$*"; }
  `;
  for (const guard of ['GITHUB_JOB=packaging', 'RUNNER_OS=macOS', 'CI_RESTART_INSTALL_CHROMIUM=self-hosted',
    'packaging_has_room() { return 1; }', 'sudo() { return 1; }']) {
    const { stdout } = await run(stubs + guard + '\nprepare_restart_mount\ntest -z "${CI_RESTART_SCRATCH:-}"');
    assert.match(stdout, /restart-storage: tmpfs=0/);
    assert.doesNotMatch(stdout, /mount/);
  }
  const setup = stubs + 'prepare_restart_mount\n';
  const { stdout } = await run(setup + 'test -d "$CI_RESTART_SCRATCH" && test "$CI_RESTART_SCRATCH_ID" = 7:11 && test -z "${CI_PACKAGING_SCRATCH:-}"');
  assert.match(stdout, /restart-storage: tmpfs=1/);
  assert.match(stdout, /umount --/);
  await assert.rejects(run(setup + 'exit 19'), e => e.code === 19 && e.stdout.includes('umount --'));
  await assert.rejects(run(setup + 'touch scratch/.retained'), e => e.code === 1 && !e.stdout.includes('umount --'));
});
