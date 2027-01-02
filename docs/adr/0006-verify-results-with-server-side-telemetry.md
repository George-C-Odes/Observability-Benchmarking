---
layout: default
title: "ADR-0006: Verify load-generator results with server-side telemetry"
permalink: /docs/adr/0006-verify-results-with-server-side-telemetry
---

# ADR-0006: Verify load-generator results with server-side telemetry

- Status: Accepted
- Date: 2027-01-01

## Context and Problem Statement

Throughput was published from wrk2 output alone. That output is one program's account of its own work: it cannot show that the requests reached the intended service, that a restart did not interrupt the test, or that a file belongs to the configuration it is attributed to. How can a published figure be supported by independent evidence?

## Decision Drivers

- A published figure needs two sources that do not depend on each other.
- The check must be repeatable after the run, from recorded data.
- A problem in the observability stack must not stop a benchmark.

## Considered Options

- Compare each wrk2 result with the metrics that the service exported to Mimir
- Trust wrk2 and inspect dashboards manually
- Publish server-side metrics only

## Decision Outcome

Chosen option: **compare each wrk2 result with the metrics that the service exported to Mimir**. `benchmark.sh` records when each measurement started and ended, and when the pause after it was over (`settled`), by which time the remaining telemetry has arrived. `verify-run.mjs` reads the counters at `start` and at `settled`, and compares their growth with the number of requests in the wrk2 log.

Two counters are used, because different code maintains them: the HTTP server metric comes from the instrumentation, the application counter from the handler.

| Verdict | Meaning |
|---------|---------|
| `verified` | Both counters agree with wrk2, and neither side reports errors |
| `disputed` | The sources differ by more than the tolerance, or the service restarted |
| `unverified` | One of the two counters did not arrive, so there is nothing to compare |
| `failed` | wrk2 wrote no result, ended early, or reported errors; the log belongs to another service; the warm-up failed or ended early; or the service returned errors |

A run that contains the same measurement more than once is rejected as a whole. A result without all planned iterations is not publishable, so that a disputed one cannot be left out.

The tolerance is one request for each connection, because wrk2 stops with requests in flight, plus 0.1% of the total. In six trial measurements between 0.5 and 6 million requests, the counters exceeded wrk2 by 67 to 195 requests with 200 connections, at most 0.03%.

Only a `verified` result may be published, and the run must also follow the protocol in [ADR-0007](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0007-separate-warm-up-and-measurement).

### Consequences

- Good, because an edited, truncated, or misattributed log is detected.
- Good, because the same queries provide server-side latency and the share of delivered spans.
- Neutral, because the check runs separately after the benchmark and can be repeated while Mimir retains the data.
- Bad, because a benchmark without the observability stack cannot be published.
- Bad, because both sources share one host. The comparison confirms the number of requests, not that the host had spare capacity.

### Confirmation

The tests in `scripts/benchmarks` cover each verdict. The [benchmark parity rules](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/.apm/instructions/benchmark-services.instructions.md) require a verified run for every published figure.

## Pros and Cons of the Options

### Trust wrk2 and inspect dashboards manually

- Good, because it needs no implementation.
- Bad, because a manual inspection leaves no record and is easily omitted.

### Publish server-side metrics only

- Good, because the service is the authority on the requests that it handled.
- Bad, because a service cannot measure queuing before a request reaches it, which wrk2 includes in its latency.
