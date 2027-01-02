import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { temporaryDirectory } from '../test-helpers.mjs';
import { readRun } from './verify-run.mjs';

const script = fileURLToPath(new URL('../../utils/wrk2/script/benchmark.sh', import.meta.url)).replaceAll('\\', '/');
const skip = spawnSync('bash', ['--version'], { encoding: 'utf8' }).error?.code === 'ENOENT'
  ? 'Bash is required to execute the benchmark script' : false;
const targets = ['http://go:8080/hello/virtual', 'http://vertx-jvm:8080/hello/reactive'];

// Records its arguments, and fails for a target or a duration that the test marks as broken.
const fakeWrk = `#!/usr/bin/env bash
echo "$*" >> calls.log
echo "Requests/sec: 1"
[[ "$*" != *-d2s* ]] || sleep 2
[[ "$*" != *broken* && "$*" != *-d13s* ]]
`;

// Every run starts in the same second.
const fakeDate = `#!/usr/bin/env bash
case "$1" in
  +%s) echo 1000 ;;
  +%H%M%S) echo 000000 ;;
  *) echo 20270101 ;;
esac
`;

function executable(root, name, text) {
  mkdirSync(path.join(root, path.dirname(name)), { recursive: true });
  writeFileSync(path.join(root, name), text);
  chmodSync(path.join(root, name), 0o755);
}

function start(root, env = {}, urls = targets) {
  executable(root, 'wrk', fakeWrk);
  writeFileSync(path.join(root, 'targets.txt'), `# comment\n\n${urls.join('\n')}\n`);
  return spawnSync('bash', ['--noprofile', '--norc', '-c', `export PATH="$PWD/bin:$PATH"; exec bash "${script}"`], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      // An empty TZ keeps the script from writing to /etc.
      ...process.env, TZ: '', WRK_BIN: './wrk', WRK_TARGETS_FILE: 'targets.txt', WRK_BENCH_DIR: 'work', WRK_EXPORT_DIR: 'export',
      WRK_SLEEP_INIT: '0', WRK_SLEEP_BETWEEN: '0', WRK_SETTLE: '1', WRK_WARMUP: '5s', WRK_DURATION: '7s', WRK_ITERATIONS: '1', WRK_SAVE_LOGS: 'true', ...env,
    },
  });
}

function benchmark(t, env, urls) {
  const root = temporaryDirectory(t, 'benchmark-script-');
  const result = start(root, env, urls);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const calls = readFileSync(path.join(root, 'calls.log'), 'utf8').trim().split('\n');
  const exported = path.join(root, 'export');
  const runs = existsSync(exported) ? readdirSync(exported) : [];
  return { calls, runs, output: result.stdout, directory: path.join(exported, runs[0] ?? '') };
}

test('warms up each target and records the window of its measurement', { skip }, (t) => {
  const { calls, runs, directory } = benchmark(t);
  assert.deepEqual(calls.map((call) => [/-d(\S+)/.exec(call)[1], call.split(' ').at(-1)]), targets.flatMap((url) => [['5s', url], ['7s', url]]));
  assert.ok(calls.every((call) => call.includes('--latency')));
  assert.equal(runs.length, 1);
  assert.match(runs[0], /^\d{8}_\d{6}$/);
  const { settings, measurements } = readRun(directory);
  assert.deepEqual(settings, {
    schema: 1, runId: runs[0], startedAt: settings.startedAt, threads: 4, connections: 200, rate: 500,
    warmup: '5s', settle: 1, duration: '7s', iterations: 1, targets: 2, source: null,
  });
  assert.deepEqual(measurements.map(({ url, iteration, exitCode, warmupExitCode }) => [url, iteration, exitCode, warmupExitCode]),
    targets.map((url) => [url, 1, 0, 0]));
  for (const { log, start, end, settled } of measurements) {
    assert.ok(start >= settings.startedAt && end >= start && settled >= end + 1, JSON.stringify({ start, end, settled }));
    assert.equal(readFileSync(path.join(directory, log), 'utf8'), 'Requests/sec: 1\n');
  }
});

test('records how long the warm-up really ran, and the commit under test', { skip }, (t) => {
  const source = `${'0a'.repeat(20)}-dirty`;
  const root = temporaryDirectory(t, 'benchmark-script-');
  const options = { WRK_WARMUP: '2s', WRK_SETTLE: '0', WRK_SOURCE: source };
  assert.equal(start(root, options, [targets[0]]).status, 0);
  const exported = path.join(root, 'export');
  const { settings, measurements } = readRun(path.join(exported, readdirSync(exported)[0]));
  assert.equal(settings.source, source);
  assert.ok(measurements[0].warmupSeconds >= 2, `${measurements[0].warmupSeconds}`);
  // The fake load generator returns at once, as an interrupted one does.
  assert.ok(readRun(benchmark(t, { WRK_SETTLE: '0' }, [targets[0]]).directory).measurements[0].warmupSeconds < 5);
  assert.equal(readRun(benchmark(t, { WRK_WARMUP: '0', WRK_SETTLE: '0' }, [targets[0]]).directory).measurements[0].warmupSeconds, null);
});

test('refuses a repeated target and an unknown source, before any load', { skip }, (t) => {
  const root = temporaryDirectory(t, 'benchmark-script-');
  const repeated = start(root, {}, [targets[0], targets[1], targets[0]]);
  assert.equal(repeated.status, 2, repeated.stdout);
  assert.match(repeated.stdout, /hello\/virtual is listed more than once/);
  const unknown = start(root, { WRK_SOURCE: 'main' });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stdout, /WRK_SOURCE must be the output of/);
  assert.equal(existsSync(path.join(root, 'calls.log')), false);
});

test('records a failed measurement and continues', { skip }, (t) => {
  const { directory } = benchmark(t, { WRK_WARMUP: '0', WRK_SETTLE: '0' }, ['http://broken:8080/hello/virtual', targets[0]]);
  assert.deepEqual(readRun(directory).measurements.map(({ exitCode, warmupExitCode }) => [exitCode, warmupExitCode]), [[1, null], [0, null]]);
});

test('records a warm-up that failed', { skip }, (t) => {
  const { directory } = benchmark(t, { WRK_WARMUP: '13s', WRK_SETTLE: '0' }, [targets[0]]);
  assert.deepEqual(readRun(directory).measurements.map(({ exitCode, warmupExitCode }) => [exitCode, warmupExitCode]), [[0, 1]]);
});

test('rejects a value that run.json cannot hold, before any load', { skip }, (t) => {
  const root = temporaryDirectory(t, 'benchmark-script-');
  for (const [name, value] of [['WRK_SETTLE', '30s'], ['WRK_RATE', '1e5'], ['WRK_CONNECTIONS', '0200']]) {
    const { status, stdout } = start(root, { [name]: value });
    assert.equal(status, 2);
    assert.ok(stdout.includes(`${name} must be a whole number`), stdout);
  }
  assert.equal(existsSync(path.join(root, 'calls.log')), false);
});

test('refuses to share the directory of another run', { skip }, (t) => {
  const root = temporaryDirectory(t, 'benchmark-script-');
  executable(root, 'bin/date', fakeDate);
  const options = { WRK_WARMUP: '0', WRK_SETTLE: '0' };
  assert.equal(start(root, options, [targets[0]]).status, 0);
  const record = path.join(root, 'export/20270101_000000/measurements.ndjson');
  const first = readFileSync(record, 'utf8');
  // The second run has its own work directory, as in another container, and shares only the export.
  const second = start(root, { ...options, WRK_BENCH_DIR: 'work2' }, [targets[0]]);
  assert.equal(second.status, 2, second.stdout);
  assert.match(second.stdout, /export\/20270101_000000 already exists/);
  assert.equal(readFileSync(record, 'utf8'), first);
});

test('runs no warm-up when it is switched off', { skip }, (t) => {
  for (const off of ['0', '0s']) assert.equal(benchmark(t, { WRK_WARMUP: off, WRK_SETTLE: '0' }, [targets[0]]).calls.length, 1);
});

test('writes no record without logs', { skip }, (t) => {
  const { runs, output } = benchmark(t, { WRK_SAVE_LOGS: 'false' }, [targets[0]]);
  assert.deepEqual(runs, []);
  assert.equal(output.match(/settling 1s/g).length, 2, 'The pause after a measurement does not depend on logs');
});
