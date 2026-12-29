const net = require("node:net");

// Keep the issuer bound until the OS has chosen the callback port too.
// Release both probes before starting the real TLS listeners.
async function sourcePorts(createServer = net.createServer) {
  const probes = [];
  try {
    for (let i = 0; i < 2; i++) {
      const server = createServer(socket => socket.destroy());
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          server.off("error", reject);
          resolve();
        });
      });
      probes.push(server);
    }
    return probes.map(server => server.address().port);
  } finally {
    await Promise.all(probes.map(server => new Promise(resolve => server.close(resolve))));
  }
}

module.exports = { sourcePorts };
