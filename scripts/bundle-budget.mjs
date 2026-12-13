#!/usr/bin/env node
import { parseArgs, printJson } from './lib/cli.mjs';
import { readJsonFile } from './lib/project-inspector.mjs';
import { planPolicyErrors } from './lib/plan-policy.mjs';
import { budgetsFromPlan, inspectBundle } from './lib/bundle-budget.mjs';

const help = `Usage:
  bundle-budget.mjs --root <project> [--plan <plan.json>] [--budget-route 250] [--budget-css 80] [--budget-js 1200] [--top 8] [--json]

  Measures the production build (Next app/pages manifest, or a static asset directory) and
  fails when a route's first-load JS or the shipped CSS exceeds its gzip budget (KB = 1024 B).
  With --plan, use its declared limits only. Explicit --budget-* options take precedence.
`;

const numberOption = (value, label, { min = 0, max = 100000 } = {}) => {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new Error(`Option ${label} must be a number between ${min} and ${max}.`);
  }
  return parsed;
};

try {
  const options = parseArgs(process.argv.slice(2), {
    root: { type: 'string', default: '.' },
    plan: { type: 'string' },
    'budget-route': { type: 'string' },
    'budget-css': { type: 'string' },
    'budget-js': { type: 'string' },
    top: { type: 'string', default: '8' },
    json: { type: 'boolean' },
    help: { type: 'boolean' },
  });

  if (options.help) {
    process.stdout.write(help);
  } else {
    const plan = options.plan ? await readJsonFile(options.plan) : null;
    const invalid = planPolicyErrors(plan).find(issue => issue.code === 'invalid-performance-budget');
    if (invalid) throw new Error(invalid.path + ' ' + invalid.message);
    const budgets = options.plan ? budgetsFromPlan(plan) : { routeKb: 250, cssKb: 80 };
    for (const key of ['route','css','js']) {
      const flag = 'budget-' + key;
      if (options[flag] !== undefined) budgets[key+'Kb'] = numberOption(options[flag], '--' + flag);
    }
    const top = Math.round(numberOption(options.top, '--top', { min: 1, max: 50 }) ?? 8);

    const report = await inspectBundle({ root: options.root, budgets, top });

    if (!report.source) {
      throw new Error(report.warnings[0]);
    }

    if (options.json) {
      printJson(report);
    } else {
      process.stdout.write(`Build output: ${report.source} (${report.buildDirectory})\n`);
      if (report.routes.length) {
        process.stdout.write('\nRoutes by first-load JS (gzip):\n');
        for (const route of report.routes.slice(0, 12)) {
          process.stdout.write(
            `  ${route.route.padEnd(34)} JS ${String(route.jsKb).padStart(7)} KB  CSS ${String(route.cssKb).padStart(5)} KB  ${route.chunks} chunk(s)\n`,
          );
        }
      }
      process.stdout.write(`\nShipped JS ${report.totals.js.gzipKb} KB gzip / ${report.totals.js.rawKb} KB raw (${report.totals.js.files} files)\n`);
      process.stdout.write(`Shipped CSS ${report.totals.css.gzipKb} KB gzip / ${report.totals.css.rawKb} KB raw (${report.totals.css.files} files)\n`);

      if (report.largest.length) {
        process.stdout.write('\nLargest assets (gzip):\n');
        for (const asset of report.largest) {
          process.stdout.write(`  ${asset.gzipKb.toString().padStart(7)} KB  ${asset.kind.padEnd(3)}  ${asset.file}\n`);
        }
      }

      const limits = Object.entries(budgets).filter(([,n]) => n != null).map(([name,n]) => name+'='+n);
      process.stdout.write('\nBudgets: ' + (limits.join(', ') || 'none specified') + '\n');
      for (const violation of report.violations) {
        process.stdout.write(`  FAIL ${violation.code}: ${violation.target} is ${violation.actualKb} KB, budget ${violation.limitKb} KB\n`);
      }
      if (limits.length && !report.violations.length && !report.unmeasured.length) process.stdout.write('  All budgets met.\n');

      for (const warning of report.warnings) process.stdout.write(`  warning: ${warning}\n`);
    }

    if (report.violations.length || report.unmeasured.length) process.exitCode = 1;
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 2;
}
