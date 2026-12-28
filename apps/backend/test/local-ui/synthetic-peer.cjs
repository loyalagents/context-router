// Synthetic only. No stdio, network transport, reusable token or client setup.
const { randomUUID } = require('node:crypto');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
const { ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js');

const text = value => ({ content: [{ type: 'text', text: value }] });
const denied = () => ({ ...text('No access'), isError: true });
exports.syntheticPeer = async function syntheticPeer(peer, beforeSend = () => {}) {
  const client = new Client({ name: 'synthetic-host', version: '1' });
  const server = new Server({ name: 'temporary', version: '1' }, { capabilities: { tools: {} } });
  const [host, endpoint] = InMemoryTransport.createLinkedPair();
  const replies = new Map();
  server.onclose = () => { replies.clear(); peer.close(); };
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: ['request_access', 'read_preference'].map(name => ({
      name, inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }, { signal }) => {
    if (Object.keys(params.arguments ?? {}).length || params.task) {
      peer.deny();
      return denied();
    }
    if (params.name === 'request_access') {
      const code = peer.request();
      return code ? text(code) : denied();
    }
    if (params.name !== 'read_preference' || replies.size >= 32) {
      peer.deny();
      return denied();
    }
    // SDK result validation clones objects and yields. Use a private single-use
    // ticket scoped to this transport. Never correlate by a caller's RPC id.
    const key = 'pending-' + randomUUID();
    replies.set(key, peer.prepareRead());
    signal.addEventListener('abort', () => replies.delete(key), { once: true });
    return text(key);
  });
  const send = endpoint.send.bind(endpoint);
  endpoint.send = async (message, options) => {
    const key = message.result?.content?.[0]?.text;
    if (!key?.startsWith('pending-')) return send(message, options);
    const release = replies.get(key);
    replies.delete(key);
    beforeSend();
    let sent;
    // The linked in-memory SDK invokes its receiver synchronously on send.
    // Never substitute a queued transport without revisiting this boundary.
    if (release?.(value => { sent = send({ ...message, result: text(value) }, options); })) {
      return sent;
    }
    return send({ ...message, result: denied() }, options);
  };
  await server.connect(endpoint);
  await client.connect(host);
  return client;
};
