---
description: "Repository helper scripts: quality gate and trust boundaries"
applyTo: "scripts/**"
---

# Repository Scripts

- Start from the task index in `scripts/README.md`: it maps each helper to its caller and focused check.
- Scanner, report, and HTTP/API helpers cross command, filesystem, container, URL, and credential boundaries: apply the `ci-report-safety` skill first (reference 10 explains how to satisfy the gate below).

## Script quality gate

Every JavaScript helper change must pass, from the repository root:

```bash
npm ci --prefix scripts/quality --ignore-scripts --no-audit --no-fund
npm run check --prefix scripts/quality
npm test --prefix scripts/quality
```

plus the helper's own `node --test` file. The gate rejects super-linear regexes and commands resolved through `PATH` (`spawnSync('docker', …)`, Sonar S4036; use `process.execPath` or an absolute path) in every production `.mjs` file, and `RegExp()` built from a function parameter in every `.mjs` file, tests included (Semgrep scans tests too), and validates `nosemgrep` layout across repository sources. The `PATH` rule sees only a command name written in the call itself: a name held in a variable or passed as a parameter still resolves through `PATH` and passes, so check those by hand. Helpers listed in the focused scope of `scripts/quality/eslint.config.mjs` must also keep cognitive complexity at or below 15, avoid control-character regexes, and pass a comparator to every `sort`/`toSorted`; add new report, scanner, and version-parsing helpers to that list. In tests, compare positions with `assertInOrder` from `scripts/test-helpers.mjs`. Any other ordering comparison with a position search (`indexOf`, `lastIndexOf`, `findIndex`, `findLastIndex`) passes when the marker is missing (`-1`). The gate rejects such comparisons made directly or after a `+`/`-` offset, allowing only the exact presence and absence checks `>= 0`, `> -1`, `< 0` and `<= -1`. It cannot follow positions stored in variables or computed further, so use `assertInOrder` there too.
