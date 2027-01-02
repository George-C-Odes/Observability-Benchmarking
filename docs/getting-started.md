---
layout: default
title: Getting Started
permalink: /docs/getting-started
---

# Getting Started

This guide explains how to start the environment, send load to a service, and verify the result. It also lists all profiles, services, and ports, and describes common problems.

## Requirements

| Requirement | Minimum | Recommended |
|-------------|---------|-------------|
| CPU | 8 cores | 16 cores |
| Memory | 16 GB | 32 GB |
| Free disk space | 20 GB | |
| Docker | Engine 24 with Compose v2 | |
| Node.js | 24, only to verify results | |

Windows with Docker Desktop and WSL 2, macOS, and Linux are supported. The [reference host](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#results-17052026) of the published figures runs Windows with WSL 2.

Each service may use 2 CPUs and 832 MB of memory. Start only the services that you want to measure, two to four at a time on a host of the recommended size.

## First run

### 1. Start the observability stack and a service

```bash
git clone https://github.com/George-C-Odes/Observability-Benchmarking.git
cd Observability-Benchmarking
docker compose --project-directory compose --profile=OBS --profile=SERVICES up -d --build quarkus-jvm
```

The command starts one service and the components on which it depends. The first build takes several minutes. Check that the service responds:

```bash
curl http://localhost:8086/hello/virtual
```

### 2. Examine the telemetry

Open Grafana at [http://localhost:3000](http://localhost:3000) and sign in with the user `a` and the password `a`. Select **Drilldown** to browse metrics, logs, traces, and profiles, or **Explore** to enter a query. The [tools page](https://george-c-odes.github.io/Observability-Benchmarking/docs/tools-technologies#useful-queries) contains examples.

Data sources and the links between signals are provisioned. Dashboards are not.

### 3. Run a benchmark

Edit `config/benchmark-targets.txt` so that it contains only the endpoints of running services. Requests to any other endpoint fail.

```bash
WRK_EXIT_AFTER_AUTORUN=true docker compose --project-directory compose --profile=RAIN_FIRE up -d --build --force-recreate wrk2
docker logs -f wrk2
```

In PowerShell:

```powershell
$env:WRK_EXIT_AFTER_AUTORUN = 'true'
docker compose --project-directory compose --profile=RAIN_FIRE up -d --build --force-recreate wrk2
docker logs -f wrk2
```

The last command returns when the benchmark has finished.

### 4. Verify the result

```bash
node scripts/benchmarks/verify-run.mjs
```

The command compares the wrk2 logs with the metrics that the services exported to Mimir, and writes `summary.md` to the run directory in `results/benchmarks`. The [method](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#verification) explains the verdicts, and the [procedure](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#procedure) the settings for a result that can be published.

### 5. Stop the environment

```bash
docker compose --project-directory compose --profile=OBS --profile=SERVICES --profile=RAIN_FIRE --profile=CONTROL down
```

Add `-v` to delete the stored traces as well.

## Ways to control the environment

| Method | Use |
|--------|-----|
| Docker Compose in a terminal | Scripts and individual services, as shown above |
| [Dashboard](https://george-c-odes.github.io/Observability-Benchmarking/docs/control-plane) | Settings, selection of endpoints, builds, and benchmarks in a browser |
| IntelliJ IDEA | Run configurations in `.run` for builds, tests, and Compose |

All of them run the same Compose files.

## Profiles

| Profile | Content |
|---------|---------|
| `OBS` | Alloy, Grafana, Loki, Mimir, Pyroscope, and Tempo |
| `SERVICES` | All 25 services |
| `RAIN_FIRE` | The load generator wrk2 |
| `CONTROL` | Dashboard and orchestrator |

`compose/.env` assigns each container to its profile. To leave a service out of `SERVICES`, change its `DOCKER_PROF_*` entry there.

Starting the whole `SERVICES` profile builds all images, including seven native ones. See [native images](#native-images) first.

## Services

Every service provides `GET /hello/<variant>` on the following port of the host. Inside the Compose network, each service listens on port 8080 under its own name.

| Service | Port | Variants | Health check |
|---------|------|----------|--------------|
| `spring-jvm-tomcat-platform` | 8080 | platform | `/actuator/health/readiness` |
| `spring-jvm-tomcat-virtual` | 8081 | virtual | `/actuator/health/readiness` |
| `spring-jvm-netty` | 8082 | reactive | `/actuator/health/readiness` |
| `spring-native-tomcat-platform` | 8083 | platform | `/actuator/health/readiness` |
| `spring-native-tomcat-virtual` | 8084 | virtual | `/actuator/health/readiness` |
| `spring-native-netty` | 8085 | reactive | `/actuator/health/readiness` |
| `quarkus-jvm` | 8086 | platform, virtual, reactive | `/q/health/ready` |
| `quarkus-native` | 8087 | platform, virtual, reactive | `/q/health/ready` |
| `micronaut-jvm` | 8088 | platform, virtual, reactive | `/health` |
| `micronaut-native` | 8089 | platform, virtual, reactive | `/health` |
| `helidon-se-jvm` | 8090 | virtual | `/observe/health` |
| `helidon-se-native` | 8091 | virtual | `/observe/health` |
| `helidon-mp-jvm` | 8092 | virtual | `/health` |
| `helidon-mp-native` | 8093 | virtual | `/health` |
| `spark-jvm-platform` | 8094 | platform | `/ready` |
| `spark-jvm-virtual` | 8095 | virtual | `/ready` |
| `javalin-jvm-platform` | 8096 | platform | `/ready` |
| `javalin-jvm-virtual` | 8097 | virtual | `/ready` |
| `dropwizard-jvm-platform` | 8098 | platform | `/ready` |
| `dropwizard-jvm-virtual` | 8099 | virtual | `/ready` |
| `vertx-jvm` | 8100 | reactive | `/ready` |
| `pekko-jvm` | 8101 | reactive | `/ready` |
| `go` | 9080 | virtual | `/readyz` |
| `django-platform` | 9090 | platform | `/readyz` |
| `django-reactive` | 9091 | reactive | `/readyz` |

Two optional parameters are available for functional tests: `sleep` delays the response by a number of seconds, and `log=true` writes a log entry for the request. Benchmarks use neither.

## Ports of the stack

| Component | Port | Reachable from |
|-----------|------|----------------|
| Grafana | 3000 | All interfaces |
| Dashboard | 3001 | This host only |
| Orchestrator | 3002 | This host only |
| Loki | 3100 | All interfaces |
| Tempo | 3200 | All interfaces |
| Pyroscope | 4040 | All interfaces |
| Alloy (OTLP) | 4317 | All interfaces |
| Mimir | 9009 | All interfaces |
| Alloy (user interface) | 12345 | All interfaces |

The ports of the services are also published on all interfaces. The [security guide](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/docs/SECURITY.md) describes the consequences for a shared network.

## Settings

All settings are in `compose/.env`, which is part of the repository and explains each entry. A variable in the shell takes precedence over the file. The most important groups are:

| Setting | Default | Meaning |
|---------|---------|---------|
| `WRK_THREADS`, `WRK_CONNECTIONS` | 5, 200 | Threads and open connections of wrk2 |
| `WRK_RATE` | 120000 | Requests per second that wrk2 attempts to send |
| `WRK_WARMUP`, `WRK_DURATION` | 30s, 30s | Length of the warm-up and the measurement |
| `CORES_LIMIT`, `MEM_LIMIT` | 2, 832M | Resources of each service |
| `HEAP_MIN`, `HEAP_MAX` | 64M, 704M | Heap of the Java services |
| `PROFILING_AGENT` | false | Language-specific profiling agents |
| `COMPOSE_PARALLEL_LIMIT` | 1 | Number of images that are built at the same time |

Framework and runtime versions are also defined there. Run `node scripts/versions/sync-framework-versions.mjs` after changing one.

## Native images

A native build uses all available CPU cores and can take about 10 minutes for each service. Parallel native builds have exhausted the memory of Docker Desktop on Windows, so images are built one after another by default (`COMPOSE_PARALLEL_LIMIT=1`).

## Common problems

**A service logs export errors directly after its start.** The service started before Alloy was ready. The errors stop once Alloy accepts connections. Wait for that before you start a measurement.

**The first requests are slow.** JVM services compile their code during the first requests. Each benchmark begins with a warm-up, whose result is discarded.

**wrk2 reports connection errors or an unknown host.** `config/benchmark-targets.txt` contains an endpoint whose service is not running.

**A native build stops without an error, or Docker restarts.** The build ran out of memory. Increase the memory of Docker Desktop, stop running services, and build one image at a time.

**Profiles are missing after an update of Alloy on WSL 2.** The eBPF profiler does not work on WSL 2 from Alloy 1.11 on. The version is therefore held below 1.11.

**A port is already in use.** Stop the program that uses it, or change the published port in the Compose file.

## Further reading

- [Architecture](https://george-c-odes.github.io/Observability-Benchmarking/docs/architecture): components, data flow, and limits
- [Method](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking): how results are measured and verified
- [Adding a service](https://george-c-odes.github.io/Observability-Benchmarking/docs/adding-a-service): how to add a framework
