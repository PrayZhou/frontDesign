import { promises as fs } from 'node:fs';
import path from 'node:path';

const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  '.next',
  'dist',
  'build',
  '.cache',
  '.parcel-cache',
  '.turbo',
  '.vite',
  '.agents',
  '.work-view',
  '.frontdesign',
  '.superpowers',
  '__tests__',
  'coverage',
  'fixtures',
  'test',
  'tests',
]);
const COMPONENT_EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.svelte']);
const NON_PRODUCTION_COMPONENT_PATTERN = /(?:^|[./\\])(?:__snapshots__|fixtures?|mocks?|stories?)(?:[./\\]|$)|(?:\.(?:test|spec|stories))\.[^.]+$/i;

const packageNames = (packageJson = {}) => new Set([
  ...Object.keys(packageJson.dependencies ?? {}),
  ...Object.keys(packageJson.devDependencies ?? {}),
  ...Object.keys(packageJson.peerDependencies ?? {}),
]);

const hasPackage = (names, ...candidates) => candidates.some((candidate) => names.has(candidate));

export async function readJsonFile(filePath, { optional = false } = {}) {
  try {
    const contents = await fs.readFile(filePath, 'utf8');
    try {
      return JSON.parse(contents);
    } catch (error) {
      const parseError = new SyntaxError(`Could not parse JSON file: ${filePath}: ${error.message}`);
      parseError.code = 'INVALID_JSON';
      throw parseError;
    }
  } catch (error) {
    if (optional && error.code === 'ENOENT') return null;
    throw error;
  }
}

async function detectPackageManager(root, packageJson = {}) {
  if (typeof packageJson.packageManager === 'string') {
    return packageJson.packageManager.split('@')[0];
  }

  for (const [fileName, manager] of [
    ['pnpm-lock.yaml', 'pnpm'],
    ['yarn.lock', 'yarn'],
    ['bun.lockb', 'bun'],
    ['bun.lock', 'bun'],
    ['package-lock.json', 'npm'],
  ]) {
    try {
      await fs.access(path.join(root, fileName));
      return manager;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return null;
}

function detectFramework(packageJson = {}) {
  const names = packageNames(packageJson);
  const detected = [];
  for (const [name, dependencies] of [
    ['next', ['next']],
    ['remix', ['@remix-run/react', '@remix-run/dev']],
    ['astro', ['astro']],
    ['vite', ['vite']],
    ['react', ['react']],
  ]) {
    if (hasPackage(names, ...dependencies)) detected.push(name);
  }
  return { primary: detected[0] ?? null, detected };
}

function detectStyling(packageJson = {}, fileNames = [], stylesheetContents = []) {
  const names = packageNames(packageJson);
  const files = fileNames.map((fileName) => fileName.toLowerCase());
  const contents = Array.isArray(stylesheetContents)
    ? stylesheetContents
    : stylesheetContents && typeof stylesheetContents === 'object'
      ? Object.values(stylesheetContents)
      : [];
  const styling = [];
  const hasTailwindDependency = hasPackage(
    names,
    'tailwindcss',
    '@tailwindcss/cli',
    '@tailwindcss/postcss',
    '@tailwindcss/vite',
  );
  const hasTailwindConfig = files.some((fileName) => (
    /(^|[\\/])tailwind\.config\.(?:js|cjs|mjs|ts|cts|mts)$/.test(fileName)
  ));
  const hasTailwindCssMarker = contents.some((content) => (
    typeof content === 'string'
    && (/@tailwind\s+(?:base|components|utilities)\s*;/i.test(content)
      || /@import\s+["']tailwindcss(?:\/[^"']*)?["']/i.test(content))
  ));
  if (hasTailwindDependency || hasTailwindConfig || hasTailwindCssMarker) styling.push('tailwind');
  if (files.some((fileName) => /\.module\.(css|scss|sass|less)$/.test(fileName))) styling.push('css-modules');
  if (hasPackage(names, 'styled-components')) styling.push('styled-components');
  if (hasPackage(names, '@emotion/react', '@emotion/styled')) styling.push('emotion');
  return styling;
}

function detectDesignSystems(packageJson = {}, componentsJson = null) {
  const names = packageNames(packageJson);
  const systems = [];
  if (componentsJson) systems.push('shadcn');
  if (hasPackage(names, '@heroui/react', '@nextui-org/react')) systems.push('heroui');
  if (hasPackage(names, '@mantine/core')) systems.push('mantine');
  if (hasPackage(names, '@mui/material')) systems.push('mui');
  if (hasPackage(names, 'antd')) systems.push('ant-design');
  if (hasPackage(names, '@chakra-ui/react')) systems.push('chakra-ui');
  return systems;
}

async function walkFiles(root, relative = '') {
  const directory = path.join(root, relative);
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }

  const files = [];
  for (const entry of entries) {
    const entryRelative = path.join(relative, entry.name);
    if (entry.isDirectory()) {
      if (IGNORED_DIRECTORIES.has(entry.name) || (entry.name.startsWith('.') && entry.name.includes('cache'))) continue;
      files.push(...await walkFiles(root, entryRelative));
    } else if (entry.isFile()) {
      files.push(entryRelative);
    }
  }
  return files;
}

async function discoverComponents(root, candidateDirectories) {
  const components = [];
  for (const directory of candidateDirectories) {
    const absoluteDirectory = path.join(root, directory);
    let files;
    try {
      files = await walkFiles(absoluteDirectory);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    for (const file of files) {
      const extension = path.extname(file);
      if (!COMPONENT_EXTENSIONS.has(extension)
        || /(^|[\\/])index\./i.test(file)
        || NON_PRODUCTION_COMPONENT_PATTERN.test(file)) continue;
      components.push({
        name: path.basename(file, extension).replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase(),
        path: path.join(directory, file),
      });
    }
  }
  return components;
}

function librariesFrom(packageJson = {}) {
  const names = packageNames(packageJson);
  const libraries = [];
  if (hasPackage(names, 'lucide-react', 'lucide-vue-next')) libraries.push('lucide');
  if (hasPackage(names, 'recharts')) libraries.push('recharts');
  if (hasPackage(names, '@tanstack/react-table', '@tanstack/table-core')) libraries.push('tanstack-table');
  if (hasPackage(names, 'framer-motion', 'motion')) libraries.push('motion');
  if (hasPackage(names, 'sonner')) libraries.push('sonner');
  return libraries;
}

// `components.json` aliases point at the real component directories, which are not always
// one of the conventional four. Only project-relative, non-escaping paths are accepted.
function componentDirectoriesFromConfig(componentsJson) {
  const aliases = componentsJson?.aliases;
  if (!aliases || typeof aliases !== 'object' || Array.isArray(aliases)) return [];
  const directories = [];
  for (const key of ['components', 'ui']) {
    const value = aliases[key];
    if (typeof value !== 'string') continue;
    const cleaned = value
      .trim()
      .replace(/^[~@]\//, '')
      .replace(/^\.\//, '')
      .replace(/^\/+/, '')
      .replace(/\/+$/, '');
    if (!cleaned || cleaned.includes('..') || path.isAbsolute(cleaned)) continue;
    if (!directories.includes(cleaned)) directories.push(cleaned);
  }
  return directories;
}

function coversDirectory(parent, candidate) {
  return parent === candidate || candidate.startsWith(`${parent}${path.sep}`) || candidate.startsWith(`${parent}/`);
}

const CSS_THEME_BLOCK = /(:root|html|\.light|\.dark|\[data-theme\s*=\s*["']?([\w-]+)["']?\]|@theme(?:\s+[a-z-]+)?)\s*\{([^{}]*)\}/gi;
const CSS_VARIABLE = /(--[a-z0-9-]+)\s*:\s*([^;{}]+)(?:;|$)/gi;
const CSS_FONT_FAMILY = /font-family\s*:\s*([^;{}]+);/gi;
const MAX_CSS_VARIABLES = 200;

// "Use the project's tokens" is only actionable when the agent can see them. This reads
// theme blocks (including `@theme` and `.dark`) and returns the real custom properties.
export function collectDesignTokens(stylesheetContents = [], files = []) {
  const scopes = new Map();
  const fontFamilies = new Set();

  for (const [i, raw] of (Array.isArray(stylesheetContents) ? stylesheetContents : []).entries()) {
    if (typeof raw !== 'string') continue;
    const content = raw.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selector, theme, body] of content.matchAll(CSS_THEME_BLOCK)) {
      const scope = theme ?? (selector.startsWith('.') ? selector.slice(1) : 'default');
      if (!scopes.has(scope)) scopes.set(scope, new Map());
      for (const [, name, value] of body.matchAll(CSS_VARIABLE)) {
        scopes.get(scope).set(name, { name, value: value.trim().replace(/\s+/g, ' '), selector, file: files[i] });
      }
    }
    for (const match of content.matchAll(CSS_FONT_FAMILY)) {
      const value = match[1].trim().replace(/\s+/g, ' ');
      if (value) fontFamilies.add(value);
    }
  }

  // Resolve aliases after applying the override so inherited roles see theme-specific values.
  const themes = [];
  const defaults = scopes.get('default') ?? new Map();
  for (const [name, overrides] of scopes) {
    const tokens = new Map([...defaults, ...overrides]);
    const variables = [...tokens.values()].map(token => {
      let value = token.value;
      const visited = new Set();
      while (/^var\(\s*--[\w-]+\s*\)$/.test(value)) {
        const key = value.slice(4,-1).trim();
        if (visited.has(key) || !tokens.has(key)) break;
        visited.add(key);
        value = tokens.get(key).value;
      }
      return { ...token, value, ...(value !== token.value ? { raw: token.value } : {}) };
    });
    if (variables.length) themes.push({ name, variables: variables.slice(0, MAX_CSS_VARIABLES), truncated: variables.length > MAX_CSS_VARIABLES });
  }
  const primary = themes.find(t => t.name === 'default') ?? themes[0];
  const all = primary?.variables ?? [];
  return {
    variables: all.slice(0, MAX_CSS_VARIABLES),
    themes,
    truncated: themes.some(theme => theme.truncated),
    radius: all.filter((token) => /radius/i.test(token.name)).slice(0, 10),
    colorRoles: all
      .filter((token) => /(color|background|foreground|primary|secondary|accent|muted|destructive|border|ring|card|popover|input|chart)/i.test(token.name))
      .slice(0, 60),
    fontFamilies: [...fontFamilies].slice(0, 10),
  };
}

export async function inspectProject(root) {
  const resolvedRoot = path.resolve(root);
  const warnings = [];
  let packageJson = {};
  let componentsJson = null;

  try {
    packageJson = await readJsonFile(path.join(resolvedRoot, 'package.json'), { optional: true }) ?? {};
  } catch (error) {
    warnings.push(`Could not parse package.json: ${error.message}`);
  }
  try {
    componentsJson = await readJsonFile(path.join(resolvedRoot, 'components.json'), { optional: true });
  } catch (error) {
    warnings.push(`Could not parse components.json: ${error.message}`);
  }

  let fileNames = [];
  try {
    fileNames = await walkFiles(resolvedRoot);
  } catch (error) {
    warnings.push(`Could not read project directory: ${error.message}`);
  }

  const stylesheetContents = [];
  const stylesheetFiles = [];
  for (const fileName of fileNames.filter((name) => /\.(?:css|scss|sass|less)$/i.test(name))) {
    try {
      stylesheetContents.push(await fs.readFile(path.join(resolvedRoot, fileName), 'utf8'));
      stylesheetFiles.push(fileName);
    } catch (error) {
      warnings.push(`Could not inspect stylesheet ${fileName}: ${error.message}`);
    }
  }

  const candidateDirectories = ['components', 'src/components', 'app/components', 'src/app/components'];
  for (const directory of componentDirectoriesFromConfig(componentsJson)) {
    if (candidateDirectories.some((candidate) => coversDirectory(candidate, directory))) continue;
    if (candidateDirectories.some((candidate) => coversDirectory(directory, candidate))) continue;
    candidateDirectories.push(directory);
  }
  const componentDirectories = [];
  for (const directory of candidateDirectories) {
    try {
      if ((await fs.stat(path.join(resolvedRoot, directory))).isDirectory()) componentDirectories.push(directory);
    } catch (error) {
      if (error.code !== 'ENOENT') warnings.push(`Could not inspect ${directory}: ${error.message}`);
    }
  }

  let components = [];
  try {
    components = await discoverComponents(resolvedRoot, componentDirectories);
  } catch (error) {
    warnings.push(`Could not discover components: ${error.message}`);
  }

  const framework = detectFramework(packageJson);
  const styling = detectStyling(packageJson, fileNames, stylesheetContents);
  const designSystems = detectDesignSystems(packageJson, componentsJson);
  const activeFoundation = designSystems.length === 1 ? designSystems[0] : null;
  const themeFiles = fileNames.filter((fileName) => (
    /(^|[\\/])(globals|theme|tailwind)\.(css|scss|sass|less|js|ts|mjs|cjs)$/i.test(fileName)
    || /(^|[\\/])tailwind\.config\.(js|cjs|mjs|ts|cts|mts)$/i.test(fileName)
  ));
  if (!Object.keys(packageJson).length) warnings.push('No readable package.json found.');
  if (!framework.primary) warnings.push('Could not identify a supported framework.');
  if (designSystems.length > 1) {
    warnings.push(`Multiple foundation systems detected: ${designSystems.join(', ')}. Active foundation is unknown until page/import evidence resolves the conflict.`);
  }

  const registries = componentsJson && typeof componentsJson.registries === 'object' && componentsJson.registries
    ? Object.keys(componentsJson.registries).sort()
    : [];
  const confidence = framework.primary && (styling.length || designSystems.length || components.length) ? 'high'
    : framework.primary || Object.keys(packageJson).length ? 'medium'
      : 'low';

  const designSources = ['DESIGN.md','PRODUCT.md'].filter(file => fileNames.includes(file));
  try {
    if ((await fs.lstat(path.join(resolvedRoot,'.frontdesign','context.json'))).isFile()) designSources.push('.frontdesign/context.json');
  } catch (error) {
    if (error.code !== 'ENOENT') warnings.push('Could not inspect design context: ' + error.message);
  }
  return {
    root: resolvedRoot,
    designSources,
    framework,
    packageManager: await detectPackageManager(resolvedRoot, packageJson),
    styling,
    designSystems,
    activeFoundation,
    libraries: librariesFrom(packageJson),
    hasPackageJson: Object.keys(packageJson).length > 0,
    dependencies: [...packageNames(packageJson)].sort(),
    designTokens: collectDesignTokens(stylesheetContents, stylesheetFiles),
    shadcn: { configPath: componentsJson ? 'components.json' : null, registries },
    componentDirectories,
    components,
    themeFiles,
    warnings,
    confidence,
  };
}
