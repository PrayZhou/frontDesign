import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, access, mkdir } from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {inspectProject} from './project-inspector.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(),'design-memory-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file = name => path.join(root,name);
  await writeFile(file('DESIGN.md'),'# Manual brand guide');
  await writeFile(file('theme.css'),':root{--gap:8px}');
  const run = async (decisions, ...args) => {
    if (decisions) await writeFile(file('proposal.json'),JSON.stringify({decisions}));
    const command = spawnSync(process.execPath,['scripts/design-context.mjs','--root',root,'--json',
      ...(decisions ? ['--propose',file('proposal.json')] : []),...args],{encoding:'utf8'});
    assert.equal(command.status,0,command.stderr);
    return JSON.parse(command.stdout);
  };
  return {root,file,run};
}
const global={key:'spacing',value:'8px',source:'Approved brand guide',confirmed:true,token:'--gap'};
const local={key:'spacing',value:'12px',source:'Approved receipt exception',confirmed:true,route:'/receipt'};

test('preview never writes and inferred preferences never become confirmed memory',async t=>{
  const {file,run}=await fixture(t);
  const list=[global,{key:'mood',value:'fun',source:'inferred',confirmed:false}];
  const preview=await run(list);
  assert.equal(preview.proposed.length,1);
  assert.equal(preview.excluded.length,1);
  await assert.rejects(access(file('.frontdesign/context.json')),{code:'ENOENT'});
  await run(list,'--apply');
  assert.deepEqual((await run()).effective.map(d=>d.key),['spacing']);
  assert.equal(await readFile(file('DESIGN.md'),'utf8'),'# Manual brand guide');
});

test('new sessions merge exact route overrides and detect source drift',async t=>{
  const {run,file,root}=await fixture(t);
  await run([global,local],'--apply');
  assert.equal((await run(null,'--route','/receipt')).effective[0].value,'12px');
  assert.equal((await run(null,'--route','/other')).effective[0].value,'8px');
  assert.ok((await inspectProject(root)).designSources.includes('DESIGN.md'));
  await writeFile(file('theme.css'),':root{--gap:9px}');
  const current=await run();
  assert.equal(current.stale.length,1);
  assert.deepEqual(current.effective,[]);
  assert.equal((await run(null,'--route','/receipt')).effective[0].value,'12px');
});

test('an unacknowledged conflict cannot silently overwrite the approved choice',async t=>{
  const {run}=await fixture(t);
  await run([local],'--apply');
  const next={...local,value:'14px'};
  assert.equal((await run([next])).conflicts.length,1);
  assert.equal((await run(null,'--route','/receipt')).effective[0].value,'12px');
  await run([{...next,previous:'12px'}],'--apply');
  assert.equal((await run(null,'--route','/receipt')).effective[0].value,'14px');
});

test('QA list includes only decisions for that route and omits stale components',async t=>{
  const {root,file,run}=await fixture(t);
  await mkdir(file('components'));
  await writeFile(file('components/Card.tsx'),'export function Card(){}');
  await run([global,local,{key:'card',value:'approved shell',component:'components/Card.tsx',source:'review',confirmed:true}],'--apply');
  await writeFile(file('brief.json'),JSON.stringify({designIntent:{purpose:'explore'}}));
  const render=()=>spawnSync(process.execPath,['scripts/visual-qa-plan.mjs','--root',root,'--file',file('brief.json'),'--route','/receipt'],{encoding:'utf8'}).stdout;
  assert.match(render(),/12px/);
  assert.match(render(),/approved shell/);
  await rm(file('components/Card.tsx'));
  assert.doesNotMatch(render(),/approved shell/);
});
