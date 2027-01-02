import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { temporaryDirectory } from '../test-helpers.mjs';
import { describeContainer, describeSource, gitLocations, hasUncommittedChanges, readEnvironment, run } from './environment.mjs';
import { growth, judge, median, parseTarget, parseWrkLog, publicationProblems, quantileLimit, queries, resourceEvidence, resourceQueries, serverEvidence, summarize } from './evidence.mjs';
import { collect, latestRun, mimirClient, renderSummary, verify } from './verify-run.mjs';

const url = 'http://go:8080/hello/virtual';
const log = `Running 30s test @ ${url}
  Thread Stats   Avg      Stdev     Max   +/- Stdev
    Latency    15.18s     2.99s   22.02s    64.62%
  Latency Distribution (HdrHistogram - Recorded Latency)
 50.000%  500.00us
 90.000%    1.50ms
 99.000%   15.18s
 99.900%    1.20m
100.000%    1.30m
  300000 requests in 30.00s, 142.19MB read
Requests/sec:  10000.00
Transfer/sec:      4.74MB
`;
const client = { url, requests: 300_000, seconds: 30, rounding: 0.005, requestsPerSecond: 10_000, errors: 0, latencyMs: {} };
const server = { requests: 300_150, applicationRequests: 300_150, errors: 0, decreased: false, complete: true, spans: 150_000, meanMs: 1, p99LimitMs: 2 };
const context = { url, exitCode: 0, warmup: '30s', warmupExitCode: 0, warmupSeconds: 30, connections: 200, duration: '30s', wallSeconds: 30 };
const containerId = 'ab'.repeat(32);
const sample = (value, metric = {}) => ({ metric, value: [0, String(value)] });

test('reads the totals, errors, and latency of a wrk2 log', () => {
  assert.deepEqual(parseWrkLog(log), { ...client, latencyMs: { p50: 0.5, p90: 1.5, p99: 15_180, p999: 72_000 } });
  const failed = log.replace('Requests/sec', '  Socket errors: connect 1, read 2, write 3, timeout 4\n  Non-2xx or 3xx responses: 5\nRequests/sec');
  assert.equal(parseWrkLog(failed).errors, 15);
  assert.equal(parseWrkLog(log.replace('30.00s', '3.00m')).rounding, 0.3);
  assert.equal(parseWrkLog('unable to connect to go:8080 Connection refused\n'), null);
});

test('accepts only benchmark routes, because the URL reaches PromQL', () => {
  assert.deepEqual(parseTarget(url), { service: 'go', mode: 'virtual' });
  for (const invalid of ['http://go:8080/ready', 'http://go"}:8080/hello/virtual', `${url}"}`, 'https://go:8080/hello/virtual']) {
    assert.throws(() => parseTarget(invalid), /Not a benchmark target/);
  }
  assert.match(queries({ service: 'go', mode: 'virtual' }).spans, /service_name="go".*span_name=~"GET \/\?hello\/virtual"/);
});

test('adds the growth of every series, including one that appeared during the load', () => {
  const grown = growth([sample(10, { a: '1', b: '2' })], [sample(15, { b: '2', a: '1' }), sample(7, { a: '9' })]);
  assert.deepEqual(grown.map(({ value }) => value), [5, 7]);
});

test('reports the bucket limit of a quantile instead of an interpolated value', () => {
  const buckets = [['0.01', 50], ['0.005', 20], ['+Inf', 100], ['0.1', 99]].map(([le, value]) => ({ metric: { le }, value }));
  assert.deepEqual([0.1, 0.5, 0.51, 0.99].map((share) => quantileLimit(buckets, share)), [0.005, 0.01, 0.1, 0.1]);
  assert.equal(quantileLimit(buckets, 0.999), null);
  assert.equal(quantileLimit([], 0.5), null);
});

test('separates the evidence of the load from earlier requests', () => {
  const snapshot = (count, failed, seconds) => ({
    count: [sample(count, { http_response_status_code: '200' }), sample(failed, { http_response_status_code: '500' })],
    sum: [sample(seconds)], buckets: [sample(count, { le: '0.01' }), sample(count, { le: '+Inf' })],
    application: [sample(count)], spans: [sample(count / 2)],
  });
  const evidence = serverEvidence({ before: snapshot(100, 1, 1), after: snapshot(300, 3, 3), newest: { count: 50, application: 50, spans: 50 } }, 50);
  assert.equal(evidence.requests, 202);
  assert.equal(evidence.errors, 2);
  assert.equal(evidence.applicationRequests, 200);
  assert.equal(evidence.spans, 100);
  assert.equal(evidence.meanMs.toFixed(3), '9.901');
  assert.equal(evidence.complete, true);
  const noBuckets = { ...snapshot(300, 3, 3), buckets: [] };
  assert.equal(serverEvidence({ before: snapshot(100, 1, 1), after: noBuckets, newest: { count: 50, application: 50, spans: 50 } }, 50).p99LimitMs, null);
  const late = serverEvidence({ before: snapshot(1, 0, 1), after: snapshot(0, 0, 1), newest: { count: 49, application: 50, spans: 49 } }, 50);
  assert.deepEqual([late.complete, late.spans, late.decreased], [false, null, true]);
  // With few requests, the allowance for each connection would hide a counter that is missing.
  const uncounted = { ...snapshot(180, 0, 1), application: [] };
  assert.equal(serverEvidence({ before: snapshot(0, 0, 0), after: uncounted, newest: { count: 50, application: 0, spans: 50 } }, 50).complete, false);
});

test('verifies a result only when both counters agree with wrk2', () => {
  assert.deepEqual(judge(client, server, context), { verdict: 'verified', reasons: [] });
  // 200 requests in flight and 0.1% of 300,000.
  assert.equal(judge(client, { ...server, requests: 300_500 }, context).verdict, 'verified');
  for (const [changes, options, reason] of [
    [{ requests: 300_501 }, {}, /HTTP metric counted 300501 requests, wrk2 300000/],
    [{ applicationRequests: 290_000 }, {}, /application counter counted 290000/],
    [{ decreased: true }, {}, /restarted/],
    [{}, { wallSeconds: 33 }, /took 33 s, wrk2 reports 30 s/],
  ]) {
    const { verdict, reasons } = judge(client, { ...server, ...changes }, { ...context, ...options });
    assert.equal(verdict, 'disputed');
    assert.match(reasons.join(), reason);
  }
});

test('disputes a rate that does not follow from the requests and the duration', () => {
  assert.match(judge({ ...client, requestsPerSecond: 10_100 }, server, context).reasons.join(), /10100 requests\/s, but 300000 requests in 30 s/);
  // From a real log: 3.00m stands for anything between 179.7 s and 180.3 s.
  const long = { url, requests: 5_952_998, seconds: 180, rounding: 0.3, requestsPerSecond: 33_072.15, errors: 0 };
  const counted = { ...server, requests: 5_953_184, applicationRequests: 5_953_184 };
  const options = { ...context, duration: '3m', wallSeconds: 180 };
  assert.equal(judge(long, counted, options).verdict, 'verified');
  assert.equal(judge({ ...long, requestsPerSecond: 33_300 }, counted, options).verdict, 'disputed');
});

test('fails a measurement without its warm-up or its full duration', () => {
  for (const warmupExitCode of [1, undefined]) {
    assert.match(judge(client, server, { ...context, warmupExitCode }).reasons.join(), /warm-up did not complete/);
  }
  // An interrupted wrk2 exits with 0.
  assert.match(judge(client, server, { ...context, warmupSeconds: 4 }).reasons.join(), /warm-up ended after 4 s instead of 30s/);
  assert.equal(judge(client, server, { ...context, warmupSeconds: undefined }).verdict, 'failed');
  assert.equal(judge(client, server, { ...context, warmupExitCode: null, warmupSeconds: null }).verdict, 'verified');
  const interrupted = judge(client, server, { ...context, duration: '180s' });
  assert.deepEqual(interrupted, { verdict: 'failed', reasons: ['the load ended after 30 s instead of 180s'] });
});

test('fails a log that belongs to another target', () => {
  const other = parseWrkLog(log.replace(url, 'http://helidon-mp-native:8080/hello/virtual'));
  assert.deepEqual(judge(other, server, context), { verdict: 'failed', reasons: ['the log belongs to http://helidon-mp-native:8080/hello/virtual'] });
  assert.equal(judge(parseWrkLog(log.replace(/^Running.*$/m, '')), server, context).verdict, 'failed');
});

test('does not verify a failed load or missing telemetry', () => {
  assert.equal(judge(null, server, context).verdict, 'failed');
  assert.equal(judge(client, server, { ...context, exitCode: 1 }).verdict, 'failed');
  assert.equal(judge({ ...client, errors: 1 }, server, context).verdict, 'failed');
  assert.equal(judge(client, { ...server, errors: 1 }, context).verdict, 'failed');
  assert.equal(judge(client, { ...server, complete: false }, context).verdict, 'unverified');
});

test('publishes the median of at least three verified iterations', () => {
  const iteration = (requestsPerSecond, verdict = 'verified') => ({
    url, iteration: 1, client: { ...client, requests: 30 * requestsPerSecond, requestsPerSecond, latencyMs: { p50: requestsPerSecond / 1000, p99: 20 } }, server, verdict,
    resources: { cpuMsPerRequest: requestsPerSecond / 100_000, peakMemoryMb: null },
  });
  const saturation = { rate: 120_000, iterations: 1 };
  const fixed = { rate: 3000, iterations: 1 };
  const [target] = summarize([iteration(9000), iteration(12_000), iteration(10_000)], [], saturation);
  assert.equal(target.requestsPerSecond, 10_000);
  assert.equal(target.spread, 0.3);
  assert.equal(target.serverRequestsPerSecond, 10_005);
  assert.equal(target.publishable, true);
  assert.equal(summarize([iteration(1), iteration(1)], [], saturation)[0].publishable, false);
  assert.deepEqual([target.sustained, target.latencyP50Ms, target.cpuMsPerRequest, target.peakMemoryMb], [false, null, 0.1, null]);
  // All iterations have to reach the rate. 2937 is from a real test of 30 s, which lost 0.6 s to its start.
  const [kept] = summarize([iteration(2937), iteration(3000), iteration(2999)], [], fixed);
  assert.deepEqual([kept.sustained, kept.latencyP50Ms, kept.latencyP99Ms], [true, 2.999, 20]);
  assert.equal(summarize([iteration(2860), iteration(3000)], [], fixed)[0].latencyP99Ms, null);
  const [disputed] = summarize([iteration(1), iteration(1), iteration(1), iteration(1, 'disputed')], [], saturation);
  assert.deepEqual([disputed.verdict, disputed.publishable], ['disputed', false]);
  assert.equal(summarize([iteration(1), iteration(1), iteration(1)], ['a problem'], saturation)[0].publishable, false);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test('accepts a fixed rate only from the service it is meant for, and only if it was reached', () => {
  const publish = (service, targetRate, reached = targetRate) => {
    const measurement = { url: `http://${service}:8080/hello/platform`, iteration: 1, client: { ...client, requests: 30 * reached, requestsPerSecond: reached, latencyMs: {} }, server, resources: {}, verdict: 'verified' };
    return summarize([measurement, measurement, measurement], [], { rate: targetRate, iterations: 1 })[0];
  };
  for (const [service, rate, reached] of [['go', 3000], ['django-platform', 300], ['go', 120_000, 25_000], ['django-platform', 120_000, 1000]]) {
    const target = publish(service, rate, reached);
    assert.deepEqual([target.publishable, target.problems], [true, []], `${service} at ${rate}`);
  }
  for (const [service, rate, reached, reason] of [
    ['go', 300, 300, /rate is 300, but the protocol requires 120000 or 3000/],
    ['django-reactive', 3000, 3000, /rate is 3000, but the protocol requires 120000 or 300 /],
    ['go', 5000, 5000, /rate is 5000/],
    ['go', 3000, 2000, /did not reach the fixed rate of 3000/],
    ['django-reactive', 300, 200, /did not reach the fixed rate of 300/],
  ]) {
    const target = publish(service, rate, reached);
    assert.equal(target.publishable, false, `${service} at ${rate}`);
    assert.match(target.problems.join(), reason);
    const settings = { runId: 'x', startedAt: 0 };
    const text = renderSummary({ settings, environment: { host: {}, containers: {} }, problems: [], targets: [target], measurements: [] });
    assert.match(text, new RegExp(`## Why these results cannot be published\n\n- ${service}, platform: the `));
  }
});

test('withholds a target if a planned iteration is missing', () => {
  const recorded = (...iterations) => summarize(
    iterations.map((iteration) => ({ url, iteration, client, server, resources: {}, verdict: 'verified' })), [], { rate: 120_000, iterations: 4 },
  )[0];
  assert.equal(recorded(1, 2, 3, 4).publishable, true);
  // Deleting a disputed iteration leaves three verified ones.
  for (const [iterations, missing] of [[[1, 2, 4], 3], [[1, 2, 3], 4], [[2, 3, 4], 1]]) {
    const { publishable, problems } = recorded(...iterations);
    assert.deepEqual([publishable, problems], [false, [`iteration ${missing} of 4 is not recorded`]]);
  }
});

test('withholds a run that does not follow the protocol or cannot be traced', () => {
  const settings = { warmup: '3m', duration: '180s', iterations: 3, source: 'abc' };
  const environment = { commit: 'abc', uncommittedChanges: false, containers: { go: { measured: true } } };
  assert.deepEqual(publicationProblems(settings, environment), []);
  for (const [changedSettings, changedEnvironment, reason] of [
    [{ warmup: '0' }, {}, /warm-up is shorter/],
    [{ warmup: '179s' }, {}, /warm-up is shorter/],
    [{ duration: '30s' }, {}, /measurement is shorter/],
    [{ iterations: 2 }, {}, /fewer than 3 iterations were planned/],
    [{ iterations: 0 }, {}, /fewer than 3 iterations were planned/],
    [{ source: null }, {}, /did not record its commit/],
    [{ source: undefined }, {}, /did not record its commit/],
    [{ source: 'abc-dirty' }, {}, /had uncommitted changes when the run started/],
    [{ source: 'def' }, {}, /not the one that the run started with/],
    [{}, { commit: null }, /commit is unknown/],
    [{}, { uncommittedChanges: true }, /uncommitted changes/],
    [{}, { uncommittedChanges: null }, /uncommitted changes/],
    [{}, { containers: { go: null } }, /gone or has restarted: go/],
    [{}, { containers: { go: { measured: false } } }, /gone or has restarted: go/],
  ]) {
    const problems = publicationProblems({ ...settings, ...changedSettings }, { ...environment, ...changedEnvironment });
    assert.equal(problems.length, 1);
    assert.match(problems[0], reason);
  }
});

test('measures CPU time and memory only for the whole window', () => {
  const evidence = { cpuBefore: [sample(10, { mode: 'user' }), sample(1, { mode: 'system' })], memory: [sample(200 * 1024 ** 2)],
    cpuAfter: [sample(30, { mode: 'user' }), sample(11, { mode: 'system' })], cpuResets: [sample(0, { mode: 'user' }), sample(0, { mode: 'system' })], newest: 50 };
  const window = { start: 20, end: 50, cpus: 2, requests: 10_000 };
  assert.deepEqual(resourceEvidence(evidence, window), { cpuMsPerRequest: 3, cpuShare: 0.5, peakMemoryMb: 200 });
  const cpu = (user, system, labels = {}) => [sample(user, { mode: 'user', ...labels }), sample(system, { mode: 'system', ...labels })];
  for (const changes of [
    { cpuBefore: [] }, { newest: 49 }, { cpuAfter: [sample(30, { mode: 'user' })] },
    // Alloy restarted: one mode is below its old value, both have passed it, or the series are new.
    { cpuAfter: cpu(130, 0) }, { cpuResets: [sample(1, { mode: 'user' })] }, { cpuAfter: cpu(30, 11, { instance: 'new' }) },
  ]) {
    assert.equal(resourceEvidence({ ...evidence, ...changes }, window).cpuMsPerRequest, null);
  }
  assert.deepEqual(resourceEvidence({ ...evidence, memory: [] }, { ...window, requests: 0 }), { cpuMsPerRequest: null, cpuShare: null, peakMemoryMb: null });
  const selectors = resourceQueries(containerId, 30, 60);
  assert.equal(selectors.cpu, `namedprocess_namegroup_cpu_seconds_total{container_id="${containerId}"}`);
  assert.equal(selectors.resets, `resets(${selectors.cpu}[75s])`);
  assert.match(selectors.memory, /^max_over_time\(.*memtype="proportionalResident"}\[30s]\)$/);
  assert.throws(() => resourceQueries('go"}', 30, 60), /Not a container ID/);
});

test('asks Mimir for a vector and reports every other answer', async () => {
  const requests = [];
  const answer = (body, ok = true) => async (target, options) => {
    requests.push([target.href, String(options.body), options.redirect]);
    return { ok, status: ok ? 200 : 500, json: async () => body };
  };
  const vector = { status: 'success', data: { resultType: 'vector', result: [sample(1)] } };
  assert.deepEqual(await mimirClient('http://127.0.0.1:9009', answer(vector))('up', 5), [sample(1)]);
  assert.deepEqual(requests, [['http://127.0.0.1:9009/prometheus/api/v1/query', 'query=up&time=5', 'error']]);
  await assert.rejects(mimirClient('http://mimir', answer({}, false))('up', 5), /answered 500/);
  await assert.rejects(mimirClient('http://mimir', answer({ status: 'success', data: {} }))('up', 5), /no vector/);
  const unreachable = mimirClient('http://mimir:9009', async () => { throw new TypeError('fetch failed'); });
  await assert.rejects(unreachable('up', 5), { message: 'Mimir is not reachable at http://mimir:9009' });
  assert.throws(() => mimirClient('file:///etc/passwd'), /Unsupported Mimir URL/);
});

test('reads the counters at the start and after the settle time', async () => {
  const times = [];
  const query = async (selector, time) => {
    times.push(time);
    return selector.startsWith('max(timestamp') ? [sample(140)] : [sample(time)];
  };
  const { before, after, newest } = await collect(query, { url, start: 100, settled: 160 });
  assert.deepEqual([before.count[0].value[1], after.spans[0].value[1], newest], ['100', '160', { count: 140, application: 140, spans: 140 }]);
  assert.deepEqual([...new Set(times)].toSorted((a, b) => a - b), [100, 160]);
  const nothing = await collect(async () => [], { url, start: 1, settled: 2 });
  assert.deepEqual(nothing.newest, { count: 0, application: 0, spans: 0 });
});

const container = {
  Id: containerId,
  Image: 'sha256:0123456789abcdef', State: { StartedAt: '2027-01-01T00:00:00Z' },
  Config: { Image: 'go:1', Env: ['OTEL_TRACES_SAMPLER=parentbased_always_on', 'OTEL_EXPORTER_OTLP_HEADERS=secret', 'QUARKUS_OTEL_BSP_SCHEDULE_DELAY=5000ms'] },
  HostConfig: { NanoCpus: 2e9, Memory: 832 * 1024 ** 2, CpusetCpus: '0-15' },
};
const startedAt = Date.parse('2027-01-01T01:00:00Z') / 1000;

test('records the measured container without its credentials', () => {
  const described = describeContainer(container, startedAt);
  assert.deepEqual(described.telemetry, { OTEL_TRACES_SAMPLER: 'parentbased_always_on', QUARKUS_OTEL_BSP_SCHEDULE_DELAY: '5000ms' });
  assert.deepEqual([described.cpus, described.memoryMb, described.measured], [2, 832, true]);
  assert.equal(describeContainer(container, startedAt - 7200).measured, false);
  assert.doesNotMatch(JSON.stringify(described), /secret/);
});

const git = gitLocations.find((location) => existsSync(location));

test('counts new files as uncommitted, except published runs', { skip: git ? false : 'Git is not installed in a known location' }, (t) => {
  const root = temporaryDirectory(t, 'verify-run-git-');
  const inRoot = (executable, args) => run(executable, args, root);
  const changed = () => hasUncommittedChanges(git, inRoot);
  assert.equal(changed(), null);
  inRoot(git, ['init', '--quiet']);
  assert.equal(changed(), false);
  mkdirSync(path.join(root, 'results/published/20270101_000000'), { recursive: true });
  writeFileSync(path.join(root, 'results/published/20270101_000000/summary.md'), '');
  assert.equal(changed(), false);
  const commit = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'test'];
  assert.equal(describeSource(git, inRoot), null, 'A repository without a commit has no source');
  // The selection of targets is a tracked file that changes between runs.
  const selection = path.join(root, 'config/benchmark-targets.txt');
  mkdirSync(path.dirname(selection));
  writeFileSync(selection, 'first');
  inRoot(git, ['add', 'config']);
  inRoot(git, commit);
  writeFileSync(selection, 'second');
  assert.notEqual(inRoot(git, ['status', '--porcelain']), '');
  assert.match(describeSource(git, inRoot), /^[\da-f]{40}$/);
  writeFileSync(path.join(root, 'results/other.md'), '');
  assert.equal(changed(), true);
  assert.match(describeSource(git, inRoot), /^[\da-f]{40}-dirty$/);
  assert.equal(describeSource(undefined, () => null), null);
});

test('ignores the backups that the dashboard writes next to an edited file', { skip: git ? false : 'Git is not installed in a known location' }, () => {
  // As named by TimestampedBackupFile in the orchestrator. As new files, they would mark every later run as changed.
  const backups = ['config/benchmark-targets.txt', 'compose/.env'].map((file) => `${file}.backup.20270102_000000`);
  assert.equal(run(git, ['check-ignore', ...backups]), backups.join('\n'));
  assert.equal(run(git, ['check-ignore', 'config/benchmark-targets.txt']), null);
});

test('keeps going when a container or the repository cannot be read', (t) => {
  const before = process.env.DOCKER_CLI;
  process.env.DOCKER_CLI = process.execPath;
  t.after(() => (before === undefined ? delete process.env.DOCKER_CLI : Object.assign(process.env, { DOCKER_CLI: before })));
  const { commit, containers, uncommittedChanges } = readEnvironment(['go'], startedAt, () => null);
  assert.deepEqual([commit, uncommittedChanges, containers], [null, null, { go: null }]);
  const found = readEnvironment(['go'], startedAt, (_, [command]) => (command === 'container' ? JSON.stringify([container]) : 'value'));
  assert.equal(found.containers.go.image, 'go:1');
});

test('verifies a recorded run from its files and renders it', async (t) => {
  const root = temporaryDirectory(t, 'verify-run-');
  assert.throws(() => latestRun(root), /No run found/);
  for (const name of ['20270101_000000', '20270102_000000', 'notes']) mkdirSync(path.join(root, name));
  const directory = latestRun(root);
  assert.equal(path.basename(directory), '20270102_000000');
  const settings = { schema: 1, runId: '20270102_000000', startedAt, threads: 5, connections: 200, rate: 120_000, warmup: '120s', settle: 30, duration: '30s', iterations: 1, targets: 1, source: 'abc' };
  const measurement = { url, iteration: 1, log: 'a.log', start: 1000, end: 1030, settled: 1060, exitCode: 0, warmupExitCode: 0, warmupSeconds: 120 };
  const save = (name, text) => writeFileSync(path.join(directory, name), text);
  save('run.json', JSON.stringify(settings));
  save('measurements.ndjson', `${JSON.stringify(measurement)}\n`);
  save('a.log', log);
  const query = (counted) => async (selector, time) => {
    if (selector.startsWith('max(timestamp')) return [sample(1045)];
    if (selector.startsWith('resets(')) return [sample(0)];
    return [sample(time === 1000 ? 5 : counted + 5, { http_response_status_code: '200', le: '0.01' })];
  };
  const environment = () => ({ commit: 'abc', uncommittedChanges: true, docker: '29', host: { cpu: 'CPU', threads: 32, memoryGb: 32, os: 'Linux' },
    containers: { go: describeContainer(container, startedAt), gone: null } });
  const report = await verify(directory, query(300_100), environment);
  assert.equal(report.targets[0].verdict, 'verified');
  const text = renderSummary(report);
  assert.match(text, /\| go \| virtual \| 1 \| 10,000 \| 10,003 \| 0\.0% \| 100\.0% \| verified \| no \|/);
  assert.match(text, /\| go \| virtual \| no \| n\/a \| n\/a \| [\d.]+ \| 10\.00 \| 1000\.000 \| [\d.]+% \| 0 \|/);
  assert.match(text, /Commit when started: `abc`/);
  assert.match(text, /with uncommitted changes/);
  assert.match(text, /\| gone \| not found \|/);
  assert.match(text, /cannot be published[^]*measurement is shorter than 180 s[^]*restarted: gone/);
  assert.doesNotMatch(text, /need attention/);
  assert.match(renderSummary(await verify(directory, query(200_000), environment)), /need attention[^]*disputed: the HTTP metric counted 200000/);
  save('run.json', JSON.stringify({ ...settings, iterations: 3 }));
  assert.deepEqual((await verify(directory, query(300_100), environment)).targets[0].problems,
    ['iteration 2 of 3 is not recorded', 'iteration 3 of 3 is not recorded']);
  save('run.json', JSON.stringify(settings));
  for (const [changes, reason] of [
    [{}, /iteration 1 of http:\/\/go:8080\/hello\/virtual more than once/],
    [{ iteration: 2 }, /log a\.log more than once/],
    [{ iteration: 2, log: 'b.log' }, /b\.log overlaps with another one/],
    [{ iteration: 2, log: 'b.log', start: 1029, end: 1059 }, /b\.log overlaps/],
  ]) {
    save('measurements.ndjson', `${JSON.stringify(measurement)}\n${JSON.stringify({ ...measurement, ...changes })}\n`);
    await assert.rejects(verify(directory, query(300_100), environment), reason);
  }
  save('measurements.ndjson', JSON.stringify({ ...measurement, log: '../a.log' }));
  await assert.rejects(verify(directory, query(1), environment), /Unexpected log name/);
  save('run.json', JSON.stringify({ ...settings, schema: 2 }));
  await assert.rejects(verify(directory, query(1), environment), /Unsupported run schema/);
});
