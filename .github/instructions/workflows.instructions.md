---
description: "GitHub Actions hardening and validation"
applyTo: ".github/workflows/**, .github/actions/**"
---

# Workflows and Composite Actions

Apply the `ci-report-safety` skill (and `github-actions-hardening` for a security review).

- Pin every action to a full commit SHA with a version comment; set `timeout-minutes` on every job; default `permissions: {}` or read-only and grant writes per job; `persist-credentials: false` unless Git writes are needed.
- Privileged consumers (`workflow_run`, Pages) check out literal `refs/heads/main`, verify the trusted revision before running repository code, and treat artifacts as data.
- Split producer/gate jobs check every `needs.<job>.result`. Path checks run before the first write by any step, including cache restores and downloads.

## Validate

Run the actionlint version pinned in `scripts/ci/install-workflow-tools.sh` on each changed workflow; a YAML parse does not validate expression contexts. Run `node --test scripts/ci/workflow-policy.test.mjs` (after `npm ci --prefix scripts/ci --ignore-scripts --no-audit --no-fund`, for its pinned YAML parser) and extend it when wiring changes.
