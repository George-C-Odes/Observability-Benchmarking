---
description: "Java benchmark service conventions and validation"
applyTo: "services/java/**"
---

# Java Benchmark Services

- Maven per module; style from `services/java/checkstyle.xml` (Google style with relaxations): 120-column lines, 4-space indentation, no wildcard or unused imports, Javadoc on public classes and methods.
- Validate with `mvn verify -B` in the changed module; Checkstyle runs in its `validate` phase with the shared configuration.
- OpenTelemetry comes from the Java agent (`-javaagent`) plus the Pyroscope extension; keep `service.name` stable.
- Flag blocking calls in reactive pipelines (WebFlux, Mutiny, Vert.x event loop, Pekko dispatcher) and virtual-thread pinning.
- Native images use framework-recommended GraalVM settings; builds are slow and serialized on purpose.
