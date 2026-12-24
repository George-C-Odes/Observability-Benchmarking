import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { constants } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { parse as parseYaml } from 'yaml';

import { docker, findDocker, imageProblems, main, profileProblems, readPlan, until, variants } from './django-image-smoke.mjs';

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

test('an image fails on the wrong interpreter or a leftover pip launcher', () => {
  assert.deepEqual(imageProblems({ python: '9.8.7', pip: [] }, '9.8.7'), []);
  assert.match(imageProblems({ python: '9.8.6', pip: [] }, '9.8.7').join(), /runs Python 9\.8\.6, expected 9\.8\.7/);
  assert.match(imageProblems({ python: '9.8.7', pip: ['pip9.8'] }, '9.8.7').join(), /pip9\.8/);
});

test('a profile needs samples, an application frame and the span label of its own variant', () => {
  const good = { ticks: 1, frames: ['total', 'HelloService.hello'], spanNames: ['GET hello/platform'] };
  assert.deepEqual(profileProblems(good, 'platform'), []);
  for (const [change, error] of [
    [{ ticks: 0 }, /no CPU samples/],
    [{ ticks: undefined }, /no CPU samples/],
    [{ frames: ['total'] }, /no HelloService\.hello frame/],
    [{ spanNames: [] }, /no samples labelled/],
  ]) assert.match(profileProblems({ ...good, ...change }, 'platform').join(), error);
  assert.match(profileProblems(good, 'reactive').join(), /GET hello\/reactive/);
});

test('the plan comes from Compose and rejects an unknown variant or an incomplete service', () => {
  const service = { build: { args: { PYTHON_VERSION: '9.8.7' } }, environment: { A: '1' } };
  const services = { 'django-platform': service, pyroscope: { image: 'pyroscope' } };
  assert.equal(readPlan(services, 'platform').build, service.build);
  assert.throws(() => readPlan(services, '--privileged'), /Expected a variant/);
  assert.throws(() => readPlan(services, 'reactive'), /Compose must define/);
  assert.throws(() => readPlan({ ...services, pyroscope: undefined }, 'platform'), /Compose must define/);
});

test('waiting returns the first success and reports the last failure on timeout', async () => {
  let calls = 0;
  assert.equal(await until('x', () => { calls += 1; if (calls < 3) throw new Error('early'); return 'ok'; }, { timeout: 5000, interval: 1 }), 'ok');
  await assert.rejects(until('Service', () => { throw new Error('refused'); }, { timeout: 5, interval: 1 }), /Service not ready.*refused/);
});

// Stands in for Docker and for the HTTP endpoints of both containers; fail names the commands to reject.
const published = { 'pyroscope 4040/tcp': '127.0.0.1:14040', 'service 8080/tcp': '127.0.0.1:18080' };
function fakeRun(t, { fail = [], ticks = 2e9 } = {}) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const { origin, pathname } = new URL(url);
    requests.push(`${origin}${pathname}`);
    await sleep(1);
    const body = pathname === '/pyroscope/render' ? { flamebearer: { numTicks: ticks, names: ['HelloService.hello'] } }
      : { names: ['GET hello/platform'] };
    return Response.json(body);
  });
  const calls = [];
  const service = { build: { context: '.', dockerfile: 'Dockerfile', args: { PYTHON_VERSION: '9.8.7' } },
    environment: { PYROSCOPE_APPLICATION_NAME: 'app', PYROSCOPE_ENABLED: 'false' } };
  const run = (args) => {
    const call = args.join(' ');
    calls.push(call);
    if (fail.some((prefix) => call.startsWith(prefix))) throw new Error(`failed: ${call}`);
    if (args[0] === 'compose') return JSON.stringify({ services: { 'django-platform': service, pyroscope: { image: 'pyroscope:pin', command: ['-x'] } } });
    if (args[0] === 'port') return `${published[call.split('-').at(-1)]}\n`;
    return args.includes('--entrypoint') ? '{"python":"9.8.7","pip":[]}' : '';
  };
  return { run, calls, requests };
}

const removals = ['rm --force --volumes obbench-smoke-platform', 'network rm --force obbench-smoke-platform', 'image rm --force obbench-smoke-platform'];
const assertRemoved = (calls) => assert.deepEqual(calls.slice(-3).map((call, index) => call.startsWith(removals[index])), [true, true, true], calls.join('\n'));

test('a passing check profiles the built image against the Compose Pyroscope and removes everything', async (t) => {
  const { run, calls, requests } = fakeRun(t);
  const listeners = process.listenerCount('SIGINT');
  await main('platform', { run, loadTime: 20 });
  assert.ok(calls.some((call) => call.startsWith('build ') && call.includes('--build-arg PYTHON_VERSION=9.8.7')));
  assert.ok(calls.some((call) => call.includes('pyroscope:pin -x')));
  assert.ok(calls.some((call) => call.includes('--env PYROSCOPE_ENABLED=true')));
  // Pyroscope and Django publish different ports, so a request to the wrong one shows here.
  assert.deepEqual(new Set(requests), new Set([
    'http://127.0.0.1:14040/ready',
    'http://127.0.0.1:18080/hello/platform',
    'http://127.0.0.1:14040/pyroscope/render',
    'http://127.0.0.1:14040/querier.v1.QuerierService/LabelValues',
  ]));
  assertRemoved(calls);
  assert.equal(process.listenerCount('SIGINT'), listeners);
});

test('each failed removal fails a passing check, and the other removals still run', async (t) => {
  for (const removal of removals) {
    const { run, calls } = fakeRun(t, { fail: [removal] });
    await assert.rejects(main('platform', { run, loadTime: 20 }), /cleanup failed: failed: (?:rm|network rm|image rm)/);
    assertRemoved(calls);
  }
});

test('a failed check keeps its own error when cleanup and logs fail too', async (t) => {
  const broken = fakeRun(t, { fail: ['build', 'logs', ...removals] });
  await assert.rejects(main('platform', { run: broken.run }), /^Error: failed: build/);
  assertRemoved(broken.calls);

  const idle = fakeRun(t, { ticks: 0 });
  await assert.rejects(main('platform', { run: idle.run, loadTime: 20, profileTimeout: 1 }), /Profile not ready.*no CPU samples/);
  assertRemoved(idle.calls);
});

test('an interrupted check removes its containers and exits with the signal status', () => {
  const script = new URL('./django-image-smoke.mjs', import.meta.url).href;
  for (const signal of ['SIGINT', 'SIGTERM']) {
    // Nothing listens on port 1, so the check is waiting for Pyroscope when the signal arrives.
    // Windows cannot deliver a signal to a handler, so there the event is emitted instead.
    const source = `
      import { main } from ${JSON.stringify(script)};
      const service = { build: { context: '.', dockerfile: 'Dockerfile', args: { PYTHON_VERSION: '9.8.7' } }, environment: {} };
      const run = (args) => {
        console.log(args.join(' '));
        if (args[0] === 'compose') return JSON.stringify({ services: { 'django-platform': service, pyroscope: { image: 'p', command: [] } } });
        if (args[0] === 'port') {
          setTimeout(() => process.platform === 'win32' ? process.emit('${signal}', '${signal}') : process.kill(process.pid, '${signal}'), 50);
          return '127.0.0.1:1';
        }
        return args.includes('--entrypoint') ? '{"python":"9.8.7","pip":[]}' : '';
      };
      await main('platform', { run });`;
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', source], { encoding: 'utf8', timeout: 30_000 });
    assert.equal(result.status, 128 + constants.signals[signal], result.stderr);
    assertRemoved(result.stdout.trim().split('\n'));
  }
});

test('Docker runs from a fixed location and reports a failure or a timeout', () => {
  const executable = process.execPath;
  assert.equal(findDocker('', ['/missing/docker', executable]), executable);
  assert.throws(() => findDocker('', ['/missing/docker']), /Docker CLI not found at \/missing\/docker; set DOCKER_CLI/);
  assert.equal(docker(['--eval', 'console.log(process.argv[1])', 'a b; c'], { executable }), 'a b; c\n');
  assert.throws(() => docker(['--eval', 'console.error("denied"); process.exit(3)'], { executable }), /failed \(3\): denied/);
  assert.throws(() => docker(['--eval', 'setInterval(() => {}, 1000)'], { executable, timeout: 200 }), /ETIMEDOUT/);
});

test('DOCKER_CLI selects an existing absolute path and never falls back to another Docker', () => {
  const executable = process.execPath;
  assert.equal(findDocker(executable, ['/missing/docker']), executable);
  // package.json exists here, so only the absolute-path rule can reject it.
  const relative = path.relative(process.cwd(), fileURLToPath(new URL('./package.json', import.meta.url)));
  for (const override of [relative, 'docker', path.resolve('/missing/docker')]) {
    assert.throws(() => findDocker(override, [executable]), /DOCKER_CLI must be the absolute path/, override);
  }
  const script = `import { findDocker } from ${JSON.stringify(new URL('./django-image-smoke.mjs', import.meta.url).href)}; console.log(findDocker());`;
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], { encoding: 'utf8', timeout: 30_000, env: { ...process.env, DOCKER_CLI: executable } });
  assert.equal(result.stdout.trim(), executable, result.stderr);
});

test('the CLI exits nonzero for an unknown variant without calling Docker', async () => {
  await assert.rejects(main('other', { run: () => assert.fail('called Docker') }), /Usage:/);
  const script = fileURLToPath(new URL('./django-image-smoke.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, 'other'], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Usage:/);
});

test('the workflow smoke-tests every variant when an input of the images or the check changes', () => {
  const source = read('.github/workflows/django_images.yml');
  const { on, jobs } = parseYaml(source);
  assert.deepEqual(jobs.smoke.strategy.matrix.variant, variants);
  assert.ok(jobs.smoke.steps.some(({ run }) => run === 'node scripts/ci/django-image-smoke.mjs "$VARIANT"'));
  assert.doesNotMatch(source, /continue-on-error/);
  // compose/** covers the included obs.yml, which pins Pyroscope, and .env.
  for (const input of ['services/python/django/**', 'compose/**', 'config/pyroscope/**', 'scripts/ci/django-image-smoke.mjs']) {
    assert.ok(on.pull_request.paths.includes(input), input);
  }
  assert.deepEqual(on.push.paths, on.pull_request.paths);
});
