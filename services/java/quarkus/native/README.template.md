<!-- Generated from `services/java/quarkus/native/README.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `services/java/quarkus/native/README.md` directly. -->

# Quarkus Native Service

## Overview
A high-performance REST service implementation built with Quarkus {{QUARKUS_VERSION}} compiled to a native executable using GraalVM Native Image. This service supports three different thread models in a single deployment, offering fast startup times and low memory footprint.

## Purpose
- Demonstrate Quarkus native compilation performance benefits
- Compare native vs JVM execution across platform, virtual, and reactive thread models
- Achieve sub-second startup times with minimal memory usage
- Provide comprehensive observability in a native-compiled binary

## Service Details

### Framework & Runtime
- **Framework**: Quarkus {{QUARKUS_VERSION}}
- **Compiler**: GraalVM Native Image (Enterprise or Community)
- **Base Java**: {{JAVA_MAJOR_VERSION}}.{{JAVA_MINOR_PATCH_VERSION}}
- **GC**: G1 Garbage Collector (Enterprise only)
- **Thread Models**: Platform, Virtual, and Reactive (all in one deployment)

### Endpoints

#### `GET /hello/platform`
Handles requests using standard platform threads in native mode.

**Query Parameters**:
- `sleep` (int, default: 0) - Sleep duration in seconds
- `log` (boolean, default: false) - Enable detailed thread logging

**Response**: `"Hello from Quarkus platform REST {value}"`

#### `GET /hello/virtual`
Handles requests using Java virtual threads in native compilation.

**Query Parameters**: Same as `/platform`

**Response**: `"Hello from Quarkus virtual REST {value}"`

#### `GET /hello/reactive`
Handles requests using reactive programming with Mutiny.

**Query Parameters**: Same as `/platform`

**Response**: `"Hello from Quarkus reactive REST {value}"`

## Configuration Options

### Build-Time Configuration

#### Native Image Build Arguments
```bash
# Frame Pointer & Debugging
-H:+PreserveFramePointer
-H:-DeleteLocalSymbols
-H:-StripDebugInfo
-H:GenerateDebugInfo=1

# Memory Management (Enterprise)
-R:+AlwaysPreTouch
-R:MaxGCPauseMillis=200
-R:MaxDirectMemorySize=32M
-R:MaxHeapSize=640M
-R:MinHeapSize=64M

# Performance Optimization
-march=native
--link-at-build-time=ALL
--future-defaults=all

# Garbage Collector (Enterprise only)
--gc=G1

# Monitoring Support
--enable-monitoring=heapdump,jfr

# Initialization Strategies
--initialize-at-build-time=jdk.nio.zipfs.*,sun.nio.fs.*
--initialize-at-run-time=org.fusesource.jansi.internal

# Native Access
--enable-native-access=ALL-UNNAMED
```

### Runtime Configuration

#### Environment Variables

| Variable                      | Description                      | Default/Configured  |
|-------------------------------|----------------------------------|---------------------|
| `QUARKUS_HTTP_HOST`           | Bind address                     | `0.0.0.0`           |
| `QUARKUS_HTTP_PORT`           | HTTP server port                 | `8080`              |
| `QUARKUS_PROFILE`             | Active configuration profile     | `stage`             |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | OpenTelemetry collector endpoint | `alloy:4317`        |
| `OTEL_SERVICE_NAME`           | Service name for telemetry       | `QuarkusNative`     |
| `OTEL_SDK_DISABLED`           | Disable OTEL during build        | `true` (build only) |

#### Application Configuration
Same as JVM version - see `services/java/quarkus/jvm/src/main/resources/application.yml`:

- HTTP server configuration (port 8080, backlog 10000, etc.)
- Thread pool configuration (max 200 threads)
- Virtual thread support enabled
- Micrometer metrics with JVM, HTTP, and virtual thread binders
- JSON console logging
- Health checks enabled

### Native Image Runtime Options (Command Line)
```bash
# Memory
-Xms1280M -Xmx1280M

# GC (Enterprise)
-XX:MaxGCPauseMillis=200

# Direct Memory
-XX:MaxDirectMemorySize=32M

# Error Handling
-XX:+ExitOnOutOfMemoryError
-XX:+HeapDumpOnOutOfMemoryError
-XX:HeapDumpPath=/var/log/error
```

## Observability Metrics

### Custom Application Metrics

#### `hello.request.count` (Counter)
Tracks request count per endpoint.

**Tags**:
- `endpoint`: `/hello/platform`, `/hello/virtual`, or `/hello/reactive`

### Standard Metrics
Same metrics as JVM version:
- HTTP server request metrics
- JVM memory metrics (adapted for native)
- GC metrics (if G1 enabled)
- Thread metrics
- Process memory metrics (RSS, VSS)

### Observability Integration

#### OpenTelemetry
- **Metrics**: OTLP gRPC export to Alloy/Mimir
- **Tracing**: Limited compared to JVM (no Java agent in native)
- **Logging**: JSON structured logs to stdout/Loki

#### Profiling Options
- **JFR (Java Flight Recorder)**: Supported in Enterprise GraalVM
  - `--enable-monitoring=jfr` (build-time)
  - Runtime flags: `-XX:+FlightRecorder`, `-XX:StartFlightRecording=...`
- **Pyroscope Java Agent**: Not available (JVM agent only)
- **eBPF Profiling**: Supported via Alloy/Pyroscope eBPF collector

## Architecture

### Native Compilation Benefits
- **Fast Startup**: ~0.05-0.1 seconds (vs 2-3s for JVM)
- **Low Memory**: ~200-300 MB total (vs 400+ MB for JVM)
- **Small Image**: Base image + native binary (~100-150 MB)
- **Instant Peak Performance**: No warmup required

### Native Compilation Trade-offs
- **Build Time**: 3-5 minutes (vs seconds for JVM)
- **Build Memory**: Requires 9GB+ for native image compilation
- **Limited Reflection**: Requires explicit configuration
- **Reduced Observability**: No Java agent support
- **Debug Complexity**: Native debugging different from JVM

### Cache Implementation
Same as JVM version:
- **Library**: Caffeine cache
- **Size**: 50,000 entries
- **Pre-population**: At startup (keys "1"-"50000")

### Thread Models
Same as JVM version:
- Platform threads
- Virtual threads
- Reactive (Vert.x event loops)

## Performance Characteristics

### Benchmark Results (2 vCPU limit)

| Mode     | RPS    | vs JVM |
|----------|--------|--------|
| Virtual  | 27,000 | -40%   |
| Reactive | 20,000 | -56%   |
| Platform | 20,000 | -44%   |

### Analysis
- Native compilation doesn't always mean better throughput
- Startup time and memory are significantly better
- Reactive mode shows best performance in native
- JVM's JIT compiler can optimize hot paths better over time
- Native is best for: serverless, high-density deployments, fast scaling

### Resource Usage
- **Heap Memory**: 1280 MB (configured)
- **RSS**: ~200-300 MB typical
- **Startup Time**: <100ms
- **Container Image Size**: ~636 MB

### Quarkus 4 upgrade: Oracle GraalVM builder agent

Quarkus 4 (verified on 4.0.1) generates a native-image `Feature` that calls two builder methods
whenever the builder reports GraalVM 25.0.4 or newer:

- `FeatureImpl.DuringSetupAccessImpl#registerBuildTimeIndyIncludeList(Executable)`
- `FeatureImpl.DuringSetupAccessImpl#registerBuildTimeCondyIncludeList(Executable)`

They tell the builder which Quarkus bootstrap methods may run at build time. Not every builder has them:

| Builder image                                              | Version    | Has the methods | `--gc=G1` |
|------------------------------------------------------------|------------|-----------------|-----------|
| `container-registry-frankfurt.oracle.com/graalvm/native-image` (used) | 25.0.5.0.3 | ❌              | ✅        |
| `ghcr.io/graalvm/native-image-community`                    | 25.0.2     | ❌              | ❌        |
| `quay.io/quarkus/ubi9-quarkus-mandrel-builder-image`        | 25.0.5.1   | ✅              | ❌        |

Without them, the Oracle GraalVM build fails in `[1/8] Initializing` with
`NoSuchMethodError: ...registerBuildTimeIndyIncludeList(java.lang.reflect.Executable)`.
Faking the GraalVM version doesn't help: the fallback branch Quarkus uses for older versions,
`DuringSetupAccess#registerBuildTimeBootstrapIndy/Condy`, is not in Oracle GraalVM 25.0.5 either.
Only Oracle GraalVM supports G1 in native images, so switching builders would change the benchmarked GC.

**Workaround:** `graalvm-bootstrap-agent/` contains a small JDK-only Java agent that runs in the
**image builder JVM** (`-J-javaagent:` in `QUARKUS_NATIVE_ADDITIONAL_BUILD_ARGS`). It uses
`java.lang.classfile` to patch two classes as they load, mirroring Mandrel's implementation:

1. `com.oracle.svm.core.bootstrap.BootstrapMethodConfiguration`: Oracle GraalVM already keeps the same
   allow lists here (`indyBuildTimeAllowList`, `condyBuildTimeAllowList`) as immutable `final` sets.
   The agent makes those fields non-final `volatile` and adds `addBuildTimeIndy/Condy(Executable)`,
   which replace each set with an immutable copy that includes the new entry.
2. `com.oracle.svm.hosted.FeatureImpl$DuringSetupAccessImpl`: the agent adds the two
   `register...IncludeList` methods, which delegate to `BootstrapMethodConfiguration.singleton()`.

Properties:

- **Build-time only.** The agent never enters the native executable or the runtime image. The
  resulting binary is still built with Oracle GraalVM and `--gc=G1`.
- **Self-disabling.** Each patch is skipped when the class already declares the method, so the agent
  does nothing on Mandrel or on an Oracle GraalVM release that ships the API.
- **Visible.** The build log prints `[graalvm-bootstrap-agent] installed` and one `patched ...` line
  per class, or an `ERROR:` line if the expected internals are missing.
- **Fragile by nature.** It depends on Oracle GraalVM builder internals that may change in any
  update. Re-check after every builder image bump, and review whether patching Oracle GraalVM
  builder classes is acceptable under its license terms for your use.

Verified with Oracle GraalVM 25.0.5.0.3 and Quarkus 4.0.1: both patches applied, the image built
(`Garbage collector: G1 GC`), and the container served `/hello/{platform,virtual,reactive}` and
`/q/health/ready`.

Remove the agent when either of these happens:

- [ ] Oracle GraalVM ships `registerBuildTime{Indy,Condy}IncludeList` (the agent then logs "already declares").
- [ ] Quarkus stops calling these methods on Oracle GraalVM builds, for example by gating on the distribution.

The Quarkus 4 upgrade also switched the Vert.x HTTP buffers to Netty's `AdaptiveByteBufAllocator`;
see the Quarkus JVM README section "Quarkus 4 upgrade: Netty buffer allocator change". The native
image reports the same `allocator.type=AdaptiveByteBufAllocator` tag.

## Building and Running

### Prerequisites
- GraalVM Native Image {{JAVA_MAJOR_VERSION}}.{{JAVA_MINOR_PATCH_VERSION}}+ (Enterprise or Community)
- Maven 3.9+
- Docker (for containerized build)
- 16GB+ RAM (for native compilation)

### Native Build (Local)
```bash
cd services/java/quarkus/native

# Install dependencies
./mvnw dependency:go-offline

# Build native executable (requires native-image tool)
./mvnw verify -Dnative \
  -Dquarkus.profile=stage \
  -Dquarkus.native.native-image-xmx=12g \
  -Dmaven.compiler.release={{JAVA_MAJOR_VERSION}}
```

### Docker Build (Recommended)
```bash
# Use multi-stage Dockerfile
cd services/java/quarkus
docker build -f native/Dockerfile -t {{QUARKUS_NATIVE_IMAGE}} .

# Builder stage: GraalVM Native Image compilation
# Runner stage: Debian slim with native binary
```

### Docker Compose
```bash
# From repository root
docker compose --project-directory compose \
  --profile=OBS \
  --profile=SERVICES \
  up quarkus-native -d
```

### Runtime Execution
```bash
# Direct execution of native binary
./target/quarkus-native-runner

# With runtime options (Enterprise GraalVM)
./target/quarkus-native-runner \
  -Xmx1280M \
  -XX:MaxGCPauseMillis=200
```

## Build Configuration

### Dockerfile Highlights
```dockerfile
# Builder stage - GraalVM Native Image
FROM container-registry-frankfurt.oracle.com/graalvm/native-image:{{JAVA_MAJOR_VERSION}}.{{JAVA_MINOR_PATCH_VERSION}}-ol9

# Source code from JVM build (shared)
COPY jvm/src /code/src

# Native-specific pom.xml
COPY native/pom.xml /code/pom.xml

# Build with extensive native-image args
RUN ./mvnw verify -Dnative ...

# Runtime stage - Minimal Debian
FROM debian:13.2-slim
COPY --from=builder /code/target/*-runner /native/quarkus-native
```

### POM Configuration
The native `pom.xml` extends the JVM version with:
- Native profile activation
- GraalVM Native Image plugin
- Native-specific build properties
- Adjusted dependencies (some libraries need native support)

## Testing

### Health Checks
```bash
# Readiness
curl http://localhost:8080/q/health/ready

# Liveness  
curl http://localhost:8080/q/health/live
```

### Endpoint Testing
```bash
# Platform threads
curl "http://localhost:8080/hello/platform"

# Virtual threads
curl "http://localhost:8080/hello/virtual"

# Reactive
curl "http://localhost:8080/hello/reactive"
```

### Startup Time Verification
```bash
# Check container logs for startup time
docker logs quarkus-native 2>&1 | grep "started in"

# Expected: started in 0.0XXs
```

## Monitoring in Grafana

### Key Metrics
Same queries as JVM version, filtered by service name:
```promql
# RPS
rate(hello_request_count_total{service_name="QuarkusNative"}[1m])

# Memory (RSS)
process_memory_rss_bytes{service_name="QuarkusNative"}
```

## GraalVM Editions

### Enterprise vs Community

| Feature     | Enterprise     | Community                  |
|-------------|----------------|----------------------------|
| G1 GC       | ✅ Yes          | ❌ No (serial/epsilon only) |
| Performance | ~10% better    | Baseline                   |
| Build Time  | Faster         | Slower                     |
| Image       | Oracle         | GraalVM                    |
| License     | Oracle License | GPL v2 + CPE               |

**Recommendation**: Use Enterprise for production benchmarks. The repository defaults to Enterprise.

## JFR Support (Enterprise Only)

### Enable JFR at Build
```bash
-Dquarkus.native.monitoring=jfr
--enable-monitoring=heapdump,jfr
```

### Start with JFR Recording
```bash
./quarkus-native \
  -XX:+FlightRecorder \
  -XX:StartFlightRecording=disk=true,filename=/tmp/recording.jfr,settings=profile
```

**Note**: JFR in native is less mature than JVM JFR. Some events may not be available.

## Troubleshooting

### Build Failures
- **Out of Memory**: The default is `native-image-xmx: 12g` (in `application.yml`). Quarkus 4 with G1 and debug info peaks at about 9 GB of heap and 12.2 GB of process memory (RSS) in stage 8 ("Creating image"), so 9g fails with `OutOfMemoryError: Java heap space`. Raise it with `-Dquarkus.native.native-image-xmx=<size>`, and give Docker at least about 14 GB.
- **Missing Reflection Config**: Add to `reflect-config.json`
- **Class Initialization Errors**: Adjust `--initialize-at-build-time` or `--initialize-at-run-time`

### Runtime Issues
- **Heap Dumps Not Generated**: Check `/var/log/error` volume mount
- **Performance Lower Than Expected**: 
  - Native doesn't benefit from JIT optimization
  - Check GC configuration (G1 vs serial)
  - Ensure `-march=native` was used in build

## Dependencies

### Build Dependencies
- GraalVM Native Image compiler
- All JVM dependencies (compile-time)
- Native image reflection metadata

### Runtime Dependencies
- Minimal Linux base (Debian slim)
- No JVM required
- Shared libraries for native binary

## Known Issues
- Limited Java agent support (no OTEL agent, no Pyroscope agent)
- Profile-to-span correlation not available
- Some Quarkus extensions don't support native compilation
- Quarkus 4 on Oracle GraalVM 25.0.x needs the build-time `graalvm-bootstrap-agent` workaround
  (see [Quarkus 4 upgrade: Oracle GraalVM builder agent](#quarkus-4-upgrade-oracle-graalvm-builder-agent))

## Contributing
When modifying this service:
1. Test native compilation locally (requires significant resources)
2. Verify all three thread models work in native
3. Update native build arguments if dependencies change
4. Document any reflection configuration needed
5. Keep this README synchronized with JVM version where applicable

## References
- [Quarkus Native Guide](https://quarkus.io/guides/building-native-image)
- [GraalVM Native Image](https://www.graalvm.org/latest/reference-manual/native-image/)
- [Native Image Build Configuration](https://www.graalvm.org/latest/reference-manual/native-image/overview/BuildConfiguration/)
- [Quarkus Native Tips](https://quarkus.io/guides/writing-native-applications-tips)
