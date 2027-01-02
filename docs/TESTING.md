<!-- Generated from `docs/TESTING.template.md` via `scripts/readmes/render-readmes.mjs`. Do not edit `docs/TESTING.md` directly. -->

# Testing Guide

This guide lists the tests of each module, how to run them, and the coverage that a change must reach.

## Overview

| Level             | Question                                                                       | Tool                                            | Runs in CI                      |
|-------------------|--------------------------------------------------------------------------------|-------------------------------------------------|---------------------------------|
| Unit tests        | Does a module behave as specified?                                             | JUnit, Go `testing`, Django test runner, Vitest | Yes                             |
| Coverage gates    | Are at least 90% of lines and branches (Go: statements) tested in each module? | JaCoCo, coverage.py, Vitest, Go coverage        | Yes                             |
| Script tests      | Do the verification, version, and CI helpers work?                             | Node test runner, Python `unittest`             | Yes                             |
| Integration tests | Do the running services respond, and does their telemetry arrive?              | `run-integration-tests.sh`                      | No, they need the running stack |
| Parity tests      | Does every service perform the same work?                                      | The `parity` group of the integration tests     | No, they need the running stack |
| Benchmarks        | How much throughput and latency does a service reach?                          | wrk2 and `verify-run.mjs`                       | No                              |

Native images have no unit tests, except one startup test of Spring Tomcat. They share their source with the JVM modules, and the integration tests check the running images.

## Unit tests

### Java

Requirements: Java 25 and Maven 3.10.3. The image builds use the same versions, so they are an alternative to a local installation.

The tests are in `src/test/java` of each JVM module under `services/java` and in `utils/orchestrator`. They cover the routes with their parameters, the service logic, the cache, the configuration, and the telemetry wiring.

```bash
# One module: tests, coverage gate, and style checks
mvn -f services/java/quarkus/jvm/pom.xml clean verify
```

JVM modules: `quarkus/jvm`, `spring/jvm/tomcat`, `spring/jvm/netty`, `micronaut/jvm`, `helidon/se/jvm`, `helidon/mp/jvm`, `spark/jvm`, `javalin/jvm`, `dropwizard/jvm`, `vertx/jvm`, and `pekko/jvm`.

### Go

Requirements: Go 1.27.5. Tests are beside the package that they test.

```bash
cd services/go/fiber
golangci-lint run
go vet ./...
go test ./... -race -count=1
```

`make lint`, `make test`, and `make coverage` run the same checks. The unit tests use local telemetry providers, and the export of OTLP data is tested against a collector inside the test.

### Python (Django)

Requirements: Python 3.13.18. Both runtimes use the shared tests in `services/python/django/gunicorn/common/src/obbench_django_common/tests`:

```bash
cd services/python/django/gunicorn/WSGI   # or ASGI
OTEL_SDK_DISABLED=true python manage.py test obbench_django_common.tests --verbosity=2
```

`OTEL_SDK_DISABLED=true` prevents connections to a collector during the tests.

#### Reproducing the Django workflows

Three workflows cover Django:

- `.github/workflows/django_python_quality.yml` — Ruff lint and format checks for all three packages, checks of the repository's Django scripts, and Qodana
- `.github/workflows/django_python_coverage.yml` — runs the shared tests in the WSGI and ASGI services under `coverage.py`, and enforces the coverage limits. `manage.py test` also performs Django's system checks
- `.github/workflows/django_images.yml` — builds both images from the Compose definition, then checks the interpreter version, the endpoint, and that Pyroscope receives CPU profiles labelled with the request span. Run it locally with `node scripts/ci/django-image-smoke.mjs platform` (or `reactive`); it needs Docker and Node.js. If the Docker CLI is not in a standard location, set `DOCKER_CLI` to its absolute path

To run the same checks locally, with a syntax check and Django's system check in addition:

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

### Dashboard

#### Versions

```
Node.js: 26.15.1
Next.js: 16.5.3
React: 19.3.1
TypeScript: 7.1.2
Vitest: 5.1.2
@vitest/coverage-v8: 5.1.2
Oxlint: 1.100.0
Oxfmt: 0.85.0
```

#### Test structure

The dashboard uses a dual-environment Vitest configuration:

| Config File                | Environment | Tests Covered                                            |
|----------------------------|-------------|----------------------------------------------------------|
| `vitest.config.node.mts`   | `node`      | `lib/**/*.test.{ts,tsx}`, `app/api/**/*.test.*`          |
| `vitest.config.dom.mts`    | `jsdom`     | `app/components/**/*.test.*`, `app/hooks/**/*.test.*`    |
| `vitest.config.shared.mts` | —           | Shared resolve aliases, pool settings, coverage excludes |

API routes and libraries run without a DOM. Components and hooks run in jsdom with React Testing Library.

The `.mts` configs use explicit import extensions for Vite's native ESM loader,
without changing the dashboard's package-wide module type. `isolate: true` stays
explicit because tests use module mocks and global state. Vitest's suggestion to
disable isolation is a performance estimate, not a correctness warning;
`clearMocks` alone does not reset module caches, implementations, or globals.

Vitest 5 clears mock call history before each test by default. The shared
configuration keeps `clearMocks: true` explicit: tests must establish their own
call expectations and cannot depend on calls from module setup or earlier tests.
This clears call history without resetting mock implementations.

#### Shared test helpers (`__tests__/_helpers/`)

| Helper                         | Purpose                                                                           |
|--------------------------------|-----------------------------------------------------------------------------------|
| `mocks.ts`                     | Reference mock factory objects (`CLIENT_LOGGER_MOCK`, `SERVER_LOGGER_MOCK`, etc.) |
| `consoleSpy.ts`                | `silenceConsole()` — spies on all four `console.*` methods                        |
| `storage.ts`                   | `createMockStorage()` — in-memory `Storage` stub                                  |
| `useJobRunner.test-helpers.ts` | `MockEventSource`, `MockBroadcastChannel`, `installMockGlobals`                   |

#### Running dashboard tests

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

#### Full quality gate

The workflow `.github/workflows/nextjs_dash_quality.yml` runs this sequence:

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

## Integration tests

The integration tests need a running stack. They check responses, health, logs, the arrival of metrics, logs, and traces, and the parity between services:

```bash
WRK_AUTORUN=false docker compose --project-directory compose --profile=OBS --profile=SERVICES up -d quarkus-jvm
bash integration-tests/run-integration-tests.sh --services quarkus-jvm --groups deployment,telemetry,parity
```

The [integration test guide](../integration-tests/README.md) describes all groups, settings, and the parity contract.

## Benchmarks

Benchmarks are measurements, not tests, and have no pass or fail threshold for performance. The [method](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking) describes the procedure, and `node scripts/benchmarks/verify-run.mjs` checks whether a result is supported by the metrics of the service.

## Code coverage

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
Maven `verify` phase.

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

- Builds and tests each module in a job of its own.
- Parses the JaCoCo XML report and writes a coverage table to the
  **GitHub Step Summary**.
- Uploads the full HTML and XML report as an artifact named
  `coverage-java-{module}` (retained for 30 days).

#### Hard per-module gates

`scripts/coverage/coverage-thresholds.json` is the single coverage policy for the 17 application
modules: 11 JVM services, the Java orchestrator, the Go service, two Django runtimes,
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

Required checks should name the module checks (`Coverage (<module>)` and `Dashboard Coverage`) and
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
production compilation. It:

- Installs dependencies with `npm ci` (deterministic, cache-friendly).
- Runs coverage for both Node and DOM environments sequentially, collecting DOM
  evidence even when Node tests fail.
- Enforces the configured dashboard line and branch thresholds from both reports.
- Parses the Vitest JSON coverage summaries and writes a coverage table to
  the **GitHub Step Summary** (lines, statements, functions, branches for
  each environment).
- Computes a **combined weighted average** row that mirrors Codecov's
  calculation (covered ÷ total summed across both environments), so that the
  two figures can be compared.
- Uploads the full HTML + JSON + LCOV reports as artifacts named
  `coverage-nextjs-dash-node` and `coverage-nextjs-dash-dom` (retained for
  30 days).
- Uploads LCOV reports to Codecov with flags `nextjs-dash-node` and
  `nextjs-dash-dom`.

#### Limitations

Async Server Components (`page.tsx`, `layout.tsx`) are not covered, because they need the
Next.js server. There are no end-to-end browser tests.

### Codecov (repo-wide visibility)

[Codecov](https://codecov.io/github/George-C-Odes/Observability-Benchmarking) shows coverage trends and comments on pull requests.

Codecov is **informational only** — its status checks are set to
`informational: true`. Each module job enforces its configured hard thresholds
through `scripts/coverage/coverage_gate.py`, independently of Codecov.

#### Configuration

The repository-level `codecov.yml` (at the repo root) defines:

- **Flags** — one per module, named `java-{matrix.name}` (e.g.
  `java-spring-tomcat`, `java-orchestrator`) for Java,
  `nextjs-dash-{env}` (e.g. `nextjs-dash-node`, `nextjs-dash-dom`) for the
  Next.js dashboard, and `go-{module}` (e.g. `go-fiber`)
  for Go, plus `python-{module}` (`python-django-platform`,
  `python-django-reactive`) for Django. Each flag maps to the module's source path so Codecov
  can attribute coverage lines correctly.
- **Components** — language-level groups that aggregate flags:
  - `java_services` — all 12 Java/Maven modules
  - `nextjs_dashboard` — Next.js dashboard (node + DOM coverage)
  - `go_services` — the Go module (`go-fiber` flag)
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

Each job of the **Java Coverage** workflow uploads its `jacoco.xml` to Codecov through
`codecov/codecov-action`, pinned to a commit SHA.

The upload runs only when the build step succeeds.

Each matrix leg in the **Go Coverage** workflow first rewrites `coverage.out`
to `coverage-codecov.out` before uploading to Codecov. Go coverage profiles use
the module name as their path prefix (for example `hello/cmd/server/main.go`),
but Codecov needs repository-relative paths such as
`services/go/fiber/cmd/server/main.go`. The rewrite step keeps the
artifact upload in native Go format while making the Codecov upload line up with
the source tree of the repository.

The **Django Python Coverage** workflow uploads its `coverage.xml` in the same way, with the flags
`python-django-platform` and `python-django-reactive`.

#### Authentication

Uploads use the repository secret `CODECOV_TOKEN`. A failed upload does not fail a job.

### Go — native `go test` coverage

The Go module (`services/go/fiber`) uses Go's
built-in coverage tooling.

#### Running locally

```bash
cd services/go/fiber
go test ./... -race -coverprofile=coverage.out -covermode=atomic

# Text summary → stdout
go tool cover -func=coverage.out

# HTML report → open in browser
go tool cover -html=coverage.out -o coverage.html
```

#### CI workflow

The **Go Coverage** GitHub Actions workflow
(`.github/workflows/go_coverage.yml`) runs on every PR and push to `main`
that touches `services/go/**`. It:

- Runs tests with coverage for each module in a matrix (currently one job:
  `go-fiber`).
- Parses the Go coverage profile and writes a coverage table to the
  **GitHub Step Summary** (statements covered/missed/total/%, per-file
  breakdown, and function-level detail).
- Generates an HTML coverage report via `go tool cover -html`.
- Uploads `coverage.out` and `coverage.html` as artifacts named
  `coverage-go-fiber` (retained for 30 days).
- Rewrites the profile to `coverage-codecov.out` for Codecov path mapping, then
  uploads coverage with the flag `go-fiber`.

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

## Script tests

The [script index](../scripts/README.md) lists the focused test of each helper. They need no running containers, except where the index says so:

```bash
node --test scripts/benchmarks/*.test.mjs
python -m unittest discover -s integration-tests -v
```
