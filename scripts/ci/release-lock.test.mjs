import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { formatReleaseLock, parseReleaseToolPins, pinnedReleaseLockOutputs, readReleaseLock, releaseLockOutputs, releaseLockPaths } from './release-lock.mjs';

const locks = {
  qodana: JSON.parse(readFileSync(new URL('../../.github/qodana-cli-lock.json', import.meta.url), 'utf8')),
  'golangci-lint': JSON.parse(readFileSync(new URL('../../.github/golangci-lint-lock.json', import.meta.url), 'utf8')),
};
const cli = fileURLToPath(new URL('./release-lock.mjs', import.meta.url));

test('checked-in locks produce release and asset-ID fallback URLs without network access', () => {
  assert.deepEqual(readReleaseLock('qodana'), {
    version: locks.qodana.version,
    sha256: locks.qodana.sha256,
    url: `https://github.com/JetBrains/qodana-cli/releases/download/v${locks.qodana.version}/qodana_linux_x86_64.tar.gz`,
    fallback_url: `https://api.github.com/repos/JetBrains/qodana-cli/releases/assets/${locks.qodana.assetId}`,
  });
  const golangci = readReleaseLock('golangci-lint');
  assert.equal(golangci.url,
    `https://github.com/golangci/golangci-lint/releases/download/v${locks['golangci-lint'].version}/golangci-lint-${locks['golangci-lint'].version}-linux-amd64.tar.gz`);
  assert.equal(golangci.fallback_url, `https://api.github.com/repos/golangci/golangci-lint/releases/assets/${locks['golangci-lint'].assetId}`);
});

test('locks that disagree with the reviewed tool profile are rejected', () => {
  const lock = locks['golangci-lint'];
  for (const change of [
    { repository: 'attacker/golangci-lint' }, { version: '2.15' }, { version: '2.15.0/../x' }, { version: 2 },
    { assetName: 'golangci-lint-2.15.0-darwin-amd64.tar.gz' }, { assetName: 'golangci-lint-2.14.0-linux-amd64.tar.gz' },
    { assetId: 0 }, { assetId: '647132535' }, { assetId: 1.5 }, { sha256: 'A'.repeat(64) }, { sha256: 'a'.repeat(63) },
    { sha256: undefined },
  ]) {
    assert.throws(() => releaseLockOutputs('golangci-lint', { ...lock, ...change }), Error, JSON.stringify(change));
  }
  assert.throws(() => releaseLockOutputs('golangci-lint', null));
  assert.throws(() => releaseLockOutputs('qodana', lock), /repository mismatch/);
  assert.throws(() => releaseLockOutputs('pmd', lock), /Unsupported/);
  assert.throws(() => readReleaseLock('../qodana'), /Unsupported/);
});

test('the CLI accepts only one known tool and writes step outputs', () => {
  const ok = spawnSync(process.execPath, [cli, 'qodana'], { encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: '' } });
  assert.equal(ok.status, 0, ok.stderr);
  const expected = readReleaseLock('qodana');
  assert.equal(ok.stdout, `version=${expected.version}\nsha256=${expected.sha256}\nurl=${expected.url}\nfallback_url=${expected.fallback_url}\n`);
  for (const args of [[], ['qodana', 'extra'], ['../.github/qodana-cli-lock.json'], ['pmd']]) {
    const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 1, JSON.stringify(args));
    assert.match(result.stderr, /::error::/);
  }
});

test('the pin file names exactly the reviewed tools with valid versions', () => {
  assert.deepEqual(parseReleaseToolPins(readFileSync(new URL('../../.github/release-tools.json', import.meta.url), 'utf8')),
    { 'golangci-lint': locks['golangci-lint'].version, qodana: locks.qodana.version });
  for (const content of ['', '[]', 'null', '{}', '{"golangci-lint": "2.15.0"}',
    '{"golangci-lint": "2.15.0", "qodana": "2026.2.3", "extra": "1.0.0"}',
    '{"golangci-lint": "2.15", "qodana": "2026.2.3"}', '{"golangci-lint": "2.15.0", "qodana": "2026.2.3-rc1"}',
    '{"golangci-lint": "2.15.0/../x", "qodana": "2026.2.3"}', '{"golangci-lint": 2, "qodana": "2026.2.3"}']) {
    assert.throws(() => parseReleaseToolPins(content), Error, content);
  }
});

test('checked-in locks are canonical and agree with their pins; a stale lock is rejected', () => {
  const pins = parseReleaseToolPins(readFileSync(new URL('../../.github/release-tools.json', import.meta.url), 'utf8'));
  for (const [tool, lock] of Object.entries(locks)) {
    const file = readFileSync(new URL(`../../${releaseLockPaths[tool]}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    assert.equal(formatReleaseLock(tool, lock), file, `${tool} lock must match the relay's serialization`);
    assert.equal(pinnedReleaseLockOutputs(tool, lock, pins).version, pins[tool]);
  }
  // Derive the stale pin from the live lock so a real version bump never makes this pass.
  const [major, minor, patch] = locks['golangci-lint'].version.split('.').map(Number);
  const newer = `${major}.${minor}.${patch + 1}`;
  assert.throws(() => pinnedReleaseLockOutputs('golangci-lint', locks['golangci-lint'], { ...pins, 'golangci-lint': newer }),
    (error) => error.message.startsWith(`${releaseLockPaths['golangci-lint']} pins ${locks['golangci-lint'].version} but .github/release-tools.json pins ${newer};`));
  assert.throws(() => formatReleaseLock('qodana', { ...locks.qodana, sha256: 'x' }), /SHA-256/);
});
