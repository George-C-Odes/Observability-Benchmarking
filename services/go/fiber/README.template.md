# Go Load-Test Target Service

A small, **high-performance** HTTP service designed to be an excellent target for load-testing while showcasing **production-grade OpenTelemetry** instrumentation and a **Grafana LGTM+** stack (Loki, Grafana, Tempo, Mimir) plus **Pyroscope** profiling.

Highlights:
- Clean structure and SOLID-friendly boundaries (config / telemetry / server / handlers).
- Fast HTTP stack (**Fiber**).
- Best-practice OpenTelemetry for **traces + metrics** (and optional **logs**).
- Optional **trace-to-profile** correlation using Grafana's **Span Profiles** (Pyroscope + `otel-profiling-go`).

---

## Endpoints

### `GET /hello/virtual`
Returns the JSON string `"Hello from GO REST value-1"`, read from the cache.

Optional query parameters:
- `log` (bool, default: `false`)  
  When enabled, logs the message `goroutine thread :` with the number of running goroutines
  (`goroutines`) and the process ID (`pid`). Go does not expose goroutine IDs.
- `sleep` (int seconds, default: `0`)  
  Sleeps for the requested number of seconds before completing the request.

Example:
```
/hello/virtual?log=true&sleep=1
```

### Health
- `GET /healthz` → 200 when running

---

## Quick start (local)

### Prerequisites
- Go **{{GO_VERSION}}** (repository toolchain)
- Docker (optional)

### Run

> First time setup: run `go mod tidy` to generate an up-to-date `go.sum`.

```bash
export PORT=8080
go run ./cmd/server
```

Then:
```bash
curl "http://localhost:8080/hello/virtual?log=true&sleep=1"
```

---

## Run with Grafana Alloy (OTLP)

This service exports telemetry using OTLP/gRPC.

Minimal env:
```bash
export OTEL_EXPORTER_OTLP_ENDPOINT="http://alloy:4317"
export OTEL_EXPORTER_OTLP_INSECURE="true"
export OTEL_SERVICE_NAME="go"
export DEPLOYMENT_ENV="local"
```

Notes:
- Traces and metrics are stable in OpenTelemetry Go; logs are still experimental/beta (this project keeps OTLP logs optional).
- The Fiber middleware (`otelfiber`) produces standard HTTP server spans and metrics out of the box.
- Runtime metrics (memory, GC, goroutines, etc.) are enabled via the OTel runtime instrumentation.

---

## Trace-to-profile correlation (Span Profiles)

This project supports Grafana's **Span Profiles** approach:
- Start Pyroscope profiling (Go push mode).
- Wrap the OTel TracerProvider with `otel-profiling-go` so profile samples are labeled with span IDs.

Guide:
https://grafana.com/docs/pyroscope/latest/configure-client/trace-span-profiles/go-span-profiles/

Enable:
```bash
export PYROSCOPE_SERVER_ADDRESS="http://pyroscope:4040"
export PYROSCOPE_APPLICATION_NAME="agent/go"
# Optional: "cpu,alloc,inuse,goroutines,mutex,block"
export PYROSCOPE_PROFILE_TYPES="cpu,alloc,inuse,goroutines"
```

---

## Configuration

| Env var                       |                 Default | Description                                                 |
|-------------------------------|------------------------:|-------------------------------------------------------------|
| `PORT`                        |                  `8080` | HTTP port                                                   |
| `CACHE_SIZE`                  |                 `50000` | Size of pre-built cache                                     |
| `CACHE_IMPL`                  |                `theine` | `slice`, `map`, `ristretto`, `theine`, or `otter`           |
| `LOG_LEVEL`                   |                  `info` | `debug`, `info`, `warn`, `error`                            |
| `OTEL_EXPORTER_OTLP_ENDPOINT` |                      `` | OTLP endpoint URL/host                                      |
| `OTEL_EXPORTER_OTLP_INSECURE` |                  `true` | Use insecure OTLP (common for local stacks)                 |
| `OTEL_TRACES_SAMPLER_ARG`     |                   `1.0` | Trace sampling ratio (0..1), used with `*traceidratio*`     |
| `OTEL_TRACES_SAMPLER`         | `parentbased_always_on` | Trace sampler                                               |
| `OTEL_METRIC_EXPORT_INTERVAL` |                 `15000` | Metric export interval in integer milliseconds (15 seconds) |
| `OTEL_LOGS_ENABLED`           |                 `false` | Export logs via OTLP (experimental)                         |
| `PYROSCOPE_SERVER_ADDRESS`    |                      `` | Enables Pyroscope push mode                                 |
| `PYROSCOPE_APPLICATION_NAME`  |                      `` | Pyroscope app name                                          |

### HTTP instrumentation

| Env var                         | Default                   | Compose        | Description                                                                          |
|---------------------------------|---------------------------|----------------|--------------------------------------------------------------------------------------|
| `OTEL_HTTP_ENABLED`             | `true`                    | `true`         | Install the HTTP instrumentation. `false` disables both HTTP traces and HTTP metrics |
| `OTEL_HTTP_TRACES_ENABLED`      | `true`                    | `true`         | Create a server span per request                                                     |
| `OTEL_HTTP_TRACES_MODE`         | `otelfiber`               | `otelfiber`    | `otelfiber` (standard middleware) or `minimal` (a reduced custom span)               |
| `OTEL_HTTP_SPAN_NAME_MODE`      | `constant`                | `method_route` | `constant`, `method`, `route`, `path`, `method_route`, or `method_path`              |
| `OTEL_HTTP_PROPAGATION_ENABLED` | `true`                    | `true`         | Read the W3C trace context of incoming requests                                      |
| `OTEL_HTTP_METRICS_ENABLED`     | `false`                   | `true`         | Record the `http.server.*` metrics                                                   |
| `OTEL_HTTP_COLLECT_CLIENT_IP`   | `false`                   | `false`        | Add the client address to spans                                                      |
| `OTEL_HTTP_IGNORE_PATHS`        | `/healthz,/readyz,/livez` | same           | Comma-separated paths without spans or metrics; a trailing `*` matches a prefix      |
| `APP_HANDLER_SPANS_ENABLED`     | `false`                   | `false`        | Add a nested span inside the handler                                                 |

`OTEL_HTTP_TRACES_MODE=minimal` does less tracing work than the other benchmark services, so
its results are **not comparable** with theirs. The same applies when traces or metrics are disabled.

### Metric export interval

Use `OTEL_METRIC_EXPORT_INTERVAL=15000`, not `15s`. Although the application's
duration parser accepts both, the Go SDK reads this environment variable before
applying the explicit interval option and logs a parse warning for `15s`.
The legacy application-only alias `OTEL_METRICS_EXPORT_INTERVAL` still accepts
duration strings when the standard singular variable is unset.

In Compose, set `GO_METRIC_EXPORT_INTERVAL_MS` in `compose/.env` (default `15000`).
Keep it equivalent to the Java `METRIC_OTEL_INTERVAL` setting (`15s` by default)
to preserve benchmark fairness. Recreate the `go` container after changing it;
restarting an existing container does not update its environment.

---

## Build

### Tests
```bash
go test ./... -race
```

### Docker
```bash
docker build -t {{GO_IMAGE}} .
docker run --rm -p 8080:8080 {{GO_IMAGE}}
```

---

## Local quality checks

This module is fully wired into the repository's Go quality and coverage
workflows, and the local commands below mirror those CI checks closely.

### Direct commands

```bash
cd services/go/fiber
go mod download
go vet ./...
golangci-lint run
go test ./... -race -count=1
go build -o bin/server ./cmd/server

# Same vulnerability scan as CI, where findings fail the job
go install golang.org/x/vuln/cmd/govulncheck@latest
govulncheck ./...

# Coverage
go test ./... -race -count=1 -coverprofile=coverage.out -covermode=atomic
go tool cover -func=coverage.out
go tool cover -html=coverage.out -o coverage.html
```

### Makefile shortcuts

```bash
cd services/go/fiber
make lint
make test
make coverage
```

## CI, reporting, and coverage

- **Lint / quality workflow**: `.github/workflows/go_quality.yml`
  - verifies `go.mod` / `go.sum` tidiness, then runs `go vet`, `golangci-lint run`, `go build`, and `govulncheck`
  - uploads a hosted HTML quality report artifact: `quality-report-go`
- **Coverage workflow**: `.github/workflows/go_coverage.yml`
  - runs `go test -race -coverprofile=coverage.out -covermode=atomic`
  - uploads `coverage.out` and `coverage.html`
  - rewrites coverage paths into `coverage-codecov.out` before uploading to Codecov
  - enforces the module statement threshold of **90%**
  - fails the gate when coverage jobs fail or profiles are missing or unreadable
- **Codecov flag**: `go-fiber`
  - mapped in the repository root `codecov.yml` to `services/go/fiber/`

Hosted report URL on GitHub Pages:

```text
https://george-c-odes.github.io/Observability-Benchmarking/quality/go/
```

## Testing notes

The current unit tests cover:

- handler behavior for `/hello/virtual`
- query parameter parsing and validation (`sleep`, `log`, bad values)
- cache implementations and hit/miss behavior
- configuration parsing from environment variables
- supported duration units, metric export interval precedence, and explicit Pyroscope opt-out
- cumulative `hello.request.count` collection, endpoint attributes, error responses, and `int64` saturation
- continued endpoint operation when metric creation or callback registration fails
- logging and trace-correlation helpers
- HTTP tracing middleware utilities
- OpenTelemetry and Pyroscope setup using deterministic test doubles where needed
- root sampling decisions and sampled/unsampled remote-parent behavior
- real process startup, bind-error logging, and return through cleanup when the listen address is already in use

### Coverage scope

No source files of this module are excluded. In particular, `cmd/server/main.go`
also contains the unit-tested HTTP instrumentation setup; excluding the whole
file would hide that logic along with the tested startup and bind-failure cleanup
path. OS signal delivery remains a candidate for subprocess/integration tests. The
`internal/buildinfo` version variable has no executable statements, so a Codecov
exclusion would not improve Go statement coverage.

The CI gate and summaries use the full Go statement profile. Codecov receives
the same profile with repository-relative paths and reports line coverage;
its percentages need not exactly match Go's statement percentages. A future
`codecov.yml` ignore rule would affect only Codecov, not the CI gate or local
`go tool cover` reports.

If your local Windows Go toolchain has filesystem-permission issues with the
managed toolchain cache or C toolchain headers, run the same commands in Docker
instead. The GitHub Actions workflows run on Linux and remain the source of
truth for `-race`, build, and coverage parity.

---

## Project layout

```
cmd/server/                 # entrypoint
internal/config/            # env parsing + defaults
internal/otel/              # OTel + Pyroscope setup (batching, resources)
internal/logging/           # slog helpers + trace correlation
internal/cache/             # cache implementations (slice/map)
internal/handlers/          # HTTP handlers + unit tests
```

## Local coverage gate

`make build` runs race-enabled tests with coverage, enforces this module's statement
threshold from `scripts/coverage/coverage-thresholds.json`, and then builds the server at
`bin/server`. The ignored `bin/` directory keeps binaries outside source audits.
`make coverage` enforces the same gate without compiling the server. Python 3 and
a CGO-capable C toolchain are required; use `make PYTHON=python3 build` where needed.
Native Go does not measure branch coverage.
