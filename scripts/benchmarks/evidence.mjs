// Reads a wrk2 log, compares it with the counters that the benchmarked service sent to Mimir,
// and decides whether the result may be published. Everything here is free of I/O.

// wrk2 stops with requests in flight that the service still counts: at most one per connection.
// Beyond that, the two sides may differ by this share of the requests.
export const tolerance = 0.001;
// What a published run needs (ADR-0007), and its target rates (ADR-0008).
export const protocol = { warmupSeconds: 180, durationSeconds: 180, iterations: 3, rates: { saturation: 120_000, fixed: 3000, fixedDjango: 300 } };

const percentiles = { 50: 'p50', 90: 'p90', 99: 'p99', 99.9: 'p999' };
const milliseconds = { us: 0.001, ms: 1, s: 1000, m: 60_000, h: 3_600_000 };

export function parseWrkLog(text) {
  const total = /^ *(\d+) requests in ([\d.]+)(ms|s|m|h),/m.exec(text);
  const rate = /^Requests\/sec: +([\d.]+)$/m.exec(text);
  if (!total || !rate) return null;
  const errors = /^ *Socket errors: connect (\d+), read (\d+), write (\d+), timeout (\d+)$/m.exec(text);
  const rejected = /^ *Non-2xx or 3xx responses: (\d+)$/m.exec(text);
  const latencyMs = {};
  for (const [, percentile, value, unit] of text.matchAll(/^ *(\d+\.\d+)% +(\d+\.\d+)(us|ms|s|m|h)$/gm)) {
    const name = percentiles[Number(percentile)];
    if (name) latencyMs[name] = Number(value) * milliseconds[unit];
  }
  const unitSeconds = milliseconds[total[3]] / 1000;
  return {
    url: /^Running \S+ test @ (\S+)$/m.exec(text)?.[1] ?? null,
    requests: Number(total[1]),
    seconds: Number(total[2]) * unitSeconds,
    // wrk2 prints two decimals of a unit that grows with the duration, such as 3.00m.
    rounding: 0.005 * unitSeconds,
    requestsPerSecond: Number(rate[1]),
    errors: (errors?.slice(1) ?? []).reduce((sum, count) => sum + Number(count), 0) + Number(rejected?.[1] ?? 0),
    latencyMs,
  };
}

// The URL reaches PromQL, so only the three benchmark routes of a plain host name are accepted.
export function parseTarget(url) {
  const match = /^http:\/\/([a-z\d][a-z\d-]*):\d+\/hello\/(platform|virtual|reactive)$/.exec(url);
  if (!match) throw new Error(`Not a benchmark target: ${url}`);
  return { service: match[1], mode: match[2] };
}

export function queries({ service, mode }) {
  // Django reports its routes without the leading slash.
  const route = `/?hello/${mode}`;
  const http = `service_name="${service}",http_route=~"${route}"`;
  return {
    count: `http_server_request_duration_seconds_count{${http}}`,
    sum: `http_server_request_duration_seconds_sum{${http}}`,
    buckets: `sum by (le) (http_server_request_duration_seconds_bucket{${http}})`,
    application: `hello_request_count_total{service_name="${service}",endpoint="/hello/${mode}"}`,
    spans: `traces_span_metrics_calls_total{service_name="${service}",span_kind="SPAN_KIND_SERVER",span_name=~"GET ${route}"}`,
  };
}

// Alloy labels the processes of each container with its ID. "measured" is the length of the measurement
// in seconds, "observed" the time between the two readings of the CPU counter.
export function resourceQueries(containerId, measured, observed) {
  if (!/^[\da-f]{64}$/.test(containerId)) throw new Error(`Not a container ID: ${containerId}`);
  const container = `container_id="${containerId}"`;
  return {
    cpu: `namedprocess_namegroup_cpu_seconds_total{${container}}`,
    // The first reading returns a sample that is up to one scrape interval of 15 s older.
    resets: `resets(namedprocess_namegroup_cpu_seconds_total{${container}}[${observed + 15}s])`,
    memory: `max_over_time(namedprocess_namegroup_memory_bytes{${container},memtype="proportionalResident"}[${measured}s])`,
  };
}

export function freshnessQuery(selector) {
  return `max(timestamp(${selector}))`;
}

function byLabels(samples) {
  return new Map(samples.map(({ metric, value }) => {
    const labels = Object.entries(metric).toSorted(([a], [b]) => a.localeCompare(b));
    return [JSON.stringify(labels), { metric, value: Number(value[1]) }];
  }));
}

// Adds up how much each series grew. A process that restarted begins a new series, and
// Django has one series for each worker, so a single series says nothing by itself.
export function growth(before, after) {
  const start = byLabels(before);
  return [...byLabels(after)].map(([key, { metric, value }]) => ({ metric, value: value - (start.get(key)?.value ?? 0) }));
}

function total(series) {
  return series.reduce((sum, { value }) => sum + value, 0);
}

// The upper limit of the bucket that holds the quantile. Interpolating would invent precision:
// fast services answer nearly everything within the first bucket, which ends at 5 ms.
export function quantileLimit(buckets, share) {
  const sorted = buckets.map(({ metric, value }) => ({ limit: metric.le === '+Inf' ? Infinity : Number(metric.le), value }))
    .toSorted((a, b) => a.limit - b.limit);
  const rank = share * (sorted.at(-1)?.value ?? 0);
  const limit = rank > 0 ? sorted.find(({ value }) => value >= rank).limit : Infinity;
  return Number.isFinite(limit) ? limit : null;
}

// The counters start at zero whenever Alloy starts, and a new Alloy container begins new series. Either
// loses CPU time, even if the counter has passed its old value again.
function uninterrupted(before, after, resets) {
  const started = byLabels(before);
  const ended = byLabels(after);
  return started.size > 0 && started.size === ended.size
    && [...ended].every(([key, { value }]) => value >= started.get(key)?.value)
    && resets.every(({ value }) => Number(value[1]) === 0);
}

// CPU time for each request, the share of the CPU limit in use, and the highest memory use. Null without
// evidence for the whole window.
export function resourceEvidence({ cpuBefore, cpuAfter, cpuResets, memory, newest }, { start, end, cpus, requests }) {
  const cpuSeconds = total(growth(cpuBefore, cpuAfter));
  const counted = uninterrupted(cpuBefore, cpuAfter, cpuResets) && newest >= end && requests > 0;
  return {
    cpuMsPerRequest: counted ? 1000 * cpuSeconds / requests : null,
    cpuShare: counted ? cpuSeconds / (cpus * (end - start)) : null,
    peakMemoryMb: memory.length > 0 ? total(memory.map(({ value }) => ({ value: Number(value[1]) }))) / 1024 ** 2 : null,
  };
}

// "before" and "after" hold the query results at the start and at the end of the window;
// "newest" holds the time of the last sample of each metric, or 0 if there is none.
export function serverEvidence({ before, after, newest }, end) {
  const counts = growth(before.count, after.count);
  const requests = total(counts);
  const p99 = quantileLimit(growth(before.buckets, after.buckets), 0.99);
  return {
    requests,
    applicationRequests: total(growth(before.application, after.application)),
    errors: total(counts.filter(({ metric }) => metric.http_response_status_code !== '200')),
    decreased: counts.some(({ value }) => value < 0),
    complete: newest.count >= end && newest.application >= end,
    meanMs: requests > 0 ? 1000 * total(growth(before.sum, after.sum)) / requests : null,
    p99LimitMs: p99 === null ? null : 1000 * p99,
    spans: newest.spans >= end ? total(growth(before.spans, after.spans)) : null,
  };
}

function disagreement(name, count, reported, connections) {
  const difference = Math.abs(count - reported);
  if (difference <= connections + reported * tolerance) return [];
  return [`${name} counted ${count} requests, wrk2 ${reported}`];
}

function plannedSeconds(duration) {
  const match = /^(\d+)([smh]?)$/.exec(duration);
  return match ? Number(match[1]) * milliseconds[match[2] || 's'] / 1000 : 0;
}

// wrk2 also exits with 0 when it is interrupted, so its exit code does not prove a complete warm-up.
// A null exit code means that the run has no warm-up; only publication requires one.
function warmupProblem({ warmup, warmupExitCode, warmupSeconds }) {
  if (warmupExitCode === null) return '';
  if (warmupExitCode !== 0) return 'the warm-up did not complete';
  return warmupSeconds >= 0.99 * plannedSeconds(warmup) ? '' : `the warm-up ended after ${warmupSeconds ?? 'an unknown number of'} s instead of ${warmup}`;
}

// failed: the load itself went wrong. unverified: nothing to compare with.
// disputed: both sides reported, but not the same. verified: both agree.
export function judge(client, server, { url, exitCode, connections, duration, wallSeconds, ...warmup }) {
  if (!client) return { verdict: 'failed', reasons: ['wrk2 wrote no result'] };
  const failures = [
    client.url === url ? '' : `the log belongs to ${client.url ?? 'an unknown address'}`,
    exitCode === 0 ? '' : `wrk2 exited with code ${exitCode}`,
    warmupProblem(warmup),
    client.seconds < 0.99 * plannedSeconds(duration) ? `the load ended after ${client.seconds} s instead of ${duration}` : '',
    client.errors === 0 ? '' : `wrk2 reported ${client.errors} errors`,
    server.errors === 0 ? '' : `the service answered ${server.errors} requests with an error`,
  ].filter(Boolean);
  if (failures.length > 0) return { verdict: 'failed', reasons: failures };
  if (!server.complete) return { verdict: 'unverified', reasons: ['the service sent no metrics after the load ended'] };
  const reasons = [
    ...(server.decreased ? ['a counter decreased, so the service restarted'] : []),
    // wrk2 divides by its own clock. The script's has a resolution of one second.
    ...(Math.abs(wallSeconds - client.seconds) > 2 + client.seconds * tolerance
      ? [`the load took ${wallSeconds} s, wrk2 reports ${client.seconds} s`] : []),
    // The rate is a separate line of the log, and it is the figure that gets published.
    ...(Math.abs(client.requests / client.requestsPerSecond - client.seconds) > client.rounding + client.seconds * tolerance
      ? [`wrk2 reports ${client.requestsPerSecond} requests/s, but ${client.requests} requests in ${client.seconds} s`] : []),
    ...disagreement('the HTTP metric', server.requests, client.requests, connections),
    ...disagreement('the application counter', server.applicationRequests, client.requests, connections),
  ];
  return { verdict: reasons.length > 0 ? 'disputed' : 'verified', reasons };
}

export function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function medianOf(measurements, read) {
  const values = measurements.map(read).filter((value) => Number.isFinite(value));
  return values.length > 0 ? median(values) : null;
}

// The state of the repository when the run started. A later look cannot tell: changes that were
// measured may have been committed or reverted in the meantime.
function sourceProblem(source, commit) {
  if (!source) return 'the run did not record its commit (WRK_SOURCE)';
  if (source.endsWith('-dirty')) return 'the repository had uncommitted changes when the run started';
  return commit && source !== commit ? 'the commit is not the one that the run started with' : '';
}

// Reasons that prevent publication of the whole run, whatever its measurements say.
export function publicationProblems(settings, environment) {
  const stale = Object.entries(environment.containers).filter(([, container]) => !container?.measured).map(([service]) => service);
  return [
    plannedSeconds(settings.warmup) < protocol.warmupSeconds ? `the warm-up is shorter than ${protocol.warmupSeconds} s` : '',
    plannedSeconds(settings.duration) < protocol.durationSeconds ? `the measurement is shorter than ${protocol.durationSeconds} s` : '',
    // An endless run has 0. Without a planned number, a missing iteration could not be noticed.
    settings.iterations >= protocol.iterations ? '' : `fewer than ${protocol.iterations} iterations were planned`,
    environment.commit ? '' : 'the commit is unknown',
    sourceProblem(settings.source, environment.commit),
    environment.uncommittedChanges === false ? '' : 'the repository has uncommitted changes, or its state is unknown',
    stale.length > 0 ? `the measured container is gone or has restarted: ${stale.join(', ')}` : '',
  ].filter(Boolean);
}

// wrk2 opens its connections within the measured time, which cost up to 0.6 s in trials.
function reachedRate(client, targetRate) {
  return client !== null && client.requests >= 0.99 * targetRate * (client.seconds - 1);
}

// Reasons that prevent publication of one service. They depend on the service, so a run can contain both kinds.
function rateProblems(service, targetRate, sustained) {
  const { saturation, fixed, fixedDjango } = protocol.rates;
  const fixedRate = service.startsWith('django-') ? fixedDjango : fixed;
  if (targetRate === saturation) return [];
  if (targetRate !== fixedRate) return [`the target rate is ${targetRate}, but the protocol requires ${saturation} or ${fixedRate} for this service`];
  return sustained ? [] : [`the service did not reach the fixed rate of ${fixedRate} requests per second`];
}

// A bad iteration must not disappear from the record and leave only the good ones.
function missingIterations(group, planned) {
  const recorded = new Set(group.map(({ iteration }) => iteration));
  return Array.from({ length: planned }, (_, index) => index + 1).filter((iteration) => !recorded.has(iteration))
    .map((iteration) => `iteration ${iteration} of ${planned} is not recorded`);
}

// One row for each target. The median needs every iteration: dropping the bad ones would
// let a service pass by failing often enough.
export function summarize(measurements, problems, { rate: targetRate, iterations }) {
  return [...Map.groupBy(measurements, ({ url }) => url)].map(([url, group]) => {
    const rates = group.map(({ client }) => client?.requestsPerSecond ?? 0);
    const rate = median(rates);
    const verdicts = ['failed', 'unverified', 'disputed', 'verified'];
    const verdict = verdicts.find((name) => group.some((measurement) => measurement.verdict === name));
    // Above the capacity of the service, latency only shows how long the backlog has grown (ADR-0008).
    const sustained = group.every(({ client }) => reachedRate(client, targetRate));
    const latency = (name) => (sustained ? medianOf(group, ({ client }) => client?.latencyMs[name] ?? Number.NaN) : null);
    const target = parseTarget(url);
    const targetProblems = [...rateProblems(target.service, targetRate, sustained), ...missingIterations(group, iterations)];
    return {
      ...target,
      iterations: group.length,
      requestsPerSecond: rate,
      spread: rate > 0 ? (Math.max(...rates) - Math.min(...rates)) / rate : null,
      sustained,
      latencyP50Ms: latency('p50'),
      latencyP99Ms: latency('p99'),
      cpuMsPerRequest: medianOf(group, ({ resources }) => resources.cpuMsPerRequest ?? Number.NaN),
      cpuShare: medianOf(group, ({ resources }) => resources.cpuShare ?? Number.NaN),
      peakMemoryMb: medianOf(group, ({ resources }) => resources.peakMemoryMb ?? Number.NaN),
      serverRequestsPerSecond: medianOf(group, ({ client, server }) => server.requests / client?.seconds),
      serverMeanMs: medianOf(group, ({ server }) => server.meanMs ?? Number.NaN),
      serverP99LimitMs: medianOf(group, ({ server }) => server.p99LimitMs ?? Number.NaN),
      spansDelivered: medianOf(group, ({ server }) => server.spans === null ? Number.NaN : server.spans / server.requests),
      verdict,
      problems: targetProblems,
      publishable: problems.length + targetProblems.length === 0 && verdict === 'verified' && group.length >= protocol.iterations,
    };
  });
}
