import { mkdir, readFile, writeFile, unlink, rename, lstat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { themeSets } from './contrast.mjs';

const text = value => typeof value === 'string' && Boolean(value.trim());
const keyOf = row => JSON.stringify([row.route ?? null, row.key]);

function validate(rows) {
  if (!Array.isArray(rows)) throw new Error('Expected a decisions array.');
  const seen = new Set();
  for (const row of rows) {
    if (![row?.key,row?.source,row?.value].every(text) ||
        ['token','component','theme','route','previous'].some(k => row[k] !== undefined && !text(row[k]))) {
      throw new Error('Decisions need a key, value, source and non-empty optional fields.');
    }
    if (seen.has(keyOf(row))) throw new Error('Duplicate decision in one scope: ' + row.key);
    seen.add(keyOf(row));
  }
}

function staleReason(row, project) {
  if (row.token) {
    const themes = themeSets(project.designTokens);
    const theme = themes.find(t => t.name === (row.theme ?? 'default'));
    const token = theme?.variables.find(v => v.name === row.token);
    if (!token || token.value !== row.value) return 'Token changed or unresolved: ' + row.token;
  }
  if (row.component && !project.components.some(c => c.path === row.component)) {
    return 'Component path no longer discovered: ' + row.component;
  }
  return null;
}

export function resolveContext(rows, project, route) {
  const chosen = new Map();
  for (const row of rows) if (!row.route) chosen.set(row.key,row);
  for (const row of rows) if (route && row.route === route) chosen.set(row.key,row);
  const effective = [];
  const stale = [];
  for (const row of chosen.values()) {
    const reason = staleReason(row,project);
    if (reason) stale.push({key:row.key,reason});
    else effective.push(row);
  }
  return {route:route ?? null, effective, stale};
}

export async function readDecisions(root) {
  const dir = path.join(root,'.frontdesign');
  const file = path.join(dir,'context.json');
  let content;
  try {
    if (!(await lstat(dir)).isDirectory() || !(await lstat(file)).isFile()) throw new Error('Expected a local context file.');
    content = await readFile(file,'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const data = JSON.parse(content);
  if (data.version !== 1) throw new Error('Unsupported design context version.');
  validate(data.decisions);
  return data.decisions.filter(row => row.confirmed === true && row.source !== 'inferred');
}

export async function designContext(project, {route,proposal,apply=false} = {}) {
  if (apply && !proposal) throw new Error('--apply needs --propose.');
  const dir = path.join(project.root,'.frontdesign');
  const lock = path.join(dir,'context.lock');
  if (apply) {
    await mkdir(dir,{recursive:true});
    if (!(await lstat(dir)).isDirectory()) throw new Error('Expected a local context directory.');
    await writeFile(lock,'',{flag:'wx'});
  }
  try {
    const rows = await readDecisions(project.root);
    const next = new Map(rows.map(row=>[keyOf(row),row]));
    const proposed = [], excluded = [], conflicts = [], unchanged = [];
    if (proposal !== undefined) {
      validate(proposal?.decisions);
      for (const {previous,...row} of proposal.decisions) {
        if (row.confirmed !== true || row.source === 'inferred') {
          excluded.push(row.key);
          continue;
        }
        const old = next.get(keyOf(row));
        const reason = staleReason(row,project);
        const same = old && ['value','source','component','token','theme'].every(k=>old[k] === row[k]);
        if (reason || (!same && old?.value !== previous)) {
          conflicts.push({old,requested:row,reason:reason ?? 'Review current choice and supply its previous value.'});
        } else if (same) unchanged.push(row.key);
        else {
          proposed.push(row);
          next.set(keyOf(row),row);
        }
      }
    }
    if (apply && conflicts.length) throw new Error('Unresolved design conflicts. Preview without --apply.');
    if (apply && proposed.length) {
      const tmp = path.join(dir,randomUUID()+'.tmp');
      await writeFile(tmp,JSON.stringify({version:1,decisions:[...next.values()]},null,2)+'\n',{flag:'wx'});
      await rename(tmp,path.join(dir,'context.json'));
    }
    return {sources:project.designSources, ...resolveContext(apply ? [...next.values()] : rows,project,route),
      proposed,excluded,unchanged,conflicts,applied:apply && proposed.length > 0};
  } finally {
    if (apply) await unlink(lock);
  }
}
