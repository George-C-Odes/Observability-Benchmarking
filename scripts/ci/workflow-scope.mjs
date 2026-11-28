import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { changedPaths } from './changed-paths.mjs';

// Read the simple positive glob list already used by push. Unsupported syntax
// conservatively runs the job; this is intentionally not a general YAML parser.
export function pushPatterns(source) {
  const block = source.replaceAll('\r\n', '\n').split('\n  push:\n')[1]?.split(/\n(?: {2}\w|\S)/)[0];
  const paths = block?.split('\n    paths:\n')[1];
  if (!paths) return null;
  const lines = paths.trimEnd().split('\n');
  if (!lines.every((line) => /^ {6}- '[a-zA-Z0-9_./*?-]+'$/.test(line))) return null;
  return lines.map((line) => line.slice(9, -1));
}

// Glob semantics: '**/' matches zero or more directories, '**' matches anything,
// '*' matches within one path segment and '?' matches one non-'/' character.
// Memoised over (pattern index, path index) instead of compiling a RegExp, so
// repeated wildcards cannot cause backtracking: each state is solved once, and
// a wildcard state scans at most the rest of the path.
export function matchesGlob(path, pattern) {
  const memo = new Map();
  const match = (p, s) => {
    const key = p * (path.length + 1) + s;
    if (!memo.has(key)) memo.set(key, matchAt(p, s));
    return memo.get(key);
  };
  const matchAt = (p, s) => {
    if (p === pattern.length) return s === path.length;
    if (pattern.startsWith('**/', p)) return match(p + 3, s) || anyEnd(s, (t) => path[t - 1] === '/' && match(p + 3, t));
    if (pattern.startsWith('**', p)) return anyEnd(s, (t) => match(p + 2, t));
    if (pattern[p] === '*') return anyEnd(s, (t) => match(p + 1, t), true);
    if (s === path.length || path[s] === '/' && pattern[p] === '?') return false;
    return (pattern[p] === '?' || pattern[p] === path[s]) && match(p + 1, s + 1);
  };
  // Try every end index t >= s; within a segment, stop before crossing '/'.
  const anyEnd = (s, test, segmentOnly = false) => {
    for (let t = s; t <= path.length; t++) {
      if (test(t)) return true;
      if (segmentOnly && path[t] === '/') return false;
    }
    return false;
  };
  return match(0, 0);
}

export function shouldRun(eventName, paths, source) {
  if (eventName !== 'merge_group' || paths === null) return true;
  // Routing changes must themselves exercise every consumer.
  if (paths.some((path) => path.startsWith('.github/actions/workflow-scope/') ||
    /^scripts\/ci\/(changed-paths|workflow-scope).*\.mjs$/.test(path))) return true;
  const patterns = pushPatterns(source);
  return patterns === null || paths.some((path) => patterns.some((pattern) => matchesGlob(path, pattern)));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const workflow = process.env.SCOPE_WORKFLOW;
  if (!/^[a-z_]+\.yml$/.test(workflow ?? '')) throw new Error('Invalid workflow filename');
  const eventName = process.env.GITHUB_EVENT_NAME;
  const paths = eventName === 'merge_group'
    ? changedPaths(eventName, JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))) : null;
  const enabled = shouldRun(eventName, paths, readFileSync(new URL(`../../.github/workflows/${workflow}`, import.meta.url), 'utf8'));
  appendFileSync(process.env.GITHUB_OUTPUT, `run=${enabled}\n`);
  if (!enabled) appendFileSync(process.env.GITHUB_STEP_SUMMARY, 'No workflow inputs changed in this merge group; checks skipped.\n');
}
