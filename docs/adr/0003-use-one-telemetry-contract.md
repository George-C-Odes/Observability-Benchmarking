---
layout: default
title: "ADR-0003: Use one telemetry contract for every service"
permalink: /docs/adr/0003-use-one-telemetry-contract
---

# ADR-0003: Use one telemetry contract for every service

- Status: Accepted
- Date: 2027-01-01

## Context and Problem Statement

Telemetry is a large part of the work in a service whose handler only reads a cache. In a short test, the Go service was about 1.8 times faster with tracing switched off. Which telemetry must each service produce, so that its cost is the same for all of them?

## Decision Drivers

- The amount of telemetry for each request must be equal.
- Shared dashboards and automated checks need one set of names.
- The contract must be achievable with each framework's supported instrumentation.

## Considered Options

- One explicit contract for all services
- The default output of each framework's instrumentation
- No telemetry during measurements

## Decision Outcome

Chosen option: **one explicit contract for all services**, because the cost of observability is part of what the project measures.

- **Traces:** every root request is sampled, a parent's decision is honored, and each request creates exactly one server span.
- **Metrics:** `http.server.request.duration` and the application counter `hello.request.count`. Additional HTTP metrics are disabled by default.
- **Names:** the current stable [OpenTelemetry HTTP semantic conventions](https://opentelemetry.io/docs/specs/semconv/http/).
- **Batching:** a queue of 2,048 and batches of 512, with a delay of 5 seconds for spans and 1 second for logs. These are the SDK defaults, set explicitly so that an upgrade cannot change them.

### Consequences

- Good, because no framework gains throughput from being configured to report less. Under overload, services can still discard different shares of their spans; [ADR-0005](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0005-report-telemetry-loss) covers this.
- Good, because the same queries work for each service.
- Bad, because tracing every request is unusual in production. Absolute figures are therefore lower than those of an uninstrumented service and should not be compared with other benchmarks.

### Confirmation

The `parity` group checks the number of spans for each request, the handling of a parent that is not sampled, metric and attribute names, and the batching settings.

## Pros and Cons of the Options

### The default output of each framework's instrumentation

- Good, because it needs no configuration.
- Bad, because defaults differ and change. A Quarkus upgrade reduced its sampling rate from 100% to 10%.

### No telemetry during measurements

- Good, because it isolates the framework.
- Bad, because it removes the subject of the project, and the independent evidence that [ADR-0006](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0006-verify-results-with-server-side-telemetry) requires.
