import test from 'node:test';
import assert from 'node:assert/strict';
import {browserFixture} from './browser-fixture.mjs';
import {demoConnectionsFixture, openDemo} from './demo-browser-fixture.mjs';

async function allowSensitiveFixtureWrites(f, slug) {
 const {readFile}=await import('node:fs/promises');
 const {clients}=JSON.parse(await readFile(f.root+'/demo/generation.json','utf8'));
 // These UI-refresh tests need an explicit external writer for this field only.
 f.cli('local-mcp.js','permissions','--id',clients.agentA,'--capabilities','preferences:write,preferences:define','--targets',slug,'--allow-sensitive');
}

// DemoCliConnect schedules the next poll two seconds after a refresh completes.
function advanceLaunchPoll(page) {
  return page.clock.runFor(2050);
}

// These polls are serial. Wait for a fresh request and for the next cycle to
// start so an assertion about absent UI cannot run before the reply is handled.
async function completedDemoPoll(page, matches) {
 const nextRequest = async () => {
   const [request] = await Promise.all([page.waitForRequest(matches), advanceLaunchPoll(page)]);
   return request;
 };
 const request = await nextRequest();
 const response = await request.response();
 assert.equal(response?.status(), 200);
 const body = await response.json();
 await nextRequest();
 return body;
}

test('Claude launch is explicit, remembers in-flight state on reload, and reports only recent exact-client reads', {timeout:60000},async t=>{
 const f=await browserFixture(t,{demo:true,demoSample:'readable-work'});f.page.setDefaultTimeout(10000);await f.page.clock.install();
 const fs=await import('node:fs'),path=await import('node:path'),{createRequire}=await import('node:module');
 const require=createRequire(new URL('../../backend/package.json',import.meta.url));
 const {Client}=require('@modelcontextprotocol/sdk/client/index.js'),{StreamableHTTPClientTransport}=require('@modelcontextprotocol/sdk/client/streamableHttp.js');
 const receipt=JSON.parse(fs.readFileSync(path.join(f.root,'demo/generation.json'),'utf8'));const peers=[];t.after(async()=>{for(const peer of peers)await peer.close();});
 async function read(role){const peer=new Client({name:'synthetic-connect-test',version:'1'},{capabilities:{}});peers.push(peer);await peer.connect(new StreamableHTTPClientTransport(new URL(f.ready.mcpOrigin),{requestInit:{headers:{Authorization:'Bearer '+fs.readFileSync(path.join(f.root,`demo/exports/agent-${role}.token`),'utf8').trim()}}}));const result=await peer.callTool({name:'searchPreferences',arguments:{query:'work.demo001.'}});assert.ok(!result.isError,JSON.stringify(result));}
 await read('b');
 let state={available:true,clientId:receipt.clients.agentB,state:'idle',busy:false},opens=0;const requests=[];
 await f.page.route('**/api/local/demo/claude/status',route=>route.fulfill({json:state}));
 await f.page.route('**/api/local/demo/claude/open',route=>{opens++;requests.push(route.request().postDataJSON());state={...state,state:'checking',busy:true,request:'d'.repeat(32),startedAt:new Date().toISOString()};return route.fulfill({json:state});});
 async function clickLaunch(target) {
   const [response] = await Promise.all([
     f.page.waitForResponse(r => r.url() === f.ready.origin + '/api/local/demo/claude/open' && r.request().method() === 'POST'),
     target.click(),
   ]);
   assert.equal(response.status(), 200);
 }
 await openDemo(f);await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Connections',exact:true}).click();
 const button=f.page.getByRole('button',{name:'Open Claude Code',exact:true});await button.waitFor();await f.page.getByText('Choose a project once.',{exact:false}).waitFor();assert.equal(opens,0);
 await clickLaunch(button);
 assert.equal(opens,1);assert.deepEqual(requests,[{chooseProject:false}]);assert.equal(await button.isDisabled(),true);
 state={...state,state:'terminal-opened'};
 await advanceLaunchPoll(f.page);
 await f.page.getByText('Terminal opened.',{exact:false}).waitFor();assert.equal(await f.page.getByText(/^Context read at /).count(),0);
 await f.page.reload();await f.page.getByText('Terminal opened.',{exact:false}).waitFor();assert.equal(opens,1);
 await read('a');
 const polled = await completedDemoPoll(f.page, request => {
   if (request.url() !== f.ready.origin + '/graphql' || request.method() !== 'POST') return false;
   const {query, variables} = request.postDataJSON();
   return query.includes('DemoClaudeRead') && variables.input.clientKey === 'local:' + receipt.clients.agentB &&
     variables.input.occurredFrom === state.startedAt;
 });
 assert.deepEqual(polled.data.mcpAccessHistory.items, []);
 assert.equal(await f.page.getByText(/^Context read at /).count(),0);
 await read('b');const history=(await f.graphql('query($input:McpAccessHistoryInput!){mcpAccessHistory(input:$input){items{clientKey occurredAt outcome operationName responseMetadata}}}',{input:{first:20,clientKey:`local:${receipt.clients.agentB}`}})).mcpAccessHistory.items;assert.ok(history.some(item=>item.operationName==='searchPreferences'&&item.responseMetadata?.activeCount>0),JSON.stringify(history));
 await advanceLaunchPoll(f.page);
 await f.page.getByText(/^Context read at /).waitFor();
 const activity=f.page.getByRole('region',{name:'Connect Claude Code'}).getByRole('link',{name:'View activity'});assert.ok((await activity.getAttribute('href')).endsWith('#mcp-client='+receipt.clients.agentB));
 state={...state,state:'starting',busy:false};
 await advanceLaunchPoll(f.page);
 await f.page.getByText('Your latest chat is opening', {exact:false}).waitFor();assert.equal(await button.isDisabled(),false);
 await clickLaunch(button);
 assert.equal(opens,2);assert.deepEqual(requests[1],{chooseProject:false});assert.equal(await button.isDisabled(),true);
 state={...state,state:'exited',busy:false};
 await advanceLaunchPoll(f.page);
 await f.page.getByText('Your latest chat has closed.',{exact:false}).waitFor();
 await clickLaunch(f.page.getByRole('button',{name:'Change project',exact:true}));
 assert.equal(opens,3);assert.deepEqual(requests[2],{chooseProject:true});
});

// Full launch/reload/read behavior is covered above through the shared component.
// This compact matrix keeps the vendor-specific browser wiring explicit.
test('both assistant tabs launch only their selected client and link its exact activity', {timeout:60000},async t=>{
 const f=await demoConnectionsFixture(t,{nextManual:'prepared'}),opens=[],statuses=[];
 for(const [client,id] of [['claude',f.b],['codex',f.a]]){
  await f.page.route(`**/api/local/demo/${client}/status`,route=>{statuses.push(client);return route.fulfill({json:{available:true,clientId:id,state:'idle',busy:false}});});
  await f.page.route(`**/api/local/demo/${client}/open`,route=>{opens.push({client,method:route.request().method(),body:route.request().postDataJSON()});return route.fulfill({json:{available:true,clientId:id,state:'starting',busy:false}});});
 }
 await f.page.reload();
 for(const [client,name,id] of [['claude','Claude Code',f.b],['codex','Codex',f.a]]){
  await f.page.getByRole('tab',{name,exact:true}).click();
  const section=f.page.getByRole('region',{name:'Connect '+name,exact:true});
  const opened=f.page.waitForResponse(response=>response.url().endsWith(`/api/local/demo/${client}/open`));
  await section.getByRole('button',{name:'Open '+name,exact:true}).click();await opened;
  await section.getByText('Your latest chat is opening',{exact:false}).waitFor();
  assert.ok(statuses.includes(client));
  assert.equal(await section.getByRole('link',{name:'View activity',exact:true}).getAttribute('href'),'/dashboard/history#mcp-client='+id);
  const changed=f.page.waitForResponse(response=>response.url().endsWith(`/api/local/demo/${client}/open`)&&response.request().postDataJSON().chooseProject===true);
  await section.getByRole('button',{name:'Change project',exact:true}).click();await changed;
 }
 assert.deepEqual(opens,['claude','codex'].flatMap(client=>[false,true].map(chooseProject=>({client,method:'POST',body:{chooseProject}}))));
});

test('demo context refreshes external changes on focus without replacing active or newly opened drafts', {timeout:60000},async t=>{
 const f=await browserFixture(t,{demo:true,demoSample:'categories'});f.page.setDefaultTimeout(10000);await openDemo(f);
 const catalog=(await f.graphql('query { preferenceCatalog { slug isSensitive } }')).preferenceCatalog;
 const selected=(await f.graphql('query { activePreferences { id slug value } }')).activePreferences.find(p=>p.slug.startsWith('work.demo001.')&&typeof p.value==='string'&&catalog.some(field=>field.slug===p.slug&&field.isSensitive));assert.ok(selected);
 const {connect,call}=await import('../../backend/scripts/demo/mcp-import.mjs');const path=await import('node:path');
 const peer=await connect(Number(new URL(f.ready.mcpOrigin).port),path.join(f.root,'demo/exports/agent-a.token'));t.after(()=>peer.close());
 const write=value=>call(peer,'mutatePreferences',{operation:'SET_PREFERENCE',preference:{slug:selected.slug,value:JSON.stringify(value)}});
 await assert.rejects(write('Blocked fixture write'),{code:'MCP_PERMISSION_DENIED'});
 await allowSensitiveFixtureWrites(f,selected.slug);
 await f.page.getByLabel('Search your context').fill(selected.slug);await f.page.getByRole('region',{name:'Saved context'}).getByRole('button').first().click();
 await write('External update one');await f.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await f.page.locator('.demo-detail-value').getByText('External update one',{exact:true}).waitFor();
 await f.page.getByRole('button',{name:'Edit context',exact:true}).click();const editor=f.page.getByLabel('Value for '+selected.slug,{exact:true});await editor.fill('Unsaved draft');
 await write('External update two');await f.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await f.page.waitForTimeout(300);assert.equal(await editor.inputValue(),'Unsaved draft');
 await f.page.getByRole('button',{name:'Cancel',exact:true}).click();await f.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await f.page.locator('.demo-detail-value').getByText('External update two',{exact:true}).waitFor();
 let release,seen;const hold=new Promise(resolve=>release=resolve),waiting=new Promise(resolve=>seen=resolve);t.after(()=>release());
 await f.page.route('**/graphql',async route=>{if(!route.request().postDataJSON().query.includes('LocalSavedPreferences'))return route.continue();const response=await route.fetch();seen();await hold;await route.fulfill({response}).catch(()=>{});});
 await write('External delayed update');await f.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await waiting;
 await f.page.getByRole('button',{name:'Edit context',exact:true}).click();await editor.fill('Draft wins over passive response');release();await f.page.waitForTimeout(300);assert.equal(await editor.inputValue(),'Draft wins over passive response');
});

test(`shared demo launch errors remain visible across polls without automatic replay and permit explicit retry`, {timeout:60000},async t=>{
 const client='claude',f=await browserFixture(t,{nextManual:'prepared'});f.page.setDefaultTimeout(10000);await f.page.clock.install();let opens=0,polls=0;
 await f.page.route(`**/api/local/demo/${client}/status`,route=>{polls++;return route.fulfill({json:{available:true,state:'idle',busy:false}});});
 await f.page.route(`**/api/local/demo/${client}/open`,route=>{opens++;return opens===1?route.fulfill({status:503,json:{}}):route.fulfill({json:{available:true,state:'checking',busy:true}});});
 await openDemo(f);await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Connections',exact:true}).click();

 const button=f.page.getByRole('button',{name:'Open Claude Code',exact:true});await button.click();const error=f.page.getByText('Launch could not be confirmed. Check Terminal before retrying.',{exact:true});await error.waitFor();
 const before = polls;
 // Polls run serially. Ignore a response already in flight when the error appeared.
 for (let i = 1; i <= 2; i++) {
   const [response] = await Promise.all([
     f.page.waitForResponse(r =>
       r.url() === f.ready.origin + `/api/local/demo/${client}/status` &&
       r.request().method() === 'POST' && polls >= before + i),
     advanceLaunchPoll(f.page),
   ]);
   assert.equal(response.status(), 200);
   assert.equal(await response.finished(), null);
   assert.equal(await error.isVisible(), true);
   assert.equal(opens, 1);
 }
 assert.ok(polls>=before+2);assert.equal(await button.isDisabled(),false);
 await button.click();await f.page.getByText('Checking Claude Code on this Mac…',{exact:true}).waitFor();assert.equal(opens,2);
});

test('demo profile drafts warn on navigation and a completed save clears the warning', {timeout:60000},async t=>{
 const f=await browserFixture(t,{nextManual:'prepared'});f.page.setDefaultTimeout(10000);await openDemo(f);
 await f.page.locator('.demo-more summary').click();await f.page.getByRole('link',{name:'Profile',exact:true}).click();
 await f.page.getByLabel('Full Name',{exact:false}).fill('Synthetic review profile');
 await f.page.getByLabel('Contact Email',{exact:false}).fill('review@example.test');
 const connections=f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Connections',exact:true});let dialogs=0;
 const dismiss=async dialog=>{dialogs++;await dialog.dismiss();};f.page.on('dialog',dismiss);
 await connections.click();assert.equal(dialogs,1);assert.equal(new URL(f.page.url()).pathname,'/dashboard/profile');
 await f.page.getByRole('button',{name:'Save Changes',exact:true}).click();await f.page.getByText('Profile updated successfully.',{exact:true}).waitFor();
 await connections.click();await f.page.getByRole('heading',{name:'Connections',exact:true}).waitFor();assert.equal(dialogs,1);
});


test('Review access opens the selected assistant exact permissions and preserves existing drafts', {timeout:60000},async t=>{
 const f=await browserFixture(t,{demo:true,demoSample:'categories'});f.page.setDefaultTimeout(10000);
 const {readFile}=await import('node:fs/promises'),receipt=JSON.parse(await readFile(f.root+'/demo/generation.json'));
 const a=receipt.clients.agentA,b=receipt.clients.agentB;
 f.cli('local-mcp.js','rename','--id',a,'--label','Z renamed assistant');
 f.cli('local-mcp.js','rename','--id',b,'--label','A renamed assistant');
 let codexId=a;
 await f.page.route('**/api/local/demo/claude/status',route=>route.fulfill({json:{available:true,clientId:b,state:'idle',busy:false}}));
 await f.page.route('**/api/local/demo/codex/status',route=>route.fulfill({json:{available:true,clientId:codexId,state:'idle',busy:false}}));
 await openDemo(f);await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Connections',exact:true}).click();
 const review=f.page.getByRole('button',{name:'Review access',exact:true}),panel=f.page.getByRole('region',{name:'Edit permissions',exact:true});
 const open=async(id,label)=>{await review.click();await panel.getByText('Instance '+id+'.',{exact:false}).waitFor();assert.match(await panel.getByRole('heading',{level:2}).innerText(),new RegExp(label));assert.equal(await panel.getByRole('heading',{level:2}).evaluate(el=>el===document.activeElement),true);assert.ok(await panel.getByRole('heading',{level:2}).evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;}));};
 await open(b,'A renamed assistant');
 const drawer=f.page.getByRole('dialog',{name:'Assistant access controls'}),close=f.page.getByRole('button',{name:'Close access controls'});
 assert.equal(await drawer.evaluate(el=>el.matches(':modal')),true);
 await drawer.evaluate(el=>new Promise(resolve=>{el.addEventListener('close',()=>setTimeout(resolve,0),{once:true});el.close();el.showModal();}));assert.equal(await drawer.evaluate(el=>el.matches(':modal')),true);
 assert.ok(await drawer.evaluate(el=>{const r=el.getBoundingClientRect();return Math.abs(r.right-innerWidth)<1&&r.top===0&&r.bottom===innerHeight;}));
 await f.page.keyboard.press('Tab');assert.equal(await drawer.evaluate(el=>el.contains(document.activeElement)),true);
 await f.page.getByRole('tab',{name:'Claude Code',exact:true}).evaluate(el=>el.focus());assert.equal(await drawer.evaluate(el=>el.contains(document.activeElement)),true);
 await f.page.keyboard.press('Escape');await drawer.waitFor({state:'hidden'});assert.equal(await review.evaluate(el=>el===document.activeElement),true);
 await f.page.getByRole('tab',{name:'Codex',exact:true}).click();await open(a,'Z renamed assistant');
 await panel.getByLabel('Maximum value access').selectOption('Blocked');
 for(let i=0;i<5;i++){f.page.once('dialog',dialog=>dialog.dismiss());await f.page.keyboard.press('Escape');assert.equal(await drawer.evaluate(el=>el.matches(':modal')),true);assert.equal(await panel.getByLabel('Maximum value access').inputValue(),'Blocked');}await panel.getByText('Instance '+a+'.',{exact:false}).waitFor();
 f.page.once('dialog',dialog=>dialog.dismiss());await drawer.evaluate(el=>el.close());await f.page.waitForFunction(()=>document.querySelector('dialog')?.matches(':modal'));
 f.page.once('dialog',dialog=>dialog.dismiss());await f.page.mouse.click(10,100);assert.equal(await drawer.isVisible(),true);
 f.page.once('dialog',dialog=>dialog.accept());await close.click();await drawer.waitFor({state:'hidden'});assert.equal(await review.evaluate(el=>el===document.activeElement),true);
 await open(a,'Z renamed assistant');await f.page.mouse.click(10,100);await drawer.waitFor({state:'hidden'});
 await open(a,'Z renamed assistant');await drawer.evaluate(el=>el.close());await panel.waitFor({state:'detached'});await f.page.waitForFunction(()=>document.activeElement?.textContent==='Review access');
 // A pending save cannot be dismissed, and a confirmed save leaves no dirty warning.
 await open(a,'Z renamed assistant');await panel.getByLabel('Maximum value access').selectOption('Blocked');
 await panel.getByRole('button',{name:'Preview resulting access',exact:true}).click();await panel.getByRole('region',{name:'Resulting access preview'}).waitFor();
 let release,seen;const pending=new Promise(resolve=>seen=resolve),hold=new Promise(resolve=>release=resolve);t.after(()=>release?.());
 await f.page.route('**/api/local/mcp/save',async route=>{seen();await hold;await route.continue();});
 await panel.getByRole('button',{name:'Save permissions',exact:true}).click();await pending;
 assert.equal(await close.isDisabled(),true);assert.equal(await panel.getByRole('button',{name:'Cancel',exact:true}).isDisabled(),true);
 for(let i=0;i<5;i++){await f.page.keyboard.press('Escape');assert.equal(await drawer.evaluate(el=>el.matches(':modal')),true);}await drawer.evaluate(el=>el.close());await f.page.waitForFunction(()=>document.querySelector('dialog')?.matches(':modal'));await f.page.mouse.click(10,100);assert.equal(await drawer.isVisible(),true);
 release();await panel.getByText('Permissions saved',{exact:true}).waitFor();await close.click();await drawer.waitFor({state:'hidden'});
 await f.page.setViewportSize({width:390,height:844});await open(a,'Z renamed assistant');assert.ok(await drawer.evaluate(el=>el.getBoundingClientRect().width<=innerWidth));await close.click();await f.page.setViewportSize({width:1280,height:900});
 await f.page.getByRole('tab',{name:'Claude Code',exact:true}).click();
 const card=f.page.locator('.demo-client-card').filter({has:f.page.getByRole('button',{name:'Edit permissions '+a,exact:true})});await card.locator('summary').click();await card.getByRole('button',{name:'Rename '+a,exact:true}).click();assert.equal(await review.isDisabled(),true);await f.page.getByRole('button',{name:'Cancel rename',exact:true}).click();
 const revoked=JSON.parse(f.cli('local-mcp.js','list').stdout).result.find(client=>client.revoked).id;
 for(const id of [undefined,'missing-client',revoked]){codexId=id;await f.page.getByRole('tab',{name:'Codex',exact:true}).click();await f.page.getByText('Choose a project once.',{exact:false}).waitFor();assert.equal(await review.isDisabled(),true);assert.equal(await panel.count(),0);await f.page.getByRole('tab',{name:'Claude Code',exact:true}).click();}
});

test('passive context refresh keeps automatic selection and layout stable through reorder and removal', {timeout:60000},async t=>{
 const f=await browserFixture(t,{demo:true,demoSample:'refresh'});f.page.setDefaultTimeout(10000);await openDemo(f);
 const list=f.page.getByRole('region',{name:'Saved context'}),selected=()=>list.locator('[aria-pressed="true"] .demo-context-value');
 const firstId=await f.page.locator('.demo-inspector details code').nth(1).textContent();
 const first=await selected().innerText(),before=(await list.boundingBox()).y;
 const waiting = Promise.withResolvers(), hold = Promise.withResolvers();
 t.after(() => hold.resolve());
 let remove = false, reverse = true;
 await f.page.route('**/graphql', async route => {
   if (!route.request().postDataJSON().query.includes('LocalSavedPreferences')) return route.continue();
   if (!reverse) return route.continue();
   const response = await route.fetch(), body = await response.json();
   body.data.activePreferences.reverse();
   if (remove) body.data.activePreferences = body.data.activePreferences.filter(p => p.id !== firstId);
   waiting.resolve();
   await hold.promise;
   await route.fulfill({response, json:body});
 });
 // Each refresh changes the rendered list, even when the selection must stay put.
 async function refresh(checkPending) {
   const previous = await list.locator('.demo-context-row').allTextContents();
   await f.page.evaluate(() => window.dispatchEvent(new Event('focus')));
   if (checkPending) {
     await waiting.promise;
     try { await checkPending(); } finally { hold.resolve(); }
   }
   await f.page.waitForFunction(previous => {
     const rows = document.querySelectorAll('.demo-context-row');
     return rows.length > 0 && (rows.length !== previous.length ||
       previous.some((text, index) => text !== rows[index].textContent));
   }, previous);
 }
 await refresh(async () => {
   assert.equal(await f.page.getByText('Refreshing saved preferences…',{exact:true}).count(),0);
   assert.equal((await list.boundingBox()).y,before);
 });
 assert.equal(await selected().innerText(),first);
 const rows = list.locator('.demo-context-row');
 assert.equal(await rows.nth(1).getAttribute('aria-pressed'), 'true');
 // A removed selected item gets a new pinned fallback; later reorder cannot move it.
 remove=true;await refresh();
 const fallback=await selected().innerText();assert.notEqual(fallback,first);assert.equal(await list.locator('[tabindex="0"]').count(),1);
 remove=false;reverse=false;await refresh();assert.equal(await selected().innerText(),fallback);
 await f.page.getByLabel('Search your context').fill('work.demo001.');
 await list.getByText(/memories found$/).waitFor();
 assert.equal(await rows.count(), 2);
 assert.equal(await rows.first().getAttribute('aria-pressed'), 'true');
 const filtered=await selected().innerText();
 reverse=true;await refresh();assert.equal(await selected().innerText(),filtered);
 assert.equal(await rows.nth(1).getAttribute('aria-pressed'), 'true');
});

test('passive context refresh updates sensitivity and preserves manual field interpretation until Clear', {timeout:60000},async t=>{
 const f=await browserFixture(t,{demo:true,demoSample:'categories'});f.page.setDefaultTimeout(10000);await openDemo(f);
 const {connect,call}=await import('../../backend/scripts/demo/mcp-import.mjs'),path=await import('node:path');
 const peer=await connect(Number(new URL(f.ready.mcpOrigin).port),path.join(f.root,'demo/exports/agent-a.token'));t.after(()=>peer.close());
 const slug='work.demo001.polish_sensitive';
 await f.page.getByRole('button',{name:'Add or import',exact:true}).click();const tools=f.page.getByRole('region',{name:'Context tools'});
 await tools.getByLabel('Memory field',{exact:true}).fill(slug);await tools.getByLabel('Value',{exact:true}).fill('Unfinished string draft');
 const definition={operation:'CREATE_DEFINITION',definition:{slug,description:'Synthetic sensitive field',valueType:'BOOLEAN',scope:'GLOBAL',isSensitive:true}};
 await assert.rejects(call(peer,'mutatePreferences',definition),{code:'MCP_PERMISSION_DENIED'});
 await allowSensitiveFixtureWrites(f,slug);
 await call(peer,'mutatePreferences',definition);
 await call(peer,'mutatePreferences',{operation:'SET_PREFERENCE',preference:{slug,value:'true'}});
 await f.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await f.page.getByLabel('Search your context').fill(slug);await f.page.locator('.demo-detail-meta').getByText('Sensitive',{exact:true}).waitFor();
 assert.equal(await tools.getByLabel('Value',{exact:true}).evaluate(e=>e.tagName),'INPUT');assert.equal(await tools.getByLabel('Value',{exact:true}).inputValue(),'Unfinished string draft');
 await tools.getByRole('button',{name:'Clear',exact:true}).click();await tools.getByLabel('Memory field',{exact:true}).fill(slug);assert.equal(await tools.getByLabel('Value',{exact:true}).evaluate(e=>e.tagName),'SELECT');
});

test('failed passive refresh is a quiet stale-data notice with an explicit read retry', {timeout:60000},async t=>{
 const f=await browserFixture(t,{demo:true,demoSample:'categories'});f.page.setDefaultTimeout(10000);await openDemo(f);let fail=true;
 await f.page.route('**/graphql',route=>route.request().postDataJSON().query.includes('LocalSavedPreferences')&&fail?route.fulfill({status:503,json:{}}):route.continue());
 await f.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await f.page.getByText('Context may be out of date. Could not refresh in the background.',{exact:true}).waitFor();assert.equal(await f.page.getByText('Context may be out of date. Could not refresh in the background.',{exact:true}).locator('..').getAttribute('role'),'status');
 fail=false;await f.page.getByRole('button',{name:'Retry saved preferences refresh',exact:true}).click();await f.page.getByText('Context may be out of date.',{exact:false}).waitFor({state:'hidden'});
});

test(`shared lost launch reply clears only when a new request is observed without replay`, {timeout:60000},async t=>{
 const client='claude',f=await browserFixture(t,{nextManual:'prepared'});f.page.setDefaultTimeout(10000);await f.page.clock.install();let opens=0,state={available:true,state:'exited',busy:false,request:'a'.repeat(32)};
 await f.page.route(`**/api/local/demo/${client}/status`,route=>route.fulfill({json:state}));
 await f.page.route(`**/api/local/demo/${client}/open`,route=>{opens++;return route.abort();});
 await openDemo(f);await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Connections',exact:true}).click();await f.page.getByText('Your latest chat has closed.',{exact:false}).waitFor();
 await f.page.getByRole('button',{name:'Open Claude Code',exact:true}).click();const error=f.page.getByText('Launch could not be confirmed.',{exact:false});await error.waitFor();
 const unchanged = await completedDemoPoll(f.page, request =>
   request.url() === f.ready.origin + `/api/local/demo/${client}/status` && request.method() === 'POST');
 assert.equal(unchanged.request, state.request);
 assert.equal(await error.isVisible(),true);assert.equal(opens,1);
 state={...state,state:'starting',request:'b'.repeat(32)};
 await advanceLaunchPoll(f.page);
 await f.page.getByText('Your latest chat is opening', {exact:false}).waitFor();assert.equal(await error.count(),0);assert.equal(opens,1);
 state={...state,state:'login-interrupted'};
 await advanceLaunchPoll(f.page);
 await f.page.getByText('Sign-in was interrupted.',{exact:false}).waitFor();assert.equal(await f.page.getByText('Setup did not finish.',{exact:false}).count(),0);
});

test('drawer save result is visible and closing during list refresh restores its trigger afterward', {timeout:60000},async t=>{
 const f=await demoConnectionsFixture(t,{nextManual:'prepared'});
 const review=f.page.getByRole('button',{name:'Review access',exact:true});await review.click();
 const panel=f.page.getByRole('region',{name:'Edit permissions',exact:true});await panel.getByLabel('Maximum value access').selectOption('Blocked');
 await panel.getByRole('button',{name:'Preview resulting access',exact:true}).click();await panel.getByRole('region',{name:'Resulting access preview'}).waitFor();
 let release,seen;const held=new Promise(resolve=>release=resolve),waiting=new Promise(resolve=>seen=resolve);t.after(()=>release?.());
 await f.page.route('**/api/local/mcp/list',async route=>{seen();await held;await route.continue();});
 await panel.getByRole('button',{name:'Save permissions',exact:true}).click();await waiting;
 const outcome=panel.getByText('Permissions saved',{exact:true});await outcome.waitFor();
 await f.page.waitForFunction(()=>{const result=document.querySelector('dialog [tabindex="-1"][role]');return result===document.activeElement;});
 assert.ok(await outcome.evaluate(el=>{const r=el.getBoundingClientRect(),toolbar=document.querySelector('.demo-access-drawer-toolbar').getBoundingClientRect();return r.top>=toolbar.bottom&&r.bottom<=innerHeight;}));
 await f.page.getByRole('button',{name:'Close access controls',exact:true}).click();await f.page.getByRole('dialog').waitFor({state:'hidden'});
 assert.equal(await review.isDisabled(),true);release();await f.page.waitForFunction(()=>document.activeElement?.textContent==='Review access');
 assert.equal(await f.page.evaluate(()=>document.body.style.overflow),'');
});

test('assistant selection survives Activity Back and reload, and legacy naming stays exact-client bound', {timeout:60000},async t=>{
 const f=await demoConnectionsFixture(t,{nextManual:'prepared'});
 f.cli('local-mcp.js','rename','--id',f.a,'--label','Demo agent A — writer');f.cli('local-mcp.js','rename','--id',f.b,'--label','Demo agent A — writer');
 await f.page.getByRole('button',{name:'Refresh connections',exact:true}).click();
 await f.page.getByRole('tab',{name:'Codex',exact:true}).click();assert.equal(await f.page.evaluate(()=>sessionStorage.getItem('context-router.demo-assistant.v1')),'codex');
 const card=id=>f.page.locator('.demo-client-card').filter({has:f.page.getByRole('button',{name:'Edit permissions '+id,exact:true})});
 await card(f.a).getByText('Codex — writer',{exact:true}).waitFor();await card(f.b).getByText('Demo agent A — writer',{exact:true}).waitFor();
 await f.page.getByRole('region',{name:'Connect Codex'}).getByRole('link',{name:'View activity',exact:true}).click();await f.page.getByRole('heading',{name:'Activity',exact:true}).waitFor();
 await f.page.goBack();await f.page.getByRole('heading',{name:'Your context, in Codex',exact:true}).waitFor();await f.page.reload();await f.page.getByRole('heading',{name:'Your context, in Codex',exact:true}).waitFor();
 assert.equal(await f.page.getByRole('tab',{name:'Codex',exact:true}).getAttribute('aria-selected'),'true');
 await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Context',exact:true}).click();await f.page.getByRole('heading',{name:'Your context',exact:true}).waitFor();await f.page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Connections',exact:true}).click();await f.page.getByRole('heading',{name:'Your context, in Codex',exact:true}).waitFor();
 await f.page.getByRole('button',{name:'Review access',exact:true}).click();await f.page.getByRole('heading',{name:/Codex access —/}).waitFor();
 await f.page.getByRole('region',{name:'Edit permissions',exact:true}).getByText('Instance '+f.a+'.',{exact:false}).waitFor();
});

test('drawer refresh coalesces changes during a read, preserves drafts and keeps actions visible', {timeout:60000},async t=>{
 const f=await demoConnectionsFixture(t,{nextManual:'prepared'});await f.page.getByRole('tab',{name:'Codex',exact:true}).click();await f.page.getByRole('button',{name:'Review access',exact:true}).click();
 const panel=f.page.getByRole('region',{name:'Edit permissions',exact:true}),preview=panel.getByRole('button',{name:'Preview resulting access',exact:true});
 await panel.getByLabel('Maximum value access').selectOption('Blocked');await panel.getByText('Reading and changing values is blocked.',{exact:false}).waitFor();
 assert.equal(await panel.getByLabel('Manage context fields',{exact:true}).isChecked(),true);
 let release,seen,reads=0;const hold=new Promise(resolve=>release=resolve),waiting=new Promise(resolve=>seen=resolve);t.after(()=>release?.());
 await f.page.route('**/api/local/mcp/inspect',async route=>{reads++;const response=await route.fetch();if(reads===1){seen();await hold;}await route.fulfill({response});});
 await f.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await waiting;
 f.cli('local-mcp.js','permissions','--id',f.a,'--capabilities','preferences:write,preferences:define','--targets','work.*');
 await f.page.evaluate(()=>{window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('focus'));});release();
 await panel.getByText('Advanced: categories, fields and rules',{exact:true}).click();await panel.getByRole('button',{name:'Remove maximum target work.*',exact:true}).waitFor();assert.equal(reads,2);
 assert.equal(await panel.getByLabel('Maximum value access').inputValue(),'Blocked');
 for(const [width,height] of [[1280,720],[390,600]]){await f.page.setViewportSize({width,height});await panel.getByLabel('Search categories or fields').scrollIntoViewIfNeeded();assert.ok(await preview.evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;}));}
 await preview.click();await panel.getByRole('region',{name:'Resulting access preview'}).waitFor();
 const save=panel.getByRole('button',{name:'Save permissions',exact:true});assert.ok(await save.evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;}));
 await save.click();await panel.getByText('Permissions saved',{exact:true}).waitFor();await f.page.getByRole('button',{name:'Close access controls'}).click();
 const card=f.page.locator('.demo-client-card').filter({has:f.page.getByRole('button',{name:'Edit permissions '+f.a,exact:true})});await card.getByText('Field management is enabled separately, within its scope and rules.',{exact:false}).waitFor();
});

test('failed list refresh cannot steal focus on a later explicit retry', {timeout:60000},async t=>{
 const f=await demoConnectionsFixture(t,{nextManual:'prepared'});const review=f.page.getByRole('button',{name:'Review access',exact:true});await review.click();
 const panel=f.page.getByRole('region',{name:'Edit permissions',exact:true});await panel.getByLabel('Maximum value access').waitFor();
 let fail=true,release,seen,retryRelease;const hold=new Promise(resolve=>release=resolve),waiting=new Promise(resolve=>seen=resolve),retryHold=new Promise(resolve=>retryRelease=resolve);t.after(()=>{release?.();retryRelease?.();});
 await f.page.route('**/api/local/mcp/list',async route=>{if(!fail){await retryHold;return route.continue();}seen();await hold;await route.fulfill({status:503,json:{}});});
 await f.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await waiting;await f.page.getByRole('button',{name:'Close access controls'}).click();release();
 await f.page.getByText('Unable to load connections. Refresh to continue.',{exact:true}).waitFor();fail=false;
 const refresh=f.page.getByRole('button',{name:'Refresh connections',exact:true});await refresh.click();const tab=f.page.getByRole('tab',{name:'Claude Code',exact:true});await tab.focus();retryRelease();await f.page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(el=>el.textContent==='Review access')?.disabled);
 assert.equal(await review.evaluate(el=>el===document.activeElement),false);assert.equal(await tab.evaluate(el=>el===document.activeElement),true);
});

test('latest exact-assistant denial is visible without masking a later successful read', {timeout:60000},async t=>{
 const f=await demoConnectionsFixture(t,{controlPolling:true,nextManual:'none'});let denied=false,recovered=false;
 const event=(id,outcome,seconds)=>({clientKey:`local:${id}`,operationName:'searchPreferences',outcome,occurredAt:`2026-11-22T18:00:${seconds}Z`,responseMetadata:{activeCount:outcome==='SUCCESS'?1:0}});
 await f.page.route('**/graphql',route=>route.request().postDataJSON().query.includes('DemoClaudeRead')?route.fulfill({json:{data:{mcpAccessHistory:{items:[...(recovered?[{...event(f.a,'SUCCESS','30'),responseMetadata:{activeCount:0}}]:[]),...(denied?[event(f.a,'DENY','20')]:[]),event(f.b,'DENY','10'),event(f.a,'SUCCESS','00')]}}}}):route.continue());
 await f.page.getByRole('tab',{name:'Codex',exact:true}).click();await f.page.getByText(/^Context read at /).waitFor();assert.equal(await f.page.getByText('Your latest context read was denied.',{exact:false}).count(),0);
 denied=true;
 await advanceLaunchPoll(f.page);
 await f.page.getByText('Your latest context read was denied.',{exact:false}).waitFor();recovered=true;
 await advanceLaunchPoll(f.page);
 await f.page.getByText(/^Context read at /).waitFor();assert.equal(await f.page.getByText('Your latest context read was denied.',{exact:false}).count(),0);
 await f.page.route('**/api/local/demo/codex/status',route=>route.fulfill({json:{available:true,clientId:f.a,state:'failed',busy:false}}));
 await advanceLaunchPoll(f.page);
 await f.page.getByRole('alert').filter({hasText:'Setup did not finish.'}).waitFor();
});
