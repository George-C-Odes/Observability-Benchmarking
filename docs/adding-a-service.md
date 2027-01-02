---
layout: default
title: Adding a Service
permalink: /docs/adding-a-service
---

# Adding a Service

This guide describes how to add a framework or runtime to the comparison. The goal is a service that performs the same work as the others, so that a difference in the result comes from the framework. [ADR-0002](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0002-define-benchmark-parity) defines what "the same work" means.

## Requirements for a service

| Requirement | Detail |
|-------------|--------|
| Endpoints | `GET /hello/platform`, `/hello/virtual`, or `/hello/reactive`, one for each threading model that the framework supports |
| Work | Read one value from a local cache with `CACHE_SIZE` entries and return it as JSON |
| Parameters | `sleep` and `log`, with the same meaning as in the other services |
| Telemetry | Metrics, logs, and traces over OTLP to Alloy, according to [ADR-0003](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0003-use-one-telemetry-contract) |
| Identity | A unique `service.name` that equals the Compose service name |
| Container | A multi-stage image that runs as a non-root user |
| Resources | The same CPU, memory, and network settings as the other services |

Offer only the threading models that the framework implements. A blocking call inside a reactive wrapper is not a reactive endpoint.

## Steps

### 1. Implement the service

Start from the existing service that is most similar, and place the new one in `services/<language>/<framework>`. It needs the source, tests, a Dockerfile, and a `README.template.md` that describes endpoints, telemetry, and settings. Keep it small: a controller, the cache, a health check, and the instrumentation.

### 2. Add it to Docker Compose

Add a service to `compose/docker-compose.yml`, and copy resource limits, network, health check, and telemetry settings from a comparable service. Assign it to the `SERVICES` profile with a `DOCKER_PROF_*` entry in `compose/.env`.

A separate load generator is not required. One wrk2 container sends requests to all services.

### 3. Register the endpoints

| File | Purpose |
|------|---------|
| `config/benchmark-targets.txt` | Endpoints for the load generator, one URL per line |
| `integration-tests/services.txt` | Port, health check, and expected response for the integration tests |
| `utils/nextjs-dash/lib/serviceCatalog.ts` | Service and endpoints in the dashboard |
| `utils/orchestrator/src/main/resources/application.yml` | Health check in the dashboard |
| `compose/utils.yml` | `<SERVICE>_ACTIONS_ENABLE` for the dashboard's controls and `ORCH_HEALTH_<SERVICE>_BASE_URL` for the health check; both are off without it |
| `config/alloy/config.alloy` | Name of the service in the list of containers that eBPF profiles |

### 4. Check parity

Start the service with the observability stack and run the parity tests:

```bash
bash integration-tests/run-integration-tests.sh --services <service> --groups deployment,telemetry,parity
```

They compare the response, the spans, the metrics, and the settings of the running service with the shared contract. Correct every difference. If one cannot be removed, record it with its reason, as the [parity contract](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/integration-tests/README.md#parity-contract) describes. Repeat the tests after each update that affects telemetry.

### 5. Document it

- Add framework-specific settings and their reasons to the [tuning register](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#tuning-register). [ADR-0004](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0004-document-framework-tuning) defines which settings are allowed.
- Add the service to the tables of the [tools page](https://george-c-odes.github.io/Observability-Benchmarking/docs/tools-technologies), the [architecture page](https://george-c-odes.github.io/Observability-Benchmarking/docs/architecture), and the [getting started guide](https://george-c-odes.github.io/Observability-Benchmarking/docs/getting-started#services).

Pages with a `*.template.md` file are generated. Edit the template, not the output. Add a new template to `scripts/readmes/render-readmes.manifest.json`, because the renderer skips templates that are not listed. Then run `node scripts/readmes/render-readmes.mjs`.

### 6. Measure it

Follow the [procedure](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#procedure), and verify the run with `node scripts/benchmarks/verify-run.mjs`. Only verified results may be published, and only together with the run directory. The [results guide](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/results/README.md) lists the steps.

## Common mistakes

- **Less telemetry than the other services.** The service appears faster, but it performs less work. The parity tests detect this.
- **Different work.** Examples are a response without JSON serialization, a constant instead of a cache lookup, and a second cache.
- **Different sampling.** Every service samples all requests.
- **Framework defaults for thread pools.** Many defaults depend on the number of CPUs of the host and ignore the limit of the container. Check what the runtime detects.
