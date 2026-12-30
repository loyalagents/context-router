// Test-only child. Run the compiled CLI entrypoints in order, with a new
// process per batch and the same isolated environment as individual commands.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { readCredential } from '../../backend/scripts/mcp-bridge/credential.mjs';

export const peerLabel = 'synthetic-browser-peer';
const writerLabel = 'Codex — writer';
const readerLabel = 'Claude Code — reader';

export function fixtureCommands(mode, root, writerId) {
  const bootstrap = [['initialize'], ['upgrade']];
  switch (mode) {
    case 'before-seed':
      return bootstrap;
    case 'manual':
      return [...bootstrap, ['provision', '--label', peerLabel, '--out', path.join(root, 'mcp.token')]];
    case 'roles':
      assert.ok(writerId);
      return [
        ['rename', '--id', writerId, '--label', writerLabel],
        ['permissions', '--id', writerId, '--capabilities', 'preferences:write,preferences:define', '--targets', '*'],
        ['provision', '--label', readerLabel, '--out', path.join(root, 'second.token')],
        // Resolve the new ID only after the preceding provision succeeds.
        ['permissions', '--id', null, '--capabilities', 'preferences:read', '--targets', '*'],
      ];
    default:
      throw new Error('Unknown browser fixture setup');
  }
}

// Match each receipt to its command by position. Labels may be duplicated.
export function readFixtureReceipts(stdout, commands) {
  const lines = stdout.trim().split('\n');
  assert.equal(lines.length, commands.length);
  let client;
  for (const [index, [operation, , target]] of commands.entries()) {
    const row = JSON.parse(lines[index]);
    assert.equal(row.version, 1);
    assert.equal(row.operation, operation);
    if (operation === 'initialize') {
      assert.equal(row.type, 'context-router.local-identity.admin');
      assert.equal(row.status, 'ok');
      continue;
    }
    assert.equal(row.type, 'context-router.local-mcp.admin');
    if (operation === 'upgrade') {
      assert.equal(row.result, 'upgraded');
    } else if (operation === 'provision') {
      assert.ok(typeof row.result.id === 'string' && row.result.id.length > 0);
      assert.equal(row.result.label, target);
      client = { id: row.result.id, label: row.result.label };
    } else if (operation === 'permissions' && target === null) {
      assert.notEqual(client.id, commands[0][2]);
      assert.equal(row.result.id, client.id);
      assert.equal(row.result.label, readerLabel);
      assert.deepEqual(row.result.policy, {
        capabilities: ['preferences:read'], targets: ['*'], allowSensitive: false,
      });
    } else {
      assert.equal(row.result.id, target);
      assert.equal(row.result.label, writerLabel);
    }
  }
  return client;
}

export async function runFixtureCommands(commands, identity, mcp, credential = readCredential) {
  for (const [index, command] of commands.entries()) {
    let argv = command;
    if (command[0] === 'permissions' && command[2] === null) {
      const token = credential(commands[index - 1].at(-1));
      const reader = /^cr_mcp_([A-Za-z0-9_-]{22})\.[A-Za-z0-9_-]{43}$/.exec(token)?.[1];
      if (!reader || reader === commands[0][2]) throw new Error('Invalid fixture reader');
      argv = command.with(2, reader);
    }
    const code = argv[0] === 'initialize' ? await identity({ argv }) : await mcp(argv);
    if (code !== 0) return code;
  }
  return 0;
}

if (import.meta.main) {
  const root = process.cwd();
  assert.equal(process.env.HOME, root);
  assert.equal(process.env.LOCAL_DATABASE_ROOT, path.join(root, 'data'));
  assert.equal(process.env.LOCAL_IDENTITY_STATE_ROOT, path.join(root, 'identity'));
  const require = createRequire(import.meta.url);
  const { runLocalIdentityEntrypoint } = require('../../backend/dist/local-identity.js');
  const { runLocalMcp } = require('../../backend/dist/local-mcp.js');
  const commands = fixtureCommands(process.argv[2], root, process.argv[3]);
  process.exitCode = await runFixtureCommands(commands, runLocalIdentityEntrypoint, runLocalMcp);
}
