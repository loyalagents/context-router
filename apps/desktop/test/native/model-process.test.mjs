import assert from 'node:assert/strict';import test from 'node:test';
import {spawnSync} from 'node:child_process';import {readFile,writeFile,copyFile} from 'node:fs/promises';import path from 'node:path';
import {replace,journal} from '../fixtures/revision-fixture.mjs';import {lifecycleFixture,ended} from '../fixtures/supervisor-fixture.mjs';
const name='Qwen3.5-9B-Q4_K_M.gguf';
async function waitForModel(file){
  const deadline=performance.now()+5000;
  for(;;){
    const events=await readFile(file,'utf8').catch(error=>{
      if(error.code!=='ENOENT')throw error;
      return '';
    });
    if(events.endsWith('\nhandler-ready\n'))return events;
    assert.ok(performance.now()<deadline,'model SIGTERM handler readiness deadline');
    await new Promise(r=>setTimeout(r,10));
  }
}
for(const [variant,label] of [[0,'normal'],[1,'early-exit'],[2,'ignore-term']])test(`guardian owns model ${label}, descriptors and ordered shutdown`,async t=>{
  const f=await lifecycleFixture(t,'normal',async(runtime,f)=>{
    const exe=path.resolve(runtime,'../../model/llama-server');const r=spawnSync('/usr/bin/clang',['-Wall','-Wextra',`-DMODEL_VARIANT=${variant}`,path.resolve(import.meta.dirname,'../fixtures/model-process.c'),'-o',exe],{encoding:'utf8',timeout:20000});assert.equal(r.status,0,r.stderr);
    for(const entry of ['prepare','application'])await replace(path.join(runtime,`${entry}.mjs`),'modelEnabled:false','modelEnabled:true');
    await replace(path.join(runtime,'application.mjs'),"if(cap.role==='application'", "if(command==='model-unavailable')fs.writeFileSync(path.join(cap.envelope,'models','invalidated'),'yes');if(command==='unlock')void control.send('unlock',{origin:'http://127.0.0.1:'+process.argv[2],unlockFile});if(cap.role==='application'");
    await replace(path.join(runtime,'application.mjs'),"await control.stopped;await control.send('drained');",`await control.stopped;fs.writeFileSync(path.join(cap.envelope,'models',${JSON.stringify(name+'.app-drained')}),'yes');await control.send('drained');`);
  });
  const run=f.launch(),ready=await run.event('ready');
  if(variant===1){assert.equal((await run.event('model-status')).state,'unavailable');run.send('unlock',ready.generation);await run.event('unlock');assert.equal(await readFile(path.join(f.envelope,'models','invalidated'),'utf8'),'yes');}
  else await waitForModel(path.join(f.envelope,'models',name+'.fixture-events'));
  const start=performance.now();run.send('quit',ready.generation);
  let result;if(variant===2){let timer;try{result=await Promise.race([run.child.ended,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('model escalation deadline')),27000);})]);}finally{clearTimeout(timer);}}else result=await ended(run.child);
  assert.deepEqual(result,[0,null]);assert.equal((await journal(f)).outcome,'ok');const events=await readFile(path.join(f.envelope,'models',name+'.fixture-events'),'utf8');assert.ok(events.startsWith('fd3-only\n'));assert.ok(!events.includes('before-drain'));
  if(variant!==1)assert.ok(events.includes('term-after-drain'));if(variant===2)assert.ok(performance.now()-start>=19000&&performance.now()-start<27000);
});
test('actual application entrypoint invalidates model admission and preserves unlock service',async t=>{
  const f=await lifecycleFixture(t,'normal',async(runtime,f)=>{
    await copyFile(path.resolve(import.meta.dirname,'../../runtime/demo-claude.mjs'),path.join(runtime,'demo-claude.mjs'));
    await copyFile(path.resolve(import.meta.dirname,'../../runtime/application.mjs'),path.join(runtime,'application.mjs'));
    await writeFile(path.join(runtime,'managed.mjs'),`import fs from 'node:fs';import path from 'node:path';import {openManagedControl} from './control.mjs';let cap;
export const authority={revokeManagedAdmission(){},invalidateManagedModel(){fs.writeFileSync(path.join(cap.envelope,'models','invalidated'),'yes');}};
export const nativeOwners={async waitForNativeOwners(){}};export const webRoot=import.meta.dirname;
export const readPrivate=()=>JSON.stringify({version:1,modelEnabled:false,port:3232});
export async function admit(role,onCommand){cap=JSON.parse(fs.readFileSync(4));fs.closeSync(4);return {configuration:{},session:'fixture',exports:'fixture',control:await openManagedControl(cap.generation,{onStop(){},onCommand})};}
export function backend(name){if(name==='next')return ()=>({async prepare(){},getRequestHandler(){return ()=>{};},async close(){}});return {async createLocalUiApplication(){return {port:Number(process.argv[2]),mcpPort:Number(process.argv[3]),issueUnlock(){const file=path.join(cap.envelope,'exports',cap.generation,'unlock-aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa.token');fs.writeFileSync(file,'fixture',{mode:0o600});return {path:file};},async close(){}};}};}`);
  });
  const run=f.launch(),ready=await run.event('ready');run.send('model-unavailable',ready.generation);run.send('unlock',ready.generation);await run.event('unlock');assert.equal(await readFile(path.join(f.envelope,'models','invalidated'),'utf8'),'yes');run.send('quit',ready.generation);assert.deepEqual(await ended(run.child),[0,null]);
});

test('demo model transitions settle each old process and preserve weights while session keys change',async t=>{
 const f=await lifecycleFixture(t,'normal',async runtime=>{
  const exe=path.resolve(runtime,'../../model/llama-server');const built=spawnSync('/usr/bin/clang',['-Wall','-Wextra','-Werror','-DMODEL_VARIANT=0','-DMODEL_SESSION_EVIDENCE',path.resolve(import.meta.dirname,'../fixtures/model-process.c'),'-o',exe],{encoding:'utf8',timeout:20000});assert.equal(built.status,0,built.stderr);
  for(const entry of ['prepare','application'])await replace(path.join(runtime,`${entry}.mjs`),'modelEnabled:false','modelEnabled:true');
  await replace(path.join(runtime,'prepare.mjs'),"await control.send('prepared'",`fs.writeFileSync(path.join(cap.envelope,'sessions',cap.generation,'api-key.txt'),cap.nonce,{mode:0o600});await control.send('prepared'`);
  await replace(path.join(runtime,'application.mjs'),"await control.stopped;await control.send('drained');",`await control.stopped;fs.writeFileSync(path.join(cap.envelope,'sessions',cap.generation,'api-key.txt.app-drained'),'yes');await control.send('drained');`);
 });
 const run=f.launch();let ready=await run.event('ready');
 const retained=path.join(f.envelope,'models',name);await writeFile(retained,'owned retained fixture bytes',{mode:0o600});
 const sessions=[];
 async function observe(){
  const key=path.join(f.envelope,'sessions',ready.generation,'api-key.txt'),file=key+'.events';
  const events=await waitForModel(file);
  assert.match(events,/^fd3-only\npid:\d+\n/);
  const value={key,file,pid:Number(events.match(/pid:(\d+)/)[1]),secret:await readFile(key,'utf8'),generation:ready.generation};
  sessions.push(value);return value;
 }
 let previous=await observe();
 for(const command of ['enter-demo','restart','reset-demo','leave-demo']){
  const after=run.events.length;run.send(command,ready.generation);ready=await run.event('ready',after);
  assert.equal(ready.modelEnabled,true);assert.throws(()=>process.kill(previous.pid,0),{code:'ESRCH'});
  const events=await readFile(previous.file,'utf8');assert.match(events,/term-after-drain/);assert.doesNotMatch(events,/before-drain/);
  const next=await observe();assert.notEqual(next.generation,previous.generation);assert.notEqual(next.secret,previous.secret);previous=next;
  assert.equal(await readFile(retained,'utf8'),'owned retained fixture bytes');
 }
 run.send('quit',ready.generation);assert.deepEqual(await ended(run.child),[0,null]);assert.throws(()=>process.kill(previous.pid,0),{code:'ESRCH'});assert.match(await readFile(previous.file,'utf8'),/term-after-drain/);
 assert.equal(new Set(sessions.map(s=>s.generation)).size,5);
});

test('demo model loss invalidates AI while the admitted dashboard can still issue unlocks',async t=>{
 const f=await lifecycleFixture(t,'normal',async runtime=>{
  const built=spawnSync('/usr/bin/clang',['-Wall','-Wextra','-Werror','-DMODEL_VARIANT=1','-DMODEL_SESSION_EVIDENCE',path.resolve(import.meta.dirname,'../fixtures/model-process.c'),'-o',path.resolve(runtime,'../../model/llama-server')],{encoding:'utf8',timeout:20000});assert.equal(built.status,0,built.stderr);
  for(const entry of ['prepare','application'])await replace(path.join(runtime,`${entry}.mjs`),'modelEnabled:false',"modelEnabled:cap.mode==='demo'");
  await replace(path.join(runtime,'application.mjs'),"if(cap.role==='application'", "if(command==='model-unavailable')fs.writeFileSync(path.join(cap.envelope,'models','invalidated'),'yes');if(command==='unlock')void control.send('unlock',{origin:'http://127.0.0.1:'+process.argv[2],unlockFile});if(cap.role==='application'");
 });
 const run=f.launch(),personal=await run.event('ready'),after=run.events.length;run.send('enter-demo',personal.generation);
 const demo=await run.event('ready',after);assert.equal(demo.modelEnabled,true);assert.equal((await run.event('model-status',after)).state,'unavailable');
 run.send('unlock',demo.generation);assert.equal((await run.event('unlock',after)).generation,demo.generation);
 assert.equal(await readFile(path.join(f.envelope,'models','invalidated'),'utf8'),'yes');
 run.send('quit',demo.generation);assert.deepEqual(await ended(run.child),[0,null]);assert.equal((await journal(f)).outcome,'ok');
});
