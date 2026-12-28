import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {trackTestRun} from '../../../apps/desktop/test/test-retention.mjs';
import {captureTrustedArtifact,verifyCapturedArtifact} from './artifact-preflight.mjs';
import {installedSmokeDeadlines} from './installed-smoke-deadlines.mjs';
import {mkdtemp,realpath,readFile,writeFile,mkdir,cp,rename,rm,lstat} from 'node:fs/promises';
import {spawn,spawnSync} from 'node:child_process';import {once} from 'node:events';import {createHash} from 'node:crypto';
import path from 'node:path';import os from 'node:os';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {requestMcpSmoke as requestMcp} from '../local-mcp-smoke.mjs';
import {localUiBrowserPrerequisite} from '../local-ui-browser.mjs';
import {createGatedNodeChild,activateJournaledNodeChild,terminateAndReapJournaledNodeChild} from '../local-identity-smoke.mjs';
import {greekPdfFixture,standardFontPdfFixture} from '../../../apps/backend/test/local-model/fixtures/pdf-fixtures.mjs';
const repository=path.resolve(import.meta.dirname,'../../..'),sourceBundle=await realpath(process.argv[2]);
assert.equal(process.argv.length,3);assert.equal(process.platform,'darwin');assert.equal(process.arch,'arm64');
const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'context-router-installed-'))),bundle=path.join(root,'Context Router.app'),envelope=path.join(root,'managed-v1'),exe=path.join(bundle,'Contents/MacOS/context-router'),node=path.join(bundle,'Contents/Resources/bin/node'),profile=path.join(root,'offline.sb');
const retention=trackTestRun(root,'installed');
const deadlines=installedSmokeDeadlines();
let sourceIdentity,sourceIdentityBytes,started,mcpPort;
const receipt={version:1,status:'running',bundle,root,sourcePayloadPath:path.join(root,'source-payload.json'),phases:[],cleanup:[],limitations:['No live model, download, AppKit interaction, signing or human/platform acceptance in this smoke.']};
console.log(`Installed smoke evidence: ${root}`);
const elapsed=()=>started===undefined?0:Math.round(performance.now()-started);
const phase=name=>{deadlines.check();receipt.phases.push({name,elapsedMs:elapsed()});console.log(`Installed smoke: ${name}`);};
async function installCopy(){
  await deadlines.run(()=>cp(sourceBundle,bundle,{recursive:true,verbatimSymlinks:true}));
  await deadlines.run(()=>verifyCapturedArtifact(bundle,sourceIdentity));
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function bounded(promise,ms,label){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(label)),ms);})]);}finally{clearTimeout(timer);}}
const argv=args=>['-f',profile,exe,...args];const owners=[];const secrets=[];
let browserHandle,browser,context;
async function startBrowser(){
  deadlines.check();
  const prerequisite=localUiBrowserPrerequisite(repository,process.env),profileRoot=await realpath(await mkdtemp('/private/tmp/cr-installed-browser-'));
  const home=await mkdtemp(path.join(root,'browser-home-'));
  deadlines.check();
  browserHandle=createGatedNodeChild({entrypoint:path.join(repository,'scripts/local-migration/fixtures/local-ui-smoke/browser.cjs'),operation:'browser',cwd:root,
    env:{PATH:'/usr/bin:/bin',HOME:home,TMPDIR:root,LOCAL_UI_BROWSER_PROFILE:profileRoot,LOCAL_UI_BROWSER_EXECUTABLE:prerequisite.executable},signal:AbortSignal.any([deadlines.signal,AbortSignal.timeout(20000)])});
  await activateJournaledNodeChild({handle:browserHandle,resourceId:'browser',identity:{profileRoot},journal:{acquired:async(id,record)=>{receipt.browserOwner={id,...record,profileRoot};await writeFile(path.join(root,'browser-owner.json'),JSON.stringify(receipt.browserOwner),{mode:0o600});}}});
  const deadline=performance.now()+10000;while(!browserHandle.output().stdout.endsWith('\n')){deadlines.check();assert.ok(performance.now()<deadline&&!browserHandle.output().stderr&&!browserHandle.output().overflow);await wait(20);}
  deadlines.check();
  const ready=JSON.parse(browserHandle.output().stdout);assert.equal(ready.type,'local-ui-browser-ready');const {chromium}=createRequire(path.join(repository,'apps/web/package.json'))('playwright');browser=await chromium.connectOverCDP(ready.endpoint,{timeout:5000});context=await browser.newContext({serviceWorkers:'block'});
}
async function browserProof(owner,ready,namedClient,clientToken){
  await startBrowser();const outbound=[];
  await context.route('**/*',route=>{if(new URL(route.request().url()).origin!==ready.origin){outbound.push('non-loopback-attempt');return route.abort();}return route.continue();});
  const page=await context.newPage();page.setDefaultTimeout(5000);const response=await page.goto(ready.origin+'/dashboard/preferences');assert.equal(response.status(),200);assert.match(response.headers()['content-security-policy'],/nonce-/);
  const bootstrap=(await readFile(ready.unlockFile,'utf8')).trim();secrets.push(bootstrap);assert.equal((await response.text()).includes(bootstrap),false);
  await page.getByLabel('Unlock token').fill(bootstrap);await page.getByRole('button',{name:'Unlock local dashboard'}).click();await page.getByRole('button',{name:'Lock dashboard'}).waitFor();
  const session=await page.evaluate(()=>sessionStorage.getItem('context-router.browser-session.v1'));assert.ok(session);secrets.push(session);
  if(namedClient){
    await page.getByText(namedClient.label,{exact:true}).waitFor();
    await page.goto(ready.origin+'/dashboard/permissions');
    const row=page.getByRole('listitem').filter({has:page.getByRole('button',{name:`Rename ${namedClient.id}`,exact:true})});
    await row.getByText(namedClient.label,{exact:true}).waitFor();
    await row.getByRole('link',{name:`View activity ${namedClient.id}`,exact:true}).click();
    await page.getByRole('tab',{name:'MCP Access',selected:true}).waitFor();
    await page.getByRole('tabpanel',{name:'MCP Access'}).getByText(namedClient.label,{exact:true}).first().waitFor();
    await page.getByRole('button').filter({hasText:'mutatePreferences'}).first().waitFor();
    await page.getByRole('tab',{name:'Audit',exact:true}).click();
    await page.getByRole('button').filter({hasText:'synthetic.shared'}).first().waitFor();
    await page.getByRole('tabpanel',{name:'Audit',exact:true}).getByText(namedClient.label,{exact:true}).first().waitFor();
    await page.goto(ready.origin+'/dashboard/permissions');
    await page.getByRole('button',{name:'Edit permissions '+namedClient.id,exact:true}).click();
    const panel=page.getByRole('region',{name:'Edit permissions',exact:true});
    await panel.getByLabel('Maximum value access').selectOption('Read');
    await panel.getByLabel('Default target',{exact:true}).fill('synthetic.future.*');
    await panel.getByLabel('Scope value default').selectOption('Blocked');
    await panel.getByRole('button',{name:'Add scope change'}).click();
    await panel.getByRole('button',{name:'Preview resulting access'}).click();
    await panel.getByRole('button',{name:'Save permissions',exact:true}).click();
    await panel.getByText('Permissions saved',{exact:true}).waitFor();
    const reader=await mcpClient(ready,clientToken);
    assert.equal((await reader('searchPreferences')).active.preferences.find(row=>row.slug==='synthetic.shared')?.value,'retained snapshot');
    await reader('mutatePreferences',{operation:'SET_PREFERENCE',preference:{slug:'synthetic.shared',value:'"must not write"'}},true);
    await panel.screenshot({path:path.join(root,'installed-permissions-save.png')});
    phase('installed-browser-atomic-permissions-save-and-real-mcp-write-denial');
  }
  const repeated=await page.evaluate(async bootstrap=>(await fetch('/api/local/unlock',{method:'POST',headers:{'content-type':'application/json','x-context-router-ui':'1'},body:JSON.stringify({bootstrap})})).status,bootstrap);assert.equal(repeated,401);
  await page.getByRole('button',{name:'Lock dashboard'}).click();const count=owner.events.length;owner.send('unlock',ready.generation);const next=await owner.event('unlock',count),replacement=(await readFile(next.unlockFile,'utf8')).trim();secrets.push(replacement);assert.notEqual(replacement,bootstrap);
  await page.getByLabel('Unlock token').fill(replacement);await page.getByRole('button',{name:'Unlock local dashboard'}).click();await page.getByRole('button',{name:'Lock dashboard'}).waitFor();assert.deepEqual(outbound,[]);
  await page.close();assert.equal(owner.child.exitCode,null);assert.equal((await fetch(ready.origin+'/dashboard/preferences',{signal:deadlines.signal})).status,200);
  await bounded(context.close(),5000,'Browser context close deadline');context=undefined;await bounded(browser.close(),5000,'Browser disconnect deadline');browser=undefined;
  assert.deepEqual(await terminateAndReapJournaledNodeChild(browserHandle,'installed browser'),[]);browserHandle=undefined;phase('browser-unlock-reunlock-close-persistence');
}
function command(args,expected=0){
  const r=spawnSync('/usr/bin/sandbox-exec',argv(['--root',envelope,...args]),{cwd:bundle,env:{PATH:'',LC_ALL:'C'},encoding:'utf8',timeout:deadlines.remaining(20000),maxBuffer:1024*1024});
  deadlines.check();
  assert.equal(r.error,undefined);assert.equal(r.status,expected,`Installed CLI ${args[0]} failed: ${r.stderr}`);return r.stdout.trim()?r.stdout.trim().split('\n').map(line=>JSON.parse(line)):[];
}
const requestMcpSmoke=(port,token,body,headers)=>deadlines.run(()=>
  requestMcp(port,token,body,headers,{timeoutMs:deadlines.remaining(10000)}));
const initializeMcp=(ready,token)=>requestMcpSmoke(Number(new URL(ready.mcpOrigin).port),token,{jsonrpc:'2.0',id:0,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'installed-smoke',version:'1'}}});
async function mcpClient(ready,token){
  const initialized=await initializeMcp(ready,token);assert.equal(initialized.status,200);const port=Number(new URL(ready.mcpOrigin).port),headers={'mcp-session-id':initialized.headers['mcp-session-id'],'mcp-protocol-version':'2025-11-25'};
  assert.equal((await requestMcpSmoke(port,token,{jsonrpc:'2.0',method:'notifications/initialized'},headers)).status,202);let id=1;
  return async(name,args={},expectedError=false)=>{const response=await requestMcpSmoke(port,token,{jsonrpc:'2.0',id:id++,method:'tools/call',params:{name,arguments:args}},headers);assert.equal(response.status,200);assert.equal(response.value.error,undefined);const result=response.value.result;assert.ok(result&&typeof result==='object'&&!Array.isArray(result));assert.equal(result.isError===true,expectedError);return result.structuredContent;};
}
function launch(){
  deadlines.check();const child=spawn('/usr/bin/sandbox-exec',argv(['guardian','--root',envelope,'--ui-port','0','--mcp-port',mcpPort]),{cwd:bundle,env:{PATH:'',LC_ALL:'C'},stdio:['pipe','pipe','pipe']});
  const owner={child,ended:once(child,'close'),events:[],pending:'',diagnostic:'',overflow:false};owners.push(owner);child.stdin.on('error',()=>{});
  child.stdout.on('data',data=>{owner.pending+=data;if(owner.pending.length>65536){owner.overflow=true;child.stdin.end();return;}let end;while((end=owner.pending.indexOf('\n'))>=0){try{owner.events.push(JSON.parse(owner.pending.slice(0,end)));}catch{owner.overflow=true;child.stdin.end();}owner.pending=owner.pending.slice(end+1);}});
  child.stderr.on('data',data=>{owner.diagnostic+=data;if(owner.diagnostic.length>65536){owner.overflow=true;child.stdin.end();}});
  owner.event=(type,after=0)=>deadlines.run(async()=>{
    const deadline=performance.now()+125000;
    while(!owner.events.slice(after).some(e=>e.type===type)){
      deadlines.check();
      assert.equal(owner.overflow,false);
      assert.equal(child.exitCode,null,`Installed guardian exited: ${JSON.stringify(owner.events)} ${owner.diagnostic}`);
      assert.ok(performance.now()<deadline,'Installed guardian readiness deadline');
      await wait(20);
    }
    return owner.events.slice(after).find(e=>e.type===type);
  });
  owner.send=(name,generation)=>{deadlines.check();return child.stdin.write(JSON.stringify({version:1,generation,command:name})+'\n');};return owner;
}
async function stop(owner){
  owner.stopping??=(async()=>{
    if(owner.child.exitCode===null&&owner.child.signalCode===null)owner.child.stdin.end();
    try{
      const [code]=await bounded(owner.ended,30000,'Exact installed guardian exit unobserved');assert.equal(code,0,`Installed guardian cleanup failed: ${JSON.stringify(owner.events)}`);assert.equal(owner.overflow,false);assert.equal(owner.pending,'');assert.equal(owner.diagnostic,'');const last=owner.events.at(-1);assert.equal(last?.type,'stopped');assert.equal(last.outcome,'ok');
      const journal=JSON.parse(await readFile(path.join(envelope,'owner.json')));assert.equal(journal.lifecycle,'quiescent');assert.equal(journal.outcome,'ok');assert.equal(journal.generation,last.generation);
    }catch(error){owner.child.stdin.destroy();owner.child.stdout.destroy();owner.child.stderr.destroy();owner.child.unref();throw error;}
  })();return owner.stopping;
}
try{
  // Pin the caller-selected source once. A failed stage still gets a receipt.
  sourceIdentity=await deadlines.run(()=>captureTrustedArtifact(sourceBundle));
  sourceIdentityBytes=JSON.stringify(sourceIdentity)+'\n';
  receipt.sourcePayloadSha256=createHash('sha256').update(sourceIdentityBytes).digest('hex');
  await deadlines.run(()=>writeFile(receipt.sourcePayloadPath,sourceIdentityBytes,{mode:0o600,flag:'wx'}));
  await installCopy();
  retention.pin('Context Router.app','previous.app');
  const manifest=await deadlines.run(()=>readFile(path.join(bundle,'Contents/Resources/package-manifest.json')));
  receipt.manifestSha256=createHash('sha256').update(manifest).digest('hex');

  // Preserve the existing post-staging elapsedMs origin for comparisons.
  deadlines.begin('functional');
  started=performance.now();
  const {parse}=await import('yaml'),store=parse(await readFile(path.join(repository,'node_modules/.modules.yaml'),'utf8')).storeDir;
  await writeFile(profile,`(version 1)\n(allow default)\n`+[repository,store,path.dirname(path.dirname(process.execPath))].map(p=>`(deny file-read* (subpath ${JSON.stringify(p)}))\n`).join('')+
    `(deny process-exec)\n(allow process-exec (literal ${JSON.stringify(exe)}))\n(allow process-exec (literal ${JSON.stringify(node)}))\n(deny network-outbound)\n(allow network-outbound (remote ip "localhost:*"))\n`,{mode:0o600});
  const portReservation=createServer();await new Promise(resolve=>portReservation.listen(0,'127.0.0.1',resolve));mcpPort=String(portReservation.address().port);await new Promise(resolve=>portReservation.close(resolve));
  deadlines.check();
  const proof=`const a=require('node:assert/strict'),f=require('node:fs'),c=require('node:child_process');a.throws(()=>f.readFileSync(${JSON.stringify(path.join(repository,'README.md'))}));a.throws(()=>f.readFileSync(${JSON.stringify(process.execPath)}));a.ok(c.spawnSync('/usr/bin/true').error);a.equal(process.execPath,${JSON.stringify(node)});`;
  const isolation=spawnSync('/usr/bin/sandbox-exec',['-f',profile,node,'--no-global-search-paths','-e',proof],{cwd:bundle,env:{PATH:'',LC_ALL:'C'},encoding:'utf8',timeout:deadlines.remaining(5000)});deadlines.check();assert.equal(isolation.status,0,JSON.stringify({status:isolation.status,signal:isolation.signal,error:isolation.error?.code,stderr:isolation.stderr?.slice(-4096)}));phase('source-toolchain-exec-denial');
  const payloadRequire=createRequire(path.join(bundle,'Contents/Resources/app/local-ui.mjs')),dist=path.dirname(payloadRequire.resolve('backend/dist/local-mcp.js')),greek=await greekPdfFixture(),pdf=path.join(root,'fixture.pdf'),unsupported=path.join(root,'unembedded.pdf');
  await writeFile(pdf,greek.bytes,{mode:0o600});await writeFile(unsupported,await standardFontPdfFixture(),{mode:0o600});
  const parserProof=path.join(root,'pdf-proof.mjs');await writeFile(parserProof,`import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PdfProcess} from ${JSON.stringify(path.join(dist,'infrastructure/local-model/engine/pdf-process.mjs'))};const parser=new PdfProcess({workerPath:${JSON.stringify(path.join(dist,'infrastructure/local-model/engine/pdf-worker.mjs'))}});await assert.rejects(parser.parse(await readFile(${JSON.stringify(unsupported)})),{message:'PDF_AUXILIARY'});const result=await parser.parse(await readFile(${JSON.stringify(pdf)}));assert.equal(result.text,${JSON.stringify(greek.expectedText)});assert.equal(parser.state,'ready');`,{mode:0o600});
  const parsed=spawnSync('/usr/bin/sandbox-exec',['-f',profile,node,'--no-global-search-paths',parserProof],{cwd:bundle,env:{PATH:'',LC_ALL:'C'},encoding:'utf8',timeout:deadlines.remaining(10000)});deadlines.check();assert.equal(parsed.status,0,parsed.stderr);phase('installed-pdf-dependency-closure');
  const initial=launch(),first=await initial.event('ready');assert.equal(first.modelEnabled,false);assert.equal((await fetch(first.origin+'/dashboard/preferences',{signal:deadlines.signal})).status,200);command(['mcp','list'],1);await browserProof(initial,first);await stop(initial);phase('first-run-dashboard-cli-exclusion-clean-quit');
  const downloadStage=path.join(envelope,`models/.download-${'a'.repeat(32)}-${'b'.repeat(32)}.part`);await writeFile(downloadStage,'interrupted synthetic download',{mode:0o600});
  assert.equal(command(['cleanup-downloads'])[0].status,'model-download-cleanup-complete');await assert.rejects(lstat(downloadStage),{code:'ENOENT'});command(['cleanup-downloads']);phase('installed-native-download-cleanup-and-idempotence');
  const tokenFile=path.join(root,'mcp.token'),provision=command(['mcp','provision','--label','Installed fixture','--out',tokenFile])[0],token=(await readFile(tokenFile,'utf8')).trim();secrets.push(token);
  const editorFile=path.join(root,'editor.token'),editor=command(['mcp','provision','--label','Installed editor','--out',editorFile])[0],editorToken=(await readFile(editorFile,'utf8')).trim();secrets.push(editorToken);
  command(['mcp','permissions','--id',editor.result.id,'--capabilities','preferences:read,preferences:write,preferences:define','--targets','synthetic.*']);
  const listed=command(['mcp','list'])[0];assert.ok(JSON.stringify(listed).includes(provision.result.id));
  const run=launch(),ready=await run.event('ready');
  const mcp=await requestMcpSmoke(Number(new URL(ready.mcpOrigin).port),token,{jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'installed-smoke',version:'1'}}});assert.equal(mcp.status,200);
  const edit=await mcpClient(ready,editorToken);await edit('mutatePreferences',{operation:'CREATE_DEFINITION',definition:{slug:'synthetic.shared',description:'Installed fixture',valueType:'STRING',scope:'GLOBAL',isSensitive:false}});await edit('mutatePreferences',{operation:'SET_PREFERENCE',preference:{slug:'synthetic.shared',value:'"retained snapshot"'}});
  assert.equal((await edit('searchPreferences')).active.preferences.find(row=>row.slug==='synthetic.shared')?.value,'retained snapshot');
  const count=run.events.length;run.send('restart',ready.generation);const restarted=await run.event('ready',count);assert.notEqual(restarted.generation,ready.generation);assert.equal(restarted.mcpOrigin,ready.mcpOrigin);assert.equal((await fetch(restarted.origin+'/dashboard/preferences',{signal:deadlines.signal})).status,200);await stop(run);phase('installed-cli-mcp-and-explicit-fresh-restart');
  const renamed=command(['mcp','rename','--id',editor.result.id,'--label','Installed personal client'])[0].result;
  assert.deepEqual(renamed,{id:editor.result.id,label:'Installed personal client',generation:editor.result.generation});
  assert.equal(command(['mcp','list'])[0].result.find(client=>client.id===editor.result.id).label,renamed.label);
  const namedRun=launch(),namedReady=await namedRun.event('ready');
  assert.equal((await initializeMcp(namedReady,editorToken)).status,200);
  await browserProof(namedRun,namedReady,renamed,editorToken);await stop(namedRun);
  assert.deepEqual(command(['mcp','list'])[0].result.find(client=>client.id===editor.result.id).policy.capabilities,['preferences:read','preferences:define']);
  const permissionRestart=launch(),permissionReady=await permissionRestart.event('ready');
  const durableReader=await mcpClient(permissionReady,editorToken);
  assert.equal((await durableReader('searchPreferences')).active.preferences.find(row=>row.slug==='synthetic.shared')?.value,'retained snapshot');
  await durableReader('mutatePreferences',{operation:'SET_PREFERENCE',preference:{slug:'synthetic.shared',value:'"still denied"'}},true);
  await stop(permissionRestart);phase('installed-permissions-durable-restart-and-cli-compatibility');phase('installed-rename-durability-token-history-and-browser-presentation');
  const backup=command(['backup']).find(record=>record.status==='backup-complete');assert.ok(backup?.path);const before=JSON.parse(await readFile(path.join(envelope,'installation.json')));
  command(['mcp','revoke','--id',provision.result.id]);const rotatedFile=path.join(root,'rotated-editor.token');command(['mcp','rotate','--id',editor.result.id,'--out',rotatedFile]);const rotatedToken=(await readFile(rotatedFile,'utf8')).trim();secrets.push(rotatedToken);command(['mcp','grant','--id',editor.result.id,'--target','synthetic.shared','--action','READ','--effect','DENY']);
  const changed=launch(),changedReady=await changed.event('ready');assert.equal((await initializeMcp(changedReady,token)).status,401);assert.equal((await initializeMcp(changedReady,editorToken)).status,401);const restricted=await mcpClient(changedReady,rotatedToken);assert.equal((await restricted('searchPreferences')).active.preferences.some(row=>row.slug==='synthetic.shared'),false);await stop(changed);phase('post-backup-revocation-rotation-and-grant-denial');
  const restored=command(['restore','--from',backup.path]).find(record=>record.status==='restore-pending');assert.ok(restored?.storeId);const pending=JSON.parse(await readFile(path.join(envelope,'installation.json')));assert.equal(pending.selectedStore,before.selectedStore);assert.equal(pending.pendingRestore.storeId,restored.storeId);
  command(['mcp','list'],1);command(['--pending-store',restored.storeId,'mcp','revoke','--id',provision.result.id]);command(['activate-restore',restored.storeId],1);command(['activate-restore',restored.storeId,'--acknowledge-restored-authority']);
  const after=JSON.parse(await readFile(path.join(envelope,'installation.json')));assert.equal(after.selectedStore,restored.storeId);assert.equal(after.pendingRestore,null);
  const restoredRun=launch(),restoredReady=await restoredRun.event('ready');assert.equal((await initializeMcp(restoredReady,token)).status,401);assert.equal((await initializeMcp(restoredReady,rotatedToken)).status,401);const restoredClient=await mcpClient(restoredReady,editorToken);assert.equal((await restoredClient('searchPreferences')).active.preferences.find(row=>row.slug==='synthetic.shared')?.value,'retained snapshot');await stop(restoredRun);phase('acknowledged-restore-credential-and-grant-cutover-with-pending-revocation');
  const marker=path.join(envelope,'models/preservation-marker');await writeFile(marker,'owned fixture retained across replacement\n',{mode:0o600});
  const durableNames=['installation.json',`stores/${after.selectedStore}/identity/identity.json`,`stores/${after.selectedStore}/data/database.sqlite`,'models/preservation-marker'];
  const durable=async()=>Promise.all(durableNames.map(async name=>createHash('sha256').update(await readFile(path.join(envelope,name))).digest('hex')));
  const originalDurable=await durable(),runtimeEntry=path.join(bundle,'Contents/Resources/desktop/runtime/prepare-store.mjs'),held=path.join(root,'held-runtime.mjs');
  deadlines.begin('replacement');
  await deadlines.run(()=>rename(runtimeEntry,held));
  command(['mcp','list'],1);
  assert.deepEqual(await durable(),originalDurable);
  await deadlines.run(()=>rename(held,runtimeEntry));
  phase('interrupted-replacement-refuses-before-durable-state');

  await deadlines.run(()=>rename(bundle,path.join(root,'previous.app')));
  await installCopy();
  command(['mcp','list']);
  assert.deepEqual(await durable(),originalDurable);
  phase('complete-compatible-replacement-preserves-pair-and-assets');

  deadlines.begin('reinstall');
  await deadlines.run(()=>rm(bundle,{recursive:true}));
  assert.deepEqual(await durable(),originalDurable);
  await installCopy();
  command(['mcp','list']);
  assert.deepEqual(await durable(),originalDurable);
  retention.pin('Context Router.app');
  const reinstalled=launch(),reinstalledReady=await reinstalled.event('ready');
  assert.equal(reinstalledReady.mcpOrigin,ready.mcpOrigin);
  await stop(reinstalled);
  phase('app-only-uninstall-reinstall-preserves-durable-state');
  for(const owner of owners)for(const secret of secrets){assert.equal(owner.diagnostic.includes(secret),false);assert.equal(JSON.stringify(owner.events).includes(secret),false);}
  deadlines.complete();
  receipt.status='passed';
}catch(error){
  receipt.status='failed';
  receipt.failure={message:error.message,stage:deadlines.timings().at(-1).name};
  process.exitCode=1;
}finally{
  receipt.timings=deadlines.timings();
  // Always settle owned children, even after the test deadline expires.
  for(const cleanup of [()=>context?bounded(context.close(),5000,'Browser context cleanup deadline'):undefined,()=>browser?bounded(browser.close(),5000,'Browser cleanup deadline'):undefined])try{await cleanup();}catch(error){receipt.cleanup.push(error.message);}
  if(browserHandle)receipt.cleanup.push(...(await terminateAndReapJournaledNodeChild(browserHandle,'installed browser cleanup')).map(error=>error.message));
  for(const owner of owners)if(owner.child.exitCode===null&&owner.child.signalCode===null)try{await stop(owner);}catch(error){receipt.cleanup.push(error.message);}
  receipt.owners=owners.map(owner=>({pid:owner.child.pid,exitCode:owner.child.exitCode,signal:owner.child.signalCode,events:owner.events}));receipt.elapsedMs=elapsed();
  if(receipt.cleanup.length){receipt.status='failed';process.exitCode=1;}
  await writeFile(path.join(root,'receipt.json'),JSON.stringify(receipt,null,2)+'\n',{mode:0o600,flag:'wx',flush:true});
}
if(receipt.status==='passed'){
  await verifyCapturedArtifact(sourceBundle,sourceIdentity);
  retention.finish(sourceIdentity.files,()=>{
    assert.equal(readFileSync(receipt.sourcePayloadPath,'utf8'),sourceIdentityBytes);
    assert.equal(readFileSync(path.join(root,'receipt.json'),'utf8'),JSON.stringify(receipt,null,2)+'\n');
    assert.ok(!browserHandle&&!browser&&!context);
    for(const owner of owners){
      assert.equal(owner.child.exitCode,0);
      assert.equal(owner.child.signalCode,null);
      assert.equal(owner.events.at(-1)?.type,'stopped');
      assert.equal(owner.events.at(-1)?.outcome,'ok');
    }
    const journal=JSON.parse(readFileSync(path.join(envelope,'owner.json')));
    assert.equal(journal.lifecycle,'quiescent');
    assert.equal(journal.outcome,'ok');
    assert.equal(journal.generation,owners.at(-1).events.at(-1).generation);
    const state=JSON.parse(readFileSync(path.join(envelope,'installation.json')));
    assert.equal(state.setup,'ready');
    assert.equal(state.pendingRestore,null);
    if(state.version===2)assert.equal(state.pendingDemo,null);
  });
}
console.log(`Installed smoke: ${receipt.status}; ${path.join(root,'receipt.json')}`);
