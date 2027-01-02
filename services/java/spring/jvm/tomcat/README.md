<!-- Generated from `services/java/spring/jvm/tomcat/README.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `services/java/spring/jvm/tomcat/README.md` directly. -->

# Spring Boot Tomcat JVM services

Spring Boot 4.2.1 on Java 25, with Spring MVC on embedded Tomcat. The module is deployed twice, once for each thread model. The [native services](../../native/tomcat/README.md) compile the same sources.

| Compose service and `service.name` | Host port | `GET` endpoint    | Thread                                              | Image                                     |
|------------------------------------|-----------|-------------------|-----------------------------------------------------|-------------------------------------------|
| `spring-jvm-tomcat-platform`       | `8080`    | `/hello/platform` | One Tomcat worker thread per request (`http-nio-*`) | `spring-jvm-tomcat-platform:4.2.1-java25` |
| `spring-jvm-tomcat-virtual`        | `8081`    | `/hello/virtual`  | One virtual thread per request                      | `spring-jvm-tomcat-virtual:4.2.1-java25`  |

## Behavior

Both endpoints accept `sleep` (whole seconds, default `0`) and `log` (default `false`, logs the thread of the request), and return a JSON string such as `"Hello from Boot platform REST value-1"`.

Each request increments `hello.request.count`, sleeps if requested, and reads one key from a Caffeine cache. `spring.threads.virtual.enabled` selects the thread model and the controller, so each deployment serves only its own endpoint and answers `404` for the other.

Health: `/actuator/health/readiness` and `/actuator/health/liveness`. Actuator also exposes `/actuator/metrics` and `/actuator/info`.

## Configuration

Defaults are in [application.yml](src/main/resources/application.yml). [Compose](../../../../../compose/docker-compose.yml) sets the values that apply in a benchmark, from [compose/.env](../../../../../compose/.env):

| Setting                      | Value in Compose                                                              |
|------------------------------|-------------------------------------------------------------------------------|
| Worker threads, platform     | Not set, so the default of `application.yml` applies: 20, minimum and maximum |
| Carrier threads, virtual     | `CORES_LIMIT`, through `-XX:ActiveProcessorCount`                             |
| Cache entries (`CACHE_SIZE`) | `CACHE_SIZE`                                                                  |
| Heap and direct memory       | `HEAP_MIN`, `HEAP_MAX`, `OFF_HEAP_MAX`                                        |
| Garbage collector            | G1, with a pause goal of 200 ms                                               |

The application reads `TOMCAT_MAX_THREADS` and `TOMCAT_MIN_SPARE_THREADS`, or derives the number from `CORES_LIMIT`. Compose passes none of these to the container, so the number stays at 20 if `CORES_LIMIT` changes in `compose/.env`.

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
docker compose --project-directory compose --profile=OBS --profile=SERVICES build spring-jvm-tomcat-platform
docker compose --project-directory compose --profile=OBS --profile=SERVICES up -d spring-jvm-tomcat-platform
curl "http://localhost:8080/hello/platform?log=true"
```

Compose also starts the observability stack. The [build guide](../../../../README.md#service-image-builders) contains the `docker buildx` commands.

The final image is `gcr.io/distroless/base-debian13:nonroot` with a custom JRE built by `jlink`.

Run `mvn verify` in this directory for the tests, Checkstyle, and the JaCoCo report (`target/site/jacoco/index.html`). `mvn spring-boot:run` starts the application without Docker.
