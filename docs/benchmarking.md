---
layout: default
title: Benchmarking Methodology
permalink: /docs/benchmarking
---
<!-- Generated from `docs/benchmarking.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `docs/benchmarking.md` directly. -->

# Benchmarking Methodology

This page describes how the benchmark is run, what its results mean, and how a published figure can be verified. The reasons behind the method are recorded as [architecture decisions](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/).

## Scope

The benchmark answers one question: **how much throughput does a fully instrumented REST service achieve on two CPUs, depending on its framework, runtime, and threading model?**

It does not predict the performance of an application with databases, remote calls, or substantial business logic, and it does not rank frameworks by overall quality. Startup time and developer experience are not assessed.

## Parity

A comparison is fair only if every service performs the same work. [ADR-0002](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0002-define-benchmark-parity) defines the scope, and an automated contract compares the responses, telemetry, and settings of all 25 services. It cannot prove that a service performs every step, such as the cache read; a review of the code has to confirm that.

| Area             | Equal for every service                                                                                            |
|------------------|--------------------------------------------------------------------------------------------------------------------|
| Request          | `GET /hello/{platform,virtual,reactive}`, one read from a cache with 50,000 entries, a JSON string as the response |
| Traces           | Every request sampled, one server span for each request                                                            |
| Metrics and logs | The same HTTP and application metrics, exported every 15 seconds under the same names                              |
| Batching         | The same queue, batch size, and delay for spans and logs                                                           |
| Resources        | 2 CPUs, 832 MB of memory, the same CPU set and file descriptor limit                                               |
| Connection       | HTTP/1.1 with keep-alive and without TLS, on one Docker network                                                    |

Threading settings differ where a framework's design requires it ([ADR-0004](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0004-document-framework-tuning)). Each difference is listed in the [tuning register](#tuning-register). Telemetry is never reduced to improve a result ([ADR-0003](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0003-use-one-telemetry-contract)).

Two limits apply to the comparison between languages:

- CPython executes one thread at a time in each process. Django is included for reference and uses several processes.
- Go and Python do not share the JVM's heap settings. Their equivalents are listed in the register.

The same endpoint is not available for every framework. Helidon 4 serves requests on virtual threads only, Vert.x and Pekko are reactive only, and Spark, Javalin, and Dropwizard have no reactive HTTP model. "Reactive" refers to a non-blocking pipeline, never to blocking code in a reactive type.

## Procedure

Each endpoint is tested alone, in this order:

1. **Warm-up:** 180 seconds of load with a discarded result, so that the JVM has compiled the relevant code.
2. **Settle:** 30 seconds without load, until the telemetry of the warm-up has arrived.
3. **Measurement:** 180 seconds of load. The start and end times are recorded.
4. **Settle:** 30 seconds without load, until the telemetry of the measurement has arrived.

Three iterations are required. The median and the spread are reported. [ADR-0007](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0007-separate-warm-up-and-measurement) contains the measurements from which these durations were derived.

### Load

The load generator is [wrk2](https://github.com/giltene/wrk2) with 5 threads and 200 connections. It sends requests on a fixed schedule and measures latency from the scheduled time, which avoids [coordinated omission](https://www.youtube.com/watch?v=lJ8ydIuPFeU).

Each endpoint is tested twice, because one test cannot answer both questions ([ADR-0008](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0008-measure-at-a-sustainable-rate)):

| Test       | Target rate                                                  | Answers                                         | Does not answer                                              |
|------------|--------------------------------------------------------------|-------------------------------------------------|--------------------------------------------------------------|
| Saturation | 120,000/s, more than any service can reach                   | Maximum throughput                              | Latency, which mostly consists of waiting time in this state |
| Fixed rate | 3,000/s (Django: 300/s), below the capacity of every service | Latency, CPU time, and memory for the same work | Maximum throughput                                           |

### Running a benchmark

Select the endpoints in `config/benchmark-targets.txt`, commit all other changes, and close other applications. The selection itself does not have to be committed, because each measurement records its endpoint. Then start the services under test. Compose starts the observability stack with them:

```bash
docker compose --project-directory compose --profile=OBS --profile=SERVICES up -d go quarkus-jvm
```

Start only a few services at a time. Under sustained load, Alloy and Tempo together used up to 11 GB, so all 25 services do not fit beside them on a host with 32 GB.

Run the saturation test with the protocol for published results, and verify it when it has finished:

```bash
WRK_SOURCE="$(node scripts/benchmarks/describe-source.mjs)" \
WRK_WARMUP=180s WRK_DURATION=180s WRK_ITERATIONS=3 WRK_EXIT_AFTER_AUTORUN=true \
  docker compose --project-directory compose --profile=RAIN_FIRE up -d --build --force-recreate wrk2
docker logs -f wrk2
node scripts/benchmarks/verify-run.mjs
```

`WRK_SOURCE` records the commit, and whether the repository had uncommitted changes, when the run starts. A run without it cannot be published.

Then repeat these commands with `WRK_RATE=3000` for the fixed-rate test. Remove the Django endpoints from `config/benchmark-targets.txt` for this run, and test them in a run of their own with `WRK_RATE=300`. The verification does not accept a service at the wrong fixed rate, or one that did not reach it.

The defaults in `compose/.env` are shorter and suit a quick check. With the full protocol, all 33 endpoints take about 12 hours for each of the two tests.

## Verification

The output of a load generator is not sufficient evidence for a published figure. `verify-run.mjs` compares each wrk2 log with two counters that the service itself exported to Mimir during the same period: the HTTP server metric and the application counter ([ADR-0006](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0006-verify-results-with-server-side-telemetry)).

| Verdict      | Meaning                                                                                                                        |
|--------------|--------------------------------------------------------------------------------------------------------------------------------|
| `verified`   | Both counters agree with wrk2, and no side reports errors                                                                      |
| `disputed`   | The sources differ by more than the tolerance, or the service restarted                                                        |
| `unverified` | The service's metrics did not arrive                                                                                           |
| `failed`     | wrk2 wrote no result or ended early, the log belongs to another service, the warm-up failed or ended early, or errors occurred |

The tolerance is one request for each connection plus 0.1% of the total. A run that contains the same measurement more than once is rejected as a whole. A figure may be published only if all planned iterations are recorded and verified, the run followed the procedure above, and the repository had no uncommitted changes and was at the same commit when the run started and when it was verified.

The same counters can be inspected in Grafana through `hello_request_count_total`:

![Grafana request count broken down by endpoint]({{ '/images/screenshots/grafana/metrics_by_endpoint.png' | relative_url }}){: width="3423" height="1220" loading="lazy" decoding="async"}

![Grafana request count broken down by service_name]({{ '/images/screenshots/grafana/metrics_by_service_name.png' | relative_url }}){: width="3422" height="1207" loading="lazy" decoding="async"}

![Grafana request count broken down by multiple labels]({{ '/images/screenshots/grafana/metrics_misc_1.png' | relative_url }}){: width="3418" height="1222" loading="lazy" decoding="async"}

## Interpreting results

- **Requests/s:** the median of the measured iterations.
- **Spread:** the range between iterations relative to the median. Investigate a spread above 10%.
- **wrk2 p50 and p99:** the latency from the scheduled time of a request to its response. It is shown only if the service reached the target rate.
- **CPU per request and CPU in use:** the CPU time of the container divided by the number of requests, and its share of the CPU limit. Both include the CPU time of the pauses around the load, which was at most 4.3% in trials of 30 seconds and corresponds to less than 1% for a measurement of 180 seconds. Compare them only between tests at the same rate. In the saturation test, a share well below 100% means that something other than the CPU limited the service.
- **Peak memory:** the highest of the samples taken every 15 seconds during the measurement (proportional set size of all processes in the container).
- **Server mean and p99:** the time recorded by the service's own instrumentation. The p99 is the upper limit of its histogram bucket. Frameworks start this timer at different points, and some include time in a worker queue, so use these values to compare runs of one service, not to rank services.
- **Spans delivered:** the share of requests whose server span reached the collector. Under overload, services discard spans, and a service that discards many of them performs less work. The value refers to the collector, not to the trace storage: in a sustained test at 33,000 requests per second, the collector received 89% of the spans, and Tempo stored about 62% of those. Consider this value whenever two results are close ([ADR-0005](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0005-report-telemetry-loss)).

Differences of a few percent are within normal variation. The sample is too small for statistical claims.

### Known limitations

- The services, the load generator, and the observability stack share one host.
- Docker Desktop with WSL2 adds overhead. All services are affected, but absolute figures differ from those on native Linux.
- CPU frequency and temperature are not controlled.
- `CORES_PRIMARY` and `CORES_SECONDARY` in `compose/.env` can separate the services from supporting containers. On the reference host, both currently contain all performance cores.

## Results (17/05/2026)

> These figures were recorded before the parity contract, the warm-up, and the verification were introduced. They are kept for reference, are not comparable with current builds, and will be replaced by a verified run.

Requests per second are rounded to the closest thousand.

| Framework  | Runtime | Mode       | RPS  | Peak Mem (MB) | Image Size (MB) |
|------------|---------|------------|------|---------------|-----------------|
| Spring     | JVM     | Platform   | 21k  | 552           | 248             |
| Spring     | JVM     | Virtual    | 17k  | 439           | 248             |
| Spring     | JVM     | Reactive   | 14k  | 427           | 278             |
| Spring     | Native  | Platform   | 10k  | 237           | 388             |
| Spring     | Native  | Virtual    | 11k  | 163           | 388             |
| Spring     | Native  | Reactive   | 7k   | 176           | 431             |
| Quarkus    | JVM     | Platform   | 37k  | 540           | 237             |
| Quarkus    | JVM     | Virtual    | 45k  | 540           | 237             |
| Quarkus    | JVM     | Reactive   | 49k  | 540           | 237             |
| Quarkus    | Native  | Platform   | 21k  | 270           | 623             |
| Quarkus    | Native  | Virtual    | 27k  | 270           | 623             |
| Quarkus    | Native  | Reactive   | 22k  | 270           | 623             |
| Micronaut  | JVM     | Platform   | 31k  | 441           | 195             |
| Micronaut  | JVM     | Virtual    | 38k  | 441           | 195             |
| Micronaut  | JVM     | Reactive   | 33k  | 441           | 195             |
| Micronaut  | Native  | Platform   | 17k  | 165           | 343             |
| Micronaut  | Native  | Virtual    | 17k  | 165           | 343             |
| Micronaut  | Native  | Reactive   | 15k  | 165           | 343             |
| Helidon SE | JVM     | Virtual    | 65k  | 430           | 178             |
| Helidon SE | Native  | Virtual    | 37k  | 195           | 258             |
| Helidon MP | JVM     | Virtual    | 15k  | 463           | 196             |
| Helidon MP | Native  | Virtual    | 10k  | 202           | 362             |
| Spark      | JVM     | Platform   | 35k  | 559           | 216             |
| Spark      | JVM     | Virtual    | 25k  | 395           | 216             |
| Javalin    | JVM     | Platform   | 29k  | 754           | 221             |
| Javalin    | JVM     | Virtual    | 26k  | 510           | 221             |
| Dropwizard | JVM     | Platform   | 17k  | 613           | 247             |
| Dropwizard | JVM     | Virtual    | 16k  | 529           | 247             |
| Vert.x     | JVM     | Reactive   | 52k  | 541           | 222             |
| Pekko      | JVM     | Reactive   | 30k  | 693           | 267             |
| Go         | Native  | Goroutines | 24k  | 120           | 37              |
| Django     | CPython | Platform   | 1k   | 161           | 320             |
| Django     | CPython | Reactive   | 0.7k | 200           | 323             |

## Environment

**Host:** Intel i9-14900HX (24 cores, 32 threads), 32 GB DDR5, NVMe SSD, Windows 11 with WSL2 (kernel 6.6.114.1-microsoft-standard-wsl2).

**Java:** Eclipse Temurin 25, G1 with a pause goal of 200 ms and a heap of 64 MB to 704 MB.

**Native:** Oracle GraalVM 25.0.5.0.3, G1, optimization level `-O2`, compiled for the host's processor (`-march=native`).

**Frameworks**:
- Spring Boot: 4.2.1 (3.5.16 also supported)
- Quarkus: 4.0.2.1
- Micronaut: 5.3.4
- Helidon: 4.5.8
- Spark: 3.0.5
- Javalin: 7.3.0
- Dropwizard: 5.0.3
- Vert.x: 5.2.5
- Pekko HTTP: 1.5.0 (Pekko Core 1.7.1)
- Go: 1.27.5 with Fiber v3.8.0
- Python: 3.13.18 (CPython)
- Django: 6.1.4 (Gunicorn 27.0.1)

### Third-party license note (native-image)

This repository is Apache-2.0 licensed.

However, native builds may use Oracle GraalVM container images (for example: `container-registry-frankfurt.oracle.com/graalvm/native-image:25.0.5.0.3-ol9`). If you build or run those images, you are responsible for reviewing and complying with Oracle’s license terms.

## Tuning register

Every service has the same CPU limit, memory limit, and telemetry. Thread counts and similar settings may differ, because each framework needs its own to work well. This table is the only place that lists these differences; a new one needs a row here with its reason. `N` is `CORES_LIMIT` (2).

| Services                              | Setting                                                                        | Reason                                                                                                                                                                              |
|---------------------------------------|--------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Spring Tomcat, platform               | 20 worker threads, minimum and maximum; the number does not change with `N`    | One thread per request; more than `N`, so that a blocked thread does not idle a CPU                                                                                                 |
| Spring, Helidon, and Quarkus, virtual | One virtual thread per request, `N` carrier threads                            | JDK default for the CPU limit                                                                                                                                                       |
| Spring Netty                          | `N` Reactor Netty I/O threads, epoll transport                                 | One event loop per CPU; JVM and native use the same transport                                                                                                                       |
| Quarkus                               | `N` event loops, up to 32 platform worker threads                              | One event loop per CPU: 16 loops served 42% (reactive), 52% (platform), and 44% (virtual) fewer requests                                                                            |
| Micronaut                             | `N` event loops, `N` platform threads                                          | One event loop per CPU                                                                                                                                                              |
| Micronaut JVM                         | Virtual threads run on the event loops (`loom-carrier: true`)                  | Experimental, and needs access to JDK internals; the native image stays at `false`, because it does not start with this setting                                                     |
| Helidon                               | At most 512 concurrent requests, backlog 8192                                  | The load uses fewer connections, so the limit is never reached                                                                                                                      |
| Spark, Javalin, Dropwizard, platform  | Jetty pool of 4 to 32 threads                                                  | One thread per request, the same pool for all three                                                                                                                                 |
| Spark, virtual                        | Jetty pool of 2 to 8 threads                                                   | Jetty only accepts and dispatches; virtual threads run the handler                                                                                                                  |
| Javalin, Dropwizard, virtual          | The thread pool that the framework creates for virtual threads                 | The pool settings apply only to platform threads                                                                                                                                    |
| Vert.x                                | `N` event loops                                                                | One event loop per CPU: 16 loops served 29% fewer requests                                                                                                                          |
| Pekko                                 | Fork-join dispatcher with 2 to 8 threads (2 per CPU)                           | Actors share these threads; a blocked one does not idle a CPU                                                                                                                       |
| Go                                    | `GOMAXPROCS` = `N`, `GOGC=200`                                                 | Go has no maximum pause setting; a higher `GOGC` trades memory for fewer collections, as the heap limit does for the JVM                                                            |
| Django, platform                      | 3 `gthread` workers with 8 threads each                                        | The interpreter lock allows one running thread per process, so throughput needs processes                                                                                           |
| Django, reactive                      | `N` Uvicorn workers                                                            | One event loop per CPU                                                                                                                                                              |
| All JVM services                      | G1, 200 ms pause goal, heap from `HEAP_MIN` to `HEAP_MAX`, 32 MB direct memory | Same options for every framework                                                                                                                                                    |
| All native services                   | G1 (Oracle GraalVM), same pause goal and heap limits                           | Same as the JVM services                                                                                                                                                            |
| Quarkus native                        | Also built with `--link-at-build-time=ALL` and `--future-defaults=all`         | Quarkus works with both. Spring Tomcat does not start with them (a reflective call in Tomcat is not registered), and Micronaut is no faster with them (13,732 against 13,836 req/s) |
| Cache                                 | Caffeine for Java, `theine` for Go, a `dict` for Django                        | The closest bounded cache of each language; Python has no equivalent in its standard library, and the benchmark reads one key                                                       |

## Artifacts

Every published run is stored with its logs, settings, environment, and verdicts. The [results guide](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/results/README.md) describes the files.

## References

- [How NOT to Measure Latency](https://www.youtube.com/watch?v=lJ8ydIuPFeU), Gil Tene
- [wrk2](https://github.com/giltene/wrk2)
- [Systems Performance](https://www.brendangregg.com/systems-performance-2nd-edition-book.html), Brendan Gregg
- [OpenTelemetry semantic conventions for HTTP](https://opentelemetry.io/docs/specs/semconv/http/)
