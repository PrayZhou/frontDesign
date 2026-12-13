import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validateComponentPlan } from './plan-validator.mjs';
import { buildQaPlan, renderPlaywrightSpec } from './qa-plan.mjs';
import { verifyProject } from './verify.mjs';
import { collectDesignTokens } from './project-inspector.mjs';
import { inspectBundle } from './bundle-budget.mjs';

const plan = () => JSON.parse(readFileSync(new URL('./fixtures/component-plan.json',import.meta.url)));
function project(t) {
  const root = mkdtempSync(path.join(tmpdir(),'quality-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  mkdirSync(path.join(root,'dist/assets'),{recursive:true});
  return root;
}
for (const [code,change] of [
  ['inspiration-source-as-candidate', p=>p.regions[0].selection.source='dribbble.com'],
  ['new-dependencies-budget', p=>p.dependencies.push({name:'demo',reason:'demo',new:true})],
  ['invalid-performance-budget', p=>p.designIntent.performanceBudget.maxCssKb=-5],
  ['invalid-performance-budget', p=>p.designIntent.performanceBudget.maxNewDependencies=0.5],
  ['invalid-viewport', p=>p.designIntent.visualQaTargets.viewports=['phone']],
  ['invalid-viewport', p=>p.designIntent.visualQaTargets.viewports=['320',null]],
]) {
  test('plan validation, QA generation and verification share '+code+' for '+change,async t=>{
    const p = plan();
    change(p);
    assert.ok(validateComponentPlan(p).errors.some(e=>e.code===code));
    assert.throws(()=>buildQaPlan(p),new RegExp(code));
    const report = await verifyProject({plan:p,root:project(t)});
    assert.equal(report.ok,false);
    assert.ok(report.checks[0].errors.some(e=>e.code===code));
  });
}

test('390px is measured as a 390px viewport in both generated formats',()=>{
  const p=plan();
  p.designIntent.visualQaTargets.viewports=['390px','320px × 700px'];
  const qa=buildQaPlan(p);
  assert.deepEqual(qa.sizes.map(v=>[v.width,v.height]),[[390,800],[320,700]]);
  assert.match(renderPlaywrightSpec(qa),/width: 390, height: 800/);
});

test('different routes cannot overwrite the same screenshot',()=>{
  const qa=buildQaPlan(plan(),{routes:['/settings/profile','/settings-profile','/','/root','/详情']});
  assert.equal(new Set(qa.routeIds).size,5);
  assert.throws(()=>buildQaPlan(plan(),{routes:['/','/']}),/duplicate/i);
});

test('the dark override of an aliased foreground fails contrast in plan, QA and CLI',t=>{
  const p=plan();
  p.designIntent.contrastPairs=[{foreground:'foreground',background:'background'}];
  const css=':root {--ink:#111;--foreground:var(--ink);--background:#fff} .dark {--ink:#222;--background:#222}';
  const designTokens=collectDesignTokens([css]);
  const errors=validateComponentPlan(p,{project:{designTokens}}).errors;
  assert.ok(errors.some(e=>e.code==='contrast-below-target' && e.message.includes('dark')));
  const pairs=buildQaPlan(p,{designTokens}).contrastPairs;
  assert.ok(pairs.some(pair=>pair.pass));
  assert.ok(pairs.some(pair=>!pair.pass && pair.label.includes('dark') && pair.ratio===1));
  const root=project(t);
  writeFileSync(path.join(root,'theme.css'),css);
  const cli=spawnSync(process.execPath,['scripts/check-contrast.mjs','--root',root,'--pairs','foreground:background','--json'],{encoding:'utf8'});
  assert.equal(cli.status,1);
  assert.deepEqual(JSON.parse(cli.stdout).summary,{total:2,passed:1,failed:1});
});

test('zero budgets apply before KB rounding, including sub-0.05KB assets',async t=>{
  const root=project(t);
  writeFileSync(path.join(root,'dist/assets/a.css'),'a{}');
  writeFileSync(path.join(root,'dist/assets/a.js'),'1');
  const report=await inspectBundle({root,budgets:{cssKb:0,jsKb:0}});
  assert.equal(report.violations.length,2);
  assert.ok(report.violations.every(v=>v.actualKb>0));
});

test('unknown first load is visible, required first load blocks, optional totals remain useful',async t=>{
  const root=project(t);
  writeFileSync(path.join(root,'dist/assets/a.js'),'console.log(123)');
  const p=plan();
  const bundle=async require=>(await verifyProject({plan:p,root,require})).checks.find(c=>c.id==='bundle');
  assert.equal((await bundle([])).status,'warn');
  assert.equal((await bundle(['bundle'])).status,'fail');
  delete p.designIntent.performanceBudget.maxFirstLoadKb;
  assert.equal((await bundle(['bundle'])).status,'pass');
});

test('strict mode blocks plan warnings without changing require semantics', async t=>{
  const p=plan();
  p.designIntent.principles=['One'];
  const opts={root:project(t),plan:p,require:['plan']};
  assert.equal((await verifyProject(opts)).ok,true);
  assert.equal((await verifyProject({...opts,strict:true})).ok,false);
});

test('a CSS-only plan applies the same declared limits in both entry points',async t=>{
  const root=project(t);
  writeFileSync(path.join(root,'dist/assets/app.css'),'body{color:red}');
  const p=plan();
  delete p.designIntent.performanceBudget.maxFirstLoadKb;
  const file=path.join(root,'plan.json');
  writeFileSync(file,JSON.stringify(p));
  const cli=spawnSync(process.execPath,['scripts/bundle-budget.mjs','--root',root,'--plan',file,'--json'],{encoding:'utf8'});
  const bundle=(await verifyProject({root,plan:p,require:['bundle']})).checks.find(c=>c.id==='bundle');
  assert.equal(cli.status,0,cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout).budgets,JSON.parse(JSON.stringify(bundle.budgets)));
});

test('invalid standalone plan budgets stop before measurement',async t=>{
  const root=project(t);
  writeFileSync(path.join(root,'dist/assets/app.css'),'body{color:red}');
  const file=path.join(root,'bad.json');
  writeFileSync(file,JSON.stringify({designIntent:{performanceBudget:{maxCssKb:'80'}}}));
  const cli=spawnSync(process.execPath,['scripts/bundle-budget.mjs','--root',root,'--plan',file],{encoding:'utf8'});
  assert.equal(cli.status,2);
  assert.match(cli.stderr,/maxCssKb/);
});
