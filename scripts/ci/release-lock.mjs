import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { releaseTools } from './github-release-asset.mjs';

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

export function readReleaseLock(tool) {
  return releaseLockOutputs(tool, JSON.parse(readFileSync(lockFile(tool), 'utf8')));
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
