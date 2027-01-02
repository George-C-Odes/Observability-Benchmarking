#!/usr/bin/env node
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { readEnvironment } from './environment.mjs';
import { freshnessQuery, judge, parseTarget, parseWrkLog, protocol, publicationProblems, queries, resourceEvidence, resourceQueries, serverEvidence, summarize, tolerance } from './evidence.mjs';

// Cross-checks a wrk2 run with the metrics that the services sent to Mimir (ADR-0006) and
// writes summary.json and summary.md next to the logs. Mimir keeps the history, so the verdicts can
// be checked again within its retention. A run is publishable only until the next commit or restart.
const results = fileURLToPath(new URL('../../results/benchmarks/', import.meta.url));
// 127.0.0.1, because "localhost" can resolve to an IPv6 address that Docker does not answer.
const defaultMimir = 'http://127.0.0.1:9009';

export function latestRun(directory) {
  const runs = readdirSync(directory).filter((name) => /^\d{8}_\d{6}$/.test(name)).toSorted((a, b) => a.localeCompare(b));
  if (runs.length === 0) throw new Error(`No run found in ${directory}`);
  return path.join(directory, runs.at(-1));
}

// Each measurement counts as one iteration, so a repeated one would replace a test that never ran.
function rejectRepeats(measurements) {
  for (const key of [({ url, iteration }) => `iteration ${iteration} of ${url}`, ({ log }) => `log ${log}`]) {
    const names = measurements.map(key);
    const repeated = names.find((name, index) => names.indexOf(name) !== index);
    if (repeated) throw new Error(`The run contains ${repeated} more than once`);
  }
  const ordered = measurements.toSorted((a, b) => a.start - b.start);
  const overlap = ordered.find(({ start }, index) => index > 0 && start < ordered[index - 1].end);
  if (overlap) throw new Error(`The measurement in ${overlap.log} overlaps with another one`);
}

export function readRun(directory) {
  const settings = JSON.parse(readFileSync(path.join(directory, 'run.json'), 'utf8'));
  if (settings.schema !== 1) throw new Error(`Unsupported run schema: ${settings.schema}`);
  const measurements = readFileSync(path.join(directory, 'measurements.ndjson'), 'utf8').split('\n').filter(Boolean)
    .map((line) => JSON.parse(line));
  rejectRepeats(measurements);
  return { settings, measurements };
}

function readLog(directory, name) {
  if (!/^[\w.-]+\.log$/.test(name)) throw new Error(`Unexpected log name: ${name}`);
  return readFileSync(path.join(directory, name), 'utf8');
}

export function mimirClient(base, request = fetch) {
  const url = new URL('/prometheus/api/v1/query', base);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`Unsupported Mimir URL: ${base}`);
  return async (query, time) => {
    const body = new URLSearchParams({ query, time: String(time) });
    const options = { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(15_000) };
    const response = await request(url, options).catch((cause) => {
      throw new Error(`Mimir is not reachable at ${url.origin}`, { cause });
    });
    if (!response.ok) throw new Error(`Mimir answered ${response.status} to: ${query}`);
    const { status, data } = await response.json();
    if (status !== 'success' || data?.resultType !== 'vector') throw new Error(`Mimir returned no vector for: ${query}`);
    return data.result;
  };
}

export async function collect(query, { url, start, settled }) {
  const selectors = queries(parseTarget(url));
  const snapshot = async (time) => Object.fromEntries(await Promise.all(
    Object.entries(selectors).map(async ([name, selector]) => [name, await query(selector, time)]),
  ));
  const newestSample = async (selector) => Number((await query(freshnessQuery(selector), settled))[0]?.value[1] ?? 0);
  const [before, after, count, application, spans] = await Promise.all([
    snapshot(start), snapshot(settled), ...[selectors.count, selectors.application, selectors.spans].map(newestSample),
  ]);
  return { before, after, newest: { count, application, spans } };
}

export async function collectResources(query, { start, end, settled }, containerId) {
  const { cpu, resets, memory } = resourceQueries(containerId, end - start, settled - start);
  const [cpuBefore, cpuAfter, cpuResets, peaks, newest] = await Promise.all([
    query(cpu, start), query(cpu, settled), query(resets, settled), query(memory, end), query(freshnessQuery(cpu), settled),
  ]);
  return { cpuBefore, cpuAfter, cpuResets, memory: peaks, newest: Number(newest[0]?.value[1] ?? 0) };
}

const unknownResources = { cpuMsPerRequest: null, cpuShare: null, peakMemoryMb: null };

export async function verify(directory, query, environment = readEnvironment) {
  const { settings, measurements } = readRun(directory);
  const services = [...new Set(measurements.map(({ url }) => parseTarget(url).service))];
  const described = environment(services, settings.startedAt);
  const checked = [];
  for (const measurement of measurements) {
    const { url, start, end, exitCode, warmupExitCode, warmupSeconds } = measurement;
    const { connections, duration, warmup } = settings;
    const client = parseWrkLog(readLog(directory, measurement.log));
    const server = serverEvidence(await collect(query, measurement), end);
    const container = described.containers[parseTarget(url).service];
    const resources = container?.measured && end > start
      ? resourceEvidence(await collectResources(query, measurement, container.id), { start, end, cpus: container.cpus, requests: server.requests })
      : unknownResources;
    const context = { url, exitCode, warmup, warmupExitCode, warmupSeconds, connections, duration, wallSeconds: end - start };
    checked.push({ ...measurement, client, server, resources, ...judge(client, server, context) });
  }
  const problems = publicationProblems(settings, described);
  return {
    schema: 1,
    settings,
    tolerance,
    protocol,
    environment: described,
    problems,
    targets: summarize(checked, problems, settings),
    measurements: checked,
  };
}

const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const show = (value, format) => (value === null || !Number.isFinite(value) ? 'n/a' : format(value));
const percent = (value) => `${(100 * value).toFixed(1)}%`;
const fixed = (value) => value.toFixed(2);
const precise = (value) => value.toFixed(3);

function row(cells) {
  return `| ${cells.join(' | ')} |`;
}

function targetRow(target) {
  return row([
    target.service, target.mode, target.iterations,
    show(target.requestsPerSecond, integer.format), show(target.serverRequestsPerSecond, integer.format),
    show(target.spread, percent), show(target.spansDelivered, percent), target.verdict, target.publishable ? 'yes' : 'no',
  ]);
}

function costRow(target) {
  return row([
    target.service, target.mode, target.sustained ? 'yes' : 'no', show(target.latencyP50Ms, fixed), show(target.latencyP99Ms, fixed),
    show(target.serverMeanMs, fixed), show(target.serverP99LimitMs, fixed), show(target.cpuMsPerRequest, precise), show(target.cpuShare, percent), show(target.peakMemoryMb, integer.format),
  ]);
}

function containerRow([service, container]) {
  if (!container) return row([service, 'not found', '', '', '', '']);
  const { image, imageId, cpus, memoryMb, cpuset, measured } = container;
  return row([service, `\`${image}\``, `\`${imageId.slice(7, 19)}\``, cpus, memoryMb, measured ? cpuset || 'any' : 'restarted since the run']);
}

export function renderSummary({ settings, environment, problems, targets, measurements }) {
  const attention = measurements.filter(({ reasons }) => reasons.length > 0)
    .map(({ url, iteration, verdict, reasons }) => `- ${url}, iteration ${iteration}, ${verdict}: ${reasons.join('; ')}.`);
  const withheld = targets.flatMap((target) => target.problems.map((problem) => `- ${target.service}, ${target.mode}: ${problem}.`));
  const { host } = environment;
  const commit = environment.commit ?? 'unknown';
  return `${[
    `# Benchmark run ${settings.runId}`,
    '',
    'Generated by `scripts/benchmarks/verify-run.mjs`. Load-generator results are compared with the metrics that the services exported to Mimir; see ADR-0006 for the method and the verdicts.',
    '',
    '## Results',
    '',
    row(['Service', 'Mode', 'Iterations', 'Requests/s (wrk2, median)', 'Requests/s (server, median)', 'Spread', 'Spans delivered', 'Verdict', 'Publishable']),
    row(['---', '---', '---:', '---:', '---:', '---:', '---:', '---', '---']),
    ...targets.map(targetRow),
    '',
    '### Latency and resources',
    '',
    'wrk2 latency is shown only if the service reached the target rate; otherwise it consists mostly of waiting time.',
    '',
    row(['Service', 'Mode', 'Target rate reached', 'wrk2 p50 (ms)', 'wrk2 p99 (ms)', 'Server mean (ms)', 'Server p99 (ms, at most)', 'CPU per request (ms)', 'CPU in use', 'Peak memory (MB)']),
    row(['---', '---', '---', '---:', '---:', '---:', '---:', '---:', '---:', '---:']),
    ...targets.map(costRow),
    '',
    ...(problems.length > 0 ? ['## Why this run cannot be published', '', ...problems.map((problem) => `- ${problem}`), ''] : []),
    ...(withheld.length > 0 ? ['## Why these results cannot be published', '', ...withheld, ''] : []),
    ...(attention.length > 0 ? ['## Measurements that need attention', '', ...attention, ''] : []),
    '## Load',
    '',
    row(['Threads', 'Connections', 'Target rate', 'Warm-up', 'Settle', 'Duration', 'Iterations']),
    row(['---:', '---:', '---:', '---:', '---:', '---:', '---:']),
    row([settings.threads, settings.connections, settings.rate, settings.warmup, `${settings.settle}s`, settings.duration, settings.iterations]),
    '',
    '## Environment',
    '',
    `- Started: ${new Date(settings.startedAt * 1000).toISOString()}`,
    `- Commit when started: ${settings.source ? `\`${settings.source}\`` : 'not recorded'}`,
    `- Commit when verified: \`${commit}\`${environment.uncommittedChanges ? ', with uncommitted changes' : ''}`,
    `- Host: ${host.cpu}, ${host.threads} threads, ${host.memoryGb} GB, ${host.os}; Docker ${environment.docker ?? 'unknown'}`,
    '',
    row(['Service', 'Image', 'Image ID', 'CPUs', 'Memory (MB)', 'CPU set']),
    row(['---', '---', '---', '---:', '---:', '---']),
    ...Object.entries(environment.containers).map(containerRow),
  ].join('\n')}\n`;
}

async function main([argument]) {
  const directory = argument ? path.resolve(argument) : latestRun(results);
  const report = await verify(directory, mimirClient(process.env.MIMIR_URL || defaultMimir));
  const summary = renderSummary(report);
  writeFileSync(path.join(directory, 'summary.json'), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(path.join(directory, 'summary.md'), summary);
  console.log(summary);
  return report.targets.every(({ verdict }) => verdict === 'verified') ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(`verify-run: ${error.message}`);
    process.exitCode = 2;
  }
}
