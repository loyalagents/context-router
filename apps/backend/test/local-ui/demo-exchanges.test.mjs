import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { DemoMcpExchanges } = require('../../dist/mcp/local/demo-mcp-exchanges.js');
const clientKey = 'local:' + 'a'.repeat(22);
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const request = JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'searchPreferences',arguments:{query:'health'}}});
const response = JSON.stringify({jsonrpc:'2.0',id:1,result:{content:[],structuredContent:{value:'synthetic private value'}}});
test('demo exchanges retain exact immutable bodies, matching clients and existing history only', async () => {
  let exists = true; const lookups = [];
  const cache = new DemoMcpExchanges(async (client, correlation) => {lookups.push([client,correlation]); return exists;});
  cache.record(clientKey,id(1),request,response);
  assert.deepEqual(await cache.read(clientKey,id(1)), {available:true,request,response});
  assert.equal((await cache.read('local:'+'b'.repeat(22),id(1))).available,false);
  assert.deepEqual(lookups,[[clientKey,id(1)]]);
  exists=false; assert.equal((await cache.read(clientKey,id(1))).available,false);
  exists=true; assert.equal((await cache.read(clientKey,id(1))).available,false, 'cleared history cannot resurrect cached bodies');
  assert.equal((await new DemoMcpExchanges(async()=>true).read(clientKey,id(1))).available,false);
});
test('demo exchange retention is bounded by UTF-8 bytes, pair size, total size and count', async () => {
  const cache = new DemoMcpExchanges(async()=>true);
  const megabyte = 1024*1024;
  cache.record(clientKey,id(1),'x','é'.repeat(megabyte/2));
  assert.deepEqual(await cache.read(clientKey,id(1)),{available:false,reason:'too-large'});
  for(let n=2;n<=10;n++) cache.record(clientKey,id(n),'x','x'.repeat(megabyte-1));
  assert.equal((await cache.read(clientKey,id(2))).available,false);
  assert.equal((await cache.read(clientKey,id(3))).available,true);
  assert.equal((await cache.read(clientKey,id(10))).available,true);
  for(let n=11;n<=61;n++) cache.record(clientKey,id(n),'{}','{}');
  assert.equal((await cache.read(clientKey,id(11))).available,false);
  assert.equal((await cache.read(clientKey,id(12))).available,true);
  assert.equal((await cache.read(clientKey,id(61))).available,true);
});
test('history lookup failures do not disclose cached bodies', async () => {
  const cache=new DemoMcpExchanges(async()=>{throw Error('history unavailable');});
  cache.record(clientKey,id(1),request,response);
  await assert.rejects(cache.read(clientKey,id(1)),/history unavailable/);
});
