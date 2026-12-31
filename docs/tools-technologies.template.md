---
layout: default
title: Tools & Technologies
permalink: /docs/tools-technologies
---
<!-- Generated from `docs/tools-technologies.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `docs/tools-technologies.md` directly. -->

# Tools & Technologies

A comprehensive overview of the tools, frameworks, and technologies used in this project.

> Terminology note: **concurrency** describes how a runtime handles many in-flight tasks (virtual threads/reactive/goroutines). **parallelism** describes work happening simultaneously across CPU cores.

## Table of Contents
- [Application Frameworks](#application-frameworks)
- [Observability Stack](#observability-stack)
- [Testing & Benchmarking](#testing--benchmarking)
- [Infrastructure & Deployment](#infrastructure--deployment)
- [Development Tools](#development-tools)
- [Libraries & Dependencies](#libraries--dependencies)

---

## Application Frameworks

### Spring Boot {{SPRING_BOOT_VERSION}}

**Official Site**: [https://spring.io/projects/spring-boot](https://spring.io/projects/spring-boot)

**Why We Use It**:
- Industry standard for enterprise Java applications
- Extensive ecosystem and community support
- Multiple deployment modes (embedded Tomcat/Netty, standalone)
- Excellent integration with observability tools

**Implementation Details**:
- **Spring Boot {{SPRING_BOOT_VERSION}}** (latest major release)
- **Spring WebFlux** for reactive implementation
- **Spring MVC** for traditional servlet-based implementations
- **Actuator** for health checks and metrics

**Thread Models Implemented**:
1. **Platform Threads** (Traditional)
   - Servlet container thread pool
   - Tomcat connector
   - Blocking I/O model

2. **Virtual Threads** (Project Loom)
   - Lightweight threads from Java 21+
   - Simplified async programming
   - Netty connector with virtual thread support

3. **Reactive** (WebFlux)
   - Non-blocking I/O
   - Reactor framework
   - Event-loop architecture

**Configuration**:
```yaml
server:
  port: 8080
  
spring:
  application:
    name: spring-benchmark
    
management:
  endpoints:
    web:
      exposure:
        include: health,metrics,prometheus
```

**Pros**:
- Mature, stable, well-documented
- Familiar to most Java developers
- Rich feature set
- Strong enterprise adoption

**Cons**:
- Higher memory footprint
- Slower startup compared to Quarkus
- More complex configuration for optimal performance

### Quarkus {{QUARKUS_VERSION}}

**Official Site**: [https://quarkus.io/](https://quarkus.io/)

**Why We Use It**:
- Kubernetes-native architecture
- Optimized for cloud deployment
- Fast startup and low memory usage
- Native compilation support

**Implementation Details**:
- **Quarkus {{QUARKUS_VERSION}}** (latest stable)
- **RESTEasy Reactive** for REST endpoints
- **SmallRye** for reactive programming
- **GraalVM** for native compilation

**Thread Models Implemented**:
1. **Platform Threads**
   - Traditional blocking I/O
   - Worker thread pool

2. **Virtual Threads**
   - Java 21+ virtual threads
   - Seamless async operations

3. **Reactive** (Mutiny)
   - Non-blocking reactive streams
   - SmallRye Mutiny API
   - Event-loop based

**Configuration**:
```properties
quarkus.application.name=quarkus-benchmark
quarkus.http.port=8080
quarkus.log.level=INFO
```

**Native Compilation**:
```bash
# Build native image
mvn package -Pnative

# Size comparison
# JVM JAR: ~200MB
# Native binary: ~50MB
```

**Pros**:
- Ultra-fast startup (milliseconds)
- Low memory footprint
- Excellent throughput
- Native image support

**Cons**:
- Smaller ecosystem than Spring
- Native build complexity
- Reflection limitations in native mode

### Micronaut {{MICRONAUT_VERSION}}

**Official Site**: [https://micronaut.io/](https://micronaut.io/)

**Why We Use It**:
- Compile-time dependency injection and AOP — avoids reflection-heavy runtime costs
- Fast startup and low memory footprint, rivaling Quarkus
- First-class GraalVM native image support
- Provides all three concurrency modes for a well-rounded comparison

**Implementation Details**:
- **Micronaut {{MICRONAUT_VERSION}}** (latest stable)
- **Micronaut HTTP Server** (Netty-based)
- **GraalVM** for native compilation
- Experimental `micronaut.server.netty.worker.threads` carrier-thread property for loom integration

**Thread Models Implemented**:
1. **Platform Threads**
   - Traditional Netty worker pool with blocking dispatch
   - Standard thread-per-request model

2. **Virtual Threads**
   - Java 21+ virtual threads with Netty carrier threads
   - Combines Netty's event loop with virtual-thread blocking

3. **Reactive**
   - Netty event-loop architecture
   - Reactor / RxJava integration
   - Non-blocking I/O with backpressure

**Native Compilation**:
```bash
# Build native image
./mvnw package -Dpackaging=native-image
```

**Pros**:
- Compile-time DI eliminates reflection overhead
- Fast startup (sub-second JVM, near-instant native)
- Excellent GraalVM support
- Rich feature set (HTTP client, service discovery, config management)

**Cons**:
- Smaller community than Spring
- Compile-time DI can be harder to debug
- Some libraries require Micronaut-specific adapters

### Helidon {{HELIDON_VERSION}}

**Official Site**: [https://helidon.io/](https://helidon.io/)

**Why We Use It**:
- Oracle's open-source microservices framework, purpose-built for Java 21+ virtual threads
- Two distinct flavours (SE and MP) let us benchmark minimal vs full-stack overhead
- Excellent native image support via GraalVM
- `jlink`-optimised JVM builds produce notably small Docker images

**Implementation Details**:
- **Helidon {{HELIDON_VERSION}}** (latest stable, virtual-thread–first architecture)
- **Helidon SE**: Programmatic, functional-style routing with minimal overhead (Níma)
- **Helidon MP**: MicroProfile-compliant layer on top of SE (CDI + JAX-RS)
- Both flavours support JVM and GraalVM native builds

**Thread Model**:
- **Virtual Threads only** — Helidon 4 removed the legacy reactive Netty-based HTTP server; every request is dispatched on a virtual thread by default. Platform-thread and reactive modes are N/A by design.

**Helidon SE vs Helidon MP**:

| Aspect      | Helidon SE                         | Helidon MP                            |
|-------------|------------------------------------|---------------------------------------|
| Routing     | Programmatic / functional          | CDI + JAX-RS annotations              |
| Overhead    | Minimal                            | MicroProfile CDI container overhead   |
| Best for    | Maximum throughput, tiny footprint | Standards compliance, enterprise APIs |
| Typical RPS | ~65k (JVM), ~31k (native)          | ~15k (JVM), ~10k (native)             |

**Build Highlights**:
- **jlink-optimised JVM images**: Custom JRE with unused JDK modules stripped, yielding Docker images as small as ~169 MB (SE) / ~189 MB (MP)
- **Shared native sources**: Native modules reuse JVM sources via `build-helper-maven-plugin`; only the build toolchain differs

**Pros**:
- Best-in-class virtual thread performance (SE variant)
- Very small Docker images thanks to jlink
- Clean separation between SE (minimal) and MP (full-stack)
- Strong GraalVM native support

**Cons**:
- Virtual-thread–only model limits concurrency model comparisons
- Smaller community and ecosystem than Spring or Quarkus
- Helidon MP's CDI overhead is significant compared to SE

### SparkJava {{SPARK_VERSION}} (Zoomba fork)

**Official Site**: [https://sparkjava.com/](https://sparkjava.com/) | [Zoomba fork](https://github.com/nicholaszoomba/spark)

**Why We Use It**:
- Extremely minimal HTTP micro-framework — ideal as a lightweight baseline
- Simple, expressive API for defining routes
- The Zoomba fork adds virtual thread support to the original Spark codebase
- Useful for isolating framework overhead in benchmarks

**Implementation Details**:
- **SparkJava {{SPARK_VERSION}}** (Zoomba fork with virtual thread support)
- Embedded Jetty server
- JVM builds only (no native image support)

**Thread Models Implemented**:
1. **Platform Threads**
   - Traditional Jetty thread pool
   - Blocking I/O model

2. **Virtual Threads** (via Zoomba fork)
   - Lightweight threads from Java 21+
   - Drop-in replacement for the platform thread executor

**Pros**:
- Near-zero learning curve
- Very small dependency footprint
- Fast startup
- Great for micro-benchmarks and prototyping

**Cons**:
- No reactive/non-blocking mode
- Limited ecosystem (no built-in DI, validation, etc.)
- No native image support
- Official project is largely unmaintained; the Zoomba fork keeps it viable

### Javalin {{JAVALIN_VERSION}}

**Official Site**: [https://javalin.io/](https://javalin.io/)

**Why We Use It**:
- Lightweight yet feature-rich REST framework built on top of Jetty
- First-class Kotlin support (useful for future polyglot benchmarks)
- Simple, declarative API similar to Express.js / Koa
- Good middle ground between Spark's minimalism and Spring's richness

**Implementation Details**:
- **Javalin {{JAVALIN_VERSION}}** (latest major release)
- Embedded Jetty server
- JVM builds only (no native image support)

**Thread Models Implemented**:
1. **Platform Threads**
   - Standard Jetty thread pool
   - Blocking I/O model

2. **Virtual Threads**
   - Java 21+ virtual threads via Jetty's virtual thread executor
   - Blocking code on virtual threads

**Pros**:
- Concise, readable API
- Lightweight with fast startup
- Active community and regular releases
- Built-in OpenAPI / Swagger support

**Cons**:
- No reactive/non-blocking HTTP model
- No native image support out of the box
- Smaller ecosystem than Spring or Micronaut

### Dropwizard {{DROPWIZARD_VERSION}}

**Official Site**: [https://www.dropwizard.io/](https://www.dropwizard.io/) | [GitHub](https://github.com/dropwizard/dropwizard)

**Why We Use It**:
- Battle-tested, production-ready Java framework that bundles Jetty, Jersey, Jackson, and Metrics into a single cohesive package
- Opinionated "fat JAR" approach — simple deployment model with minimal ceremony
- Useful for benchmarking a mature, ops-focused framework against newer alternatives
- Jetty 12 in Dropwizard 5.x enables direct virtual-thread support via `VirtualThreadPool`

**Implementation Details**:
- **Dropwizard {{DROPWIZARD_VERSION}}** (latest major release — Jetty 12 + Jersey 3 + Jackson 2)
- Embedded Jetty server with configurable thread pool
- JVM builds only (no native image support)
- jlink-optimised runtime image with distroless base

**Thread Models Implemented**:
1. **Platform Threads**
   - Jetty `QueuedThreadPool`
   - Blocking I/O model

2. **Virtual Threads**
   - Jetty 12 `VirtualThreadPool` (Project Loom)
   - Blocking code on virtual threads

**Pros**:
- Batteries-included: HTTP, JSON, metrics, health checks, logging out of the box
- Mature ecosystem with extensive production track record
- Simple deployment (single fat JAR + YAML config)
- Built-in Dropwizard Metrics support; Micrometer integration provided via this project's dependencies/agent

**Cons**:
- No reactive/non-blocking HTTP model
- No native image support
- Heavier baseline than Spark or Javalin due to bundled subsystems
- Smaller community momentum compared to Spring or Quarkus

### Vert.x {{VERTX_VERSION}}

**Official Site**: [https://vertx.io/](https://vertx.io/) | [GitHub](https://github.com/eclipse-vertx/vert.x)

**Why We Use It**:
- Industry-standard reactive toolkit for building high-performance, non-blocking applications on the JVM
- Event-loop–based architecture (Netty under the hood) designed for maximum throughput per CPU core
- Polyglot runtime supporting Java, Kotlin, Groovy, JavaScript, and more
- Lightweight — no CDI, no annotation scanning, no classpath magic; explicit wiring

**Implementation Details**:
- **Vert.x {{VERTX_VERSION}}** (latest stable release)
- Fully reactive HTTP server on Netty event loops
- JVM build only (no native image support at this time)
- jlink-optimised runtime image with distroless base

**Thread Models Implemented**:
1. **Reactive (Event Loop)**
   - All request handling runs on the Vert.x event loop
   - Non-blocking sleep via `vertx.setTimer` (never blocks the event loop)
   - Multiple HTTP server instances (one per event-loop thread) for optimal throughput

**Pros**:
- Extremely high throughput with minimal resource consumption
- True non-blocking from the ground up — no thread-per-request overhead
- Mature project with strong Eclipse Foundation governance
- Micrometer metrics bridge (`vertx-micrometer-metrics`) for native Vert.x metric collection
- Excellent documentation and well-defined API contracts

**Cons**:
- Requires reactive programming discipline (no blocking calls on the event loop)
- Steeper learning curve for developers accustomed to thread-per-request models
- No native image support in the community edition
- Smaller enterprise adoption compared to Spring or Quarkus

### Pekko {{PEKKO_VERSION}}

**Official Site**: [https://pekko.apache.org/](https://pekko.apache.org/) | [GitHub](https://github.com/apache/pekko-http)

**Why We Use It**:
- Apache Pekko HTTP is the community-driven successor to Akka HTTP, providing a fully reactive, non-blocking HTTP toolkit built on the Pekko actor system
- Event-driven architecture with high throughput per CPU core — no thread-per-request overhead
- Lightweight and composable — no DI container, no annotation scanning, no classpath magic; explicit manual wiring
- Useful for benchmarking a reactive Scala/Java toolkit against other non-blocking alternatives (Vert.x, WebFlux)

**Background — Play → Pekko pivot**:
- We originally planned to benchmark the [Play Framework](https://www.playframework.com/), which itself is built on Pekko HTTP under the hood.
- Initial implementation used Play's `RoutingDsl` with `routingAsync`, but throughput plateaued at **~1.8k RPS** on 2 vCPUs — roughly **15×** below comparable reactive frameworks.
- Investigation showed that Play's layered abstractions introduced significant overhead:
  - Typesafe Config loading (`application.conf`)
  - Play application lifecycle bootstrap
  - DI wiring
  - `RoutingDsl` dispatch pipeline
- Stripping away the Play layer and driving Pekko HTTP directly lifted throughput to **~30k RPS** — in line with other reactive implementations.
- We therefore pivoted the module from "Play" to "Pekko HTTP" to keep the benchmark fair and representative of what the underlying engine can actually deliver.

**Implementation Details**:
- **Pekko HTTP {{PEKKO_VERSION}}** (latest stable)
- **Pekko Core {{PEKKO_CORE_VERSION}}** (actor system + stream engine)
- Direct Pekko HTTP server
- JVM build only (no native image support at this time)
- jlink-optimised runtime image with distroless base

**Thread Models Implemented**:
1. **Reactive (Pekko Dispatcher)**
   - All request handling runs on the Pekko default ForkJoin dispatcher
   - Non-blocking sleep via Pekko scheduler (never blocks the dispatcher)
   - HTTP/1.1 pipelining-limit=32 for keep-alive benchmarks

**Architecture**:
- Clean architecture / hexagonal: domain layer is framework-agnostic, infrastructure adapters injected via constructor, web layer is a thin routing adapter
- Caffeine cache retrieval on every request in the hot path (consistent with other modules)

**Pros**:
- High throughput with minimal resource consumption (30k RPS on 2 vCPUs)
- True non-blocking from the ground up — event-driven dispatcher model
- Apache 2.0 licensed community project with active development
- Micrometer metrics for native metric collection
- No DI container overhead — all wiring is manual for minimal startup and runtime cost

**Cons**:
- Requires reactive programming discipline (no blocking calls on the dispatcher)
- Scala dependency footprint (Scala 3 stdlib bundled in the uber JAR)
- Smaller Java community compared to Vert.x or Spring WebFlux
- No native image support

### Go with Fiber

**Official Site**: [https://gofiber.io/](https://gofiber.io/)

**Why We're Adding It**:
- Excellent performance characteristics
- Built-in concurrency (goroutines)
- Fast HTTP routing
- Cross-language comparison
- Ultralightweight

**Headline benchmark (17/02/2026)**: ~24,000 RPS (observability-aligned implementation)

**Fairness note**: The same service reached about 36,000 RPS with full telemetry and about 65,000 without traces in short local runs. Only results with telemetry equivalent to the other services are listed.

### Django {{DJANGO_VERSION}}

**Official Site**: [https://www.djangoproject.com/](https://www.djangoproject.com/) | [GitHub](https://github.com/django/django)

**Why We Use It**:
- The most popular Python web framework, with a mature ecosystem and massive community
- Provides a strong cross-language comparison point (interpreted CPython vs compiled JVM/Go)
- Supports both WSGI (synchronous/threaded) and ASGI (async) deployment models
- Demonstrates the impact of Python's GIL on throughput under high concurrency

**Implementation Details**:
- **Django {{DJANGO_VERSION}}** (latest major release)
- **Gunicorn {{GUNICORN_VERSION}}** as the production WSGI/ASGI server
- **Python {{PYTHON_VERSION}}** (CPython)
- Two modules sharing a common application package (`gunicorn/common`):
  - **WSGI module** (`django-platform`): Gunicorn `gthread` workers (threaded platform model)
  - **ASGI module** (`django-reactive`): Gunicorn with `UvicornWorker` (async event loop)

**Thread/Concurrency Models Implemented**:
1. **Platform Threads** (WSGI — `gthread`)
   - Gunicorn pre-fork multi-process model with threaded workers
   - Each worker process runs multiple OS threads
   - GIL limits true CPU parallelism within a single worker

2. **Reactive / Async** (ASGI — `UvicornWorker`)
   - Gunicorn pre-fork with Uvicorn ASGI workers
   - `asyncio` event loop per worker
   - Non-blocking I/O for async views

**Architecture**:
- Clean architecture / hexagonal: `api/` → `application/` → `infrastructure/` layering
- Ports-and-adapters cache abstraction (`CachePort` ABC → `CachetoolsAdapter` / `DictCacheAdapter`)
- OpenTelemetry SDK instrumentation via `opentelemetry-instrumentation-django`
- Pyroscope continuous profiling via `pyroscope-io` Python SDK
- `cachetools.TTLCache` with optional plain `dict` adapter to eliminate per-request `time.monotonic()` syscall

**Pros**:
- Enormous ecosystem, extensive documentation, massive community
- Both sync and async deployment models from the same framework
- Useful cross-language baseline for understanding runtime overhead
- Clean architecture demonstrates Python best practices (SOLID, ports-and-adapters)

**Cons**:
- CPython GIL severely limits per-process throughput (~1k RPS platform, ~0.5k reactive on 2 vCPUs)
- Orders of magnitude slower than JVM and Go implementations for this workload
- Multi-process model consumes more memory than JVM thread pools
- No native image / AOT compilation equivalent

---

## Observability Stack

### Grafana

**Official Site**: [https://grafana.com/](https://grafana.com/)

**Purpose**: Unified visualization and observability platform

**Features Used**:
- Dashboard provisioning
- Multiple data sources
- Explore interface
- Alerting (planned)

**Data Sources Configured**:
- Prometheus/Mimir (metrics)
- Loki (logs)
- Tempo (traces)
- Pyroscope (profiles)

**Dashboards**:
- Service overview
- JVM metrics
- HTTP metrics
- Custom queries

**Access**: [http://localhost:3000](http://localhost:3000)

### Loki

**Official Site**: [https://grafana.com/oss/loki/](https://grafana.com/oss/loki/)

**Purpose**: Log aggregation system

**Why Loki**:
- Label-based indexing (like Prometheus)
- Cost-effective storage
- Native Grafana integration
- LogQL query language

**Configuration Highlights**:
```yaml
ingester:
  chunk_idle_period: 5m
  max_chunk_age: 1h
  
limits_config:
  ingestion_rate_mb: 10
  ingestion_burst_size_mb: 20
```

**Query Examples**:
```logql
# All logs from service
{service_name="quarkus-jvm"}

# Error logs only
{service_name="quarkus-jvm"} |= "ERROR"

# Request duration parsing
{service_name="quarkus-jvm"} | json | duration > 100ms
```

### Tempo

**Official Site**: [https://grafana.com/oss/tempo/](https://grafana.com/oss/tempo/)

**Purpose**: Distributed tracing backend

The Compose stack runs Tempo {{TEMPO_VERSION}} in monolithic mode with local storage; Kafka is not required.
TraceQL metrics use the live-store and backend blocks, so the removed `local-blocks`
metrics-generator processor is not needed. Alloy continues to generate span metrics.

Tempo persists its WAL, blocks, and scheduler state in the Compose `tempo-data` named
volume mounted at `/var/tempo`. This keeps write-heavy storage on Docker's Linux
filesystem instead of a Windows bind mount. `data/tempo` is no longer used. The
volume survives container recreation; `docker compose down -v` deletes it along
with other project volumes.

For benchmark ingestion, the configuration retains the 200 MB/s allowance and
400 MB burst, removes the 10,000-live-trace count cap, and uses a bounded 512 MiB
live-trace payload buffer. This buffer is not a process memory limit. Eligible
traces drain to the WAL every second; blocks complete with four workers and a
50 MiB block threshold. `GOMEMLIMIT` defaults to a soft 4 GiB Go memory target;
override it with `TEMPO_GOMEMLIMIT` when changing the Docker VM memory budget.
Neither this target nor the payload buffer is a hard process memory limit.
Retention remains seven
days. Recent blocks remain queryable in the live-store for 20 minutes, covering
the 15-minute backend query boundary. Search and TraceQL metrics exclude the newest
30 seconds by default; trace-by-ID lookup can still retrieve recent ingested data.

These settings are a starting point, not a throughput guarantee. Keep the same
Tempo configuration and sampling across compared targets. Before accepting a run,
check `tempo_discarded_spans_total`,
`tempo_live_store_back_pressure_seconds_total`,
`tempo_live_store_complete_queue_length`, and Alloy's
`otelcol_exporter_queue_size`, `otelcol_exporter_send_failed_spans_total`, and
`otelcol_exporter_enqueue_failed_spans_total` (filter the Alloy metrics to its
Tempo exporter). Rising backpressure or a sustained queue means telemetry is
constraining the run. Avoid broad historical searches during measured load and
check Tempo CPU, memory, and disk capacity when increasing offered trace volume.

**Why Tempo**:
- Trace ID-based storage (no indexing required)
- Cost-effective
- TraceQL query language
- Exemplar support

**Features**:
- Trace ingestion via OTLP
- Tag-based search
- Service graph generation
- Metrics generation from traces

**Query Examples**:
```traceql
# Find slow requests
{ duration > 100ms }

# Specific service spans
{ service.name = "quarkus-jvm" }

# Error traces
{ status = error }
```

### Mimir

**Official Site**: [https://grafana.com/oss/mimir/](https://grafana.com/oss/mimir/)

**Purpose**: Long-term metrics storage (Prometheus-compatible)

**Why Mimir**:
- Horizontally scalable
- High availability
- Long-term storage
- PromQL compatible

**Metrics Collected**:
- HTTP request rate
- Request duration (histogram)
- JVM memory usage
- GC statistics
- Thread counts
- CPU usage

**Query Examples**:
```promql
# Request rate
rate(http_server_requests_seconds_count[5m])

# P99 latency
histogram_quantile(0.99, http_server_requests_seconds_bucket)

# Heap usage
jvm_memory_used_bytes{area="heap"}
```

### Pyroscope

**Official Site**: [https://grafana.com/oss/pyroscope/](https://grafana.com/oss/pyroscope/)

**Purpose**: Continuous profiling

**Why Pyroscope**:
- Low overhead profiling
- Flame graph visualization
- Time-based analysis
- Tag-based filtering

**Profiling Methods**:

1. **Java Agent** (JVM only)
   ```bash
   -javaagent:/opt/pyroscope-agent.jar
   ```
   - CPU profiling
   - Allocation profiling
   - Lock contention

2. **eBPF** (All services)
   - System-level profiling
   - No instrumentation required
   - Minimal overhead

3. **HTTP Scrape** (Pull model)
   - Endpoint-based collection
   - Flexible integration

**Profile Types**:
- CPU: Where time is spent
- Allocations: Memory allocation patterns
- Locks: Contention analysis

### Grafana Alloy

**Official Site**: [https://grafana.com/oss/alloy/](https://grafana.com/oss/alloy/)

**Purpose**: OpenTelemetry collector and distributor

**Why Alloy**:
- Unified telemetry collection
- Service discovery
- eBPF profiling support
- Efficient batching

**Components Used**:
- OTLP receiver (gRPC + HTTP)
- Batch processor
- OTLP exporters (to Loki, Tempo, Mimir)
- Pyroscope exporter

**Data Flow**:
```
Services → Alloy → {Loki, Tempo, Mimir, Pyroscope}
```

---

## Testing & Benchmarking

### wrk2

**Official Site**: [https://github.com/giltene/wrk2](https://github.com/giltene/wrk2)

**Purpose**: HTTP benchmarking with constant throughput

**Why wrk2 (vs. wrk, ab, etc.)**:
- Constant request rate (not open-loop)
- Coordinated omission correction
- Accurate latency measurements
- Lua scripting support

**Key Features**:
- Multi-threaded load generation
- Connection pooling
- Latency distribution (HDR histogram)
- Custom request scripting

**Typical Usage**:
```bash
wrk2 -t 8 -c 200 -d 180s -R 80000 --latency http://service:8080/hello/platform
```

**Output Metrics**:
- Requests per second (actual)
- Latency distribution (p50, p90, p99, p99.9, p99.99)
- Transfer rate
- Error rate

**Comparison to Alternatives**:

| Tool    | Type          | Coordinated Omission | Scripting |
|---------|---------------|----------------------|-----------|
| wrk2    | ✅ Fixed rate | ✅ Yes               | ✅ Lua    |
| wrk     | ❌ Open loop  | ❌ No                | ✅ Lua    |
| ab      | ❌ Open loop  | ❌ No                | ❌ No     |
| Gatling | ✅ Fixed rate | ✅ Yes               | ✅ Scala  |

### OpenTelemetry

**Official Site**: [https://opentelemetry.io/](https://opentelemetry.io/)

**Purpose**: Standardized telemetry instrumentation

**Why OpenTelemetry**:
- Vendor-neutral standard
- Auto-instrumentation
- Language-agnostic
- Future-proof

**Components**:
1. **SDK**: Embedded in services
2. **API**: Instrumentation interface
3. **Collector**: Data pipeline (Alloy)
4. **Protocol**: OTLP over gRPC

**Instrumentation Methods**:

**Java Agent** (JVM):
```bash
-javaagent:/opt/opentelemetry-javaagent.jar
```

**Native Dependency** (GraalVM):
```xml
<dependency>
    <groupId>io.opentelemetry</groupId>
    <artifactId>opentelemetry-api</artifactId>
</dependency>
```

**Signals Collected**:
- **Traces**: Request spans with context
- **Metrics**: Counters, gauges, histograms
- **Logs**: Structured logging with trace context

---

## Infrastructure & Deployment

### Docker

**Official Site**: [https://www.docker.com/](https://www.docker.com/)

**Purpose**: Containerization platform

**Why Docker**:
- Consistent environments
- Resource isolation
- Easy deployment
- Reproducible builds

**Images Used**:
- **gcr.io/distroless/base-debian13:nonroot**: Runtime Base for JVM Builds
- **container-registry-frankfurt.oracle.com/graalvm/native-image:{{JAVA_MAJOR_VERSION}}**: Native builds
- **grafana/grafana**: Visualization
- **grafana/loki**: Logs
- **grafana/tempo**: Traces
- **grafana/mimir**: Metrics
- **grafana/pyroscope**: Profiles
- **grafana/alloy**: Collector

**Multi-stage Builds**:
```dockerfile
# Stage 1: Build
FROM maven:{{MAVEN_VERSION}}-eclipse-temurin-{{JAVA_MAJOR_VERSION}}-noble AS builder
COPY . .
RUN mvn clean package

# Stage 2: Runtime
FROM gcr.io/distroless/java{{JAVA_MAJOR_VERSION}}-debian13:nonroot
COPY --from=builder /target/app.jar /app.jar
ENTRYPOINT ["java", "-jar", "/app.jar"]
```

### Docker Compose

**Official Site**: [https://docs.docker.com/compose/](https://docs.docker.com/compose/)

**Purpose**: Multi-container orchestration

**Why Docker Compose**:
- Declarative configuration
- Easy local development
- Service dependencies
- Network management

**Compose Features Used**:
- Profiles (OBS, SERVICES, CONTROL, RAIN_FIRE)
- Environment variables
- Volume management
- Network isolation
- Resource limits

**Example**:
```yaml
services:
  quarkus-jvm:
    build:
      context: ../services/java
      dockerfile: quarkus/jvm/Dockerfile
    container_name: quarkus-jvm
    environment:
      - JAVA_OPTS=-Xmx1g
    deploy:
      resources:
        limits:
          cpus: 2
          memory: 768M
```

---

## Development Tools

### Quality guards (linting / static analysis)

This repository treats code quality tooling as a first-class part of “production readiness”:

- **Oxlint**: Runs Next.js, React, TypeScript, import, and accessibility checks for the dashboard.
- **Oxfmt**: Provides deterministic formatting and a non-mutating dashboard format gate.
- **Checkstyle**: Enforces consistent style across Java services.
- **Ruff**: Fast Python linter and formatter enforcing PEP 8 across Django services.
- **Qodana**: Automated static analysis via GitHub Actions (see `qodana.yaml`).

### Maven

**Official Site**: [https://maven.apache.org/](https://maven.apache.org/)

**Purpose**: Build automation and dependency management

**Why Maven**:
- Standard Java build tool
- Dependency resolution
- Plugin ecosystem
- Multi-module support

**Key Plugins**:
- `spring-boot-maven-plugin`: Executable JAR
- `quarkus-maven-plugin`: Native builds
- `native-maven-plugin`: GraalVM compilation

### GraalVM

**Official Site**: [https://www.graalvm.org/](https://www.graalvm.org/)

**Purpose**: High-performance JDK and native compilation

**Why GraalVM**:
- Native image compilation
- Faster startup
- Lower memory footprint
- Ahead-of-time compilation

**Editions**:
- **Community**: Free, basic features
- **Enterprise**: G1 GC, better performance

**Native Image**:
```bash
native-image \
  -H:+StaticExecutableWithDynamicLibC \
  -H:+ReportExceptionStackTraces \
  -O3 \
  -jar application.jar
```

### Git

**Official Site**: [https://git-scm.com/](https://git-scm.com/)

**Purpose**: Version control

**Workflow**:
- Branching strategy
- Commit conventions
- Pull request process

---

## Libraries & Dependencies

### Caffeine Cache

**Official Site**: [https://github.com/ben-manes/caffeine](https://github.com/ben-manes/caffeine)

**Purpose**: High-performance Java caching library

**Why Caffeine**:
- Non-blocking operations
- High throughput
- Low latency
- Window TinyLFU eviction

**Configuration**:
```java
Cache<String, String> cache = Caffeine.newBuilder()
   .maximumSize(50000)
   .expireAfterWrite(Duration.ofDays(1))
   .build();
```

### cachetools (Python)

**Official Site**: [https://github.com/tkem/cachetools](https://github.com/tkem/cachetools)

**Purpose**: In-memory caching library for Python

**Why cachetools**:
- Drop-in replacement for `functools.lru_cache` with TTL and size-based eviction
- Used in Django benchmark services as the default cache backend
- Pluggable via the `CachePort` abstraction (can be swapped for a plain `dict` to eliminate per-request `time.monotonic()` syscall overhead)

**Configuration**:
```powershell
cache = TTLCache(maxsize=50_000, ttl=86_400)
```

### Reactor (Spring)

**Official Site**: [https://projectreactor.io/](https://projectreactor.io/)

**Purpose**: Reactive programming library

**Features**:
- Non-blocking streams
- Backpressure support
- Scheduler abstraction

### Mutiny (Quarkus)

**Official Site**: [https://smallrye.io/smallrye-mutiny/](https://smallrye.io/smallrye-mutiny/)

**Purpose**: Reactive programming for Quarkus

**Features**:
- Simple API
- Uni and Multi types
- Excellent Quarkus integration

---

## Technology Stack Summary

| Layer             | Category           | Technology                 | Version                 | Purpose / Role                                                       |
|-------------------|--------------------|----------------------------|-------------------------|----------------------------------------------------------------------|
| **Execution**     | Runtime            | Java (Eclipse Temurin)     | {{JAVA_MAJOR_VERSION}}                  | Primary JVM runtime for backend services under benchmark             |
| **Execution**     | Runtime            | GraalVM                    | {{JAVA_MAJOR_VERSION}}.{{JAVA_MINOR_PATCH_VERSION}}                  | Native image compilation for startup and memory footprint benchmarks |
| **Execution**     | Runtime            | Go                         | {{GO_VERSION}}          | High-performance baseline services for comparison                    |
| **Execution**     | Runtime            | Python (CPython)           | {{PYTHON_VERSION}}      | Interpreted runtime for Django benchmark services                    |
| **Execution**     | Server             | Gunicorn                   | {{GUNICORN_VERSION}}                  | Production WSGI/ASGI process manager for Django benchmark services   |
| **Execution**     | Runtime            | Node.js                    | {{NODE_MAJOR_VERSION}}.{{NODE_MINOR_PATCH_VERSION}}                 | Frontend tooling and SSR runtime                                     |
| **Backend**       | Framework          | Spring Boot                | {{SPRING_BOOT_VERSION}} | Enterprise Java baseline framework                                   |
| **Backend**       | Framework          | Quarkus                    | {{QUARKUS_VERSION}}     | Cloud-native Java framework (JVM + native image focus)               |
| **Backend**       | Framework          | Micronaut                  | {{MICRONAUT_VERSION}}   | Compile-time optimized JVM microservices framework                   |
| **Backend**       | Framework          | Helidon SE                 | {{HELIDON_VERSION}}     | Lightweight Java microservices (programmatic routing)                |
| **Backend**       | Framework          | Helidon MP                 | {{HELIDON_VERSION}}     | MicroProfile-compliant Java microservices (CDI + JAX-RS)             |
| **Backend**       | Framework          | SparkJava (Zoomba fork)    | {{SPARK_VERSION}}       | Minimal HTTP server (virtual-thread friendly)                        |
| **Backend**       | Framework          | Javalin                    | {{JAVALIN_VERSION}}     | Lightweight REST server                                              |
| **Backend**       | Framework          | Dropwizard                 | {{DROPWIZARD_VERSION}}  | Production-ready RESTful web services (Jetty + Jersey + Jackson)     |
| **Backend**       | Framework          | Vert.x                     | {{VERTX_VERSION}}       | Reactive, event-driven applications on the JVM (Netty)               |
| **Backend**       | Framework          | Pekko                      | {{PEKKO_VERSION}}       | Reactive HTTP toolkit on the Pekko actor system (Apache)             |
| **Backend**       | Framework          | Django                     | {{DJANGO_VERSION}}      | Python web framework (WSGI platform + ASGI reactive)                 |
| **Frontend**      | Framework          | Next.js                    | {{NEXTJS_VERSION}}                  | SSR frontend and control dashboard                                   |
| **Frontend**      | Library            | React                      | {{REACT_VERSION}}                  | UI rendering layer                                                   |
| **Frontend**      | Language           | TypeScript                 | {{TYPESCRIPT_VERSION}}                   | Native checker and type-safe dashboard development                   |
| **Frontend**      | UI Library         | Material UI (MUI)          | {{MUI_VERSION}}                   | Component library and theming                                        |
| **Observability** | Visualization      | Grafana                    | {{GRAFANA_VERSION}}                  | Metrics, logs, traces dashboards                                     |
| **Observability** | Logs               | Loki                       | {{LOKI_VERSION}}                   | Log aggregation                                                      |
| **Observability** | Tracing            | Tempo                      | {{TEMPO_VERSION}}                   | Distributed tracing backend                                          |
| **Observability** | Metrics            | Mimir                      | {{MIMIR_VERSION}}                   | Long-term metrics storage                                            |
| **Observability** | Profiling          | Pyroscope                  | {{PYROSCOPE_VERSION}}                   | Continuous CPU and memory profiling                                  |
| **Observability** | Collection         | Grafana Alloy              | {{ALLOY_VERSION}}                  | Unified telemetry collection pipelines                               |
| **Telemetry**     | Instrumentation    | OpenTelemetry SDK          | 1.68.0                  | Manual metrics, logs, and traces instrumentation                     |
| **Telemetry**     | Instrumentation    | OpenTelemetry Distribution | 2.34.0                  | Auto-instrumentation and exporters                                   |
| **Performance**   | Cache              | Caffeine                   | 3.3.1                   | High-performance in-memory caching (Java)                            |
| **Performance**   | Cache              | cachetools                 | {{CACHETOOLS_VERSION}}                   | In-memory caching (Python)                                           |
| **Platform**      | Container Runtime  | Docker Engine              | 24+                     | Container runtime for reproducible benchmarks                        |
| **Platform**      | Orchestration      | Docker Compose             | v2                      | Local multi-service orchestration                                    |
| **Platform**      | Tooling            | Docker CLI                 | {{DOCKER_CLI_VERSION}}   | Image build and lifecycle management                                 |
| **Build**         | Build Tool         | Maven                      | {{MAVEN_VERSION}}                  | Java build and dependency management                                 |
| **Build**         | Build Tool         | pip-compile                | Latest                  | Python dependency pinning and resolution                             |
| **Build**         | Package Manager    | npm                        | 12.2.3                  | Frontend dependency management                                       |
| **Quality**       | Linter / Formatter | Ruff                       | {{RUFF_VERSION}}        | Python linting and code formatting                                   |
| **Quality**       | Linter             | Oxlint                     | {{OXLINT_VERSION}}                  | Next.js dashboard static analysis                                    |
| **Quality**       | Formatter          | Oxfmt                      | {{OXFMT_VERSION}}                  | Next.js dashboard formatting                                         |
| **Testing**       | Load Testing       | wrk2                       | Latest                  | Deterministic HTTP benchmarking                                      |
| **Testing**       | Unit / Integration | JUnit                      | 6.1.3                   | JVM unit and integration testing                                     |
| **Testing**       | Frontend Testing   | Vitest                     | {{VITEST_VERSION}}                   | Frontend unit testing                                                |

---

## Further Reading

### Official Documentation
- [Spring Boot Reference](https://docs.spring.io/spring-boot/docs/current/reference/html/)
- [Quarkus Guides](https://quarkus.io/guides/)
- [Micronaut Documentation](https://docs.micronaut.io/latest/guide/)
- [Helidon Documentation](https://helidon.io/docs/latest/)
- [SparkJava Documentation](https://sparkjava.com/documentation)
- [Javalin Documentation](https://javalin.io/documentation)
- [Dropwizard Documentation](https://www.dropwizard.io/en/latest/)
- [Vert.x Documentation](https://vertx.io/docs/)
- [Pekko Documentation](https://pekko.apache.org/docs/pekko-http/current/)
- [Django Documentation](https://docs.djangoproject.com/)
- [Grafana Documentation](https://grafana.com/docs/)
- [OpenTelemetry Docs](https://opentelemetry.io/docs/)
- [Docker Documentation](https://docs.docker.com/)

### Community Resources
- [Spring Blog](https://spring.io/blog)
- [Quarkus Blog](https://quarkus.io/blog/)
- [Micronaut Blog](https://micronaut.io/blog/)
- [Helidon Blog](https://medium.com/helidon)
- [Pekko Blog](https://pekko.apache.org/blog.html)
- [Grafana Blog](https://grafana.com/blog/)
- [CNCF Projects](https://www.cncf.io/projects/)

### Learning Paths
- [Grafana Fundamentals](https://grafana.com/tutorials/grafana-fundamentals/)
- [OpenTelemetry Bootcamp](https://opentelemetry.io/docs/demo/)
- [Docker Getting Started](https://docs.docker.com/get-started/)

---

**Next**: [Getting Started](https://george-c-odes.github.io/Observability-Benchmarking/docs/getting-started) | [Architecture](https://george-c-odes.github.io/Observability-Benchmarking/docs/architecture) | [Benchmarking](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking) | [Adding a Service](https://george-c-odes.github.io/Observability-Benchmarking/docs/adding-a-service)
