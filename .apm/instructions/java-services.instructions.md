---
description: "Java benchmark service conventions and validation"
applyTo: "services/java/**"
---

# Java Benchmark Services

- Start with the module's `README.md` and `pom.xml`, then its tests. Parity rules: `benchmark-services.instructions.md`.
- Style comes from `services/java/checkstyle.xml` (Google style with relaxations): 120-column lines, 4-space indentation, no wildcard or unused imports, Javadoc on public classes and methods.
- OpenTelemetry comes from the Java agent (`-javaagent`) plus the Pyroscope extension.
- Flag blocking calls in reactive pipelines (WebFlux, Mutiny, Vert.x event loop, Pekko dispatcher) and virtual-thread pinning.
- Native images use framework-recommended GraalVM settings; builds are slow and serialized on purpose.

## Validate

From the changed Maven module: `mvn verify -B`. Checkstyle runs in its `validate` phase with the shared configuration.
