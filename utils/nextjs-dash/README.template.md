<!-- render-readmes: preserve-tables -->

# Observability Benchmarking Dashboard

A Next.js-based dashboard UI for orchestrating and managing the Observability Benchmarking environment.

Dashboard package versions come from `package.json`. Renovate updates to Next.js, React, Material UI, TypeScript, Vitest, Oxfmt, or Oxlint receive the existing `nextjs-version` label and regenerate documentation using trusted base scripts. Next.js updates also relay image tags into Compose and IDE build configurations. The relay validates dependency-only manifest changes and the complete lockfile against independent npm regeneration without installing PR dependencies. For local dependency upgrades, run `node scripts/versions/sync-framework-versions.mjs` from the repository root. Documentation versions for these seven packages are read from `package.json`; unit-test expectations and fixtures read the same manifest directly.

The Node.js release comes from `NODE_MAJOR_VERSION` and `NODE_MINOR_PATCH_VERSION` in `compose/.env`. Framework Version Sync relays it to the Dockerfile, shared CI actions, dashboard test fixtures, and generated documentation. Run `node scripts/versions/sync-framework-versions.mjs` after changing those pins locally.

## Why it exists (the design reasoning)

Benchmarking workflows are repetitive:

- edit the same `compose/.env` values
- start/stop specific profiles and services
- rerun load generation
- watch logs and verify the stack is healthy

You _can_ do all of this from a terminal, but the dashboard provides a faster “control plane” loop:

- A UI for editing the env file safely
- A UI for running curated command presets
- A single place to view buffered client and server logs

Just as important: this dashboard is intentionally a **presentation layer**.

- It avoids owning orchestration business logic.
- It proxies to the orchestrator to reduce CORS friction.

## How it fits (high level)

Browser UI (Next.js / MUI) → Next.js API proxy (`/api/*`) → Orchestrator service (Quarkus)

- UI components live under `app/components/*`, with domain sub-directories (e.g. `service-health/`, `scripts/`, `ui/`).
- Reusable hooks live under `app/hooks/*`.
- Next.js should remain a _presentation layer_.
  - It exposes `/api/*` routes for accessing the orchestrator and avoids CORS complexity.
  - These routes should be **thin proxies** and avoid business rules.
- The orchestration / business logic belongs in the **Quarkus orchestrator**.

## What you can do with it

Common workflows:

1. **Edit environment configuration**
   - Update values in `compose/.env` (for example: load generator targets, rates, enabled services).
   - Save changes; the orchestrator persists the file (with a backup). **Reload** asks first if you have unsaved changes. If the file was changed elsewhere after it was loaded, nothing is saved and you are asked to reload. The same applies to the benchmark targets.

2. **Configure benchmark targets**
   - Select which service endpoints to include in the benchmark run via a chip-based multiselect UI.
   - Quick-filter buttons for grouped selection (Java, JVM, Native, Spring, Helidon, Python, Go, Platform, Virtual, Reactive, All, None).
   - Changes are saved to `config/benchmark-targets.txt` and take effect on the next wrk2 run.

3. **Run command presets**
   - Start only the observability stack (OBS)
   - Start stack + services
   - Rerun load generators (RAIN_FIRE)
   - Any other allowlisted preset commands (discovered from `.run/` configs)

4. **Watch operational logs**
   - Browser/client logs (captured from `console.*`, and uncaught errors)
   - Next.js server logs (buffered and streamable)

5. **Check and control services**
   - See which services are up, and start, restart, stop, recreate or delete their containers.
   - The card shows the response of the health check on request, and says when actions are turned off for the service.
   - Delete asks for confirmation. So does Stop for the dashboard and the orchestrator, because the dashboard can't start those two again.

## Usage (recommended)

### Option A: Run via Docker Compose (the normal path)

The dashboard service is configured in the repository’s compose project.

Once the stack is running, open:

- http://localhost:3001

### Option B: Local dev (Node)

This is best when working on the UI itself.

Prereqs:

- Node.js {{NODE_MAJOR_VERSION}}.{{NODE_MINOR_PATCH_VERSION}}
- npm

```bash
npm install
npm run dev
```

Then open:

- http://localhost:3001

> Note: local dev still requires the orchestrator to be reachable, because the dashboard proxies orchestration.

## Troubleshooting

### The dashboard loads but actions fail

- Confirm the orchestrator is running and reachable.
- Ensure the dashboard container has correct env vars:
  - `ORCH_URL` (server-to-server URL)
  - `ORCH_API_KEY`

### Script Runner says that the orchestrator is older than the dashboard

The two images belong together. Rebuild and start both, from the repository root:

```bash
docker compose --project-directory compose up nextjs-dash orchestrator --build -d
```

### SSE streams stop early

Some environments terminate long-lived HTTP connections.

- Prefer using the compose-launched dashboard (it’s tuned for long streams).
- If you put a reverse proxy in front, increase its SSE/idle timeout.

### Env editing appears to “do nothing”

- Verify `HOST_REPO` is correctly set in `compose/.env`.
- Ensure Docker Desktop has access to the repo directory (Windows/macOS file sharing).

## Architecture (high-level)

### Today (MVP)

**Browser UI (Next.js / MUI)** → **Thin Next.js API proxy** → **Orchestrator service (Quarkus)**

- UI components live under `app/components/*`.
  - Domain sub-directories group related pieces (e.g. `service-health/`, `scripts/`, `ui/`).
  - Tab content components are lazy-loaded (`React.lazy`) and mounted on first visit to keep initial load fast.
  - A tab that crashes, or whose code fails to download, shows the error and a **Try again** button; the other tabs keep working. Errors outside the tabs are caught by `app/error.tsx` and `app/global-error.tsx`.
- Reusable hooks live under `app/hooks/*`.
  - The runtime-config hooks are all in `useRuntimeConfig.ts`. Each reads its settings once and uses the defaults if that fails.
- Next.js should remain a _presentation layer_.
  - It exposes `/api/*` routes for accessing the orchestrator and avoids CORS complexity.
  - These routes should be **thin proxies** and avoid business rules.
- The orchestration / business logic belongs in the **Quarkus orchestrator**.

### Future vision

#### Mobile app

- The mobile app will have **zero interaction with Next.js**.
- The mobile app will talk **directly to the Quarkus orchestrator**.

#### Authentication & roles

- Authentication/authorization will be based on **Keycloak (OIDC)**.
- Authorization decisions should be enforced in the **orchestrator** (RBAC), not in Next.js.

## MVPs implemented now

- Standardized backend logging with per-request correlation ids (requestId) and stable UI rendering.
- Refactored complex UI into hooks and components to improve testability.
- Added unit tests for core hooks, Logs UI, ScriptRunner, EnvEditor, ClientHome, and routeWrapper.
- Reduced Next.js "business logic" (validation rules) in API routes in favor of orchestrator ownership.
- **Lazy-mount tab panels**: tabs are code-split via `React.lazy` and mounted only on first visit ("mount once, keep alive"), eliminating background API calls, SSE connections, and timers from inactive tabs.
- **Consolidated pre-hydration scripts**: three separate `beforeInteractive` scripts (theme, color-scheme, tab restore) merged into a single `PreHydrationScript` to reduce blocking script evaluations.
- **One runtime-config module** (`app/hooks/useRuntimeConfig.ts`): the four hooks that read settings of the container share one implementation.
- **Small Service Health components** in `app/components/service-health/`: `HealthOverview`, `ServiceCard`, `ActionButton` and the confirmation dialog.
- **Log rows render once**: entries that arrive together are shown together, and `LogRow` is memoized, so a new entry doesn't render the others again.
- **Readable colors in every theme**: `app/theme.ts` derives a text variant of each theme color, and picks black or white text for filled buttons and chips. A test checks all themes against WCAG AA.
- **Benchmark targets management**: chip-based multiselect UI (`BenchmarkTargets.tsx`) with quick-filter buttons organized into four labeled rows — **Language** (All, None, Java, Go, Python), **Framework** (Spring, Quarkus, Micronaut, Helidon, Spark, Javalin, Dropwizard, Vert.x, Pekko, Django), **Runtime** (JVM, Native, CPython), **Endpoint** (Platform, Virtual, Reactive) — for selecting which service endpoints to include in benchmark runs. Java framework groups display JVM / Native subgroup headings when applicable. Filter and chip colors use exact badge hex values from the main README. Changes persist to `config/benchmark-targets.txt` via the orchestrator API. URLs added to that file by hand appear in a **Custom** group and are kept on save; All and None include them, the other filters do not.

## Features

- **Environment Configuration Editor**: Edit the `compose/.env` file through an intuitive UI
- **Benchmark Targets Manager**: Chip-based multiselect UI for choosing which service endpoints to include in benchmark runs, with quick-filter rows (Language, Framework, Runtime, Endpoint) and JVM/Native subgroup layouts
- **Script Runner**: Execute run presets via the orchestrator
- **Application Logs**: Client console and buffered Next.js server logs for local/dev troubleshooting
- **Professional UI**: Built with Material-UI for a polished interface
- **Docker Support**: Runs in its own containerized environment

## Technology Stack

- **Next.js**: v{{NEXTJS_VERSION}}
- **React**: v{{REACT_VERSION}}
- **Material-UI (MUI)**: v{{MUI_VERSION}}
- **TypeScript**: v{{TYPESCRIPT_VERSION}}
- **Vitest / coverage-v8**: v{{VITEST_VERSION}}
- **Oxlint**: v{{OXLINT_VERSION}}
- **Oxfmt**: v{{OXFMT_VERSION}}
- **Node.js**: v{{NODE_MAJOR_VERSION}}.{{NODE_MINOR_PATCH_VERSION}}

## Configuration

Environment variables (provided to the **Next.js container** via docker-compose):

- `ORCH_URL` (server-to-server URL, e.g. `http://orchestrator:3002`)
- `ORCH_API_KEY`

## Runtime endpoints

Next.js local endpoints used by the browser:

- Next.js app health: `GET /api/app-health`
- Next.js logs (snapshot): `GET /api/logs`
- Next.js logs (live SSE): `GET /api/logs/stream`
- Aggregated service health proxy: `GET /api/health`
- Env proxy: `GET/POST /api/env`
- Benchmark targets proxy: `GET/POST /api/benchmark-targets`
- Orchestrator proxy: `POST /api/orchestrator/submit`, `GET /api/orchestrator/status`, `GET /api/orchestrator/events`

Orchestrator (Quarkus) endpoints used by the router:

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

## Runtime configuration (env-driven)

Some UI behaviors are configured at runtime via Next.js API routes (so changing docker-compose env vars and recreating the container is enough; no rebuild needed).

### Script Runner

Runtime config endpoint: `GET /api/script-runner/config`

Environment variables (passed into the `nextjs-dash` container):

- `SCRIPT_RUNNER_EVENT_STREAM_TIMEOUT_MS` (default: `1800000` = 30 minutes)
- `SCRIPT_RUNNER_EXEC_LOG_MAX_LINES` (default: `500`; up to 5000 lines are kept while you are scrolled up in the log)

### Logging

Runtime log verbosity is configurable independently for browser/client logs and server/container logs:

- `NEXTJS_DASH_CLIENT_LOG_LEVEL` (default: `info`)
  - one of: `debug | info | warn | error | silent`
  - controls what the client logger emits (still goes through `console.*` so it is captured in the Logs page)

- `NEXTJS_DASH_SERVER_LOG_LEVEL` (default: `info`)
  - one of: `debug | info | warn | error | silent`
  - controls what the server logger records/emits (server log buffer + stdout/stderr)

### Application Logs

Runtime config endpoint: `GET /api/app-logs/config`

Environment variables:

- `APP_LOGS_CLIENT_MAX_ENTRIES` (default: `400`)
- `APP_LOGS_SERVER_MAX_ENTRIES` (default: `500`)

Types/defaults are centralized in `lib/runtimeConfigTypes.ts` to avoid drift between API routes and client hooks. The client-side hooks are in `app/hooks/useRuntimeConfig.ts`.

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

TypeScript 7 uses the stable native checker formerly called `tsgo`. The supported
stable command is `tsc`, so `npm run typecheck` invokes `next typegen` followed by `tsc --noEmit`; no preview
compiler package or command shim is required.

### Building for Production

```bash
npm run build
npm start
```

## Docker Deployment

The dashboard is designed to run in a Docker container alongside the observability stack.

### Docker build pipeline

The Dockerfile uses a four-stage multi-stage build with separately cached compilation and mandatory validation:

| Stage       | Purpose                                                            | Cache strategy                                                                 |
| ----------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| **deps**    | `npm ci` (prod + dev)                                              | npm tarball cache mount (`/root/.npm`)                                         |
| **quality** | Oxfmt check → Oxlint → TypeScript 7 → Vitest (Node) → Vitest (DOM) | Uses shared worker limits; DOM tests use isolated VM workers                   |
| **builder** | `next build` (standalone output)                                   | `.next/cache` mount; `typescript.ignoreBuildErrors` avoids redundant typecheck |
| **runner**  | Minimal Alpine image with standalone output                        | Layer cache (static assets rarely change)                                      |

Key design decisions:

- **Quality gates the build**: `builder` depends on `quality` via a sentinel file (`COPY --from=quality /tmp/.quality-ok`). The sentinel is copied after compilation so BuildKit can schedule compilation and quality independently. The builder and final image cannot complete until both succeed; test-only changes can reuse compiled layers.
- **Test files excluded by convention**: all tests live under `__tests__/`, which is never `COPY`'d into the builder stage, so they don't bloat the standalone output.
- **Config-before-source COPY split**: `package.json` + `next.config.ts` + `tsconfig.json` are copied before `app/` + `lib/` for better layer cache hit rate.
- **One CI validation run**: `Next.js Dashboard Quality` owns formatting, lint, typecheck, Node/DOM coverage, threshold enforcement, report artifacts, Codecov uploads, and compilation for the same checkout. It invokes `build:compile` only after explicit validation, avoiding the local `prebuild` lifecycle repeating coverage. Local `npm run build` always runs `verify` first.

### Option 1: Use Docker Compose (Recommended for local development)

The dashboard service is already configured in `compose/docker-compose.yml` and will start with the OBS profile:

```bash
docker compose --project-directory compose up nextjs-dash --build -d
```

Access the dashboard at [http://localhost:3001](http://localhost:3001)

### Option 2: Build the Docker image manually:

```bash
docker buildx build --load -t {{NEXTJS_DASH_IMAGE}} -f utils/nextjs-dash/Dockerfile utils\nextjs-dash
```

### Option 3: Run the container:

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

Tests are split into two Vitest configurations to avoid running JSDOM for
pure-Node tests:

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

`lib/` must not import from `app/`; a lint rule checks it.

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

### Orchestrator restart simulation (unit/integration-ish)

We have a focused hook test that simulates: an SSE stream error followed by the events-meta endpoint returning **404**, which mimics an orchestrator restart (or any state loss).

- Test file: `__tests__/app/hooks/useJobRunner.orchRestart.test.ts`
- What it asserts:
  - the hook terminates the job as `FAILED`
  - it stops reconnect attempts
  - it logs a human-readable message (including the HTTP status)

Run it via the normal test suite.

### SSE smoke scripts

These are lightweight scripts to validate the SSE pipeline end-to-end.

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

# Future roadmap (overview)

### When mobile comes into play

- Orchestrator exposes all required endpoints directly (OpenAPI-first).
- Build a dedicated TypeScript client (and later mobile-native clients) that talks to the orchestrator.
- Harden real-time channels (SSE reconnect support, Last-Event-ID, heartbeats).

### When auth and roles come into play

- Integrate Keycloak in orchestrator.
- Enforce RBAC at orchestrator endpoints.
- Add audit events: who ran what, who changed env, who canceled jobs.

## License

Apache License 2.0 (same as parent project)

## Local coverage gate

`npm run build` first runs both coverage suites and enforces the configured line and
branch thresholds. `npm run test:coverage` applies the same gate without compiling.
The Docker quality stage also enforces coverage before building. Limits come from
`scripts/coverage/coverage-thresholds.json`; run `python scripts/coverage/sync_coverage_thresholds.py`
from the repository root after changing them. See [the coverage policy](../../docs/TESTING.md#hard-per-module-gates).
