# Agent Implementation Map

This document is for coding agents that need more context than `AGENTS.md` provides. Open only the sections relevant to the current task. The goal is lower token use through routing, not a second README.

## Repository model

This repository is a local Docker Compose benchmarking lab for comparing REST implementations under equivalent observability load. The important implementation surfaces are:

| Surface                | Role                                                    | Main paths                                                   |
|------------------------|---------------------------------------------------------|--------------------------------------------------------------|
| Benchmark services     | Thin comparable REST targets across JVM, Go, and Django | `services/java`, `services/go`, `services/python/django`     |
| Control plane          | Browser UI plus backend command/orchestration API       | `utils/nextjs-dash`, `utils/orchestrator`                    |
| Load and observability | wrk2 plus Grafana LGTM, Pyroscope, Alloy                | `utils/wrk2`, `compose`, `config`                            |
| Docs and reports       | Generated README set, Jekyll site, quality reports      | `README.template.md`, `docs`, `scripts`, `.github/workflows` |
| Agent configuration    | Repository guidance and portable APM primitives         | `AGENTS.md`, `.apm`, `docs/AGENT_KIT.md`                     |

The highest-cost mistake for an agent is loading many framework modules when the task only touches one implementation. Use sibling modules as patterns, but inspect only the closest sibling needed.

## Context budget strategy

| Phase               | Budget target | What to load                                                                                |
|---------------------|---------------|---------------------------------------------------------------------------------------------|
| Triage              | 1-3 files     | `AGENTS.md`, task file, nearest README or manifest                                          |
| Local pattern match | 3-8 files     | Changed file, matching test, one sibling implementation, build config                       |
| Contract check      | 2-5 files     | Compose/env/workflow/template files that define cross-module behavior                       |
| Broad reasoning     | On demand     | `docs/TESTING.template.md`, the matching `.apm/instructions/*.instructions.md`, workflow matrix |

Avoid opening every service module unless the change explicitly modifies benchmark parity across all frameworks.

## Where guidance lives

Each fact has one owner; everything else names it and points there. See [the ownership table](AGENT_KIT.md#guidance-ownership) before adding guidance.

| Need | Owner |
|------|-------|
| Repository-wide contracts | `AGENTS.md` |
| One module's conventions and validation commands | Its `.apm/instructions/*.instructions.md` (loaded automatically for matching paths) |
| Review, validation, benchmark-parity, and CI-safety procedures | Skills in `.apm/skills/` |
| Recipes that span modules | This map |

Module instructions: `.apm/instructions/java-services.instructions.md`, `orchestrator.instructions.md`, `go-services.instructions.md`, `django-services.instructions.md`, `nextjs-dash.instructions.md` and `dashboard-ui.instructions.md`, `containers.instructions.md`, `workflows.instructions.md`, `scripts.instructions.md`, and `benchmark-services.instructions.md` for anything under `services/`, `compose/`, `config/`, or `utils/wrk2/`.

## Cross-module recipes

### Add or change a benchmark endpoint

Read the target service and its tests, one sibling with the same threading model (platform, virtual, or reactive), `compose/docker-compose.yml` if wiring changes, and `config/alloy/config.alloy` only if telemetry export changes. Then apply the `benchmark-integrity` skill; the parity contract itself is in `.apm/instructions/benchmark-services.instructions.md`.

### Add a new benchmark service

Follow `docs/adding-a-service.md` (`docs/ADDING_A_SERVICE.md` is the legacy page) and the "Adding a target" checklist in `.apm/skills/benchmark-integrity/SKILL.md`. Start from the closest language/framework sibling.

### Work on docs

Generated files are listed in `scripts/readmes/render-readmes.manifest.json`: the root, docs, integration-test, service, and selected service README templates. The editing rule is an `AGENTS.md` contract. Renderer changes also need `node --test scripts/readmes/render-readmes.test.mjs`.

For Jekyll page-only docs, inspect `docs/_config.yml`, `docs/_layouts/default.html`, and the changed page, and follow `.apm/instructions/docs-site.instructions.md`. Do not commit `docs/_site`.

### Work on CI or quality reports

Read the exact workflow, `scripts/pages/report-helpers.mjs` when HTML report output changes, and only the generator script for the affected report. Apply the `ci-report-safety` skill, also for scanner/report scripts whose workflow is unchanged. Workflow rules are in `.apm/instructions/workflows.instructions.md`; JavaScript helper rules are in `.apm/instructions/scripts.instructions.md`.

Report upload artifact names are consumed by Pages/report assembly; rename with care.

Focused suites, from the repository root:

| Change | Run |
|--------|-----|
| Workflow, Pages, or capture wiring | `npm ci --prefix scripts/pages --ignore-scripts --no-audit --no-fund`, `npm ci --prefix scripts/ci --ignore-scripts --no-audit --no-fund`, then `node --test scripts/pages/*.test.mjs scripts/capture-check.test.mjs scripts/ci/workflow-policy.test.mjs` |
| Workflow action version extraction | `node --test scripts/readmes/render-readmes.test.mjs` and `node scripts/readmes/render-readmes.mjs --check docs/LINTING_AND_CODE_QUALITY.template.md` |
| Qodana Maven project helper | `node --test scripts/scanners/qodana-project.test.mjs scripts/scanners/qodana-scopes.test.mjs` (keep order-independent inventory equality and rejection of missing, stale, or duplicate entries) |
| Release-tool pins and locks | The suites in `ci-report-safety` reference 09 |
| Semgrep suppressions | The local confirmation in `ci-report-safety` reference 08 |

Django Qodana helpers (see the [scanner guide](../scripts/guides/scanners.md#qodana-python-reports) and the environment trust boundary in `docs/SECURITY.md`):

```bash
python -m unittest discover -s scripts/scanners -p test_qodana_python.py -v
python -m ruff check --config services/python/django/gunicorn/common/pyproject.toml scripts/scanners/run-qodana-python.py scripts/scanners/qodana-python-report.py scripts/scanners/test_qodana_python.py
python -m ruff format --check --config services/python/django/gunicorn/common/pyproject.toml scripts/scanners/run-qodana-python.py scripts/scanners/qodana-python-report.py scripts/scanners/test_qodana_python.py
```

For Django staging, mount, bootstrap, or scan-lifecycle changes, run the guide's local Qodana scan into an empty results directory and check the evidence listed in `ci-report-safety` reference 11.

### Work on HTTP/API helpers

Read the changed client, the callers that supply its identifiers or credentials, the matching workflow if any, and `ci-report-safety` reference 07, which owns the request-safety gate. `scripts/versions/renovate-framework-sync.mjs` is the bounded GitHub API example; its suite is `node --test scripts/versions/renovate-framework-sync.test.mjs`. For other clients, run their matching tests.

### Work on agent guidance or the APM package

Follow `docs/AGENT_KIT.md`: it owns the APM workflow, where each tool loads guidance from, and the ownership table. Edit `.apm/` or the hand-authored entry points, then run `python scripts/upgrade-apm.py` and `node --test scripts/ci/agent-guidance.test.mjs`.

## File selection heuristics

Use these before broad search:

| Need                      | Start with                                                                                       |
|---------------------------|--------------------------------------------------------------------------------------------------|
| Runtime version           | `compose/.env`, root `README.template.md`, module `pom.xml`/`package.json`/`go.mod`/requirements |
| Service naming            | `compose/docker-compose.yml`, module config, OTel resource attributes                            |
| Dashboard API behavior    | `utils/nextjs-dash/app/api/**/route.ts`, then `lib/*`, then tests                                |
| Orchestrator API behavior | `utils/orchestrator/.../resource`, then `application`, then `domain`                             |
| Quality failure           | Matching workflow, then module build config, then report script if artifact generation failed    |
| Docs drift                | `scripts/readmes/render-readmes.manifest.json`, template source, generated file header           |
| Agent/APM drift           | `apm.yml`, `.apm`, then generated `apm.lock.yaml`                                                |

## Pull request notes

Fill in every section of `.github/pull_request_template.md`. The `change-review` skill checks the Validation section against the diff.
