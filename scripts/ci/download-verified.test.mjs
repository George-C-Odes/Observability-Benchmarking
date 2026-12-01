import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { temporaryDirectory } from '../test-helpers.mjs';

const script = fileURLToPath(new URL('../../.github/actions/download-verified/download.sh', import.meta.url));
const action = readFileSync(new URL('../../.github/actions/download-verified/action.yml', import.meta.url), 'utf8');
const body = 'verified archive bytes';
const digest = createHash('sha256').update(body).digest('hex');
const posix = (value) => value.replaceAll('\\', '/');

// curl is replaced by an exported function that records each requested URL.
// URLs containing "fail" exit like a failed transfer after writing partial bytes.
const fakeCurl = String.raw`curl() {
  local output='' url="${'$'}{*: -1}"
  while (( $# )); do [[ $1 == --output ]] && { output=$2; shift; }; shift; done
  printf '%s\n' "$url" >> "$FAKE_CURL_LOG"
  if [[ $url == *fail* ]]; then printf partial > "$output"; return 22; fi
  printf '%s' "$FAKE_BODY" > "$output"
}
export -f curl`;

function bashAvailable(t) {
  const bash = spawnSync('bash', ['--version'], { encoding: 'utf8' });
  if (bash.error?.code === 'ENOENT') {
    t.skip('Bash is required to execute the download action');
    return false;
  }
  return true;
}

function run(t, env, setup = () => {}) {
  const root = temporaryDirectory(t, 'download-verified-');
  const temp = join(root, 'runner-temp');
  mkdirSync(temp);
  const log = join(root, 'curl.log');
  writeFileSync(log, '');
  const output = join(temp, 'tool', 'archive.tar.gz');
  setup({ root, temp, output });
  const result = spawnSync('bash', ['--noprofile', '--norc', '-c', `${fakeCurl}\nbash "${posix(script)}"`], {
    encoding: 'utf8',
    env: {
      ...process.env, RUNNER_TEMP: posix(temp), OUTPUT_FILE: posix(output), FAKE_CURL_LOG: posix(log),
      FAKE_BODY: body, DOWNLOAD_URL: 'https://example.test/release.tar.gz', FALLBACK_URL: '',
      EXPECTED_SHA256: digest, MAX_TIME: '120', ...env,
    },
  });
  return { ...result, output, calls: readFileSync(log, 'utf8').split('\n').filter(Boolean) };
}

test('downloads from the primary URL and verifies the digest', (t) => {
  if (!bashAvailable(t)) return;
  const result = run(t, {});
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.calls, ['https://example.test/release.tar.gz']);
  assert.equal(readFileSync(result.output, 'utf8'), body);
});

test('a failed primary download falls back once and discards partial bytes', (t) => {
  if (!bashAvailable(t)) return;
  const result = run(t, { DOWNLOAD_URL: 'https://example.test/fail.tar.gz', FALLBACK_URL: 'https://api.example.test/assets/1' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.calls, ['https://example.test/fail.tar.gz', 'https://api.example.test/assets/1']);
  assert.match(result.stdout, /::warning::Primary download failed/);
  assert.equal(readFileSync(result.output, 'utf8'), body);
});

test('failures without a working fallback, and digest mismatches, fail the step', (t) => {
  if (!bashAvailable(t)) return;
  const noFallback = run(t, { DOWNLOAD_URL: 'https://example.test/fail.tar.gz' });
  assert.notEqual(noFallback.status, 0);
  assert.match(noFallback.stdout, /no fallback URL/);
  const bothFail = run(t, { DOWNLOAD_URL: 'https://example.test/fail.tar.gz', FALLBACK_URL: 'https://example.test/fail-too' });
  assert.notEqual(bothFail.status, 0);
  assert.equal(bothFail.calls.length, 2);
  const wrongDigest = run(t, { EXPECTED_SHA256: 'a'.repeat(64) });
  assert.notEqual(wrongDigest.status, 0, 'Downloaded bytes must match the pinned digest');
});

test('cached bytes are re-verified and a tampered cache fails without downloading', (t) => {
  if (!bashAvailable(t)) return;
  for (const [cached, status] of [[body, 0], ['tampered', 1]]) {
    const result = run(t, {}, ({ output }) => {
      mkdirSync(join(output, '..'), { recursive: true });
      writeFileSync(output, cached);
    });
    assert.equal(result.status === 0 ? 0 : 1, status, result.stdout + result.stderr);
    assert.deepEqual(result.calls, [], 'A cached archive is never downloaded again');
    assert.match(result.stdout, /Using the cached archive/);
  }
});

test('unsafe inputs are rejected before any request', (t) => {
  if (!bashAvailable(t)) return;
  for (const env of [
    { EXPECTED_SHA256: digest.toUpperCase() }, { EXPECTED_SHA256: `${digest}\n` }, { EXPECTED_SHA256: '' },
    { DOWNLOAD_URL: 'http://example.test/release.tar.gz' }, { FALLBACK_URL: 'http://example.test/x' },
    { DOWNLOAD_URL: 'file:///etc/passwd' }, { MAX_TIME: '0' }, { MAX_TIME: '9' }, { MAX_TIME: '010' },
    { MAX_TIME: '601' }, { MAX_TIME: '60s' }, { OUTPUT_FILE: '/tmp/elsewhere/archive.tar.gz' },
  ]) {
    const result = run(t, env);
    assert.notEqual(result.status, 0, JSON.stringify(env));
    assert.deepEqual(result.calls, [], JSON.stringify(env));
  }
});

test('outputs outside RUNNER_TEMP, with "..", or through links are refused', (t) => {
  if (!bashAvailable(t)) return;
  let linkCreated = true;
  const linked = run(t, {}, ({ output }) => {
    mkdirSync(join(output, '..'), { recursive: true });
    try {
      symlinkSync(join(output, '..', 'target'), output);
    } catch {
      linkCreated = false;
    }
  });
  if (linkCreated) {
    assert.notEqual(linked.status, 0);
    assert.deepEqual(linked.calls, []);
  }
  const root = temporaryDirectory(t, 'download-verified-dotdot-');
  const temp = join(root, 'runner-temp');
  mkdirSync(temp);
  const escaped = spawnSync('bash', ['--noprofile', '--norc', '-c', `${fakeCurl}\nbash "${posix(script)}"`], {
    encoding: 'utf8',
    env: { ...process.env, RUNNER_TEMP: posix(temp), OUTPUT_FILE: `${posix(temp)}/../escape.tar.gz`,
      FAKE_CURL_LOG: posix(join(root, 'log')), FAKE_BODY: body, DOWNLOAD_URL: 'https://example.test/a',
      FALLBACK_URL: '', EXPECTED_SHA256: digest, MAX_TIME: '120' },
  });
  assert.notEqual(escaped.status, 0);
  assert.equal(existsSync(join(root, 'escape.tar.gz')), false);
});

test('the action passes inputs only through the environment and caches only on request', () => {
  const run = action.split('    - name: Download and verify archive\n')[1];
  assert.match(run, /run: bash "\$GITHUB_ACTION_PATH\/download\.sh"\n/);
  assert.doesNotMatch(run.split('run:')[1], /\$\{\{/, 'No expressions inside the script');
  assert.match(action, /- name: Restore cached archive\n +if: inputs\.cache-key != ''\n +uses: \.\/\.github\/actions\/cache\n/);
});
