---
layout: default
title: "ADR-0005: Report telemetry loss instead of hiding it"
permalink: /docs/adr/0005-report-telemetry-loss
---

# ADR-0005: Report telemetry loss instead of hiding it

- Status: Accepted
- Date: 2027-01-01

## Context and Problem Statement

Under saturation, a service can create spans faster than its exporter sends them. The OpenTelemetry SDK then discards spans. In a saturation test, the share of delivered spans ranged from 23% to about 100%, and faster services tended to lose more. A service that discards spans does less work, which makes its throughput look better. How should results treat this?

## Decision Drivers

- Readers must be able to recognize a result that was obtained with incomplete telemetry.
- Services should behave as they would in production with the same settings.

## Considered Options

- Keep equal export settings and report the share of delivered spans
- Increase queues until no service loses spans
- Reduce sampling until no service loses spans

## Decision Outcome

Chosen option: **keep equal export settings and report the share of delivered spans** next to each throughput figure, because discarding telemetry under overload is real behavior that a reader should know about.

### Consequences

- Good, because the trade-off between throughput and complete telemetry becomes a result of its own.
- Bad, because two throughput figures with different delivery rates are not directly comparable. [ADR-0008](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0008-measure-at-a-sustainable-rate) proposes an additional measurement that avoids this.

### Confirmation

`scripts/benchmarks/verify-run.mjs` divides the server spans that arrived in Alloy by the requests that the service counted, and includes the share in each run summary.

The share ends at the collector. Tempo cannot store spans at the rate that the fastest services produce them; Alloy then discards the excess instead of buffering it without a limit, and counts it in `otelcol_exporter_enqueue_failed_spans_total`. This happens after the service has sent the span, so it does not affect the service's result.

## Pros and Cons of the Options

### Increase queues until no service loses spans

- Good, because every service would do the same amount of work.
- Bad, because the required memory differs between services and would compete with the heap within the same limit. Overload would only be postponed.

### Reduce sampling until no service loses spans

- Good, because it resembles common production settings.
- Bad, because it reduces the cost that the project intends to measure.
