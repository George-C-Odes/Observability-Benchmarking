# Orchestrator

A Quarkus service that controls the Docker Compose environment of this repository. It accepts a restricted set of Docker commands over HTTP, runs one at a time, and streams the output as server-sent events (SSE). The [dashboard](../nextjs-dash/README.md) uses it, and so can any HTTP client.

Clients never access the Docker engine themselves. The orchestrator decides which commands may run ([ADR-0010](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0010-restrict-orchestrator-commands)). It is intended for a single developer on a local machine, not for shared or public networks.

## Functions

- Runs a validated, allowlisted Docker command (via `POST /v1/run`).
  - **Compose**: `docker compose up/down/ps/logs/pull/build/restart/start/stop/top/config/version/rm`
  - **Buildx**: `docker buildx build/ls/inspect/use/rm/stop/version/prune`
  - **Builder**: `docker builder prune -a --force`
  - **Read-only**: `docker ps/version/info/images`
  - Each subcommand has a list of permitted options; any other option is rejected. Files and build contexts must be local paths inside the workspace. Options that push images, write files, or pass secrets or additional privileges to a build are not permitted.
- Creates an async job and streams output/events over SSE.
- Enforces **single-flight execution** — only one job runs at a time (a second request gets `503 Service Unavailable`).
- Aggregates health checks for the rest of the stack (via `GET /v1/health`).
- Manages a workspace `.env` (via `/v1/env`).
- Manages the benchmark targets URL list (via `/v1/benchmark-targets`).
- Propagates `X-Request-Id` for request correlation across orchestrator logs and SSE events.

## Job lifecycle

A run request creates a job, which can be observed in two ways:

1. **Snapshot**: `GET /v1/jobs/{id}` gives status + latest known state.
2. **Stream**: `GET /v1/jobs/{id}/events` emits events as they happen.

The event stream includes:

- `log` — stdout/stderr output lines
- `status` — status messages, including heartbeats
- `summary` — machine-readable snapshot (QUEUED / RUNNING / terminal state)
- `terminalSummary` — final machine-readable snapshot (SUCCEEDED / FAILED / CANCELED)

## Security model

- `POST /v1/run`, `POST /v1/env`, `POST /v1/benchmark-targets`, and `GET /v1/env` require a bearer token (`Authorization: Bearer <api-key>`). Other read requests do not.
- The API key is `orchestrator.api-key`. Its default, `change-me`, is public. Change `ORCH_API_KEY` in `compose/.env` and recreate the orchestrator and the dashboard. `GET /v1/env` returns `********` in place of its value, and an update that contains this text keeps the stored value.
- Missing token → `401 Unauthorized`; wrong token → `403 Forbidden`.
- If the API key is blank/unset, authentication is **disabled**.
- Auth is enforced via the `@RequireOrchestratorAuth` name-binding annotation (JAX-RS `ContainerRequestFilter`).
- Requests must address the service as `localhost`, `127.0.0.1`, `[::1]` or `orchestrator` (the Compose service name). Any other `Host` gets `400 Bad Request`, which blocks DNS rebinding. The list is `quarkus.http.host-validation.allowed-hosts`.

The service has the Docker socket of the host, so access to it is equivalent to administrator access to the host. Compose publishes it on the loopback interface only. The command policy limits mistakes and misuse of the API; it is not a sandbox. Use beyond one local machine would require at least a reverse proxy with user accounts, rate limits, an audit log, and a narrower command policy.

## Endpoints

### Jobs

- `POST /v1/run` — submit a validated command
- `GET /v1/jobs/{id}` — job status snapshot
- `GET /v1/jobs/{id}/events` — Server-Sent Events stream of job events

Optional query param:
- `runId` can be used as a client-side correlation key. When a job is created with a `runId`, subsequent status/event calls should pass the same `runId`.

Resuming the event stream: every event has a numeric SSE `id`, starting at 1. Send the last one received as the `Last-Event-ID` header to get only newer events. Without it, or with an invalid value, the whole buffer is replayed. The buffer holds the last `ORCH_MAX_BUFFER_LINES` events (default: 10000). If the next event has already left it, the stream continues with the oldest one still held; a jump in the IDs shows the gap.

Errors: an unknown job, for example after a restart, returns `404 Not Found`; a `runId` that doesn't match the job returns `409 Conflict`.

### Presets

- `GET /v1/commands` — list preset commands discovered from IntelliJ `.run` XML files

### Health aggregation

- `GET /v1/health` — aggregated health/readiness of configured services
  - optional query param `service=<name>` to filter to a single service

### Environment file management

- `GET /v1/env` — return `{ content, path, version }` for the configured env file, with the API key hidden (requires the token)
- `POST /v1/env` — update env file content (creates a backup); body: `{ "content": "...", "version": "..." }`

### Benchmark targets management

- `GET /v1/benchmark-targets` — return `{ urls, path, version }` for the configured benchmark targets file
- `POST /v1/benchmark-targets` — update the URL list, keeping the comments in the file (creates a backup); body: `{ "urls": ["http://...","http://..."], "version": "..." }`

`version` identifies the file content. If you send the one from your last read and the file has changed since, the update gets `409 Conflict` and nothing is written. Without `version`, the update overwrites any such change. Each update returns the new `version`.

For the env file, `version` covers the content with the API key hidden. Replacing one value of `ORCH_API_KEY` with another therefore causes no conflict: an update that contains the hidden key keeps the new value, and an update that contains a key overwrites it. Setting an empty key, or emptying it, does change the version.

### Quarkus built-ins

- `GET /q/health/ready` — Quarkus readiness

Swagger UI:
- http://localhost:3002/q/swagger-ui/

Health UI:
- http://localhost:3002/q/health-ui/

Swagger UI is included in the production build (`quarkus.swagger-ui.always-include=true`).

## Runtime requirements

[compose/utils.yml](../../compose/utils.yml) provides both mounts:

- the repository at `/workspace`
- the Docker socket at `/var/run/docker.sock`

The orchestrator uses the host Docker engine through the socket. That means bind mount source paths must be valid on the **host**.

Inside a container, the orchestrator therefore looks up its own `/workspace/compose` mount with `docker inspect`, and passes the repository's path on the host to `docker compose` as `HOST_REPO`. Without a usable mount it does not run Compose commands. `ORCH_CONTAINER_NAME` names the container to inspect; leave it empty when running directly on the host.

### Paths on Windows

Docker Desktop translates Windows paths for WSL2. If a Compose command fails with a mount error or "file not found", check that:

- the orchestrator was started with Docker Compose, from the clone that you want to use
- `ORCH_CONTAINER_NAME` is the name of the orchestrator's container

## Configuration

The settings are in `src/main/resources/application.yml`:

- `orchestrator.api-key`
- `orchestrator.max-buffer-lines`
- `orchestrator.heartbeat.interval-ms`
- `orchestrator.project-paths.*` (workspace root, compose dir, env file, container name)
- `orchestrator.health.*` (service health aggregation)

## Quality checks

The module has its own rules in `quality/`. The services under `services/java` use the shared Checkstyle rules.

- `mvn validate` runs the custom public-API Javadoc checker, Spotless, PMD, and CPD.
- `mvn verify` additionally runs the test suite, JaCoCo reporting/checks, and SpotBugs.
- These checks belong to the literal `quality` profile, active by default. Scanner
  bootstrap builds use `-P!quality` to compile symbols without repeating the checks;
  Java Coverage runs the full profile before merge.

## Run with Docker

Build the orchestrator image from the repository root:

```bash
docker buildx build --load -t orchestrator:4.0.2.1-java25 -f utils/orchestrator/Dockerfile utils/orchestrator
```

Start the orchestrator container (from the repository root):

```bash
docker compose --project-directory compose up orchestrator --no-recreate -d
```

Test readiness:

```bash
curl http://localhost:3002/q/health/ready
```

Run a Docker Compose command:

```bash
curl -X POST http://localhost:3002/v1/run \
  -H "content-type: application/json" \
  -H "authorization: Bearer change-me" \
  -d '{"command":"docker compose --project-directory /workspace/compose --profile=OBS up -d","runId":"run-1"}'
```

Stream the job output:

```bash
curl -N "http://localhost:3002/v1/jobs/<JOB_ID>/events?runId=run-1"
```

Check the health of the stack:

```bash
curl "http://localhost:3002/v1/health"
```

The dashboard at http://localhost:3001 provides the same functions in a browser.

## Troubleshooting

### 401 Unauthorized or 403 Forbidden

`401` means that the `Authorization: Bearer <api-key>` header is missing, and `403` that the key differs from `orchestrator.api-key`.

### The event stream ends early

A long command can exceed the timeout of a client or proxy. Reconnect with `Last-Event-ID`, or increase the timeout.

### Docker socket permission errors

- Confirm the orchestrator container has `/var/run/docker.sock` mounted.
- Confirm Docker Desktop is running.

### Compose bind-mount problems

- Recreate the orchestrator after moving the repository.
- On Windows, ensure the directory is shared with Docker Desktop.

## Logs

The output of a command is streamed to the clients and also written to the orchestrator's own log, which Alloy collects. Alloy reads the logs of the started containers from Docker.

## Local coverage gate

`mvn clean verify` enforces the configured line and branch coverage thresholds through
JaCoCo. Limits come from `scripts/coverage/coverage-thresholds.json`; run
`python scripts/coverage/sync_coverage_thresholds.py` from the repository root after changing
them. See [the coverage policy](../../docs/TESTING.md#hard-per-module-gates).
