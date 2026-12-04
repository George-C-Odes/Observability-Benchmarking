---
name: focused-validation
description: "Select and run the smallest reliable validation set for a repository change"
---

# Focused Validation

Use this skill after code, configuration, documentation, workflow, or agent-package changes.

## Workflow

1. Determine changed paths from the working tree without modifying unrelated files.
2. Read the validation table in `AGENTS.md` and the matching recipe in `docs/AGENT_IMPLEMENTATION_MAP.md`.
3. Run syntax or static checks first, then focused tests, then broader checks only for shared contracts.
4. For generated documentation, run the renderer and inspect the generated diff.
5. For `.apm/` or `apm.yml` changes, run `python scripts/upgrade-apm.py` to regenerate the committed deployments, then `apm install --frozen`, `apm compile --validate`, `apm audit --ci --no-policy`, and `apm pack --dry-run` from the repository root.
6. If a command cannot run, record the exact blocker; never imply it passed.

## Match the CI gate, not a nearby command

- Comment-only and suppression-only edits still run the module's formatter check. Spotless (google-java-format) in `utils/orchestrator`, Ruff format, gofmt and oxfmt all re-wrap long comments.
- Run each module's lifecycle command from its `AGENTS.md` row (for example `mvn verify -B`). In `utils/orchestrator`, invoking a plugin goal directly, such as `mvn checkstyle:check`, uses the plugin's default rules rather than the quality profile, so its result is meaningless.
- Use the configuration CI passes. Ruff runs with `--config services/python/django/gunicorn/common/pyproject.toml` for the scanner helpers; a root-level `ruff check` applies a different rule set and line length.
- When a test compares output with a fixture, rerun it after changing shared helpers such as escaping, even if the change looks additive.
- When tests read or assert version pins or generated locks, run the simulated-bump check from `ci-report-safety` section 9 (`references/09-pins-locks-relays.md`): bump the live pin and lock, rerun the suites, restore both files, then confirm `git diff` is clean.
- Run mutation checks for new guards: disable the guard briefly and confirm that a test fails, then restore the file. A test that still passes is not proving the guard.

## CI and helper changes

For workflows, scanner/report wrappers, or their security findings, apply the `ci-report-safety` skill and the CI recipe in the implementation map. Select checks that can detect the changed failure mode: actionlint for expression contexts, real subprocess deadline cases in addition to mocks, pre-copy source-boundary tests, and malformed/mixed report evidence with CLI exit/diagnostic assertions. Report platform skips and run Linux-specific cases when feasible. A passing YAML parse, a mocked exit code, or a summary of an old SARIF is not proof of a valid workflow or fresh scanner run.

## Output

Report commands and outcomes, skipped checks with reasons, and residual risk. Keep build artifacts and generated dependency directories out of the final change set.
