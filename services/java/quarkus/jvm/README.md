<!-- Generated from `services/java/quarkus/jvm/README.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `services/java/quarkus/jvm/README.md` directly. -->

# Quarkus JVM service

Quarkus 4.0.2.1 on Java 25. One deployment serves all three thread models. The [native service](../native/README.md) compiles the same sources.

| Property                           | Value                                                                        |
|------------------------------------|------------------------------------------------------------------------------|
| Compose service and `service.name` | `quarkus-jvm`                                                                |
| Host port                          | `8086` (container port `8080`)                                               |
| Image                              | `quarkus-jvm:4.0.2.1-java25`                                                 |
| Base image                         | `gcr.io/distroless/base-debian13:nonroot` with a custom JRE built by `jlink` |

## Endpoints

| `GET` endpoint    | Thread                                                       | Declaration in `HelloResource` |
|-------------------|--------------------------------------------------------------|--------------------------------|
| `/hello/platform` | Worker thread pool (`executor-thread-*`), at most 32 threads | `@Blocking`                    |
| `/hello/virtual`  | One virtual thread per request (`vthread-*`)                 | `@RunOnVirtualThread`          |
| `/hello/reactive` | Vert.x event loop                                            | Returns a Mutiny `Uni`         |

All endpoints accept `sleep` (whole seconds, default `0`) and `log` (default `false`, logs the thread of the request). They return a JSON string such as `"Hello from Quarkus platform REST value-1"`.

The request path is the same in each: increment `hello.request.count`, sleep if requested, and read one key from a Caffeine cache. `/hello/reactive?sleep=N` blocks the event loop, so it is not suitable for load tests.

Health: `/q/health/ready` and `/q/health/live`.

## Configuration

Defaults are in [application.yml](src/main/resources/application.yml). [Compose](../../../../compose/docker-compose.yml) sets the values that apply in a benchmark, from [compose/.env](../../../../compose/.env):

| Setting                                                                        | Value in Compose                       |
|--------------------------------------------------------------------------------|----------------------------------------|
| Event loops (`QUARKUS_VERTX_EVENT_LOOPS_POOL_SIZE`, `QUARKUS_HTTP_IO_THREADS`) | `CORES_LIMIT`                          |
| Cache entries (`CACHE_SIZE`)                                                   | `CACHE_SIZE`                           |
| Heap and direct memory                                                         | `HEAP_MIN`, `HEAP_MAX`, `OFF_HEAP_MAX` |
| Garbage collector                                                              | G1, with a pause goal of 200 ms        |

The [tuning register](../../../../docs/benchmarking.md#tuning-register) gives the reason for each setting that differs between frameworks.

## Telemetry

The `quarkus-micrometer-opentelemetry` extension exports traces, metrics, and logs over OTLP/gRPC to Alloy. The OpenTelemetry Java agent is not used.

- **Traces:** every request is traced. See [trace sampling](#quarkus-4-upgrade-trace-sampling).
- **Metrics:** `hello.request.count` by endpoint, `http.server.request.duration`, and process, system, and Netty metrics. JVM metrics are disabled.
- **Logs:** exported with the trace and span ID.

`/q/metrics/json` shows the Micrometer meters of a running container.

## Build, run, and test

From the repository root:

```bash
docker compose --project-directory compose --profile=OBS --profile=SERVICES build quarkus-jvm
docker compose --project-directory compose --profile=OBS --profile=SERVICES up -d quarkus-jvm
curl "http://localhost:8086/hello/virtual?log=true"
```

Compose also starts the observability stack. The [build guide](../../../README.md#service-image-builders) contains the `docker buildx` command.

Run `mvn verify` in this directory for the tests, Checkstyle, and the JaCoCo report (`target/site/jacoco/index.html`). `mvn quarkus:dev` starts the application with live reload.

## Quarkus 4 upgrade: trace sampling

Quarkus 4 [changed its default sampler](https://github.com/quarkusio/quarkus/wiki/Migration-Guide-4.0#sampling)
from `parentbased_always_on` to `parentbased_traceidratio` with a ratio of `0.1`. Images built with
Quarkus 4 before the sampler was set explicitly traced only about 10% of requests, on both the JVM and
native variants. The other services trace every request, so those images did less telemetry work and
their results must not be compared or published. The results published on 17/05/2026
predate Quarkus 4 and are not affected.

## Quarkus 4 upgrade: Netty buffer allocator change

Moving from Quarkus 3.x (last used: 3.40.1.2) to Quarkus 4 changes the memory manager behind the
HTTP server's request and response buffers. No application code changed, but the system under test did.

### What changed

| Component         | Quarkus 3.x              | Quarkus 4 (verified on 4.0.2) |
|-------------------|--------------------------|-------------------------------|
| Vert.x            | 4.x                      | 5.2.3                         |
| Netty             | 4.1.x                    | 4.2.20.Final                  |
| Default allocator | `PooledByteBufAllocator` | `AdaptiveByteBufAllocator`    |

Verified from the bytecode of the resolved jars:

- **Netty 4.2** `ByteBufUtil` reads `io.netty.allocator.type` with default `adaptive`. The accepted
  values are `adaptive`, `pooled`, and `unpooled`. Any other value falls back to `pooled` and logs a warning.
  Netty 4.1 defaulted to `pooled`.
- **Vert.x 5** `VertxByteBufAllocator.POOLED_ALLOCATOR` is `ByteBufAllocator.DEFAULT`. If that default is
  unpooled, Vert.x substitutes a new `AdaptiveByteBufAllocator`, so Vert.x server buffers are never unpooled.

Visible effect in `/q/metrics/json`:

- `netty.allocator.memory.used{name=vertx-pooled}` now reports `allocator.type=AdaptiveByteBufAllocator`.
- The pooled-allocator meters, such as `netty.allocator.pooled.cache.size`, are no longer exported.
  `HelloResourceObservabilityTest` previously matched `"cache"` against this meter by accident and was
  changed to assert the Netty binder metrics explicitly. The Caffeine cache is intentionally not
  instrumented: `recordStats()` would add hot-path cost that other framework variants do not pay.

### How the allocators differ

| Aspect                   | `pooled` (Quarkus 3.x default)                                                 | `adaptive` (Quarkus 4 default)                                          |
|--------------------------|--------------------------------------------------------------------------------|-------------------------------------------------------------------------|
| Design                   | jemalloc-style arenas and chunks, plus a cache per thread                      | Groups of buffers shared between threads, no per-thread caches          |
| Memory footprint         | Larger; reserves big chunks and keeps them                                     | Smaller; grows and shrinks with load                                    |
| Hot-path speed           | Fast on event-loop threads with warm caches; slower on threads without a cache | Aims to be close to pooled while using less memory; depends on workload |
| Thread-count sensitivity | High; arenas and thread caches multiply with threads                           | Low                                                                     |

### Expected interaction with this service's limits (deductions, not measured)

The compose defaults for this service are `-XX:MaxDirectMemorySize=${OFF_HEAP_MAX:-32M}`,
`-XX:ActiveProcessorCount=${CORES_LIMIT:-2}`, and two event loops.

1. **`pooled` would get one direct arena.** Netty sizes direct arenas as
   `min(2 × cores, maxDirectMemory / chunkSize / 2 / 3)`. With 4 MiB chunks that is
   `min(4, 32 / 4 / 2 / 3) = 1`, so both event loops would compete for a single arena lock under load.
2. **`adaptive` probably fits the 32M off-heap cap better.** A few 4 MiB pooled chunks use a large share of
   32M, which raises the risk of direct-memory exhaustion or slowdown near the cap.
3. **Throughput and p99 latency may move either way.** There may be a small hot-path cost, or a gain
   given point 1. Only a measured A/B comparison can settle it.
4. **Cross-framework fairness.** Every Netty-based service, such as Micronaut, Spring Netty, and Vert.x,
   gets the default of its own Netty version. If some are on Netty 4.1 (`pooled`) and others on 4.2
   (`adaptive`), comparisons between them also compare allocators.

### `-Dio.netty.allocator.type` options

| Value                  | Effect on `quarkus-jvm`                                                                                                    | Use when                                                                                                                          |
|------------------------|----------------------------------------------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------|
| *(unset)* / `adaptive` | Quarkus 4 default; Vert.x server buffers use `AdaptiveByteBufAllocator`                                                    | Benchmarking "Quarkus 4 as shipped" (current setting)                                                                             |
| `pooled`               | Restores the Quarkus 3.x behaviour and the `netty.allocator.pooled.*` meters                                               | Comparing against Quarkus 3.x runs or Netty 4.1 services. With 32M off-heap, also consider `-Dio.netty.allocator.numDirectArenas` |
| `unpooled`             | Does **not** make HTTP buffers unpooled: Vert.x substitutes adaptive. Only affects direct `ByteBufAllocator.DEFAULT` users | Not useful for this service                                                                                                       |

Where to set it:

- **JVM container**: `quarkus-jvm` uses the shared `*default_common_java_tool_options` anchor in
  `compose/docker-compose.yml`. Adding the flag there changes every service that uses that anchor,
  so use a Quarkus-only override or a separate anchor instead.
- **Native image** (unverified): Quarkus native may initialise Netty classes at image build time. If so,
  a runtime `-D` flag is ignored and the property must be passed through
  `quarkus.native.additional-build-args`. Confirm by checking the `allocator.type` tag in `/q/metrics/json`.

### Not yet measured

The effect on throughput and latency is unknown. A comparison needs identical load and limits for three variants: Quarkus 3.40.1.2 (`pooled`), Quarkus 4 with the default, and Quarkus 4 with `-Dio.netty.allocator.type=pooled`. For each endpoint it should record throughput, p99 latency, container memory, and `netty.allocator.memory.used`. The Netty version of the other Netty-based services has to be checked at the same time.

## References

- [Quarkus guides](https://quarkus.io/guides/)
- [Quarkus virtual threads](https://quarkus.io/guides/virtual-threads)
- [Quarkus Micrometer and OpenTelemetry](https://quarkus.io/guides/telemetry-micrometer-to-opentelemetry)
