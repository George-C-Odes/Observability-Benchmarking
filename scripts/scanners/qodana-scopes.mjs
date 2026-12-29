import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { changedPaths } from '../ci/changed-paths.mjs';

const all = () => ({ 'services-java': true, orchestrator: true });

export function selectScopes(paths) {
  const selected = { 'services-java': false, orchestrator: false };
  for (const path of paths) {
    if (path.startsWith('services/java/') && !path.endsWith('.md')) selected['services-java'] = true;
    if (path.startsWith('utils/orchestrator/') && !path.endsWith('.md')) selected.orchestrator = true;
    if (path === '.qodana/baseline/services-java.sarif.json') selected['services-java'] = true;
    else if (path === '.qodana/baseline/orchestrator.sarif.json') selected.orchestrator = true;
    else if (path === 'qodana.yaml' || path === '.idea/misc.xml' || path.startsWith('.qodana/baseline/') ||
      path === '.github/workflows/qodana_code_quality.yml' || path === '.github/qodana-cli-lock.json' || path === '.github/release-tools.json' ||
      path.startsWith('.github/actions/upload-artifact/') || path.startsWith('.github/actions/download-verified/') ||
      path.startsWith('.github/actions/cache/') ||
      /^scripts\/(?:ci\/(?:release-lock|changed-paths|github-release-asset)|scanners\/qodana-(?:scopes|project)).*\.mjs$/.test(path)) return all();
  }
  return selected;
}

export function scopesForEvent(eventName, event, git = spawnSync) {
  const paths = changedPaths(eventName, event, git);
  return paths === null ? all() : selectScopes(paths);
}

/** Writes the scopes of the current workflow event to the step outputs. */
export function writeScopes(env = process.env, git = spawnSync) {
  const selected = scopesForEvent(env.GITHUB_EVENT_NAME, JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')), git);
  for (const [name, enabled] of Object.entries(selected)) {
    appendFileSync(env.GITHUB_OUTPUT, `${name}=${enabled}\n`);
  }
  console.log(`Qodana scopes: ${JSON.stringify(selected)}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) writeScopes();
