import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildQaPlan, renderQaMarkdown } from './qa-plan.mjs';
import { verifyProject } from './verify.mjs';

const plan = { designIntent:{purpose:'act',product:'Queue',coreTask:'Review a case'} };
const item = { id:'open',route:'/inbox',viewports:['390px','320x700'],
  action:{role:'button',name:'Open A',key:'Enter'},
  expect:{role:'dialog',name:'Account A'},afterEscape:'focus-returns-to-trigger' };
const scenarios = {version:1,scenarios:[item,{...item,id:'review',route:'/review',viewports:['320'],
  action:{role:'button',name:'Review',key:'Enter'}}]};

test('scenarios drive their own route, width and outcome in the review',()=>{
  const qa=buildQaPlan(plan,{scenarios});
  assert.deepEqual(qa.routes,['/inbox','/review']);
  assert.equal(qa.interactions.cases.length,3);
  const md=renderQaMarkdown(qa);
  assert.match(md,/390x800/);
  assert.match(md,/Account A/);
  assert.match(md,/Review/);
});

for(const [problem,patch] of [
  ['repeated dimensions',{viewports:['390px','390x800']}],
  ['empty measurement list',{viewports:[]}],['unsafe path',{id:'../account'}],
  ['undeclared fixture',{fixture:'missing'}],['remote URL',{route:'https://example.com/pay'}],
  ['unsupported action',{action:{role:'button',name:'Open',key:'Script'}}],
  ['missing assertion',{expect:null}],
]){
  test('rejects '+problem+' before generating a scenario',()=>{
    assert.throws(()=>buildQaPlan(plan,{scenarios:{version:1,scenarios:[{...item,...patch}]}}),/scenario|fixture|viewport/i);
  });
}

test('required interaction fails closed on absent evidence and lists each untested size',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'interactions-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const report=await verifyProject({plan,scenarios,root,skip:['plan'],runId:'empty',require:['interaction']});
  assert.equal(report.ok,false);
  const check=report.checks.find(c=>c.id==='interaction');
  assert.equal(check.status,'fail');
  assert.equal(check.missing.length,3);
  assert.equal(check.passed,0);
});

test('a focused case carries only its own region and declared scrolling policy',()=>{
  const manifest={version:1,scenarios:[{...item,regions:[{id:'results',allowHorizontalScroll:true}]},scenarios.scenarios[1]]};
  const qa=buildQaPlan(plan,{scenarios:manifest});
  assert.deepEqual(qa.interactions.cases[0].regions,[{id:'results',allowHorizontalScroll:true}]);
  assert.deepEqual(qa.interactions.cases[2].regions,[]);
  assert.throws(()=>buildQaPlan(plan,{scenarios:{version:1,scenarios:[{...item,regions:[{id:'"'}]}]}}),/region/i);
});

test('a result for another build or a duplicated case cannot satisfy the current run',async t=>{
  const {mkdir,writeFile} = await import('node:fs/promises');
  const {createHash}=await import('node:crypto');
  const root=await mkdtemp(path.join(tmpdir(),'interactions-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const single={version:1,scenarios:[{...item,viewports:['320']}]};
  const dir=path.join(root,'.frontdesign/runs/abc');
  await mkdir(dir,{recursive:true});
  const base=path.join(dir,'open-320x800');
  const sha=s=>createHash('sha256').update(s).digest('hex');
  const {encodePng}=await import('./png-fixture.mjs');
  const png=encodePng(320,800,()=>[30,50,20]);
  const record={runId:'abc',buildId:'old',fingerprint:sha(JSON.stringify([plan,single])),id:'open-320x800',route:'/inbox',
    width:320,height:800,observed:item.expect,status:'pass',focusReturned:true,captureHash:sha(png)};
  await writeFile(base+'.json',JSON.stringify(record));
  await writeFile(base+'.png',png);
  const check=buildId=>verifyProject({root,plan,scenarios:single,skip:['plan'],runId:'abc',buildId,require:['interaction']});
  assert.equal((await check('new')).ok,false);
  assert.equal((await check('old')).ok,true);
  await writeFile(base+'.duplicate','reused');
  assert.equal((await check('old')).ok,false);
});
