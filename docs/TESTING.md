<!-- Generated from `docs/TESTING.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `docs/TESTING.md` directly. -->

# Comprehensive Testing Guide

> Complete guide to unit tests, integration tests, and observability validation for the Observability Benchmarking project.

## Table of Contents

- [Overview](#overview)
- [Test Architecture](#test-architecture)
- [Unit Tests](#unit-tests)
  - [Java Services](#java-services)
  - [Go Service](#go-service)
  - [Python Service (Django)](#python-service-django)
- [Integration Tests](#integration-tests)
- [Observability Testing](#observability-testing)
- [Performance Testing](#performance-testing)
- [Code Coverage](#code-coverage)
  - [Java — JaCoCo](#java--jacoco)
  - [Next.js Dashboard — Vitest + v8](#nextjs-dashboard--vitest--v8)
  - [Codecov (repo-wide visibility)](#codecov-repo-wide-visibility)
  - [Go — native `go test` coverage](#go--native-go-test-coverage)
  - [Python — coverage.py](#python--coveragepy)
- [CI/CD Integration](#cicd-integration)
- [Troubleshooting](#troubleshooting)
- [Best Practices](#best-practices)

## Overview

The project implements a comprehensive testing strategy covering:

1. **Unit Tests**: Validate individual REST endpoints and service logic
2. **Integration Tests**: Verify deployment setup and inter-service communication
3. **Observability Tests**: Validate metrics, traces, and logs functionality
4. **Performance Tests**: Basic smoke tests for throughput validation

### Test Coverage Summary

| Component      | Unit Tests    | Integration Tests  | Observability Tests |
|----------------|---------------|--------------------|---------------------|
| Quarkus JVM    | ✅ 18 tests   | ✅ Covered         | ✅ Metrics/Traces   |
| Spring Tomcat  | ✅ 30 tests   | ✅ Covered         | ✅ Metrics/Traces   |
| Spring Netty   | ✅ 16 tests   | ✅ Covered         | ✅ Metrics/Traces   |
| Micronaut JVM  | ✅ 15 tests   | ✅ Covered         | ✅ Metrics/Traces   |
| Helidon SE JVM | ✅ 6 tests    | ✅ Covered         | ✅ Metrics/Traces   |
| Helidon MP JVM | ✅ 6 tests    | ✅ Covered         | ✅ Metrics/Traces   |
| Spark JVM      | ✅ 61 tests   | ✅ Covered         | ✅ Metrics/Traces   |
| Javalin JVM    | ✅ 50 tests   | ✅ Covered         | ✅ Metrics/Traces   |
| Dropwizard JVM | ✅ 50 tests   | ✅ Covered         | ✅ Metrics/Traces   |
| Vert.x JVM     | ✅ 42 tests   | ✅ Covered         | ✅ Metrics/Traces   |
| Pekko JVM      | ✅ 32 tests   | ✅ Covered         | ✅ Metrics/Traces   |
| Go Fiber       | ✅ 12 tests   | ✅ Covered         | ✅ Metrics/Traces   |
| Django (Py)    | ✅ 39 tests   | ✅ Covered         | ✅ Metrics/Traces   |
| **Total**      | **377 tests** | **100+ scenarios** | **Full stack**      |

## Test Architecture

### Testing Stack

**Java (Quarkus)**
- Testing Framework: JUnit 6
- HTTP Testing: RestAssured
- Test Profile: `@QuarkusTest`
- Metrics: Micrometer (OpenTelemetry SDK)

**Java (Spring Boot)**
- Testing Framework: JUnit 6
- HTTP Testing: MockMvc (Tomcat), WebTestClient (Netty)
- Test Context: `@SpringBootTest`
- Metrics: Micrometer (OpenTelemetry Java Agent)

**Java (Micronaut)**
- Testing Framework: JUnit 6
- HTTP Testing: Micronaut `@MicronautTest` + HTTP Client
- Test Context: `@MicronautTest`
- Metrics: Micrometer (OpenTelemetry)

**Java (Helidon SE)**
- Testing Framework: JUnit 6
- HTTP Testing: Helidon WebClient / direct HTTP
- Metrics: Micrometer (OpenTelemetry)

**Java (Helidon MP)**
- Testing Framework: JUnit 6
- HTTP Testing: JAX-RS Client
- Metrics: Micrometer (OpenTelemetry)

**Java (Spark)**
- Testing Framework: JUnit 6
- HTTP Testing: Direct HTTP and unit tests
- Metrics: Micrometer (OpenTelemetry Java Agent)

**Java (Javalin)**
- Testing Framework: JUnit 6
- HTTP Testing: Direct HTTP and unit tests
- Metrics: Micrometer (OpenTelemetry Java Agent)

**Java (Dropwizard)**
- Testing Framework: JUnit 6
- HTTP Testing: JAX-RS resource testing
- Metrics: Micrometer (OpenTelemetry Java Agent)

**Java (Vert.x)**
- Testing Framework: JUnit 6
- HTTP Testing: Embedded Vert.x HTTP server + Java HttpClient
- Metrics: Micrometer (OpenTelemetry)

**Java (Pekko)**
- Testing Framework: JUnit 6
- HTTP Testing: Embedded Pekko HTTP server + Java HttpClient
- Metrics: Micrometer (OpenTelemetry Java Agent)

**Go**
- Testing Framework: Go testing package
- HTTP Testing: httptest + Fiber Test
- Observability: OpenTelemetry Go SDK

**Python (Django)**
- Testing Framework: Django test runner (unittest-based)
- HTTP Testing: Django `RequestFactory` + `Client`
- Observability: OpenTelemetry Python SDK
- Tests located in: `services/python/django/gunicorn/common/src/obbench_django_common/tests/`

**Integration**
- Tool: Bash script (`run-integration-tests.sh`)
- HTTP Client: curl
- Exit Codes: Standard (0=success, 1=failure)
- Output: Colored terminal output with detailed reporting

## Unit Tests

### Java Services

#### Version Requirements

```
Java: 25 (Amazon Corretto or Eclipse Temurin; patch determined by the selected JDK image)
Maven: 3.9+
Spring Boot: 4.2.1 (3.5.16 also supported)
Quarkus: 4.0.2.1
```

> **Important**: Java 25 is required. If you have a different version, use Docker builds (see below).

#### Test Structure

All Java unit tests follow a consistent pattern:

```
services/java/
├── quarkus/jvm/src/test/java/
│   └── HelloResourceTest.java, HelloResourceObservabilityTest.java
├── spring/jvm/tomcat/src/test/java/
│   └── HelloPlatformControllerTest.java, HelloPlatformControllerObservabilityTest.java,
│       HelloVirtualControllerTest.java, HelloVirtualControllerObservabilityTest.java
├── spring/jvm/netty/src/test/java/
│   └── HelloReactiveControllerTest.java, HelloReactiveControllerObservabilityTest.java
├── micronaut/jvm/src/test/java/
│   └── HelloControllerTest.java, MetricsWiringTest.java
├── helidon/se/jvm/src/test/java/
│   └── HelloRoutingTest.java, HelloServiceTest.java
├── helidon/mp/jvm/src/test/java/
│   └── HelloResourceTest.java, HelloServiceTest.java
├── spark/jvm/src/test/java/
│   └── HelloRoutesTest.java, HelloServiceTest.java, CacheProviderTest.java,
│       MetricsProviderTest.java, ServiceConfigTest.java
├── javalin/jvm/src/test/java/
│   └── HelloRoutesTest.java, HelloServiceTest.java, CacheProviderTest.java,
│       MetricsProviderTest.java, ServiceConfigTest.java
├── dropwizard/jvm/src/test/java/
│   └── HelloResourceTest.java, HelloServiceTest.java, CacheProviderTest.java,
│       MetricsProviderTest.java, ServiceConfigTest.java
├── vertx/jvm/src/test/java/
│   └── HelloModeTest.java, HelloServiceTest.java, CacheProviderTest.java,
│       MetricsProviderTest.java, ServiceConfigTest.java, HelloRoutesTest.java,
│       HttpServerVerticleTest.java
└── pekko/jvm/src/test/java/
    └── HelloRoutesTest.java, HelloServiceTest.java, HelloModeTest.java,
        CacheProviderTest.java, MetricsProviderTest.java, ServiceConfigTest.java
```

#### Running Quarkus Tests

```bash
cd services/java/quarkus/jvm
mvn clean test
```

**Test Coverage**:
- ✅ Platform threads (`/hello/platform`)
- ✅ Virtual threads (`/hello/virtual`)
- ✅ Reactive (Mutiny) (`/hello/reactive`)
- ✅ Query parameters (`sleep`, `log`)
- ✅ Content-Type validation (application/json)
- ✅ Response body validation

**Example Test**:
```java
@Test
public void testPlatformEndpoint() {
    given()
        .when().get("/hello/platform")
        .then()
        .statusCode(200)
        .contentType(ContentType.JSON)
        .body(containsString("Hello from Quarkus platform REST"));
}
```

**Key Features Tested**:
- Quarkus OpenTelemetry SDK integration (not Java agent)
- Micrometer metrics with custom counter (`hello.request.count`)
- Caffeine cache initialization (50,000 entries)
- Thread model validation

#### Running Spring Boot Tomcat Tests

```bash
cd services/java/spring/jvm/tomcat
mvn clean test
```

**Test Coverage**:
- ✅ Platform threads (`/hello/platform`)
- ✅ Virtual threads (`/hello/virtual`)
- ✅ Query parameters (`sleep`, `log`)
- ✅ MockMvc integration
- ✅ Auto-configuration validation

**Example Test**:
```java
@Test
public void testPlatformEndpoint() throws Exception {
    mockMvc.perform(get("/hello/platform"))
        .andExpect(status().isOk())
        .andExpect(content().contentType(MediaType.APPLICATION_JSON))
        .andExpect(content().string(containsString("Hello from Boot platform REST")));
}
```

**Key Features Tested**:
- Spring Boot 4.2.1 with OpenTelemetry Java Agent
- Micrometer metrics integration
- Platform vs. Virtual thread behavior
- POM refactoring (no parent dependency)

#### Running Spring Boot Netty Tests

```bash
cd services/java/spring/jvm/netty
mvn clean test
```

**Test Coverage**:
- ✅ Reactive endpoint (`/hello/reactive`)
- ✅ WebFlux with WebTestClient
- ✅ Reactor Netty integration
- ✅ Non-blocking I/O validation

**Example Test**:
```java
@Test
public void testReactiveEndpoint() {
    webTestClient.get()
        .uri("/hello/reactive")
        .exchange()
        .expectStatus().isOk()
        .expectHeader().contentType(MediaType.APPLICATION_JSON)
        .expectBody(String.class)
        .value(body -> assertThat(body).contains("Hello from Boot reactive REST"));
}
```

**Key Features Tested**:
- Spring WebFlux reactive programming model
- Netty event loop configuration
- Reactor context propagation

#### Running All Java Tests

```bash
# From project root
cd services/java/quarkus/jvm && mvn test && cd -
cd services/java/spring/jvm/tomcat && mvn test && cd -
cd services/java/spring/jvm/netty && mvn test && cd -
cd services/java/micronaut/jvm && mvn test && cd -
cd services/java/helidon/se/jvm && mvn test && cd -
cd services/java/helidon/mp/jvm && mvn test && cd -
cd services/java/spark/jvm && mvn test && cd -
cd services/java/javalin/jvm && mvn test && cd -
cd services/java/dropwizard/jvm && mvn test && cd -
cd services/java/vertx/jvm && mvn test && cd -
cd services/java/pekko/jvm && mvn test && cd -
```

#### Docker-Based Testing (Recommended)

Build and test with Docker to ensure the correct Java version. Docker builds run tests automatically as part of the Maven build process.

> **See [services/README.md](../services/README.md)** for the full list of Docker build commands for all services (JVM and Native).

### Go Service

#### Version Requirements

```
Go: 1.27.5+
Fiber: v3.8.0
OpenTelemetry: Latest stable
```

#### Test Structure

```
services/go/enhanced/internal/handlers/hello_test.go
services/go/enhanced/internal/cache/cache_test.go
services/go/simple/cmd/server/main_test.go
```

#### Running Go Tests

```bash
# Enhanced module
cd services/go/enhanced

# Download dependencies (first time only)
go mod download

# Lint + vet
golangci-lint run
go vet ./...

# Match the quality workflow
go test ./... -race -count=1
go build ./cmd/server

# Optional CI parity for the non-blocking vuln scan
go install golang.org/x/vuln/cmd/govulncheck@latest
govulncheck ./...

# Run tests with coverage summary
go test ./... -race -count=1 -coverprofile=coverage.out -covermode=atomic
go tool cover -func=coverage.out
go tool cover -html=coverage.out -o coverage.html

# Run a focused handler test
# (the enhanced service exercises the /hello/virtual endpoint)
go test ./... -run TestVirtual_Defaults -v
```

```bash
# Simple module
cd services/go/simple

go mod download
golangci-lint run
go vet ./...
go test ./... -race -count=1
go build ./cmd/server
go install golang.org/x/vuln/cmd/govulncheck@latest
govulncheck ./...
go test ./... -race -count=1 -coverprofile=coverage.out -covermode=atomic
go tool cover -func=coverage.out
go tool cover -html=coverage.out -o coverage.html
```

**Test Coverage (Enhanced)**:
- ✅ HTTP endpoint (`/hello/virtual`)
- ✅ Query parameters (`sleep`, `log`) including bad-parameter validation (400)
- ✅ Cache implementations and basic hit/miss behavior
- ✅ OpenTelemetry wiring (uses noop providers in unit tests for determinism)
- ✅ Fiber framework integration

**Test Coverage (Simple)**:
- ✅ HTTP endpoint (`/hello/virtual`)
- ✅ Cache initialization and lookup
- ✅ 404 path when the cache is empty
- ✅ `PORT` resolution and boot logging
- ✅ `runWithContext` success path plus boot failure paths
- ✅ OTel meter and tracer provider initialization
- ✅ Fiber framework integration

**Example Test Output**:
```
=== RUN   TestVirtual_Defaults
--- PASS: TestVirtual_Defaults (0.00s)
=== RUN   TestVirtual_LogEnabled
--- PASS: TestVirtual_LogEnabled (0.00s)
=== RUN   TestVirtual_Sleep
--- PASS: TestVirtual_Sleep (1.00s)
=== RUN   TestVirtual_BadParams
--- PASS: TestVirtual_BadParams (0.00s)
PASS
ok      hello/internal/handlers  1.0s
```

**Key Features Tested**:
- Fiber web framework routing and request testing via `httptest`
- OpenTelemetry SDK usage (but unit tests use noop providers)
- Custom metric counter (`hello.request.count`) (exported via observable counter)
- Cache behavior across different implementations

**Makefile shortcuts**:

```bash
cd services/go/enhanced
make lint
make test
make coverage

cd ../simple
make lint
make test
make coverage
```

**Note**: The Go module name is `hello` (see `services/go/enhanced/go.mod`), so `go test` output uses `hello/...` package paths.

### Python Service (Django)

#### Version Requirements

```
Python: 3.13+
Django: 6.0+
OpenTelemetry: Latest stable
```

#### Test Structure

```
services/python/django/gunicorn/common/src/obbench_django_common/tests/
├── test_views.py           # 6 tests  - endpoint behavior
├── test_hello_service.py   # 2 tests  - service logic
├── test_cache_factory.py   # 3 tests  - cache initialization
├── test_boot.py            # 3 tests  - bootstrap delegation and error flow
├── test_otel_setup.py      # 18 tests - OTel lifecycle + suppression logic
├── test_otel_metrics.py    # 2 tests  - metrics registration + retry behavior
├── test_pyroscope_setup.py # 4 tests  - profiling setup + failure handling
└── test_log_formatter.py   # 1 test   - log format validation
```

#### Running Django Tests

Tests use Django's built-in test runner (`unittest`-based). They require a
Django `manage.py` entry-point, so run from either the **WSGI** or **ASGI**
module directory (both share the same common test suite):

```bash
# From the repository root — run all common tests via the WSGI module
cd services/python/django/gunicorn/WSGI
OTEL_SDK_DISABLED=true python manage.py test obbench_django_common.tests --verbosity=2
cd -

# Or via the ASGI module
cd services/python/django/gunicorn/ASGI
OTEL_SDK_DISABLED=true python manage.py test obbench_django_common.tests --verbosity=2
cd -
```

> **Note:** `OTEL_SDK_DISABLED=true` prevents the OpenTelemetry SDK from
> attempting to connect to a collector during tests.  This is the same
> command the Dockerfiles execute at build time.

#### Matching the Django CI workflows locally

The Django repository automation is split across three workflows:

- `.github/workflows/django_python_quality.yml` — syntax checks, Ruff lint/format, `manage.py check`, shared unit tests, and Qodana
- `.github/workflows/django_python_coverage.yml` — `coverage.py` runs for the WSGI and ASGI runtimes, GitHub Step Summary coverage tables, HTML/XML artifacts, and Codecov upload
- `.github/workflows/django_images.yml` — builds both images from the Compose definition, then checks the interpreter version, the endpoint, and that Pyroscope receives CPU profiles labelled with the request span. Run it locally with `node scripts/ci/django-image-smoke.mjs platform` (or `reactive`); it needs Docker and Node.js. If the Docker CLI is not in a standard location, set `DOCKER_CLI` to its absolute path

The quality workflow does more than execute tests:

1. Runs syntax checks, prints the Ruff version for visibility, then runs Ruff lint and format checks for the shared `common` package.
2. Installs the shared package into each runtime module environment.
3. Prints the Ruff version, runs module syntax checks, Ruff lint and format checks, `python manage.py check`, and the shared test suite.

Use the following sequence when you want to reproduce the CI gates locally:

```bash
# Shared package checks
cd services/python/django/gunicorn/common
python -m compileall src
python -m ruff --version
python -m ruff check .
python -m ruff format --check .

# WSGI module checks
cd ../WSGI
python -m pip install ../common -r requirements.txt -r requirements-dev.txt
python -m compileall manage.py hello_project gunicorn.conf.py
python -m ruff --version
python -m ruff check .
python -m ruff format --check .
python manage.py check
OTEL_SDK_DISABLED=true python manage.py test obbench_django_common.tests --verbosity=2

# ASGI module checks
cd ../ASGI
python -m pip install ../common -r requirements.txt -r requirements-dev.txt
python -m compileall manage.py hello_project gunicorn.conf.py
python -m ruff --version
python -m ruff check .
python -m ruff format --check .
python manage.py check
OTEL_SDK_DISABLED=true python manage.py test obbench_django_common.tests --verbosity=2
```

`services/python/django/README.md` includes PowerShell-friendly equivalents for
the same flow.

#### Matching the Django coverage workflow locally

The coverage workflow uses `coverage.py` with branch coverage and counts both the runtime module directory (`manage.py`, `gunicorn.conf.py`, `hello_project/**`) and the shared package under `common/src/obbench_django_common`.

```bash
# WSGI coverage
python -m pip install coverage[toml]
python -m pip install -e services/python/django/gunicorn/common \
  -r services/python/django/gunicorn/WSGI/requirements.txt \
  -r services/python/django/gunicorn/WSGI/requirements-dev.txt
OTEL_SDK_DISABLED=true PYROSCOPE_ENABLED=false \
  COVERAGE_FILE=services/python/django/gunicorn/WSGI/.coverage \
  python -m coverage run --branch \
    --source="services/python/django/gunicorn/WSGI,services/python/django/gunicorn/common/src/obbench_django_common" \
    --omit="*/tests/*,*/obbench_django_common/application/port/cache_port.py" \
    services/python/django/gunicorn/WSGI/manage.py test obbench_django_common.tests --verbosity=2
python -m coverage report -m

# ASGI coverage
python -m pip install coverage[toml]
python -m pip install -e services/python/django/gunicorn/common \
  -r services/python/django/gunicorn/ASGI/requirements.txt \
  -r services/python/django/gunicorn/ASGI/requirements-dev.txt
OTEL_SDK_DISABLED=true PYROSCOPE_ENABLED=false \
  COVERAGE_FILE=services/python/django/gunicorn/ASGI/.coverage \
  python -m coverage run --branch \
    --source="services/python/django/gunicorn/ASGI,services/python/django/gunicorn/common/src/obbench_django_common" \
    --omit="*/tests/*,*/obbench_django_common/application/port/cache_port.py" \
    services/python/django/gunicorn/ASGI/manage.py test obbench_django_common.tests --verbosity=2
python -m coverage report -m
```

> `services/python/django/README.md` includes PowerShell-friendly commands and the Windows-specific `pyroscope*` dependency filtering needed for local runs.

**Test Coverage**:
- ✅ HTTP endpoints (`/hello/platform`, `/hello/reactive`)
- ✅ Service logic and response format
- ✅ Cache factory initialization
- ✅ Bootstrap wiring and observability delegation
- ✅ OpenTelemetry SDK setup, shutdown, and suppression logic
- ✅ OpenTelemetry metric registration and retry behavior
- ✅ Pyroscope profiling setup and failure handling
- ✅ Log formatting
- ✅ OpenTelemetry wiring and test-safe disable path
- ✅ Runtime entrypoints (`manage.py`, `hello_project/wsgi.py`, `hello_project/asgi.py`)
- ✅ Gunicorn hook/config helpers (`post_fork`, `worker_exit`, env parsing)

**Key Features Tested**:
- Django request/response lifecycle
- WSGI (platform) and ASGI (reactive) modes
- Startup / post-fork observability initialization behavior
- OpenTelemetry Python SDK integration and guarded optional setup
- Custom metric counter registration, retry, and cache behavior

### Next.js Dashboard

#### Version Requirements

```
Node.js: 22.12+
Next.js: 16.5.3
React: 19.3.1
TypeScript: 7.1.2
Vitest: 5.1.2
@vitest/coverage-v8: 5.1.2
Oxlint: 1.100.0
Oxfmt: 0.85.0
```

#### Test Structure

The dashboard uses a dual-environment Vitest configuration:

| Config File                | Environment | Tests Covered                                            |
|----------------------------|-------------|----------------------------------------------------------|
| `vitest.config.node.mts`   | `node`      | `lib/**/*.test.{ts,tsx}`, `app/api/**/*.test.*`          |
| `vitest.config.dom.mts`    | `jsdom`     | `app/components/**/*.test.*`, `app/hooks/**/*.test.*`    |
| `vitest.config.shared.mts` | —           | Shared resolve aliases, pool settings, coverage excludes |

The split keeps Node-only tests fast (no jsdom overhead) while React component and hook tests get a proper DOM environment via jsdom and React Testing Library.

The `.mts` configs use explicit import extensions for Vite's native ESM loader,
without changing the dashboard's package-wide module type. `isolate: true` stays
explicit because tests use module mocks and global state. Vitest's suggestion to
disable isolation is a performance estimate, not a correctness warning;
`clearMocks` alone does not reset module caches, implementations, or globals.

Vitest 5 clears mock call history before each test by default. The shared
configuration keeps `clearMocks: true` explicit: tests must establish their own
call expectations and cannot depend on calls from module setup or earlier tests.
This clears call history without resetting mock implementations.

#### Shared Test Helpers (`__tests__/_helpers/`)

| Helper                         | Purpose                                                                           |
|--------------------------------|-----------------------------------------------------------------------------------|
| `mocks.ts`                     | Reference mock factory objects (`CLIENT_LOGGER_MOCK`, `SERVER_LOGGER_MOCK`, etc.) |
| `consoleSpy.ts`                | `silenceConsole()` — spies on all four `console.*` methods                        |
| `storage.ts`                   | `createMockStorage()` — in-memory `Storage` stub                                  |
| `useJobRunner.test-helpers.ts` | `MockEventSource`, `MockBroadcastChannel`, `installMockGlobals`                   |

#### Running Dashboard Tests

```bash
cd utils/nextjs-dash
npm ci

# Run all tests (node + dom)
npm test

# Run only node-environment tests (API routes, lib utilities)
npm run test:node

# Run only DOM-environment tests (React components, hooks)
npm run test:dom

# Watch mode (DOM tests)
npm run test:watch

# With coverage
npm run test:coverage

# Run the fail-fast Node + DOM sequence
npm run test:fast
```

#### Full Quality Gate (matching CI)

The CI workflow (`.github/workflows/nextjs_dash_quality.yml`) runs the full quality gate sequence:

```bash
npm run format:check  # Oxfmt non-mutating format gate
npm run lint          # Oxlint with warnings denied
npm run typecheck     # Generate Next.js route types, then tsc --noEmit
npm run test:coverage:node # Vitest node environment with coverage
npm run test:coverage:dom  # Isolated VM workers with jsdom and coverage
npm run test:coverage:check # Combined weighted coverage gate
node --test ../../scripts/pages/generate-nextjs-quality-report.test.mjs
npm run build:compile # Compile after explicit gates; local npm run build includes verify
```

**Test Coverage**:
- ✅ API route handlers (proxy logic, health endpoints)
- ✅ Library utilities and runtime config types
- ✅ React hooks (runtime config, job runner, SSE orchestrator restart simulation)
- ✅ React components (service health, script runner, env editor, client home shell, logs UI, benchmark targets)
- ✅ Server-side route wrapper (logging, request context, error handling)

**Key Features Tested**:
- Next.js API route proxy behavior
- React Testing Library + jsdom for component tests
- Hook lifecycle (useRuntimeConfig factory, useJobRunner)
- SSE stream error handling and orchestrator restart simulation
- Material-UI component integration
- Tab navigation, lazy loading, and localStorage persistence (ClientHome)
- Environment variable parsing, FYI-readonly fields, save/reload (EnvEditor)
- Script categorization, execution flow, status chips, and SSE states (ScriptRunner)
- Server-side route wrapper request context, logging, and error handling (routeWrapper)

## Integration Tests

Integration tests validate the entire deployment stack, including Docker containers, networking, and observability components.

### Location

```
integration-tests/
├── run-integration-tests.sh    # Main test script
└── README.md                    # Detailed documentation
```

### Prerequisites

Before running integration tests:

1. **Docker & Docker Compose**
   ```bash
   docker --version  # 20.10+
   docker compose version  # 2.0+
   ```

2. **Required Tools**
   ```bash
   curl --version
   jq --version  # Optional, for JSON parsing
   ```

3. **Port Availability**
   Ensure these ports are free:
   - 8080-8101: Java Service ports
   - 9080-9081: Go Service ports
   - 9090-9091: Django (Python) Service ports
   - 3000: Grafana
   - 3001: NextJS Dash
   - 4317, 4318: OTLP endpoints

### Starting Services

```bash
# Start all services and observability stack
docker compose \
  --project-directory compose \
  --profile=OBS \
  --profile=SERVICES \
  up --build -d

# Check service status
docker compose --project-directory compose ps

# View logs
docker compose --project-directory compose logs -f quarkus-jvm
```

**Wait Time**: Allow 30–60 seconds for all services to initialize.

### Running Integration Tests

#### Basic Usage

```bash
cd integration-tests
./run-integration-tests.sh
```

#### Custom Configuration

```bash
# Override service URLs
# Spring JVM Services
export SPRING_TOMCAT_PLATFORM_URL=http://localhost:8080
export SPRING_TOMCAT_VIRTUAL_URL=http://localhost:8081
export SPRING_NETTY_URL=http://localhost:8082

# Spring Native Services
export SPRING_NATIVE_TOMCAT_PLATFORM_URL=http://localhost:8083
export SPRING_NATIVE_TOMCAT_VIRTUAL_URL=http://localhost:8084
export SPRING_NATIVE_NETTY_URL=http://localhost:8085

# Quarkus Services
export QUARKUS_JVM_URL=http://localhost:8086
export QUARKUS_NATIVE_URL=http://localhost:8087

# Micronaut Services
export MICRONAUT_JVM_URL=http://localhost:8088
export MICRONAUT_NATIVE_URL=http://localhost:8089

# Helidon SE Services
export HELIDON_SE_JVM_URL=http://localhost:8090
export HELIDON_SE_NATIVE_URL=http://localhost:8091

# Helidon MP Services
export HELIDON_MP_JVM_URL=http://localhost:8092
export HELIDON_MP_NATIVE_URL=http://localhost:8093

# Spark Services
export SPARK_JVM_PLATFORM_URL=http://localhost:8094
export SPARK_JVM_VIRTUAL_URL=http://localhost:8095

# Javalin Services
export JAVALIN_JVM_PLATFORM_URL=http://localhost:8096
export JAVALIN_JVM_VIRTUAL_URL=http://localhost:8097

# Dropwizard Services
export DROPWIZARD_JVM_PLATFORM_URL=http://localhost:8098
export DROPWIZARD_JVM_VIRTUAL_URL=http://localhost:8099

# Vert.x Services
export VERTX_JVM_URL=http://localhost:8100

# Pekko Services
export PEKKO_JVM_URL=http://localhost:8101

# Go Service
export GO_URL=http://localhost:9080

# Django Services
export DJANGO_PLATFORM_URL=http://localhost:9090
export DJANGO_REACTIVE_URL=http://localhost:9091

# Observability
export GRAFANA_URL=http://localhost:3000
export ALLOY_URL=http://localhost:12345
export LOKI_URL=http://localhost:3100
export MIMIR_URL=http://localhost:9009
export TEMPO_URL=http://localhost:3200
export PYROSCOPE_URL=http://localhost:4040

# Orchestration
export NEXTJS_URL=http://localhost:3001
export ORCHESTRATOR_URL=http://localhost:3002

# Run tests
./run-integration-tests.sh
```

#### Selective Testing

```bash
# Test only specific service
QUARKUS_URL=http://localhost:8086 ./run-integration-tests.sh

# Skip observability tests (services only)
SKIP_OBSERVABILITY=true ./run-integration-tests.sh
```

### Test Scenarios

#### Deployment Verification

| Test                   | Endpoint          | Validation                |
|------------------------|-------------------|---------------------------|
| Quarkus Platform       | `/hello/platform` | Status 200, JSON, content |
| Quarkus Virtual        | `/hello/virtual`  | Status 200, JSON, content |
| Quarkus Reactive       | `/hello/reactive` | Status 200, JSON, content |
| Spring Tomcat Platform | `/hello/platform` | Status 200, JSON, content |
| Spring Tomcat Virtual  | `/hello/virtual`  | Status 200, JSON, content |
| Spring Netty Reactive  | `/hello/reactive` | Status 200, JSON, content |
| Micronaut Platform     | `/hello/platform` | Status 200, JSON, content |
| Micronaut Virtual      | `/hello/virtual`  | Status 200, JSON, content |
| Micronaut Reactive     | `/hello/reactive` | Status 200, JSON, content |
| Helidon SE Virtual     | `/hello/virtual`  | Status 200, JSON, content |
| Helidon MP Virtual     | `/hello/virtual`  | Status 200, JSON, content |
| Spark Platform         | `/hello/platform` | Status 200, JSON, content |
| Spark Virtual          | `/hello/virtual`  | Status 200, JSON, content |
| Javalin Platform       | `/hello/platform` | Status 200, JSON, content |
| Javalin Virtual        | `/hello/virtual`  | Status 200, JSON, content |
| Dropwizard Platform    | `/hello/platform` | Status 200, JSON, content |
| Dropwizard Virtual     | `/hello/virtual`  | Status 200, JSON, content |
| Vert.x Reactive        | `/hello/reactive` | Status 200, JSON, content |
| Pekko Reactive         | `/hello/reactive` | Status 200, JSON, content |
| Go Virtual             | `/hello/virtual`  | Status 200, content       |
| Django Platform        | `/hello/platform` | Status 200, JSON, content |
| Django Reactive        | `/hello/reactive` | Status 200, JSON, content |

#### Observability Verification (8+ scenarios)

| Test                 | Component               | Validation                  |
|----------------------|-------------------------|-----------------------------|
| Metrics Collection   | Prometheus endpoints    | Metric availability, format |
| Custom Counters      | All services            | `hello_request_count_total` |
| Health Endpoints     | All services            | Readiness, liveness         |
| Grafana UI           | Dashboard               | HTTP 200, UI accessible     |
| Grafana Data Sources | Prometheus, Loki, Tempo | Connected, healthy          |
| Trace Generation     | Tempo                   | Spans created (smoke test)  |
| Log Aggregation      | Loki                    | Logs collected (smoke test) |

### Expected Output

```
==========================================
Run Environment
==========================================
Host OS: Linux <HOST> 6.6.114.1-microsoft-standard-WSL2 #1 SMP PREEMPT_DYNAMIC Mon Dec  1 20:46:23 UTC 2025 x86_64 x86_64 x86_64 GNU/Linux
Terminal / session:
  stdin:   TTY
  stdout:  not a TTY
  stderr:  not a TTY
  TERM:    xterm-256color
  SHELL:   /bin/bash
  argv0:   run-integration-tests.sh
  USER:    <USER>
  LOGNAME: <USER>
  WSL:     Ubuntu
Timestamp (host): 2026-03-07T22:37:15+02:00
==========================================

==========================================
Integration Test Suite
==========================================

Testing Framework Versions:
- Spring Boot: 4.2.1
- Quarkus: 4.0.2.1
- Micronaut: 5.3.3
- Helidon: 4.5.8
- Spark: 3.0.5
- Javalin: 7.3.0
- Dropwizard: 5.0.3
- Vert.x: 5.2.5
- Pekko: 1.4.2
- Go: 1.27.5
- Django: 6.1.4

==========================================
JVM Services - Deployment Tests
==========================================

--- Spring Boot JVM Tomcat Platform (port 8080) ---
Testing Spring Tomcat Platform - /hello/platform... ✓ PASSED

--- Spring Boot JVM Tomcat Virtual (port 8081) ---
Testing Spring Tomcat Virtual - /hello/virtual... ✓ PASSED

--- Spring Boot JVM Netty (port 8082) ---
Testing Spring Netty - /hello/reactive... ✓ PASSED

--- Quarkus JVM (port 8086) ---
Testing Quarkus JVM - /hello/platform... ✓ PASSED
Testing Quarkus JVM - /hello/virtual... ✓ PASSED
Testing Quarkus JVM - /hello/reactive... ✓ PASSED

--- Micronaut JVM (port 8088) ---
Testing Micronaut JVM - /hello/platform... ✓ PASSED
Testing Micronaut JVM - /hello/virtual... ✓ PASSED
Testing Micronaut JVM - /hello/reactive... ✓ PASSED
Testing Micronaut JVM - /health... ✓ PASSED

--- Helidon SE JVM (port 8090) ---
Testing Helidon SE JVM - /hello/virtual... ✓ PASSED
Testing Helidon SE JVM - /observe/health... ✓ PASSED

--- Helidon MP JVM (port 8092) ---
Testing Helidon MP JVM - /hello/virtual... ✓ PASSED
Testing Helidon MP JVM - /health... ✓ PASSED

--- Spark JVM Platform (port 8094) ---
Testing Spark JVM Platform - /hello/platform... ✓ PASSED
Testing Spark JVM Platform Ready... ✓ PASSED

--- Spark JVM Virtual (port 8095) ---
Testing Spark JVM Virtual - /hello/virtual... ✓ PASSED
Testing Spark JVM Virtual Ready... ✓ PASSED

--- Javalin JVM Platform (port 8096) ---
Testing Javalin JVM Platform - /hello/platform... ✓ PASSED
Testing Javalin JVM Platform Ready... ✓ PASSED

--- Javalin JVM Virtual (port 8097) ---
Testing Javalin JVM Virtual - /hello/virtual... ✓ PASSED
Testing Javalin JVM Virtual Ready... ✓ PASSED

--- Dropwizard JVM Platform (port 8098) ---
Testing Dropwizard JVM Platform - /hello/platform... ✓ PASSED
Testing Dropwizard JVM Platform Ready... ✓ PASSED

--- Dropwizard JVM Virtual (port 8099) ---
Testing Dropwizard JVM Virtual - /hello/virtual... ✓ PASSED
Testing Dropwizard JVM Virtual Ready... ✓ PASSED

--- Vert.x JVM (port 8100) ---
Testing Vert.x JVM - /hello/reactive... ✓ PASSED
Testing Vert.x JVM Ready... ✓ PASSED

--- Pekko JVM (port 8101) ---
Testing Pekko JVM - /hello/reactive... ✓ PASSED
Testing Pekko JVM Ready... ✓ PASSED

==========================================
Native Services - Deployment Tests
==========================================

--- Spring Boot Native Tomcat Platform (port 8083) ---
Testing Spring Native Tomcat Platform - /hello/platform... ✓ PASSED

--- Spring Boot Native Tomcat Virtual (port 8084) ---
Testing Spring Native Tomcat Virtual - /hello/virtual... ✓ PASSED

--- Spring Boot Native Netty (port 8085) ---
Testing Spring Native Netty - /hello/reactive... ✓ PASSED

--- Quarkus Native (port 8087) ---
Testing Quarkus Native - /hello/platform... ✓ PASSED
Testing Quarkus Native - /hello/virtual... ✓ PASSED
Testing Quarkus Native - /hello/reactive... ✓ PASSED

--- Micronaut Native (port 8089) ---
Testing Micronaut Native - /hello/platform... ✓ PASSED
Testing Micronaut Native - /hello/virtual... ✓ PASSED
Testing Micronaut Native - /hello/reactive... ✓ PASSED
Testing Micronaut Native - /health... ✓ PASSED

--- Helidon SE Native (port 8091) ---
Testing Helidon SE Native - /hello/virtual... ✓ PASSED
Testing Helidon SE Native - /observe/health... ✓ PASSED

--- Helidon MP Native (port 8093) ---
Testing Helidon MP Native - /hello/virtual... ✓ PASSED
Testing Helidon MP Native - /health... ✓ PASSED

==========================================
Go Service - Deployment Tests
==========================================

--- Go Fiber (port 9080) ---
Testing Go - /hello/virtual... ✓ PASSED

==========================================
Python Services - Deployment Tests
==========================================

--- Django Platform (port 9090) ---
Testing Django - /hello/platform... ✓ PASSED

--- Django Reactive (port 9091) ---
Testing Django - /hello/reactive... ✓ PASSED

==========================================
Observability Mechanism Tests
==========================================

--- Metrics Collection ---
Testing Spring Tomcat Platform Metrics... ✓ PASSED
Testing Spring Tomcat Virtual Metrics... ✓ PASSED
Testing Spring Netty Metrics... ✓ PASSED
Testing Spring Native Tomcat Platform Metrics... ✓ PASSED
Testing Spring Native Tomcat Virtual Metrics... ✓ PASSED
Testing Spring Native Netty Metrics... ✓ PASSED
Testing Quarkus JVM Metrics... ✓ PASSED
Testing Quarkus Native Metrics... ✓ PASSED
Testing Micronaut JVM Metrics... ✓ PASSED
Testing Micronaut Native Metrics... ✓ PASSED
Testing Helidon SE JVM Ready... ✓ PASSED
Testing Helidon SE Native Ready... ✓ PASSED
Testing Helidon MP JVM Ready... ✓ PASSED
Testing Helidon MP Native Ready... ✓ PASSED
Testing Spark JVM Platform Ready... ✓ PASSED
Testing Spark JVM Virtual Ready... ✓ PASSED
Testing Javalin JVM Platform Ready... ✓ PASSED
Testing Javalin JVM Virtual Ready... ✓ PASSED
Testing Dropwizard JVM Platform Ready... ✓ PASSED
Testing Dropwizard JVM Virtual Ready... ✓ PASSED
Testing Vert.x JVM Ready... ✓ PASSED
Testing Pekko JVM Ready... ✓ PASSED
Testing Go Metrics... ✓ PASSED
Testing Django Platform health... ✓ PASSED
Testing Django Reactive health... ✓ PASSED

--- Grafana Stack Readiness ---
Testing Grafana UI... ✓ PASSED
Testing Alloy... ✓ PASSED
Testing Loki... ✓ PASSED
Testing Mimir... ✓ PASSED
Testing Tempo... ✓ PASSED
Testing Pyroscope... ✓ PASSED

--- Orchestration Stack Readiness ---
Testing NextJS UI... ✓ PASSED
Testing Orchestrator... ✓ PASSED
Testing Orchestrator Aggregated... ✓ PASSED

--- wrk2 Readiness + On-demand Exec ---
Waiting for wrk2 (/ready) to be ready... ✓ READY
wrk2 exec self-ready check (printing wrk output below):
----- wrk2 exec output (begin) -----
Running 1s test @ http://0.0.0.0:3003/ready
  1 threads and 1 connections
  Thread Stats   Avg      Stdev     Max   +/- Stdev
    Latency   458.00us    0.00us 458.00us  100.00%
    Req/Sec       -nan      -nan   0.00      0.00%
  2 requests in 1.00s, 370.00B read
Requests/sec:      2.00
Transfer/sec:     369.25B
----- wrk2 exec output (end) -----
✓ PASSED

--- Trace Generation (Smoke Test) ---
Generating request to create trace and verify container log output...
Trace log check Spring JVM Tomcat Platform (spring-jvm-tomcat-platform)... ✓ PASSED (found 'http-nio')
Trace log check Spring JVM Tomcat Virtual (spring-jvm-tomcat-virtual)... ✓ PASSED (found 'VirtualThread')
Trace log check Spring JVM Netty Reactive (spring-jvm-netty)... ✓ PASSED (found 'reactor-http')
Trace log check Spring Native Tomcat Platform (spring-native-tomcat-platform)... ✓ PASSED (found 'http-nio')
Trace log check Spring Native Tomcat Virtual (spring-native-tomcat-virtual)... ✓ PASSED (found 'VirtualThread')
Trace log check Spring Native Netty Reactive (spring-native-netty)... ✓ PASSED (found 'reactor-http')
Trace log check Quarkus JVM Platform (quarkus-jvm)... ✓ PASSED (found 'executor-thread')
Trace log check Quarkus JVM Virtual (quarkus-jvm)... ✓ PASSED (found 'vthread')
Trace log check Quarkus JVM Reactive (quarkus-jvm)... ✓ PASSED (found 'vert.x-eventloop-thread')
Trace log check Quarkus Native Platform (quarkus-native)... ✓ PASSED (found 'executor-thread')
Trace log check Quarkus Native Virtual (quarkus-native)... ✓ PASSED (found 'vthread')
Trace log check Quarkus Native Reactive (quarkus-native)... ✓ PASSED (found 'vert.x-eventloop-thread')
Trace log check Micronaut JVM Platform (micronaut-jvm)... ✓ PASSED (found 'isVirtual: 'false'')
Trace log check Micronaut JVM Virtual (micronaut-jvm)... ✓ PASSED (found 'isVirtual: 'true'')
Trace log check Micronaut JVM Reactive (micronaut-jvm)... ✓ PASSED (found 'EventLoopGroup')
Trace log check Micronaut Native Platform (micronaut-native)... ✓ PASSED (found 'isVirtual: 'false'')
Trace log check Micronaut Native Virtual (micronaut-native)... ✓ PASSED (found 'isVirtual: 'true'')
Trace log check Micronaut Native Reactive (micronaut-native)... ✓ PASSED (found 'EventLoopGroup')
Trace log check Helidon SE JVM Virtual (helidon-se-jvm)... ✓ PASSED (found 'isVirtual: 'true'')
Trace log check Helidon SE Native Virtual (helidon-se-native)... ✓ PASSED (found 'isVirtual: 'true'')
Trace log check Helidon MP JVM Virtual (helidon-mp-jvm)... ✓ PASSED (found 'isVirtual: 'true'')
Trace log check Helidon MP Native Virtual (helidon-mp-native)... ✓ PASSED (found 'isVirtual: 'true'')
Trace log check Spark JVM Platform (spark-jvm-platform)... ✓ PASSED (found 'isVirtual: 'false'')
Trace log check Spark JVM Virtual (spark-jvm-virtual)... ✓ PASSED (found 'isVirtual: 'true'')
Trace log check Javalin JVM Platform (javalin-jvm-platform)... ✓ PASSED (found 'isVirtual: 'false'')
Trace log check Javalin JVM Virtual (javalin-jvm-virtual)... ✓ PASSED (found 'isVirtual: 'true'')
Trace log check Dropwizard JVM Platform (dropwizard-jvm-platform)... ✓ PASSED (found 'isVirtual: 'false'')
Trace log check Dropwizard JVM Virtual (dropwizard-jvm-virtual)... ✓ PASSED (found 'isVirtual: 'true'')
Trace log check Vert.x JVM Reactive (vertx-jvm)... ✓ PASSED (found 'vert.x-eventloop-thread')
Trace log check Pekko JVM Reactive (pekko-jvm)... ✓ PASSED (found 'pekko.actor.default-dispatcher')
Trace log check Go Virtual (go)... ✓ PASSED (found 'goroutine')
Trace log check Django Platform (django-platform)... ✓ PASSED (found 'ThreadPoolExecutor')
Trace log check Django Reactive (django-reactive)... ✓ PASSED (found 'MainThread')

==========================================
Test Summary
==========================================
Tests Passed: 109
Tests Failed: 0
==========================================

✅ All tests passed!

Next Steps:
1. Open Grafana: http://localhost:3000 (credentials: a/a)
2. Navigate to Drilldown
3. View Metrics [Mimir]
4. View Logs [Loki]
5. View Traces [Tempo]
6. View Profiles [Pyroscope]

[integration-tests] suite finished successfully
```

### Troubleshooting Integration Tests

#### Services Not Ready

```bash
# Check if containers are running
docker compose --project-directory compose ps

# Check service logs
docker compose --project-directory compose logs quarkus-jvm

# Wait longer for startup
sleep 60
./run-integration-tests.sh
```

#### Port Conflicts

```bash
# Find what's using a port
sudo lsof -i :8080

# Kill the process
kill -9 <PID>

# Or use different ports in docker-compose.yml
```

#### Network Issues

```bash
# Check Docker network
docker network ls
docker network inspect compose_default

# Recreate network
docker compose --project-directory compose down
docker compose --project-directory compose up -d
```

#### Test Failures

```bash
# Run with verbose curl output
export VERBOSE=true
./run-integration-tests.sh

# Test individual endpoint
curl -v http://localhost:8086/hello/platform

# Check metrics manually
curl http://localhost:8086/q/metrics
```

## Observability Testing

### Metrics Validation

#### Java Services (Micrometer + OpenTelemetry)

**Prometheus Endpoint**: `/actuator/prometheus` (Spring) or `/q/metrics` (Quarkus)

**Key Metrics to Validate**:

```bash
# Custom application counter
hello_request_count_total{endpoint="/hello/platform"} 42

# JVM metrics (if enabled)
jvm_memory_used_bytes{area="heap"} 134217728
jvm_gc_pause_seconds_count 5
jvm_threads_states_threads{state="runnable"} 8

# HTTP server metrics (Micrometer)
http_server_requests_seconds_count{uri="/hello/platform"} 42
http_server_requests_seconds_sum 0.523

# Process metrics
process_cpu_usage 0.25
process_uptime_seconds 300
```

**Testing Metrics**:

```bash
# Quarkus
curl http://localhost:8086/q/metrics | grep hello_request_count

# Spring Tomcat
curl http://localhost:8080/actuator/prometheus | grep hello_request_count

# Spring Netty
curl http://localhost:8082/actuator/prometheus | grep hello_request_count
```

#### Go Service

**Metrics Endpoint**: Built-in OpenTelemetry exporter

**Key Metrics**:

```bash
# Custom application counter
hello_request_count_total 42

# Runtime metrics
go_goroutines 15
go_memstats_alloc_bytes 2097152
```

**Note**: Go service metrics are exported to OTLP endpoint (Alloy), not HTTP endpoint.

### Trace Validation

#### Generating Traces

```bash
# Send requests to generate traces
for i in {1..10}; do
  curl http://localhost:8086/hello/platform
  curl http://localhost:8080/hello/platform
  curl http://localhost:8082/hello/reactive
done

# Wait for trace export (5-10 seconds)
sleep 10
```

#### Viewing Traces in Grafana

1. Open Grafana: http://localhost:3000
2. Login: a/a
3. Go to Explore
4. Select data source: Tempo
5. Search for recent traces
6. Inspect span details:
   - Service name
   - Operation name
   - Duration
   - Attributes
   - Events

#### Trace Characteristics

**Quarkus JVM**:
- Service name: `quarkus-jvm`
- Instrumentation: Quarkus OpenTelemetry SDK
- Span names: `GET /hello/platform`, `hello-handler`

**Spring Boot**:
- Service name: `spring-jvm-tomcat-platform`, `spring-jvm-netty`
- Instrumentation: OpenTelemetry Java Agent
- Span names: `GET /hello/platform`, servlet/webflux spans

**Go**:
- Service name: `go`
- Instrumentation: OpenTelemetry Go SDK
- Span names: `hello-handler`

### Log Validation

#### Viewing Logs in Grafana

1. Open Grafana: http://localhost:3000
2. Go to Explore
3. Select a data source: Loki
4. Query: `{service_name="quarkus-jvm"}`
5. Filter by log level: `|= "INFO"` or `|= "ERROR"`

#### Log Format

**Java Services**:
```
2025-12-16T10:30:00.123Z INFO  [thread-1] c.b.r.HelloResource : Init thread: Thread[#95,executor-thread-1,5,main]
2025-12-16T10:30:01.456Z INFO  [thread-1] c.b.r.HelloResource : Heap in MB = Max:1280, Total:512, Free:256
```

**Go Service**:
```
2025-12-16T10:30:00.123Z Runtime version: go1.27.5 | Build version: go1.27.5
2025-12-16T10:30:00.456Z Server started on :8080
```

#### Log Aggregation Test

```bash
# Generate logs
for i in {1..100}; do
  curl "http://localhost:8086/hello/platform?log=true"
done

# Query logs in Grafana
# Filter: {service_name="quarkus-jvm"} |= "platform thread"
```

## Performance Testing

### Load Testing with wrk2

The project includes wrk2 for deterministic load testing.

#### Basic Load Test

```bash
# Start services
docker compose --project-directory compose --profile=SERVICES up -d

# Wait for warmup
sleep 30

# Run load test (10k RPS, 30 seconds, 4 connections, 16 threads)
docker run --rm --network compose_default \
  williamyeh/wrk2:latest \
  -t16 -c4 -d30s -R10000 --latency \
  http://quarkus-jvm:8080/hello/platform
```

#### Performance Test Validation

```bash
# Run test
./utils/wrk2/run-test.sh quarkus-jvm

# Check results
cat results/quarkus-jvm-$(date +%Y%m%d).txt

# Validate in Grafana
# - Check request rate in Prometheus
# - Check error rate (should be 0%)
# - Check resource usage (CPU, memory)
# - Check GC pauses (should be minimal)
```

## Code Coverage

The **SonarQube Cloud** coordinator (`.github/workflows/sonar.yml`) runs the existing
Java, Go, Django and dashboard coverage jobs together, once per variant, on every
PR, main push, merge group and weekly run, as well as by default on manual runs.
To refresh the Pages dashboard report alone, select **Run dashboard quality and
refresh its Pages report only** when dispatching the SonarQube Cloud workflow.
All module gates and Codecov
uploads remain enforced. One dependent Sonar scan imports the complete reports
and Java build outputs from that same run and revision; missing inputs fail the
scan preparation. Fork and Dependabot PRs run tests without the secret-backed
scan. Merge groups run coverage gates without publishing branch analysis.

Set the GitHub `SONAR_TOKEN` secret and disable **Sonar > Administration > Analysis
Method > Automatic Analysis** before enabling CI analysis. The scanner waits for
Sonar's quality gate. Coverage appears only after a successful report import;
check the first hosted scan's revision and importer logs. Source without coverage
reports remains in scope. See [the automation guide](../.github/AUTOMATION.md) for
reusable workflow check names and [the scripts guide](../scripts/README.md#sonar-ci-coverage-and-shared-configuration)
for report validation and shared configuration.

### Java — JaCoCo

All 12 Java/Maven JVM modules are instrumented with the
[JaCoCo Maven plugin](https://www.jacoco.org/jacoco/trunk/doc/maven.html)
(version 0.8.16). Coverage reports are generated automatically during the
Maven `verify` phase — no extra flags are needed.

#### Running locally

```bash
# From any Java module directory, e.g.:
cd services/java/vertx/jvm
mvn verify -Dcheckstyle.skip=true

# HTML report → target/site/jacoco/index.html
# XML report  → target/site/jacoco/jacoco.xml
```

#### How it works

1. **`prepare-agent`** (initialize phase) — JaCoCo injects a Java agent via
   the `@{argLine}` Maven property placeholder in each module's Surefire
   configuration.
2. **`report`** (verify phase) — JaCoCo reads the execution data
   (`target/jacoco.exec`) and produces HTML and XML reports under
   `target/site/jacoco/`.

#### CI workflow

The **Java Coverage** GitHub Actions workflow (`.github/workflows/java_coverage.yml`)
runs on every PR and push to `main` that touches `services/java/**` or
`utils/orchestrator/**`. It:

- Builds and tests each module in a matrix (12 parallel jobs).
- Parses the JaCoCo XML report and writes a coverage table to the
  **GitHub Step Summary**.
- Uploads the full HTML and XML report as an artifact named
  `coverage-java-{module}` (retained for 30 days).

#### Hard per-module gates

`scripts/coverage/coverage-thresholds.json` is the single coverage policy for the 18 application
modules: 11 JVM services, the Java orchestrator, two Go services, two Django runtimes,
the shared Django package, and the Next.js dashboard. Every module declares its own
thresholds. Java, Python, and the dashboard require **90% lines and 90% branches**;
Go requires **90% statements**, because native Go coverage does not measure branches
or executable lines. Native Java variants share application sources with the JVM
variants; coverage is collected by JVM tests, not native-image instrumentation.

Each module job runs `scripts/coverage/coverage_gate.py` after generating its reports. A
threshold violation, missing report, malformed counter, or empty executable-line
report fails that job. Comparisons use exact counts without rounding percentages.
A valid report with zero branches has no branch obligations and is reported as
`n/a (0 total)`; missing branch instrumentation/counters is an error.
There are no approval environments, overrides, verdict jobs, or status artifacts.

Local builds enforce the same thresholds:

| Module                             | Local command (from the module directory) | Gate                                                                                                                   |
|------------------------------------|-------------------------------------------|------------------------------------------------------------------------------------------------------------------------|
| Java JVM services and orchestrator | `mvn clean verify`                        | Native JaCoCo line/branch check during `verify`                                                                        |
| Next.js dashboard                  | `npm run build`                           | Formatting, lint, route type generation, strict typecheck, both coverage suites, and the module gate run in `prebuild` |
| Go services                        | `make build` or `make coverage`           | Fresh race-enabled coverage and the shared statement gate                                                              |
| Django WSGI / ASGI / common        | `make build` or `make coverage`           | Fresh runtime coverage and separately scoped shared-package checks                                                     |

The dashboard's `npm run test:coverage` also enforces its gate without compiling Next.js.
Individual Node/DOM coverage commands collect one suite; the complete module gate
requires both. Its Docker quality stage enforces the same policy before the builder
invokes Next.js, so tests run once and stay outside the final image.
Go and Django Makefiles accept `PYTHON=python3` if that is the local interpreter name.
Django requires its runtime requirements, the installed common package, and `coverage`;
Go's race-enabled target requires CGO and a C compiler. Django is interpreted: its
`build` target validates coverage without producing a native binary. Raw `go build`
and Python packaging tools do not execute tests or coverage hooks; use the gated Make
entry points for local validation. Maven's `package` phase also precedes the `verify`
gate. Native Java images continue to rely on their corresponding JVM coverage.

Change a module's `thresholds` entry in `scripts/coverage/coverage-thresholds.json`, then run:

```bash
python scripts/coverage/sync_coverage_thresholds.py
python scripts/coverage/sync_coverage_thresholds.py --check
```

This synchronizes native JaCoCo checks and the dashboard's generated
`coverage-policy.json`. The dashboard build needs only Node, not Python or files
outside its Docker context. CI rejects stale generated limits. The Python CI checker
remains a second check of the source policy, including missing report validation;
local Maven and Node consume the synchronized policy through their native tools.
The checkers use no third-party dependencies and never execute report content.

The dashboard gate requires both Node and DOM reports and sums their line/branch
counts over disjoint source scopes. Django gates the runtime wrapper and shared
package independently from the same report in each runtime job; shared coverage
cannot hide an under-covered runtime. Existing source inclusion/exclusion rules are
preserved. Coverage does not claim to include the dashboard's uninstrumented async
Server Components, third-party tools, or vendored wrk2 code.

Report summaries and artifacts are still retained after failures. Codecov is
informational and its availability cannot override the local gate. Coverage workflows
cancel superseded runs on the same ref; Java/Go dependency caches use the corresponding
module's dependency manifest rather than a key shared across all matrix jobs.

When migrating branch protection, remove the obsolete `Coverage Gate` required check.
Use the module checks (`Coverage (<module>)` and `Dashboard Coverage`) with rules that
account for the workflows' path filters. Requiring a path-filtered workflow on unrelated
changes leaves a missing check pending; a repository-wide required policy needs an
unconditional dispatcher. The unused `coverage-review` environment can be deleted in
GitHub settings. Repository settings are separate from these workflow files.

### Next.js Dashboard — Vitest + v8

The Next.js dashboard (`utils/nextjs-dash`) uses
[Vitest 5.1.2](https://vitest.dev/) with the matching
[@vitest/coverage-v8](https://vitest.dev/guide/coverage) provider for code
coverage. The project's existing dual-environment split is preserved.
All test files live under `__tests__/` (mirroring the source tree), keeping
source directories free of test code.

| Config File              | Environment | Tests                                                                             | Coverage Scope (source)                                                         | Report Directory |
|--------------------------|-------------|-----------------------------------------------------------------------------------|---------------------------------------------------------------------------------|------------------|
| `vitest.config.node.mts` | `node`      | `__tests__/lib/**`, `__tests__/app/api/**`                                        | `lib/**`, `app/api/**`, `proxy.ts`                                              | `coverage/node/` |
| `vitest.config.dom.mts`  | `jsdom`     | `__tests__/app/components/**`, `__tests__/app/hooks/**`, `__tests__/app/*.test.*` | `app/components/**`, `app/hooks/**`, `app/*` except `layout.tsx` and `page.tsx` | `coverage/dom/`  |

Each environment produces four report formats: **text** (console summary),
**HTML** (browsable), **JSON** (machine-readable summary), and **LCOV**
(for Codecov upload).

#### Running locally

```bash
cd utils/nextjs-dash
npm ci

# Run both environments with coverage
npm run test:coverage

# Run only node-environment coverage
npm run test:coverage:node

# Run only DOM-environment coverage
npm run test:coverage:dom

# Reports:
#   Node HTML  → coverage/node/index.html
#   DOM  HTML  → coverage/dom/index.html
#   Node JSON  → coverage/node/coverage-summary.json
#   DOM  JSON  → coverage/dom/coverage-summary.json
#   Node LCOV  → coverage/node/lcov.info
#   DOM  LCOV  → coverage/dom/lcov.info
```

#### CI workflow

The **Next.js Dashboard Quality** GitHub Actions workflow
(`.github/workflows/nextjs_dash_quality.yml`) runs on every matching PR and push to
`main`. Coverage is collected once in the same checkout as the quality checks and
production compilation; the former duplicate coverage workflow has been consolidated. It:

- Installs dependencies with `npm ci` (deterministic, cache-friendly).
- Runs coverage for both Node and DOM environments sequentially, collecting DOM
  evidence even when Node tests fail.
- Enforces the configured dashboard line and branch thresholds from both reports.
- Parses the Vitest JSON coverage summaries and writes a coverage table to
  the **GitHub Step Summary** (lines, statements, functions, branches for
  each environment).
- Computes a **combined weighted average** row that mirrors Codecov's
  calculation (covered ÷ total summed across both environments). This
  provides an apples-to-apples comparison with the Codecov dashboard
  without leaving the GitHub UI.
- Uploads the full HTML + JSON + LCOV reports as artifacts named
  `coverage-nextjs-dash-node` and `coverage-nextjs-dash-dom` (retained for
  30 days).
- Uploads LCOV reports to Codecov with flags `nextjs-dash-node` and
  `nextjs-dash-dom`.

#### Limitations and future work

Next.js **async Server Components** (RSC) cannot be unit-tested with Vitest +
jsdom because they require the Next.js server runtime and React's streaming
SSR pipeline. The current test suite covers:

- ✅ Client components, hooks, and event handlers (via React Testing Library + jsdom)
- ✅ Server-side library utilities and API route handlers (via Node environment)
- ✅ Server-side route wrapper (request context, structured logging, error paths)
- ✅ Client shell (tab navigation, lazy loading, theme selection)
- ✅ Environment editor (parse, edit, save, reload, FYI-readonly logic)
- ✅ Script runner (categories, execution states, SSE, banners, env blocking)
- ❌ Async Server Components (`page.tsx`, `layout.tsx`) — these are effectively
  integration-level and would benefit from a **Playwright** or **Cypress** e2e
  phase in the future

A dedicated e2e testing phase using Playwright is recommended as a follow-up to
cover Server Component rendering, client–server data flow, and full-page
interaction scenarios.

### Codecov (repo-wide visibility)

[Codecov](https://app.codecov.io) provides an additional reporting layer on top
of the GitHub-native Step Summary and artifact uploads described above. It adds:

- **PR annotations** — inline coverage diffs on changed files.
- **PR comment** — condensed coverage summary posted automatically on each PR.
- **Trend tracking** — historical coverage graphs per flag, component, and
  repository.
- **Monorepo dashboard** — per-component views for Java, Go, and Python
  services.

<p style="text-align: center;">
  <a href="https://codecov.io/github/George-C-Odes/Observability-Benchmarking">
    <img src="https://codecov.io/github/George-C-Odes/Observability-Benchmarking/graphs/sunburst.svg?token=RY6UM4T2BW" alt="Codecov sunburst graph" width="300" style="width: 300px;" />
  </a>
</p>

> The sunburst graph shows repository coverage at a glance — each ring
> represents a directory level, and the size/color of each arc reflects the
> coverage of the files it contains. Click through to the
> [Codecov dashboard](https://codecov.io/github/George-C-Odes/Observability-Benchmarking)
> for interactive exploration.

Codecov is **informational only** — its status checks are set to
`informational: true`. Each module job enforces its configured hard thresholds
through `scripts/coverage/coverage_gate.py`, independently of Codecov.

#### Configuration

The repository-level `codecov.yml` (at the repo root) defines:

- **Flags** — one per module, named `java-{matrix.name}` (e.g.
  `java-spring-tomcat`, `java-orchestrator`) for Java,
  `nextjs-dash-{env}` (e.g. `nextjs-dash-node`, `nextjs-dash-dom`) for the
  Next.js dashboard, and `go-{module}` (e.g. `go-enhanced`, `go-simple`)
  for Go, plus `python-{module}` (`python-django-platform`,
  `python-django-reactive`) for Django. Each flag maps to the module's source path so Codecov
  can attribute coverage lines correctly.
- **Components** — language-level groups that aggregate flags:
  - `java_services` — all 12 Java/Maven modules
  - `nextjs_dashboard` — Next.js dashboard (node + DOM coverage)
  - `go_services` — Go modules (`go-enhanced` and `go-simple` flags)
  - `python_services` — Python modules (`python-django-platform` and
    `python-django-reactive`)
- **Ignored paths** — native-image modules, docs, config, scripts, and other
  non-source directories are excluded from the coverage denominator.
  Application entry-point classes (`*Application.java`) are also excluded —
  they contain only bootstrap/main wiring that is not a meaningful coverage
  target. A small set of pure metrics-plumbing helpers (for example the
  Javalin/Spark/Vert.x/Pekko `MetricsProvider` binders) are excluded for the
  same reason. Quarkus-based modules (quarkus-jvm, orchestrator) and Helidon
  MP auto-generate their entry point, so no explicit file is excluded for
  them.
- **Carryforward** — enabled for all flags so that modules not re-built in a
  given commit retain their previous coverage data.

#### How uploads work

Each matrix leg in the **Java Coverage** workflow uploads its `jacoco.xml` to
Codecov via `codecov/codecov-action` (SHA-pinned to v7.1.1):

```yaml
- name: Upload to Codecov
  uses: codecov/codecov-action@303a32d7a59b442fa8d48b6a1cc6825c09c847a5 # v7.1.1
  with:
    files: ${{ matrix.module_dir }}/target/site/jacoco/jacoco.xml
    flags: java-${{ matrix.name }}
    name: java-${{ matrix.name }}
    token: ${{ secrets.CODECOV_TOKEN }}
    fail_ci_if_error: false
    disable_search: true
```

The upload runs only when the build step succeeds. If the upload fails (e.g.,
Codecov is down), `fail_ci_if_error: false` ensures the CI job is not affected.

Each matrix leg in the **Go Coverage** workflow first rewrites `coverage.out`
to `coverage-codecov.out` before uploading to Codecov. Go coverage profiles use
the module name as their path prefix (for example `hello/cmd/server/main.go`),
but Codecov needs repository-relative paths such as
`services/go/simple/cmd/server/main.go` or
`services/go/enhanced/internal/handlers/hello.go`. The rewrite step keeps the
artifact upload in native Go format while making the Codecov upload line up with
the monorepo source tree:

```yaml
- name: Upload to Codecov
  uses: codecov/codecov-action@303a32d7a59b442fa8d48b6a1cc6825c09c847a5 # v7.1.1
  with:
    files: ${{ matrix.module_dir }}/coverage-codecov.out
    flags: ${{ matrix.name }}
    name: ${{ matrix.name }}
    token: ${{ secrets.CODECOV_TOKEN }}
    fail_ci_if_error: false
    disable_search: true
```

    Each matrix leg in the **Django Python Coverage** workflow uploads its
    `coverage.xml` to Codecov using the Python-specific flags
    `python-django-platform` and `python-django-reactive`:

    ```yaml
    - name: Upload to Codecov
      uses: codecov/codecov-action@303a32d7a59b442fa8d48b6a1cc6825c09c847a5 # v7.1.1
      with:
        files: ${{ matrix.module_dir }}/coverage.xml
        flags: ${{ matrix.codecov_flag }}
        name: ${{ matrix.codecov_flag }}
        token: ${{ secrets.CODECOV_TOKEN }}
        fail_ci_if_error: false
        disable_search: true
    ```

#### Authentication (public repos)

The workflow currently passes `token: ${{ secrets.CODECOV_TOKEN }}`
explicitly, so a **`CODECOV_TOKEN` repository secret is required**.
Generate the token at the
[Codecov repository settings page](https://app.codecov.io) and add it
under Settings → Secrets and variables → Actions.

For public repositories, Codecov also supports **tokenless uploads** via
GitHub OIDC. To switch to tokenless, **remove** the `token:` input from
the `codecov/codecov-action` step and add `permissions: id-token: write`
to the relevant coverage job first — the current coverage workflows do not
grant that permission today.
The same `fail_ci_if_error: false` behavior is used for Python, so a transient
Codecov outage does not fail the overall Django coverage job.

### Go — native `go test` coverage

Both Go modules (`services/go/enhanced` and `services/go/simple`) use Go's
built-in coverage tooling. No external library is required — `go test
-coverprofile` and `go tool cover` handle everything.

#### Running locally

```bash
# Enhanced module
cd services/go/enhanced
go test ./... -race -coverprofile=coverage.out -covermode=atomic

# Text summary → stdout
go tool cover -func=coverage.out

# HTML report → open in browser
go tool cover -html=coverage.out -o coverage.html

# Simple module
cd services/go/simple
go test ./... -race -coverprofile=coverage.out -covermode=atomic
go tool cover -func=coverage.out
go tool cover -html=coverage.out -o coverage.html
```

#### CI workflow

The **Go Coverage** GitHub Actions workflow
(`.github/workflows/go_coverage.yml`) runs on every PR and push to `main`
that touches `services/go/**`. It:

- Runs tests with coverage for each module in a matrix (two parallel jobs:
  `go-enhanced` and `go-simple`).
- Parses the Go coverage profile and writes a coverage table to the
  **GitHub Step Summary** (statements covered/missed/total/%, per-file
  breakdown, and function-level detail).
- Generates an HTML coverage report via `go tool cover -html`.
- Uploads `coverage.out` and `coverage.html` as artifacts named
  `coverage-go-enhanced` and `coverage-go-simple` (retained for 30 days).
- Rewrites the profile to `coverage-codecov.out` for Codecov path mapping, then
  uploads coverage with flags `go-enhanced` and `go-simple`.

#### Module-specific notes

| Module        | Test files | Notes                                                                        |
|---------------|------------|------------------------------------------------------------------------------|
| `go/enhanced` | 2          | Tests for cache and handler packages; uses noop OTel providers               |
| `go/simple`   | 1          | Tests in `cmd/server`; covers route, bootstrap, env parsing, and error paths |

Each Go matrix job enforces its own **90% statement** minimum from
`scripts/coverage/coverage-thresholds.json`. Branch coverage is unsupported by the native tool
and is not inferred from statement blocks.

### Python — coverage.py

The Django modules use [coverage.py](https://coverage.readthedocs.io/) with
branch coverage enabled. Each runtime (`services/python/django/gunicorn/WSGI`
and `services/python/django/gunicorn/ASGI`) runs the shared Django test suite
but reports coverage against its own runtime files plus the shared
`common/src/obbench_django_common` package.

#### Running locally

```bash
# WSGI
OTEL_SDK_DISABLED=true PYROSCOPE_ENABLED=false \
  COVERAGE_FILE=services/python/django/gunicorn/WSGI/.coverage \
  python -m coverage run --branch \
    --source="services/python/django/gunicorn/WSGI,services/python/django/gunicorn/common/src/obbench_django_common" \
    --omit="*/tests/*,*/obbench_django_common/application/port/cache_port.py" \
    services/python/django/gunicorn/WSGI/manage.py test obbench_django_common.tests --verbosity=2
python -m coverage report -m
python -m coverage xml -o services/python/django/gunicorn/WSGI/coverage.xml
python -m coverage html -d services/python/django/gunicorn/WSGI/htmlcov

# ASGI
OTEL_SDK_DISABLED=true PYROSCOPE_ENABLED=false \
  COVERAGE_FILE=services/python/django/gunicorn/ASGI/.coverage \
  python -m coverage run --branch \
    --source="services/python/django/gunicorn/ASGI,services/python/django/gunicorn/common/src/obbench_django_common" \
    --omit="*/tests/*,*/obbench_django_common/application/port/cache_port.py" \
    services/python/django/gunicorn/ASGI/manage.py test obbench_django_common.tests --verbosity=2
python -m coverage report -m
python -m coverage xml -o services/python/django/gunicorn/ASGI/coverage.xml
python -m coverage html -d services/python/django/gunicorn/ASGI/htmlcov
```

#### CI workflow

The **Django Python Coverage** GitHub Actions workflow
(`.github/workflows/django_python_coverage.yml`) runs on every PR and push to
`main` that touches `services/python/**`. It:

- runs the shared Django test suite under `coverage.py` for both runtimes in a matrix (`django-platform` and `django-reactive`)
- fails each runtime job unless both its own code and the shared Django package
  meet their separately configured line and branch thresholds
- writes a GitHub Step Summary table with statement and branch coverage, plus a per-file breakdown
- uploads `.coverage`, JSON, XML, text, and HTML artifacts for each runtime
- uploads `coverage.xml` to Codecov with flags `python-django-platform` and `python-django-reactive`

The runtime and shared-package thresholds are evaluated separately for lines and
branches; a combined coverage.py percentage is not used to satisfy either gate.

## CI/CD Integration

### GitHub Actions

#### Full Test Workflow

```yaml
name: Comprehensive Tests

on:
  push:
    branches: [main, develop]
  pull_request:
    branches: [main]

jobs:
  unit-tests-java:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      
      - name: Set up Java 25
        uses: actions/setup-java@d1374f8ac74474200d16ef8ecee22c7ae7a51880 # v6.3.0
        with:
          java-version: '25'
          distribution: 'corretto'
      
      - name: Test Quarkus JVM
        run: |
          cd services/java/quarkus/jvm
          mvn clean test
      
      - name: Test Spring Boot Tomcat
        run: |
          cd services/java/spring/jvm/tomcat
          mvn clean test
      
      - name: Test Spring Boot Netty
        run: |
          cd services/java/spring/jvm/netty
          mvn clean test
      
      - name: Upload Test Reports
        if: always()
        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: java-test-reports
          path: '**/target/surefire-reports/**'

  unit-tests-go:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      
      - name: Set up Go 1.27.5
        uses: actions/setup-go@d8cbb8045d7f43706b9177cceb36c1f91a6644d5 # v7.1.0
        with:
          go-version: '1.27.5'
      
      - name: Test Go Service
        run: |
          cd services/go/enhanced
          go mod download
          go test ./... -v -cover -coverprofile=coverage.out
      
      - name: Upload Coverage
        uses: codecov/codecov-action@303a32d7a59b442fa8d48b6a1cc6825c09c847a5 # v7.1.1
        with:
          files: ./services/go/enhanced/coverage.out
          flags: go-service

  integration-tests:
    runs-on: ubuntu-latest
    needs: [unit-tests-java, unit-tests-go]
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      
      - name: Start Services
        run: |
          docker compose --project-directory compose --profile=OBS --profile=SERVICES up -d
          sleep 60
      
      - name: Run Integration Tests
        run: |
          cd integration-tests
          chmod +x run-integration-tests.sh
          ./run-integration-tests.sh
      
      - name: Collect Container Logs
        if: failure()
        run: |
          mkdir -p logs
          docker compose --project-directory compose logs > logs/docker-compose.log
      
      - name: Upload Logs
        if: failure()
        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: integration-test-logs
          path: logs/

  docker-build-tests:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        service:
          - { name: quarkus-jvm, context: services, dockerfile: services/java/quarkus/jvm/Dockerfile, version: "4.0.2.1" }
          - { name: spring-jvm-tomcat, context: services, dockerfile: services/java/spring/jvm/Dockerfile, profile: tomcat, version: "4.2.1" }
          - { name: spring-jvm-netty, context: services, dockerfile: services/java/spring/jvm/Dockerfile, profile: netty, version: "4.2.1" }
          - { name: go, context: services/go/enhanced, dockerfile: services/go/enhanced/Dockerfile, version: "1.27.5" }
    
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      
      - name: Build ${{ matrix.service.name }}
        run: |
          # GitHub Actions: use matrix values + github.sha (not GitLab's $SERVICE / $CI_COMMIT_SHA).
          PROFILE_ARG=""
          if [ -n "${{ matrix.service.profile }}" ]; then
            PROFILE_ARG="--build-arg PROFILE=${{ matrix.service.profile }}"
          fi

          docker build \
            -t ${{ matrix.service.name }}:${{ github.sha }} \
            -f ${{ matrix.service.dockerfile }} \
            $PROFILE_ARG \
            ${{ matrix.service.context }}
```

### GitLab CI

```yaml
stages:
  - test
  - integration
  - build

variables:
  MAVEN_OPTS: "-Dmaven.repo.local=$CI_PROJECT_DIR/.m2/repository"
  GOPATH: "$CI_PROJECT_DIR/.go"

cache:
  paths:
    - .m2/repository/
    - .go/pkg/mod/

test:quarkus:
  stage: test
  image: amazoncorretto:25
  script:
    - cd services/java/quarkus/jvm
    - mvn clean test
  artifacts:
    reports:
      junit: services/java/quarkus/jvm/target/surefire-reports/TEST-*.xml
    expire_in: 1 week

test:spring-jvm-tomcat:
  stage: test
  image: amazoncorretto:25
  script:
    - cd services/java/spring/jvm/tomcat
    - mvn clean test
  artifacts:
    reports:
      junit: services/java/spring/jvm/tomcat/target/surefire-reports/TEST-*.xml
    expire_in: 1 week

test:spring-jvm-netty:
  stage: test
  image: amazoncorretto:25
  script:
    - cd services/java/spring/jvm/netty
    - mvn clean test
  artifacts:
    reports:
      junit: services/java/spring/jvm/netty/target/surefire-reports/TEST-*.xml
    expire_in: 1 week

test:go:
  stage: test
  image: golang:1.27.5
  script:
    - cd services/go/enhanced
    - go mod download
    - go test ./... -v -cover
  coverage: '/coverage: \d+.\d+% of statements/'

integration:
  stage: integration
  image: docker:latest
  services:
    - docker:dind
  before_script:
    - apk add --no-cache docker-compose curl bash
  script:
    - docker compose --project-directory compose --profile=OBS --profile=SERVICES up -d
    - sleep 60
    - cd integration-tests
    - chmod +x run-integration-tests.sh
    - ./run-integration-tests.sh
  after_script:
    - docker compose --project-directory compose logs > integration-logs.txt
  artifacts:
    when: on_failure
    paths:
      - integration-logs.txt
    expire_in: 1 week

build:docker:
  stage: build
  image: docker:latest
  services:
    - docker:dind
  parallel:
    matrix:
      - SERVICE: [quarkus-jvm, spring-jvm-tomcat, spring-jvm-netty, go]
  script:
    # NOTE: Use explicit Dockerfile paths/contexts to match the repo layout.
    - |
      if [ "$SERVICE" = "quarkus-jvm" ]; then
        docker build -t quarkus-jvm:$CI_COMMIT_SHA -f services/java/quarkus/jvm/Dockerfile services
      elif [ "$SERVICE" = "spring-jvm-tomcat" ]; then
        docker build -t spring-jvm-tomcat:$CI_COMMIT_SHA -f services/java/spring/jvm/Dockerfile --build-arg PROFILE=tomcat services
      elif [ "$SERVICE" = "spring-jvm-netty" ]; then
        docker build -t spring-jvm-netty:$CI_COMMIT_SHA -f services/java/spring/jvm/Dockerfile --build-arg PROFILE=netty services
      elif [ "$SERVICE" = "go" ]; then
        docker build -t go:$CI_COMMIT_SHA -f services/go/enhanced/Dockerfile services/go/enhanced
      else
        echo "Unknown SERVICE=$SERVICE"; exit 1
      fi
```

## Troubleshooting

### Common Issues

#### 1. Java Version Mismatch

**Problem**: Tests fail with `Unsupported class file major version`

**Solution**:
```bash
# Check Java version
java -version

# Install Java 25
# - Amazon Corretto: https://docs.aws.amazon.com/corretto/latest/corretto-25-ug/downloads-list.html
# - Eclipse Temurin: https://adoptium.net/temurin/releases/?version=25

# Or use Docker
docker build --target builder -t test-image .
```

#### 2. Port Already in Use

**Problem**: `Address already in use` error

**Solution**:
```bash
# Find process using port
lsof -i :8080

# Kill process
kill -9 <PID>

# Or use different port
# Edit docker-compose.yml or application.yml
```

#### 3. Out of Memory

**Problem**: `java.lang.OutOfMemoryError: Java heap space`

**Solution**:
```bash
# Increase heap size for tests
export MAVEN_OPTS="-Xmx2g"
mvn test

# Or edit pom.xml
<configuration>
  <argLine>-Xmx2g</argLine>
</configuration>
```

#### 4. Test Timeout

**Problem**: Tests hang or timeout

**Solution**:
```bash
# Increase timeout in test
@Test
@Timeout(value = 30, unit = TimeUnit.SECONDS)
public void testEndpoint() { ... }

# For Go tests
go test -timeout 30s ./...
```

#### 5. Connection Refused

**Problem**: `Connection refused` during integration tests

**Solution**:
```bash
# Check if services are running
docker compose ps

# Check service health
curl http://localhost:8080/actuator/health

# Wait longer for startup
sleep 60

# Check logs for errors
docker compose logs quarkus-jvm
```

#### 6. Metric Not Found

**Problem**: Custom metric `hello_request_count_total` not found

**Solution**:
```bash
# Send requests to generate metrics
curl http://localhost:8080/hello/platform

# Wait for metric export (15 seconds default)
sleep 15

# Check metrics endpoint
curl http://localhost:8080/actuator/prometheus | grep hello

# For Quarkus
curl http://localhost:8086/q/metrics | grep hello
```

#### 7. Trace Not Appearing

**Problem**: Traces not visible in Grafana Tempo

**Solution**:
```bash
# Check Alloy is running
docker compose ps alloy

# Check Tempo is running
docker compose ps tempo

# Send requests to generate traces
for i in {1..50}; do curl http://localhost:8080/hello/platform; done

# Wait for trace export (5-10 seconds)
sleep 10

# Check Alloy logs
docker compose logs alloy | grep trace

# Check Tempo logs
docker compose logs tempo
```

### Test Debugging

#### Enable Verbose Output

**Java Tests**:
```bash
# Maven verbose
mvn test -X

# Show test output
mvn test -Dsurefire.printSummary=true -Dsurefire.useFile=false
```

**Go Tests**:
```bash
# Verbose output
go test -v ./...

# Show test output even for passing tests
go test -v ./... -args -test.v
```

**Integration Tests**:
```bash
# Enable verbose mode
export VERBOSE=true
./run-integration-tests.sh

# Run with bash debug
bash -x ./run-integration-tests.sh
```

#### Inspect Test Reports

**Java (Surefire Reports)**:
```bash
# View test reports
cat services/java/quarkus/jvm/target/surefire-reports/*.txt

# Open HTML report
open services/java/quarkus/jvm/target/surefire-reports/index.html
```

**Go (Test Output)**:
```bash
# Save test output
go test ./... -v > test-output.txt

# Run with race detector
go test -race ./...

# Run with coverage
go test -coverprofile=coverage.out ./...
go tool cover -html=coverage.out
```

## Best Practices

### Unit Testing

1. **Isolation**: Each test should be independent and not rely on other tests
2. **Fast**: Unit tests should run quickly (< 5 seconds total)
3. **Deterministic**: Tests should produce consistent results
4. **Clear Names**: Test names should describe what they test
5. **Single Assertion**: Prefer one logical assertion per test

### Integration Testing

1. **Realistic Environment**: Test in conditions similar to production
2. **Cleanup**: Always clean up resources after tests
3. **Timeouts**: Set appropriate timeouts for external dependencies
4. **Retries**: Implement retry logic for flaky network tests
5. **Logging**: Log detailed information for debugging failures

### Test Maintenance

1. **Keep Updated**: Update tests when code changes
2. **Remove Dead Code**: Delete unused or obsolete tests
3. **Refactor**: Keep tests DRY (Don't Repeat Yourself)
4. **Document**: Add comments for complex test logic
5. **Review**: Include tests in code reviews

### Performance

1. **Warmup**: Allow services to warm up before benchmarking
2. **Consistent Load**: Use wrk2 for deterministic load testing
3. **Monitor**: Check metrics during performance tests
4. **Baseline**: Establish performance baselines
5. **Trends**: Track performance over time

### CI/CD

1. **Fast Feedback**: Run unit tests first, integration tests later
2. **Parallel**: Run independent tests in parallel
3. **Caching**: Cache dependencies (Maven, Go modules)
4. **Artifacts**: Save test reports and logs
5. **Notifications**: Alert on test failures

## Additional Resources

### Documentation
- [Project Structure](STRUCTURE.md)
- [Services & Docker Builds](../services/README.md)
- [Security Guidelines](SECURITY.md)
- [Code Quality Standards](LINTING_AND_CODE_QUALITY.md)
- [Integration Tests README](../integration-tests/README.md)

### Framework Docs
- [Quarkus Testing](https://quarkus.io/guides/getting-started-testing)
- [Spring Boot Testing](https://docs.spring.io/spring-boot/docs/current/reference/html/features.html#features.testing)
- [Micronaut Testing](https://docs.micronaut.io/latest/guide/#testing)
- [Helidon Testing](https://helidon.io/docs/v4/testing)
- [Spark Java](https://sparkjava.com/documentation)
- [Javalin Testing](https://javalin.io/documentation)
- [Dropwizard Testing](https://www.dropwizard.io/en/stable/manual/testing.html)
- [Vert.x Testing](https://vertx.io/docs/vertx-junit5/java/)
- [Pekko HTTP](https://pekko.apache.org/docs/pekko-http/current/)
- [Go Testing](https://go.dev/doc/tutorial/add-a-test)
- [Django Testing](https://docs.djangoproject.com/en/5.2/topics/testing/)
- [OpenTelemetry Java](https://opentelemetry.io/docs/instrumentation/java/)
- [OpenTelemetry Go](https://opentelemetry.io/docs/instrumentation/go/)
- [OpenTelemetry Python](https://opentelemetry.io/docs/instrumentation/python/)

### Tools
- [RestAssured Documentation](https://rest-assured.io/)
- [MockMvc Reference](https://docs.spring.io/spring-framework/reference/testing/spring-mvc-test-framework.html)
- [WebTestClient Guide](https://docs.spring.io/spring-framework/reference/testing/webtestclient.html)
- [Fiber Testing](https://docs.gofiber.io/api/app#test)
- [wrk2 Load Testing](https://github.com/giltene/wrk2)

---

**Last Updated**: March 2026  
**Version**: 2.0.0  
**Maintained by**: Observability-Benchmarking Team
