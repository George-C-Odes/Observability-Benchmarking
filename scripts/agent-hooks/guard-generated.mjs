// PreToolUse hook: refuse agent edits to generated files and name their source.
// Claude Code passes the tool call as JSON on stdin; exit code 2 blocks the call
// and returns stderr to the agent. Anything unexpected allows the call (exit 0),
// so a hook failure never blocks unrelated work.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { deriveOutputPath, loadManifestTemplatePaths } from '../readmes/render-readmes.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifestPath = 'scripts/readmes/render-readmes.manifest.json';

// Deployed by `python scripts/upgrade-apm.py` from `.apm/`; see docs/AGENT_KIT.md.
// Also the generated set that .coderabbit.yaml excludes from review (agent-guidance test).
export const apmDeploymentPrefixes = Object.freeze([
  '.agents/',
  '.claude/agents/',
  '.claude/commands/',
  '.claude/rules/',
  '.claude/skills/',
  '.codex/agents/',
  '.cursor/agents/',
  '.cursor/commands/',
  '.cursor/rules/',
  '.github/agents/',
  '.github/instructions/',
  '.github/prompts/',
  'apm_modules/',
]);

function toPosix(relative) {
  return relative.split(path.sep).join('/');
}

export function renderedOutputs(root = repoRoot) {
  const outputs = new Map();
  for (const template of loadManifestTemplatePaths(path.join(root, manifestPath))) {
    outputs.set(toPosix(deriveOutputPath(template)), template);
  }
  return outputs;
}

export function repoRelative(filePath, root = repoRoot) {
  if (typeof filePath !== 'string' || filePath === '') return undefined;
  const relative = path.relative(root, path.resolve(root, filePath));
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) return undefined;
  return toPosix(relative);
}

// Returns the reason an edit is refused, or undefined when it is allowed.
export function generatedReason(relative, outputs) {
  if (relative === undefined) return undefined;
  const template = outputs.get(relative);
  if (template !== undefined) {
    return `${relative} is rendered from ${template}. Edit the template, then run: node scripts/readmes/render-readmes.mjs`;
  }
  if (relative === 'apm.lock.yaml') {
    return 'apm.lock.yaml is generated. Edit apm.yml or .apm/, then run: python scripts/upgrade-apm.py';
  }
  if (relative.startsWith('docs/_site/')) {
    return 'docs/_site/ is Jekyll build output and is not committed.';
  }
  if (apmDeploymentPrefixes.some((prefix) => relative.startsWith(prefix))) {
    return `${relative} is an APM deployment. Edit the matching source under .apm/, then run: python scripts/upgrade-apm.py`;
  }
  return undefined;
}

export function decide(event, root = repoRoot) {
  const input = event?.tool_input ?? {};
  const relative = repoRelative(input.file_path ?? input.notebook_path, root);
  return generatedReason(relative, renderedOutputs(root));
}

function main() {
  let reason;
  try {
    reason = decide(JSON.parse(readFileSync(0, 'utf8')));
  } catch (error) {
    console.error(`guard-generated: skipped (${error instanceof Error ? error.message : String(error)})`);
    return;
  }
  if (reason !== undefined) {
    console.error(`Blocked: ${reason}`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
