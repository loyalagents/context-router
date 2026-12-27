import path from 'node:path';
import { createSignalAbortController, runCommand } from './gate-runner.mjs';

// Prisma is ready before this step. The two builds write to separate app directories.
export async function buildDesktop(signal, run = runCommand) {
  signal.throwIfAborted();
  const options = {
    cwd: path.resolve(import.meta.dirname, '../..'),
    echo: true,
    signal,
    timeoutMs: 300_000,
  };
  const builds = [
    [['pnpm', '--filter', 'backend', 'build'], { ...process.env, NODE_ENV: 'production' }],
    [['pnpm', '--filter', 'desktop', 'build:native'], process.env],
  ];
  const results = await Promise.allSettled(builds.map(async ([argv, env]) =>
    run(argv, { ...options, env })));
  signal.throwIfAborted();
  const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'Backend and native builds failed');
}

if (import.meta.main) {
  const controller = createSignalAbortController();
  try {
    await buildDesktop(controller.signal);
  } finally {
    controller.dispose();
  }
}
