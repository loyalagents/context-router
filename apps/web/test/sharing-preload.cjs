// Loaded only by the disposable model-free browser fixture. The SDK peer
// lives inside the test server. The parent controls it over a private IPC pipe.
const Module = require('node:module');
const load = Module._load;
Module._load = function (request, ...rest) {
  const module = load.call(this, request, ...rest);
  if (request === 'backend/dist/bootstrap/local-ui.js') {
    Module._load = load;
    const { syntheticPeer } = require('../../backend/test/local-ui/synthetic-peer.cjs');
    const create = module.createLocalUiApplication;
    module.createLocalUiApplication = (config, options) => create(config, {
      ...options,
      syntheticSharing(connect) {
        const client = syntheticPeer(connect());
        process.on('message', async call => {
          const sdk = await client;
          const reply = call === 'list' ? await sdk.listTools() : await sdk.callTool(call);
          process.send(reply);
        });
        process.channel.unref();
      },
    });
  }
  return module;
};
