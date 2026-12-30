import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fixture} from './supervisor-fixture.mjs';

export function editedFixture(t, variant, edit) {
  return fixture(t, variant, edit);
}
export async function replace(file,before,after){
  const source=await readFile(file,'utf8');if(!source.includes(before))throw new Error('Missing fixture insertion point');
  await writeFile(file,source.replace(before,after));
}
export async function journal(f){const j=JSON.parse(await readFile(path.join(f.envelope,'owner.json')));f.acceptQuiescent(j);return j;}
