---
layout: default
title: System Architecture
permalink: /docs/architecture
---
<!-- Generated from `docs/architecture.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `docs/architecture.md` directly. -->

# System Architecture

This page describes the parts of the system, how data moves between them, and which trust they require. The reasons for the main choices are recorded as [architecture decisions](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/).

## Context

The system measures the throughput, latency, and resource use of REST services that are fully instrumented, and it provides the evidence for each figure. It runs on one host with Docker and has one kind of user: a developer who starts services, runs benchmarks, and examines the telemetry.

It has two external dependencies at build time, container registries and package repositories. At run time, the services call nothing outside the host. Grafana downloads a plug-in when its container is created, and Alloy, Loki, Mimir, and Pyroscope report anonymous usage statistics to Grafana Labs, which is their default.

## System view

![System view: the dashboard sends commands to the orchestrator, which controls Docker. wrk2 sends requests to the service under test, which sends telemetry to Alloy. Alloy forwards it to Loki, Mimir, Tempo, and Pyroscope, which Grafana reads. The verification script compares wrk2 logs with the metrics in Mimir.]({{ '/images/system-view.svg' | relative_url }}){: width="1120" height="560" loading="lazy" decoding="async"}

Dashed lines show the evidence for a published result: two sources that do not depend on each other.

## Components

| Component                     | Responsibility                                                                         | Source                                                                                                           |
|-------------------------------|----------------------------------------------------------------------------------------|------------------------------------------------------------------------------------------------------------------|
| Services                      | 25 implementations of the same task with 33 endpoints                                  | [`services`](https://github.com/George-C-Odes/Observability-Benchmarking/tree/main/services)                     |
| wrk2                          | Sends requests at a fixed rate and records latency                                     | [`utils/wrk2`](https://github.com/George-C-Odes/Observability-Benchmarking/tree/main/utils/wrk2)                 |
| Alloy                         | Receives, limits, batches, and forwards all telemetry; profiles and measures processes | [`config/alloy`](https://github.com/George-C-Odes/Observability-Benchmarking/tree/main/config/alloy)             |
| Loki, Mimir, Tempo, Pyroscope | Store logs, metrics, traces, and profiles                                              | [`compose/obs.yml`](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/compose/obs.yml)       |
| Grafana                       | Queries the four stores and links their data                                           | [`config/grafana`](https://github.com/George-C-Odes/Observability-Benchmarking/tree/main/config/grafana)         |
| Orchestrator                  | Validates and runs Docker commands, streams their output, aggregates health            | [`utils/orchestrator`](https://github.com/George-C-Odes/Observability-Benchmarking/tree/main/utils/orchestrator) |
| Dashboard                     | User interface for the orchestrator                                                    | [`utils/nextjs-dash`](https://github.com/George-C-Odes/Observability-Benchmarking/tree/main/utils/nextjs-dash)   |
| Verification                  | Compares wrk2 results with server-side metrics                                         | [`scripts/benchmarks`](https://github.com/George-C-Odes/Observability-Benchmarking/tree/main/scripts/benchmarks) |

The dashboard and the orchestrator are optional. Every task can also be done with Docker Compose in a terminal. The [control plane](https://george-c-odes.github.io/Observability-Benchmarking/docs/control-plane) page describes both.

### Services under test

A service reads one value from a local cache and returns it as JSON. The task is deliberately small, so that the cost of the framework, the runtime, and the telemetry is visible. [Parity](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#parity) defines what must be equal between services.

| Framework         | Version     | Runtime     | Threading models            |
|-------------------|-------------|-------------|-----------------------------|
| Spring Boot       | 4.2.1       | JVM, native | Platform, virtual, reactive |
| Quarkus           | 4.0.2.1     | JVM, native | Platform, virtual, reactive |
| Micronaut         | 5.3.4       | JVM, native | Platform, virtual, reactive |
| Helidon SE and MP | 4.5.8       | JVM, native | Virtual                     |
| Spark             | 3.0.5       | JVM         | Platform, virtual           |
| Javalin           | 7.3.0       | JVM         | Platform, virtual           |
| Dropwizard        | 5.0.3       | JVM         | Platform, virtual           |
| Vert.x            | 5.2.5       | JVM         | Reactive                    |
| Pekko HTTP        | 1.5.0       | JVM         | Reactive                    |
| Fiber (Go)        | 1.27.5 (Go) | Native      | Goroutines                  |
| Django            | 6.1.4       | CPython     | Platform, reactive          |

## Data flow

### Telemetry

1. A request creates one server span and increments two counters, the HTTP server metric and `hello.request.count`. Log records are written only for requests with `log=true`.
2. The service exports each signal to Alloy in batches, as OTLP over gRPC. Metrics follow every 15 seconds.
3. Alloy applies a memory limit, adds the label `service_name`, batches again, and derives span metrics with exemplars from the traces.
4. Logs go to Loki, metrics to Mimir, and traces to Tempo.

The instrumentation mechanism depends on the framework: the OpenTelemetry Java agent, an OpenTelemetry SDK, or an extension of the framework. The resulting telemetry must be the same ([ADR-0003](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0003-use-one-telemetry-contract)).

Alloy also collects three kinds of data that the services do not send:

- **CPU profiles** of the services and most other containers, sampled with eBPF at 97 Hz and sent to Pyroscope.
- **CPU time and memory** of each container, read from the host's process list. This is the same measurement for every language.
- **Metrics and logs of the observability stack** itself.

Language-specific profiling agents can send more detailed profiles directly to Pyroscope. They are disabled by default (`PROFILING_AGENT`), because they add work that differs between languages.

Grafana connects the signals: from a log record to its trace, from a trace to logs, metrics, and profiles, and from a metric to an example trace. The repository provisions the data sources and these links, but no dashboards.

### Benchmark

`benchmark.sh` in the wrk2 container tests the selected endpoints one after the other and writes the output of wrk2 together with the start and end times. Afterwards, `verify-run.mjs` queries Mimir for the same period and decides whether the two sources agree ([ADR-0006](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0006-verify-results-with-server-side-telemetry)).

### Control

The dashboard sends a command to the orchestrator. The orchestrator validates it, runs it as a job, and streams the output as server-sent events. Only one job runs at a time ([ADR-0010](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0010-restrict-orchestrator-commands)).

## Deployment

All containers run on one host and share a Docker network ([ADR-0011](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0011-run-on-one-host-with-compose)). Compose profiles select what is started:

| Profile     | Containers                                    |
|-------------|-----------------------------------------------|
| `OBS`       | Alloy, Grafana, Loki, Mimir, Tempo, Pyroscope |
| `SERVICES`  | The services under test                       |
| `CONTROL`   | Dashboard and orchestrator                    |
| `RAIN_FIRE` | wrk2                                          |

[`compose/.env`](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/compose/.env) contains the settings that apply to all services, for example limits, heap size, telemetry switches, and the load.

### Resources

Each service has a limit of 2 CPUs and 832 MB. JVM and native services use a heap of 64 MB to 704 MB. The observability components have no CPU or memory limit in Compose. Alloy refuses telemetry above 4 GB, and Tempo has a target of 4 GB that it can exceed.

### Storage

| Data              | Location                                         | Lifetime                       |
|-------------------|--------------------------------------------------|--------------------------------|
| Traces            | Docker volume `tempo-data`                       | 7 days                         |
| Logs              | `data/loki` in the repository directory          | No automatic deletion          |
| Metrics           | Inside the Mimir container                       | Until the container is removed |
| Profiles          | Inside the Pyroscope container                   | Until the container is removed |
| Benchmark results | `results/benchmarks` in the repository directory | Until deleted                  |

Because metrics are lost with their container, a run must be verified before Mimir is recreated. The verification stores the values that it used beside the results.

## Trust boundaries

The system is designed for a development host that is used by one person.

| Boundary                                    | Protection                                                                            | Limit                                                                                                           |
|---------------------------------------------|---------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------|
| Browser to dashboard                        | Loopback port, host name check, origin check for changes                              | There is no login. The dashboard adds the orchestrator's token itself, so whoever reaches it can control Docker |
| Dashboard and other clients to orchestrator | Loopback port, host name check, bearer token for changes and for reading the settings | The token has a default value, and other reads need none                                                        |
| Orchestrator to Docker                      | Command allowlist, no shell, non-root user without capabilities                       | Access to the Docker socket is equivalent to control of the host                                                |
| Alloy to host                               | Read-only socket mount, approved in a policy test                                     | Runs as root in privileged mode, which eBPF profiling requires                                                  |
| Network to observability stack and services | None                                                                                  | Their ports are published on all interfaces, with Grafana's credentials in the Compose file                     |

Use a host firewall on a shared network. The [security page](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/docs/SECURITY.md) describes the controls in more detail.

## Limits of the design

- The load generator, the collector, and the stores share the host with the service under test and compete with it for resources.
- Alloy is a single point of failure for telemetry. A restart during a measurement can lose telemetry, and the measurement should be repeated.
- Under overload, services and Tempo discard spans. The share of spans that reached the collector is reported with each result ([ADR-0005](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0005-report-telemetry-loss)).
- There is no high availability, no scheduler, and no horizontal scaling. The design does not show how these services would behave in such an environment.

## Decisions

| Question                                      | Record                                                                                                                         |
|-----------------------------------------------|--------------------------------------------------------------------------------------------------------------------------------|
| What must be equal for a fair comparison?     | [ADR-0002](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0002-define-benchmark-parity)                   |
| How much telemetry does each service produce? | [ADR-0003](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0003-use-one-telemetry-contract)                |
| What evidence does a published figure need?   | [ADR-0006](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0006-verify-results-with-server-side-telemetry) |
| Why is Alloy the only collector?              | [ADR-0009](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0009-collect-telemetry-with-alloy)              |
| Why may the orchestrator run commands?        | [ADR-0010](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0010-restrict-orchestrator-commands)            |
| Why one host and not Kubernetes?              | [ADR-0011](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0011-run-on-one-host-with-compose)              |
