import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { temporaryDirectory } from '../test-helpers.mjs';

const script = fileURLToPath(new URL('../../.github/actions/hadolint/lint.sh', import.meta.url));
const posix = (value) => value.replaceAll('\\', '/');
// Declared once so no test needs an early return when Bash is unavailable.
const skip = spawnSync('bash', ['--version'], { encoding: 'utf8' }).error?.code === 'ENOENT'
  ? 'Bash is required to execute the Hadolint action entrypoint' : false;

// Stand-in for the pinned linter. It records each invocation's arguments, one
// per line, then writes SARIF (or not) and exits as the test requests.
const fakeHadolint = String.raw`#!/usr/bin/env bash
if [[ $1 == --version ]]; then echo 'Haskell Dockerfile Linter 0.0.0-test'; exit 0; fi
{ printf 'CALL\n'; printf '%s\n' "$@"; } >> "$FAKE_LOG"
output=''
sarif=false
while (( $# )); do
  case $1 in
    --format) [[ $2 == sarif ]] && sarif=true; shift ;;
    --output) output=$2; shift ;;
  esac
  shift
done
if [[ $sarif == true ]]; then
  [[ $FAKE_WRITE_SARIF == true ]] && printf '{"version":"2.1.0","runs":[]}' > "$output"
  exit "$FAKE_SARIF_STATUS"
fi
echo 'Dockerfile:1 DL0000 info: readable finding'
exit "$FAKE_LOG_STATUS"
`;

function workspace(t, dockerfiles = ['Dockerfile', 'services/app dir/Dockerfile']) {
  const root = temporaryDirectory(t, 'hadolint-action-');
  const bin = join(root, '.bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'hadolint'), fakeHadolint);
  chmodSync(join(bin, 'hadolint'), 0o755);
  writeFileSync(join(root, '.hadolint.yaml'), 'failure-threshold: style\n');
  mkdirSync(join(root, 'results'));
  for (const file of dockerfiles) {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), 'FROM scratch\n');
  }
  writeList(root, dockerfiles.map((file) => `${file}\0`).join(''));
  writeFileSync(join(root, 'calls.log'), '');
  return root;
}

const writeList = (root, contents) => writeFileSync(join(root, 'results', 'dockerfiles.list'), contents);

function run(root, env = {}, args = ['.hadolint.yaml', 'results/dockerfiles.list', 'results/hadolint.sarif']) {
  const command = 'bin="$FAKE_BIN"; command -v cygpath >/dev/null && bin="$(cygpath -u "$FAKE_BIN")"\n'
    + `export PATH="$bin:$PATH"\nexec bash "${posix(script)}" "$@"`;
  const result = spawnSync('bash', ['--noprofile', '--norc', '-c', command, 'lint', ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      ...process.env, FAKE_BIN: posix(join(root, '.bin')), FAKE_LOG: 'calls.log',
      FAKE_WRITE_SARIF: 'true', FAKE_SARIF_STATUS: '0', FAKE_LOG_STATUS: '0', ...env,
    },
  });
  const calls = readFileSync(join(root, 'calls.log'), 'utf8').split('CALL\n').filter(Boolean)
    .map((call) => call.replace(/\n$/, '').split('\n'));
  return { ...result, calls, sarif: existsSync(join(root, 'results', 'hadolint.sarif')) };
}

test('lints every listed Dockerfile once for SARIF and once for the log', { skip }, (t) => {
  const root = workspace(t);
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.sarif);
  const files = ['--', 'Dockerfile', 'services/app dir/Dockerfile'];
  assert.deepEqual(result.calls, [
    ['--config', '.hadolint.yaml', '--format', 'sarif', '--output', 'results/hadolint.sarif', ...files],
    ['--config', '.hadolint.yaml', '--no-color', '--no-fail', ...files],
  ]);
  assert.match(result.stdout, /readable finding/);
});

test('findings fail with the SARIF status even though the log run cannot fail on them', { skip }, (t) => {
  for (const status of ['1', '3']) {
    const root = workspace(t);
    const result = run(root, { FAKE_SARIF_STATUS: status });
    assert.equal(result.status, Number(status), result.stderr);
    assert.ok(result.sarif, 'The report is kept for retention and upload');
    assert.equal(result.calls.length, 2, 'The readable log still runs after findings');
  }
});

test('a missing report fails, including a stale report from an earlier run', { skip }, (t) => {
  for (const status of ['0', '1']) {
    const root = workspace(t);
    writeFileSync(join(root, 'results', 'hadolint.sarif'), '{"stale":true}');
    const result = run(root, { FAKE_WRITE_SARIF: 'false', FAKE_SARIF_STATUS: status });
    assert.notEqual(result.status, 0);
    assert.equal(result.status, status === '0' ? 2 : 1);
    assert.equal(result.sarif, false);
    assert.match(result.stderr, /wrote no SARIF report/);
  }
});

test('a linter error in the log run fails a clean SARIF run', { skip }, (t) => {
  const root = workspace(t);
  const result = run(root, { FAKE_LOG_STATUS: '4' });
  assert.equal(result.status, 4);
});

test('invalid Dockerfile lists fail before the linter runs', { skip }, (t) => {
  for (const [contents, message] of [
    ['', /No Dockerfiles to lint/],
    ['Dockerfile', /NUL terminator/],
    ['Dockerfile\0services/app dir/Dockerfile', /NUL terminator/],
    ['/etc/passwd\0', /workspace-relative Dockerfile path/],
    ['../Dockerfile\0', /workspace-relative Dockerfile path/],
    ['services/../Dockerfile\0', /workspace-relative Dockerfile path/],
    ['services/..\0', /workspace-relative Dockerfile path/],
    ['..\0', /workspace-relative Dockerfile path/],
    ['--version\0', /workspace-relative Dockerfile path/],
    ['\0', /workspace-relative Dockerfile path/],
    ['Dockerfile\0\0', /workspace-relative Dockerfile path/],
    ['missing/Dockerfile\0', /missing or not a regular file/],
    ['services\0', /missing or not a regular file/],
  ]) {
    const root = workspace(t);
    writeList(root, contents);
    const result = run(root);
    assert.equal(result.status, 2, JSON.stringify(contents));
    assert.match(result.stderr, message, JSON.stringify(contents));
    assert.deepEqual(result.calls, [], JSON.stringify(contents));
  }
});

test('invalid arguments fail before the linter runs', { skip }, (t) => {
  for (const args of [
    [],
    ['.hadolint.yaml', 'results/dockerfiles.list'],
    ['.hadolint.yaml', 'results/dockerfiles.list', 'results/hadolint.sarif', 'extra'],
    ['/etc/hadolint.yaml', 'results/dockerfiles.list', 'results/hadolint.sarif'],
    ['.hadolint.yaml', '../dockerfiles.list', 'results/hadolint.sarif'],
    ['.hadolint.yaml', 'results/dockerfiles.list', '/tmp/hadolint.sarif'],
    ['.hadolint.yaml', 'results/dockerfiles.list', 'results/../../hadolint.sarif'],
    ['--ignore', 'results/dockerfiles.list', 'results/hadolint.sarif'],
    ['missing.yaml', 'results/dockerfiles.list', 'results/hadolint.sarif'],
    ['.hadolint.yaml', 'results/missing.list', 'results/hadolint.sarif'],
  ]) {
    const root = workspace(t);
    const result = run(root, {}, args);
    assert.equal(result.status, 2, JSON.stringify(args));
    assert.deepEqual(result.calls, [], JSON.stringify(args));
  }
});

test('linked Dockerfiles and configuration are rejected', { skip }, (t) => {
  for (const linked of ['Dockerfile', '.hadolint.yaml']) {
    const root = workspace(t, ['Dockerfile']);
    const target = join(root, `${linked}.target`);
    writeFileSync(target, 'FROM scratch\n');
    try {
      symlinkSync(target, join(root, `${linked}.link`));
    } catch {
      t.diagnostic('File links are unavailable on this platform');
      return;
    }
    const args = linked === 'Dockerfile'
      ? undefined : ['.hadolint.yaml.link', 'results/dockerfiles.list', 'results/hadolint.sarif'];
    if (linked === 'Dockerfile') writeList(root, 'Dockerfile.link\0');
    const result = run(root, {}, args);
    assert.equal(result.status, 2, linked);
    assert.deepEqual(result.calls, [], linked);
  }
});

test('paths through a linked directory are rejected before any read or write', { skip }, (t) => {
  const cases = [
    ['report directory', ['.hadolint.yaml', 'results/dockerfiles.list', 'linked/hadolint.sarif']],
    ['nested report directory', ['.hadolint.yaml', 'results/dockerfiles.list', 'results/linked/hadolint.sarif']],
    ['list directory', ['.hadolint.yaml', 'linked/dockerfiles.list', 'results/hadolint.sarif']],
    ['configuration directory', ['linked/.hadolint.yaml', 'results/dockerfiles.list', 'results/hadolint.sarif']],
    ['Dockerfile directory', undefined, 'linked/Dockerfile\0'],
  ];
  for (const [label, args, list] of cases) {
    const root = workspace(t, ['Dockerfile']);
    const outside = temporaryDirectory(t, 'hadolint-outside-');
    writeFileSync(join(outside, 'hadolint.sarif'), 'outside report');
    writeFileSync(join(outside, 'dockerfiles.list'), 'Dockerfile\0');
    writeFileSync(join(outside, '.hadolint.yaml'), 'failure-threshold: style\n');
    writeFileSync(join(outside, 'Dockerfile'), 'FROM scratch\n');
    try {
      symlinkSync(outside, join(root, label.startsWith('nested') ? 'results/linked' : 'linked'), 'dir');
    } catch {
      t.diagnostic('Directory links are unavailable on this platform');
      return;
    }
    if (list) writeList(root, list);
    const result = run(root, {}, args);
    assert.equal(result.status, 2, label);
    assert.match(result.stderr, /must not pass through a symbolic link/, label);
    assert.deepEqual(result.calls, [], label);
    assert.equal(readFileSync(join(outside, 'hadolint.sarif'), 'utf8'), 'outside report', label);
  }
});
