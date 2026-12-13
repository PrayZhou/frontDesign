#!/usr/bin/env node
import { promises as fs } from 'node:fs';
import { parseArgs, printJson } from './lib/cli.mjs';
import { inspectProject, readJsonFile } from './lib/project-inspector.mjs';
import { readDecisions, resolveContext } from './lib/design-context.mjs';
import { buildQaPlan, renderPlaywrightSpec, renderQaMarkdown } from './lib/qa-plan.mjs';

const help = `Usage:
  visual-qa-plan.mjs --file <plan-or-brief.json> [--root <project>] [--route /path] [--out <qa.md>] [--json]
  visual-qa-plan.mjs --file <plan-or-brief.json> --root <project> --emit playwright --out <qa.spec.ts> [--route /path]

  --scenarios <path>  emit focused interaction tests from a scenario manifest, with per-route targets
  --file <path>       component plan or a framework-independent design brief with designIntent
  --root <project>    add contrast pairs derived from the project's theme tokens
  --route <path>      route to review; repeat for every page in the shell (default: /)
  --emit playwright   emit a Playwright spec skeleton instead of the markdown checklist
`;

const EMITTERS = new Set(['markdown', 'playwright']);

try {
  const options = parseArgs(process.argv.slice(2), {
    scenarios: { type: 'string' },
    file: { type: 'string' },
    root: { type: 'string' },
    route: { type: 'string', repeatable: true },
    out: { type: 'string' },
    emit: { type: 'string', default: 'markdown' },
    json: { type: 'boolean' },
    help: { type: 'boolean' },
  });

  if (options.help) {
    process.stdout.write(help);
  } else if (!options.file) {
    throw new Error('Option --file is required');
  } else if (!EMITTERS.has(options.emit)) {
    throw new Error(`Option --emit must be markdown or playwright, received ${options.emit}`);
  } else {
    const plan = await readJsonFile(options.file);
    const project = options.root ? await inspectProject(options.root) : undefined;
    const scenarios = options.scenarios ? await readJsonFile(options.scenarios) : undefined;
    const qa = buildQaPlan(plan, { scenarios, designTokens: project?.designTokens, routes: options.route });
    if (project?.designSources.includes('.frontdesign/context.json')) {
      const rows = await readDecisions(project.root);
      qa.context = qa.routes.map(route => resolveContext(rows,project,route));
    }
    const output = options.emit === 'playwright' ? renderPlaywrightSpec(qa) : renderQaMarkdown(qa);

    if (options.out) await fs.writeFile(options.out, output, 'utf8');
    if (options.json) printJson(qa);
    else process.stdout.write(output);
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 2;
}
