# wrk2 Load Generation

This folder builds the repo's `wrk2` utility image and provides the scripts used by the `wrk2` service in `compose/utils.yml`.

## What this container does

- Always starts a **readiness endpoint** on `http://0.0.0.0:3003/ready` (served by `busybox httpd`).
- Optionally runs load tests automatically on startup.
- Stays running indefinitely so you can `exec` into it and run additional benchmarks.

## Benchmark targets

The benchmark URLs are defined in a single config file:

- **`config/benchmark-targets.txt`** — one full URL per line (e.g. `http://quarkus-jvm:8080/hello/platform`).
- Blank lines and lines starting with `#` are ignored.
- Managed via the Dashboard **Benchmark Targets** tab, or by editing the file directly.

The file is mounted into the container at `WRK_TARGETS_FILE` (default `/workspace/config/benchmark-targets.txt`).

At the start of each run, `benchmark.sh` reads every non-comment URL from the file and benchmarks each one in order.

## Readiness endpoint

The readiness server is implemented in `script/ready.sh` using `busybox httpd`.

- Port: `WRK_READY_PORT` (default `3003`)
- Path: `/ready`
- Response body: `OK`

With Docker Compose, the healthcheck probes:

- `http://127.0.0.1:3003/ready`

## Running benchmarks

Benchmarks are executed by `script/benchmark.sh`.

### Auto-run on container start

Controlled by:

- `WRK_AUTORUN=true|false` (default: `true`)

If `WRK_AUTORUN=false`, the container becomes an always-on worker with `/ready` and you run `benchmark.sh` manually via `docker exec`.

#### Exit-after-autorun mode

If you want the container to **exit automatically when the auto-run finishes**, enable:

- `WRK_EXIT_AFTER_AUTORUN=true|false` (default: `false`)

Behavior:

- Only applies when `WRK_AUTORUN=true`.
- After `benchmark.sh` completes, the container stops (exit code is the same as the benchmark script's exit code).
- This is useful for "run benchmarks and stop" CI-like workflows.

### On-demand (exec into container)

If the compose stack is already running:

```bash
docker compose --project-directory compose -f compose/utils.yml exec wrk2 sh -lc \
  "WRK_ITERATIONS=1 WRK_SAVE_LOGS=auto /script/benchmark.sh"
```

The script also supports help output:

```bash
docker compose --project-directory compose -f compose/utils.yml exec wrk2 /script/benchmark.sh --help
```

## Verifying a run

The wrk2 output alone is not accepted as evidence for a published result ([ADR-0006](../../docs/adr/0006-verify-results-with-server-side-telemetry.md)). After a run, compare it with the metrics that the services exported to Mimir:

```bash
# Latest run in results/benchmarks
node scripts/benchmarks/verify-run.mjs
# A specific run
node scripts/benchmarks/verify-run.mjs results/benchmarks/20270101_120000
```

The command needs Node.js 24 or later and the running observability stack. Run it before restarting any service, because it also records which containers were measured. It writes `summary.json` and `summary.md` to the run directory.

| Exit code | Meaning |
|-----------|---------|
| 0 | Every measurement is verified |
| 1 | At least one measurement is disputed, unverified, or failed |
| 2 | The check could not run, for example because Mimir is not reachable |

`MIMIR_URL` selects another Mimir instance (default `http://127.0.0.1:9009`), and `DOCKER_CLI` another Docker executable.

A published run needs the protocol in [ADR-0007](../../docs/adr/0007-separate-warm-up-and-measurement.md):

```bash
WRK_SOURCE="$(node scripts/benchmarks/describe-source.mjs)" \
WRK_WARMUP=180s WRK_DURATION=180s WRK_ITERATIONS=3 WRK_EXIT_AFTER_AUTORUN=true \
  docker compose --project-directory compose --profile=RAIN_FIRE up -d --build --force-recreate wrk2
docker logs -f wrk2
```

## Output locations & filenames

The benchmark script can write logs to:

1. **Inside the container** under `WRK_BENCH_DIR` (default `/benchmarks`).
   - In compose, `/benchmarks` is mounted as **tmpfs**, so data does **not** persist after container stop.

2. **Export to host** under `WRK_EXPORT_DIR` (default empty).
   - In compose, this is `/exports` and is bind-mounted to `results/benchmarks` in the repository.
   - Each completed benchmark log is immediately copied to:
     - `/exports/<run-id>/<same_filename>`

Each run has its own directory, named after its start time (`YYYYMMDD_HHMMSS`). It also contains `run.json` with the load settings and `measurements.ndjson` with the time window of each measurement. Both are needed to verify the run.

### Filename format

Each benchmark log uses an iteration-aware name (the same filename for both internal + exported copy):

- `HHMMSS__iterN__<url_label>_<threads>_<connections>_<duration>_<rate>.log`

The URL label is derived from the target URL (host and path, with special characters replaced).

Example:

- `005426__iter3__quarkus-jvm_8080_hello_reactive_5_200_3m_120000.log`

The iteration counter is the loop counter in `benchmark.sh`.

## Permissions / Windows notes

Writing to Windows bind mounts (especially on Docker Desktop) can be permission-sensitive.

This setup avoids most issues by:

- using tmpfs at `/benchmarks` for the main write path (always writable)
- exporting completed logs to `/exports` (host bind mount)

If `/exports` is not writable, export is skipped with a warning and the benchmark still runs (logs remain inside `/benchmarks`).

The `wrk2` service defaults to running as root for portability:

- `user: "${WRK_UID:-0}:${WRK_GID:-0}"`

On Linux/WSL, if your host bind mount requires a specific owner, set `WRK_UID`/`WRK_GID` accordingly.

## Timezone handling

- The image includes `tzdata`.
- Compose sets `TZ` via `${TIMEZONE:-Europe/Nicosia}`.
- Scripts call `apply_tz` (see `script/lib.sh`), which updates `/etc/localtime` and `/etc/timezone` at runtime.

This affects benchmark filenames because timestamps use `date`.

## Common environment variables

The `wrk2` service in `compose/utils.yml` wires these (you can override via `.env` or your shell):

- Target selection:
  - `WRK_TARGETS_FILE` (path to the benchmark targets file, default `/workspace/config/benchmark-targets.txt`)

- Load shape:
  - `WRK_THREADS`
  - `WRK_CONNECTIONS`
  - `WRK_WARMUP` (load before each measurement with a discarded result, `0` = none)
  - `WRK_SETTLE` (whole seconds without a unit; time without load after each warm-up and measurement, so that telemetry can arrive)
  - `WRK_DURATION` (e.g. `30s`, `3m`)
  - `WRK_RATE` (required for wrk2 `-R`; 120000 for the saturation test, 3000 or 300 for the [fixed-rate test](../../docs/adr/0008-measure-at-a-sustainable-rate.md))

- Evidence:
  - `WRK_SOURCE` (commit under test, from `node scripts/benchmarks/describe-source.mjs`; required for a published run)

- Looping:
  - `WRK_SLEEP_INIT` (seconds)
  - `WRK_SLEEP_BETWEEN` (seconds)
  - `WRK_ITERATIONS` (0 = loop forever)

- Logging:
  - `WRK_SAVE_LOGS=true|false|auto`
  - `WRK_BENCH_DIR` (default `/benchmarks`)
  - `WRK_EXPORT_DIR` (default empty; set to `/exports` in compose)

- Readiness:
  - `WRK_READY_PORT` (default `3003`)

## Compose integration

The service definition lives in:

- `compose/utils.yml` (`services.wrk2`)

It exposes the readiness port and exports benchmark logs to the host under:

- `results/benchmarks` in the repository

## Quick sanity checks

These are lightweight checks you can run to confirm the container is up, the readiness endpoint responds, and `wrk` works.

### 1) From the host (HTTP probe)

```bash
curl -fsS http://localhost:3003/ready
```

Expected: output contains `OK`.

### 2) From inside the container (same as the integration test)

```bash
docker exec wrk2 /wrk2/wrk -t1 -c1 -d1s -R1 --timeout 3s http://0.0.0.0:3003/ready
```

Expected: wrk output includes a `Transfer/sec` line.

## Further sanity testing

For a broader end-to-end sanity suite (services + observability + wrk2 readiness/exec checks), see:

- `integration-tests/README.md`
