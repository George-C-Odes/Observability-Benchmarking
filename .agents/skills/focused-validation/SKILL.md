---
name: focused-validation
description: "Select and run the smallest reliable validation set for a repository change. Use after editing code, configuration, docs, workflows, or agent guidance and before reporting or pushing, and to judge whether a pull request's Validation section covers its changed paths."
---

# Focused Validation

Use this skill after code, configuration, documentation, workflow, or agent-package changes. It decides which checks to run; the commands themselves are owned by each area's **Validate** section.

## Workflow

1. Determine changed paths from the working tree without modifying unrelated files.
2. For each path, find the owner of its checks: the matching `.apm/instructions/*.instructions.md` Validate section, a cross-module recipe in `docs/AGENT_IMPLEMENTATION_MAP.md`, or the helper's row in `scripts/README.md`. Generated docs and APM deployments follow the `AGENTS.md` contracts; `docs/AGENT_KIT.md` owns the APM sequence.
3. Run syntax or static checks first, then focused tests, then broader checks only when shared contracts or several subsystems changed.
4. If a command cannot run, record the exact blocker; never imply it passed.

## Match the CI gate, not a nearby command

- Use the configuration CI passes, not a nearby default. For example, a root-level `ruff check` applies a different rule set than the scanner-helper commands in the CI recipe.
- When a test compares output with a fixture, rerun it after changing shared helpers such as escaping, even if the change looks additive.
- When tests read or assert version pins or generated locks, run the simulated-bump check in `ci-report-safety` reference 09.
- A fix for one scanner's finding must also pass the other scanners that cover the same files; each module's Validate section names them. On PR #667, replacing a package install with `ADD --checksum` cleared Hadolint and raised 13 Checkov alerts.
- Run mutation checks for new guards: disable the guard briefly and confirm that a test fails, then restore the file. A test that still passes is not proving the guard.
- Plant one failing input for every form the rule covers, starting with the forms the guidance itself prescribes. A link check, for example, needs a relative, a root-relative, an absolute same-origin and an extensionless case. When the real input is not built in CI (the Jekyll site, for example), keep those planted cases as fixture tests rather than one-off runs.

## CI and helper changes

Select checks that can detect the changed failure mode: actionlint for expression contexts, real subprocess deadline cases in addition to mocks, pre-copy source-boundary tests, and malformed or mixed report evidence with CLI exit and diagnostic assertions. Report platform skips and run Linux-specific cases when feasible. A passing YAML parse, a mocked exit code, or a summary of an old SARIF is not proof of a valid workflow or fresh scanner run.

## Output

Report commands and outcomes, skipped checks with reasons, and residual risk. Keep build artifacts and generated dependency directories out of the final change set.
