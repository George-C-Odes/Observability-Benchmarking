<!-- Generated from `services/java/pekko/jvm/README.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `services/java/pekko/jvm/README.md` directly. -->

# Pekko JVM service

Pekko HTTP {{PEKKO_VERSION}} and Pekko Core {{PEKKO_CORE_VERSION}} on Java {{JAVA_MAJOR_VERSION}}. Every request runs on Pekko's default dispatcher; the service has no platform or virtual endpoint. Compose publishes it as `pekko-jvm` on port `8101`.

## Endpoints

- `GET /hello/reactive`
- `GET /ready`, which returns `UP`

### Query parameters

- `sleep` (int, default `0`) – sleep duration in **seconds** (a timer of the Pekko scheduler, which does not block the dispatcher)
- `log` (boolean, default `false`) – logs the current thread

### Responses

JSON string (`application/json`): `"Hello from Pekko reactive REST value-1"`

## Architecture

```
config/    -> ServiceConfig (env-driven, Java record)
domain/    -> HelloMode, HelloService (pure logic, no framework deps)
infra/     -> CacheProvider, MetricsProvider (Caffeine, Micrometer)
web/       -> HelloRoutes (Pekko HTTP routing DSL)
```

The domain package does not depend on Pekko. The adapters are passed to the constructors; there is no dependency injection framework.

## Configuration

- `SERVICE_PORT` (default `8080`)
- `CACHE_SIZE` (default `50000`)
- `METRIC_MM_JVM` (default `false`) – registers Micrometer `jvm.*` metrics

### Build versions

`compose/.env` is authoritative for both independently released Pekko components:
- `PEKKO_VERSION` selects Pekko HTTP (`pekko.version`); image tags and `webengine.version` follow HTTP.
- `PEKKO_CORE_VERSION` selects Core actor/stream/SLF4J modules (`pekko.core.version`).

After changing either pin, run `node scripts/versions/sync-framework-versions.mjs` (or IntelliJ **[doc] Render Updates**)
to refresh literal Maven/Docker defaults, IDE build arguments, and documentation. Compose passes both pins as build arguments.
Review HTTP/Core compatibility when changing release lines; the synchronizer does not resolve compatible pairs.

## Docker

**Image**: `{{PEKKO_JVM_IMAGE}}`

| Stage   | Image                                                        |
|---------|--------------------------------------------------------------|
| Build   | `maven:{{MAVEN_VERSION}}-eclipse-temurin-{{JAVA_MAJOR_VERSION}}-noble`                      |
| Runtime | `gcr.io/distroless/base-debian13:nonroot` |

- Maven builds the JAR, and `jlink` builds a JRE that contains only the required modules
- The runtime image contains the JAR, the JRE in `/opt/jre`, and the OpenTelemetry agent

## Server settings

These are set in [application.conf](src/main/resources/application.conf):

- Fork-join dispatcher with 2 threads per CPU, at least 2 and at most 8, and up to 128 messages per actor before it yields
- At most 2048 connections, and an accept backlog of 8192
- Up to 32 pipelined requests per connection; wrk2 does not use pipelining

The [tuning register](../../../../docs/benchmarking.md#tuning-register) gives the reason for the number of threads.

## Metrics

The OpenTelemetry Java agent exports traces, metrics, and logs to Alloy. In addition to `http.server.request.duration` from the agent, the service records:

- `hello.request.count{endpoint="/hello/reactive"}`
- process memory and thread metrics (`micrometer-jvm-extras`) and processor metrics
- garbage collection, memory, thread, and class loader metrics, if `METRIC_MM_JVM=true`
