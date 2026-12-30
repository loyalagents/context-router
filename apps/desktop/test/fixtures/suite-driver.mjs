import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { constants, copyFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before } from 'node:test';

export function clang(args) {
  const built = spawnSync('/usr/bin/clang', args, { encoding: 'utf8', timeout: 20_000 });
  assert.equal(built.status, 0, built.stderr);
}

// Only for identical compiler inputs. Never run from the build directory:
// each case owns a fresh executable, adjacent files and process lifetime.
export function suiteDriver(build) {
  let directory, output;
  before(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'desktop-driver-'));
    output = path.join(directory, 'driver');
    await build(output);
  });
  after(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
  });
  return destination => {
    copyFileSync(output, destination, constants.COPYFILE_EXCL);
    return destination;
  };
}
