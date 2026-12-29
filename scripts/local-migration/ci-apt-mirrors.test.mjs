import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chooseMirror, sampleIndex, swapArchivePriorities } from './ci-apt-mirrors.mjs';

const list = 'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\n' +
  'http://archive.ubuntu.com/ubuntu/\t\tpriority:2\n' +
  'http://security.ubuntu.com/ubuntu/\t\tpriority:3\n';

function fixture(contents = list) {
  const probes = [], writes = [];
  const options = {
    platform: 'linux', environment: { GITHUB_ACTIONS: 'true', CI_APT_RUNNER: 'github-hosted' },
    stat: () => ({ uid: 0, mode: 0o100644, size: contents.length, isFile: () => true }),
    read: file => file === '/etc/os-release' ? 'VERSION_CODENAME=resolute\n' : contents,
    async probe(url, signal) {
      probes.push({ url, signal });
      return { ms: probes.length === 1 ? 1500 : 200, size: 137000 };
    },
    publish: (...args) => writes.push(args),
  };
  return { options, probes, writes };
}

test('hosted runner samples both existing archives concurrently and retains every fallback', async () => {
  for (const primary of ['azure', 'us-east-2.ec2']) {
    const contents = list.replace('azure', primary);
    const { options, probes, writes } = fixture(contents);
    const measuring = chooseMirror(options);
    assert.equal(probes.length, 2);
    assert.equal(probes[0].signal, probes[1].signal);
    assert.deepEqual(probes.map(p => p.url), [primary + '.', ''].map(prefix =>
      'http://' + prefix + 'archive.ubuntu.com/ubuntu/dists/resolute-updates/InRelease'));
    assert.equal(await measuring, 'archive primaryMs=1500 archiveMs=200');
    assert.deepEqual(writes, [[contents, contents.replace(':2\n', ':1\n').replace(':1\n', ':2\n')]]);
  }
});

test('padded and reordered lists keep the security row unchanged even for equal fallback priorities', async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'mirror-order-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'mirrors');
  for (const priority of [2, 10, 20]) {
    const regional = ' http://azure.archive.ubuntu.com/ubuntu/ \tpriority:1  \n';
    const global = 'https://archive.ubuntu.com/ubuntu/\tpriority:10\n';
    const security = '\thttp://security.ubuntu.com/ubuntu/\tpriority:' + priority + '\n';
    const contents = '\n' + security + global + regional + '\n';
    const { options, writes } = fixture(contents);
    options.read = name => name === '/etc/os-release' ? 'VERSION_CODENAME="resolute"' : contents;
    assert.match(await chooseMirror(options), /^archive /);
    const expected = '\n' + security + global.replace(':10', ':1') + regional.replace(':1', ':10') + '\n';
    assert.deepEqual(writes, [[contents, expected]]);
    writeFileSync(file, contents);
    assert.equal(execFileSync('awk', [swapArchivePriorities, file, file], { encoding: 'utf8' }), expected);
  }
});

test('untrusted hosts, redirected paths, unsupported images and local runs cannot probe or publish', async () => {
  for (const contents of [list + list, list.replace('azure', 'elsewhere'), list.replace('archive.', 'archive.invalid/'),
    list.replace('/ubuntu/', '/ubuntu/?private'), list.replace('priority:1', 'priority:2'),
    list.replace('priority:1', 'priority:1 suite:restricted'), list.replace('security', 'azure.archive')]) {
    const { options, probes, writes } = fixture(contents);
    assert.match(await chooseMirror(options), /^unsupported-(count|format|host|priority)$/);
    assert.deepEqual([probes, writes], [[], []]);
  }
  for (const overrides of [{ platform: 'darwin' }, { environment: {} },
    { environment: { GITHUB_ACTIONS: 'true', CI_APT_RUNNER: 'self-hosted' } },
    { stat: () => ({ isFile: () => false }) },
    { stat: () => ({ isFile: () => true, uid: 1000, mode: 0o644 }) },
    { stat: () => ({ isFile: () => true, uid: 0, mode: 0o666 }) },
    { read: () => 'VERSION_CODENAME=unknown' }]) {
    const { options, probes, writes } = fixture();
    assert.match(await chooseMirror({ ...options, ...overrides }), /^(disabled|unsupported-file|unsupported-image)$/);
    assert.deepEqual([probes, writes], [[], []]);
  }
});

test('small differences, mismatched responses and probe failures leave the original order', async () => {
  for (const alternative of [{ ms: 1490 }, { ms: 2000 }, { ms: 50, size: 90000 }, null]) {
    const { options, writes } = fixture();
    const original = options.probe;
    options.probe = async (...args) => {
      const result = await original(...args);
      if (result.ms === 1500) return result;
      if (!alternative) throw new Error('private');
      return { ...result, ...alternative };
    };
    assert.match(await chooseMirror(options), /^default primaryMs=1500 archiveMs=(\d+|unavailable)$/);
    assert.deepEqual(writes, []);
  }
  const { options } = fixture();
  options.publish = () => { throw new Error('private'); };
  assert.equal(await chooseMirror(options), 'unchanged primaryMs=1500 archiveMs=200');
});

test('a timed-out regional probe only promotes a fast, complete alternative', async () => {
  for (const ms of [200, 2000]) {
    const { options, writes } = fixture();
    const controller = new AbortController();
    options.timeout = limit => { assert.equal(limit, 3000); return controller.signal; };
    options.probe = async (url, signal) => {
      if (url.includes('azure')) {
        await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
        signal.throwIfAborted();
      }
      return { size: 137000, ms };
    };
    const measuring = chooseMirror(options);
    controller.abort(new DOMException('timeout', 'TimeoutError'));
    assert.equal(await measuring, (ms === 200 ? 'archive' : 'default') + ' primaryMs=unavailable archiveMs=' + ms);
    assert.equal(writes.length, ms === 200 ? 1 : 0);
  }
});

test('probe refuses redirects, error pages and incomplete or excessive samples', async () => {
  const signal = new AbortController().signal;
  for (const [size, status] of [[137000, 200], [640, 200], [600000, 200], [137000, 500]]) {
    const sample = sampleIndex('fixture', signal, async (url, options) => {
      assert.deepEqual(options, { signal, redirect: 'error', credentials: 'omit' });
      return new Response(new Uint8Array(size), { status });
    });
    if (status === 200 && size === 137000) assert.equal((await sample).size, size);
    else await assert.rejects(sample, /index|unavailable/);
  }
});
