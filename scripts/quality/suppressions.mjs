// Structural check for standalone `nosemgrep` pragmas in repository source files.
//
// Semgrep honours a pragma only on the finding's first line or the line directly
// above it. Formatters (google-java-format via Spotless, Ruff, gofmt, oxfmt) may
// re-wrap a long comment, which leaves `nosemgrep:` with an empty rule list and the
// rule ID on a following comment line, so the suppression silently stops applying.
// The repository convention is therefore:
//   <comment justifying the suppression>
//   <comment marker> nosemgrep[: rule-id[, rule-id]]
//   <the flagged code line>
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const sourceExtensions = new Set(['.java', '.go', '.py', '.mjs', '.cjs', '.js', '.ts', '.tsx', '.jsx', '.yml', '.yaml', '.sh']);
const commentMarkers = ['//', '#'];
// Generated, dependency, and tool-state directories. Walking the tree instead of
// running `git ls-files` keeps this check free of PATH-resolved subprocesses.
const skippedDirectories = new Set([
  '.git', 'node_modules', 'target', 'dist', 'build', 'out', '.next', 'apm_modules',
  '__pycache__', '.gradle', '.mypy_cache', '.ruff_cache', '.pytest_cache', '.scannerwork',
]);

function commentBody(line) {
  const trimmed = line.trim();
  const marker = commentMarkers.find((candidate) => trimmed.startsWith(candidate));
  return marker === undefined ? null : trimmed.slice(marker.length).trim();
}

function pragmaProblem(body) {
  const rest = body.slice('nosemgrep'.length);
  if (rest === '') return null;
  if (!rest.startsWith(':')) return 'nosemgrep must be bare or followed by ": rule-id"';
  const ids = rest.slice(1).split(',').map((id) => id.trim());
  if (ids.some((id) => id === '' || id.includes(' '))) {
    return 'nosemgrep rule list is empty or malformed (was the comment re-wrapped by a formatter?)';
  }
  return null;
}

function isCode(line) {
  return line !== undefined && line.trim() !== '' && commentBody(line) === null;
}

/** Returns problems for standalone nosemgrep pragmas in one file's text. */
export function checkSuppressionText(text, file) {
  const lines = text.split(/\r?\n/);
  const problems = [];
  lines.forEach((line, index) => {
    const body = commentBody(line);
    if (body === null || !body.startsWith('nosemgrep')) return;
    const at = `${file}:${index + 1}`;
    const malformed = pragmaProblem(body);
    if (malformed) problems.push(`${at}: ${malformed}`);
    if (index === 0 || commentBody(lines[index - 1]) === null) {
      problems.push(`${at}: add a justification comment on the line above the nosemgrep pragma`);
    }
    if (!isCode(lines[index + 1])) {
      problems.push(`${at}: the line after a nosemgrep pragma must be the flagged code`);
    }
  });
  return problems;
}

function isSkippedDirectory(name) {
  return skippedDirectories.has(name) || name.startsWith('.venv') || name === 'venv';
}

function sourceFiles(root, relative = '') {
  const files = [];
  for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
    const path = relative === '' ? entry.name : `${relative}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!isSkippedDirectory(entry.name)) files.push(...sourceFiles(root, path));
    } else if (entry.isFile()) {
      const dot = entry.name.lastIndexOf('.');
      if (dot > 0 && sourceExtensions.has(entry.name.slice(dot))) files.push(path);
    }
  }
  return files;
}

/** Checks every source file under the repository root, skipping generated directories. */
export function checkSuppressions(root) {
  const problems = [];
  for (const file of sourceFiles(root)) {
    const text = readFileSync(join(root, file), 'utf8');
    if (text.includes('nosemgrep')) problems.push(...checkSuppressionText(text, file));
  }
  return problems;
}
