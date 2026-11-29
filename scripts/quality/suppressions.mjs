// Structural check for standalone `nosemgrep` pragmas in tracked source files.
//
// Semgrep honours a pragma only on the finding's first line or the line directly
// above it. Formatters (google-java-format via Spotless, Ruff, gofmt, oxfmt) may
// re-wrap a long comment, which leaves `nosemgrep:` with an empty rule list and the
// rule ID on a following comment line, so the suppression silently stops applying.
// The repository convention is therefore:
//   <comment justifying the suppression>
//   <comment marker> nosemgrep[: rule-id[, rule-id]]
//   <the flagged code line>
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const sourceExtensions = new Set(['.java', '.go', '.py', '.mjs', '.cjs', '.js', '.ts', '.tsx', '.jsx', '.yml', '.yaml', '.sh']);
const commentMarkers = ['//', '#'];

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

function trackedSources(root) {
  const output = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return output.split('\0').filter((file) => {
    const dot = file.lastIndexOf('.');
    return dot > file.lastIndexOf('/') && sourceExtensions.has(file.slice(dot));
  });
}

/** Checks every tracked source file under the repository root. */
export function checkSuppressions(root) {
  const problems = [];
  for (const file of trackedSources(root)) {
    const text = readFileSync(join(root, file), 'utf8');
    if (text.includes('nosemgrep')) problems.push(...checkSuppressionText(text, file));
  }
  return problems;
}
