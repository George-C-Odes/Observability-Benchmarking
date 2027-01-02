<!-- render-readmes: preserve-tables -->

# Dashboard

A Next.js application to operate the benchmark environment from a browser. It changes the configuration, starts services and load tests, and shows their health and logs. Everything that it does is also possible with Docker Compose alone.

The dashboard only presents data. Docker commands and file changes are requests to the [orchestrator](../orchestrator/README.md), which validates and runs them:

```text
Browser -> Next.js API routes (/api/*) -> Orchestrator -> Docker engine and compose/ files
```

It is intended for one user on a local machine. It has no login; see [Access and cross-origin requests](#access-and-cross-origin-requests). User accounts and a mobile app, which would use the orchestrator directly, are on the [roadmap](https://george-c-odes.github.io/Observability-Benchmarking/docs/roadmap).

## Functions

- **Environment:** edits `compose/.env`. The orchestrator keeps a backup of the previous file. **Reload** asks first if you have unsaved changes. If the file was changed elsewhere after it was loaded, nothing is saved and you are asked to reload. The same applies to the benchmark targets.
- **Benchmark targets:** selects the endpoints of the next wrk2 run, by language, framework, runtime, or thread model, and saves them to `config/benchmark-targets.txt`. URLs added to that file by hand appear in a **Custom** group and are kept on save. All and None include them; the other filters do not.
- **Script runner:** runs the command presets from `.run/`, for example to start the observability stack, the services, or a load test, and shows the output while the command runs.
- **Service health:** shows which services are up, and starts, restarts, stops, recreates, or deletes their containers. The card shows the response of the health check on request, and says when actions are turned off for the service. Delete asks for confirmation. So does Stop for the dashboard and the orchestrator, because the dashboard can't start those two again.
- **Project links and system information:** links to the tools of the stack, and shows versions and resources.
- **Logs:** shows the messages and uncaught errors of the browser, and the log of the Next.js server.

## Run

With Docker Compose, from the repository root:

```bash
docker compose --project-directory compose --profile=CONTROL up -d --build
```

This starts the dashboard and the orchestrator, as defined in [compose/utils.yml](../../compose/utils.yml). The dashboard is at http://localhost:3001. [Local development](#local-development) describes how to run it with Node.js.

## Troubleshooting

### The dashboard loads but actions fail

- Check that the orchestrator is running and reachable.
- Check these variables of the dashboard container:
  - `ORCH_URL` (server-to-server URL)
  - `ORCH_API_KEY`

### The event stream ends early

A reverse proxy may end long HTTP connections. Increase its idle timeout.

### Changes to the environment are not saved

- Check that Docker Desktop has access to the repo directory (Windows/macOS file sharing).

## Architecture

- `app/components/` contains the views, with a directory for each of the larger tabs. A tab is loaded and mounted when it is first opened and then stays mounted, so an unopened tab causes no requests, event streams, or timers. A tab that crashes, or whose code fails to download, shows the error and a **Try again** button; the other tabs keep working. Errors outside the tabs are caught by `app/error.tsx` and `app/global-error.tsx`.
- `app/hooks/` contains the state and side effects of the views. The hooks that read runtime settings are all in `useRuntimeConfig.ts`; each uses the defaults if its request fails.
- `app/api/` contains the routes that the browser calls. They check the input and forward requests to the orchestrator, which also avoids cross-origin requests from the browser. Rules about commands and files belong in the orchestrator.
- `lib/` contains code that does not depend on React. It must not import from `app/`; a lint rule checks it.
- `app/theme.ts` derives a text color from each theme color and selects black or white text for filled buttons. A test checks all themes against the contrast requirements of WCAG AA.

## Technology

- **Next.js**: v{{NEXTJS_VERSION}}
- **React**: v{{REACT_VERSION}}
- **Material-UI (MUI)**: v{{MUI_VERSION}}
- **TypeScript**: v{{TYPESCRIPT_VERSION}}
- **Vitest / coverage-v8**: v{{VITEST_VERSION}}
- **Oxlint**: v{{OXLINT_VERSION}}
- **Oxfmt**: v{{OXFMT_VERSION}}
- **Node.js**: v{{NODE_MAJOR_VERSION}}.{{NODE_MINOR_PATCH_VERSION}}

## Configuration

Compose passes these variables to the container:

- `ORCH_URL` (server-to-server URL, e.g. `http://orchestrator:3002`)
- `ORCH_API_KEY`

## API

Routes of the dashboard, used by the browser:

- Next.js app health: `GET /api/app-health`
- Next.js logs (snapshot): `GET /api/logs`
- Next.js logs (live SSE): `GET /api/logs/stream`
- Aggregated service health proxy: `GET /api/health`
- Env proxy: `GET/POST /api/env`
- Benchmark targets proxy: `GET/POST /api/benchmark-targets`
- Orchestrator proxy: `POST /api/orchestrator/submit`, `GET /api/orchestrator/status`, `GET /api/orchestrator/events`

Orchestrator endpoints that these routes call:

- Commands: `GET /v1/commands`
- Run a command: `POST /v1/run` (requires Authorization)
- Job status: `GET /v1/jobs/{id}`
- Job events (SSE): `GET /v1/jobs/{id}/events`
- Env file: `GET/POST /v1/env` (POST requires Authorization)
- Benchmark targets: `GET/POST /v1/benchmark-targets` (POST requires Authorization)
- Aggregated service health: `GET /v1/health`

### Orchestrator errors

When a call to the orchestrator fails, the response body is `{ "error": <code>, "message": <reason> }`:

| Status | `error`                    | Meaning                                                                  |
| ------ | -------------------------- | ------------------------------------------------------------------------ |
| 4xx    | `orchestrator_rejected`    | The orchestrator refused the request. The status and reason are its own. |
| 404    | `job_not_found`            | Job routes only: it does not know the job, for example after a restart.  |
| 409    | `stale_run`                | Job routes only: the job belongs to another run.                         |
| 503    | `orchestrator_busy`        | Another job is running.                                                  |
| 502    | `orchestrator_auth_failed` | It refused the dashboard's key. Check `ORCH_API_KEY`.                    |
| 502    | `orchestrator_unreachable` | It could not be reached, or its answer was unreadable.                   |
| 502    | `orchestrator_failed`      | It failed while handling the request.                                    |
| 504    | `orchestrator_timeout`     | It did not answer in time. The request may still have been carried out.  |

`POST /api/docker/control` checks a request before it calls the orchestrator. It answers `400` for a service or action it doesn't know and for recreating the orchestrator, and `403` if actions are disabled for the service (`SERVICE_ACTIONS_ENABLE_ALL`, `<SERVICE>_ACTIONS_ENABLE`).

`GET /api/orchestrator/events/meta` reports every failure except `job_not_found` and `stale_run` as `502` `orchestrator_unavailable`.

### Access and cross-origin requests

The dashboard has no login and adds the orchestrator key to the requests it forwards, so:

- Compose publishes it on `127.0.0.1` only, and `npm run dev` and `npm start` listen there too. To use it from another machine, prefer an SSH tunnel (`ssh -L 3001:127.0.0.1:3001 <host>`) over publishing the port.
- Every request must address it as `localhost`, `127.0.0.1`, `[::1]` or `nextjs-dash` (the Compose service name), or it gets `400`. This blocks DNS rebinding.
- State-changing routes accept requests from the dashboard's own origin only. Browser requests from any other origin get `403`, including other ports on localhost.
- `POST` requests must send `Content-Type: application/json`, or they get `415`. Command-line clients work as long as they set it.
- Other pages cannot embed the dashboard in a frame.

The checks live in `lib/requestGuard.ts`. `proxy.ts` applies the host check to every request. `withApiRoute` applies the origin and content-type checks, so every state-changing route must use that wrapper.

## Runtime configuration

The browser reads these settings from the server at run time, so a change needs a new container but no new image.

### Script Runner

Runtime config endpoint: `GET /api/script-runner/config`

Environment variables (passed into the `nextjs-dash` container):

- `SCRIPT_RUNNER_EVENT_STREAM_TIMEOUT_MS` (default: `1800000` = 30 minutes)
- `SCRIPT_RUNNER_EXEC_LOG_MAX_LINES` (default: `500`; up to 5000 lines are kept while you are scrolled up in the log)

### Logging

The browser and the server have separate log levels:

- `NEXTJS_DASH_CLIENT_LOG_LEVEL` (default: `info`)
  - one of: `debug | info | warn | error | silent`
  - level of the browser log, which is written to the console and shown in the Logs tab

- `NEXTJS_DASH_SERVER_LOG_LEVEL` (default: `info`)
  - one of: `debug | info | warn | error | silent`
  - level of the server log, which is written to the container log and shown in the Logs tab

### Application Logs

Runtime config endpoint: `GET /api/app-logs/config`

Environment variables:

- `APP_LOGS_CLIENT_MAX_ENTRIES` (default: `400`)
- `APP_LOGS_SERVER_MAX_ENTRIES` (default: `500`)

The types and defaults are in `lib/runtimeConfigTypes.ts`, which the routes and the hooks share.

### Adding a service

Add it to `lib/serviceCatalog.ts`, with the endpoints that load tests can call. Service Health, the service actions and Benchmark Targets all read that list. A test compares it with the health checks in the orchestrator's `application.yml`. To set its actions flag in Compose, add `<SERVICE>_ACTIONS_ENABLE` to `compose/utils.yml`.

## Development

### Prerequisites

- Node.js {{NODE_MAJOR_VERSION}}.{{NODE_MINOR_PATCH_VERSION}}
- npm 12.2.3

### Local Development

1. Install dependencies:

   ```bash
   npm ci
   ```

2. Run the development server:

   ```bash
   npm run dev
   ```

3. Open [http://localhost:3001](http://localhost:3001) in your browser

### Quality gates

```bash
npm run format        # rewrite supported files with Oxfmt
npm run format:check  # verify formatting without changing files
npm run lint          # Oxlint; warnings are fatal
npm run typecheck     # TypeScript 7 native checker in strict no-emit mode
npm run test:fast     # Node and DOM suites, stopping at the first failure
npm test              # complete Node and DOM suites
npm run test:coverage # both suites with v8 coverage reports
npm run check         # format, lint, route type generation, and strict typecheck
npm run verify        # check plus both coverage suites and the coverage gate
npm run build         # verify, then compile the production app
```

`npm run typecheck` runs `next typegen` and then `tsc --noEmit`.

### Production build

```bash
npm run build
npm start
```

## Docker image

The image is built in four stages. Compilation and validation run in separate stages, and both must succeed:

| Stage       | Purpose                                                            | Cache strategy                                                                 |
| ----------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| **deps**    | `npm ci` (prod + dev)                                              | npm tarball cache mount (`/root/.npm`)                                         |
| **quality** | Oxfmt check → Oxlint → TypeScript 7 → Vitest (Node) → Vitest (DOM) | Uses shared worker limits; DOM tests use isolated VM workers                   |
| **builder** | `next build` (standalone output)                                   | `.next/cache` mount; `typescript.ignoreBuildErrors` avoids redundant typecheck |
| **runner**  | Minimal Alpine image with standalone output                        | Layer cache (static assets rarely change)                                      |

- **Quality gates the build**: `builder` depends on `quality` via a sentinel file (`COPY --from=quality /tmp/.quality-ok`). The sentinel is copied after compilation so BuildKit can schedule compilation and quality independently. The builder and final image cannot complete until both succeed; test-only changes can reuse compiled layers.
- **Test files excluded by convention**: all tests live under `__tests__/`, which is never `COPY`'d into the builder stage, so they don't bloat the standalone output.
- **Config-before-source COPY split**: `package.json` + `next.config.ts` + `tsconfig.json` are copied before `app/` + `lib/` for better layer cache hit rate.
- **One CI validation run**: `Next.js Dashboard Quality` owns formatting, lint, typecheck, Node/DOM coverage, threshold enforcement, report artifacts, Codecov uploads, and compilation for the same checkout. It invokes `build:compile` only after explicit validation, avoiding the local `prebuild` lifecycle repeating coverage. Local `npm run build` always runs `verify` first.

### Build and run without Compose

```bash
docker buildx build --load -t {{NEXTJS_DASH_IMAGE}} -f utils/nextjs-dash/Dockerfile utils/nextjs-dash
```

The orchestrator must be running through Docker Compose. The container joins its network, because the orchestrator's port is published only on the loopback interface of the host. Stop the dashboard of Docker Compose first, which uses the same port.

macOS/Linux (bash):

```bash
docker run -p 127.0.0.1:3001:3001 \
  --network observability-benchmarking_default \
  -e ORCH_URL=http://orchestrator:3002 \
  -e ORCH_API_KEY=change-me \
  {{NEXTJS_DASH_IMAGE}}
```

Windows (PowerShell):

```powershell
docker run -p 127.0.0.1:3001:3001 `
  --network observability-benchmarking_default `
  -e ORCH_URL=http://orchestrator:3002 `
  -e ORCH_API_KEY=change-me `
  {{NEXTJS_DASH_IMAGE}}
```

## Testing

Two Vitest configurations separate the tests that need a DOM from those that do not:

| Config                   | Environment | Scope                                                                             |
| ------------------------ | ----------- | --------------------------------------------------------------------------------- |
| `vitest.config.node.mts` | `node`      | `__tests__/lib/**`, `__tests__/app/api/**`                                        |
| `vitest.config.dom.mts`  | `jsdom`     | `__tests__/app/components/**`, `__tests__/app/hooks/**`, `__tests__/app/*.test.*` |

Both configs extend `vitest.config.shared.mts` for common resolve aliases,
pool settings, and coverage excludes.

The default `vitest.config.mts` references both projects, so editor tests, `npm test`,
`test:fast`, and watch mode use the same Node/DOM boundaries. Coverage runs still
produce disjoint `coverage/node` and `coverage/dom` reports for the weighted gate.
The DOM project uses `vmThreads` with four workers and per-file isolation. In a
Windows comparison of the same 209-test suite with coverage and four workers,
threads took 126.5 seconds and VM threads took 28.6 seconds. Both produced
identical coverage counters. Earlier exploratory runs without coverage took
32.5 seconds with four VM workers and 31.5 seconds with eight, so four remains
the conservative default. CI hardware may differ.

Job event parsing/state and persistence live under `lib/jobRunner/`; HTTP and
EventSource operations are supplied through a narrow transport. `useJobEventStream`
owns reconnection and stream cleanup, while `useJobRunner` coordinates execution.
Service-health normalization lives in `lib/serviceHealthModel.ts`, fixed API
operations in `lib/serviceHealthClient.ts`, and React coordination in
`useServiceHealth`. The two file editors share `useEditableFile`; what differs between
them is in `lib/envFile.ts` and `lib/benchmarkTargets.ts`. The Logs page uses
`useServerLogs` and `useClientLogs`, and `useScriptExecution` decides what the Script
Runner can start. Views consume those results. Pure behavior runs in Node tests.

Server configuration and the shared metadata collector use the `server-only`
marker. Browser views use same-origin dashboard endpoints and never import the
orchestrator's URL/key configuration. The layout
assembles the version metadata without launching an npm subprocess.

The configs use `.mts` and explicit import extensions so Vite can load them as
native ESM without changing the dashboard's package-wide module type.
Per-file isolation stays explicitly enabled (`isolate: true`) because tests use
module mocks and global state. Vitest's suggestion to use `isolate: false` is a
performance estimate, not a correctness warning; disabling isolation would
require a separate shared-state audit. `clearMocks` only clears mock call history,
not module caches, mock implementations, or arbitrary globals.

Vitest 5 clears mock call history before every test. The shared configuration
sets `clearMocks: true` explicitly so tests cannot depend on calls made by an
earlier test; mock implementations remain available unless a test replaces or
restores them.

### Shared test helpers (`__tests__/_helpers/`)

| Helper                         | Purpose                                                                                |
| ------------------------------ | -------------------------------------------------------------------------------------- |
| `componentModuleMocks.ts`      | Module mocks for component tests, imported inside the `vi.mock()` factory              |
| `mockOrchestratorConfig.ts`    | Shared deterministic orchestrator configuration mock for API route tests               |
| `mockScopedServerLogger.ts`    | Shared no-op scoped logger mock for API route tests                                    |
| `consoleSpy.ts`                | `silenceConsole()` — spies on the `console.*` methods with no-op implementations       |
| `storage.ts`                   | `createMockStorage()` — in-memory `Storage` stub for `localStorage` / `sessionStorage` |
| `useJobRunner.test-helpers.ts` | `MockEventSource`, `MockBroadcastChannel`, `installMockGlobals` / `restoreMockGlobals` |

### Available scripts

```bash
npm test              # run all tests (node + dom)
npm run test:node     # node tests only
npm run test:dom      # DOM tests only
npm run test:fast     # all tests with --bail=1 (fail fast)
npm run test:watch    # watch mode (DOM config)
npm run test:coverage # all tests with coverage
npm run test:coverage:node # node coverage only
npm run test:coverage:dom  # DOM coverage only
```

### Orchestrator restart

`__tests__/app/hooks/useJobRunner.orchRestart.test.ts` simulates a restart of the orchestrator: the event stream fails, and the request for its state returns `404`. The job must end as `FAILED`, reconnection must stop, and the log must contain the HTTP status.

### SSE smoke scripts

These scripts test the event stream against a running stack:

- `scripts/sse-smoke.mjs` (through nextjs-dash proxy)
  - Submits via `/api/orchestrator/submit`
  - Streams via `/api/orchestrator/events`

- `../orchestrator/scripts/direct-sse-smoke.mjs` (direct to orchestrator)
  - Submits via `/v1/run`
  - Streams via `/v1/jobs/:id/events`

Both default to `docker compose version` as the command and can be controlled via env vars.

For the dashboard smoke script, set `NEXTJS_DASH_BASE_URL` only from trusted local configuration. It accepts an HTTP(S) server and optional proxy prefix, without credentials, query strings, fragments, or whitespace. Requests reject redirects, submitted job IDs must be UUIDs, and response diagnostics escape control characters. Its request and logging regression tests run in the dashboard's Node test suite.

Example (PowerShell):

```powershell
$env:NEXTJS_DASH_BASE_URL='http://localhost:3001'
node scripts/sse-smoke.mjs

$env:ORCH_BASE_URL='http://localhost:3002'
$env:ORCH_API_KEY='change-me'
node ..\orchestrator\scripts\direct-sse-smoke.mjs
```

## Local coverage gate

`npm run build` first runs both coverage suites and enforces the configured line and
branch thresholds. `npm run test:coverage` applies the same gate without compiling.
The Docker quality stage also enforces coverage before building. Limits come from
`scripts/coverage/coverage-thresholds.json`; run `python scripts/coverage/sync_coverage_thresholds.py`
from the repository root after changing them. See [the coverage policy](../../docs/TESTING.md#hard-per-module-gates).
