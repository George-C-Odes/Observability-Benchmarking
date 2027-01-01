import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { temporaryDirectory } from '../test-helpers.mjs';
import { readRun } from './verify-run.mjs';

const script = fileURLToPath(new URL('../../utils/wrk2/script/benchmark.sh', import.meta.url)).replaceAll('\\', '/');
const skip = spawnSync('bash', ['--version'], { encoding: 'utf8' }).error?.code === 'ENOENT'
  ? 'Bash is required to execute the benchmark script' : false;
const targets = ['http://go:8080/hello/virtual', 'http://vertx-jvm:8080/hello/reactive'];

// Records its arguments, and fails for a target whose name contains "broken".
const fakeWrk = `#!/usr/bin/env bash
echo "$*" >> calls.log
echo "Requests/sec: 1"
[[ "$*" != *broken* ]]
`;

function benchmark(t, env = {}, urls = targets) {
  const root = temporaryDirectory(t, 'benchmark-script-');
  writeFileSync(path.join(root, 'wrk'), fakeWrk);
  chmodSync(path.join(root, 'wrk'), 0o755);
  writeFileSync(path.join(root, 'targets.txt'), `# comment\n\n${urls.join('\n')}\n`);
  const result = spawnSync('bash', ['--noprofile', '--norc', script], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      // An empty TZ keeps the script from writing to /etc.
      ...process.env, TZ: '', WRK_BIN: './wrk', WRK_TARGETS_FILE: 'targets.txt', WRK_BENCH_DIR: 'work', WRK_EXPORT_DIR: 'export',
      WRK_SLEEP_INIT: '0', WRK_SLEEP_BETWEEN: '0', WRK_SETTLE: '1', WRK_WARMUP: '5s', WRK_DURATION: '7s', WRK_ITERATIONS: '1', WRK_SAVE_LOGS: 'true', ...env,
    },
  });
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
    warmup: '5s', settle: 1, duration: '7s', iterations: 1, targets: 2,
  });
  assert.deepEqual(measurements.map(({ url, iteration, exitCode }) => [url, iteration, exitCode]), targets.map((url) => [url, 1, 0]));
  for (const { log, start, end, settled } of measurements) {
    assert.ok(start >= settings.startedAt && end >= start && settled >= end + 1, JSON.stringify({ start, end, settled }));
    assert.equal(readFileSync(path.join(directory, log), 'utf8'), 'Requests/sec: 1\n');
  }
});

test('records a failed measurement and continues', { skip }, (t) => {
  const { directory } = benchmark(t, { WRK_WARMUP: '0', WRK_SETTLE: '0' }, ['http://broken:8080/hello/virtual', targets[0]]);
  assert.deepEqual(readRun(directory).measurements.map(({ exitCode }) => exitCode), [1, 0]);
});

test('runs no warm-up when it is switched off', { skip }, (t) => {
  for (const off of ['0', '0s']) assert.equal(benchmark(t, { WRK_WARMUP: off, WRK_SETTLE: '0' }, [targets[0]]).calls.length, 1);
});

test('writes no record without logs', { skip }, (t) => {
  assert.deepEqual(benchmark(t, { WRK_SAVE_LOGS: 'false', WRK_SETTLE: '0' }, [targets[0]]).runs, []);
});
