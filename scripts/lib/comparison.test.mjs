import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {encodePng} from './png-fixture.mjs';

async function compare(t,width) {
  const dir=await mkdtemp(path.join(tmpdir(),'choices-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=name=>path.join(dir,name);
  await writeFile(file('a.png'),encodePng(20,30,()=>[12,13,14]));
  await writeFile(file('b.png'),encodePng(width,30,()=>[15,16,17]));
  await writeFile(file('source.json'),JSON.stringify({
    title:'Review </script><script>bad()</script>',material:'Fixed accounts',
    a:{name:'Queue',tradeoff:'Order first'},b:{name:'Recommendation',tradeoff:'Identity first'},
    pairs:[{a:'a.png',b:'b.png'}],
  }));
  const result=spawnSync(process.execPath,['scripts/compare-designs.mjs','--file',file('source.json'),'--out',file('out.html')],{encoding:'utf8'});
  return {result,file};
}

test('an offline comparison embeds both approved local frames and escapes user text',async t=>{
  const {result,file}=await compare(t,20);
  assert.equal(result.status,0,result.stderr);
  const html=await readFile(file('out.html'),'utf8');
  assert.equal(html.match(/data:image\/png;base64,/g).length,2);
  assert.doesNotMatch(html,/<script>bad/);
  assert.match(html,/Fixed accounts/);
  assert.match(html,/20 × 30/);
});
test('a mismatched pair blocks misleading side-by-side review',async t=>{
  const {result}=await compare(t,21);
  assert.equal(result.status,2);
  assert.match(result.stderr,/size|dimensions/);
});
