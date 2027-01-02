<!-- Generated from `services/java/javalin/jvm/README.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `services/java/javalin/jvm/README.md` directly. -->

# Javalin JVM services

Javalin {{JAVALIN_VERSION}} on Java {{JAVA_MAJOR_VERSION}}, with embedded Jetty. The module is deployed twice, once for each thread model:

| Compose service and `service.name` | Host port | `THREAD_MODE` |
|------------------------------------|-----------|---------------|
| `javalin-jvm-platform` | `8096` | `platform` |
| `javalin-jvm-virtual` | `8097` | `virtual` |

## Endpoints

- `GET /ready`
- `GET /hello/platform`
- `GET /hello/virtual`

`/ready` returns `200 OK` with body `UP` in both modes.

### Query parameters
- `sleep` (int, default `0`) – sleep duration in **seconds**
- `log` (boolean, default `false`) – logs the current thread

### Responses
JSON strings (`application/json`):

- `"Hello from Javalin platform REST value-1"`
- `"Hello from Javalin virtual REST value-1"`

## Thread modes

Only the route of the selected `THREAD_MODE` is registered. The other one returns `404`.

## Configuration

- `SERVICE_PORT` (default `8080`)
- `THREAD_MODE` (default `platform`)
- `CACHE_SIZE` (default `50000`)
- `JETTY_MAX_THREADS` (default `0`, which means 8 per CPU) and `JETTY_MIN_THREADS` (default `0`, which means one per CPU, at least 2). Compose sets both to the sizes in the [tuning register](../../../../docs/benchmarking.md#tuning-register). They have no effect with `THREAD_MODE=virtual`.
- `JETTY_ACCEPT_QUEUE_SIZE` (default `10000`)
- `JETTY_IDLE_TIMEOUT_MS` (default `60000`)

### Handler execution

The benchmark uses the default.

- `JAVALIN_HANDLER_EXECUTION_MODE`:
  - `direct` (default) – handler runs on Jetty's request thread
  - `offload` – handler work is submitted to an executor
- `JAVALIN_PLATFORM_EXECUTOR_THREADS` (default `0`, which means 2 per CPU) – only used when `THREAD_MODE=platform` and `JAVALIN_HANDLER_EXECUTION_MODE=offload`

## Docker

**Image**: `{{JAVALIN_JVM_IMAGE}}`

| Stage   | Image                                                        |
|---------|--------------------------------------------------------------|
| Build   | `maven:{{MAVEN_VERSION}}-eclipse-temurin-{{JAVA_MAJOR_VERSION}}-noble`                      |
| Runtime | `gcr.io/distroless/base-debian13:nonroot` |

- Maven builds the JAR, and `jlink` builds a JRE that contains only the required modules
- The runtime image contains the JAR, the JRE in `/opt/jre`, and the OpenTelemetry agent

### Build command

```powershell
docker buildx build `
  -f services/java/javalin/jvm/Dockerfile `
  -t {{JAVALIN_JVM_IMAGE}} `
  --build-arg JAVALIN_VERSION={{JAVALIN_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{JAVALIN_JVM_IMAGE}} `
  --load `
  services/java
```

## Metrics

The OpenTelemetry Java agent exports traces, metrics, and logs to Alloy. In addition to `http.server.request.duration` from the agent, the service records:

- `hello.request.count{endpoint="/hello/platform"}`
- `hello.request.count{endpoint="/hello/virtual"}`

- process memory and thread metrics (`micrometer-jvm-extras`)
