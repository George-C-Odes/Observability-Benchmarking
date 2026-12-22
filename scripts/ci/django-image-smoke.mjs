import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

// Builds one Django image as Compose defines it, then proves that the image serves its
// endpoint and delivers span-labelled CPU profiles to the pinned Pyroscope. pyroscope-io
// reads CPython internals, so a new Python can run every unit test and still not profile.
const root = fileURLToPath(new URL('../../', import.meta.url));
export const variants = ['platform', 'reactive'];
const cpuProfile = 'process_cpu:cpu:nanoseconds:cpu:nanoseconds';
const minute = 60_000;

const inspectImage = `
import json, os, platform, sys
print(json.dumps({"python": platform.python_version(),
                  "pip": sorted(n for n in os.listdir(os.path.join(sys.prefix, "bin")) if n.startswith("pip"))}))
`;

export function docker(args, { timeout = minute, stdio = 'pipe' } = {}) {
  const result = spawnSync('docker', args, { cwd: root, encoding: 'utf8', timeout, stdio, shell: false, maxBuffer: 32 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    throw new Error(`docker ${args[0]} failed (${result.error?.code ?? result.status}): ${(result.stderr ?? '').trim().slice(-2000)}`);
  }
  return result.stdout ?? '';
}

export function readPlan(services, variant) {
  if (!variants.includes(variant)) throw new Error(`Expected a variant: ${variants.join(' or ')}`);
  const service = services[`django-${variant}`];
  const pyroscope = services.pyroscope;
  if (!service?.build?.args?.PYTHON_VERSION || !service.environment || !pyroscope?.image) {
    throw new Error('Compose must define the Django build, its environment and the Pyroscope image');
  }
  return { variant, build: service.build, environment: service.environment, pyroscope };
}

export function imageProblems({ python, pip }, expectedPython) {
  const problems = [];
  if (python !== expectedPython) problems.push(`runs Python ${python}, expected ${expectedPython}`);
  if (pip.length) problems.push(`keeps pip launchers without pip: ${pip.join(', ')}`);
  return problems;
}

export function profileProblems({ ticks, frames, spanNames }, variant) {
  const problems = [];
  if (!(ticks > 0)) problems.push('no CPU samples');
  if (!frames.includes('HelloService.hello')) problems.push('no HelloService.hello frame');
  if (!spanNames.includes(`GET hello/${variant}`)) problems.push(`no samples labelled with span GET hello/${variant}`);
  return problems;
}

async function request(url, options) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(10_000) });
  const body = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${body.slice(0, 200)}`);
  return body;
}

// Retries until attempt() returns a value; the last failure explains a timeout.
export async function until(label, attempt, { timeout, interval = 1000 }) {
  const deadline = Date.now() + timeout;
  let failure;
  do {
    try {
      return await attempt();
    } catch (error) {
      failure = error;
    }
    await sleep(interval);
  } while (Date.now() < deadline);
  throw new Error(`${label} not ready after ${timeout / 1000}s: ${failure.message}`, { cause: failure });
}

async function load(url, duration) {
  const end = Date.now() + duration;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (Date.now() < end) await request(url);
  }));
}

async function readProfile(server, application) {
  const selector = `{service_name="${application}"}`;
  const query = new URLSearchParams({ query: `${cpuProfile}${selector}`, from: 'now-15m', until: 'now', format: 'json' });
  const { flamebearer } = JSON.parse(await request(`${server}/pyroscope/render?${query}`));
  const now = Date.now();
  const labels = JSON.parse(await request(`${server}/querier.v1.QuerierService/LabelValues`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'span_name', matchers: [selector], start: now - 15 * minute, end: now }),
  }));
  return { ticks: flamebearer?.numTicks ?? 0, frames: flamebearer?.names ?? [], spanNames: labels.names ?? [] };
}

function buildImage({ build }, tag) {
  const buildArgs = Object.entries(build.args).flatMap(([key, value]) => ['--build-arg', `${key}=${value}`]);
  docker(['build', '--file', path.join(build.context, build.dockerfile), '--tag', tag, ...buildArgs, build.context],
    { timeout: 12 * minute, stdio: 'inherit' });
  const problems = imageProblems(JSON.parse(docker(['run', '--rm', '--network', 'none', '--entrypoint', 'python', tag, '-c', inspectImage])),
    build.args.PYTHON_VERSION);
  if (problems.length) throw new Error(`The image ${problems.join('; ')}`);
}

function publishedUrl(container, port) {
  return `http://${docker(['port', container, `${port}/tcp`]).trim().split('\n')[0]}`;
}

async function checkProfiles({ variant, environment, pyroscope }, tag, names) {
  docker(['network', 'create', names.network]);
  docker(['run', '--detach', '--name', names.pyroscope, '--network', names.network, '--network-alias', 'pyroscope',
    '--publish', '127.0.0.1::4040', '--volume', `${path.join(root, 'config/pyroscope/config.yaml')}:/etc/pyroscope/config.yaml:ro`,
    // A single instance need not wait for the rest of a cluster before it reports ready.
    pyroscope.image, ...pyroscope.command, '-segment-writer.min-ready-duration=0'], { timeout: 5 * minute });
  const server = publishedUrl(names.pyroscope, 4040);
  await until('Pyroscope', () => request(`${server}/ready`), { timeout: 2 * minute });

  const application = environment.PYROSCOPE_APPLICATION_NAME;
  const settings = Object.entries({ ...environment, PYROSCOPE_ENABLED: 'true' });
  docker(['run', '--detach', '--name', names.service, '--network', names.network, '--publish', '127.0.0.1::8080',
    ...settings.flatMap(([key, value]) => ['--env', `${key}=${value}`]), tag]);
  const endpoint = `${publishedUrl(names.service, 8080)}/hello/${variant}`;
  await until('Django', () => request(endpoint), { timeout: minute });

  return until('Profile', async () => {
    await load(endpoint, 5000);
    const profile = await readProfile(server, application);
    const problems = profileProblems(profile, variant);
    if (problems.length) throw new Error(problems.join('; '));
    return profile;
  }, { timeout: 3 * minute });
}

function attempt(args, options) {
  try {
    docker(args, options);
  } catch (error) {
    console.error(error.message);
  }
}

export async function main(variant) {
  if (!variants.includes(variant)) throw new Error(`Usage: node scripts/ci/django-image-smoke.mjs ${variants.join('|')}`);
  const config = docker(['compose', '--file', 'compose/docker-compose.yml', '--env-file', 'compose/.env',
    '--profile', 'SERVICES', '--profile', 'OBS', 'config', '--format', 'json']);
  const plan = readPlan(JSON.parse(config).services, variant);
  const prefix = `obbench-smoke-${variant}-${process.pid}`;
  const names = { network: prefix, pyroscope: `${prefix}-pyroscope`, service: `${prefix}-service` };
  const tag = `${prefix}:latest`;
  try {
    buildImage(plan, tag);
    const { ticks, frames } = await checkProfiles(plan, tag, names);
    console.log(`django-${variant} on Python ${plan.build.args.PYTHON_VERSION}: ${(ticks / 1e9).toFixed(1)} CPU s profiled, ${frames.length} frames, span labels present`);
  } catch (error) {
    for (const container of [names.service, names.pyroscope]) attempt(['logs', '--tail', '60', container], { stdio: 'inherit' });
    throw error;
  } finally {
    // --force also succeeds for a resource that was never created.
    attempt(['rm', '--force', '--volumes', names.service, names.pyroscope]);
    attempt(['network', 'rm', '--force', names.network]);
    attempt(['image', 'rm', '--force', tag]);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv[2]);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
