# Agent Implementation Guide

Purpose: help coding agents build context quickly, make precise edits, and avoid loading the entire repository for routine tasks.

## Start here

1. Follow the user's request first, then the nearest path-specific instructions, then this guide.
2. Check the working tree before editing and preserve unrelated user changes.
3. Find the touched area in the router below and open only what it names.
4. Prefer existing module patterns over new abstractions.
5. Run the cheapest relevant validation for the changed area before broad checks.
6. Before pushing, review your own diff with the `change-review` skill, including the tests you added: each should fail on every form of the defect it targets.

Each fact has one owner, named in the router. Path-specific instructions load automatically from `.apm/instructions/` (deployed as `.claude/rules/`, `.cursor/rules/`, `.github/instructions/`, `.agents/rules/`, and similar); skills live in `.agents/skills/` and `.claude/skills/`. If your tool does not auto-load them, open the named file yourself. Cross-module recipes are in `docs/AGENT_IMPLEMENTATION_MAP.md`.

## Path router

| Area                                  | Start with                                                                           | Conventions and validation                                                   |
|---------------------------------------|--------------------------------------------------------------------------------------|------------------------------------------------------------------------------|
| Java benchmark services               | `services/java/<framework>/.../README.md`, `pom.xml`                                 | `.apm/instructions/java-services.instructions.md` + benchmark parity         |
| Go services                           | `services/go/<simple\|enhanced>/README.md`                                           | `.apm/instructions/go-services.instructions.md` + benchmark parity           |
| Django services                       | `services/python/django/README.md`                                                   | `.apm/instructions/django-services.instructions.md` + benchmark parity       |
| Compose, telemetry, wrk2              | `compose/docker-compose.yml`, `compose/.env`                                         | Benchmark parity: `.apm/instructions/benchmark-services.instructions.md`     |
| Dockerfiles                           | The sibling Dockerfile                                                               | `.apm/instructions/containers.instructions.md`                               |
| Orchestrator                          | `utils/orchestrator/README.md`                                                       | `.apm/instructions/orchestrator.instructions.md`                             |
| Next.js dashboard                     | `utils/nextjs-dash/README.md`, `package.json`                                        | `.apm/instructions/nextjs-dash.instructions.md` and `dashboard-ui`           |
| Repository scripts                    | [Script task index](scripts/README.md)                                               | `.apm/instructions/scripts.instructions.md`                                  |
| Workflows and composite actions       | The changed workflow                                                                 | `.apm/instructions/workflows.instructions.md`, `ci-report-safety` skill      |
| CI reports, scanners, HTTP/API helpers| Map recipe ("CI or quality reports", "HTTP/API helpers")                             | `ci-report-safety` skill and its references                                  |
| Generated docs                        | `scripts/readmes/render-readmes.manifest.json`, the `*.template.md`                  | Contract below; map recipe "Work on docs"                                    |
| Docs site                             | `docs/README.md`, `docs/STRUCTURE.md`                                                | `.apm/instructions/docs-site.instructions.md`                                |
| Agent guidance or APM package         | `docs/AGENT_KIT.md`                                                                  | `docs/AGENT_KIT.md`; `node --test scripts/ci/agent-guidance.test.mjs`        |

Skills: `change-review` for reviews, `review-feedback` to work through comments others left on a pull request, `focused-validation` to choose checks, `benchmark-integrity` for parity work, `dashboard-web-guidance` for browser behavior in the dashboard.

## Non-negotiable contracts

- Never edit generated files. For outputs listed in `scripts/readmes/render-readmes.manifest.json`, edit the `*.template.md` and run `node scripts/readmes/render-readmes.mjs`. For `apm.lock.yaml` and APM deployments, edit `.apm/` and run `python scripts/upgrade-apm.py`. A Claude Code hook enforces this.
- Benchmark fairness: comparable targets stay equivalent in endpoint behavior, telemetry, `service.name`, and Compose resources (the benchmark parity instruction owns the details).
- Keep GitHub Actions pinned to full commit SHAs with version comments.
- Runtime containers stay non-root and multi-stage.
- The orchestrator executes commands; treat command validation, path validation, and auth filters as security-sensitive.
- Workflows, scanner/report helpers, HTTP/API clients, and their alerts cross trust boundaries: apply the `ci-report-safety` skill first. Passing tests do not clear an open scanner alert; report fresh scan evidence separately.
- Tests must not depend on the current value of a Renovate-managed pin or generated lock (`ci-report-safety` reference 09).
- When fixing a confirmed review or scanner finding, search for siblings with the same root cause and fix them in the same change.
- Prefer removing a flagged construct over suppressing it; `nosemgrep` does not close GitHub code-scanning alerts (`ci-report-safety` reference 08).
- Comment-only and suppression-only edits still run the module's formatter check: formatters re-wrap comments.
- Report the commands actually run and any checks skipped; do not claim validation from inspection alone.

## Code Review Rules

- Review with the repository contract in `.agents/skills/change-review/SKILL.md`, the same one the Claude review uses: confirm each finding against callers and tests, and give its trigger, impact, and fix.
- The contracts above are review gates. Flag any change that makes comparable benchmark targets diverge or edits a generated file directly.

## High-signal search patterns

- Endpoint parity: `rg "hello/(platform|virtual|reactive)|HelloService|CACHE_SIZE" services utils`
- Telemetry: `rg "otel|OpenTelemetry|service.name|OTEL_|Micrometer|Pyroscope" services compose config utils`
- Generated docs: `rg "Generated from|render-readmes|template.md" README.md docs services integration-tests scripts`
- Command execution/security: `rg "ProcessBuilder|CommandPolicy|WorkspacePathValidator|RequireOrchestratorAuth|BearerAuth" utils/orchestrator`
- CI pinning: `rg "uses: [^@]+@[^0-9a-f]" .github/workflows`

## Editing posture

- Reserve architecture changes for the dashboard and orchestrator, where user input, command execution, and state coordination live; benchmark services stay thin.
- Prefer path-specific tests and existing fixtures. Add tests near the changed behavior.
- Document behavioral changes in template docs when user-facing behavior or supported versions change.
