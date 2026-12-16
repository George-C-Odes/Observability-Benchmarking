import { createHash } from 'node:crypto';

// Renovate bumps the Modern Web Guidance CLI pin in the APM skill source. APM deploys
// that source byte for byte and records each copy's SHA-256 in the lockfile, so the
// relay derives both from the validated source and the trusted base lockfile.
export const webGuidanceSkill = '.apm/skills/dashboard-web-guidance/SKILL.md';
export const webGuidanceDeployments = Object.freeze([
  '.agents/skills/dashboard-web-guidance/SKILL.md',
  '.claude/skills/dashboard-web-guidance/SKILL.md',
]);
export const webGuidanceVersionKey = 'MODERN_WEB_GUIDANCE_VERSION';

const packageMarker = 'modern-web-guidance@';
const commandPrefix = `npx --yes --ignore-scripts ${packageMarker}`;
const commandSuffix = ' search ';
const skillDirectory = 'skills/dashboard-web-guidance/';

function isStableVersion(value) {
  const parts = value.split('.');
  return parts.length === 3 && parts.every((part) => part.length > 0 && [...part].every((digit) => digit >= '0' && digit <= '9'));
}

function lines(content) {
  return content.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
}

/** Returns the single pinned CLI version; any other mention of the package is rejected. */
export function readWebGuidanceVersion(content) {
  const mentions = lines(content).filter((line) => line.includes(packageMarker));
  if (mentions.length !== 1 || !mentions[0].startsWith(commandPrefix)) {
    throw new Error('Expected one pinned modern-web-guidance command in the dashboard web guidance skill');
  }
  const rest = mentions[0].slice(commandPrefix.length);
  const end = rest.indexOf(commandSuffix);
  const version = end < 0 ? '' : rest.slice(0, end);
  if (!isStableVersion(version)) throw new Error('Expected a stable modern-web-guidance version (X.Y.Z)');
  return version;
}

/** Returns whether the version changed; rejects any other edit to the skill source. */
export function validateWebGuidanceChange(base, head) {
  const original = readWebGuidanceVersion(base);
  const proposed = readWebGuidanceVersion(head);
  const mask = (content, version) => content.replace(`${commandPrefix}${version}${commandSuffix}`, `${commandPrefix}<version>${commandSuffix}`);
  if (mask(base, original) !== mask(head, proposed)) {
    throw new Error('Renovate may change only the modern-web-guidance version in the dashboard web guidance skill');
  }
  return original !== proposed;
}

function sha256(content) {
  return `sha256:${createHash('sha256').update(Buffer.from(content, 'utf8')).digest('hex')}`;
}

function replaceOnce(rows, index, from, to, file) {
  if (index < 0 || rows[index].replace(/\r$/, '') !== from) {
    throw new Error(`APM lockfile does not record the base deployment of ${file}`);
  }
  rows[index] = rows[index].endsWith('\r') ? `${to}\r` : to;
}

function uniqueLine(trimmed, expected, file) {
  const first = trimmed.indexOf(expected);
  if (first < 0 || trimmed.indexOf(expected, first + 1) >= 0) {
    throw new Error(`Expected one APM lockfile record for ${file}`);
  }
  return first;
}

// A new deployment target would need its own copy and hash, so refuse to guess.
function requireKnownDeployments(trimmed) {
  const paths = webGuidanceDeployments.flatMap((file) => [file, file.slice(0, file.lastIndexOf('/'))]);
  const expected = new Set(paths.flatMap((file) => [`- ${file}`, `  value: ${file}`]));
  for (const row of trimmed) {
    if (!row.includes(skillDirectory.slice(0, -1)) || expected.has(row)) continue;
    if (!webGuidanceDeployments.some((file) => row.startsWith(`  ${file}: sha256:`))) {
      throw new Error('APM lockfile deploys the web guidance skill to an unexpected path');
    }
  }
}

/**
 * Rewrites only the recorded hashes of the deployed skill copies, from the base
 * source digest to the proposed one. Every other lockfile byte stays as in the base.
 */
export function refreshWebGuidanceLock(lock, baseSkill, headSkill) {
  const previous = sha256(baseSkill);
  const next = sha256(headSkill);
  const rows = lock.split('\n');
  const trimmed = lines(lock);
  requireKnownDeployments(trimmed);
  for (const file of webGuidanceDeployments) {
    const hashRow = uniqueLine(trimmed, `  ${file}: ${previous}`, file);
    replaceOnce(rows, hashRow, `  ${file}: ${previous}`, `  ${file}: ${next}`, file);
    const valueRow = uniqueLine(trimmed, `  value: ${file}`, file);
    let entryEnd = valueRow + 1;
    while (entryEnd < trimmed.length && trimmed[entryEnd].startsWith('  ')) entryEnd += 1;
    const entry = trimmed.slice(valueRow + 1, entryEnd);
    const hashes = entry.filter((row) => row.startsWith('  content_hash: '));
    if (hashes.length !== 1) throw new Error(`Expected one APM deployment hash for ${file}`);
    replaceOnce(rows, valueRow + 1 + entry.indexOf(hashes[0]), `  content_hash: ${previous}`, `  content_hash: ${next}`, file);
  }
  return rows.join('\n');
}
