---
layout: default
title: Control Plane (Dashboard + Orchestrator)
permalink: /docs/control-plane
---

# Control Plane (Dashboard + Orchestrator)

This repository includes a “control plane” layer to make local benchmarking workflows fast, repeatable, and observable.

It consists of:

- **Dashboard**: Next.js UI (`utils/nextjs-dash`) on port **3001**
- **Orchestrator**: Quarkus service (`utils/orchestrator`) on port **3002**

Last updated: **2026-03-28**

## Why a control plane exists

Benchmarking isn’t just “start service → run wrk2”. In practice you iterate repeatedly:

- tweak `compose/.env`
- start/stop selected profiles (OBS / SERVICES / RAIN_FIRE)
- rerun load generation
- verify health + capture logs

The control plane exists to make that loop:

- faster (UI + presets)
- safer (command allowlist)
- easier to observe (job state + SSE output)

## Architecture

High-level flow:

```
Browser
  → nextjs-dash (Next.js)
    → /api/* proxy routes
      → orchestrator (Quarkus)
        → docker compose ... (host engine via docker socket)
```

### Key principle: keep Next.js “thin”

The Next.js dashboard should remain a presentation layer.

- It proxies requests to avoid CORS issues.
- It should not contain orchestration business rules.

The orchestrator owns:

- validation / allowlisting
- job lifecycle
- streaming output/events

## What you can do with it

### 1) Edit environment configuration

The dashboard exposes a UI to view/edit the environment file used by Compose (`compose/.env`).

- The orchestrator persists the file
- A backup is created on update

### 2) Configure benchmark targets

The dashboard exposes a **Benchmark Targets** tab to select which service endpoints to include in benchmark runs.

- Chip-based multiselect UI shows all available endpoints
- Quick-filter group buttons for fast grouped selection (Java, JVM, Native, Spring, Helidon, Go, Python, Platform, Virtual, Reactive, All, None)
- Changes are saved to `config/benchmark-targets.txt` via the orchestrator (`POST /v1/benchmark-targets`)
- Comments in the file are kept; a comment stays above the URL that it precedes, or moves to the next remaining one when that URL is deselected
- If the file was changed elsewhere after it was loaded, nothing is saved and you are asked to reload; the environment editor does the same
- The wrk2 load generator reads this file on each run

### 3) Run curated command presets

The orchestrator exposes an allowlisted “run” API.

The dashboard can submit:

- “start OBS”
- “start SERVICES”
- “rerun RAIN_FIRE”

Depending on repo configuration, it may also expose IntelliJ `.run` presets.

### 4) Stream progress (SSE)

Long-running tasks (builds, start/stop, reruns) report progress via Server-Sent Events.

This gives a low-friction, browser-native “tail -f” experience.

### 5) Health aggregation

The orchestrator can aggregate health/readiness across the stack so you can quickly verify:

- who is up
- who is ready
- who is failing

## How to use it

### Option A: Use the dashboard (recommended)

1. Start the stack (at least the control plane services) using the repository’s compose workflow.
2. Open the dashboard:

- http://localhost:3001

From there:

- edit env values
- configure benchmark targets
- run presets
- follow job output via SSE

### Option B: Call orchestrator directly

Orchestrator API base:

- http://localhost:3002

Useful endpoints:

- Swagger UI: `/q/swagger-ui/`
- Run a job: `POST /v1/run` (requires `Authorization: Bearer <api-key>`)
- Job events (SSE): `GET /v1/jobs/{id}/events`

See also:

- `utils/orchestrator/README.md`
- `utils/nextjs-dash/README.md`

## “Gotchas” (especially on Windows + WSL2)

- Start the orchestrator with Docker Compose: it finds the repository on the host through its own `/workspace/compose` mount.
- Docker Desktop must have access to the repo directory.
- SSE can be impacted by reverse proxies or aggressive corporate network middleware.

## Security note

The orchestrator commonly mounts the Docker socket and can control the host Docker engine.

Treat it as privileged and do not expose it publicly.

Compose publishes ports 3001 and 3002 on `127.0.0.1` only. The dashboard has no login, and the orchestrator returns the env file, including `ORCH_API_KEY`, to unauthenticated reads. To reach them from another machine, use an SSH tunnel:

```bash
ssh -L 3001:127.0.0.1:3001 -L 3002:127.0.0.1:3002 <host>
```

Both services also refuse requests for any host name other than `localhost`, `127.0.0.1`, `[::1]` and their Compose service names, which blocks DNS rebinding. The tunnel above keeps working because the browser still uses `localhost`.

---

## Screenshots (control plane UI)

### Dashboard hub

![Next.js dashboard: hub]({{ '/images/screenshots/nextjs-dash/project_hub.png' | relative_url }}){: width="1407" height="1849" loading="lazy" decoding="async"}

### Environment configuration editor

![Next.js dashboard: environment configuration]({{ '/images/screenshots/nextjs-dash/environment_config.png' | relative_url }}){: width="1631" height="1233" loading="lazy" decoding="async"}

### Running scripts and following output

![Next.js dashboard: script runner (1)]({{ '/images/screenshots/nextjs-dash/script_runner_1.png' | relative_url }}){: width="1647" height="1247" loading="lazy" decoding="async"}

![Next.js dashboard: script runner (2)]({{ '/images/screenshots/nextjs-dash/script_runner_2.png' | relative_url }}){: width="1673" height="1264" loading="lazy" decoding="async"}

### Service health overview

![Next.js dashboard: service health (1)]({{ '/images/screenshots/nextjs-dash/service_health_1.png' | relative_url }}){: width="1420" height="3227" loading="lazy" decoding="async"}

![Next.js dashboard: service health (2)]({{ '/images/screenshots/nextjs-dash/service_health_2.png' | relative_url }}){: width="1678" height="1368" loading="lazy" decoding="async"}
