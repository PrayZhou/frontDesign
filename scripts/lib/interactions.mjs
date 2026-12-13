import path from 'node:path';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseViewports } from './plan-policy.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const text = value => typeof value === 'string' && value.trim().length > 0;
const safeId = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/;

function target(value, action = false) {
  if (!text(value?.role) || !text(value.name) ||
      (action && (!['button','link'].includes(value.role) || !['click','Enter','Space'].includes(value.key)))) {
    throw new Error('Invalid scenario target. Supply an accessible role and name, and click, Enter or Space for actions.');
  }
  return {role:value.role, name:value.name, ...(action ? {key:value.key} : {})};
}

export function buildInteractions(plan, manifest) {
  if (manifest?.version !== 1 || !Array.isArray(manifest.scenarios) || !manifest.scenarios.length) {
    throw new Error('Expected a version 1 manifest with non-empty scenarios.');
  }
  const ids = new Set();
  const cases = [];
  for (const row of manifest.scenarios) {
    if (!text(row?.id) || !safeId.test(row.id) || ids.has(row.id.toLowerCase())) {
      throw new Error('Scenario IDs must be unique, file-safe strings.');
    }
    ids.add(row.id.toLowerCase());
    if (!text(row.route) || row.route.trim() !== row.route || /^(?:[a-z][\w+.-]*:|\/\/)|[\\\x00-\x1f]/i.test(row.route)) {
      throw new Error('Scenario routes must be local paths.');
    }
    if (!Array.isArray(row.viewports) || !row.viewports.length) throw new Error('Missing scenario viewports.');
    if (row.afterEscape !== undefined && row.afterEscape !== 'focus-returns-to-trigger') throw new Error('Unknown scenario afterEscape.');
    const fixtures = manifest.fixtures ?? {};
    let fixture = {};
    if (row.fixture !== undefined) {
      if (!text(row.fixture) || !Object.hasOwn(fixtures,row.fixture)) throw new Error('Unknown scenario fixture ' + row.fixture);
      fixture = fixtures[row.fixture];
      if (!fixture || (!fixture.ready && !fixture.steps?.length) || (fixture.steps !== undefined && !Array.isArray(fixture.steps))) {
        throw new Error('A fixture needs ready or an array of setup steps.');
      }
    }
    if (row.regions !== undefined && !Array.isArray(row.regions)) throw new Error('Expected scenario regions.');
    const regions = (row.regions ?? []).map(region => {
      if (!text(region?.id) || !safeId.test(region.id) ||
          (region.allowHorizontalScroll !== undefined && typeof region.allowHorizontalScroll !== 'boolean')) {
        throw new Error('Invalid scenario region.');
      }
      return {id:region.id,allowHorizontalScroll:region.allowHorizontalScroll === true};
    });
    const seen = new Set();
    for (const {width,height} of parseViewports(row.viewports)) {
      const id = row.id + '-' + width + 'x' + height;
      if (seen.has(id)) throw new Error('Duplicate scenario viewport ' + id);
      seen.add(id);
      cases.push({
        id, route:row.route, width, height, regions, fixture:row.fixture ?? null,
        steps:(fixture.steps ?? []).map(step => target(step,true)),
        ready:fixture.ready === undefined ? null : target(fixture.ready),
        action:target(row.action,true), expect:target(row.expect), restore:Boolean(row.afterEscape),
      });
    }
  }
  return {fingerprint:digest(JSON.stringify([plan,manifest])),cases};
}

export async function verifyInteractions({plan, scenarios, root, runId, buildId = null}) {
  const {fingerprint,cases} = buildInteractions(plan, scenarios);
  const missing = [];
  const failed = [];
  let passed = 0;
  if (runId !== undefined && (!text(runId) || !safeId.test(runId))) throw new Error('Invalid --run-id.');
  for (const item of cases) {
    if (!runId) {
      missing.push({id:item.id,reason:'Supply --run-id or FRONTDESIGN_RUN_ID.'});
      continue;
    }
    const base = path.join(root,'.frontdesign','runs',runId,item.id);
    try {
      if (existsSync(base + '.duplicate')) throw new Error('Duplicate case. Start a new run.');
      const result = JSON.parse(await readFile(base + '.json','utf8'));
      if ((result.buildId ?? null) !== buildId || result.runId !== runId || result.fingerprint !== fingerprint || result.id !== item.id ||
          result.width !== item.width || result.height !== item.height || result.route !== item.route) {
        failed.push({id:item.id,reason:'Stale or mismatched result.'});
      } else if (result.status !== 'pass' || result.observed?.name !== item.expect.name ||
                 result.observed?.role !== item.expect.role || (item.restore && result.focusReturned !== true)) {
        failed.push({id:item.id,expected:item.expect,observed:result.observed,reason:result.reason || 'Outcome mismatch.'});
      } else if (result.captureHash !== digest(await readFile(base + '.png'))) {
        failed.push({id:item.id,reason:'Screenshot checksum mismatch.'});
      } else passed++;
    } catch (error) {
      if (error.code === 'ENOENT') missing.push({id:item.id,reason:'Missing report or screenshot.'});
      else failed.push({id:item.id,reason:error.message});
    }
  }
  return {id:'interaction',status:passed === cases.length ? 'pass' : 'fail',runId,
    total:cases.length,passed,missing,failed};
}

// This spec is portable. The host supplies Playwright, its local base URL and deterministic data.
export function renderInteractionSpec(interactions) {
  return `import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const { fingerprint, cases } = ${JSON.stringify(interactions,null,2)};
const runId = process.env.FRONTDESIGN_RUN_ID;
const buildId = process.env.FRONTDESIGN_BUILD_ID ?? process.env.GITHUB_SHA ?? null;
if (!runId || !${safeId}.test(runId)) throw new Error('Set a fresh FRONTDESIGN_RUN_ID for this test run.');
const output = path.resolve('.frontdesign','runs',runId);

for (const item of cases) {
  test.describe(item.id, () => {
    test.use({ viewport: {width:item.width,height:item.height} });
    test('completes the task', async ({ page, baseURL, browser }) => {
      if (!baseURL) throw new Error('Configure a local test baseURL.');
      const url = new URL(item.route,baseURL);
      if (!(url.protocol === 'file:' && !url.host) &&
          !(['http:','https:'].includes(url.protocol) && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) {
        throw new Error('Run interactions only against a local test site.');
      }
      const base = path.join(output,item.id);
      await mkdir(output,{recursive:true});
      try {
        await writeFile(base+'.started','',{flag:'wx'});
      } catch (error) {
        if (error.code === 'EEXIST') await writeFile(base+'.duplicate','reused');
        throw error;
      }
      const result = {runId,buildId,fingerprint,id:item.id,route:item.route, browser:browser.version(),
        ...page.viewportSize(),status:'fail',observed:null,focusReturned:false,reason:'',captureHash:''};
      const find = target => page.getByRole(target.role,{name:target.name,exact:true});
      const activate = async target => {
        const control = find(target);
        await expect(control).toBeVisible();
        if (target.key === 'click') await control.click();
        else {
          for (let i=0; i<80; i++) {
            if (await control.evaluate(el=>el.matches(':focus'))) break;
            await page.keyboard.press('Tab');
          }
          await expect(control).toBeFocused();
          await page.keyboard.press(target.key);
        }
        return control;
      };
      try {
        await page.goto(url.href);
        for (const step of item.steps) await activate(step);
        if (item.ready) await expect(find(item.ready)).toBeVisible();
        for (const region of item.regions) {
          const box = page.locator('[data-qa-region="' + region.id + '"]');
          await expect(box).toBeVisible();
          if (!region.allowHorizontalScroll) {
            expect(await box.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
          }
        }
        expect(await page.evaluate(()=>document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
        const outcome = find(item.expect);
        await expect(outcome).toBeHidden();
        const trigger = await activate(item.action);
        await expect(outcome).toBeVisible();
        result.observed = item.expect;
        await page.evaluate(()=>document.fonts.ready);
        const image = await page.screenshot({animations:'disabled'});
        await writeFile(base+'.png',image,{flag:'wx'});
        result.captureHash = createHash('sha256').update(image).digest('hex');
        if (item.restore) {
          await page.keyboard.press('Escape');
          await expect(outcome).toBeHidden();
          await expect(trigger).toBeFocused();
          result.focusReturned = true;
        }
        result.status = 'pass';
      } catch (error) {
        result.reason = String(error).slice(0,900);
        if (!result.observed) {
          const visible = page.getByRole(item.expect.role).first();
          if (await visible.isVisible().catch(()=>false)) result.observed = {snapshot:await visible.ariaSnapshot().catch(()=>null)};
        }
        throw error;
      } finally {
        await writeFile(base+'.json',JSON.stringify(result,null,2),{flag:'wx'});
      }
    });
  });
}
`;
}
