#!/usr/bin/env node
import { parseArgs, printJson } from './lib/cli.mjs';
import { inspectProject, readJsonFile } from './lib/project-inspector.mjs';
import { designContext } from './lib/design-context.mjs';

try {
  const options = parseArgs(process.argv.slice(2),{
    root:{type:'string',default:'.'},route:{type:'string'},propose:{type:'string'},
    apply:{type:'boolean'},json:{type:'boolean'},help:{type:'boolean'},
  });
  if (options.help) {
    console.log('Usage: design-context.mjs [--root .] [--route /page] [--propose decisions.json [--apply]] [--json]');
  } else {
    const proposal = options.propose ? await readJsonFile(options.propose) : undefined;
    const result = await designContext(await inspectProject(options.root),{route:options.route,proposal,apply:options.apply});
    if (options.json) printJson(result);
    else {
      console.log('Sources',result.sources.join(', ') || 'none');
      for (const group of ['effective','stale','proposed','excluded','unchanged','conflicts']) {
        for (const item of result[group]) console.log(group,JSON.stringify(item));
      }
      console.log(result.applied ? 'Saved approved changes.' : 'No files changed.');
    }
  }
} catch (error) {
  process.stderr.write(error.message+'\n');
  process.exitCode = 2;
}
