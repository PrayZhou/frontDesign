import { createHash } from 'node:crypto';
import { auditPlan } from './inspiration-planner.mjs';

export function parseViewport(value) {
  const match = typeof value === 'string' && value.trim().match(/^(\d+)(?:px)?(?:\s*[x×]\s*(\d+)(?:px)?)?$/i);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2] ?? 800);
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)) return null;
  const name = width >= 1200 ? 'desktop' : width >= 768 ? 'tablet' : width >= 360 ? 'mobile' : 'narrow';
  return { name, width, height };
}

export function parseViewports(values) {
  const used = new Map();
  return values.map(value => {
    const size = parseViewport(value);
    if (!size) throw new Error('Invalid viewport ' + JSON.stringify(value));
    const count = (used.get(size.name) ?? 0) + 1;
    used.set(size.name, count);
    return { ...size, name: count === 1 ? size.name : size.name + '-' + count };
  });
}

export function routeIds(routes) {
  if (new Set(routes).size !== routes.length) throw new Error('Duplicate QA route.');
  const names = routes.map(route => route.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'root');
  const keys = names.map(name => name.toLowerCase());
  const ids = names.map((name,i) => keys.indexOf(keys[i]) === keys.lastIndexOf(keys[i]) ? name
    : name + '-' + createHash('sha256').update(routes[i]).digest('hex').slice(0,10));
  if (new Set(ids.map(id => id.toLowerCase())).size !== ids.length) throw new Error('Duplicate capture ID.');
  return ids;
}

// Shared by full validation and by the framework-independent QA emitter.
export function planPolicyErrors(plan) {
  const errors = auditPlan(plan).violations;
  const budget = plan?.designIntent?.performanceBudget;
  for (const field of ['maxNewDependencies','maxFirstLoadKb','maxCssKb']) {
    const value = budget?.[field];
    if (value === undefined) continue;
    const count = field === 'maxNewDependencies';
    const path = '/designIntent/performanceBudget/' + field;
    if (!Number.isFinite(value) || value < 0 || (count && !Number.isSafeInteger(value))) {
      errors.push({code:'invalid-performance-budget',path,message:count ? 'Use a nonnegative integer.' : 'Use a nonnegative KB limit.'});
    } else if (count && Array.isArray(plan.dependencies)) {
      const added = new Set(plan.dependencies.filter(d => d?.new === true && typeof d.name === 'string').map(d => d.name.trim()).filter(Boolean));
      if (added.size > value) errors.push({code:'new-dependencies-budget',path,
        message:`Planned ${added.size} new dependencies, limit ${value} (${[...added].join(', ')}).`});
    }
  }
  const values = plan?.designIntent?.visualQaTargets?.viewports;
  const path = '/designIntent/visualQaTargets/viewports';
  if (values !== undefined) {
    if (!Array.isArray(values) || !values.length) {
      errors.push({code:'invalid-viewport',path,message:'Expected a nonempty array of viewport strings.'});
    } else values.forEach((value,index) => {
      if (!parseViewport(value)) errors.push({code:'invalid-viewport',path:path+'/'+index,message:'Use a positive width or width × height, e.g. 390px or 390x844.'});
    });
  }
  return errors;
}
