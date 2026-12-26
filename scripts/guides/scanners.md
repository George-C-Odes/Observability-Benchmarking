# Scanner helpers

## Snyk

Run the Snyk runner regression tests without credentials or an installed Snyk CLI:

```powershell
node --test scripts/scanners/snyk-scan.test.mjs scripts/scanners/snyk-report.test.mjs
```

The Snyk workflow runs these tests before scanning. Real scans require the Snyk CLI, `SNYK_TOKEN`, and installed
language/dependency prerequisites; see [Snyk scanning guidance](../../docs/SECURITY.md#snyk-automated-scanning).
The workflow gate regression test also requires Bash on `PATH`; it is skipped locally if Bash is unavailable.

Each scan adds an overview to the Actions job summary. Findings warning annotations include totals and up to three
highest-priority issues; the summary lists up to ten affected files and ten unique issues with reported fixed versions.
Unique issues are deduplicated by vulnerability/rule ID. Occurrences count SARIF results, not transitive dependency paths.
Dependency JSON enriches package, severity, and fix details; fixed versions do not guarantee a direct parent/framework upgrade.
Incomplete scans are marked partial, and missing reports are never displayed as zero findings. The final gate includes a
status table: findings are non-blocking warnings, while incomplete scans and monitor failures still fail the job.
GitHub Actions has no warning job conclusion, so findings-only runs have a successful check with warning annotations.
The workflow normalizes only the findings exit code to avoid automatic nonzero-exit error annotations for findings;
the standalone runner retains the original scan exit codes.

`snyk code test` ignores in-source `# deepcode ignore` comments: Snyk's IDE plugins honour them, but the CLI still
reports the result without a SARIF suppression, so the GitHub alert stays open. Triage a reviewed Snyk Code false
positive with a scoped per-alert dismissal instead. Moving or renaming a file opens new alerts for the same findings;
re-verify them against the earlier dismissal before dismissing them again.

## Semgrep

Run the Semgrep findings gate regression tests without a token or scanner image:

```powershell
node --test scripts/scanners/semgrep-report.test.mjs
```

`semgrep-report.mjs` reads only the fixed `semgrep-results/semgrep.sarif` below the working directory and rejects
a symlinked report directory or file (the symlink test is skipped where creating symlinks needs elevation). Every
unsuppressed SARIF result is a finding, whatever the platform policy mode; results with accepted or in-source
(`nosemgrep`) suppressions are counted but do not fail. On pull requests `semgrep ci` reports only findings new
relative to the merge base, so the gate does too; full scans report all findings.

GitHub Code Scanning does not apply SARIF `inSource` suppressions, so an alert for a `nosemgrep` line stays open
until it is dismissed, and editing a suppressed line opens a new PR alert. Each standalone pragma needs a justification
comment directly above it and the flagged code directly below it; `npm run check --prefix scripts/quality` enforces
this layout across repository sources (generated and dependency directories are skipped), which also catches a
pragma whose rule list a formatter wrapped onto the next line.

The scan excludes the registry rule `renovate-missing-minimum-release-age` with `--exclude-rule` in
`.github/actions/semgrep/action.yml`, because `renovate.json` has no comments for `nosemgrep`. That rule checks each
`packageRules` entry in isolation and wants at least 7 days. Renovate merges every matching entry in order, so the
registry-wide rule (`minimumReleaseAge: "2 days"`, `timestamp-required`; vulnerability alerts `0 days`) already applies
to every registry update. Keep that rule last among the age rules, and revisit the exclusion if it is removed.

It also excludes the registry rule `npm-missing-minimum-release-age`, which wants `min-release-age` of at least 7 in
every `.npmrc`. The script tooling instead matches the Renovate npm age, because a longer npm cutoff makes Renovate's
direct-dependency PRs stall and lets a from-scratch lock refresh roll back recent security fixes. The policy test
`scripts/ci/workflow-policy.test.mjs` takes over the rule's check: every committed `.npmrc` must set `min-release-age`
to at least the Renovate npm age (read from `renovate.json`) and `engine-strict=true`, beside a `package.json` that
requires npm 11.10.0 or later.

The job summary lists counts by level and up to 25 findings with rule, location and message. Up to ten findings
become error annotations on their file and line; paths that are not plain workspace-relative paths are not
annotated as files. Exit code 0 is clean. Exit code 1 means the scan step succeeded and the report has findings.
Exit code 2 means the scan step failed or the report is missing, malformed or incomplete; it is never displayed as
zero findings. Findings that platform policy blocks fail the scan step, so they also exit 2 (`findings-incomplete`),
with the findings still listed. An incomplete report is one with a failed invocation (`executionSuccessful: false`)
or an error-level `toolExecutionNotifications` or `toolConfigurationNotifications` entry, which Semgrep can record
while still reporting success. A report must be SARIF 2.1.0 with results and a named `tool.driver` in every run.

## Trivy

Run the image selection, report and entrypoint tests without Docker or network access:

```powershell
node --test scripts/scanners/trivy-images.test.mjs
```

The entrypoint tests also need Bash on `PATH` and are skipped without it.

`trivy-images.mjs list` writes `trivy-results/images.txt`: every image in `compose/obs.yml`, the image each final
stage under `services/` and `utils/` starts from, and the stages in `SHIPPED_STAGES` whose files are copied into a
final image (the orchestrator's Docker CLI). Add an entry there when a Dockerfile copies files from another external
image into its final stage. An image it cannot resolve fails the step. The helper reads
Dockerfiles line by line; `dockerfile-policy.test.mjs` fails if any stage base it finds differs from BuildKit's.

`trivy-images.mjs report` derives the same list again and reads one JSON report per image. Findings are grouped per
vulnerability and image, listed in the job summary and raised as one warning, and written to `trivy.sarif` at the
line that names the image. Exit code 0 means every image was scanned, with or without findings. Exit code 2 means a
report is missing, malformed, for another image, or lists no recognized packages.

Trivy reads a `.trivyignore` file at the repository root if one is added. Give each entry a comment with the reason
and an expiry (`CVE-2099-0001 exp:2099-01-31`), and prefer updating the image.

## Qodana Python reports

`qodana-python-report.py` accepts only `RUNNER_TEMP/qodana-python/results`; when `RUNNER_TEMP` is
unset, it uses the OS temporary directory as the root. The root comes from trusted runner/OS configuration,
not CLI input. The existing Django quality workflow already uses this location. Other directories and
symlink redirection of the results directory, its parents below the root, or report files are rejected
before reading or writing. Missing or malformed SARIF still produces failing diagnostic summaries.

Coverage passes only if every SARIF run contains a nonempty invocation list and every recorded
`executionSuccessful` flag is explicitly `true`, in addition to the required inspections and minimum
count. A successful invocation cannot hide a failed or incomplete one; JSON/Markdown diagnostics
remain available when the coverage gate fails.

The environment root is a trust assumption, not sanitized input: controlling both `RUNNER_TEMP` and
the CLI path can change the accepted location, and the OS temp fallback also uses environment values.
Do not launch this helper with elevated privileges or untrusted remote/agent-supplied environment
overrides. See the [environment trust boundary and scoped Snyk triage guidance](../../docs/SECURITY.md#qodana-report-environment-trust-boundary).

The scan runner validates `services/python/django` and each intermediate directory before copying
or reading its Qodana configuration, rejecting symlink/junction redirection outside the selected trusted
workspace. Descendant symlinks remain unsupported. No host Git files are mounted or copied, including
configuration, objects, refs, and `.git` pointers. The host collects three provenance scalars (revision,
attached branch, sanitized network remote URI) and adds them only to exported SARIF. Remote userinfo,
queries, and fragments are removed; local/unsupported URLs are omitted. Qodana's native HTML metadata
and logs may lack Git context; SARIF findings and execution flags are preserved. Provenance annotation
failure returns a nonzero status without skipping container removal or overwriting malformed evidence.

`run-qodana-python.py` bounds each Git call to 30 seconds, the complete scan (including silent or
continuous output) to 20 minutes, report export to five minutes, and container removal to one minute.
A timed-out scan kills its local Docker client, then still attempts report export and container removal.
Export failure or timeout also leaves removal enabled. Docker timeouts return a nonzero status (124 when
not superseded by an earlier scan failure), and diagnostics are retained in `scan.log`. A Git timeout
fails before starting Docker. The CI step's 28-minute timeout remains the outer safety limit; a stalled
daemon can prevent export/removal from succeeding even though the local commands are bounded.

For local scans and summaries, use the same directory for both helpers:

```powershell
$tempRoot = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { python -c "import tempfile; print(tempfile.gettempdir())" }
$results = Join-Path $tempRoot 'qodana-python/results'
python scripts/scanners/run-qodana-python.py --results-dir $results
python scripts/scanners/qodana-python-report.py $results
```

Run the regression tests with `python -m unittest discover -s scripts/scanners -p test_qodana_python.py -v`.
Symlink tests are skipped on systems that do not permit creating symlinks.
