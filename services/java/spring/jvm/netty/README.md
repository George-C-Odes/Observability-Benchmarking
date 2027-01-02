<!-- Generated from `services/java/spring/jvm/netty/README.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `services/java/spring/jvm/netty/README.md` directly. -->

# Spring Boot Netty JVM service

Spring Boot 4.2.1 on Java 25, with Spring WebFlux on Reactor Netty. The [native service](../../native/netty/README.md) compiles the same sources.

| Compose service and `service.name` | Host port | `GET` endpoint    | Thread                                      | Image                           |
|------------------------------------|-----------|-------------------|---------------------------------------------|---------------------------------|
| `spring-jvm-netty`                 | `8082`    | `/hello/reactive` | Reactor Netty event loop (`reactor-http-*`) | `spring-jvm-netty:4.2.1-java25` |

## Behavior

The endpoint accepts `sleep` (whole seconds, default `0`) and `log` (default `false`, logs the thread of the request), and returns a JSON string such as `"Hello from Boot reactive REST value-1"`.

Each request increments `hello.request.count`, sleeps if requested, and reads one key from a Caffeine cache. The controller returns a `Mono` that runs on the event loop. `sleep` blocks the event loop, so it is not suitable for load tests.

Health: `/actuator/health/readiness` and `/actuator/health/liveness`. Actuator also exposes `/actuator/metrics` and `/actuator/info`.

## Configuration

Defaults are in [application.yml](src/main/resources/application.yml). [Compose](../../../../../compose/docker-compose.yml) sets the values that apply in a benchmark, from [compose/.env](../../../../../compose/.env):

| Setting                                     | Value in Compose                       |
|---------------------------------------------|----------------------------------------|
| Event loops (`reactor.netty.ioWorkerCount`) | `CORES_LIMIT`                          |
| Cache entries (`CACHE_SIZE`)                | `CACHE_SIZE`                           |
| Heap and direct memory                      | `HEAP_MIN`, `HEAP_MAX`, `OFF_HEAP_MAX` |
| Garbage collector                           | G1, with a pause goal of 200 ms        |

The [tuning register](../../../../../docs/benchmarking.md#tuning-register) gives the reason for each setting that differs between frameworks.

## Telemetry

The OpenTelemetry Java agent exports traces, metrics, and logs over OTLP/gRPC to Alloy:

- **Traces:** one server span for every request, without sampling.
- **Metrics:** `hello.request.count` by endpoint, `http.server.request.duration`, and process and system metrics. JVM and server metrics are disabled by default (`METRIC_*` in `compose/.env`).
- **Logs:** exported with the trace and span ID.

`PROFILING_AGENT=true` in `compose/.env` adds profiles from the Pyroscope agent, linked to trace spans. It is disabled by default because it adds overhead.

## Build, run, and test

From the repository root:

```bash
docker compose --project-directory compose --profile=OBS --profile=SERVICES build spring-jvm-netty
docker compose --project-directory compose --profile=OBS --profile=SERVICES up -d spring-jvm-netty
curl "http://localhost:8082/hello/reactive?log=true"
```

Compose also starts the observability stack. The [build guide](../../../../README.md#service-image-builders) contains the `docker buildx` commands.

The final image is `gcr.io/distroless/base-debian13:nonroot` with a custom JRE built by `jlink`.

Run `mvn verify` in this directory for the tests, Checkstyle, and the JaCoCo report (`target/site/jacoco/index.html`). `mvn spring-boot:run` starts the application without Docker.
