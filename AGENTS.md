# Agent Implementation Guide

Purpose: help coding agents build context quickly, make precise edits, and avoid loading the entire repository for routine tasks.

## Start here

1. Follow the user's request first, then the nearest path-specific instructions, then this guide.
2. Check the working tree before editing and preserve unrelated user changes.
3. Identify the touched path, then open only the matching section below.
4. Prefer existing module patterns over new abstractions.
5. For generated Markdown, edit the `*.template.md` source and run the renderer.
6. Preserve benchmark fairness: same endpoint behavior, telemetry shape, resource limits, and service naming across comparable targets.
7. Run the cheapest relevant validation for the changed area before broad checks.

For deeper routing, commands, and rationale, open `docs/AGENT_IMPLEMENTATION_MAP.md`.

## Path router

Path-specific rules load automatically from `.apm/instructions/` (deployed as `.claude/rules/`, `.cursor/rules/`, `.github/instructions/`, `.agents/rules/`, and similar). Skills live in `.agents/skills/` and `.claude/skills/`; their sources are in `.apm/skills/`. If your tool does not auto-load them, open the matching file yourself.

| If the task touches                   | Read first                                                                           | Then inspect                                                      |
|---------------------------------------|--------------------------------------------------------------------------------------|-------------------------------------------------------------------|
| Root docs or generated READMEs        | `scripts/readmes/render-readmes.manifest.json`, the relevant `*.template.md`         | Generated target only to verify output                            |
| Docker Compose or benchmark wiring    | `compose/docker-compose.yml`, `compose/obs.yml`, `compose/utils.yml`, `compose/.env` | A sibling service with the same profile                           |
| Java benchmark services               | Matching `services/java/<framework>/.../README.md`, `pom.xml`                        | Same framework tests plus `services/java/checkstyle.xml`          |
| Java orchestrator                     | `utils/orchestrator/README.md`, `utils/orchestrator/pom.xml`                         | `application/`, `resource/`, `domain/`, and matching tests        |
| Go services                           | `services/go/<simple\| enhanced>/README.md`, `go.mod`, `Makefile`                    | `internal/*` for enhanced, `cmd/server` for simple                |
| Django services                       | `services/python/django/README.md`                                                   | `gunicorn/common`, then `WSGI` or `ASGI` runtime wrapper          |
| Next.js dashboard                     | `utils/nextjs-dash/README.md`, `package.json`, `.oxlintrc.json`, `.oxfmtrc.json`     | `app/components`, `app/api`, `lib`, matching `__tests__`          |
| Repository scripts                    | [Script task index](scripts/README.md)                                               | Selected helper, its caller, and the focused check in that row    |
| CI, scanner wrappers, quality reports | Matching workflow and the `ci-report-safety` skill                                   | Nearest helper tests; `scripts/pages/*` if report output changes  |
| HTTP/API request construction         | Matching client and `ci-report-safety` reference 07 (HTTP request safety)            | Request-boundary tests; callers supplying URL identifiers         |
| Docs site                             | `docs/README.md`, `docs/STRUCTURE.md`                                                | Specific page plus `docs/_layouts/default.html` if layout changes |
| Agent guidance or APM package         | `docs/AGENT_KIT.md`, `apm.yml`                                                       | The affected `.apm/` source; never its deployed copies            |

For HTML, CSS, and browser behavior in `utils/nextjs-dash/`, use the `dashboard-web-guidance` skill. For reviews, use the `change-review` skill.

## Non-negotiable contracts

- Never edit generated files: outputs listed in `scripts/readmes/render-readmes.manifest.json` (edit the `*.template.md`, then run `node scripts/readmes/render-readmes.mjs`), `apm.lock.yaml`, or APM deployments (edit `.apm/`, then run `python scripts/upgrade-apm.py`). A Claude Code hook enforces this.
- Keep GitHub Actions pinned to full commit SHAs with version comments.
- Runtime containers stay non-root and multi-stage; do not add build tools to final images.
- Compose profile, CPU, memory, ulimit, health, and telemetry settings are part of benchmark fairness.
- `service.name` and endpoint response semantics must remain stable across benchmark variants.
- The orchestrator executes commands; treat command validation, path validation, and auth filters as security-sensitive.
- Workflows, scanner/report helpers, HTTP/API clients, and their alerts cross trust boundaries: apply the `ci-report-safety` skill first. Passing tests do not clear an open scanner alert; report fresh scan evidence separately.
- JavaScript helpers under `scripts/` must pass `npm run check --prefix scripts/quality` plus focused tests.
- Tests must not depend on the current value of a Renovate-managed pin or generated lock (`ci-report-safety` reference 09).
- When fixing a confirmed review or scanner finding, search for siblings with the same root cause and fix them in the same change.
- Prefer removing a flagged construct over suppressing it; `nosemgrep` does not close GitHub code-scanning alerts (`ci-report-safety` reference 08).

## Cheapest validation by area

| Area                                                 | Focused checks                                                                                                                |
|------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------|
| `utils/nextjs-dash/**`                               | `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test:fast` from `utils/nextjs-dash`                     |
| `utils/orchestrator/**`                              | `mvn verify -B` from `utils/orchestrator`                                                                                     |
| `services/java/<module>/**`                          | `mvn verify -B` from the changed Maven module (runs Checkstyle)                                                               |
| `services/go/enhanced/**` or `services/go/simple/**` | `go test ./... -race`, `go vet ./...`, `golangci-lint run` from the changed module                                            |
| `services/python/django/gunicorn/common/**`          | `python -m compileall src`, `python -m ruff check .`, `python -m ruff format --check .` from `common`                         |
| Django `WSGI` or `ASGI` runtime                      | Install common package, then `python manage.py check` and `python manage.py test obbench_django_common.tests --verbosity=2`   |
| `.github/workflows/**`                               | Run actionlint on changed workflows; YAML parsing alone does not validate expression contexts (see the CI recipe)             |
| Django Qodana helpers                                | `python -m unittest discover -s scripts/scanners -p test_qodana_python.py`; helper Ruff checks and scan verification per the CI recipe |
| Qodana Maven project helper                          | `npm run check --prefix scripts/quality`, `npm test --prefix scripts/quality`, `node --test scripts/scanners/qodana-project.test.mjs scripts/scanners/qodana-scopes.test.mjs` |
| Template docs                                        | `node scripts/readmes/render-readmes.mjs` and inspect the generated diff                                                      |
| `.apm/**`, `apm.yml`                                 | `python scripts/upgrade-apm.py` (regenerates and validates deployments), then commit `.apm/`, `apm.lock.yaml`, and the deployed files |
| `scripts/agent-hooks/**`, `.claude/settings.json`    | `node --test scripts/agent-hooks/*.test.mjs scripts/ci/workflow-policy.test.mjs`, `npm run check --prefix scripts/quality`   |

Comment-only and suppression-only edits still need the module's row: formatters re-wrap comments. Any `nosemgrep` change also needs `npm run check --prefix scripts/quality`.

Use broader CI reasoning only after the focused path is clean or when shared contracts are changed.

## High-signal search patterns

- Endpoint parity: `rg "hello/(platform|virtual|reactive)|HelloService|CACHE_SIZE" services utils`
- Telemetry: `rg "otel|OpenTelemetry|service.name|OTEL_|Micrometer|Pyroscope" services compose config utils`
- Generated docs: `rg "Generated from|render-readmes|template.md" README.md docs services integration-tests scripts`
- Command execution/security: `rg "ProcessBuilder|CommandPolicy|WorkspacePathValidator|RequireOrchestratorAuth|BearerAuth" utils/orchestrator`
- CI pinning: `rg "uses: [^@]+@[^0-9a-f]" .github/workflows`

## Editing posture

- Keep benchmark services thin; do not add enterprise layering to single-endpoint implementations.
- Reserve deeper architecture changes for the dashboard and orchestrator, where user input, command execution, and state coordination live.
- Prefer path-specific tests and existing fixtures. Add tests near the changed behavior.
- Document behavioral changes in template docs when user-facing behavior or supported versions change.
- Report commands actually run and any checks skipped; do not claim validation from inspection alone.
