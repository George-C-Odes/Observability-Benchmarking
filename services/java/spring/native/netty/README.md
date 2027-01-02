<!-- Generated from `services/java/spring/native/netty/README.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `services/java/spring/native/netty/README.md` directly. -->

# Spring Boot Netty native service

The [Spring Boot Netty JVM service](../../jvm/netty/README.md), compiled ahead of time with Oracle GraalVM. The Java sources are those of the JVM module; this module contains the POM and the few classes that the native build needs.

| Compose service and `service.name` | Host port | `GET` endpoint    | Thread                                      | Image                              |
|------------------------------------|-----------|-------------------|---------------------------------------------|------------------------------------|
| `spring-native-netty`              | `8085`    | `/hello/reactive` | Reactor Netty event loop (`reactor-http-*`) | `spring-native-netty:4.2.1-java25` |

The [JVM guide](../../jvm/netty/README.md#behavior) describes the parameters, the response, and the health checks.

## Telemetry

A native executable cannot load the OpenTelemetry Java agent. The service uses the OpenTelemetry Spring Boot starter instead and exports the same signals over OTLP/gRPC to Alloy:

- **Traces:** one server span for every request.
- **Metrics:** `hello.request.count` by endpoint, `http.server.request.duration`, and process and system metrics.
- **Logs:** through the OpenTelemetry appender in [logback.xml](../logback.xml).

The Pyroscope agent is not available either. CPU profiles come from eBPF and are not linked to trace spans.

`InstrumentationUtil` in this module is a bridge for libraries that still use its old package name in the OpenTelemetry API.

## Build options

`PROFILE` selects the module (`tomcat` or `netty`) in the [shared Dockerfile](../Dockerfile).

| Option                                     | Effect                                                                                           |
|--------------------------------------------|--------------------------------------------------------------------------------------------------|
| `--gc=G1`                                  | The same garbage collector as the JVM services. Only Oracle GraalVM supports it in native images |
| `-O2`, `-march=native`                     | Optimized for the processor of the build host. The image may not start on an older processor     |
| `--enable-monitoring=heapdump,jfr`         | Allows heap dumps and Flight Recorder recordings                                                 |
| `-R:MaxHeapSize`, `-R:MaxDirectMemorySize` | Defaults in the executable. Compose passes the limits of `compose/.env`, which take precedence   |

The [POM](pom.xml) contains the full list. `NATIVE_IMAGE_MAX_HEAP` (default `8g`) limits the heap of the compiler. The final image is `gcr.io/distroless/cc-debian13:nonroot` and contains no JVM.

## Build, run, and test

From the repository root:

```bash
docker compose --project-directory compose --profile=OBS --profile=SERVICES build spring-native-netty
docker compose --project-directory compose --profile=OBS --profile=SERVICES up -d spring-native-netty
curl "http://localhost:8085/hello/reactive?log=true"
```

Compose also starts the observability stack. The [build guide](../../../../README.md#service-image-builders) contains the `docker buildx` commands.

The tests of the JVM module do not cover the analysis by `native-image`, so a change to dependencies, reflection, or build options needs a native build.
