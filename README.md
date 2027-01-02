<!-- Generated from `README.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `README.md` directly. -->

# Observability Benchmarking

[![License](https://img.shields.io/badge/License-Apache%202.0-6E7781.svg)](LICENSE)
[![Java](https://img.shields.io/badge/Java-25-ED8B00.svg)](https://www.oracle.com/java/)
[![CodeQL](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/codeql.yml/badge.svg)](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/codeql.yml)
[![SonarQube Cloud](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/sonar.yml/badge.svg)](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/sonar.yml)
[![codecov](https://codecov.io/github/George-C-Odes/Observability-Benchmarking/graph/badge.svg?token=RY6UM4T2BW)](https://codecov.io/github/George-C-Odes/Observability-Benchmarking)

How much throughput does a REST service achieve when every request is traced, measured, and logged by current observability tooling? This project compares 25 services in Java, Go, and Python under equal conditions, and checks each result against the telemetry of the service itself.

**[Documentation](https://george-c-odes.github.io/Observability-Benchmarking/)** · **[Architecture](https://george-c-odes.github.io/Observability-Benchmarking/docs/architecture)** · **[Method](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking)** · **[Decision records](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/)** · **[Quality reports](https://george-c-odes.github.io/Observability-Benchmarking/quality/)**

## Purpose

A benchmark of uninstrumented services does not show what observability costs. Tracing, metrics, and their export can take a large share of the CPU time of a small request: in a short test, the Go service in this repository was about 1.8 times faster with tracing switched off.

The project therefore answers a narrower question: **which throughput and latency does a fully instrumented service reach on two CPUs, depending on its framework, runtime, and threading model?**

It covers ten Java frameworks or framework variants on the JVM, five of them also as native images, and one framework each for Go and Python. Together they have 33 endpoints with platform threads, virtual threads, reactive pipelines, or goroutines.

It does not predict the performance of an application with a database or remote calls, and it does not rank frameworks by overall quality. The [scope](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#scope) is defined in the method.

## Architecture

![System view: the dashboard sends commands to the orchestrator, which controls Docker. wrk2 sends requests to the service under test, which sends telemetry to Alloy. Alloy forwards it to Loki, Mimir, Tempo, and Pyroscope, which Grafana reads. The verification script compares wrk2 logs with the metrics in Mimir.](docs/images/system-view.svg)

- **Services** read one value from a local cache and return it as JSON, so that the cost of framework, runtime, and telemetry is visible.
- **Grafana Alloy** is the only collector for logs, metrics, and traces. It forwards them to Loki, Mimir, and Tempo, and profiles all containers with eBPF.
- **wrk2** sends requests at a fixed rate and records latency without coordinated omission.
- **A dashboard and an orchestrator** start services and benchmarks. The orchestrator accepts only allowlisted Docker commands. Both are optional.

The [architecture page](https://george-c-odes.github.io/Observability-Benchmarking/docs/architecture) describes the data flow, the storage, and the trust boundaries.

## Method and evidence

| Concern              | Approach                                                                                                                                                                                            | Decision                                                                                                      |
|----------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|---------------------------------------------------------------------------------------------------------------|
| Equal work           | One contract for responses, telemetry, and resource limits. A test suite measures it on the running services.                                                                                       | [ADR-0002](docs/adr/0002-define-benchmark-parity.md), [ADR-0003](docs/adr/0003-use-one-telemetry-contract.md) |
| Fair settings        | Framework-specific settings are allowed, and each is listed with its reason in the [tuning register](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#tuning-register). | [ADR-0004](docs/adr/0004-document-framework-tuning.md)                                                        |
| Independent evidence | The request count of the load generator must agree with two counters that the service exported.                                                                                                     | [ADR-0006](docs/adr/0006-verify-results-with-server-side-telemetry.md)                                        |
| Lost telemetry       | The share of spans that reached the collector is reported with each result.                                                                                                                         | [ADR-0005](docs/adr/0005-report-telemetry-loss.md)                                                            |
| Warm-up              | A separate warm-up precedes three measurements of 180 seconds.                                                                                                                                      | [ADR-0007](docs/adr/0007-separate-warm-up-and-measurement.md)                                                 |
| Latency              | It is measured in a second test at a rate that every service can sustain.                                                                                                                           | [ADR-0008](docs/adr/0008-measure-at-a-sustainable-rate.md)                                                    |

## Results

**No verified results have been published yet.** The figures below were recorded on 17/05/2026, before the parity contract, the warm-up, and the verification were introduced. They are kept for reference, should not be used to compare frameworks, and will be replaced by a verified run.

Requests per second with 200 connections, 2 CPUs, and 832 MB for each service:

| Framework  | Runtime | Platform threads | Virtual threads | Reactive |
|------------|---------|------------------|-----------------|----------|
| Spring     | JVM     | 21k              | 17k             | 14k      |
| Spring     | Native  | 10k              | 11k             | 7k       |
| Quarkus    | JVM     | 37k              | 45k             | 49k      |
| Quarkus    | Native  | 21k              | 27k             | 22k      |
| Micronaut  | JVM     | 31k              | 38k             | 33k      |
| Micronaut  | Native  | 17k              | 17k             | 15k      |
| Helidon SE | JVM     | –                | 65k             | –        |
| Helidon SE | Native  | –                | 37k             | –        |
| Helidon MP | JVM     | –                | 15k             | –        |
| Helidon MP | Native  | –                | 10k             | –        |
| Spark      | JVM     | 35k              | 25k             | –        |
| Javalin    | JVM     | 29k              | 26k             | –        |
| Dropwizard | JVM     | 17k              | 16k             | –        |
| Vert.x     | JVM     | –                | –               | 52k      |
| Pekko      | JVM     | –                | –               | 30k      |
| Go (Fiber) | Native  | 24k (goroutines) | –               | –        |
| Django     | CPython | 1k               | –               | 0.7k     |

The [method page](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#results-17052026) also lists memory use and image size, and describes the reference host and the [known limitations](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#known-limitations). The most important one is that the load generator, the services, and the observability stack share one host.

## Running the project

### Requirements

- Docker with Compose v2, and 20 GB of free disk space.
- At least 8 CPU cores and 16 GB of memory. 32 GB are recommended, and a few services at a time.
- Node.js 24 or newer on the host, only to verify results.

### Start one service with the observability stack

```bash
git clone https://github.com/George-C-Odes/Observability-Benchmarking.git
cd Observability-Benchmarking
docker compose --project-directory compose --profile=OBS --profile=SERVICES up -d --build quarkus-jvm
curl http://localhost:8086/hello/virtual
```

Grafana is available at [http://localhost:3000](http://localhost:3000) with the user `a` and the password `a`. Use **Drilldown** or **Explore** to examine the telemetry. Data sources are provisioned, dashboards are not.

### Run and verify a benchmark

Keep only the endpoints of running services in `config/benchmark-targets.txt`. Then start the load, wait for its end, and verify the result:

```bash
WRK_EXIT_AFTER_AUTORUN=true docker compose --project-directory compose --profile=RAIN_FIRE up -d --build --force-recreate wrk2
docker logs -f wrk2
node scripts/benchmarks/verify-run.mjs
```

The defaults in `compose/.env` suit a quick check. A published result requires the longer [procedure](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#procedure).

### Use the dashboard

```bash
docker compose --project-directory compose --profile=OBS --profile=CONTROL up -d --build
```

The dashboard at [http://localhost:3001](http://localhost:3001) edits the settings, selects endpoints, and runs builds and benchmarks. Anyone who can reach it controls Docker on the host, so its port is bound to the loopback interface.

The [getting started guide](https://george-c-odes.github.io/Observability-Benchmarking/docs/getting-started) contains all profiles, services, and ports, and help with common problems.

## Security and quality

Changes are checked by the following workflows. The [testing guide](docs/TESTING.md) lists tests and coverage thresholds, and the [code quality guide](docs/LINTING_AND_CODE_QUALITY.md) the tools for each module, such as Checkstyle for the Java services, PMD 7.31.0 and SpotBugs for the orchestrator, Ruff for Python, and golangci-lint for Go.

| Area                      | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
|---------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Security and dependencies | [![CodeQL](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/codeql.yml/badge.svg)](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/codeql.yml) [![Dependency review](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/dependency-review.yml/badge.svg)](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/dependency-review.yml)                                                                                                                                                                              |
| Java                      | [![pmd](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/pmd.yml/badge.svg?branch=main)](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/pmd.yml) [![Qodana](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/qodana_code_quality.yml/badge.svg)](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/qodana_code_quality.yml)                                                                                                                                                                                  |
| Go and Python             | [![Go Quality](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/go_quality.yml/badge.svg)](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/go_quality.yml) [![Django Python Quality](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/django_python_quality.yml/badge.svg)](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/django_python_quality.yml)                                                                                                                                                      |
| All modules               | [![SonarQube Cloud](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/sonar.yml/badge.svg)](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/sonar.yml) [![codecov](https://codecov.io/github/George-C-Odes/Observability-Benchmarking/graph/badge.svg?token=RY6UM4T2BW)](https://codecov.io/github/George-C-Odes/Observability-Benchmarking) [![Sonar Coverage](https://sonarcloud.io/api/project_badges/measure?project=George-C-Odes_Observability-Benchmarking&metric=coverage)](https://sonarcloud.io/summary/new_code?id=George-C-Odes_Observability-Benchmarking) |
| Website                   | [![Deploy GitHub Pages](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/pages.yml/badge.svg)](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/pages.yml) [![pages-build-deployment](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/pages/pages-build-deployment/badge.svg)](https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/pages/pages-build-deployment)                                                                                                                                                |

The environment is intended for a development host that is used by one person. Grafana has known credentials, and the ports of the services and the observability stack are published on all network interfaces. Read the [security guide](docs/SECURITY.md) before running it on a shared network.

## Repository map

| Directory                                            | Content                                                                             |
|------------------------------------------------------|-------------------------------------------------------------------------------------|
| [`services`](services/README.md)                     | The services under test, by language and framework                                  |
| [`compose`](compose/docker-compose.yml)              | Compose files and `compose/.env` with all settings                                  |
| [`config`](config/README.md)                         | Configuration of the observability stack and the benchmark endpoints                |
| [`utils/wrk2`](utils/wrk2/README.md)                 | Load generator and benchmark script                                                 |
| [`utils/orchestrator`](utils/orchestrator/README.md) | Control service for Docker (Quarkus)                                                |
| [`utils/nextjs-dash`](utils/nextjs-dash/README.md)   | Dashboard (Next.js)                                                                 |
| [`integration-tests`](integration-tests/README.md)   | Checks for deployment, telemetry, and parity                                        |
| [`scripts`](scripts/README.md)                       | Verification of results, version synchronization, and CI helpers                    |
| [`results`](results/README.md)                       | Benchmark results and the rules for their publication                               |
| [`docs`](docs/README.md)                             | Source of the website, with the decision records in [`docs/adr`](docs/adr/index.md) |

## Technology versions

<details>
<summary>Versions in use, updated together with the build files</summary>

| Layer         | Category           | Technology                 | Version                  |
|---------------|--------------------|----------------------------|--------------------------|
| Runtime       | JVM                | Java (Eclipse Temurin)     | 25                       |
| Runtime       | Native image       | Oracle GraalVM             | 25.0.5.0.3               |
| Runtime       | Language           | Go                         | 1.27.5                   |
| Runtime       | Language           | Python (CPython)           | 3.13.18                  |
| Runtime       | Server             | Gunicorn                   | 27.0.1                   |
| Runtime       | JavaScript         | Node.js                    | 26.15.1                  |
| Service       | Framework          | Spring Boot                | 4.2.1                    |
| Service       | Framework          | Quarkus                    | 4.0.2.1                  |
| Service       | Framework          | Micronaut                  | 5.3.3                    |
| Service       | Framework          | Helidon SE and MP          | 4.5.8                    |
| Service       | Framework          | Spark (Zoomba fork)        | 3.0.5                    |
| Service       | Framework          | Javalin                    | 7.3.0                    |
| Service       | Framework          | Dropwizard                 | 5.0.3                    |
| Service       | Framework          | Vert.x                     | 5.2.5                    |
| Service       | Framework          | Pekko HTTP                 | 1.5.0 (Pekko Core 1.7.1) |
| Service       | Framework          | Django                     | 6.1.4                    |
| Telemetry     | Instrumentation    | OpenTelemetry SDK          | 1.68.0                   |
| Telemetry     | Instrumentation    | OpenTelemetry Distribution | 2.34.0                   |
| Observability | Collection         | Grafana Alloy              | 1.10.2                   |
| Observability | Logs               | Loki                       | 3.7.11                   |
| Observability | Metrics            | Mimir                      | 3.2.8                    |
| Observability | Tracing            | Tempo                      | 3.1.2                    |
| Observability | Profiling          | Pyroscope                  | 2.5.1                    |
| Observability | Visualization      | Grafana                    | 13.4.1                   |
| Service       | Cache (Java)       | Caffeine                   | 3.3.1                    |
| Service       | Cache (Python)     | cachetools                 | 8.0.5                    |
| Dashboard     | Framework          | Next.js                    | 16.5.3                   |
| Dashboard     | Library            | React                      | 19.3.1                   |
| Dashboard     | Language           | TypeScript                 | 7.1.2                    |
| Dashboard     | UI Library         | Material UI (MUI)          | 9.6.0                    |
| Platform      | Container Runtime  | Docker Engine              | 24+                      |
| Platform      | Orchestration      | Docker Compose             | v2                       |
| Platform      | Tooling            | Docker CLI                 | 29.10.1                  |
| Build         | Build Tool         | Maven                      | 3.10.3                   |
| Build         | Package Manager    | npm                        | 12.2.3                   |
| Quality       | Linter / Formatter | Ruff                       | 0.17.8                   |
| Quality       | Linter             | Oxlint                     | 1.100.0                  |
| Quality       | Formatter          | Oxfmt                      | 0.85.0                   |
| Testing       | Unit / Integration | JUnit                      | 6.1.3                    |
| Testing       | Frontend Testing   | Vitest                     | 5.1.2                    |

</details>

## Roadmap

The next items are the verified results, ports that are limited to the local machine, and provisioned Grafana dashboards. The [roadmap](https://george-c-odes.github.io/Observability-Benchmarking/docs/roadmap) gives the reason for each item, the later plans, and what is out of scope.

## Contributing

Issues and pull requests are welcome. [Adding a service](https://george-c-odes.github.io/Observability-Benchmarking/docs/adding-a-service) explains how to add a framework. A new service must pass the parity checks before its results are compared with others. Propose a change to what is measured, or how, as a [decision record](docs/adr/index.md).

## License

The project is licensed under the [Apache License 2.0](LICENSE).

It builds and downloads container images and packages that have their own licenses. In particular, native images are built with Oracle GraalVM (`container-registry-frankfurt.oracle.com/graalvm/native-image:25.0.5.0.3-ol9`). You are responsible for complying with Oracle's license terms if you build or run these images.

If you cite results, please name this project and the date of the run.
