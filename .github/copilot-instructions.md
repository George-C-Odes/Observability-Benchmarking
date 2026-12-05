# Observability Benchmarking: Copilot Instructions

Docker Compose lab comparing thin REST services (JVM frameworks, Go, Django) under identical load (wrk2) and identical telemetry (OTel → Alloy → Grafana LGTM + Pyroscope). Results are only valid when comparable targets do equivalent work.

`AGENTS.md` is the repository contract and path router; `docs/AGENT_IMPLEMENTATION_MAP.md` holds task recipes. Path-specific rules live in `.github/instructions/*.instructions.md`, generated from `.apm/instructions/`. Skills live in `.agents/skills/`.

## Always flag in reviews

- **Fairness concerns:** endpoint logic, response shape, caching, telemetry signals, `service.name`, or Compose CPU/memory/ulimit/health/profile settings that differ between comparable targets. Call these out even when the code is otherwise valid.
- Direct edits to generated files: anything listed in `scripts/readmes/render-readmes.manifest.json`, `apm.lock.yaml`, or APM deployments (`.agents/`, `.claude/`, `.cursor/`, `.github/{agents,instructions,prompts}/`). Edit the template or `.apm/` source.
- GitHub Actions not pinned to a full commit SHA with a version comment, missing job timeouts, over-broad permissions, or `persist-credentials` left on without need.
- Runtime containers running as root, single-stage images, build tools in the final image, or secrets in layers.
- Orchestrator input reaching `ProcessBuilder`, filesystem paths, auth filters, or proxied URLs without the existing validators.
- Tests that hard-code the next value of a Renovate-managed pin or generated lock.

## Proportionate engineering

- Benchmark services are deliberately thin. Do not suggest layers, use-case classes, repositories, or hexagonal patterns for them. Design scrutiny (SOLID, separation of routes and logic) belongs in `utils/orchestrator` and `utils/nextjs-dash`.
- Twelve-Factor: keep config in env vars (`compose/.env`), logs on stdout, and state out of containers. Horizontal scaling is not a goal; fair single-instance comparison is.
- Security focus is the orchestrator (command execution, path handling, bearer auth, proxying) and the dashboard (user input). Grafana `a/a` credentials and the absence of TLS are intentional for local use.

## Suggestion style

- Be direct; cite path and line; give the smallest safe fix.
- Use the threading taxonomy exactly: **platform**, **virtual**, **reactive**.
- For a JVM flag or Compose change, name every service or profile that shares the anchor.
- Do not report formatting that Checkstyle, Spotless, Ruff, gofmt, or Oxfmt already enforce.
