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

## Task routing recipes

### Add or change a benchmark endpoint

Read:

- Target service source file and its matching tests.
- One sibling with the same thread model: platform, virtual, or reactive.
- `compose/docker-compose.yml` if container wiring changes.
- `config/alloy/config.alloy` only if telemetry export changes.

Check:

- Response shape and route naming stay comparable.
- Cache behavior, sleep/log query semantics, and telemetry counters remain equivalent.
- `service.name` remains stable and unique.

Do not add application layers just to satisfy generic architecture advice. These services are intentionally thin so benchmark work measures framework/runtime behavior.

### Add a new benchmark service

Read:

- `docs/adding-a-service.md` (`docs/ADDING_A_SERVICE.md` is the legacy page).
- Closest language/framework sibling.
- `compose/docker-compose.yml`, `compose/.env`, and `config/benchmark-targets.txt`.
- `README.template.md`, `docs/tools-technologies.template.md`, and `docs/benchmarking.template.md`.

Expected updates:

- Service source, Dockerfile, README, tests.
- Compose `SERVICES` profile entry with matching resources and network behavior.
- Telemetry export matching sibling services.
- wrk2/dashboard/benchmark target wiring if the service should be selectable.
- Template docs, then generated docs via `scripts/readmes/render-readmes.mjs`.

### Work on the orchestrator

Read:

- `utils/orchestrator/README.md`.
- `utils/orchestrator/src/main/java/.../application` for business rules.
- `utils/orchestrator/src/main/java/.../resource` for API boundaries.
- `utils/orchestrator/src/main/java/.../domain` for parsing/tokenizing utilities.
- Matching tests under `utils/orchestrator/src/test/java`.

Security-sensitive areas:

- `CommandPolicy`, `CommandGroupValidator`, and validators.
- `WorkspacePathValidator` and environment file handling.
- `ProcessCommandRunner` and job admission/streaming code.
- Auth/request filters under `security`.

Validation:

```bash
cd utils/orchestrator
mvn verify -B
```

This includes the Spotless (google-java-format, 100 columns) check, so run it for comment-only edits too. Do not substitute `mvn checkstyle:check`: run directly, it ignores the project's Checkstyle configuration.

### Work on the Next.js dashboard

Read:

- `utils/nextjs-dash/package.json`.
- `.oxlintrc.json` and `.oxfmtrc.json` when linting, formatting, or quality wiring changes.
- The specific component, hook, API route, or lib file.
- Matching test in `utils/nextjs-dash/__tests__`.
- `utils/nextjs-dash/lib/orchestratorClient.ts` when orchestration API calls change.

Conventions:

- API routes use shared response/error helpers from `lib` where available.
- Components and hooks already have focused tests; extend the nearest test rather than creating a broad integration test first.
- Keep control-plane UI work operational and scan-friendly; this is a tool surface, not a marketing page.
- Request-derived values (for example the `x-request-id` header) never go in a `console.*` format-string position; pass a literal format such as `'%s'` first, as `lib/serverLogger.ts` does.

Validation:

```bash
cd utils/nextjs-dash
npm run format:check
npm run lint
npm run typecheck
npm run test:fast
```

Use `npm run test` or `npm run build` when shared rendering, routing, or runtime config changes.

### Work on Go services

Read:

- `services/go/<simple|enhanced>/README.md`.
- `go.mod`, `Makefile`, and the changed package.
- For enhanced service changes, inspect the relevant `internal/*` package and its test.

Validation:

```bash
cd services/go/enhanced # or services/go/simple
go test ./... -race -count=1
go vet ./...
golangci-lint run
```

Run `go mod tidy` only when dependencies or imports change, then inspect `go.mod` and `go.sum`.

### Work on Django services

Read:

- `services/python/django/README.md`.
- `services/python/django/gunicorn/common/src/obbench_django_common` for shared behavior.
- The runtime wrapper under `WSGI` or `ASGI` only when entrypoint, Gunicorn, or settings behavior changes.

Validation examples:

```bash
cd services/python/django/gunicorn/common
python -m compileall src
python -m ruff check .
python -m ruff format --check .
```

For WSGI or ASGI runtime checks, install the common package plus that module's requirements, then run:

```bash
python manage.py check
python manage.py test obbench_django_common.tests --verbosity=2
```

On Windows, `pyroscope-io` may need filtering for local installs; CI runs the full Linux dependency set.

### Work on docs

Generated files are listed in `scripts/readmes/render-readmes.manifest.json`. Edit templates first:

- `README.template.md` -> `README.md`
- `docs/*.template.md` -> generated docs page
- `integration-tests/README.template.md` -> integration test README
- `services/README.template.md` -> service overview
- selected service README templates under Quarkus and Spring

Validation:

```bash
node scripts/readmes/render-readmes.mjs
node scripts/readmes/render-readmes.test.mjs
```

For Jekyll page-only docs, inspect `docs/_config.yml`, `docs/_layouts/default.html`, and the changed page. Do not commit `docs/_site`.

### Work on CI or quality reports

Read:

- The exact workflow under `.github/workflows`.
- Shared report helpers in `scripts/pages/report-helpers.mjs` when HTML report output changes.
- Specific generator scripts only for the relevant language report.
- `.apm/skills/ci-report-safety/SKILL.md` for workflow context checks, helper trust boundaries, subprocess deadlines, scanner isolation, evidence gates, and alert triage. Use the same recipe for scanner/report scripts even when the workflow itself is unchanged.
- For Django Qodana, read the [scanner guide](../scripts/guides/scanners.md#qodana-python-reports), `scripts/scanners/test_qodana_python.py`, and the environment trust boundary in `docs/SECURITY.md`.

Contracts:

- Actions are pinned to full commit SHAs with version comments.
- Report upload artifact names are consumed by Pages/report assembly; rename with care.

Validation (from the repository root):

```bash
actionlint .github/workflows/django_python_quality.yml # substitute the changed workflow
python -m unittest discover -s scripts/scanners -p test_qodana_python.py -v
python -m ruff check --config services/python/django/gunicorn/common/pyproject.toml scripts/scanners/run-qodana-python.py scripts/scanners/qodana-python-report.py scripts/scanners/test_qodana_python.py
python -m ruff format --check --config services/python/django/gunicorn/common/pyproject.toml scripts/scanners/run-qodana-python.py scripts/scanners/qodana-python-report.py scripts/scanners/test_qodana_python.py
```

For JavaScript helpers under `scripts/`, also run:

```bash
npm ci --prefix scripts/quality --ignore-scripts --no-audit --no-fund
npm run check --prefix scripts/quality
npm test --prefix scripts/quality
node --test scripts/pages/*.test.mjs scripts/capture-check.test.mjs scripts/ci/workflow-policy.test.mjs
```

The gate checks production `.mjs` files under `scripts/` for super-linear regex backtracking and, through `scripts/quality/non-literal-regexp.mjs`, for `RegExp()` patterns that use a function parameter, which Semgrep reports as `detect-non-literal-regexp`. Build per-item matchers from one literal regex and select captures in code rather than interpolating a parameter. Its focused rules enforce cognitive complexity <= 15, reject control-character regexes, and require explicit `sort`/`toSorted` comparators. Add new report, scanner, and version-parsing helpers to the focused scope in `scripts/quality/eslint.config.mjs`. Test rejected and accepted lint examples when changing the gate. For workflow action version extraction, run `node --test scripts/readmes/render-readmes.test.mjs` and check the linting guide with `node scripts/readmes/render-readmes.mjs --check docs/LINTING_AND_CODE_QUALITY.template.md`. For Qodana project changes, run `node --test scripts/scanners/qodana-project.test.mjs scripts/scanners/qodana-scopes.test.mjs` and preserve order-independent inventory equality, input arrays, and rejection of missing, stale, or duplicate entries. Pages checkout-policy tests enforce literal main refs and revision consistency. Capture tests exercise traversal and filesystem redirection. The unfiltered Workflow Quality job runs the script gate. Verify warning clearance with a fresh SonarCloud analysis of the corrected revision.

Run only checks relevant to the changed helper. If actionlint is unavailable, use a verified pinned installation or record the blocker; a YAML-only check is not a substitute. Record the validator version and any narrowly justified runner-label exclusion, without suppressing expression/security diagnostics.

For Django staging, mount, interpreter/bootstrap, or scan/report lifecycle changes, follow the [local Qodana scan commands](../scripts/guides/scanners.md#qodana-python-reports) and verify fresh coverage, exported HTML/SARIF, sanitized provenance, and container removal. Use an empty results directory at the documented runner/OS temp location. Run Linux checks for symlink behavior skipped on Windows; do not weaken locked installs to make local validation pass. A summary rerun against old SARIF validates only the summary, not the modified scanner. Template edits require a selected render/check and inspection of the generated diff.

For Semgrep findings, prefer removing the flagged construct. When a suppression must stay, follow section 8 of the safety skill, run `npm run check --prefix scripts/quality` (it validates `nosemgrep` layout across repository sources, skipping generated and dependency directories) and the changed module's formatter check, then confirm locally with the pinned scanner image (PowerShell/Git Bash on Windows needs `MSYS_NO_PATHCONV=1` and `$(pwd -W)`):

```bash
image=$(sed -n 's/^FROM //p' .github/actions/semgrep/Dockerfile)
docker run --rm -v "$PWD:/src" -w /src "$image" semgrep scan --metrics=off --disable-version-check \
  --config r/<rule-id> --json <changed files>                  # expect no results
# Repeat with --disable-nosem: the finding must reappear, proving the pragma is what hides it.
```

In-source suppressions do not close GitHub code-scanning alerts, and edited suppressed lines open new PR alerts; list the alerts that will need authorized dismissal.

For release-tool pins and locks (`.github/release-tools.json`, `.github/golangci-lint-lock.json`, `.github/qodana-cli-lock.json`), the affected suites are:

```bash
node --test scripts/ci/release-lock.test.mjs scripts/ci/qodana-cli-asset.test.mjs scripts/ci/golangci-lint-asset.test.mjs scripts/ci/github-release-asset.test.mjs scripts/versions/renovate-framework-sync.test.mjs
```

Run them once as-is, then again with the live pin and lock bumped to the next version (for example, `2.15.0` to `2.16.0` in both files), then restore both files and confirm that `git diff` is clean. A test that fails only after the bump depends on the live version; see section 9 of the safety skill. Apply the same check to other pinned versions whose tests read live files.

For scanner/reviewer feedback, read the latest alert and source, reproduce the claim, and distinguish code fixes from authorized per-alert dismissal. Do not disable a rule globally or treat new alert IDs as proof that a prior dismissal failed; see the safety skill for the evidence and authorization requirements. After confirming a finding, search for siblings with the same root cause before fixing it. Separate review rounds that each flag the same pattern in another file indicate that the class was not fixed.

### Work on authenticated HTTP/API helpers

Read the changed client, the callers supplying its identifiers/credentials, the matching workflow when present,
and `.apm/skills/ci-report-safety/references/07-http-request-safety.md`. Trace external response fields into subsequent
requests, not just user input into the first request. Use `scripts/versions/renovate-framework-sync.mjs` and its tests as
a bounded GitHub API example, not a universal client abstraction.

Before implementing, identify the trusted origin/resource scope, fixed operations, identifier validation,
per-component URL encoding, redirect policy, and credential placement. Custom validation is not a substitute
for standard context-appropriate encoding, and encoding alone does not authorize paths or reject `..`.
Prefer changes at the actual boundary over wrappers that merely move a taint finding.

For the framework helper, run from the repository root:

```bash
node --test scripts/versions/renovate-framework-sync.test.mjs
```

For other clients, run their matching tests instead. Verify zero outgoing calls for rejected values, exact valid
URLs/methods/bodies, response-to-next-request injection, and redirect behavior. Encoding spies and mocked
responses establish test contracts, not live API behavior or analyzer recognition. For Sonar `S8476`/`S7044`
feedback, inspect the fresh analysis revision and source-to-sink flow; report clearance separately from test
success. If remote analysis is unavailable, record that limit rather than claiming resolution or iterating on
speculative scanner workarounds. See the safety skill for scoped false-positive review requirements.

### Work on agent guidance or the APM package

Read:

- `AGENTS.md` for the compact repository-wide contract.
- The affected `.apm/instructions/*.instructions.md` source (deployed for every tool), or `.github/copilot-instructions.md` for Copilot-only repository context.
- `docs/AGENT_KIT.md` and `apm.yml` before changing portable agent primitives.

Ownership rules:

- Author portable primitives under `.apm/`; do not edit `apm_modules/` or deployed copies (`.agents/`, `.claude/{agents,commands,rules,skills}/`, `.cursor/`, `.github/{agents,instructions,prompts}/`, and similar). Commit the regenerated deployments with the source change.
- Treat `apm.lock.yaml` as generated dependency state. Regenerate it with APM commands.
- Keep `AGENTS.md` concise. Put task recipes and rationale in this map, and detailed platform rules in scoped instructions.
- Avoid restating the same rule in prompts and skills; link to the repository contract and specialize the workflow instead.

Validation:

```bash
python scripts/upgrade-apm.py   # regenerates the lockfile and deployments, then validates
apm install --frozen
apm compile --validate
apm audit --ci --no-policy
apm pack --dry-run
```

Run `python scripts/upgrade-apm.py` from the repository root after changing the pinned CLI or authored primitives. Use `apm lock` after intentional dependency changes, then rerun the full validation sequence. See [the APM guide](../docs/AGENT_KIT.md#validate) for the matching CI checks.

## Cross-cutting invariants

| Invariant                     | Why agents should care                                                              |
|-------------------------------|-------------------------------------------------------------------------------------|
| Endpoint parity               | Benchmark results are only meaningful when services do equivalent work.             |
| Telemetry parity              | Missing metrics, logs, traces, or profiles can make a service look faster unfairly. |
| Resource parity               | CPU, memory, ulimit, and Compose profile changes alter benchmark conditions.        |
| Generated docs discipline     | Direct generated-file edits create drift and waste reviewer time.                   |
| Pinned supply chain           | Mutable GitHub Action tags weaken the repository's security posture.                |
| Thin benchmark services       | Extra abstractions change code paths and distort framework comparisons.             |
| Orchestrator input validation | It bridges UI actions to local commands and file operations.                        |

## File selection heuristics

Use these before broad search:

| Need                      | Start with                                                                                       |
|---------------------------|--------------------------------------------------------------------------------------------------|
| Runtime version           | `compose/.env`, root `README.template.md`, module `pom.xml`/`package.json`/`go.mod`/requirements |
| Service naming            | `compose/docker-compose.yml`, module config, OTel resource attributes                            |
| Dashboard API behavior    | `utils/nextjs-dash/app/api/**/route.ts`, then `lib/*`, then tests                                |
| Orchestrator API behavior | `utils/orchestrator/.../resource`, then `application`, then `domain`                             |
| Quality failure           | Matching workflow, then module build config, then report script if artifact generation failed    |
| Docs drift                | `scripts/readmes/render-readmes.manifest.json`, template source, generated file header                   |
| Agent/APM drift           | `apm.yml`, `.apm`, then generated `apm.lock.yaml`                     |

## Recommended PR notes for agents

When opening implementation PRs, include:

- Scope: paths and subsystem changed.
- Contract impact: endpoint, telemetry, Compose, generated docs, or CI behavior.
- Validation: exact commands run or why a check was skipped.
- Residual risk: any cross-service parity not fully exercised locally.

## Justification for these agent files

- `AGENTS.md` is placed at the repository root because many coding agents discover it automatically before loading heavier docs.
- The root guide is compact by design: it routes by path, lists non-negotiable contracts, and gives focused validation. Per-module conventions are path-scoped instructions that load only when matching files are touched.
- This deeper map lives in `docs/` so agents can open it only after the task is known, which keeps default context small.
- The split supports both precision and low token usage: agents get a cheap first-pass index and a structured second-pass map instead of reading `README.md`, `docs/TESTING.md`, and every module's conventions for every task.
- The content favors implementation routing over project marketing, because coding agents need file selection, invariants, and validation commands more than narrative overview.
