---
description: "Repository helper scripts: quality gate and trust boundaries"
applyTo: "scripts/**"
---

# Repository Scripts

- Start from the task index in `scripts/README.md`: it maps each helper to its caller and focused check.
- JavaScript helpers must pass `npm run check --prefix scripts/quality` and `npm test --prefix scripts/quality`, plus the helper's own `node --test` file. The gate rejects super-linear regexes, `RegExp()` built from a function parameter, control-character regexes, cognitive complexity above 15, and `sort`/`toSorted` without a comparator.
- Scanner, report, and HTTP/API helpers cross command, filesystem, container, URL, and credential boundaries: apply the `ci-report-safety` skill first.
- Tests must not depend on the live value of a Renovate-managed pin or generated lock; use synthetic fixtures or derive from the live value.
