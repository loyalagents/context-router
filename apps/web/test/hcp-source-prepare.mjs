import { createRequire } from 'node:module';
import { parentPort, workerData } from 'node:worker_threads';

const { initializeSource } = createRequire(import.meta.url)('../../backend/dist/infrastructure/hcp-experiment/source.js');
const { sandbox, port } = workerData;
await initializeSource(sandbox, port, async review => 'approve ' + review.digest);
parentPort.postMessage('ready');
