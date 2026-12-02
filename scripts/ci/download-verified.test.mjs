import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { temporaryDirectory } from '../test-helpers.mjs';

const script = fileURLToPath(new URL('../../.github/actions/download-verified/download.sh', import.meta.url));
const action = readFileSync(new URL('../../.github/actions/download-verified/action.yml', import.meta.url), 'utf8');
const body = 'verified archive bytes';
const digest = createHash('sha256').update(body).digest('hex');
const posix = (value) => value.replaceAll('\\', '/');
// Declared once so no test needs an early return when Bash is unavailable.
const skip = spawnSync('bash', ['--version'], { encoding: 'utf8' }).error?.code === 'ENOENT'
  ? 'Bash is required to execute the download action' : false;

// The script runs curl through `timeout`, so the stand-in must be an executable
// on PATH, not a shell function. It records each URL; "fail" URLs write partial
// bytes and fail, and "hang" URLs sleep past any allowed deadline.
const fakeCurl = String.raw`#!/usr/bin/env bash
output='' url="${'$'}{*: -1}"
while (( $# )); do [[ $1 == --output ]] && { output=$2; shift; }; shift; done
printf '%s\n' "$url" >> "$FAKE_CURL_LOG"
if [[ $url == *hang* ]]; then exec sleep 60; fi
if [[ $url == *fail* ]]; then printf partial > "$output"; exit 22; fi
printf '%s' "$FAKE_BODY" > "$output"
`;

function workspace(t) {
  const root = temporaryDirectory(t, 'download-verified-');
  const temp = join(root, 'runner-temp');
  const bin = join(root, 'bin');
  mkdirSync(temp);
  mkdirSync(bin);
  writeFileSync(join(bin, 'curl'), fakeCurl);
  chmodSync(join(bin, 'curl'), 0o755);
  const log = join(root, 'curl.log');
  writeFileSync(log, '');
  return { root, temp, bin, log, output: join(temp, 'tool', 'archive.tar.gz') };
}

function run(paths, env = {}, flag = '') {
  const command = 'bin="$FAKE_BIN"; command -v cygpath >/dev/null && bin="$(cygpath -u "$FAKE_BIN")"\n'
    + `export PATH="$bin:$PATH"\nbash "${posix(script)}"${flag ? ` ${flag}` : ''}`;
  const result = spawnSync('bash', ['--noprofile', '--norc', '-c', command], {
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      ...process.env, FAKE_BIN: posix(paths.bin), RUNNER_TEMP: posix(paths.temp), OUTPUT_FILE: posix(paths.output),
      FAKE_CURL_LOG: posix(paths.log), FAKE_BODY: body, DOWNLOAD_URL: 'https://example.test/release.tar.gz',
      FALLBACK_URL: '', EXPECTED_SHA256: digest, MAX_TIME: '120', ...env,
    },
  });
  return { ...result, calls: readFileSync(paths.log, 'utf8').split('\n').filter(Boolean) };
}

// Reports whether a directory link could be created; callers skip visibly when not.
function createLink(target, path) {
  try {
    symlinkSync(target, path, 'junction');
    return true;
  } catch {
    return false;
  }
}
const noLinks = 'Directory links are unavailable on this platform';

test('downloads from the primary URL and verifies the digest', { skip }, (t) => {
  const paths = workspace(t);
  const result = run(paths);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.calls, ['https://example.test/release.tar.gz']);
  assert.equal(readFileSync(paths.output, 'utf8'), body);
});

test('a failed primary download falls back once and discards partial bytes', { skip }, (t) => {
  const paths = workspace(t);
  const result = run(paths, { DOWNLOAD_URL: 'https://example.test/fail.tar.gz', FALLBACK_URL: 'https://api.example.test/assets/1' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.calls, ['https://example.test/fail.tar.gz', 'https://api.example.test/assets/1']);
  assert.match(result.stdout, /::warning::Primary download failed/);
  assert.equal(readFileSync(paths.output, 'utf8'), body);
});

test('a source that exceeds max-time is stopped and the fallback is used', { skip }, (t) => {
  const paths = workspace(t);
  const started = Date.now();
  const result = run(paths, { DOWNLOAD_URL: 'https://example.test/hang.tar.gz', FALLBACK_URL: 'https://api.example.test/assets/2', MAX_TIME: '10' });
  const elapsed = (Date.now() - started) / 1000;
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.calls, ['https://example.test/hang.tar.gz', 'https://api.example.test/assets/2']);
  assert.ok(elapsed >= 9 && elapsed < 30, `The 10-second deadline applies to the whole source (took ${elapsed}s)`);
  assert.equal(readFileSync(paths.output, 'utf8'), body);
});

test('failures without a working fallback, and digest mismatches, fail the step', { skip }, (t) => {
  const noFallback = run(workspace(t), { DOWNLOAD_URL: 'https://example.test/fail.tar.gz' });
  assert.notEqual(noFallback.status, 0);
  assert.match(noFallback.stdout, /no fallback URL/);
  const bothFail = run(workspace(t), { DOWNLOAD_URL: 'https://example.test/fail.tar.gz', FALLBACK_URL: 'https://example.test/fail-too' });
  assert.notEqual(bothFail.status, 0);
  assert.equal(bothFail.calls.length, 2);
  const wrongDigest = run(workspace(t), { EXPECTED_SHA256: 'a'.repeat(64) });
  assert.notEqual(wrongDigest.status, 0, 'Downloaded bytes must match the pinned digest');
});

test('cached bytes are re-verified and a tampered cache fails without downloading', { skip }, (t) => {
  for (const [cached, ok] of [[body, true], ['tampered', false]]) {
    const paths = workspace(t);
    mkdirSync(join(paths.output, '..'), { recursive: true });
    writeFileSync(paths.output, cached);
    const result = run(paths);
    assert.equal(result.status === 0, ok, result.stdout + result.stderr);
    assert.deepEqual(result.calls, [], 'A cached archive is never downloaded again');
    assert.match(result.stdout, /Using the cached archive/);
  }
});

test('unsafe inputs and destinations are rejected before any request', { skip }, (t) => {
  for (const env of [
    { EXPECTED_SHA256: digest.toUpperCase() }, { EXPECTED_SHA256: `${digest}\n` }, { EXPECTED_SHA256: '' },
    { DOWNLOAD_URL: 'http://example.test/release.tar.gz' }, { FALLBACK_URL: 'http://example.test/x' },
    { DOWNLOAD_URL: 'file:///etc/passwd' }, { MAX_TIME: '0' }, { MAX_TIME: '9' }, { MAX_TIME: '010' },
    { MAX_TIME: '601' }, { MAX_TIME: '60s' }, { OUTPUT_FILE: '/tmp/elsewhere/archive.tar.gz' },
  ]) {
    const result = run(workspace(t), env);
    assert.notEqual(result.status, 0, JSON.stringify(env));
    assert.deepEqual(result.calls, [], JSON.stringify(env));
  }
  for (const suffix of ['/../escape.tar.gz', '/tool/', '/tool//archive.tar.gz', '/./archive.tar.gz', '/tool/./archive.tar.gz']) {
    const paths = workspace(t);
    const result = run(paths, { OUTPUT_FILE: `${posix(paths.temp)}${suffix}` });
    assert.notEqual(result.status, 0, suffix);
    assert.deepEqual(result.calls, [], suffix);
    assert.equal(existsSync(join(paths.root, 'escape.tar.gz')), false);
  }
  const directory = workspace(t);
  mkdirSync(directory.output, { recursive: true });
  assert.notEqual(run(directory).status, 0, 'An existing directory is not a valid output file');
});

test('a symbolic-link output file is refused', { skip }, (t) => {
  const paths = workspace(t);
  mkdirSync(join(paths.output, '..'), { recursive: true });
  const outside = join(paths.root, 'outside');
  mkdirSync(outside);
  if (!createLink(outside, paths.output)) {
    t.skip(noLinks);
    return;
  }
  const result = run(paths);
  assert.notEqual(result.status, 0);
  assert.deepEqual(result.calls, []);
});

test('a linked parent directory cannot redirect writes outside RUNNER_TEMP', { skip }, (t) => {
  for (const dangling of [false, true]) {
    const paths = workspace(t);
    const outside = join(paths.root, dangling ? 'missing' : 'outside');
    if (!dangling) mkdirSync(outside);
    if (!createLink(outside, join(paths.temp, 'tool'))) {
      t.skip(noLinks);
      return;
    }
    // The cache-restore preflight rejects the link as the full run does.
    for (const flag of ['--validate-only', '']) {
      const result = run(paths, {}, flag);
      assert.notEqual(result.status, 0, `dangling=${dangling} ${flag}`);
      assert.match(result.stdout, /must not be symbolic links/);
      assert.deepEqual(result.calls, []);
      assert.equal(existsSync(join(outside, 'archive.tar.gz')), false, 'Nothing is written through the link');
      assert.equal(existsSync(join(paths.root, 'missing')), false, 'mkdir -p must not create the link target');
    }
  }
});

test('the cache-restore preflight validates without writing or downloading', { skip }, (t) => {
  const paths = workspace(t);
  const ok = run(paths, {}, '--validate-only');
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.deepEqual(ok.calls, []);
  assert.equal(existsSync(join(paths.temp, 'tool')), false, 'The preflight creates no directories');
  for (const [env, flag, error] of [
    [{ OUTPUT_FILE: posix(join(paths.root, 'outside.tar.gz')) }, '--validate-only', /under RUNNER_TEMP/],
    [{ EXPECTED_SHA256: 'x' }, '--validate-only', /sha256/],
    [{}, '--unknown', /Unknown argument/],
  ]) {
    const result = run(paths, env, flag);
    assert.notEqual(result.status, 0, flag);
    assert.match(result.stdout, error);
    assert.deepEqual(result.calls, []);
    assert.equal(existsSync(join(paths.temp, 'tool')), false);
  }
});

test('the action passes inputs only through the environment and caches only on request', () => {
  const step = action.split('    - name: Download and verify archive\n')[1];
  assert.match(step, /run: bash "\$GITHUB_ACTION_PATH\/download\.sh"\n/);
  assert.doesNotMatch(step.split('run:')[1], /\$\{\{/, 'No expressions inside the script');
  assert.match(action, /- name: Restore cached archive\n +if: inputs\.cache-key != ''\n +uses: \.\/\.github\/actions\/cache\n/);
  // The restore writes to the output path, so the same destination checks run first.
  const preflight = action.split('    - name: Validate cache destination\n')[1]?.split('    - name: Restore cached archive\n')[0];
  assert.ok(preflight, 'The preflight must come before the cache restore');
  assert.match(preflight, /^ +if: inputs\.cache-key != ''\n/);
  assert.match(preflight, /run: bash "\$GITHUB_ACTION_PATH\/download\.sh" --validate-only\n/);
  assert.doesNotMatch(preflight.split('run:')[1], /\$\{\{/, 'No expressions inside the script');
});
