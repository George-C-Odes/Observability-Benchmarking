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

| If the task touches                   | Read first                                                                           | Then inspect                                                      |
|---------------------------------------|--------------------------------------------------------------------------------------|-------------------------------------------------------------------|
| Root docs or generated READMEs        | `scripts/readmes/render-readmes.manifest.json`, the relevant `*.template.md`                 | Generated target only to verify output                            |
| Docker Compose or benchmark wiring    | `compose/docker-compose.yml`, `compose/obs.yml`, `compose/utils.yml`, `compose/.env` | A sibling service with the same profile                           |
| Java benchmark services               | Matching `services/java/<framework>/.../README.md`, `pom.xml`                        | Same framework tests plus `services/java/checkstyle.xml`          |
| Java orchestrator                     | `utils/orchestrator/README.md`, `utils/orchestrator/pom.xml`                         | `application/`, `resource/`, `domain/`, and matching tests        |
| Go services                           | `services/go/<simple\| enhanced>/README.md`, `go.mod`, `Makefile`                    | `internal/*` for enhanced, `cmd/server` for simple                |
| Django services                       | `services/python/django/README.md`                                                   | `gunicorn/common`, then `WSGI` or `ASGI` runtime wrapper          |
| Next.js dashboard                     | `utils/nextjs-dash/README.md`, `package.json`, `.oxlintrc.json`, `.oxfmtrc.json`     | `app/components`, `app/api`, `lib`, matching `__tests__`          |
| Repository scripts                    | [Script task index](scripts/README.md)                                               | Selected helper, its caller, and the focused check in that row   |
| CI, scanner wrappers, quality reports | Matching workflow and `my-agent/.apm/skills/ci-report-safety/SKILL.md`               | Nearest helper tests; `scripts/pages/*` if report output changes  |
| HTTP/API request construction         | Matching client and `my-agent/.apm/skills/ci-report-safety/SKILL.md` section 7       | Request-boundary tests; callers supplying URL identifiers         |
| Docs site                             | `docs/README.md`, `docs/STRUCTURE.md`                                                | Specific page plus `docs/_layouts/default.html` if layout changes |
| Agent guidance or APM package         | `AGENTS.md`, relevant `.github/instructions/*`, `my-agent/README.md`                 | `docs/AGENT_IMPLEMENTATION_MAP.md`, then affected `.apm/*` files  |

For HTML, CSS, and browser behavior in `utils/nextjs-dash/`, use the [dashboard web guidance skill](my-agent/.apm/skills/dashboard-web-guidance/SKILL.md).

## Non-negotiable contracts

- Do not edit generated files directly when a template exists. Use `scripts/readmes/render-readmes.mjs` after template changes.
- Keep GitHub Actions pinned to full commit SHAs with version comments.
- Runtime containers stay non-root and multi-stage; do not add build tools to final images.
- Compose profile, CPU, memory, ulimit, health, and telemetry settings are part of benchmark fairness.
- `service.name` and endpoint response semantics must remain stable across benchmark variants.
- The orchestrator executes commands; treat command validation, path validation, and auth filters as security-sensitive.
- Pages privileged event consumers execute literal trusted main checkouts and verify the inventory revision before repository code; artifacts remain data.
- Changes to JavaScript helpers under `scripts/` require the pinned script quality gate (`npm run check --prefix scripts/quality`) and focused tests. The gate checks for super-linear regex backtracking and for `RegExp()` patterns built from function parameters (a local mirror of Semgrep's `detect-non-literal-regexp`) across production `.mjs` files, and also enforces complexity, control-regex, and explicit-sort rules on selected helpers. Supply an explicit comparator for JavaScript `sort`/`toSorted` calls. See the CI/report safety skill.
- Scanner/report and authenticated API helpers cross command, filesystem, container, URL, and credential trust boundaries; apply the CI/report safety skill before changing them or triaging their alerts.
- Tests must not depend on the current value of a Renovate-managed pin or generated lock; use fixed synthetic fixtures or derive from the live value, and prove it with a simulated bump (CI/report safety skill, section 9). Relays must reject edits to generated files they do not regenerate.
- When fixing a confirmed review or scanner finding, search for siblings with the same root cause and fix them in the same change.
- Prefer removing a flagged construct over suppressing it. `nosemgrep` satisfies the repository Semgrep gate but does not close GitHub code-scanning alerts; follow the suppression layout and dismissal rules in section 8 of the CI/report safety skill.
- For any HTTP request construction, complete the skill's request-safety gate: trace lower-trust inputs to the client, enforce origin/resource scope, and test zero requests for malicious input. Report fresh matching scanner evidence separately; passing tests do not clear an open Sonar alert.

## Cheapest validation by area

| Area                                                 | Focused checks                                                                                                                |
|------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------|
| `utils/nextjs-dash/**`                               | `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test:fast` from `utils/nextjs-dash`                     |
| `utils/orchestrator/**`                              | `mvn verify -B` from `utils/orchestrator`                                                                                     |
| `services/java/<module>/**`                          | `mvn verify -B` from the changed Maven module; add Checkstyle if style-sensitive                                              |
| `services/go/enhanced/**` or `services/go/simple/**` | `go test ./... -race`, `go vet ./...`, `golangci-lint run` from the changed module                                            |
| `services/python/django/gunicorn/common/**`          | `python -m compileall src`, `python -m ruff check .`, `python -m ruff format --check .` from `common`                         |
| Django `WSGI` or `ASGI` runtime                      | Install common package, then `python manage.py check` and `python manage.py test obbench_django_common.tests --verbosity=2`   |
| `.github/workflows/**`                               | Run actionlint on changed workflows; YAML parsing alone does not validate expression contexts (see the CI recipe)             |
| Django Qodana helpers                                | `python -m unittest discover -s scripts/scanners -p test_qodana_python.py`; helper Ruff checks and scan verification per the CI recipe |
| Qodana Maven project helper                          | `npm run check --prefix scripts/quality`, `npm test --prefix scripts/quality`, `node --test scripts/scanners/qodana-project.test.mjs scripts/scanners/qodana-scopes.test.mjs` |
| Template docs                                        | `node scripts/readmes/render-readmes.mjs` and inspect the generated diff                                                              |
| `my-agent/**`                                        | `apm install --frozen`, `apm compile --validate`, `apm audit --ci --no-policy`, and `apm pack --dry-run` from `my-agent`      |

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
