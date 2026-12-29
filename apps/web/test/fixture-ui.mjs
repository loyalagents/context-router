import { writeSync } from 'node:fs';
import { Socket } from 'node:net';
import { runLocalUi } from '../local-ui.mjs';
import { waitForStore } from './browser-processes.mjs';

// Leave stdin exclusively for the real unlock command. No command-line
// switch or environment variable enables this handshake in the shipped CLI.
const gate = new Socket({ fd: 3, readable: true, writable: false });
try {
  const observe = process.env.LOCAL_UI_TEST_TIMING === '1'
    ? phases => writeSync(4, JSON.stringify(phases)) : undefined;
  process.exitCode = await runLocalUi(process.argv.slice(2), () => waitForStore(gate), observe);
} finally {
  gate.destroy();
}
