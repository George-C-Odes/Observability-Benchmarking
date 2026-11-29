import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * Selects JVM modules from the coverage inventory. The output feeds a workflow
 * matrix and shell loops, so names and directories are validated strictly.
 *
 * @param {{modules: Record<string, {format: string, path: string}>}} inventory parsed coverage-thresholds.json
 * @returns {Array<{name: string, module_dir: string}>}
 */
export function jvmModules(inventory) {
  const selected = Object.entries(inventory.modules)
    .filter(([, module]) => module.format === 'java')
    .map(([name, module]) => ({ name, module_dir: module.path }));
  if (selected.length === 0 || selected.some(({ name, module_dir }) => !/^[a-z0-9-]+$/.test(name)
    || !/^(?:services\/java\/[a-z0-9/-]+|utils\/orchestrator)$/.test(module_dir)
    || module_dir.split('/').some((part) => !part || part === '.' || part === '..'))) {
    throw new Error('Invalid JVM coverage inventory');
  }
  return selected;
}

/** Formats modules as the java_coverage matrix, or one directory per line with `--paths`. */
export function formatJvmModules(selected, args) {
  return args.includes('--paths') ? selected.map((module) => module.module_dir).join('\n') : JSON.stringify({ include: selected });
}

// Coverage policy is the existing authoritative JVM module inventory.
export const modules = jvmModules(JSON.parse(readFileSync(new URL('./coverage-thresholds.json', import.meta.url), 'utf8')));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(formatJvmModules(modules, process.argv.slice(2)));
}
