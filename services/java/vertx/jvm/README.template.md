<!-- Generated from `services/java/vertx/jvm/README.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `services/java/vertx/jvm/README.md` directly. -->

# Vert.x JVM service

Eclipse Vert.x {{VERTX_VERSION}} on Java {{JAVA_MAJOR_VERSION}}. Every request runs on a Vert.x event loop; the service has no platform or virtual endpoint. Compose publishes it as `vertx-jvm` on port `8100`.

## Endpoints

- `GET /hello/reactive`
- `GET /ready`, which returns `UP`

### Query parameters
- `sleep` (int, default `0`) – sleep duration in **seconds** (a timer, which does not block the event loop)
- `log` (boolean, default `false`) – logs the current thread

### Responses
JSON string (`application/json`): `"Hello from Vertx reactive REST value-1"`

## Architecture

```
config/    → ServiceConfig (env-driven, Java record)
domain/    → HelloMode, HelloService (pure logic, no framework deps)
infra/     → CacheProvider, MetricsProvider (Caffeine, Micrometer)
web/       → HelloRoutes (Vert.x Router handlers)
```

The domain package does not depend on Vert.x. The adapters are passed to the constructors; there is no dependency injection framework.

## Configuration

- `SERVICE_PORT` (default `8080`)
- `CACHE_SIZE` (default `50000`)
- `VERTX_EVENT_LOOP_SIZE` (default `0`, which means 2 per CPU; Compose sets it to `CORES_LIMIT`, as the [tuning register](../../../../docs/benchmarking.md#tuning-register) explains)
- `METRIC_MM_JVM` (default `false`) – registers Micrometer `jvm.*` metrics
- `METRIC_MM_HTTP` (default `false`) – registers the Micrometer `vertx.*` metrics, a second set next to the agent's `http.server.request.duration`

## Docker

**Image**: `{{VERTX_JVM_IMAGE}}`

| Stage   | Image                                                        |
|---------|--------------------------------------------------------------|
| Build   | `maven:{{MAVEN_VERSION}}-eclipse-temurin-{{JAVA_MAJOR_VERSION}}-noble`                      |
| Runtime | `gcr.io/distroless/base-debian13:nonroot` |

- Maven builds the JAR, and `jlink` builds a JRE that contains only the required modules
- The runtime image contains the JAR, the JRE in `/opt/jre`, and the OpenTelemetry agent

### Build command

```powershell
docker buildx build `
  -f services/java/vertx/jvm/Dockerfile `
  -t {{VERTX_JVM_IMAGE}} `
  --build-arg VERTX_VERSION={{VERTX_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{VERTX_JVM_IMAGE}} `
  --load `
  services/java
```

## Server settings

- One HTTP server instance for each event loop, with `SO_REUSEPORT`, so that connections are distributed between the loops
- Native epoll transport, which Vert.x selects on Linux
- `TCP_FASTOPEN` and `TCP_QUICKACK` enabled, accept backlog of 8192
- Compression disabled, because the responses are a few bytes long

## Metrics

The OpenTelemetry Java agent exports traces, metrics, and logs to Alloy. In addition to `http.server.request.duration` from the agent, the service records:

- `hello.request.count{endpoint="/hello/reactive"}`

- process memory and thread metrics (`micrometer-jvm-extras`) and processor metrics
- garbage collection, memory, thread, and class loader metrics, if `METRIC_MM_JVM=true`

## Testing

```bash
cd services/java/vertx/jvm
mvn verify -Dcheckstyle.skip=true
```

The JaCoCo reports are written to:
- `target/site/jacoco/index.html`
- `target/site/jacoco/jacoco.xml`

`VertxApplication`, which only starts the service, is excluded from coverage.
