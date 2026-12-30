import { createHash } from 'node:crypto';
import childProcess from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadManifestTemplatePaths, parseColonEnv, renderReadme, resolveRepoPath, templateVariableKeys } from '../readmes/render-readmes.mjs';
import { frameworkVersionKeys, generatedFrameworkPaths, generatedNextjsPaths } from './sync-framework-versions.mjs';
import { pythonLockVersionKeys, runCompiler } from './sync-django-versions.mjs';
import { pythonRuntimeLocks, regeneratePythonRuntimeLocks, validatePythonLockChange } from './python-lock-relay.mjs';
import { documentedActionPaths, validateDocumentedActionChange } from '../ci/workflow-action-versions.mjs';
import { codeqlActionSha, createCodeqlBundleLock, formatCodeqlBundleLock } from '../ci/codeql-bundle.mjs';
import { dockerCliDockerfile, dockerCliVersionKey, validateDockerCliChange } from './docker-cli-version.mjs';
import { observabilityCompose, observabilityVersionKeys, validateObservabilityChange } from './observability-versions.mjs';
import { formatPmdLock, pmdLock, pmdPom, pmdVersionKey, readPmdVersion, resolvePmdDigest, validatePmdChange } from './sync-pmd-version.mjs';
import { resolveReleaseLock } from '../ci/github-release-asset.mjs';
import { formatReleaseLock, parseReleaseToolPins, releaseLockPaths, releaseToolsPath } from '../ci/release-lock.mjs';
import { refreshWebGuidanceLock, validateWebGuidanceChange, webGuidanceDeployments, webGuidanceSkill, webGuidanceVersionKey } from './sync-web-guidance-version.mjs';

import { readNodeVersion } from './sync-node-versions.mjs';
import { dashboardPackageVersions, imageTemplateVariables, readDashboardPackageVersions } from './image-tags.mjs';

const envFile = 'compose/.env';
const nextManifest = 'utils/nextjs-dash/package.json';
const nextLock = 'utils/nextjs-dash/package-lock.json';
const actionGuide = 'docs/LINTING_AND_CODE_QUALITY.md';
const actionGuideTemplate = 'docs/LINTING_AND_CODE_QUALITY.template.md';
const codeqlAction = '.github/actions/codeql-action/action.yml';
const codeqlLock = '.github/actions/codeql-action/bundle-lock.json';
const apmPin = 'scripts/apm-version.txt';
const apmLock = 'apm.lock.yaml';
const readmeManifest = 'scripts/readmes/render-readmes.manifest.json';
const relayCommitMessages = {
  env: 'chore: relay framework versions from compose/.env',
  nextjs: 'chore: relay Next.js image tags from package.json',
  actions: 'chore: relay documented GitHub Actions versions and the CodeQL bundle lock',
  dockerCli: 'chore: relay the documented Docker CLI version',
  observability: 'chore: relay documented observability stack versions',
  pmd: 'chore: relay the PMD version to its CI lock and docs',
  releaseTools: 'chore: relay release tool versions to their CI locks',
  apm: 'chore: refresh the APM package lockfile',
  webGuidance: 'chore: refresh the deployed web guidance skill and APM lockfile',
  pythonLock: 'chore: regenerate Python locks and docs for Renovate pins',
};

function validateNextjsManifest(base, head) {
  const original = JSON.parse(base);
  const proposed = JSON.parse(head);
  const masked = (manifest) => {
    const copy = structuredClone(manifest);
    for (const section of ['dependencies', 'devDependencies']) {
      for (const [name, version] of Object.entries(copy[section] ?? {})) {
        if (!matchesEntireString(version, /^[~^]?\d+\.\d+\.\d+$/)) throw new Error('Expected a stable npm version');
        copy[section][name] = '<version>';
      }
    }
    return copy;
  };
  if (JSON.stringify(masked(original)) !== JSON.stringify(masked(proposed))) {
    throw new Error('Only existing npm dependency versions may change');
  }
  if (!matchesEntireString(proposed.dependencies.next, /^\d+\.\d+\.\d+$/)) {
    throw new Error('Next.js must use a stable npm version without a range');
  }
  readDashboardPackageVersions(proposed);
  return { original, proposed };
}

// expectedLock must be independently generated from the trusted base lock, never
// from the proposal: npm can preserve malicious resolved/integrity fields.
export function validateNextjsChange(base, head, lock, expectedLock) {
  const { original, proposed } = validateNextjsManifest(base, head);
  const parsedLock = JSON.parse(lock);
  if (parsedLock.lockfileVersion !== 3 || parsedLock.name !== proposed.name
      || parsedLock.version !== proposed.version) throw new Error('Expected the dashboard npm lockfile');
  for (const section of ['dependencies', 'devDependencies']) {
    if (JSON.stringify(parsedLock.packages?.['']?.[section]) !== JSON.stringify(proposed[section])) {
      throw new Error('Lockfile root must match the proposed dependency versions');
    }
  }
  if (!expectedLock || !isDeepStrictEqual(parsedLock, JSON.parse(expectedLock))) {
    throw new Error('Complete lockfile must match trusted npm regeneration');
  }
  return dashboardPackageVersions
    .filter(([_key, section, name]) => original[section][name] !== proposed[section][name])
    .map(([key]) => key);
}

export function regenerateNextjsLock(manifest, baseLock) {
  // Use the npm shipped with the trusted Node installation, never a PR binary
  // or a Windows shell wrapper. The workflow checks out only the trusted base.
  const nodeDirectory = path.dirname(realpathSync(process.execPath));
  const npmCli = [path.join(nodeDirectory, 'bin/node_modules/npm/bin/npm-cli.js'),
    path.join(nodeDirectory, 'node_modules/npm/bin/npm-cli.js'),
    path.resolve(nodeDirectory, '../lib/node_modules/npm/bin/npm-cli.js')].find(existsSync);
  if (!npmCli) throw new Error('Cannot locate npm in the trusted Node installation');
  const npmVersion = JSON.parse(readFileSync(path.join(path.dirname(npmCli), '../package.json'), 'utf8')).version;
  const packageManager = JSON.parse(manifest).packageManager;
  if (packageManager && packageManager !== `npm@${npmVersion}`) {
    throw new Error('Trusted npm version must match the dashboard packageManager pin');
  }
  const directory = mkdtempSync(path.join(os.tmpdir(), 'renovate-nextjs-lock-'));
  try {
    writeFileSync(path.join(directory, 'package.json'), manifest);
    writeFileSync(path.join(directory, 'package-lock.json'), baseLock);
    for (const file of ['user.npmrc', 'global.npmrc']) writeFileSync(path.join(directory, file), '');
    // Do not expose GitHub tokens, user npm config, or the shared npm cache.
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
      TEMP: directory, TMP: directory, HOME: directory, USERPROFILE: directory };
    const result = childProcess.spawnSync(process.execPath, [npmCli, 'install', '--package-lock-only',
      '--ignore-scripts', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org/',
      '--update-notifier=false',
      '--fetch-retries=0', '--fetch-timeout=60000', '--cache', path.join(directory, 'cache'),
      '--userconfig', path.join(directory, 'user.npmrc'), '--globalconfig', path.join(directory, 'global.npmrc')],
    { cwd: directory, env, encoding: 'utf8', timeout: 300_000, maxBuffer: 1024 * 1024, shell: false });
    if (result.error || result.status !== 0) {
      const detail = result.error?.code ?? (result.signal ? `signal ${result.signal}` : `exit ${result.status}`);
      throw new Error(`Trusted npm lockfile regeneration failed (${detail})`);
    }
    return readFileSync(path.join(directory, 'package-lock.json'), 'utf8');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function matchesEntireString(value, pattern) {
  return typeof value === 'string' && pattern.exec(value)?.[0] === value;
}

function requireGitSha(value) {
  if (!matchesEntireString(value, /^[a-f0-9]{40}$/)) throw new Error('Expected a full Git SHA');
  return value;
}

function requireRenovateRef(value) {
  // Keep nested Renovate branches, but reject Git-invalid names and URL syntax.
  if (!matchesEntireString(value, /^renovate\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/)
      || value.includes('..') || value.split('/').some((part) => part.endsWith('.') || part.endsWith('.lock'))) {
    throw new Error('Expected a valid Renovate branch ref');
  }
  return value;
}

export function buildGitHubRequest(operation, repository, identifier) {
  if (!matchesEntireString(repository, /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/)
      || ['.', '..'].includes(repository.split('/')[1])) {
    throw new Error('Expected an owner/repository GitHub identifier');
  }
  const [owner, repo] = repository.split('/');
  // Validation rejects invalid identifiers; standard component encoding also
  // makes sanitization explicit to taint analyzers. Never encode a whole route.
  const repositoryPath = `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  let route;
  let method = 'GET';
  switch (operation) {
    case 'readPull':
      if (!Number.isSafeInteger(identifier) || identifier <= 0) throw new Error('Expected a positive PR number');
      route = `pulls/${encodeURIComponent(String(identifier))}`;
      break;
    case 'readCommit':
      route = `git/commits/${encodeURIComponent(requireGitSha(identifier))}`;
      break;
    case 'readTree':
      route = `git/trees/${encodeURIComponent(requireGitSha(identifier))}?recursive=1`;
      break;
    case 'readBlob':
      route = `git/blobs/${encodeURIComponent(requireGitSha(identifier))}`;
      break;
    case 'createBlob':
      route = 'git/blobs';
      method = 'POST';
      break;
    case 'createTree':
      route = 'git/trees';
      method = 'POST';
      break;
    case 'createCommit':
      route = 'git/commits';
      method = 'POST';
      break;
    case 'updateRef':
      route = `git/refs/heads/${encodeURIComponent(requireRenovateRef(identifier))}`;
      method = 'PATCH';
      break;
    default:
      throw new Error('Unsupported GitHub API operation');
  }
  return { url: `https://api.github.com/repos/${repositoryPath}/${route}`, method };
}

export function validateVersionChange(base, head) {
  const read = (content) => {
    const versions = {};
    let masked = content;
    for (const key of frameworkVersionKeys) {
      const pattern = new RegExp(String.raw`(^|\r?\n)(${key}:[ \t]*)(\S+)(?=[ \t]*(?:\r?\n|$))`, 'g');
      const matches = [...content.matchAll(pattern)];
      if (matches.length !== 1 || !/^\d[A-Za-z0-9_.-]*$/.test(matches[0][3])) {
        throw new Error(`Expected one literal framework version: ${key}`);
      }
      versions[key] = matches[0][3];
      masked = masked.replace(pattern, (_match, newline, prefix) => `${newline}${prefix}<version>`);
    }
    readNodeVersion(versions);
    return { versions, masked };
  };
  const original = read(base);
  const proposed = read(head);
  if (original.masked !== proposed.masked) throw new Error('Renovate may change only active framework version values in compose/.env');
  return frameworkVersionKeys.filter((key) => original.versions[key] !== proposed.versions[key]);
}

export function assertRenovatePullRequest(pr, repository, baseSha) {
  if (pr.state !== 'open' || pr.user?.login !== 'renovate[bot]' || pr.head?.repo?.full_name !== repository
      || pr.base?.repo?.full_name !== repository || !pr.head.ref.startsWith('renovate/')
      || pr.base.sha !== baseSha) {
    throw new Error('Expected an open, same-repository Renovate PR at the trusted base revision');
  }
  requireGitSha(baseSha);
  requireGitSha(pr.head.sha);
  requireRenovateRef(pr.head.ref);
}

export function gitBlobSha(content) {
  const bytes = Buffer.from(content, 'utf8');
  // S4790 review: SHA-1 is required to match GitHub's Git blob object IDs.
  // This is Git change detection, not password hashing, signing or authentication;
  // PR identity, repository scope and file modes are validated independently.
  // Do not reuse this helper for security-sensitive digests or disable S4790 globally.
  // nosemgrep: javascript.node-stdlib.cryptography.crypto-weak-algorithm.crypto-weak-algorithm
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex'); // NOSONAR - S4790: required Git blob-ID compatibility; rationale above.
}

export function selectGeneratedUpdates(files, baseEntries, headEntries) {
  return files.filter(({ file, content }) => {
    const original = baseEntries.get(file);
    const current = headEntries.get(file);
    for (const entry of [original, current]) {
      if (entry?.type !== 'blob' || !['100644', '100755'].includes(entry.mode)) {
        throw new Error(`Expected a regular tracked file, not a symlink: ${file}`);
      }
      requireGitSha(entry.sha);
    }
    if (current.mode !== original.mode) throw new Error(`Expected an unchanged regular file mode: ${file}`);
    if (current.sha === gitBlobSha(content)) return false; // Repeat runs are a no-op.
    if (current.sha !== original.sha) throw new Error(`Refusing to overwrite a PR edit to ${file}`);
    return true;
  });
}

export function validateFrameworkTree(baseEntries, headEntries, allowed) {
  for (const file of new Set([...baseEntries.keys(), ...headEntries.keys()])) {
    const original = baseEntries.get(file);
    const proposed = headEntries.get(file);
    if (original?.type === 'tree' && proposed?.type === 'tree') continue;
    if (original?.sha === proposed?.sha && original?.mode === proposed?.mode) continue;
    if (!allowed.has(file)) throw new Error(`Unexpected file in framework PR: ${file}`);
    if (proposed?.type !== 'blob' || !['100644', '100755'].includes(proposed.mode) || proposed.mode !== original?.mode) {
      throw new Error(`Expected an unchanged regular file mode: ${file}`);
    }
  }
}

export async function api(operation, token, { identifier, body } = {}) {
  if (!token) throw new Error('Missing GitHub token');
  const { url, method } = buildGitHubRequest(operation, process.env.GITHUB_REPOSITORY, identifier);
  // Reviewed S8476 false positive (PR 424, issue AaGY1oYFDeJydjxQPt0K):
  // Sonar carries readCommit's response tree SHA into updateRef, but that caller
  // selects readTree, which requires a full SHA; updateRef requires a Renovate ref.
  // Fixed operations/origin/repository scope, strict identifier validation and
  // per-component encoding prevent URL injection; redirects are rejected below.
  // renovate-framework-sync.test.mjs verifies zero subsequent requests for the
  // reported SHA-to-ref path and malicious inputs, plus valid publication behavior.
  // User-approved 2026-11-02: JavaScript NOSONAR is line-wide, NOT S8476-only;
  // it also hides other findings at this shared sink. Re-review/remove if callers,
  // scope, validators, encoding or redirect policy change. Never copy by default.
  const response = await fetch(url, { // NOSONAR - reviewed S8476 false positive; line-wide scope explicitly accepted above.
    method, redirect: 'error', signal: AbortSignal.timeout(60_000),
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error(`GitHub API ${operation} failed (${response.status})`);
  return response.json();
}

async function readTree(commitSha, token) {
  const commit = await api('readCommit', token, { identifier: commitSha });
  const tree = await api('readTree', token, { identifier: commit.tree.sha });
  if (tree.truncated) throw new Error('Cannot validate a truncated Git tree');
  return { sha: commit.tree.sha, entries: new Map(tree.tree.map((entry) => [entry.path, entry])) };
}

async function readBlob(tree, file, token) {
  const entry = tree.entries.get(file);
  if (entry?.type !== 'blob' || !['100644', '100755'].includes(entry.mode)) {
    throw new Error(`Expected a regular tracked file, not a symlink: ${file}`);
  }
  const blob = await api('readBlob', token, { identifier: entry.sha });
  if (blob.encoding !== 'base64') throw new Error(`Unexpected blob encoding: ${file}`);
  return Buffer.from(blob.content, 'base64').toString('utf8');
}

function statePath() {
  if (!process.env.RUNNER_TEMP) throw new Error('RUNNER_TEMP must be set by the trusted Actions runner');
  return path.join(process.env.RUNNER_TEMP, 'renovate-framework-sync.json');
}

function readTrusted(file) {
  return readFileSync(resolveRepoPath(file), 'utf8');
}

async function prepareVersionInputs(baseTree, headTree, route, token) {
  const baseEnv = await readBlob(baseTree, envFile, token);
  const headEnv = await readBlob(headTree, envFile, token);
  let changed;
  let manifest;
  const allowed = new Set(route === 'nextjs'
    ? [nextManifest, nextLock, ...generatedNextjsPaths()]
    : [envFile, ...generatedFrameworkPaths()]);
  // Reject source/config edits before invoking npm or materializing PR data.
  validateFrameworkTree(baseTree.entries, headTree.entries, allowed);
  if (route === 'nextjs') {
    if (baseEnv !== headEnv) throw new Error('npm relay may not change compose/.env');
    const original = await readBlob(baseTree, nextManifest, token);
    manifest = await readBlob(headTree, nextManifest, token);
    const lock = await readBlob(headTree, nextLock, token);
    validateNextjsManifest(original, manifest);
    const baseLock = await readBlob(baseTree, nextLock, token);
    const expectedLock = regenerateNextjsLock(manifest, baseLock);
    changed = validateNextjsChange(original, manifest, lock, expectedLock);
  } else changed = validateVersionChange(baseEnv, headEnv);
  if (changed.length) {
    if (route === 'nextjs') writeFileSync(resolveRepoPath(nextManifest), manifest, 'utf8');
    else writeFileSync(resolveRepoPath(envFile), headEnv, 'utf8');
  }
  return { changed };
}

// The relay regenerates the lock for a new pin, so Renovate PRs need no manual
// refresh. An unchanged pin keeps the base lock, so no lock edit rides along.
async function codeqlLockUpdates(baseTree, headTree, newPin, token) {
  if (!newPin) {
    if (baseTree.entries.get(codeqlLock)?.sha !== headTree.entries.get(codeqlLock)?.sha) {
      throw new Error('A CodeQL bundle lock change requires a new CodeQL action SHA');
    }
    return [];
  }
  // Only the validated wrapper SHA selects requests to the upstream action;
  // the PR's lock is never read. Publication refuses to overwrite a PR edit that
  // differs from this result, and accepts one that matches it byte for byte.
  return [{ file: codeqlLock, content: formatCodeqlBundleLock(await createCodeqlBundleLock(newPin, fetch, { token })) }];
}

async function prepareActionGuide(baseTree, headTree, token) {
  validateFrameworkTree(baseTree.entries, headTree.entries, new Set([...documentedActionPaths, actionGuide, codeqlLock]));
  const changed = documentedActionPaths.filter((file) => baseTree.entries.get(file)?.sha !== headTree.entries.get(file)?.sha);
  const proposedWrappers = new Map();
  let newPin;
  for (const file of changed) {
    const base = await readBlob(baseTree, file, token);
    const head = await readBlob(headTree, file, token);
    validateDocumentedActionChange(file, base, head);
    proposedWrappers.set(file, head);
    if (file === codeqlAction) {
      const proposedPin = codeqlActionSha(head);
      if (proposedPin !== codeqlActionSha(base)) newPin = proposedPin;
    }
  }
  const locks = await codeqlLockUpdates(baseTree, headTree, newPin, token);
  if (!changed.length) return { changed };

  const variables = imageTemplateVariables(parseColonEnv(readTrusted(envFile)));
  // The proposed wrappers stay in memory and are read only by the Markdown renderer.
  const guide = renderReadme(readTrusted(actionGuideTemplate), variables,
    (file) => proposedWrappers.get(file) ?? readTrusted(file));
  const files = selectGeneratedUpdates([...locks, { file: actionGuide, content: guide }], baseTree.entries, headTree.entries);
  return { changed: files.length ? changed : [], files };
}

// Every registered template that uses a placeholder, read from the trusted base.
function documentsUsing(key) {
  return loadManifestTemplatePaths(readmeManifest)
    .filter((template) => templateVariableKeys(readTrusted(template)).has(key))
    .map((template) => ({ template, file: template.replace(/\.template(\.[a-z]+)$/, '$1') }));
}

export function dockerCliDocuments() {
  return documentsUsing(dockerCliVersionKey);
}

// Templates using any observability placeholder, deduplicated in manifest order.
export function observabilityDocuments() {
  const seen = new Set();
  return observabilityVersionKeys.flatMap((key) => documentsUsing(key))
    .filter(({ file }) => !seen.has(file) && seen.add(file));
}

export function pmdDocuments() {
  return documentsUsing(pmdVersionKey);
}

async function prepareDockerCliDocs(baseTree, headTree, token) {
  const documents = dockerCliDocuments();
  validateFrameworkTree(baseTree.entries, headTree.entries, new Set([dockerCliDockerfile, ...documents.map(({ file }) => file)]));
  const base = await readBlob(baseTree, dockerCliDockerfile, token);
  const head = await readBlob(headTree, dockerCliDockerfile, token);
  if (!validateDockerCliChange(base, head)) return { changed: [] };

  const variables = imageTemplateVariables(parseColonEnv(readTrusted(envFile)));
  // The proposed Dockerfile stays in memory and is read only by the Markdown renderer.
  const readSource = (file) => (file === dockerCliDockerfile ? head : readTrusted(file));
  const rendered = documents.map(({ template, file }) => ({ file, content: renderReadme(readTrusted(template), variables, readSource) }));
  const docs = selectGeneratedUpdates(rendered, baseTree.entries, headTree.entries);
  return { changed: docs.length ? [dockerCliVersionKey] : [], docs };
}

async function prepareObservabilityDocs(baseTree, headTree, token) {
  const documents = observabilityDocuments();
  validateFrameworkTree(baseTree.entries, headTree.entries, new Set([observabilityCompose, ...documents.map(({ file }) => file)]));
  const base = await readBlob(baseTree, observabilityCompose, token);
  const head = await readBlob(headTree, observabilityCompose, token);
  const changedKeys = validateObservabilityChange(base, head);
  if (!changedKeys.length) return { changed: [] };

  const variables = imageTemplateVariables(parseColonEnv(readTrusted(envFile)));
  // The proposed Compose file stays in memory and is read only by the Markdown renderer.
  const readSource = (file) => (file === observabilityCompose ? head : readTrusted(file));
  const rendered = documents.map(({ template, file }) => ({ file, content: renderReadme(readTrusted(template), variables, readSource) }));
  const docs = selectGeneratedUpdates(rendered, baseTree.entries, headTree.entries);
  return { changed: docs.length ? changedKeys : [], docs };
}

async function preparePmd(baseTree, headTree, token) {
  const documents = pmdDocuments();
  // The generated lock and docs stay allowed so a repeat run accepts the relay's own commit.
  validateFrameworkTree(baseTree.entries, headTree.entries, new Set([pmdPom, pmdLock, ...documents.map(({ file }) => file)]));
  const base = await readBlob(baseTree, pmdPom, token);
  const head = await readBlob(headTree, pmdPom, token);
  if (!validatePmdChange(base, head)) return { changed: [] };

  // Only the validated X.Y.Z version selects the upstream release lookup;
  // the digest comes from GitHub's metadata for PMD's own asset, never from the PR.
  const version = readPmdVersion(head);
  const lock = formatPmdLock(version, await resolvePmdDigest(version, fetch, { token }));
  const variables = imageTemplateVariables(parseColonEnv(readTrusted(envFile)));
  // The proposed POM stays in memory and is read only by the Markdown renderer.
  const readSource = (file) => (file === pmdPom ? head : readTrusted(file));
  const rendered = documents.map(({ template, file }) => ({ file, content: renderReadme(readTrusted(template), variables, readSource) }));
  const files = selectGeneratedUpdates([{ file: pmdLock, content: lock }, ...rendered], baseTree.entries, headTree.entries);
  return { changed: files.length ? [pmdVersionKey] : [], files };
}

async function prepareReleaseTools(baseTree, headTree, token) {
  // The generated locks stay allowed so a repeat run accepts the relay's own commit;
  // publication still refuses to overwrite any PR edit to them.
  const locks = Object.values(releaseLockPaths);
  validateFrameworkTree(baseTree.entries, headTree.entries, new Set([releaseToolsPath, ...locks]));
  const base = parseReleaseToolPins(await readBlob(baseTree, releaseToolsPath, token));
  const head = parseReleaseToolPins(await readBlob(headTree, releaseToolsPath, token));
  const tools = Object.keys(head).filter((tool) => head[tool] !== base[tool]);
  // Only a changed pin regenerates its lock, so any other lock must equal the base;
  // otherwise publication would carry an unvalidated lock edit forward.
  for (const [tool, lock] of Object.entries(releaseLockPaths)) {
    if (!tools.includes(tool) && headTree.entries.get(lock)?.sha !== baseTree.entries.get(lock)?.sha) {
      throw new Error(`Refusing an edit to ${lock} without a ${tool} pin change`);
    }
  }
  if (!tools.length) return { changed: [] };
  // Only each validated version selects the upstream release lookup; the
  // asset ID and digest come from GitHub's metadata for the tool's own asset.
  const generated = await Array.fromAsync(tools, async (tool) => ({
    file: releaseLockPaths[tool], content: formatReleaseLock(tool, await resolveReleaseLock(tool, head[tool], fetch, { token })),
  }));
  const files = selectGeneratedUpdates(generated, baseTree.entries, headTree.entries);
  return { changed: files.length ? tools : [], files };
}

function readApmVersion(content) {
  if (!matchesEntireString(content, /^[0-9]+\.[0-9]+\.[0-9]+(?:\r?\n)?$/)) {
    throw new Error('Expected exactly one stable APM CLI version (X.Y.Z)');
  }
  return content.trimEnd();
}

async function prepareApm(baseTree, headTree, token) {
  validateFrameworkTree(baseTree.entries, headTree.entries, new Set([apmPin, apmLock]));
  const original = readApmVersion(await readBlob(baseTree, apmPin, token));
  const apmVersion = readApmVersion(await readBlob(headTree, apmPin, token));
  return { changed: original === apmVersion ? [] : ['apm-cli'], apmVersion };
}

async function prepareWebGuidance(baseTree, headTree, token) {
  const generated = [...webGuidanceDeployments, apmLock];
  // The generated copies and lockfile stay allowed so a repeat run accepts the relay's own commit;
  // publication still refuses to overwrite any PR edit to them.
  validateFrameworkTree(baseTree.entries, headTree.entries, new Set([webGuidanceSkill, ...generated]));
  const base = await readBlob(baseTree, webGuidanceSkill, token);
  const head = await readBlob(headTree, webGuidanceSkill, token);
  if (!validateWebGuidanceChange(base, head)) {
    // Without a pin change nothing is regenerated, so no generated-file edit may ride along.
    for (const file of generated) {
      if (headTree.entries.get(file)?.sha !== baseTree.entries.get(file)?.sha) {
        throw new Error(`Refusing an edit to ${file} without a modern-web-guidance version change`);
      }
    }
    return { changed: [] };
  }
  // APM deploys the source byte for byte; a base that differs has no trustworthy hash to replace.
  for (const file of webGuidanceDeployments) {
    if (baseTree.entries.get(file)?.sha !== baseTree.entries.get(webGuidanceSkill)?.sha) {
      throw new Error(`Base deployment is not a copy of the skill source: ${file}`);
    }
  }
  const lock = refreshWebGuidanceLock(await readBlob(baseTree, apmLock, token), base, head);
  const files = selectGeneratedUpdates([...webGuidanceDeployments.map((file) => ({ file, content: head })),
    { file: apmLock, content: lock }], baseTree.entries, headTree.entries);
  return { changed: files.length ? [webGuidanceVersionKey] : [], files };
}

async function preparePythonLocks(baseTree, headTree, token) {
  // Generated paths stay allowed so a repeat run accepts the relay's own commit;
  // publication still refuses to overwrite any PR edit to them.
  validateFrameworkTree(baseTree.entries, headTree.entries, new Set(generatedFrameworkPaths()));
  const base = {};
  const proposed = {};
  for (const file of pythonRuntimeLocks) {
    base[file] = await readBlob(baseTree, file, token);
    proposed[file] = await readBlob(headTree, file, token);
  }
  const changes = validatePythonLockChange(base, proposed);
  return { changed: [...new Set(changes.map(({ packageName }) => packageName))], proposed };
}

// Runs after the hash-locked compiler is installed; the PR's locks are data only.
export function relayPythonLocks({ workspace = resolveRepoPath('.'), run = runCompiler } = {}) {
  const state = JSON.parse(readFileSync(statePath(), 'utf8'));
  if (state.route !== 'pythonLock') throw new Error('Expected a prepared Python lock relay');
  const changes = regeneratePythonRuntimeLocks(state.proposed, { workspace, run });
  console.log(changes.length ? `Regenerated Python locks for ${changes.map(({ packageName, to }) => `${packageName}==${to}`).join(', ')}` : 'No Python lock changes');
}

export async function prepare(event, token, route = 'env') {
  if (!Object.hasOwn(relayCommitMessages, route)) throw new Error('Unknown version relay route');
  const baseSha = event.pull_request.base.sha;
  const pr = await api('readPull', token, { identifier: event.number });
  assertRenovatePullRequest(pr, process.env.GITHUB_REPOSITORY, baseSha);
  const generatedHead = process.env.APM_GENERATED_HEAD_SHA;
  if (route === 'apm' && generatedHead !== undefined && generatedHead !== pr.head.sha) {
    throw new Error('PR head changed after APM generation; rerun on the new revision');
  }
  const baseTree = await readTree(baseSha, token);
  const headTree = await readTree(pr.head.sha, token);
  let prepared;
  if (route === 'actions') prepared = await prepareActionGuide(baseTree, headTree, token);
  else if (route === 'apm') prepared = await prepareApm(baseTree, headTree, token);
  else if (route === 'dockerCli') prepared = await prepareDockerCliDocs(baseTree, headTree, token);
  else if (route === 'observability') prepared = await prepareObservabilityDocs(baseTree, headTree, token);
  else if (route === 'pmd') prepared = await preparePmd(baseTree, headTree, token);
  else if (route === 'releaseTools') prepared = await prepareReleaseTools(baseTree, headTree, token);
  else if (route === 'pythonLock') prepared = await preparePythonLocks(baseTree, headTree, token);
  else if (route === 'webGuidance') prepared = await prepareWebGuidance(baseTree, headTree, token);
  else prepared = await prepareVersionInputs(baseTree, headTree, route, token);
  const { changed } = prepared;
  writeFileSync(statePath(), JSON.stringify({ number: event.number, baseSha, headSha: pr.head.sha, ref: pr.head.ref, route, ...prepared }));
  const pythonLocks = changed.length > 0 && (route === 'pythonLock' || changed.some((key) => pythonLockVersionKeys.includes(key)));
  appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed.length > 0}\npython_locks=${pythonLocks}\n`);
  if (route === 'apm') appendFileSync(process.env.GITHUB_OUTPUT, `apm_version=${prepared.apmVersion}\nhead_sha=${pr.head.sha}\n`);
  console.log(changed.length ? `Synchronizing ${changed.join(', ')}` : 'No version changes to synchronize');
}

function generatedApmLock(version) {
  // The lock crosses runners as a single environment value. Keep it within
  // Linux's per-variable size limit, including its base64 expansion.
  const encoded = process.env.APM_GENERATED_LOCK;
  if (!encoded || encoded.length > 120 * 1024) throw new Error('Missing or oversized generated APM lockfile');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) throw new Error('Invalid generated APM lockfile encoding');
  const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const versions = content.split(/\r?\n/).filter((line) => line.startsWith('apm_version:'));
  if (versions.length !== 1 || versions[0] !== `apm_version: ${version}`) {
    throw new Error('Generated APM lockfile does not match the proposed CLI version');
  }
  return { file: apmLock, content };
}

function generatedFiles(state) {
  if (state.route === 'apm') return [generatedApmLock(state.apmVersion)];
  if (state.route === 'dockerCli' || state.route === 'observability') return state.docs;
  if (['actions', 'pmd', 'releaseTools', 'webGuidance'].includes(state.route)) return state.files;
  return [...new Set(state.route === 'nextjs' ? generatedNextjsPaths() : generatedFrameworkPaths())].map((file) => ({
    file, content: readFileSync(resolveRepoPath(file), 'utf8'),
  }));
}

export async function publish(token) {
  const state = JSON.parse(readFileSync(statePath(), 'utf8'));
  if (!state.changed.length) return;
  const pr = await api('readPull', token, { identifier: state.number });
  assertRenovatePullRequest(pr, process.env.GITHUB_REPOSITORY, state.baseSha);
  if (pr.head.sha !== state.headSha || pr.head.ref !== state.ref) throw new Error('PR head changed during synchronization; rerun on the new revision');
  const baseTree = await readTree(state.baseSha, token);
  const headTree = await readTree(state.headSha, token);
  const updates = selectGeneratedUpdates(generatedFiles(state), baseTree.entries, headTree.entries);
  if (!updates.length) { console.log('Generated versions are already synchronized'); return; }
  // A PAT/App token, unlike GITHUB_TOKEN, triggers the normal path-scoped CI on the new commit.
  const writeToken = process.env.RENOVATE_SYNC_TOKEN;
  if (!writeToken) throw new Error('Configure RENOVATE_SYNC_TOKEN (contents: write, pull requests: read) so generated commits trigger CI');
  // Await each upload in order to avoid concurrent GitHub content-creation requests.
  const entries = await Array.fromAsync(updates, async ({ file, content }) => {
    const blob = await api('createBlob', writeToken, { body: { content: Buffer.from(content).toString('base64'), encoding: 'base64' } });
    requireGitSha(blob.sha);
    return { path: file, mode: baseTree.entries.get(file).mode, type: 'blob', sha: blob.sha };
  });
  const tree = await api('createTree', writeToken, { body: { base_tree: headTree.sha, tree: entries } });
  requireGitSha(tree.sha);
  const commit = await api('createCommit', writeToken, { body: {
    message: relayCommitMessages[state.route ?? 'env'], tree: tree.sha, parents: [state.headSha],
    author: { name: 'github-actions[bot]', email: '41898282+github-actions[bot]@users.noreply.github.com' },
  } });
  requireGitSha(commit.sha);
  await api('updateRef', writeToken, { identifier: state.ref, body: { sha: commit.sha, force: false } });
  console.log(`Committed ${updates.length} generated files to the Renovate PR`);
}

// Synchronization routes by label, highest priority first. A PR carrying several
// relay labels runs only the first matching route, as the workflow always has.
export const syncRoutes = Object.freeze([
  ['framework-version', 'framework'],
  ['nextjs-version', 'nextjs'],
  ['action-docs-version', 'actions'],
  ['docker-cli-version', 'docker-cli'],
  ['observability-version', 'observability'],
  ['pmd-version', 'pmd'],
  ['release-tool-version', 'release-tools'],
  ['python-lock', 'python-lock'],
  ['web-guidance-version', 'web-guidance'],
]);

/** Returns the single route for the PR's labels, or 'none'. Only literal route names are returned. */
export function selectSyncRoute(labels) {
  const names = new Set((Array.isArray(labels) ? labels : []).map((label) => label?.name).filter((name) => typeof name === 'string'));
  return syncRoutes.find(([label]) => names.has(label))?.[1] ?? 'none';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const mode = process.argv[2];
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    if (mode === 'route') appendFileSync(process.env.GITHUB_OUTPUT, `name=${selectSyncRoute(event.pull_request?.labels)}\n`);
    else if (mode === 'prepare') await prepare(event, process.env.GH_TOKEN);
    else if (mode === 'prepare-nextjs') await prepare(event, process.env.GH_TOKEN, 'nextjs');
    else if (mode === 'prepare-actions') await prepare(event, process.env.GH_TOKEN, 'actions');
    else if (mode === 'prepare-apm') await prepare(event, process.env.GH_TOKEN, 'apm');
    else if (mode === 'prepare-docker-cli') await prepare(event, process.env.GH_TOKEN, 'dockerCli');
    else if (mode === 'prepare-observability') await prepare(event, process.env.GH_TOKEN, 'observability');
    else if (mode === 'prepare-pmd') await prepare(event, process.env.GH_TOKEN, 'pmd');
    else if (mode === 'prepare-release-tools') await prepare(event, process.env.GH_TOKEN, 'releaseTools');
    else if (mode === 'prepare-python-lock') await prepare(event, process.env.GH_TOKEN, 'pythonLock');
    else if (mode === 'prepare-web-guidance') await prepare(event, process.env.GH_TOKEN, 'webGuidance');
    else if (mode === 'relay-python-lock') relayPythonLocks();
    else if (mode === 'publish') await publish(process.env.GH_TOKEN);
    else throw new Error('Usage: node scripts/versions/renovate-framework-sync.mjs route|prepare|prepare-nextjs|prepare-actions|prepare-apm|prepare-docker-cli|prepare-observability|prepare-pmd|prepare-release-tools|prepare-python-lock|prepare-web-guidance|relay-python-lock|publish');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
