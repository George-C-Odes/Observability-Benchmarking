import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { releaseTools } from './github-release-asset.mjs';

// Renovate bumps only these version pins; the trusted relay regenerates each
// tool's lock (asset name, asset ID, SHA-256) from GitHub's release metadata.
export const releaseToolsPath = '.github/release-tools.json';
export const releaseLockPaths = Object.freeze({
  'golangci-lint': '.github/golangci-lint-lock.json',
  qodana: '.github/qodana-cli-lock.json',
});

// Each tool's checked-in lock. Only these literal files can be read.
function lockFile(tool) {
  if (tool === 'qodana') return new URL('../../.github/qodana-cli-lock.json', import.meta.url);
  if (tool === 'golangci-lint') return new URL('../../.github/golangci-lint-lock.json', import.meta.url);
  throw new Error('Unsupported release lock tool');
}

/**
 * Validates a lock against its reviewed tool profile and returns the pinned
 * version, digest, release download URL and the asset-ID API fallback URL.
 * Both URLs are built from validated fields; nothing is fetched here.
 */
export function releaseLockOutputs(tool, lock) {
  const profile = releaseTools.get(tool);
  if (!profile) throw new Error('Unsupported release lock tool');
  const { repository, version, assetName, assetId, sha256 } = lock ?? {};
  if (repository !== profile.repository) throw new Error(`${profile.label} lock repository mismatch`);
  if (typeof version !== 'string' || !profile.versionPattern.test(version)) throw new Error(`Invalid ${profile.versionLabel} lock version`);
  if (assetName !== profile.assetName(version)) throw new Error(`${profile.label} lock asset name mismatch`);
  if (!Number.isSafeInteger(assetId) || assetId <= 0) throw new Error(`Invalid ${profile.label} lock asset ID`);
  if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error(`Invalid ${profile.label} lock SHA-256`);
  return {
    version,
    sha256,
    url: `https://github.com/${repository}/releases/download/v${version}/${assetName}`,
    fallback_url: `https://api.github.com/repos/${repository}/releases/assets/${assetId}`,
  };
}

/** Parses the pin file: exactly one valid version per reviewed tool, nothing else. */
export function parseReleaseToolPins(content) {
  let pins;
  try {
    pins = JSON.parse(content);
  } catch {
    throw new Error(`${releaseToolsPath} must be valid JSON`);
  }
  if (!pins || typeof pins !== 'object' || Array.isArray(pins)) throw new Error(`${releaseToolsPath} must be a JSON object`);
  const expected = Object.keys(releaseLockPaths);
  const keys = Object.keys(pins);
  if (keys.length !== expected.length || !expected.every((tool) => Object.hasOwn(pins, tool))) {
    throw new Error(`${releaseToolsPath} must pin exactly: ${expected.join(', ')}`);
  }
  for (const tool of expected) {
    const profile = releaseTools.get(tool);
    if (typeof pins[tool] !== 'string' || !profile.versionPattern.test(pins[tool])) {
      throw new Error(`Invalid ${profile.versionLabel} version pin`);
    }
  }
  return Object.fromEntries(expected.map((tool) => [tool, pins[tool]]));
}

/** Serializes a validated lock record in the checked-in canonical form. */
export function formatReleaseLock(tool, lock) {
  releaseLockOutputs(tool, lock);
  const { repository, version, assetName, assetId, sha256 } = lock;
  return `${JSON.stringify({ repository, version, assetName, assetId, sha256 }, null, 2)}\n`;
}

export function readReleaseToolPins() {
  return parseReleaseToolPins(readFileSync(new URL('../../.github/release-tools.json', import.meta.url), 'utf8'));
}

/** Validates a lock and requires it to match the tool's version pin. */
export function pinnedReleaseLockOutputs(tool, lock, pins) {
  const outputs = releaseLockOutputs(tool, lock);
  if (outputs.version !== pins[tool]) {
    throw new Error(`${releaseLockPaths[tool]} pins ${outputs.version} but ${releaseToolsPath} pins ${pins[tool]}; the Framework Version Sync relay regenerates the lock`);
  }
  return outputs;
}

export function readReleaseLock(tool) {
  const lock = JSON.parse(readFileSync(lockFile(tool), 'utf8'));
  return pinnedReleaseLockOutputs(tool, lock, readReleaseToolPins());
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: release-lock.mjs <qodana|golangci-lint>');
    const outputs = readReleaseLock(process.argv[2]);
    const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`).join('');
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
    else process.stdout.write(lines);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
