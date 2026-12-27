import test from 'node:test';
import assert from 'node:assert/strict';
import {browserFixture} from './browser-fixture.mjs';
import {demoClientsFixture, demoConnectionsFixture, openDemo} from './demo-browser-fixture.mjs';

test('demo sidebar clears the Activity client filter and Back restores it', {timeout:60000},async t=>{
 const f=await browserFixture(t);f.page.setDefaultTimeout(10000);await openDemo(f);
 const clients=JSON.parse(f.cli('local-mcp.js','list').stdout).result,id=clients[0].id;
 await f.page.goto(f.ready.origin+'/dashboard/history#mcp-client='+id);const panel=f.page.getByRole('tabpanel',{name:'Assistant access',exact:true});
 await panel.getByRole('button',{name:'Remove client filter',exact:true}).waitFor();
 await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Activity',exact:true}).click();
 await f.page.waitForFunction(()=>location.hash==='');await panel.getByRole('button',{name:'Remove client filter',exact:true}).waitFor({state:'hidden'});
 await f.page.goBack();await panel.getByRole('button',{name:'Remove client filter',exact:true}).waitFor();assert.equal(new URL(f.page.url()).hash,'#mcp-client='+id);
});

test('demo session permission change links to Activity without requests, survives reload, and interleaves a real denied request', {timeout:60000},async t=>{
 const f=await demoClientsFixture(t);await openDemo(f);
 const id=f.b;
 // Use the dashboard to create a searchable record without putting a request
 // in the reader's timeline before the permission change.
 await f.graphql('mutation { createPreferenceDefinition(input:{slug:"travel.demo001.destination",description:"Synthetic destination",valueType:STRING,scope:GLOBAL,isSensitive:false}) { id } }');
 await f.graphql('mutation { setPreference(input:{slug:"travel.demo001.destination",value:"Lisbon"}) { id } }');
 const {connect}=await import('../../backend/scripts/demo/mcp-import.mjs');
 const peer=await connect(Number(new URL(f.ready.mcpOrigin).port),f.readerToken);
 t.after(()=>peer.close());
 await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Connections',exact:true}).click();
 await f.page.getByRole('button',{name:'Edit permissions '+id,exact:true}).click();const editor=f.page.getByRole('region',{name:'Edit permissions',exact:true});
 await editor.getByLabel('Maximum value access').selectOption('Blocked');await editor.getByRole('button',{name:'Preview resulting access',exact:true}).click();await editor.getByRole('region',{name:'Resulting access preview'}).waitFor();
 await editor.getByRole('button',{name:'Save permissions',exact:true}).click();const link=editor.getByRole('link',{name:'View change in Activity',exact:true});await link.waitFor();const href=await link.getAttribute('href');assert.match(href,new RegExp('#mcp-client='+id+'&change=[a-f0-9]{32}$'));
 await link.click();const panel=f.page.getByRole('tabpanel',{name:'Assistant access',exact:true});const row=panel.locator('[data-permission-change]');await row.waitFor();assert.equal(await row.count(),1);assert.equal(await row.getAttribute('open'),'');assert.match(await row.innerText(),/to Blocked \(was Read\)/);
 assert.equal(await panel.locator('.demo-history-row').count(),0,'permission changes appear even before any assistant request');
 await f.page.reload();await row.waitFor();assert.equal(await row.count(),1);
 const denied=await peer.callTool({name:'searchPreferences',arguments:{query:'travel.demo001.'}});assert.equal(denied.isError,true);
 await panel.getByRole('button',{name:'Refresh activity',exact:true}).click();await panel.locator('.demo-history-meta').filter({hasText:'Denied'}).waitFor();
 const deniedRow=panel.locator('.demo-history-row').filter({hasText:'Denied'});
 assert.equal(await deniedRow.locator('[title="local:'+id+'"]').count(),1);
 assert.match(await deniedRow.innerText(),/attempted to search context/);
 assert.equal(await row.count(),1);const order=await panel.locator('[data-permission-change], .demo-history-row').evaluateAll(nodes=>nodes.map(n=>n.hasAttribute('data-permission-change')?'change':'request'));assert.deepEqual(order,['request','change']);
 await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Activity',exact:true}).click();await f.page.waitForFunction(()=>location.hash==='');await f.page.goBack();await row.waitFor();assert.equal(new URL(f.page.url()).hash,href.slice(href.indexOf('#')));
 if(process.env.ACTIVITY_DEMO_SCREENSHOT)await f.page.screenshot({path:process.env.ACTIVITY_DEMO_SCREENSHOT,fullPage:true});
 await f.page.getByText('History maintenance',{exact:true}).click();f.page.once('dialog',dialog=>dialog.accept());await f.page.getByRole('button',{name:'Clear session permission changes',exact:true}).click();await f.page.getByText('Session permission changes cleared. New changes may appear.',{exact:true}).waitFor();
 await row.waitFor({state:'hidden'});await panel.getByText('This permission change is no longer available in this app session.',{exact:true}).waitFor();assert.equal(await panel.locator('.demo-history-meta').filter({hasText:'Denied'}).count(),1);
});

test('demo session permission rows respect client and request filters and remain after a lost Save response', {timeout:60000},async t=>{
 const f=await demoClientsFixture(t);await openDemo(f);
 const id=f.b;
 await f.page.route('**/api/local/mcp/save',async route=>{await route.fetch();await route.abort();});
 await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Connections',exact:true}).click();await f.page.getByRole('button',{name:'Edit permissions '+id,exact:true}).click();const editor=f.page.getByRole('region',{name:'Edit permissions',exact:true});
 await editor.getByLabel('Maximum value access').selectOption('Blocked');await editor.getByRole('button',{name:'Preview resulting access',exact:true}).click();await editor.getByRole('region',{name:'Resulting access preview'}).waitFor();await editor.getByRole('button',{name:'Save permissions',exact:true}).click();await editor.getByText('Save not confirmed',{exact:true}).waitFor();assert.equal(await editor.getByRole('link',{name:'View change in Activity',exact:true}).count(),0);
 await f.page.goto(f.ready.origin+'/dashboard/history#mcp-client='+id);const panel=f.page.getByRole('tabpanel',{name:'Assistant access',exact:true});const row=panel.locator('[data-permission-change]');await row.waitFor();
 await panel.getByText('Filter activity',{exact:true}).click();await panel.getByLabel('Operation',{exact:true}).fill('searchPreferences');await panel.getByRole('button',{name:'Apply',exact:true}).click();await row.waitFor({state:'hidden'});await panel.getByText('Permission changes are hidden while request-specific filters are active.',{exact:true}).waitFor();
 await f.page.goto(f.ready.origin+'/dashboard/history#mcp-client='+f.a);await panel.getByText('No assistant activity matches these filters.',{exact:true}).waitFor();assert.equal(await row.count(),0);
 await f.page.goto(f.ready.origin+'/dashboard/history#mcp-client='+id);await row.waitFor();assert.equal(await row.count(),1);
});

// Advance through a full three-second Activity interval. Install the clock
// before navigation so the app schedules its first poll on the test clock.
async function advanceActivityPoll(page) {
 await page.clock.runFor(3400);
 // Let requests dispatched by timer callbacks reach the browser listeners.
 await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
}

test('demo Activity updates live and pauses while filter drafts or details are open', {timeout:60000},async t=>{
 const f=await demoConnectionsFixture(t,{demoSample:'readable-work',controlPolling:true}),{connect,call}=await import('../../backend/scripts/demo/mcp-import.mjs');
 const peer=await connect(Number(new URL(f.ready.mcpOrigin).port),f.root+'/demo/exports/agent-a.token');t.after(()=>peer.close());
 const historyResponse=response=>response.url().endsWith('/graphql')&&response.request().postDataJSON().query.includes('McpAccessHistoryForTab');
 const initial=f.page.waitForResponse(historyResponse);
 await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Activity',exact:true}).click();
 const initialItems=(await (await initial).json()).data.mcpAccessHistory.items;
 assert.equal(initialItems.some(item=>item.clientKey==='local:'+f.a&&item.operationName==='searchPreferences'),false);
 const row=f.page.getByRole('button').filter({hasText:'searched context'}).filter({has:f.page.locator('[title="local:'+f.a+'"]')});
 assert.equal(await row.count(),0);
 await f.page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(button=>button.textContent==='Refresh activity'&&!button.disabled));
 await call(peer,'searchPreferences',{query:'work.demo001.'});
 const updated=f.page.waitForResponse(async response=>historyResponse(response)&&(await response.json()).data.mcpAccessHistory.items.some(item=>item.clientKey==='local:'+f.a&&item.operationName==='searchPreferences'&&!initialItems.some(previous=>previous.id===item.id)));
 await advanceActivityPoll(f.page);
 const polled=await updated;
 assert.equal(polled.status(),200);await row.waitFor();
 await row.click();let polls=0;f.page.on('request',req=>{if(req.url().endsWith('/graphql')&&req.postDataJSON()?.query.includes('McpAccessHistoryForTab'))polls++;});
 await advanceActivityPoll(f.page);assert.equal(polls,0);assert.equal(await row.getAttribute('aria-expanded'),'true');await row.click();
 const activity=f.page.getByRole('tabpanel',{name:'Assistant access'});await activity.getByText('Filter activity',{exact:true}).click();await activity.getByLabel('Operation',{exact:true}).fill('unfinished');await advanceActivityPoll(f.page);assert.equal(polls,0);assert.equal(await activity.getByLabel('Operation',{exact:true}).inputValue(),'unfinished');
});

test('Activity polling preserves paginated browsing even with short pages', {timeout:60000},async t=>{
 const f=await demoConnectionsFixture(t,{controlPolling:true});let requests=0;
 const event=(n,operationName)=>({id:`poll-test-${n}`,clientKey:`local:${f.a}`,occurredAt:'2026-11-22T18:00:00Z',surface:'TOOLS_CALL',operationName,outcome:'SUCCESS',correlationId:null,latencyMs:1,requestMetadata:{},responseMetadata:{activeCount:1},errorMetadata:null});
 await f.page.route('**/graphql',route=>{const body=route.request().postDataJSON();if(!body.query.includes('McpAccessHistoryForTab'))return route.continue();requests++;return route.fulfill({json:{data:{mcpAccessHistory:body.variables.input.after?{items:[event(3,'listPreferenceSlugs')],hasNextPage:false,nextCursor:null}:{items:[event(1,'searchPreferences'),event(2,'searchPreferences')],hasNextPage:true,nextCursor:'next'}}}});});
 await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Activity',exact:true}).click();const loadMore=f.page.getByRole('button',{name:'Load more',exact:true});
 await loadMore.waitFor();
 const activePoll=f.page.waitForResponse(response=>response.url().endsWith('/graphql')&&response.request().postDataJSON()?.query.includes('McpAccessHistoryForTab'));
 await advanceActivityPoll(f.page);await activePoll;
 await loadMore.click();await f.page.getByRole('button').filter({hasText:'listed available context fields'}).waitFor();
 const before=requests;await advanceActivityPoll(f.page);assert.equal(requests,before);assert.equal(await f.page.locator('.demo-history-row').count(),3);
});

test('an in-flight Activity poll cannot replace details opened while it was waiting', {timeout:60000},async t=>{
 const f=await demoConnectionsFixture(t,{controlPolling:true});let holdPoll=false,release,seen,done;
 const hold=new Promise(resolve=>release=resolve),waiting=new Promise(resolve=>seen=resolve),settled=new Promise(resolve=>done=resolve);t.after(()=>release?.());
 const event=id=>({id,clientKey:`local:${f.a}`,occurredAt:'2026-11-22T18:00:00Z',surface:'TOOLS_CALL',operationName:id==='original'?'searchPreferences':'listPreferenceSlugs',outcome:'SUCCESS',correlationId:null,latencyMs:1,requestMetadata:{},responseMetadata:{activeCount:1},errorMetadata:null});
 await f.page.route('**/graphql',async route=>{if(!route.request().postDataJSON().query.includes('McpAccessHistoryForTab'))return route.continue();const held=holdPoll;if(held){seen();await hold;}try{await route.fulfill({json:{data:{mcpAccessHistory:{items:[event(held?'replacement':'original')],hasNextPage:false,nextCursor:null}}}});}catch{}finally{if(held)done();}});
 await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Activity',exact:true}).click();const row=f.page.getByRole('button').filter({hasText:'searched context'});await row.waitFor();holdPoll=true;await advanceActivityPoll(f.page);await waiting;
 await row.click();assert.equal(await row.getAttribute('aria-expanded'),'true');release();await settled;await f.page.waitForTimeout(300);
 assert.equal(await row.getAttribute('aria-expanded'),'true');assert.equal(await f.page.getByRole('button').filter({hasText:'listed available context fields'}).count(),0);
});

async function permissionActivityFixture(t, options) {
 const f=await demoClientsFixture(t,options),id=f.b;await openDemo(f);
 await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Connections',exact:true}).click();
 await f.page.getByRole('button',{name:'Edit permissions '+id,exact:true}).click();const editor=f.page.getByRole('region',{name:'Edit permissions',exact:true});
 await editor.getByLabel('Maximum value access').selectOption('Blocked');await editor.getByRole('button',{name:'Preview resulting access',exact:true}).click();await editor.getByRole('region',{name:'Resulting access preview'}).waitFor();await editor.getByRole('button',{name:'Save permissions',exact:true}).click();
 const link=editor.getByRole('link',{name:'View change in Activity',exact:true});await link.waitFor();const href=await link.getAttribute('href'),eventId=href.split('&change=')[1];
 return {...f,id,otherId:f.a,href,eventId,link,panel:f.page.getByRole('tabpanel',{name:'Assistant access',exact:true})};
}
function deferredActivityReply(t) {
 let release,seen;const hold=new Promise(resolve=>release=resolve),waiting=new Promise(resolve=>seen=resolve);t.after(()=>release());return{hold,waiting,release,seen};
}

test('activity reveal waits for both streams, marks unloaded gaps, and preserves collapse on focus', {timeout:60000},async t=>{
 const f=await permissionActivityFixture(t),gate=deferredActivityReply(t),changes=deferredActivityReply(t),now=Date.now();let historyReads=0,permissionReads=0,failChanges=false,failRequests=false;
 const request=(n,time)=>({id:'synthetic-request-'+n,occurredAt:new Date(time).toISOString(),clientKey:'local:'+f.id,surface:'TOOLS_CALL',operationName:n===0?'listPreferenceSlugs':'searchPreferences',outcome:'SUCCESS',correlationId:'synthetic',latencyMs:1,requestMetadata:null,responseMetadata:null,errorMetadata:null});
 await f.page.route('**/api/local/mcp/changes',async route=>{permissionReads++;if(failChanges)return route.fulfill({status:503,json:{}});const response=await route.fetch(),body=await response.json();body.items[0].occurredAt=new Date(now-86400000).toISOString();body.items.push({...body.items[0],id:'f'.repeat(32),changes:[...body.items[0].changes,{kind:'sensitive',before:'Allowed',after:'Blocked'}],occurredAt:new Date(now-90000000).toISOString()});await route.fulfill({response,json:body});changes.seen();});
 await f.page.route('**/graphql',async route=>{
  const body=route.request().postDataJSON();if(!body.query.includes('McpAccessHistoryForTab'))return route.continue();historyReads++;if(failRequests)return route.fulfill({json:{errors:[{message:'Synthetic request read failed'}]}});gate.seen();await gate.hold;
  const more=!!body.variables.input.after;await route.fulfill({json:{data:{mcpAccessHistory:{hasNextPage:!more,nextCursor:more?null:'older',items:more?[request(20,now-100000000)]:Array.from({length:20},(_,i)=>request(i,now-i*1000))}}}}).catch(()=>{});
 });
 await f.page.evaluate(()=>{window.activityReveals=[];const original=HTMLElement.prototype.scrollIntoView;HTMLElement.prototype.scrollIntoView=function(...args){if(this.dataset.permissionChange)window.activityReveals.push(this.dataset.permissionChange);return original.apply(this,args);};});
 await f.link.click();await gate.waiting;await changes.waiting;await f.page.waitForTimeout(100);
 assert.equal(await f.panel.locator('[data-permission-change]').count(),0,'do not reveal a partial timeline');assert.equal(historyReads,1);assert.equal(permissionReads,1,'mount should not start a cancelled duplicate read');
 await f.page.getByRole('tab',{name:'Context changes',exact:true}).click();gate.release();await f.page.waitForTimeout(100);assert.deepEqual(await f.page.evaluate(()=>window.activityReveals),[],'hidden tab must not consume the reveal');
 await f.page.getByRole('tab',{name:'Assistant access',exact:true}).click();const row=f.panel.locator('[data-permission-change="'+f.eventId+'"]');await row.waitFor();await row.getByText('Older than the loaded requests; Load more to see what came between.',{exact:true}).waitFor();
 assert.equal(await f.panel.locator('[data-permission-change]').count(),1,'unlinked older changes wait for Load more');assert.equal(await row.locator('table').count(),0);assert.match(await row.locator('summary').innerText(),/to Blocked \(was Read\)/);assert.equal(await f.panel.getByText('Up to 50 recent dashboard permission changes',{exact:false}).isVisible(),false);
 await f.page.waitForFunction(id=>document.activeElement?.getAttribute('data-permission-change')===id,f.eventId);
 await f.panel.getByText('listed available context fields',{exact:false}).waitFor();
 const box=await row.boundingBox();assert.ok(box.y>=0&&box.y+box.height<=f.page.viewportSize().height+1,'linked change is in view after request insertion');
 assert.match(await row.locator('summary > .text-xs [title]').textContent(),/yesterday|day ago/);assert.match(await row.locator('summary > .text-xs [title]').getAttribute('title'),/\d{4}/);
 await row.locator('summary').click();await f.page.waitForFunction(id=>!document.querySelector('[data-permission-change="'+id+'"]').open,f.eventId);
 const previous=historyReads,previousRow=await row.elementHandle();const refreshed=f.page.waitForResponse(response=>response.url().endsWith('/graphql')&&response.request().postDataJSON().query.includes('McpAccessHistoryForTab'));
 await f.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await previousRow.waitForElementState('hidden');await refreshed;await row.waitFor();assert.ok(historyReads>previous);assert.equal(await row.getAttribute('open'),null,JSON.stringify(await f.page.evaluate(()=>({reveals:window.activityReveals,hash:location.hash}))));assert.deepEqual(await f.page.evaluate(()=>window.activityReveals),[f.eventId]);
 await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Activity',exact:true}).click();await f.page.waitForFunction(()=>location.hash==='');await row.waitFor({state:'hidden'});await f.page.goBack();await row.waitFor();await f.page.waitForFunction(id=>document.activeElement?.getAttribute('data-permission-change')===id,f.eventId);assert.equal(await row.getAttribute('open'),'');assert.deepEqual(await f.page.evaluate(()=>window.activityReveals),[f.eventId,f.eventId]);
 await row.locator('summary').press('Enter');assert.equal(await row.getAttribute('open'),null);await row.locator('summary').press('Enter');assert.equal(await row.getAttribute('open'),'');
 await f.panel.getByRole('button',{name:'Load more',exact:true}).click();await f.panel.locator('[data-permission-change="'+ 'f'.repeat(32)+'"]').waitFor();assert.equal(await f.panel.getByText('Older than the loaded requests; Load more to see what came between.',{exact:true}).count(),0);
 const multiple=f.panel.locator('[data-permission-change="'+ 'f'.repeat(32)+'"]');await multiple.locator('summary').click();assert.equal(await multiple.locator('tbody tr').count(),2);assert.deepEqual(await f.panel.locator('[data-permission-change]').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).borderLeftColor)),['rgb(139, 92, 246)','rgb(139, 92, 246)']);
 failChanges=true;await f.panel.getByRole('button',{name:'Refresh activity',exact:true}).click();await f.panel.getByText('Session permission changes could not load.',{exact:false}).waitFor();assert.equal(await f.panel.locator('.demo-history-row').count(),20);assert.equal(await row.count(),0);assert.ok(permissionReads>=4);
 await f.panel.locator('.demo-history-row').first().click();
 failChanges=false;failRequests=true;await f.panel.getByRole('button',{name:'Refresh activity',exact:true}).click();await f.panel.getByText('Synthetic request read failed',{exact:true}).waitFor();await row.waitFor();assert.equal(await f.panel.locator('.demo-history-row').count(),20);assert.equal(await f.panel.locator('.demo-history-row').first().locator('..').getAttribute('aria-expanded'),'true');await f.panel.getByText('Previously loaded requests are shown.',{exact:true}).waitFor();
 await f.panel.getByText('Filter activity',{exact:true}).click();await f.panel.getByLabel('Operation',{exact:true}).fill('different-scope');await f.panel.getByRole('button',{name:'Apply',exact:true}).click();await f.panel.getByText('Synthetic request read failed',{exact:true}).waitFor();assert.equal(await f.panel.locator('.demo-history-row').count(),0);assert.equal(await f.panel.getByText('No assistant activity matches these filters.',{exact:true}).count(),0);
});

for(const action of ['clear','client','lock'])test('delayed session activity cannot return after '+action,{timeout:60000},async t=>{
 const f=await permissionActivityFixture(t),gate=deferredActivityReply(t);await f.link.click();await f.panel.locator('[data-permission-change]').waitFor();let held=false,heldRequest,cancelled=false,reads=0;
 f.page.on('requestfailed',request=>{if(request===heldRequest)cancelled=true;});
 await f.page.route('**/api/local/mcp/changes',async route=>{reads++;const response=await route.fetch();if(!held){held=true;heldRequest=route.request();gate.seen();await gate.hold;}await route.fulfill({response}).catch(()=>{});});
 await f.panel.getByRole('button',{name:'Refresh activity',exact:true}).click();await gate.waiting;await f.page.waitForTimeout(100);assert.equal(cancelled,false,'the held explicit refresh must still be live before invalidation');assert.equal(reads,1);
 if(action==='clear'){
  await f.page.getByText('History maintenance',{exact:true}).click();f.page.once('dialog',dialog=>dialog.accept());await f.page.getByRole('button',{name:'Clear session permission changes',exact:true}).click();await f.page.getByText('Session permission changes cleared.',{exact:false}).waitFor();
 }else if(action==='client'){
  await f.page.evaluate(id=>{location.hash='mcp-client='+id;},f.otherId);await f.panel.getByText('No assistant activity matches these filters.',{exact:true}).waitFor();
 }else{
  await f.page.getByRole('button',{name:'Lock dashboard',exact:true}).click();await f.page.getByLabel('Unlock token').waitFor();
 }
 gate.release();await f.page.waitForTimeout(150);assert.equal(await f.page.locator('[data-permission-change]').count(),0);
});

test('activity clear distinguishes stored history and refreshes after an uncertain session clear', {timeout:60000},async t=>{
 const f=await permissionActivityFixture(t),gate=deferredActivityReply(t);await f.link.click();const row=f.panel.locator('[data-permission-change]');await row.waitFor();
 await f.page.route('**/graphql',async route=>{if(!route.request().postDataJSON().query.includes('mutation ClearHistory'))return route.continue();const response=await route.fetch();gate.seen();await gate.hold;await route.fulfill({response});});
 await f.page.getByText('History maintenance',{exact:true}).click();await f.page.getByRole('button',{name:'Clear stored history',exact:true}).click();await f.page.getByLabel('Type CLEAR HISTORY to confirm').fill('CLEAR HISTORY');await f.page.getByRole('button',{name:'Clear history permanently',exact:true}).click();await gate.waiting;
 assert.equal(await f.panel.getByRole('button',{name:'Refresh activity',exact:true}).isDisabled(),true);gate.release();await f.page.getByText('Stored history cleared; session permission changes remain.',{exact:false}).waitFor();await row.waitFor();
 let clears=0;await f.page.route('**/api/local/mcp/changes/clear',async route=>{clears++;await route.fetch();await route.abort();});
 f.page.once('dialog',dialog=>dialog.accept());await f.page.getByRole('button',{name:'Clear session permission changes',exact:true}).click();await f.page.getByText('Session clear was not confirmed.',{exact:false}).waitFor();await row.waitFor({state:'hidden'});await f.panel.getByText('This permission change is no longer available in this app session.',{exact:true}).waitFor();assert.equal(clears,1);
});

test('demo permission focus refresh coalesces old reads, preserves drafts and cannot race Save', {timeout:60000},async t=>{
 const f=await demoClientsFixture(t),id=f.b;await openDemo(f);
 await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Connections',exact:true}).click();await f.page.getByRole('button',{name:'Edit permissions '+id,exact:true}).click();const editor=f.page.getByRole('region',{name:'Edit permissions',exact:true});
 await editor.getByLabel('Maximum value access').selectOption('Blocked');let reads=0,saves=0;const readGate=deferredActivityReply(t),trailingGate=deferredActivityReply(t),previewGate=deferredActivityReply(t),saveGate=deferredActivityReply(t);
 await f.page.route('**/api/local/mcp/inspect',async route=>{reads++;const response=await route.fetch();if(reads===1){readGate.seen();await readGate.hold;}if(reads===2){trailingGate.seen();await trailingGate.hold;}await route.fulfill({response}).catch(()=>{});});
 await f.page.route('**/api/local/mcp/preview',async route=>{const response=await route.fetch();previewGate.seen();await previewGate.hold;await route.fulfill({response}).catch(()=>{});});
 await editor.getByRole('button',{name:'Preview resulting access',exact:true}).click();await previewGate.waiting;
 await f.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await readGate.waiting;previewGate.release();
 assert.equal(await editor.getByRole('button',{name:'Preview resulting access',exact:true}).isDisabled(),true,'cancelled preview must not finish the newer read');
 await f.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await editor.getByRole('button',{name:'Preview resulting access',exact:true}).waitFor({state:'visible'});
 assert.equal(reads,1);readGate.release();await trailingGate.waiting;assert.equal(await editor.getByRole('button',{name:'Preview resulting access',exact:true}).isDisabled(),true);trailingGate.release();await f.page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Preview resulting access')?.disabled);assert.equal(reads,2);
 assert.equal(await editor.getByLabel('Maximum value access').inputValue(),'Blocked');assert.equal(await editor.getByRole('region',{name:'Resulting access preview'}).count(),0);
 await editor.getByRole('button',{name:'Preview resulting access',exact:true}).click();await editor.getByRole('region',{name:'Resulting access preview'}).waitFor();
 await f.page.route('**/api/local/mcp/save',async route=>{saves++;const response=await route.fetch();saveGate.seen();await saveGate.hold;await route.fulfill({response});});
 await editor.getByRole('button',{name:'Save permissions',exact:true}).click();await saveGate.waiting;const readsBefore=reads;
 await f.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await f.page.waitForTimeout(100);assert.equal(reads,readsBefore,'focus must not inspect across a pending Save');saveGate.release();
 await editor.getByText('Permissions saved',{exact:true}).waitFor();await editor.getByText('Saved. Applies to new requests.',{exact:true}).waitFor();assert.equal(saves,1);
 await editor.getByRole('link',{name:'View change in Activity',exact:true}).waitFor();
 await f.page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Read current permissions')?.disabled);
 await f.page.unrouteAll({behavior:'wait'});
});


test('live Activity pauses for permission details and aborts a poll when they reopen', {timeout:60000},async t=>{
 const f=await permissionActivityFixture(t,{controlPolling:true});await f.link.click();const row=f.panel.locator('[data-permission-change="'+f.eventId+'"]');await row.waitFor();
 let polls=0;const gate=deferredActivityReply(t);let settled;const done=new Promise(resolve=>settled=resolve);
 await f.page.route('**/api/local/mcp/changes',async route=>{polls++;const response=await route.fetch(),body=await response.json();gate.seen();await gate.hold;try{await route.fulfill({response,json:{...body,items:[]}});}catch{}finally{settled();}});
 await advanceActivityPoll(f.page);assert.equal(polls,0,'linked open permission details pause polling');
 await row.locator('summary').click();await advanceActivityPoll(f.page);await gate.waiting;await row.locator('summary').click();assert.equal(await row.getAttribute('open'),'');gate.release();await done;
 await advanceActivityPoll(f.page);assert.equal(polls,1);assert.equal(await row.getAttribute('open'),'','in-flight reply must not remove reopened details');
});

async function exchangeBrowserFixture(t) {
 const f=await browserFixture(t,{demo:true,healthDemo:true});f.page.setDefaultTimeout(10000);
 const {connect}=await import('../../backend/scripts/demo/mcp-import.mjs');
 const peer=await connect(Number(new URL(f.ready.mcpOrigin).port),f.root+'/demo/exports/agent-b.token');t.after(()=>peer.close());
 const args={query:'home.demo001.'};const wire=await peer.callTool({name:'searchPreferences',arguments:args});
 await openDemo(f);await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Activity',exact:true}).click();
 const panel=f.page.getByRole('tabpanel',{name:'Assistant access',exact:true});
 const latest=()=>panel.getByRole('button').filter({has: f.page.locator('.demo-history-row')}).first();
 await latest().waitFor();return {...f,peer,args,wire,panel,latest};
}

test('demo exchange panels show actual JSON, copy both sides, stack on narrow screens and show errors', {timeout:90000},async t=>{
 const f=await exchangeBrowserFixture(t);await f.latest().click();
 const request=f.panel.getByLabel('Request JSON',{exact:true}),response=f.panel.getByLabel('Response JSON',{exact:true});await response.waitFor();
 const sent=JSON.parse(await request.innerText()),received=JSON.parse(await response.innerText());
 assert.equal(sent.method,'tools/call');assert.deepEqual(sent.params,{name:'searchPreferences',arguments:f.args});assert.deepEqual(received.result,f.wire);
 await f.context.grantPermissions(['clipboard-read','clipboard-write']);
 for(const label of ['Request','Response']){
  const pane=f.panel.getByLabel(label+' JSON',{exact:true});await f.panel.getByRole('button',{name:'Copy '+label.toLowerCase(),exact:true}).click();
  await f.panel.getByText(label+' copied',{exact:true}).waitFor();assert.equal(await f.page.evaluate(()=>navigator.clipboard.readText()),await pane.innerText());
 }
 await f.page.setViewportSize({width:1440,height:1000});const wide=await Promise.all([request.boundingBox(),response.boundingBox()]);assert.ok(wide[1].x>wide[0].x);
 await f.page.setViewportSize({width:600,height:1000});const narrow=await Promise.all([request.boundingBox(),response.boundingBox()]);assert.equal(narrow[0].x,narrow[1].x);assert.ok(narrow[1].y>narrow[0].y);
 await f.latest().click();assert.equal(await response.count(),0);
 const denied=await f.peer.callTool({name:'mutatePreferences',arguments:{operation:'SET_PREFERENCE',preference:{slug:'health.demo001.denied',value:'"synthetic"'}}});assert.equal(denied.isError,true);
 await f.panel.getByRole('button',{name:'Refresh activity',exact:true}).click();await f.panel.getByText(/attempted to request a memory change/).waitFor();await f.latest().click();await response.waitFor();assert.deepEqual(JSON.parse(await response.innerText()).result,denied);
 for(const reason of ['too-large','not-captured']){
  await f.latest().click();await f.page.route('**/api/local/mcp/exchange',route=>route.fulfill({json:{available:false,reason}}));await f.latest().click();
  await f.panel.getByText(reason==='too-large'?'This call exceeded the 1 MiB capture limit. Its full bodies were not retained.':'Full call bodies are unavailable. Only recent calls from this demo app session are retained. Make a new call, then open its details.',{exact:true}).waitFor();assert.equal(await response.count(),0);
  await f.page.unroute('**/api/local/mcp/exchange');
 }
});

for(const action of ['collapse','clear','lock'])test('delayed demo exchange cannot reappear after '+action,{timeout:90000},async t=>{
 const f=await exchangeBrowserFixture(t),gate=deferredActivityReply(t);let finished;const settled=new Promise(resolve=>finished=resolve);
 await f.page.route('**/api/local/mcp/exchange',async route=>{try{const response=await route.fetch();gate.seen();await gate.hold;await route.fulfill({response});}catch{}finally{finished();}});
 await f.latest().click();await gate.waiting;
 if(action==='collapse')await f.latest().click();
 if(action==='lock'){await f.page.getByRole('button',{name:'Lock dashboard',exact:true}).click();await f.page.getByLabel('Unlock token').waitFor();}
 if(action==='clear'){
  await f.page.getByText('History maintenance',{exact:true}).click();await f.page.getByRole('button',{name:'Clear stored history',exact:true}).click();
  await f.page.getByLabel('Type CLEAR HISTORY to confirm').fill('CLEAR HISTORY');await f.page.getByRole('button',{name:'Clear history permanently',exact:true}).click();
  await f.page.getByText('Stored history cleared; session permission changes remain.',{exact:false}).waitFor();
 }
 gate.release();await settled;await f.page.waitForTimeout(100);assert.equal(await f.page.getByLabel('Response JSON',{exact:true}).count(),0);
});
