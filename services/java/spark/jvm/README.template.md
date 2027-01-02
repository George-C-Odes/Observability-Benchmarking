<!-- Generated from `services/java/spark/jvm/README.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `services/java/spark/jvm/README.md` directly. -->

# Spark JVM services

Spark {{SPARK_VERSION}} (the Zoomba fork of SparkJava) on Java {{JAVA_MAJOR_VERSION}}, with embedded Jetty. The module is deployed twice, once for each thread model:

| Compose service and `service.name` | Host port | `THREAD_MODE` |
|------------------------------------|-----------|---------------|
| `spark-jvm-platform` | `8094` | `platform` |
| `spark-jvm-virtual` | `8095` | `virtual` |

## Endpoints

- `GET /hello/platform`
- `GET /hello/virtual`
- `GET /ready`, which returns `UP`

### Query parameters
- `sleep` (int, default `0`) – sleep duration in **seconds**
- `log` (boolean, default `false`) – logs the current thread

### Responses
JSON strings (`application/json`):

- `"Hello from Spark platform REST value-1"`
- `"Hello from Spark virtual REST value-1"`

## Thread modes

Only the route of the selected `THREAD_MODE` is registered. The other one returns `404`.

## Configuration

- `SERVICE_PORT` (default `8080`)
- `THREAD_MODE` (default `platform`)
- `CACHE_SIZE` (default `50000`)
- `JETTY_MAX_THREADS` (default `0`, which means 8 per CPU) and `JETTY_MIN_THREADS` (default `0`, which means one per CPU, at least 2). Compose sets both to the sizes in the [tuning register](../../../../docs/benchmarking.md#tuning-register).
- `JETTY_IDLE_TIMEOUT_MS` (default `60000`)
- `JETTY_ACCEPT_QUEUE_SIZE` (default `10000`)

### Handler execution

The benchmark uses the defaults. The other modes compare virtual threads managed by Spark with handlers that are submitted to an executor.

- `SPARK_HANDLER_EXECUTION_MODE`:
  - `direct` (default) – handler runs on Spark's request thread
  - `offload` – handler work is submitted to an executor
- `SPARK_PLATFORM_EXECUTOR_THREADS` (default `0`, which means 2 per CPU) – only used when `THREAD_MODE=platform` and `SPARK_HANDLER_EXECUTION_MODE=offload`
- `SPARK_VIRTUAL_EXECUTION_MODE`:
  - `spark` (default) – Spark runs the request on a virtual thread
  - `offload` – Spark uses platform threads, and the handler runs on a virtual thread of the executor

## Docker

**Image**: `{{SPARK_JVM_IMAGE}}`

| Stage   | Image                                                        |
|---------|--------------------------------------------------------------|
| Build   | `maven:{{MAVEN_VERSION}}-eclipse-temurin-{{JAVA_MAJOR_VERSION}}-noble`                      |
| Runtime | `gcr.io/distroless/base-debian13:nonroot` |

- Maven builds the JAR, and `jlink` builds a JRE that contains only the required modules
- The runtime image contains the JAR, the JRE in `/opt/jre`, and the OpenTelemetry agent

### Build command

```powershell
docker buildx build `
  -f services/java/spark/jvm/Dockerfile `
  -t {{SPARK_JVM_IMAGE}} `
  --build-arg SPARK_VERSION={{SPARK_VERSION}} `
  --build-arg BUILDKIT_BUILD_NAME={{SPARK_JVM_IMAGE}} `
  --load `
  services/java
```

## Testing

```bash
cd services/java/spark/jvm
mvn verify -Dcheckstyle.skip=true
```

The JaCoCo reports are written to:
- `target/site/jacoco/index.html`
- `target/site/jacoco/jacoco.xml`

`SparkApplication` and `MetricsProvider` are excluded from coverage, as in the coverage policy of the repository.

## Metrics

The OpenTelemetry Java agent exports traces, metrics, and logs to Alloy. In addition to `http.server.request.duration` from the agent, the service records:

- `hello.request.count{endpoint="/hello/platform"}`
- `hello.request.count{endpoint="/hello/virtual"}`

- process memory and thread metrics (`micrometer-jvm-extras`)
