# 8. Scanner suppressions do not close code-scanning alerts

- Fix order: remove the flagged construct first (a literal regex, a string matcher, a literal format string, a fixed expected-value table), then a scoped in-source suppression plus an authorized per-alert dismissal. Suppression is for constructs that must stay.
- `nosemgrep` keeps the repository Semgrep gate (`scripts/scanners/semgrep-report.mjs`) green, but GitHub code scanning ignores the SARIF `inSource` suppression: the uploaded alert stays open on `main`. Changing a suppressed line, even only adding a `noqa`, makes Semgrep report it as new on the PR, and GitHub opens a new PR alert. Plan the dismissals (with user authorization) instead of assuming the comment closes them. Other tools (SnykCode, CodeQL, Sonar) report the same line under their own alerts and need separate triage.
- Do not build a `RegExp` from a function parameter, even after escaping it: Semgrep's `detect-non-literal-regexp` still reports it. Match every allowed value with one literal regex and filter the captures in code, or use string operations. The script quality gate (`.apm/instructions/scripts.instructions.md`) enforces this for every `scripts/**/*.mjs`, tests included (`local/no-parameter-regexp`); keep a justified `nosemgrep` above the line only for authorized existing exceptions.
- Do not add a new scanner-matched sink to clear another, including in tests. A regex "oracle" that reproduces old code in a test is still a dynamic `RegExp`; pin the old behavior with literal expected tables.
- Pragma layout, enforced by the script quality gate (`scripts/quality/suppressions.mjs`, across repository sources): a justification comment, then the pragma alone on the next line, then the flagged line. Semgrep honours it only on the finding's first line or the line directly above.
- Formatters re-wrap long comments: google-java-format (Spotless) and Ruff cap lines at 100 columns. A wrapped `nosemgrep:` with its rule ID on the next line both fails the formatter check and stops suppressing. When the full rule ID does not fit, use a bare `nosemgrep` and name the rule in the justification above. Note that a bare pragma also hides future rules on that line.
- A justification is a claim reviewers will test. State the real input source and bound (for example "validated as `^[A-Z][A-Z0-9_]*_VERSION$`"), not a general property such as "linear" or "safe". If the bound is not true, fix the code instead.
- Confirm the result locally with the pinned image from `.github/actions/semgrep/Dockerfile`, metrics off, the matching registry rules (`--config r/<rule-id>`) and the changed files. Run once normally and once with `--disable-nosem`: the second run proves that the rule still matches and that the pragma is what hides it. Pro-only rules cannot run locally; report them as pending until the next CI scan.

```bash
# PowerShell/Git Bash on Windows needs MSYS_NO_PATHCONV=1 and $(pwd -W) for the mount.
# Set rule to the registry rule ID and files to an array of the changed paths first,
# for example: files=(scripts/one.mjs "docs/two words.md")
image=$(sed -n 's/^FROM //p' .github/actions/semgrep/Dockerfile)
docker run --rm -v "$PWD:/src" -w /src "$image" semgrep scan --metrics=off --disable-version-check --config "r/$rule" --json "${files[@]}"  # expect no results
# Repeat with --disable-nosem: the finding must reappear, proving the pragma is what hides it.
```

List the alerts that will need authorized dismissal.
