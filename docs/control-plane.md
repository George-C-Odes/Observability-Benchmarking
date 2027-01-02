---
layout: default
title: Control Plane
permalink: /docs/control-plane
---

# Control Plane

The control plane starts services, runs benchmarks, and edits the settings from a browser. It is optional: everything it does can also be done with Docker Compose in a terminal.

| Component | Technology | Port | Responsibility |
|-----------|------------|------|----------------|
| Dashboard | Next.js, `utils/nextjs-dash` | 3001 | User interface. It forwards requests and contains no rules for Docker |
| Orchestrator | Quarkus, `utils/orchestrator` | 3002 | Validates and runs commands, edits files, and collects health information |

## Design

```
Browser → Dashboard → Orchestrator → Docker Engine
          (/api)      (/v1)          (socket of the host)
```

The orchestrator has access to the Docker socket, which is equivalent to administrative access to the host. Validation is therefore in one place, the orchestrator, and the dashboard adds the token to the requests that it forwards. The settings page shows `********` in place of the token. [ADR-0010](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0010-restrict-orchestrator-commands) records the decision, the alternatives, and the remaining risk.

## Start

```bash
docker compose --project-directory compose --profile=OBS --profile=CONTROL up -d --build
```

The dashboard is then available at [http://localhost:3001](http://localhost:3001).

## Functions

### Settings

The dashboard shows and edits `compose/.env`. The orchestrator creates a backup before each change. If the file was changed elsewhere after it was loaded, nothing is saved and the dashboard asks for a reload.

### Benchmark targets

This tab selects the endpoints for the next benchmark, individually or by language, framework, runtime, and variant. The selection is saved to `config/benchmark-targets.txt`, which wrk2 reads at the start of a run. Comments in the file are kept: a comment stays above the URL that it precedes, or moves to the next remaining one when that URL is deselected.

### Commands

The dashboard lists the Docker commands that are defined as run configurations in `.run`: building an image, starting a profile, or repeating a benchmark. Another command can be entered as text, and is subject to the same validation. The orchestrator runs one command at a time and refuses another until it has finished.

### Progress

The output of a command is streamed to the browser with Server-Sent Events. Events are numbered, so that a client can resume the stream after an interruption.

### Service health

The dashboard shows the health of every container of the stack, and can start, restart, stop, recreate, or delete it.

## Direct use of the orchestrator

The API is described at [http://localhost:3002/q/swagger-ui/](http://localhost:3002/q/swagger-ui/). Operations that change something, and reading the settings file, require a bearer token, `ORCH_API_KEY` in `compose/.env`:

```bash
curl -X POST http://localhost:3002/v1/run \
  -H "content-type: application/json" \
  -H "authorization: Bearer <api-key>" \
  -d '{"command":"docker compose --project-directory /workspace/compose --profile=OBS up -d"}'
```

The [orchestrator guide](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/utils/orchestrator/README.md) lists all operations, and the [dashboard guide](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/utils/nextjs-dash/README.md) the settings of the dashboard.

## Security

The dashboard has no login, and the orchestrator token has a public default value. Whoever can reach the dashboard, or the orchestrator with the default token, can control Docker on the host. Output of a permitted command, such as `docker compose config`, can contain the token. For this reason:

- Ports 3001 and 3002 are bound to `127.0.0.1`.
- Both services reject requests for a host name other than `localhost`, `127.0.0.1`, `[::1]`, or their Compose service name, which prevents DNS rebinding.
- The dashboard accepts changes only from its own origin.

Do not publish these ports. To use the dashboard from another machine, open an SSH tunnel:

```bash
ssh -L 3001:127.0.0.1:3001 -L 3002:127.0.0.1:3002 <host>
```

## Common problems

- **Compose commands fail with a mount error.** The orchestrator derives the path of the repository on the host from its own container. Start it with Docker Compose, and recreate it after moving the repository.
- **Files are not found on Windows or macOS.** Docker Desktop needs access to the directory of the repository.
- **The output of a command stops early.** A reverse proxy between the browser and the dashboard may close long connections. Increase its timeout.

## Screenshots

The screenshots were taken in January 2026. The current version has further functions, such as the selection of benchmark targets.

### Overview

![Dashboard: overview]({{ '/images/screenshots/nextjs-dash/project_hub.png' | relative_url }}){: width="1407" height="1849" loading="lazy" decoding="async"}

### Settings

![Dashboard: settings]({{ '/images/screenshots/nextjs-dash/environment_config.png' | relative_url }}){: width="1631" height="1233" loading="lazy" decoding="async"}

### Commands and their output

![Dashboard: list of commands]({{ '/images/screenshots/nextjs-dash/script_runner_1.png' | relative_url }}){: width="1647" height="1247" loading="lazy" decoding="async"}

![Dashboard: output of a command]({{ '/images/screenshots/nextjs-dash/script_runner_2.png' | relative_url }}){: width="1673" height="1264" loading="lazy" decoding="async"}

### Service health

![Dashboard: health of the services]({{ '/images/screenshots/nextjs-dash/service_health_1.png' | relative_url }}){: width="1420" height="3227" loading="lazy" decoding="async"}

![Dashboard: overview and health of the observability stack]({{ '/images/screenshots/nextjs-dash/service_health_2.png' | relative_url }}){: width="1678" height="1368" loading="lazy" decoding="async"}
