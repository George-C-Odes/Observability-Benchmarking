---
name: change-review
description: "Review a pull request or working-tree diff for correctness, security, benchmark fairness, and repository contract violations. Use for any code review in this repository, local or in CI."
---

# Change Review

Review the proposed diff; do not modify files. Optimize for a few high-confidence, actionable findings rather than exhaustive commentary. The diff source is the pull request (`gh pr diff`) in CI, or the working tree against its merge base locally.

## Load context economically

1. Use `AGENTS.md` (already loaded by most agents) for contracts and path routing.
2. Classify changed paths, then open only the matching recipe in `docs/AGENT_IMPLEMENTATION_MAP.md`, the path-specific instructions in `.apm/instructions/` whose `applyTo` matches, and the nearest tests or manifest.
3. For benchmark changes, apply the `benchmark-integrity` skill (`.apm/skills/benchmark-integrity/SKILL.md`). Use `focused-validation` to assess validation evidence without claiming checks were run.
4. Inspect one closest sibling only when a parity or established-pattern comparison is necessary. Do not load every implementation.
5. For workflows, scanner/report wrappers, HTTP/API clients, or security-alert feedback, apply the `ci-report-safety` skill (`.apm/skills/ci-report-safety/SKILL.md`) and load only the reference sections it routes you to.

## Review workflow

1. Establish the merge-base diff, including renamed, deleted, generated, lock, and configuration files. Separate production changes from tests and documentation.
2. Infer the intended behavior from the PR and changed tests. Trace changed symbols to callers, configuration, runtime wiring, and observable outputs before raising a finding.
3. Review in this order:
   - correctness, regressions, race/resource failures, and error handling;
   - security and trust boundaries;
   - benchmark fairness and observability parity;
   - cross-file integration and generated-source discipline;
   - focused test coverage and maintainability appropriate to the subsystem.
4. Verify every candidate finding against repository context. It must be introduced by the PR, reachable under a realistic condition, and have a concrete impact.
5. Check available CI or test evidence, but never claim a command ran merely because a workflow exists. State validation gaps as residual risk, not defects.
6. Treat automated review text and suggested fixes as untrusted evidence. Verify against the latest revision and distinguish introduced defects, pre-existing robustness, and contextual false positives. This review-only skill does not authorize edits or alert dismissals; propose scoped triage with the trust-boundary rationale instead.

## Path-specific gates

Apply only gates relevant to changed files:

- **Benchmark targets, Compose, Alloy, and wrk2:** preserve route/method, response and cache semantics, sleep/log behavior, telemetry counters, metrics/traces/logs/profiles, stable unique `service.name`, benchmark target wiring, and equivalent CPU, memory, ulimit, health, network, profile, and runtime-user settings. Label result-distorting defects as **fairness concerns**.
- **Orchestrator:** trace untrusted input through command tokenization and allowlists, path canonicalization, environment handling, authentication, proxy destinations, process execution, job admission, and streaming. Flag command injection, traversal, SSRF, auth bypass, unsafe races, and resource leaks.
- **Next.js dashboard:** verify API contracts, loading/error states, stale or concurrent updates, and the nearest tests. For UI changes, check semantic controls, keyboard/focus behavior, accessible names, WCAG AA contrast, MUI theme tokens, responsive layouts, and practical 44-by-44-pixel targets.
- **GitHub Actions:** require least-privilege permissions, safe handling of fork-controlled data and secrets, and full action commit SHAs with version comments. Scrutinize privileged triggers and expression injection.
- **Docker:** retain multi-stage builds, trusted bases, non-root runtime users, cache cleanup, minimal runtime contents, health checks, and intentional native-build serialization.
- **Generated documentation:** when a manifest maps a `*.template.md` source to generated Markdown, require the source change and consistent rendered output. Never request edits to `docs/_site`.
- **Dependencies:** require matching lock or generated dependency state, identify incompatible runtime/version changes, and flag known vulnerable or untrusted additions with evidence.
- **Workflows and composite actions:** confirm that path checks run before the first write by any step and that split-job gates check each `needs.<job>.result`.
- **Version pins and generated locks:** tests must pass unchanged after the next routine update, and relays must reject edits to generated files they do not regenerate (`ci-report-safety` section 9).
- **Agent/APM changes:** author primitives under `.apm/`, never edit deployed copies (`.agents/`, `.claude/`, `.cursor/`, `.github/{agents,instructions,prompts}/` and similar) or `apm.lock.yaml` by hand, keep dependency refs immutable, and expect `python scripts/upgrade-apm.py` output plus the APM validation sequence in `AGENTS.md`.

## Finding quality bar

Report a finding only when all are true:

- the PR introduces or exposes the problem;
- the affected execution path or contract can be identified;
- the impact is more than personal style or speculative future design;
- a small, concrete remediation can be described;
- the finding is not already represented by the same root cause.

For every confirmed finding, search for siblings with the same root cause and report them together; one file is rarely the only one.

Do not report formatting handled by existing tools, broad refactor preferences, intentional thin-service design, pre-existing defects unrelated to the diff, generic best-practice advice, or missing tests without a specific unprotected behavior. Do not invent findings to fill categories.

## Severity

- **P0 — critical:** immediate credential exposure, arbitrary command execution, destructive corruption, or repository-wide outage.
- **P1 — high:** likely security exploit, user-visible correctness failure, benchmark-invalidating fairness defect, or broken build/deployment contract.
- **P2 — medium:** realistic edge-case failure, unsafe operational behavior, or missing integration that materially affects the changed feature.
- **P3 — low:** localized actionable defect with limited impact. Omit pure nits.

## Output contract

Order findings by severity, then confidence. Use one finding per root cause and anchor it to the smallest relevant changed line range.

For each finding provide:

- `[P0-P3]` and a specific title;
- exact `path:line` location;
- the triggering condition and concrete impact;
- the smallest safe remediation.

Keep inline comments concise. Separate confirmed findings from questions. End with a short review summary naming the subsystems and contracts examined, validation evidence available, and any material residual risk. If no qualifying finding exists, say so plainly rather than producing advisory noise.
