<!-- Generated from `services/java/dropwizard/jvm/README.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `services/java/dropwizard/jvm/README.md` directly. -->

# Dropwizard JVM services

Dropwizard {{DROPWIZARD_VERSION}} on Java {{JAVA_MAJOR_VERSION}}, with Jetty and Jersey. The module is deployed twice, once for each thread model:

| Compose service and `service.name` | Host port | `THREAD_MODE` |
|------------------------------------|-----------|---------------|
| `dropwizard-jvm-platform` | `8098` | `platform` |
| `dropwizard-jvm-virtual` | `8099` | `virtual` |

## Endpoints

- `GET /hello/platform`
- `GET /hello/virtual`
- `GET /ready`, which returns `UP`

### Query parameters
- `sleep` (int, default `0`) – sleep duration in **seconds**
- `log` (boolean, default `false`) – logs the current thread

### Responses
JSON strings (`application/json`):

- `"Hello from Dropwizard platform REST value-1"`
- `"Hello from Dropwizard virtual REST value-1"`

## Health check

Dropwizard's own `/healthcheck` is served on a separate admin connector, which is disabled. A JAX-RS resource on the application port provides `/ready` instead, as in the Spark and Javalin services. Set `adminConnectors` in `dropwizard-config.yml` to enable the admin connector.

## Thread modes

- `THREAD_MODE=platform` (default): requests run on Jetty's thread pool.
- `THREAD_MODE=virtual`: each request runs on a virtual thread.

The endpoint of the other mode returns `500`. In the Spark and Javalin services it returns `404`.

## Configuration

- `SERVICE_PORT` (default `8080`)
- `THREAD_MODE` (default `platform`)
- `CACHE_SIZE` (default `50000`)
- `JETTY_MAX_THREADS` (default `0`, which means 8 per CPU) and `JETTY_MIN_THREADS` (default `0`, which means one per CPU, at least 2). Compose sets both to the sizes in the [tuning register](../../../../docs/benchmarking.md#tuning-register). They have no effect with `THREAD_MODE=virtual`.
- `JETTY_ACCEPT_QUEUE_SIZE` (default `10000`)
- `JETTY_IDLE_TIMEOUT_MS` (default `60000`)

## Docker

**Image**: `{{DROPWIZARD_JVM_IMAGE}}`

| Stage   | Image                                                        |
|---------|--------------------------------------------------------------|
| Build   | `maven:{{MAVEN_VERSION}}-eclipse-temurin-{{JAVA_MAJOR_VERSION}}-noble`                      |
| Runtime | `gcr.io/distroless/base-debian13:nonroot` |

- Maven builds the JAR, and `jlink` builds a JRE that contains only the required modules
- The runtime image contains the JAR, `dropwizard-config.yml`, the JRE in `/opt/jre`, and the OpenTelemetry agent
- Dropwizard requires the `server` command and config path at startup

### Build command

```powershell
docker buildx build `
  -f services/java/dropwizard/jvm/Dockerfile `
  -t {{DROPWIZARD_JVM_IMAGE}} `
  --build-arg DROPWIZARD_VERSION={{DROPWIZARD_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{DROPWIZARD_JVM_IMAGE}} `
  --load `
  services/java
```

## Metrics

The OpenTelemetry Java agent exports traces, metrics, and logs to Alloy. In addition to `http.server.request.duration` from the agent, the service records:

- `hello.request.count{endpoint="/hello/platform"}`
- `hello.request.count{endpoint="/hello/virtual"}`

- process memory and thread metrics (`micrometer-jvm-extras`)
