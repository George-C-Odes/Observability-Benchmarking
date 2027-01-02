---
layout: default
title: Tools and Technologies
permalink: /docs/tools-technologies
---
<!-- Generated from `docs/tools-technologies.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `docs/tools-technologies.md` directly. -->

# Tools and Technologies

This page states what each technology does in the project, and the version in use. The [architecture page](https://george-c-odes.github.io/Observability-Benchmarking/docs/architecture) describes how the parts work together, and the [tuning register](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#tuning-register) lists the settings of each framework.

## Services

Each service implements the same task. The frameworks were chosen to cover different server architectures and threading models, not to recommend one.

| Framework                                             | HTTP server                                          | Threading models            | Telemetry                                                    |
|-------------------------------------------------------|------------------------------------------------------|-----------------------------|--------------------------------------------------------------|
| [Spring Boot](https://spring.io/projects/spring-boot) | Tomcat (platform, virtual), Reactor Netty (reactive) | Platform, virtual, reactive | Java agent on the JVM, Spring Boot starter as a native image |
| [Quarkus](https://quarkus.io/)                        | Vert.x on Netty                                      | Platform, virtual, reactive | Quarkus extension                                            |
| [Micronaut](https://micronaut.io/)                    | Netty                                                | Platform, virtual, reactive | Micronaut tracing with the OpenTelemetry SDK                 |
| [Helidon SE](https://helidon.io/)                     | Helidon WebServer                                    | Virtual                     | Helidon tracing with the OpenTelemetry SDK                   |
| [Helidon MP](https://helidon.io/)                     | Helidon WebServer with CDI and JAX-RS                | Virtual                     | MicroProfile Telemetry                                       |
| [Spark](https://sparkjava.com/) (Zoomba fork)         | Jetty                                                | Platform, virtual           | Java agent                                                   |
| [Javalin](https://javalin.io/)                        | Jetty                                                | Platform, virtual           | Java agent                                                   |
| [Dropwizard](https://www.dropwizard.io/)              | Jetty with Jersey                                    | Platform, virtual           | Java agent                                                   |
| [Vert.x](https://vertx.io/)                           | Netty                                                | Reactive                    | Java agent                                                   |
| [Pekko HTTP](https://pekko.apache.org/)               | Pekko Streams                                        | Reactive                    | Java agent                                                   |
| [Fiber](https://gofiber.io/) (Go)                     | fasthttp                                             | Goroutines                  | OpenTelemetry SDK                                            |
| [Django](https://www.djangoproject.com/)              | Gunicorn, with Uvicorn workers for ASGI              | Platform, reactive          | OpenTelemetry SDK                                            |

Some combinations do not exist:

- Helidon 4 serves every request on a virtual thread, so it has no platform or reactive variant.
- Spark, Javalin, and Dropwizard have no reactive HTTP model.
- Native images are built for Spring, Quarkus, Micronaut, and Helidon only.

### Notes on individual services

- **Pekko HTTP** replaced an earlier implementation with the Play Framework, which was much slower in trial measurements. Those measurements are not published, because they predate the [verification of results](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0006-verify-results-with-server-side-telemetry).
- **Go** was about 1.8 times faster with tracing switched off in a short test. Only results with the same telemetry as the other services are listed.
- **Django** is included for reference. CPython executes one thread at a time in each process, so its figures are not comparable with those of the other runtimes.

### Cache

Every request reads one value from a local cache with 50,000 entries. Java services use [Caffeine](https://github.com/ben-manes/caffeine) and the Go service uses [theine](https://github.com/Yiling-J/theine-go). The Django services use a `dict`, with [cachetools](https://github.com/tkem/cachetools) as an alternative.

## Observability stack

| Component                                               | Role      | Notes                                                                                                                                                                                                                 |
|---------------------------------------------------------|-----------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| [Alloy](https://grafana.com/docs/alloy/latest/)         | Collector | The only recipient of logs, metrics, and traces ([ADR-0009](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0009-collect-telemetry-with-alloy)). Held below version 1.11 because of eBPF on WSL 2 |
| [Loki](https://grafana.com/docs/loki/latest/)           | Logs      | Logs carry the trace ID, which links them to Tempo                                                                                                                                                                    |
| [Mimir](https://grafana.com/docs/mimir/latest/)         | Metrics   | Compatible with Prometheus. Also the source of evidence for results                                                                                                                                                   |
| [Tempo](https://grafana.com/docs/tempo/latest/)         | Traces    | See [trace storage](#trace-storage)                                                                                                                                                                                   |
| [Pyroscope](https://grafana.com/docs/pyroscope/latest/) | Profiles  | Receives eBPF profiles of the services and most other containers                                                                                                                                                      |
| [Grafana](https://grafana.com/docs/grafana/latest/)     | Queries   | Provisions data sources and links between signals, but no dashboards                                                                                                                                                  |

### Useful queries

Requests per second by service, in Mimir:

```promql
sum by (service_name) (rate(http_server_request_duration_seconds_count[1m]))
```

99th percentile of the server-side duration, in Mimir:

```promql
histogram_quantile(0.99, sum by (service_name, le) (rate(http_server_request_duration_seconds_bucket[1m])))
```

Traces of one service that took more than 100 ms, in Tempo:

```traceql
{ resource.service.name = "quarkus-jvm" && duration > 100ms }
```

Logs of one service, in Loki:

```logql
{service_name="quarkus-jvm"}
```

JVM metrics such as memory and garbage collection are disabled by default, so that JVM services do not perform additional work. `METRIC_OTEL_RUNTIME` and `METRIC_MM_JVM` in `compose/.env` enable them.

### Profiling

| Method                          | Scope                                                                            | Default                     |
|---------------------------------|----------------------------------------------------------------------------------|-----------------------------|
| eBPF profiler in Alloy          | Services and most other containers                                               | Enabled                     |
| Scraping of profiling endpoints | The observability stack                                                          | Enabled                     |
| Language agent (Pyroscope)      | Spring, Spark, Javalin, Dropwizard, Vert.x, and Pekko on the JVM, Go, and Django | Disabled, `PROFILING_AGENT` |

Only the language agents can link a profile to a span. This link is not reliable for every request.

### Trace storage

The Compose stack runs Tempo 3.1.2 in monolithic mode with local storage; Kafka is not required.
TraceQL metrics use the live-store and backend blocks, so the removed `local-blocks`
metrics-generator processor is not needed. Alloy continues to generate span metrics.

Tempo persists its WAL, blocks, and scheduler state in the Compose `tempo-data` named
volume mounted at `/var/tempo`. This keeps write-heavy storage on Docker's Linux
filesystem instead of a Windows bind mount. `data/tempo` is no longer used. The
volume survives container recreation; `docker compose down -v` deletes it along
with other project volumes.

For benchmark ingestion, the configuration retains the 200 MB/s allowance and
400 MB burst, removes the 10,000-live-trace count cap, and uses a bounded 512 MiB
live-trace payload buffer. This buffer is not a process memory limit. Eligible
traces drain to the WAL every second; blocks complete with four workers and a
50 MiB block threshold. `GOMEMLIMIT` defaults to a soft 4 GiB Go memory target;
override it with `TEMPO_GOMEMLIMIT` when changing the Docker VM memory budget.
Neither this target nor the payload buffer is a hard process memory limit.
Retention remains seven
days. Recent blocks remain queryable in the live-store for 20 minutes, covering
the 15-minute backend query boundary. Search and TraceQL metrics exclude the newest
30 seconds by default; trace-by-ID lookup can still retrieve recent ingested data.

These settings are a starting point, not a throughput guarantee. Keep the same
Tempo configuration and sampling across compared targets. Before accepting a run,
check `tempo_discarded_spans_total`,
`tempo_live_store_back_pressure_seconds_total`,
`tempo_live_store_complete_queue_length`, and Alloy's
`otelcol_exporter_queue_size`, `otelcol_exporter_send_failed_spans_total`, and
`otelcol_exporter_enqueue_failed_spans_total` (filter the Alloy metrics to its
Tempo exporter). Rising backpressure or a sustained queue means telemetry is
constraining the run. Avoid broad historical searches during measured load and
check Tempo CPU, memory, and disk capacity when increasing offered trace volume.

## Load generation

[wrk2](https://github.com/giltene/wrk2) sends requests on a fixed schedule and measures latency from the time at which a request should have been sent. A closed-loop generator, such as the original wrk, waits for a response before it sends the next request on a connection. It therefore sends fewer requests while a service is slow, and its latency figures omit the waiting time (coordinated omission).

The [wrk2 guide](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/utils/wrk2/README.md) describes the image and its settings, and the [method](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#load) the load that is used.

## Container images

- JVM services run on `gcr.io/distroless/base-debian13:nonroot` with a custom Java runtime that `jlink` creates from Eclipse Temurin.
- Native images are built with Oracle GraalVM and run on a distroless Debian image. Oracle GraalVM is used because it offers the G1 collector for native images, so that native and JVM services use the same one. It has its own license terms.
- The Go service runs on a distroless static image, and the Django services on `python:slim`.

## Quality tools

The [code quality guide](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/docs/LINTING_AND_CODE_QUALITY.md) describes linters and static analysis, the [testing guide](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/docs/TESTING.md) the tests and coverage thresholds, and the [security guide](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/docs/SECURITY.md) the security scans. Recent reports are [published](https://george-c-odes.github.io/Observability-Benchmarking/quality/).

## Versions

Framework and runtime versions are defined in `compose/.env`, and a script copies them to the build files. Renovate proposes updates.

| Layer         | Category           | Technology                 | Version                  | Role                                               |
|---------------|--------------------|----------------------------|--------------------------|----------------------------------------------------|
| Runtime       | Runtime            | Java (Eclipse Temurin)     | 25                       | Runtime of the JVM services                        |
| Runtime       | Runtime            | Oracle GraalVM             | 25.0.5.0.3               | Build of the native images (Oracle GraalVM)        |
| Runtime       | Runtime            | Go                         | 1.27.5                   | Runtime and compiler of the Go service             |
| Runtime       | Runtime            | Python (CPython)           | 3.13.18                  | Runtime of the Django services                     |
| Runtime       | Server             | Gunicorn                   | 27.0.1                   | Process manager of the Django services             |
| Runtime       | Runtime            | Node.js                    | 26.15.1                  | Runtime of the dashboard and of repository scripts |
| Service       | Framework          | Spring Boot                | 4.2.1                    | Services on Tomcat and Netty                       |
| Service       | Framework          | Quarkus                    | 4.0.2.1                  | Services and the orchestrator                      |
| Service       | Framework          | Micronaut                  | 5.3.4                    | Services on Netty                                  |
| Service       | Framework          | Helidon SE                 | 4.5.8                    | Services with programmatic routing                 |
| Service       | Framework          | Helidon MP                 | 4.5.8                    | Services with CDI and JAX-RS                       |
| Service       | Framework          | Spark (Zoomba fork)        | 3.0.5                    | Services on Jetty                                  |
| Service       | Framework          | Javalin                    | 7.3.0                    | Services on Jetty                                  |
| Service       | Framework          | Dropwizard                 | 5.0.3                    | Services on Jetty with Jersey                      |
| Service       | Framework          | Vert.x                     | 5.2.5                    | Service on event loops                             |
| Service       | Framework          | Pekko HTTP                 | 1.5.0 (Pekko Core 1.7.1) | Service on the actor system                        |
| Service       | Framework          | Django                     | 6.1.4                    | Services with WSGI and ASGI                        |
| Dashboard     | Framework          | Next.js                    | 16.5.3                   | Dashboard framework                                |
| Dashboard     | Library            | React                      | 19.3.1                   | User interface library                             |
| Dashboard     | Language           | TypeScript                 | 7.1.2                    | Language and type checker                          |
| Dashboard     | UI Library         | Material UI (MUI)          | 9.6.0                    | Component library                                  |
| Observability | Visualization      | Grafana                    | 13.4.1                   | Queries and correlation                            |
| Observability | Logs               | Loki                       | 3.7.11                   | Log storage                                        |
| Observability | Tracing            | Tempo                      | 3.1.2                    | Trace storage                                      |
| Observability | Metrics            | Mimir                      | 3.2.8                    | Metric storage                                     |
| Observability | Profiling          | Pyroscope                  | 2.5.1                    | Profile storage                                    |
| Observability | Collection         | Grafana Alloy              | 1.10.2                   | Collector                                          |
| Telemetry     | Instrumentation    | OpenTelemetry SDK          | 1.68.0                   | Telemetry of services without the Java agent       |
| Telemetry     | Instrumentation    | OpenTelemetry Distribution | 2.34.0                   | Java agent and instrumentation libraries           |
| Service       | Cache              | Caffeine                   | 3.3.1                    | Cache of the Java services                         |
| Service       | Cache              | cachetools                 | 8.0.5                    | Alternative cache of the Django services           |
| Platform      | Container Runtime  | Docker Engine              | 24+                      | Container runtime                                  |
| Platform      | Orchestration      | Docker Compose             | v2                       | Definition of the environment                      |
| Platform      | Tooling            | Docker CLI                 | 29.10.2                  | Client inside the orchestrator image               |
| Build         | Build Tool         | Maven                      | 3.10.3                   | Java build                                         |
| Build         | Package Manager    | npm                        | 12.2.3                   | Dashboard dependencies                             |
| Quality       | Linter / Formatter | Ruff                       | 0.17.8                   | Python linter and formatter                        |
| Quality       | Linter             | Oxlint                     | 1.100.0                  | Dashboard linter                                   |
| Quality       | Formatter          | Oxfmt                      | 0.85.0                   | Dashboard formatter                                |
| Testing       | Unit / Integration | JUnit                      | 6.1.3                    | Java tests                                         |
| Testing       | Frontend Testing   | Vitest                     | 5.1.2                    | Dashboard tests                                    |
