import assert from 'node:assert/strict';import test from 'node:test';
import {spawnSync} from 'node:child_process';import {mkdtemp,readFile,rm} from 'node:fs/promises';import path from 'node:path';
import { clang, suiteDriver } from '../fixtures/suite-driver.mjs';

const native = path.resolve(import.meta.dirname, '../../native');
const copyDriver = suiteDriver(output => {
  const object = path.join(path.dirname(output), 'envelope.o');
  const flags = ['-Wall', '-Wextra', '-Werror', '-fobjc-arc', '-I', native];
  clang([...flags, '-c', '-Dflock=CRTestFlock', path.join(native, 'envelope.m'), '-o', object]);
  clang([...flags, '-framework', 'Foundation', '-framework', 'Security', object,
    path.resolve(import.meta.dirname, '../fixtures/lock-contender.m'), path.join(native, 'package.m'), '-o', output]);
});

for(const variant of ['transient','persistent','inode','journal'])test(`final lock proof handles ${variant} independent contender`,async t=>{
  const top=await mkdtemp('/private/tmp/desktop-lock-contender-');t.after(()=>rm(top,{recursive:true,force:true}));
  const exe = copyDriver(path.join(top, 'driver')), root = path.join(top, 'managed-v1');
  const r=spawnSync(exe,[root,variant],{env:{},encoding:'utf8',timeout:5000});assert.equal(r.status,0,r.stderr);const result=JSON.parse(r.stdout);
  assert.equal(result.contended,true);
  assert.equal(result.acquired,variant!=='persistent');
  assert.equal(result.completed,variant==='transient');const journal=JSON.parse(await readFile(path.join(root,'owner.json')));assert.equal(journal.lifecycle,variant==='transient'?'quiescent':'active');
  if(variant==='transient')assert.ok(result.elapsed>=0.08&&result.elapsed<1);if(variant==='persistent')assert.ok(result.elapsed>=0.24&&result.elapsed<1);
});
