import { promises as fs } from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { inspectProject, readJsonFile } from './project-inspector.mjs';

// Keys are the canonical plan tokens, so discovery output stays valid in a region.
const CAPABILITY_KEYWORDS = {
  navigation: ['navigation', 'navbar', 'nav', 'menu', 'breadcrumb', 'sidebar', 'tabs', 'pagination'],
  forms: ['form', 'input', 'select', 'checkbox', 'radio', 'combobox', 'datepicker', 'field'],
  controls: ['control', 'button', 'toggle', 'slider', 'stepper', 'segmented', 'rating', 'switch'],
  data: ['data', 'list', 'card', 'avatar', 'badge', 'timeline', 'gallery', 'description'],
  overlay: ['dialog', 'modal', 'popover', 'drawer', 'sheet', 'tooltip', 'overlay'],
  feedback: ['toast', 'alert', 'notification', 'feedback', 'progress', 'skeleton', 'spinner', 'empty'],
  layout: ['layout', 'container', 'grid', 'separator', 'resizable', 'scroll', 'accordion'],
  marketing: ['hero', 'landing', 'pricing', 'testimonial', 'feature', 'cta', 'logo'],
  table: ['table', 'datatable', 'tabular'],
  scene3d: ['scene3d', '3d', 'webgl', 'gltf', 'glb', 'threejs'],
  chart: ['chart', 'graph', 'rechart', 'plot', 'analytics'],
  metrics: ['metric', 'kpi', 'stat', 'scorecard'],
  interactive: ['interactive', 'animation', 'animated', 'motion', 'transition', 'marquee', 'beam', 'sparkle', 'command', 'drag', 'sort', 'filter'],
  async: ['async', 'streaming', 'suspense', 'infinite', 'lazy'],
};

const ONLINE_COMMANDS = {
  shadcn: (query) => `npx shadcn@latest search ${shellQuote(query)}`,
  magicui: (query) => `npx shadcn@latest search @magicui -q ${shellQuote(query)}`,
  aceternity: (query) => `npx shadcn@latest search @aceternity -q ${shellQuote(query)}`,
};

const REGISTRY_DOCS_URL = 'https://ui.shadcn.com/docs/registry/registry-home';
const TRUSTED_REGISTRY_NAMESPACES = new Map([
  ['shadcn', ''],
  ['magicui', '@magicui/'],
  ['aceternity', '@aceternity/'],
]);
const UNTRUSTED_REGISTRY_WARNING = 'Install command unavailable because this Registry file has no trusted namespace.';

const NODE_BUILTINS = new Set(builtinModules);
const IMPORT_SPECIFIER_PATTERN = /(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;
const MAX_HYDRATED_COMPONENTS = 200;
const MAX_COMPONENT_FILE_BYTES = 512 * 1024;

function tokenize(text = '') {
  return String(text)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

// Only expand the request. Candidate IDs and install commands always come from the source.
const zhAliases = {
  数据表格: 'data table', 数据表: 'data table', 表格: 'table', 表单: 'form', 对话框: 'dialog',
  弹窗: 'dialog', 弹出框: 'popover', 搜索框: 'search input', 搜索栏: 'search input', 分页: 'pagination',
  单选按钮组: 'radio group', 单选框: 'radio', 复选框: 'checkbox', 多选框: 'checkbox',
  折线图: 'line chart', 柱状图: 'bar chart', 饼图: 'pie chart', 图表: 'chart',
  日期选择器: 'date picker', 日历: 'calendar', 侧边栏: 'sidebar', 侧栏: 'sidebar', 开关: 'switch',
  进度条: 'progress', 下拉菜单: 'dropdown menu', 面包屑: 'breadcrumb', 按钮: 'button',
  输入框: 'input', 标签页: 'tabs', 选项卡: 'tabs', 抽屉: 'drawer', 滑块: 'slider',
  状态角标: 'badge', 徽章: 'badge', 骨架屏: 'skeleton', 卡片: 'card', 提示框: 'tooltip',
  导航栏: 'navbar', 筛选: 'filter', 排序: 'sort', 头像: 'avatar', 空状态: 'empty',
};
const zhPhrase = new RegExp(Object.keys(zhAliases).sort((a,b) => b.length - a.length).join('|'), 'gu');
function queryTerms(query) {
  const expanded = String(query).normalize('NFKC').replace(zhPhrase, word => ' ' + zhAliases[word] + ' ');
  return [...new Set(tokenize(expanded))];
}

function normalizedName(value = '') {
  return tokenize(value).join('-');
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\"'\"'")}'`;
}

function normalizedCapabilityToken(token) {
  return token.endsWith('s') && !token.endsWith('ss') ? token.slice(0, -1) : token;
}

function stringArray(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}

function asArray(registry) {
  if (Array.isArray(registry)) return registry;
  if (Array.isArray(registry?.items)) return registry.items;
  return registry && typeof registry === 'object' ? [registry] : [];
}

const CAPABILITY_TOKEN_INDEX = Object.fromEntries(
  Object.entries(CAPABILITY_KEYWORDS).map(([capability, keywords]) => [
    capability,
    new Set(keywords.map(normalizedCapabilityToken)),
  ]),
);

// Word-boundary matching: `discard` no longer implies a `card` capability and `metadata`
// no longer implies `data`. Plural forms still match through normalizedCapabilityToken.
function inferCapabilities(item) {
  const searchableText = [
    item.name,
    item.description,
    item.type,
    ...stringArray(item.dependencies),
    ...stringArray(item.registryDependencies),
  ].join(' ').toLowerCase();
  const tokens = new Set(tokenize(searchableText).map(normalizedCapabilityToken));
  return Object.entries(CAPABILITY_TOKEN_INDEX)
    .filter(([, keywords]) => [...keywords].some((keyword) => tokens.has(keyword)))
    .map(([capability]) => capability);
}

export function extractDependencies(source, aliases = []) {
  const names = new Set();
  if (typeof source !== 'string') return [];
  for (const match of source.matchAll(IMPORT_SPECIFIER_PATTERN)) {
    const specifier = match[1].trim();
    if (!specifier || specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('node:')) continue;
    if (/^[@~#]\//.test(specifier) || specifier.startsWith('#') || aliases.some(pattern => {
      const [prefix, suffix] = pattern.split('*');
      return suffix === undefined ? specifier === pattern : specifier.startsWith(prefix) && specifier.endsWith(suffix);
    })) continue;
    const segments = specifier.split('/');
    const name = specifier.startsWith('@')
      ? (segments.length >= 2 ? `${segments[0]}/${segments[1]}` : specifier)
      : segments[0];
    if (!name || NODE_BUILTINS.has(name)) continue;
    names.add(name);
  }
  return [...names].sort();
}

async function readComponentDependencies(absolutePath, aliases) {
  try {
    const stats = await fs.stat(absolutePath);
    if (!stats.isFile() || stats.size > MAX_COMPONENT_FILE_BYTES) return [];
  } catch {
    return [];
  }
  try {
    return extractDependencies(await fs.readFile(absolutePath, 'utf8'), aliases);
  } catch {
    return [];
  }
}

function candidateWarnings(item) {
  const warnings = [];
  const text = [item.name, item.description, item.type, ...stringArray(item.dependencies)].join(' ').toLowerCase();
  if (text.includes('client') || text.includes('use client')) warnings.push('client-only');
  if (text.includes('unknown')) warnings.push('unknown');
  return warnings;
}

function installCommand(source, name) {
  if (!TRUSTED_REGISTRY_NAMESPACES.has(source)) return null;
  return `npx shadcn@latest add ${TRUSTED_REGISTRY_NAMESPACES.get(source)}${name}`;
}

export function normalizeRegistry(registry, source = 'shadcn') {
  return asArray(registry)
    .filter((item) => item && typeof item === 'object' && item.name)
    .map((item) => {
      const name = normalizedName(item.name);
      const dependencies = [...new Set(stringArray(item.dependencies))];
      const registryDependencies = [...new Set(stringArray(item.registryDependencies))];
      const warnings = candidateWarnings(item);
      if (!TRUSTED_REGISTRY_NAMESPACES.has(source)) warnings.push(UNTRUSTED_REGISTRY_WARNING);
      return {
        id: `${source}/${name}`,
        name,
        source,
        description: typeof item.description === 'string' ? item.description : '',
        capabilities: inferCapabilities(item),
        dependencies,
        registryDependencies,
        installCommand: installCommand(source, name),
        docsUrl: typeof item.docsUrl === 'string' && item.docsUrl.trim() ? item.docsUrl : null,
        relevanceScore: 0,
        warnings,
      };
    });
}

function candidateMatchesQuery(candidate, query) {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return false;

  if (normalizedName(query) === normalizedName(candidate.name)) return true;

  const nameTokens = new Set(tokenize(candidate.name));
  const capabilityTokens = new Set(
    stringArray(candidate.capabilities).flatMap(tokenize).map(normalizedCapabilityToken),
  );
  const descriptionTokens = new Set(tokenize(candidate.description));
  return queryTokens.some((token) => (
    nameTokens.has(token)
    || capabilityTokens.has(normalizedCapabilityToken(token))
    || descriptionTokens.has(token)
  ));
}

function scoreCandidate(candidate, query, context = {}) {
  const queryTokens = tokenize(query);
  const name = normalizedName(candidate.name);
  const nameTokens = new Set(tokenize(candidate.name));
  const capabilities = new Set(stringArray(candidate.capabilities).flatMap(tokenize).map(normalizedCapabilityToken));
  const descriptionTokens = new Set(tokenize(candidate.description));
  let score = normalizedName(query) === name ? 50 : 0;

  for (const token of queryTokens) {
    if (nameTokens.has(token)) score += 15;
    if (capabilities.has(normalizedCapabilityToken(token))) score += 12;
    if (descriptionTokens.has(token)) score += 4;
  }

  const contextualComponents = Array.isArray(context.components)
    ? context.components
    : Array.isArray(context.existingComponents) ? context.existingComponents : [];
  const existingNames = context.existingNames ?? new Set(contextualComponents.map((item) => normalizedName(item.name ?? item)));
  if (candidate.inProject || existingNames.has(name)) score += 30;

  const detectedFoundation = context.activeFoundation
    ?? (Array.isArray(context.designSystems) && context.designSystems.length === 1 ? context.designSystems[0] : null);
  const foundation = candidate.foundation ?? (['shadcn', 'magicui', 'aceternity'].includes(candidate.source) ? 'shadcn' : candidate.source);
  if (detectedFoundation === foundation) score += 20;

  const existingDependencies = new Set(Array.isArray(context.dependencies) ? context.dependencies : []);
  score -= stringArray(candidate.dependencies).filter((dependency) => !existingDependencies.has(dependency)).length * 2;
  score -= stringArray(candidate.warnings).filter((warning) => warning === 'client-only' || warning === 'unknown').length * 5;
  return score;
}

function sortCandidates(candidates, query, context) {
  const terms = queryTerms(query);
  const expanded = terms.join(' ');
  const existingNames = new Set((context.components ?? []).map(item => normalizedName(item.name ?? item)));
  const scoring = { ...context, existingNames };
  return candidates
    .filter(candidate => candidateMatchesQuery(candidate, expanded))
    .map(candidate => ({
      ...candidate, relevanceScore: scoreCandidate(candidate, expanded, scoring),
      match: { terms: terms.filter(term => candidateMatchesQuery(candidate, term)),
        exact: normalizedName(expanded) === candidate.name },
    }))
    .sort((left, right) => Number(right.match.exact) - Number(left.match.exact)
      || right.relevanceScore - left.relevanceScore || left.id.localeCompare(right.id));
}

function result({ source, query, status, candidates = [], nextActions = [], warnings = [] }) {
  return { source, query, status, candidates, nextActions, warnings };
}

export async function queryRegistryFile(filePath, query, source = 'shadcn') {
  const registry = await readJsonFile(path.resolve(filePath));
  const candidates = sortCandidates(normalizeRegistry(registry, source), query, {});
  const warnings = TRUSTED_REGISTRY_NAMESPACES.has(source) ? [] : [UNTRUSTED_REGISTRY_WARNING];
  return result({ source, query, status: 'ok', candidates, warnings });
}

export async function queryProject(root, query) {
  const project = await inspectProject(root);
  const aliases = [];
  for (const file of ['tsconfig.json', 'jsconfig.json']) {
    try {
      const config = await readJsonFile(path.join(project.root, file), { optional: true });
      aliases.push(...Object.keys(config?.compilerOptions?.paths ?? {}));
    } catch {
      project.warnings.push('Could not parse ' + file + ' for path aliases. Check unresolved imports manually.');
    }
  }
  const counts = new Map();
  const index = project.components.map(component => {
    const name = normalizedName(component.name);
    counts.set(name, (counts.get(name) ?? 0) + 1);
    return {
      name, source: 'project', path: component.path, description: component.path,
      capabilities: inferCapabilities({ name, description: component.path }),
      dependencies: [], registryDependencies: [], installCommand: null, docsUrl: null, warnings: [],
    };
  });
  for (const item of index) {
    item.id = 'project/' + (counts.get(item.name) === 1 && item.name ? item.name : item.path);
  }
  // Rank every path first. Fill vacant slots to retain dependency-only matches in smaller projects.
  const ranked = sortCandidates(index, query, project);
  const selected = new Map(ranked.slice(0, MAX_HYDRATED_COMPONENTS).map(item => [item.id, item]));
  for (const item of index) {
    if (selected.size >= MAX_HYDRATED_COMPONENTS) break;
    if (!selected.has(item.id)) selected.set(item.id, item);
  }
  const candidates = await Promise.all([...selected.values()].map(async item => {
    const dependencies = await readComponentDependencies(path.resolve(project.root, item.path), aliases);
    return { ...item, dependencies, capabilities: inferCapabilities({ ...item, dependencies }) };
  }));
  const warnings = [...project.warnings];
  if (index.length > selected.size) {
    warnings.push(`Ranked ${index.length} filenames; inspected dependencies for ${selected.size}. Narrow the root for complete results.`);
  }
  if (!queryTerms(query).length) warnings.push('No recognized search terms. Try a component name or English alias.');
  return result({ source: 'project', query, status: 'ok', candidates: sortCandidates(candidates, query, project), warnings });
}

export async function buildOnlineSourceResult(source, query, root = '.') {
  const command = ONLINE_COMMANDS[source];
  if (!command) throw new Error(`Unsupported online source: ${source}`);

  const project = await inspectProject(root);
  const namespace = source === 'shadcn' ? null : `@${source}`;
  const warnings = [...project.warnings];
  if (namespace && !project.shadcn.registries.includes(namespace)) {
    warnings.push(`The ${namespace} registry is not configured in components.json. Configure it at ${REGISTRY_DOCS_URL}.`);
  }
  return result({
    source,
    query,
    status: 'requires-command',
    nextActions: [{ type: 'command', command: command(query), description: 'Run this official shadcn command to search the registry.' }],
    warnings,
  });
}
