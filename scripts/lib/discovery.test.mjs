import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { queryProject, queryRegistryFile } from './component-query.mjs';
import { searchPlan } from './inspiration-planner.mjs';
import { inspectShell } from './shell-inspector.mjs';

async function fixture(t, files) {
  const root = await mkdtemp(path.join(tmpdir(), 'discovery-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  return root;
}

test('Chinese aliases resolve to real filenames, never invented results', async t => {
  const pairs = [['数据表格','data-table'],['对话框','dialog'],['搜索框','search-input'],
    ['分页','pagination'],['单选按钮组','radio-group'],['折线图','line-chart'],
    ['日期选择器','date-picker'],['侧边栏','sidebar'],['开关','switch'],['进度条','progress'],
    ['下拉菜单','dropdown-menu'],['面包屑','breadcrumb']];
  const root = await fixture(t, Object.fromEntries(pairs.map(([,name]) => ['components/'+name+'.tsx', ''])));
  for (const [query, name] of pairs) {
    const result = await queryProject(root,query);
    assert.equal(result.query,query);
    assert.equal(result.candidates[0]?.name,name);
    assert.ok(result.candidates[0].match.terms.length);
  }
  assert.equal((await queryProject(root,'订单 DataTable 表格')).candidates[0]?.name,'data-table');
  assert.deepEqual((await queryProject(root,'不明控件')).candidates,[]);
  assert.deepEqual((await queryProject(root,'按钮')).candidates,[]);
});

test('registry aliases do not rewrite candidate names or installation parameters', async t => {
  const root = await fixture(t, { 'registry.json':'[{"name":"dialog"}]' });
  const result = await queryRegistryFile(path.join(root,'registry.json'),'弹窗');
  assert.equal(result.candidates[0]?.installCommand,'npx shadcn@latest add dialog');
});

test('exact name after 200 components stays discoverable', async t => {
  const files = Object.fromEntries(Array.from({length:210}, (_,i)=>['components/aa'+i+'.tsx','']));
  const root = await fixture(t, {...files, 'components/zebra.tsx':"import 'sonner';"});
  const result = await queryProject(root,'zebra');
  assert.deepEqual(result.candidates[0]?.dependencies,['sonner']);
});

test('same name in different folders keeps distinct identities and local aliases stay out of packages', async t => {
  const root = await fixture(t, {
    'tsconfig.json': JSON.stringify({compilerOptions:{paths:{'@app/*':['./src/*']}}}),
    'components/a/card.tsx':"import '@/lib/utils'; import '@app/ui/button'; import '@scope/widgets';",
    'components/b/card.tsx':'',
  });
  const {candidates} = await queryProject(root,'card');
  assert.equal(new Set(candidates.map(c=>c.id)).size,2);
  assert.deepEqual(candidates.flatMap(c=>c.dependencies),['@scope/widgets']);
});

test('Chinese design briefs keep meaningful domain terms', () => {
  const result = searchPlan({brief:'为运营团队设计一个响应式数据分析工作台',channel:'inspiration'});
  const terms = result.queries.map(q=>q.text.split(' ')[0]);
  assert.ok(terms.includes('工作台') && terms.includes('数据分析'),terms.join(','));
});

test('co-located modules are not Next routes', async t => {
  const root = await fixture(t, {'src/app/homepage.tsx':'','src/app/settings/page.tsx':'','src/app/notroute.ts':''});
  assert.deepEqual((await inspectShell(root)).routes.map(r=>r.path),['/settings']);
});
