<!-- Generated from `services/java/quarkus/native/README.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `services/java/quarkus/native/README.md` directly. -->

# Quarkus native service

The [Quarkus JVM service](../jvm/README.md), compiled ahead of time with Oracle GraalVM. This module contains the POM, the Dockerfile, and a [build-time agent](#quarkus-4-upgrade-oracle-graalvm-builder-agent). The Java sources are those of the JVM module.

| Property                           | Value                                                  |
|------------------------------------|--------------------------------------------------------|
| Compose service and `service.name` | `quarkus-native`                                       |
| Host port                          | `8087` (container port `8080`)                         |
| Image                              | `quarkus-native:4.0.2.1-java25`                        |
| Builder                            | Oracle GraalVM `native-image` 25.0.5.0.3               |
| Base image                         | `gcr.io/distroless/cc-debian13:nonroot`, without a JVM |

The endpoints, thread models, health checks, and telemetry are the same as in the [JVM service](../jvm/README.md#endpoints).

## Build options

The [Dockerfile](Dockerfile) contains the full list. These affect results or operation:

| Option                                              | Effect                                                                                                              |
|-----------------------------------------------------|---------------------------------------------------------------------------------------------------------------------|
| `--gc=G1`                                           | The same garbage collector as the JVM services. Only Oracle GraalVM supports it in native images                    |
| `-O2`, `-march=native`                              | Optimized for the processor of the build host. The image may not start on an older processor                        |
| `--link-at-build-time=ALL`, `--future-defaults=all` | Used by this service only; the [tuning register](../../../../docs/benchmarking.md#tuning-register) gives the reason |
| `--enable-monitoring=heapdump,jfr`                  | Allows heap dumps and Flight Recorder recordings                                                                    |
| `-R:MaxHeapSize`, `-R:MaxDirectMemorySize`          | Defaults in the executable. Compose passes the limits of `compose/.env`, which take precedence                      |

Profile-guided optimization is not used.

## Build and run

From the repository root:

```bash
docker compose --project-directory compose --profile=OBS --profile=SERVICES build quarkus-native
docker compose --project-directory compose --profile=OBS --profile=SERVICES up -d quarkus-native
curl "http://localhost:8087/hello/virtual?log=true"
```

The build needs about 14 GB of memory in Docker. The heap of the compiler is limited to 12 GB (`quarkus.native.native-image-xmx` in the shared `application.yml`): with G1 and debug information it peaks at about 9 GB of heap and 12.2 GB of process memory, and a limit of 9 GB fails with `OutOfMemoryError`.

The tests run in the JVM module. They do not cover the analysis by `native-image`, so a change to dependencies, reflection, or build options needs a native build.

## Limits

- Java agents do not work in a native executable, so neither the OpenTelemetry agent nor the Pyroscope agent is available. Telemetry comes from the Quarkus extension, and CPU profiles from eBPF.
- Profiles are not linked to trace spans.
- If a class is missing at run time, add it to the reflection configuration. If its initialization fails, change the `--initialize-at-build-time` or `--initialize-at-run-time` lists.

## Flight Recorder

`-XX:StartFlightRecording` starts a recording, for example with a local copy of the executable:

```bash
./quarkus-native -XX:StartFlightRecording=filename=/tmp/recording.jfr
```

Native executables do not record all events of the JVM. See the [GraalVM documentation](https://www.graalvm.org/latest/reference-manual/native-image/debugging-and-diagnostics/JFR/).

## Quarkus 4 upgrade: Oracle GraalVM builder agent

Quarkus 4 (verified on 4.0.2) generates a native-image `Feature` that calls two builder methods
whenever the builder reports GraalVM 25.0.4 or newer:

- `FeatureImpl.DuringSetupAccessImpl#registerBuildTimeIndyIncludeList(Executable)`
- `FeatureImpl.DuringSetupAccessImpl#registerBuildTimeCondyIncludeList(Executable)`

They tell the builder which Quarkus bootstrap methods may run at build time. Not every builder has them:

| Builder image                                                         | Version    | Has the methods | `--gc=G1` |
|-----------------------------------------------------------------------|------------|-----------------|-----------|
| `container-registry-frankfurt.oracle.com/graalvm/native-image` (used) | 25.0.5.0.3 | No              | Yes       |
| `ghcr.io/graalvm/native-image-community`                              | 25.0.2     | No              | No        |
| `quay.io/quarkus/ubi9-quarkus-mandrel-builder-image`                  | 25.0.5.1   | Yes             | No        |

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

Verified with Oracle GraalVM 25.0.5.0.3 and Quarkus 4.0.2: both patches applied, the image built
(`Garbage collector: G1 GC`), and the container served `/hello/{platform,virtual,reactive}` and
`/q/health/ready`.

The agent can be removed when Oracle GraalVM ships `registerBuildTime{Indy,Condy}IncludeList` (the agent then logs "already declares"), or when Quarkus stops calling these methods on Oracle GraalVM builds.

The native image also uses Netty's `AdaptiveByteBufAllocator`; see [the JVM guide](../jvm/README.md#quarkus-4-upgrade-netty-buffer-allocator-change).

## References

- [Building native executables with Quarkus](https://quarkus.io/guides/building-native-image)
- [GraalVM native image](https://www.graalvm.org/latest/reference-manual/native-image/)
