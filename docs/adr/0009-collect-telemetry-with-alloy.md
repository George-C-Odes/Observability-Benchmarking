---
layout: default
title: "ADR-0009: Collect telemetry with Grafana Alloy only"
permalink: /docs/adr/0009-collect-telemetry-with-alloy
---

# ADR-0009: Collect telemetry with Grafana Alloy only

- Status: Accepted
- Date: 2027-01-02

This record documents a decision that has been in effect since the first implementation of the project.

## Context and Problem Statement

Each service produces logs, metrics, and traces. The benchmark also needs CPU profiles and the CPU time and memory of every container, and the observability stack itself must be monitored. Which components should collect this data and deliver it to Loki, Mimir, Tempo, and Pyroscope?

## Decision Drivers

- Every service must face the same collection path, because the time spent on telemetry is part of the measured work ([ADR-0003](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0003-use-one-telemetry-contract)).
- A service should know one endpoint and no backend, so that a backend can be replaced without changing 25 services.
- The collector shares a host with the services under test, so each additional process competes with them for CPU and memory.
- Loss between the service and the backend must be observable ([ADR-0005](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0005-report-telemetry-loss)).

## Considered Options

- Grafana Alloy as the only collector
- OpenTelemetry Collector with a separate agent for each remaining task
- Direct export from each service to the backends

## Decision Outcome

Chosen option: **Grafana Alloy as the only collector**, because one process with one configuration file covers OTLP ingestion, Prometheus scraping, container logs, process metrics, and eBPF profiling.

Services send OTLP over gRPC to `alloy:4317`. Alloy limits its memory use, normalizes the service name, batches, derives span metrics from traces, and forwards each signal to its backend. It also scrapes the metrics of the stack, reads the logs of Loki, Tempo, and Pyroscope, and measures container processes from the host's process list.

There is one exception: the language-specific profiling agents send profiles directly to Pyroscope. They are disabled by default and are not used for published results.

### Consequences

- Good, because the collection path is defined once, in [`config.alloy`](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/config/alloy/config.alloy), and is the same for every service.
- Good, because Alloy exports counters for the spans that it receives, refuses, and fails to send, which makes loss measurable.
- Bad, because Alloy is a single point of failure: if it restarts during a measurement, telemetry is lost. The verification reports no CPU figures for such a measurement, and the result is `disputed` if the request counts differ by more than the tolerance in [ADR-0006](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0006-verify-results-with-server-side-telemetry), or `unverified` if a counter does not arrive. It does not reject every run in which Alloy restarted.
- Bad, because eBPF profiling and process metrics require access to the host. Alloy runs as root in privileged mode, shares the host's process namespace, and can read the Docker socket.
- Bad, because the version is held below 1.11. The eBPF profiler does not work on WSL 2 from that version on.

### Confirmation

- [`compose-policy.test.mjs`](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/scripts/ci/compose-policy.test.mjs) lists the host access that Alloy has, and the access of the orchestrator to the Docker socket. Any other request for such access fails the check.
- The `telemetry` group of the [integration tests](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/integration-tests/README.md) follows a request of each service to Mimir, Loki, and Tempo.

## Pros and Cons of the Options

### OpenTelemetry Collector with a separate agent for each remaining task

- Good, because the collector is vendor-neutral and has the larger community.
- Good, because only the profiling agent would need privileged access.
- Bad, because several processes with different configuration formats would share the host with the services under test.

### Direct export from each service to the backends

- Good, because it removes a component and a source of loss.
- Bad, because every service would need the addresses of three backends, and batching and naming would depend on each SDK.
- Bad, because container metrics, eBPF profiles, and container logs would still require a collector.
