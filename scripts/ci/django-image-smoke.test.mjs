import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parse as parseYaml } from 'yaml';

import { imageProblems, profileProblems, readPlan, until, variants } from './django-image-smoke.mjs';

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

test('the CLI exits nonzero for an unknown variant without calling Docker', () => {
  const script = fileURLToPath(new URL('./django-image-smoke.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, 'other'], { encoding: 'utf8', timeout: 30_000, env: { ...process.env, PATH: '' } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Usage:/);
});

test('the workflow smoke-tests every variant when an input of the images or the check changes', () => {
  const source = read('.github/workflows/django_images.yml');
  const { on, jobs } = parseYaml(source);
  assert.deepEqual(jobs.smoke.strategy.matrix.variant, variants);
  assert.ok(jobs.smoke.steps.some(({ run }) => run === 'node scripts/ci/django-image-smoke.mjs "$VARIANT"'));
  assert.doesNotMatch(source, /continue-on-error/);
  for (const input of ['services/python/django/**', 'compose/docker-compose.yml', 'config/pyroscope/**', 'scripts/ci/django-image-smoke.mjs']) {
    assert.ok(on.pull_request.paths.includes(input), input);
  }
});
