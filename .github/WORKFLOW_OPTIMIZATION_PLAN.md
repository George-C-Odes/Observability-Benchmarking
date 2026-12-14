# Workflow optimization plan — 29 November 2026

> **Archived: all five phases were completed by 2 December 2026** (see the implementation log
> below). This is a historical record, not a task list. Agents must not follow the
> "Instructions for the implementing agent" section: its validation commands and tool versions
> are out of date. Current workflow rules and checks are in
> `.apm/instructions/workflows.instructions.md` and the `ci-report-safety` skill.

Source: holistic review of `.github/` (21 workflows, 13 composite actions) against
hosted evidence from PR run 46303619644 (SonarQube Cloud), 46303619531 (CodeQL),
46303619505 (Snyk), the latest Pages runs, and the repository cache-usage API.
Findings already handled in [WORKFLOW_REVIEW.md](WORKFLOW_REVIEW.md) are not repeated.

## Instructions for the implementing agent

1. Work one phase at a time, in order. Do not start a phase until the previous
   phase's exit criteria are met or its log records why a criterion was deferred.
2. Before editing, read `AGENTS.md`, the CI/report safety skill
   (`.apm/skills/ci-report-safety/SKILL.md`) and the workflow contract
   tests (`scripts/ci/workflow-policy.test.mjs`, `scripts/ci/github-actions.test.mjs`).
   Update or extend those tests alongside behavior changes; never weaken an
   assertion just to make a change pass.
3. Preserve stable check names unless the phase explicitly says otherwise. If a
   check name must change, list the old and new names in the log so required-check
   rules can be updated.
4. Keep every external action SHA-pinned with a version comment, keep
   `persist-credentials: false`, and keep permissions least-privilege.
5. Validate each phase with at least:
   - `node --test scripts/ci/github-actions.test.mjs scripts/ci/workflow-policy.test.mjs scripts/ci/workflow-scope.test.mjs`
     (plus any other test file covering the touched workflow);
   - actionlint 1.7.12 with ShellCheck (`bash scripts/ci/install-workflow-tools.sh`,
     then `actionlint -ignore 'label "ubuntu-26\.04" is unknown\.'`) where available;
   - `zizmor --offline --min-severity medium .github` where available;
   - `npm run check --prefix scripts/quality` if any `scripts/**/*.mjs` changes;
   - `git diff --check`.
   Report only commands actually run; state skipped checks and why.
6. **After completing each phase, append an entry to the
   [Implementation log](#implementation-log) at the end of this file.** Each entry
   records: date, phase, files changed, what was done (and anything deliberately
   not done), validation commands with results, check-name changes, hosted
   evidence still required, and follow-ups. Do not rewrite earlier entries;
   append corrections as new entries.
7. Hosted confirmation (run timings, cache sizes) cannot be produced locally. Record
   the exact measurement to take after merge instead of claiming an improvement.
8. Update `.github/AUTOMATION.md` when user-visible workflow behavior, caching or
   check names change.

## Baseline measurements (29 Nov 2026)

| Metric | Value |
| --- | --- |
| Actions cache usage | **12.26 GB / 10 GB default**, 75 entries (eviction active) |
| Qodana cache entries | 5.4 GB in 10 entries; ~730 MB services + ~310 MB orchestrator saved per main push |
| PR-ref cache entries | 1.86 GB in 15 entries (setup-java / setup-go) |
| Jobs started by one PR push | 42; max queue wait 43 s; 12 jobs waited > 10 s |
| Snyk Security Scan (PR) | 298 s (Code 142 s + Open Source 96 s, serial) |
| CodeQL Analyze (java-kotlin) | 245 s, of which `Build Java modules` 167 s (pekko compile 55 s) |
| Qodana (services-java) | 221 s |
| Pages run | 16 jobs (12 `collect`, ~10 s each), ~1m44s wall, ~4 runs per push cycle |
| `merge_group` runs ever | 0 |

## Phase 1 — Cache pressure and correctness (low risk, highest return)

**1.1 Stop per-commit Qodana cache saves.** `qodana_code_quality.yml` primary key
ends in `${{ github.sha }}`, so every main push saves ~1 GB. Replace the SHA with a
UTC ISO-week bucket computed in a step (`date -u +%G-W%V`), keep the branch-free
restore prefix, and remove the workflow file itself from `hashFiles` so comment
edits do not discard a warm cache (`qodana-v2` remains the manual-bust prefix).
Strengthen the policy test: primary key must contain the bucket and must not
contain `github.sha` or the workflow filename.

**1.2 Fix Claude review cancellation.** Workflow-level concurrency in
`claude_review.yml` is keyed by PR number only with cancel always on, so any
`labeled` event (e.g. adding `codex-security`) cancels a running review and leaves
the `claude-review` label behind. Move concurrency into the `review` job (as
`codex-security.yml` does) so skipped runs never join the group. Add a policy
assertion.

**1.3 Remove expression interpolation in Renovate relay shell.** The `Relay versions
and verify generated output` step in `renovate_framework_sync.yml` interpolates
`${{ steps.*.outputs.changed }}` directly into `run:`. Pass the values through
`env` instead.

Exit criteria: tests/lint above pass; AUTOMATION.md describes weekly Qodana refresh.
Hosted follow-up: after one week of main pushes, Qodana entries ≤ 2 per scope and
total cache usage < 10 GB; a Java-only PR still restores the main Qodana cache.

## Phase 2 — Critical-path reduction

**2.1 Parallelize Snyk.** Split `snyk-security.yml` into `snyk-code` (checkout +
CLI only; no JDK/Python/Go/Node) and `snyk-open-source` (toolchains + Python
install + test + main-only monitor), each uploading its own SARIF category, plus a
final job named `Snyk Security Scan` that downloads/receives both outcomes and
applies the existing gate logic unchanged (warning-only findings, fail on
incomplete scans or failed monitor). Keep `SNYK_TOKEN` step-scoped. Move the gate
into a tested script if the logic must be shared via job outputs.
Expected: ~300 s → ~150 s wall time.

**2.2 Single reactor build for CodeQL Java.** Replace the 12 sequential
`mvn compile` calls with a generated temporary aggregator POM (in `$RUNNER_TEMP`,
modules from `scripts/coverage/java-modules.mjs --paths`) and one
`mvn -T 1C compile -DskipTests -B -q -Dcheckstyle.skip=true -P!quality` run.
Confirm the profile deactivation is harmless for service modules and that CodeQL
manual-build tracing extracts every module (compare extracted file counts / SARIF
`artifacts` against a baseline run). Optionally run Checkstyle as one reactor
`checkstyle:check -fae` invocation while keeping the per-module warnings JSON.
Expected: 167 s → ~80–100 s (lower bound is pekko's 55 s).

Exit criteria: same SARIF categories and report artifacts; `codeql-workflow.test.mjs`
updated. Hosted follow-up: record Snyk and CodeQL Java durations on one PR.

## Phase 3 — Job count and dead plumbing

**3.1 Consolidate Pages collection.** Replace the 12-job `collect` matrix with one
job (or one per scope) that loops the producer catalog, preserving per-producer
directories, `source.json` provenance, missing-artifact representation and the
trusted-main revision check. Keep artifacts as data. Update
`scripts/pages/*.test.mjs` contracts. Expected: 16 → ~5 jobs per Pages run.

**3.2 Remove no-op merge-group scoping from reusable workflows.**
`java_coverage.yml`, `go_coverage.yml`, `django_python_coverage.yml` and
`nextjs_dash_quality.yml` have no `push.paths`, so `workflow-scope` always returns
`run=true` while still forcing `fetch-depth: 0` under merge queues. Remove the scope
step, the conditional fetch depth and the `steps.scope.outputs.run` guards there
(keep `Dashboard Coverage`'s evidence check semantics). Ask the user whether a merge
queue is planned; if not, record that the remaining routing is dormant.

**3.3 Drop nested concurrency in reusable workflows.** The caller (`sonar.yml`)
already owns concurrency; nested groups can collide (e.g. `dashboard_only`
dispatch vs. main push). Keep concurrency only for direct `workflow_dispatch`
entry points if needed, keyed so it cannot collide with the caller.

**3.4 PR-ref cache saves.** Re-measure cache usage after Phase 1. If PR-ref entries
still cause eviction, make setup-java/setup-go caches restore-only on
`pull_request` (via the shared `cache` composite's `restore-only` and
`cache: ''` on the setup action), and align Go `cache-dependency-path` across
Go consumers so they share entries.

## Phase 4 — Abstraction and reuse

**4.1 Shared verified-archive installer.** The curl-retry → fallback API asset →
SHA-256 verify → extract → PATH block exists four times (CodeQL bundle,
golangci-lint, Qodana CLI, PMD). Extract a composite action (inputs: URL, fallback
command, sha256, archive member, optional cache key) reusing PMD's
cache-then-reverify pattern. Move golangci-lint and Qodana CLI version/digest pins
into lock files like `.github/pmd-lock.json` and teach Renovate/sync scripts to
refresh them. Keep bounded timeouts and `--proto '=https'`.

**4.2 Renovate route selection.** Replace the cascading `!contains(labels, …)`
conditions in `renovate_framework_sync.yml` with one step that selects a single
route by priority (preferably inside `renovate-framework-sync.mjs`, with tests),
then gate steps on `steps.route.outputs.name == '<route>'`.

**4.3 Defaults in setup-java.** Default `distribution: temurin` and
`java-version: '25'` in `.github/actions/setup-java`, mirroring setup-node/python;
remove the repeated literals from callers.

**4.4 Path-list anchors.** Deduplicate `pull_request`/`push` path lists in
`go_quality.yml`, `codeql.yml`, `pmd.yml` and `django_python_quality.yml` with YAML
anchors, defining the anchor on `push` so `workflow-scope.mjs`'s parser still reads
a literal list. First confirm actionlint 1.7.12 and zizmor accept anchors; skip if not.

## Phase 5 — Hygiene

- Remove helper unit tests from production scanner jobs where Workflow Quality or
  Sonar tooling coverage already runs them (`codeql-bundle.test` ×4 CodeQL legs,
  Qodana CLI lookup ×2, golangci-lint lookup ×2). Confirm each file is in an
  always-run workflow first.
- Drop `actions: read` ("only required for a private repository") from PMD,
  Semgrep, Snyk and Checkov; the repository is public. Re-add if it becomes private.
- Remove the unneeded checkout from `dependency-review.yml` (no local config file).
- Verify whether the Qodana scan job needs `fetch-depth: 0` (scope selection lives
  in `changes`); reduce to the default if the scan and cloud upload do not need history.

## Explicitly rejected

- Caching the CodeQL bundle: download takes ~2 s.
- Merging Java `copy-dependencies` into `verify`: ~2 s per leg.
- Sharding Java coverage legs: legs are ~35 s of mostly real work; revisit only if
  queue waits grow after Phase 3.

## Implementation log

<!-- Append one entry per completed phase. Newest last. Do not edit earlier entries. -->

### 2026-11-29 — Phase 1 complete (cache pressure and correctness)

**Files changed:** `.github/workflows/qodana_code_quality.yml`,
`.github/workflows/claude_review.yml`, `.github/workflows/renovate_framework_sync.yml`,
`scripts/ci/workflow-policy.test.mjs`, `.github/AUTOMATION.md`, this plan (new).

**Done:**
- 1.1 Added the `Select Qodana cache refresh bucket` step (`id: cache_bucket`, UTC
  `%G-W%V`, gated on `SCAN_ENABLED`). The primary key now ends in the week bucket
  instead of `github.sha`; `.github/workflows/qodana_code_quality.yml` was removed from
  both key hashes. The restore prefix (`additional-cache-key`) is still branch-free and
  unchanged apart from the hash inputs. The `qodana-v2` prefix was deliberately not
  bumped, but the hash change makes the first run per scope cold anyway. Policy test
  now rejects `github.sha` and the workflow filename in either key and requires the
  weekly suffix and bucket step.
- 1.2 Moved `claude_review.yml` concurrency from workflow level into the `review` job
  (`claude-review-pr-<number>`, cancel-in-progress unchanged). `release-label` has no
  concurrency. Policy test asserts no workflow-level `concurrency:` and the job group.
- 1.3 `Relay versions and verify generated output` now reads `PROPOSAL_CHANGED` and
  `PYTHON_LOCK_CHANGED` from `env`; no `${{ }}` remains inside that `run:` script.
- AUTOMATION.md documents the weekly Qodana refresh and links this plan.

**Not done / notes:** Existing per-SHA Qodana entries (~5.4 GB) were not deleted; they
age out under LRU eviction. Deleting them (`gh cache delete`) is optional and needs the
user's approval, since it affects shared repository state.

**Validation (all run locally on Windows):**
- `node --test scripts/ci/github-actions.test.mjs scripts/ci/workflow-policy.test.mjs scripts/ci/workflow-scope.test.mjs` — 41/41 pass.
- Full Workflow Quality test command (183 tests) — 180 pass, 0 fail, 3 skipped (existing
  Windows symlink ×2, `DOCS_SITE_DIR` rendered-site check).
- actionlint 1.7.12 + ShellCheck 0.11.0 (`rhysd/actionlint:1.7.12` Docker image) with the
  repository's `ubuntu-26.04` label filter — exit 0.
- zizmor 1.32.0 (hash-locked `workflow-lint.txt`, scratch venv) `--offline --min-severity medium .github` — no findings (100 ignored, 39 suppressed).
- `npm run check --prefix scripts/quality` — exit 0. `git diff --check` — clean.

**Check-name changes:** none.

**Hosted evidence still required:**
1. First main Qodana run after merge: confirm the saved key ends in `-<YYYY>-W<ww>` per scope.
2. A second main push in the same week: confirm the scan restores that exact key and does
   not save a new entry.
3. A Java-only PR: confirm it restores the main entry via the prefix.
4. After ~1 week: `gh api repos/{owner}/{repo}/actions/cache/usage` below 10 GB, and at most
   about 2 Qodana entries per scope.
5. Apply `codex-security` (or any other label) during a running Claude review: the review
   must keep running.

**Follow-ups:** Re-measure PR-ref cache usage before Phase 3.4. Phase 2 is next.

### 2026-11-30 — Phase 2 complete (critical-path reduction)

**Branch / PR:** `opt_ci`, PR #601 (Phase 1 already committed there as `76d2f952`).

**Files changed:** `.github/workflows/snyk-security.yml`, `.github/workflows/codeql.yml`,
`.github/workflows/workflow_quality.yml`, `scripts/ci/codeql-java-reactor.mjs` (new),
`scripts/ci/codeql-java-reactor.test.mjs` (new), `scripts/pages/codeql-workflow.test.mjs`,
`scripts/scanners/snyk-report.mjs`, `scripts/scanners/snyk-report.test.mjs`,
`scripts/scanners/snyk-scan.test.mjs`, `docs/SECURITY.template.md` (+ rendered
`docs/SECURITY.md`), `.github/AUTOMATION.md`.

**Done:**
- 2.1 Snyk now has three jobs: `code` ("Snyk Code": checkout, CLI, Node, code scan, SARIF
  `snyk-code`, artifact `snyk-results-code`; no JDK/Python/Go/pip), `open-source`
  ("Snyk Open Source": toolchains, Python install, test, main-only monitor, SARIF
  `snyk-open-source`, artifact `snyk-results-open-source`), and `snyk` ("Snyk Security
  Scan"): `needs: [code, open-source]`, `if: always() && !cancelled()`, `permissions: {}`,
  no checkout and no token. It runs the existing gate script unchanged, with the scan
  results and step outcomes passed in as job outputs. If a scan job fails before its scan
  step, its outputs are empty, so the gate blocks (fail-closed, as before). `SNYK_TOKEN`
  is still step-scoped. Report messages now name the artifact for each scan mode.
- 2.2 CodeQL Java compilation is now one `mvn -f "$reactor_pom" -T 1C compile -DskipTests
  -B -q -Dcheckstyle.skip=true '-P!quality'` call. `codeql-java-reactor.mjs` generates the
  aggregator in `$RUNNER_TEMP/codeql-java-reactor` from the existing coverage inventory.
  It writes only `pom.xml` and `.mvn/{jvm,maven}.config`, refuses linked targets, and
  merges each module's `.mvn/jvm.config` and `maven.config` in first-seen order (seven
  modules have JVM flags, two set `-Dquarkus.analytics.disabled=true`; a reactor reads
  only the aggregator's `.mvn`). CodeQL path filters and the Workflow Quality test list
  now include the new script. No module has a `<parent>` or root-relative paths, and
  coordinates are unique, so the reactor does not change how any module is modeled.

**Deliberately not done:** Checkstyle stays a per-module loop (~28 s on hosted runners).
Its `configLocation` values are relative paths resolved per module, and the loop
produces the per-module warnings JSON that the CodeQL Pages report consumes. Converting
it would add risk for little gain.

**Local evidence (Windows, Maven 3.10.2, JDK 25, warm `~/.m2`, clean temporary git worktree):**
- Current sequential loop from a fresh checkout: **235 s**. Reactor from a fresh checkout: **53 s**.
- Per-module `.class` counts were identical between the two builds for all 12 modules
  (including Micronaut/Quarkus annotation-processor output).
- This was a plain compile without CodeQL tracing; the hosted speedup and extraction are unverified.

**Validation (run locally):**
- Workflow Quality test command (now 189 tests): 186 pass, 0 fail, 3 skipped (the same
  existing Windows symlink ×2 and `DOCS_SITE_DIR` cases).
- Sonar tooling-coverage JS globs plus the CodeQL/Pages tests: 405/406 pass, 1 skipped, 0 fail.
- Snyk scan/report tests 39/39, including the Bash gate regression over all result/outcome cases.
- actionlint 1.7.12 + ShellCheck 0.11.0 (Docker): exit 0. zizmor 1.32.0 offline medium:
  no findings (ignored/suppressed counts +2 each from the duplicated scanner-job permission comments).
- `npm run check --prefix scripts/quality`: exit 0; `npm test --prefix scripts/quality`: 8/8.
- `node scripts/readmes/render-readmes.mjs` rendered only `docs/SECURITY.md`; `git diff --check` clean.

**Check-name changes:** added `Snyk Code` and `Snyk Open Source`. `Snyk Security Scan` is
kept (now the gate job) and is the only Snyk check that should be required.
Artifact `snyk-results` is replaced by `snyk-results-code` and `snyk-results-open-source`
(nothing in Pages or scripts downloads it).

**Hosted evidence still required (on PR #601):**
1. Snyk wall time (expected ~150 s, previously 298 s); both SARIF categories still appear
   in Code Scanning; the gate summary table is populated from job outputs.
2. A token-less run (e.g. a fork or Dependabot PR): all three jobs succeed and the gate
   reports "skipped".
3. CodeQL `Analyze (java-kotlin)`: `Build Java modules` duration (previously 167 s) and
   total job time (previously 245 s); the Java SARIF and database cover every module.
   Compare the extracted Java file count, or SARIF `artifacts`, with run 46303619531.
4. CodeQL's `codeql-build-warnings.json` still lists 11 checked modules.

**Follow-ups:** Phase 3 next (Pages collection, scope plumbing, nested concurrency, PR-ref cache re-measure).

### 2026-11-30 — Phase 2 correction: Sonar path-traversal findings on the reactor script

**Trigger:** SonarQube Cloud on PR #602 failed with three "Path Traversal via faulty
LLM-supplied CLI arguments" findings at `scripts/ci/codeql-java-reactor.mjs` lines 59, 70
and 73 (the `writeFileSync` sinks). The flow was `process.argv[2]` → `aggregatorDir` → writes.

**Fix (construct removed, no suppression):** the script no longer accepts a path. It always
writes to the fixed directory `<repository root>/.codeql-java-reactor/`. That root is derived
from `import.meta.url`, and the file names are literals (`pom.xml`, `.mvn/jvm.config`,
`.mvn/maven.config`). The CLI rejects any argument (`takes no arguments`, exit 1).
`writeReactor({ root, moduleDirs })` keeps an options object so tests can use a private
fixture root, and linked outputs are still refused. The CodeQL step now calls
`node scripts/ci/codeql-java-reactor.mjs` with no arguments. `/.codeql-java-reactor/` was
added to `.gitignore`. Module paths in the aggregator are now `../<module_dir>`.
No `NOSONAR` was added.

**Files changed:** `scripts/ci/codeql-java-reactor.mjs`, `scripts/ci/codeql-java-reactor.test.mjs`,
`scripts/pages/codeql-workflow.test.mjs`, `.github/workflows/codeql.yml`, `.gitignore`,
`.github/AUTOMATION.md`.

**Validation (local):** reactor + CodeQL workflow tests 14/14, including the Windows junction
case and a new CLI-argument rejection test. A real `mvn -T 1C` reactor compile from the new
fixed location: exit 0 (the generated folder was removed afterwards and is git-ignored).
Workflow Quality command: 187 pass / 0 fail / 3 skipped (the same existing cases).
Tooling JS suites: 406 pass / 0 fail / 1 skipped. `npm run check --prefix scripts/quality`
exit 0. actionlint 1.7.12 exit 0. zizmor: no findings. `git diff --check` clean.

**Hosted evidence still required:** a fresh SonarQube Cloud PR analysis must show the three
issues closed. Passing local tests do not clear the Sonar alerts. All earlier Phase 2 hosted
checks still apply.

### 2026-11-30 — Phase 2 hosted verification (PR #602, head `b7e5efce`)

All checks passed, including SonarCloud Code Analysis. The three path-traversal issues
are closed by the fixed-output refactor.
- **Snyk** (run 46317914049): Code 37 s and Open Source 118 s in parallel, gate 3 s. Wall
  time is about 121 s, down from 298 s. Both SARIF categories still upload.
- **CodeQL Java** (run 46317913993): job 247 s (was 245 s). `Build Java modules` 158 s (was
  167 s). The reactor compile took **119 s versus about 138 s** for the old 12 per-module
  compiles, a ~19 s saving rather than the 60–90 s the plan predicted. Cause: the
  hosted runner reports `CODEQL_EXTRACTOR_JAVA_THREADS: 4` on 4 CPUs, so each module's
  extraction already saturated the runner. Parallel modules mostly contend for the same
  cores, and the saving is per-invocation Maven/JVM startup. The local 4.4× speedup was
  measured without CodeQL tracing and does not transfer. Change kept: it is faster and simpler.
- **Extraction equivalence:** Java SARIF from run 46303619531 (before) and 46317913993
  (after) lists the same 168 artifact URIs (diff empty), 6,835 Java lines of code, and the
  same per-module file counts for all 12 modules. `codeql-build-warnings.json` reports
  `modulesChecked: 11`, `modulesFailed: 0`.
- **Phase 1 follow-up:** main now saves Qodana caches as `…-2026-W48` for both scopes.
  Cache usage is 10.7 GB (68 entries) because ~4.8 GB of pre-change per-SHA Qodana entries
  remain until LRU or 7-day-idle eviction.

### 2026-11-30 — Phase 3 complete (job count and dead plumbing)

**Decision input:** the user does not plan to use GitHub's merge queue (zero `merge_group`
runs in history), so 3.2 was widened from the four reusable workflows to every workflow.

**Files changed:** `.github/workflows/{java_coverage,go_coverage,django_python_coverage,nextjs_dash_quality,go_quality,django_python_quality,pmd,pages,workflow_quality}.yml`;
deleted `.github/actions/workflow-scope/action.yml`, `scripts/ci/workflow-scope.mjs`,
`scripts/ci/workflow-scope.test.mjs`; changed `scripts/pages/github-reports.mjs`,
`scripts/pages/assemble-reports.test.mjs`, `scripts/ci/workflow-policy.test.mjs`,
`scripts/ci/github-actions.test.mjs`, `scripts/README.md`, `.github/AUTOMATION.md`.

**Done:**
- 3.1 **Pages collection: 12 → 6 jobs (Pages run 16 → 10 jobs).** The matrix is now
  per producer only (`Collect <id>`). Each job stages live and then stage. Each scope has
  its own `source_<scope>` lookup, `download[_second]_<scope>` steps, `.collected-<scope>/`
  directory, `finish` record and `collection-<scope>-<id>` artifact, so the assembler is
  unchanged. `github-reports.mjs` gained `collectionDirectory(scope)`, which returns only
  the literals `.collected-live` or `.collected-stage` after validation, and `finishReport`,
  which requires `REPORT_SCOPE` and rejects a `source.json` from the other scope. Job
  timeout went from 10 to 15 minutes because each job now runs two lookups, each bounded
  at 240 s. `max-parallel: 5` is kept. The trusted-main checkout, revision check,
  NOSONAR-reviewed checkout lines, pinned digest-verifying download action and
  artifact-as-data handling are all unchanged.
  - **Plan amendment:** the plan's "~5 jobs" target was rejected. One download step can't
    loop over producers in YAML, so going further would mean replacing the pinned
    `download-artifact` action with a custom downloader inside a privileged `workflow_run`
    workflow. That is not worth a few runner slots.
- 3.2 **Merge-queue scope routing removed everywhere.** The `Select merge group scope`
  steps (8, across 7 workflows), the merge-group `fetch-depth` expressions, 91
  `steps.scope.outputs.run` references (rewritten conditions keep their original logic;
  conditions starting with `!` keep parentheses for YAML), scope-only trigger paths, the
  dashboard `scope` output and its `Dashboard Coverage` guard (that evidence check now
  always runs, which is stricter) are all gone, along with the action, script and its test.
  `scripts/ci/changed-paths.mjs` is kept because `qodana-scopes.mjs` uses it. The
  `merge_group:` triggers were deliberately kept: they are inert, the existing policy test
  still requires them, and enabling a queue later would run complete checks.
  Non-scope tests from the deleted file were moved into `workflow-policy.test.mjs` (Java
  quality-profile ownership, PMD cache re-verification, Renovate/Dependabot split). A new
  guard test fails if scope routing comes back.
- 3.3 **Nested concurrency removed** from the four reusable workflows. The coverage-gate
  test now asserts that they have none and that `sonar.yml` owns the group with PR cancellation.
- 3.4 **Deferred** (as planned): cache usage is still inflated by the pre-Phase-1 Qodana
  entries (see the verification above). Re-measure on or after 2026-12-07, when those
  entries have aged out, before considering restore-only PR caches.

**Validation (local):**
- Workflow Quality command (188 tests): 185 pass, 0 fail, 3 skipped (the same existing cases).
- Tooling JS suites (422): 421 pass, 0 fail, 1 skipped. Pages and policy tests 51/51, including
  the new scope-directory test (invalid scope, cross-scope rejection, no legacy `.collected`).
- actionlint 1.7.12 + ShellCheck: exit 0. zizmor medium: no findings. A low-severity diff
  against HEAD shows only informational `self-repository` changes (−8 from removed scope
  steps, +3 in Pages from the per-scope steps); there is nothing above Low before or after.
- `npm run check --prefix scripts/quality` exit 0; `npm test --prefix scripts/quality` 8/8;
  `git diff --check` clean.

**Check-name changes:** `Collect live / <id>` and `Collect stage / <id>` are replaced by
`Collect <id>` (Pages only; not expected to be required). No other check names changed.

**Hosted evidence still required:**
1. The first Pages run after merge: 10 jobs, 12 `collection-*` artifacts, both
   `/quality/` and `/stage/quality/` indexes populated with the same availability,
   run IDs and SHAs as the previous deployment for unchanged producers.
2. PR runs of the edited workflows: every step that previously ran still runs (the
   guards were always true without a merge queue), and checkouts are single-commit.
3. Cache usage after 2026-12-07 for 3.4.

**Follow-ups:** Phase 4 (shared verified-archive installer, Renovate route selection,
setup-java defaults, path-list anchors).

### 2026-12-01 — Phase 3 hosted verification (main merge `2460d4d5`, PR #602)

- `origin/main` matches the Phase 3 commit `b5ee5ee1` byte for byte under `.github/` and `scripts/`.
- **Pages** push run 46736302494: **10 jobs** (was 16), all successful, 1m51s wall time.
  It produced 12 `collection-*` artifacts. Every `source.json` is `resolved`, every
  download (including both Go reports) is `success`, each recorded scope matches its
  artifact name, and live and stage resolved independent producer runs. The five
  `workflow_run` Pages runs marked `cancelled` started 0 jobs: they were pending runs
  replaced by `concurrency: pages`, as designed.
- **Scope removal:** the Go Quality (both legs), Django Python Quality (both jobs) and PMD
  push runs succeeded with **no skipped steps**, using `fetch-depth: 1` checkouts.
- **Unrelated failure on the same push:** the Semgrep findings gate (run 46736302345)
  failed on a newly published `cross-spawn` advisory (OS command injection via Windows
  batch files) affecting `scripts/quality/package-lock.json` (`cross-spawn@7.0.6`, from
  the ESLint tooling). The scan itself succeeded; the gate behaved as designed. Dependabot
  PR #607 bumps it to 7.1.2, and on that PR both Semgrep and Workflow policy (script
  quality gate) pass. Merge #607 to restore a green main.
- CodeQL and SonarQube Cloud runs on the merge were still in progress when this was recorded.
- 3.4 is still deferred until 2026-12-07.

### 2026-12-01 — Phase 4 complete (abstraction and reuse)

**Branch:** `opt_ci`, fast-forwarded to `main` at `b422018e` (includes the #607 `cross-spawn`
fix and the #604 Checkov bump) before starting.

**Files added:** `.github/actions/download-verified/{action.yml,download.sh}`,
`.github/golangci-lint-lock.json`, `scripts/ci/release-lock.mjs`,
`scripts/ci/release-lock.test.mjs`, `scripts/ci/download-verified.test.mjs`.
**Files changed:** workflows `codeql`, `go_quality`, `qodana_code_quality`, `pmd`,
`java_coverage`, `snyk-security`, `sonar`, `renovate_framework_sync`, `workflow_quality`;
`.github/actions/setup-java/action.yml`; `scripts/ci/github-release-asset.mjs` (exports
`releaseTools`); `scripts/scanners/qodana-scopes.mjs`;
`scripts/versions/{renovate-framework-sync,sync-java-runtime-versions}.mjs`; tests in
`scripts/ci`, `scripts/pages`, `scripts/scanners`, `scripts/versions`; `.github/AUTOMATION.md`.

**Done:**
- 4.1 **Shared verified downloader.** `download-verified` replaces the four inline
  curl/fallback/sha256 blocks (CodeQL bundle, golangci-lint, Qodana CLI, PMD). Its inputs
  are passed only via `env` to `download.sh`. The script accepts HTTPS-only primary and
  fallback URLs, a lowercase 64-hex digest, and `max-time` 10–600 with no leading zeros
  (bash would read them as octal). The destination must be under `RUNNER_TEMP`, contain
  no `..`, and not be a symlink. Curl runs with `--proto/--proto-redir =https`, bounded
  retries, and partial bytes are discarded before the single fallback. SHA-256 is verified
  on every run; with `cache-key`, cached bytes are re-verified and a mismatch fails with no
  download (PMD's previous contract, now tested once in `download-verified.test.mjs`).
  Per-source budgets are kept: golangci-lint and PMD 60 s, CodeQL and Qodana 120 s.
  All four fallbacks are now static. golangci-lint gained a lock with the same schema as
  Qodana's; its asset ID 647132535 and digest were checked against GitHub's published
  release metadata, and Qodana's lock matched too. `release-lock.mjs` (literal lock paths
  only) validates each lock against the reviewed `releaseTools` profile and derives both
  URLs, so installation no longer does live metadata lookups. The inline version/SHA env
  values in Go Quality and Qodana are gone; the lock is the single pin. The asset-lookup
  CLIs remain as maintainer tools, and their tests moved from scanner jobs into Workflow
  Quality. A new policy test fails if any workflow contains `curl` or `sha256sum`.
  - **Deferred:** Renovate automation for the golangci-lint and Qodana CLI locks. They were
    never Renovate-managed (inline before, lock now), and adding it needs a new route in
    the privileged sync workflow. AUTOMATION.md documents the manual upgrade procedure.
- 4.2 **Renovate route selection.** `selectSyncRoute(labels)` / `route` CLI mode returns one
  literal route by priority (`syncRoutes`); the eight label-chain conditions became
  `steps.route.outputs.name == '<route>'`. A truth-table test checks all 128 label
  combinations against the former workflow expressions, transcribed literally, and
  another asserts the job-level trigger labels equal `syncRoutes`.
- 4.3 **setup-java defaults.** `distribution: temurin` and `java-version: '25'` are now
  composite defaults. The five callers dropped both inputs, "Set up JDK 25" became
  "Set up JDK", and the CodeQL comment no longer embeds the version. The generator now
  maintains the composite default (CRLF-safe rule) instead of four workflow files.
  - **Latent bug fixed:** `sonar.yml` pinned `java-version: '25'` but was not in the
    generator's list, so a JDK bump would have left Sonar's scanner on the old JDK.
  - The Renovate publication allowlist (`generatedFrameworkPaths`) no longer contains
    those four workflow files. Java runtime keys remain manual-only (existing test).
- 4.4 **YAML anchors rejected (per the plan's condition).** actionlint 1.7.12 accepts
  anchors, but zizmor 1.32.0 warns on them and documents its anchor support as beta, with
  "misalignment between the deserialized object model … and the source representation".
  Instead, a policy test requires identical (set-equal) `pull_request`/`push` path lists
  and forbids anchors. A mutation check (dropping one PMD push path) makes it fail.

**Validation (local):**
- Workflow Quality command (227 tests): 224 pass, 0 fail, 3 skipped (the same existing cases).
- All JS tooling suites (`scripts/{ci,coverage,quality,readmes,scanners,versions}`, `scripts/pages`,
  459 tests): 457 pass, 0 fail, 2 skipped. Python tooling unittest suites: OK.
- `download-verified.test.mjs` runs the real script in Bash with curl replaced by a logging
  function, so each case asserts exactly which URLs were requested. The symlinked-output
  case is skipped silently where links can't be created (this Windows account); Linux CI runs it.
- actionlint 1.7.12: exit 0. ShellCheck 0.11.0 on all three standalone scripts (now
  including `download.sh`): exit 0. zizmor medium: no findings.
- `npm run check --prefix scripts/quality` exit 0; `npm test --prefix scripts/quality` 8/8.
- `sync-framework-versions.mjs --check` and `sync-java-runtime-versions.mjs --check`: 0 updates.
  README render: no drift. `git diff --check` clean.

**Check-name changes:** none. Step names changed ("Set up JDK", new Download/Read pin steps).

**Hosted evidence still required:**
1. PR runs of CodeQL, Go Quality, Qodana and PMD: each Download step logs a primary download
   and a passing `sha256sum` line. PMD shows a cache hit with "Using the cached archive".
2. Sonar, Java Coverage, Snyk Open Source, CodeQL Java and PMD set up Temurin 25 via the default.
3. The next Renovate relay PR logs `name=<route>` and runs only that route's steps.
4. 3.4 cache re-measure on or after 2026-12-07.

**Follow-ups:** Phase 5 (hygiene). Optional later: Renovate route for the golangci-lint
and Qodana CLI locks.

### 2026-12-01 — Phase 4 review (PR #609, head `c0c9bbea`) and corrections

**Hosted evidence:** 54 checks succeeded, 3 skipped. CodeQL, Go Quality, Qodana and PMD each
logged `<archive>: OK` from the shared verifier with no fallback warning. PMD restored its
existing cache entry ("Using the cached archive; verifying it before use"), confirming the
cache key was preserved. Sonar, PMD and Snyk Open Source set up Temurin 25.0.5 via the
`setup-java` default. Renovate route selection is still unexercised (it needs a relay PR).

**Findings and fixes (all verified as valid before changing anything):**
1. **Sonar ×6 — "Call the test context's `skip()` before returning early"** in
   `download-verified.test.mjs`. The early `return` after a helper that called `t.skip()`
   internally looked like a silent pass. Fix: Bash availability is detected once and passed as
   `test(name, { skip }, fn)`, so there are no early returns; the link tests call `t.skip()`
   themselves before returning (the helper only reports whether a link could be created).
2. **CodeRabbit — per-source time budget not enforced.** `--retry-max-time` only stops new
   retries, so a 60 s source could take ~110 s. (The pre-Phase-4 inline scripts had the same
   gap.) Fix: each source runs under `timeout --kill-after=5 "$MAX_TIME" curl …`. Expiry exits
   124 and uses the existing fallback. The fake curl in tests is now a PATH executable, since
   `timeout` can't call shell functions. A new test hangs the primary: it is killed at about
   10 s (11.3 s observed) and the fallback succeeds.
3. **CodeRabbit — writes through a symlinked parent directory.** The old check covered only the
   path string and the final component. Fix: before `mkdir -p` or any read or write, every
   component between `RUNNER_TEMP` and the file must not be a symlink, must be a directory if
   it exists, and must not be empty or `.`. Trailing slashes and existing non-files are
   rejected. After `mkdir -p`, the resolved parent must stay under the resolved `RUNNER_TEMP`.
   New tests cover existing and dangling linked parents, asserting nothing is written through
   the link and no link target is created. A mutation check that disabled the component link
   check made that test fail; the restored script was hash-identical to the original. During
   the mutation check, Windows briefly locked the rewritten `.sh` (reads denied, ACLs
   unchanged, no leftover processes); it cleared on its own and was unrelated to the code.
4. **CodeRabbit — path-list comparison ignored order.** GitHub evaluates path filters in order,
   so later negations matter. Fix: the guard compares in order. CodeQL's `push` list was
   reordered to match `pull_request`; it differed only in where `utils/orchestrator/**` sat,
   and no workflow uses negations, so behavior is unchanged. With the old order stashed, the
   guard fails.

AUTOMATION.md describes the stronger destination checks and the elapsed deadline.

**Validation (local):** Workflow Quality command 226/229 pass (3 existing skips, 0 fail).
All JS tooling suites 459/461 pass (2 existing skips, 0 fail). `download-verified.test.mjs`
9/9 with no skips: directory junctions work on this Windows account, so both link tests ran.
ShellCheck, actionlint and the script quality gate pass; zizmor medium has no findings;
`git diff --check` is clean.

**Still required on GitHub:** a fresh SonarQube Cloud PR analysis must show the 6 issues closed
(local tests don't clear Sonar alerts). The three CodeRabbit threads can be answered with these
fixes once pushed.

### 2026-12-01 — Follow-up of unreviewed CodeRabbit comments on PR #602 (Phase 2/3)

PR #602 merged with three top-level review comments unaddressed. Each was checked against
the current code (`main` + `opt_ci` at `b9796c9e`):

1. **Snyk Code path traversal in `codeql-java-reactor.mjs` (alert #501): already resolved.**
   It was raised against `8a5d235c`, when the output directory still came from
   `process.argv`. The Phase 2 correction (`b7e5efce`) removed that input, and the alert's
   latest instance is `fixed`. No open code-scanning alerts remain in any file from these phases.
2. **Snyk gate ignored scan-job results (Major): valid, a Phase 2 regression, fixed.** The gate
   read only the scan steps' `result`/`outcome`. A failure after the scan step (for example a
   Code Scanning SARIF upload, which has no `continue-on-error`) failed the scan job while
   `Snyk Security Scan` passed. Before the split, that failure failed the single job. The gate
   now receives `CODE_JOB_RESULT` / `OPEN_SOURCE_JOB_RESULT` from `needs.<job>.result` and
   blocks unless both are `success`. This runs after the unchanged no-token branch and after
   the summary table, with a summary line naming both job results. The Bash gate regression
   test gained 16 cases (each job × `failure`/`cancelled`/`skipped`/missing × clean/findings),
   all blocking, plus wiring assertions.
3. **Dangling links accepted by the reactor writer (Minor): valid, fixed.** `refuseLink()` used
   `existsSync`, which follows links, so a dangling link skipped the check and the later write
   created its target. It now uses `lstatSync(target, { throwIfNoEntry: false })`: missing
   outputs are allowed, live and dangling links are refused. New tests cover a dangling
   directory junction (runs on Windows) and a dangling `pom.xml` file link (skipped here, since
   file symlinks need privileges; Linux CI runs it). A mutation check restoring the
   `existsSync` version made the dangling-directory test fail; the restored file is hash-identical.

**Validation (local):** Workflow Quality command 227/231 pass (4 skipped: the 3 existing cases
plus the new file-link case; 0 fail). All JS tooling suites 460/463 pass (3 skipped, 0 fail).
Snyk tests 39/39, reactor tests 7/8 (1 platform skip). actionlint passes; zizmor medium has no
findings; the script quality gate passes; `git diff --check` is clean.

**Hosted evidence still required:** a Snyk run on this branch shows the gate's job-result
check passing with both jobs `success`. Fresh Snyk/Sonar PR analyses show no new alerts on
the reactor script.

### 2026-12-02 — Phase 5 complete (hygiene) and Renovate release-tool relay

**Base:** `opt_ci` at `5074fa10`, the PR #609 head. #609 was still open, with SonarQube Cloud
reporting **0 new issues**, so its six skip-pattern issues are closed. These changes are
uncommitted on top of it.

**Phase 5 done:**
- **Helper tests in producer jobs.** `codeql-bundle.test` no longer runs in all 4 CodeQL language
  legs, `codeql-workflow.test` no longer runs in the CodeQL report job, and
  `generate-nextjs-quality-report.test` no longer runs in the dashboard job. Workflow Quality
  runs all three on every PR: `codeql-bundle.test` was added to its list, and the other two
  were already covered by `scripts/pages/*.test.mjs`. The now-meaningless
  `scripts/pages/codeql-workflow.test.mjs` trigger path was removed from both CodeQL lists.
  `direct-sse-smoke.test` stays in Java Coverage: it is the orchestrator module's own test,
  not a CI helper. The CodeQL contract test now asserts no in-job `node --test` and
  Workflow Quality ownership.
- **`actions: read`.** Removed from PMD, Semgrep, Snyk Code, Snyk Open Source and Checkov
  (5 grants). Their own comments said it was needed only for private repositories by
  upload-sarif. Kept where it is used: Pages `collect` (reads other runs' artifacts) and CodeQL
  analysis. Claude review's value is an action input, not a grant. A new policy test allows
  the grant only in `pages.yml` and `codeql.yml`.
- **Dependency Review checkout removed.** The action compares base and head through the
  dependency-graph API (`contents: read` kept); a guard test fails if a checkout or a local
  `config-file` appears.
- **Qodana scan job is single-commit.** The evidence: run 46750932898's scan output shows no
  git use beyond checkout, no Qodana Cloud link, no contributor counting and no baseline or diff
  (`pr-mode: false`, no `--diff-start`). The Django Qodana job has always scanned
  single-commit. The `changes` job keeps `fetch-depth: 0`. Tests assert both, and that
  enabling `pr-mode: true` or `--diff-start` requires restoring history.

**Renovate release-tool relay (the deferred Phase 4 follow-up):**
- **Why a separate pin file:** `selectGeneratedUpdates` refuses to overwrite any file the PR
  changed. If Renovate edited a lock directly, the relay could never publish the regenerated
  lock, and weakening that safeguard in privileged code was ruled out. As with PMD (version in
  the POM, digest in `pmd-lock.json`), the versions now live in `.github/release-tools.json`.
- **Renovate:** two regex managers (`github-releases`, tag pattern `^v(X.Y.Z)$`) match only the
  pin file. A package rule adds label `release-tool-version`, rebases when behind, and adds
  a PR note.
- **Relay:** `syncRoutes` gains `release-tool-version` → `release-tools`, after `pmd-version`
  and before `python-lock`. `prepareReleaseTools` runs on the trusted base. It allows only the
  pin file plus the two generated locks to differ, parses both pin versions strictly (exactly
  the reviewed tools and patterns), and for each changed tool calls the new
  `resolveReleaseLock`: an anonymous, redirect-free GET of that tag's release. The lock takes
  the validated asset ID and the GitHub-published `sha256:` digest; asset URLs are ignored,
  and missing or invalid digests fail. `formatReleaseLock` writes canonical JSON that is
  byte-identical to the checked-in locks, so repeat runs are no-ops. Publication goes through
  the unchanged scoped-token path; no workflow files are written. The workflow has a new
  route step, `release_tools`, and the commit condition includes it.
- **Consistency:** `release-lock.mjs` now also requires each lock to match its pin, so Go
  Quality and Qodana fail on a stale lock. The pin file is in both workflows' triggers and in
  Qodana's scope inputs. `github-release-asset.mjs` was refactored (shared `fetchRelease`);
  `resolveReleaseAsset` behavior and tests are unchanged.
- **Tests:** pin parsing and rejection; canonical lock round-trip; stale-lock rejection; the
  route truth table extended (historical equivalence still holds for every combination
  without the new label, and its priority is pinned); Renovate config shape, including that
  locks are never matched; the relay end to end (exactly one anonymous lookup, attacker
  asset URL ignored, one blob/tree/commit/ref write, no workflow paths, repeat run writes
  nothing); rejection before lookup (workflow, script and installer edits, symlink mode,
  traversal and pre-release versions, extra keys, invalid JSON); no lookup for an unchanged
  pin file; refusal to overwrite a PR-edited lock; and fail-closed on 4 invalid-digest
  shapes. Two existing PMD and Docker-CLI tests now assert the exact new commit-condition
  tail. The framework-sync end-to-end fixture copies the two newly imported modules.

**Validation (local):** Workflow Quality command 249/253 pass (4 platform skips, 0 fail).
All JS tooling suites 468/471 pass (3 platform skips, 0 fail). Renovate relay suite 67/67.
Python tooling OK. actionlint, ShellCheck and the script quality gate pass; zizmor medium has
no findings; `sync-framework-versions --check` reports 0 updates; README render shows no
drift; `git diff --check` is clean.
- **Not run:** Renovate's official config validator (`renovate-config-validator`). Installing
  and running the `renovate` package locally was denied by this session's permission
  policy. Validate it before merging (see below), or confirm the Renovate app reports no
  config errors on its next run.

**Hosted evidence still required:**
1. PMD, Semgrep, Snyk ×2 and Checkov still upload SARIF without `actions: read` (Code Scanning
   shows fresh analyses for each category).
2. Dependency Review passes without a checkout; the Qodana scan succeeds from a single-commit
   checkout.
3. The next Renovate run opens a `release-tool-version` PR that changes only
   `.github/release-tools.json`. The relay commits regenerated locks, and Go Quality and Qodana
   download the new versions with passing digests.

### 2026-12-02 — Renovate config validation (run by the user)

`npx --yes --package renovate -- renovate-config-validator renovate.json` reported "Config validated
successfully against 1 file(s)". Two caveats:
- RE2's native module failed to load on this Windows npx install (`re2.node` missing), so the
  validator fell back to JavaScript `RegExp`. The new managers use only character classes, `\s*`
  and named groups, and the existing production managers already use the same
  `(?<currentValue>…)` syntax under Renovate's RE2, so no engine-specific risk applies.
- Passing a path validated the file "as global config". Recommended follow-up: run the validator
  with no arguments from the repository root so `renovate.json` is checked as repository config,
  or confirm the Renovate app's Dependency Dashboard shows no config errors after merge.

### 2026-12-02 — PR #609 review follow-up (head `50d8948d`)

**Completeness check:** Phases 1–5 and the Renovate release-tool relay are done and logged.
Still open by design: 3.4 (re-measure on or after 2026-12-07) and the hosted evidence listed in
earlier entries. SonarQube Cloud reports 0 new issues; all checks pass. Four review threads were
still unresolved. One is outdated and was already fixed in the Phase 4 corrections (the
symlinked-parent destination check). Each of the other findings was confirmed against the code
before any change:

1. **Release-tool tests depended on the live pin (CodeRabbit ×2, Claude P2): valid, fixed.**
   The relay fixture read `.github/release-tools.json` and the locks from the repository, and
   proposed a hard-coded `2.16.0`. `release-lock.test.mjs` expected the literal `2.15.0`/`2.16.0`
   message. The first real golangci-lint 2.16.0 update would have turned Workflow policy red.
   The fixture now seeds fixed synthetic pins and locks (`releaseToolFixtureBase`, serialized by
   `formatReleaseLock`). A separate test keeps the canonical-JSON check on the real pin file. The
   stale-lock test derives a newer patch version from the live lock and matches the message
   built from the lock's own values.
2. **Relay accepted an edit to a lock whose pin did not change (CodeRabbit Minor; Claude
   "suggested hardening"): valid, fixed.** `prepareReleaseTools` now requires every lock whose
   tool's pin is unchanged to have the base blob SHA. This runs before the no-change early
   return and before any upstream lookup. New cases: a lock-only edit, and an edit to the Qodana
   lock beside a golangci-lint bump. Both are rejected with zero lookups and no output.
3. **Cache restore wrote to `output` before path validation (Claude, not posted inline):
   valid, fixed.** `download.sh --validate-only` runs every input and destination check and
   exits before `mkdir -p`. Any other argument fails. With `cache-key`, the action runs it as
   `Validate cache destination` before `Restore cached archive`. The main step still runs the
   full checks after the restore. Tests: the linked-parent cases run in both modes; the
   preflight writes nothing and creates no directories; an out-of-tree path, a bad digest and an
   unknown argument are rejected; the action-shape test asserts step order, the `if` and that the
   script contains no expressions.

AUTOMATION.md documents the preflight and the unchanged-pin lock rule.

**Mutation checks (files restored afterwards; `git diff` showed no pin or lock changes):**
- Simulated a real bump (pin and lock both set to golangci-lint 2.16.0): release-lock and relay
  suites 73/73 pass. Before this fix, that bump would have failed them.
- Disabling the new lock guard: the relay rejection test fails.
- Letting `--validate-only` fall through to the download: the preflight test fails.

**Validation (local, Windows):**
- Workflow Quality command: 250/254 pass, 0 fail, 4 skipped (the same platform cases).
- `scripts/versions/*.test.mjs`: 154/154. Release-lock + relay: 73/73. `download-verified.test.mjs`: 10/10, no skips.
- ShellCheck (`rhysd/actionlint:1.7.12` image) on `download.sh`: exit 0. actionlint 1.7.12 with the
  label filter: exit 0. zizmor 1.32.0 from the hash-locked `workflow-lint.txt`, `--offline --min-severity medium`: no findings.
- `npm run check --prefix scripts/quality`: exit 0. `git diff --check`: clean.

**Check-name changes:** none. `download-verified` gains the step `Validate cache destination`;
only PMD sets `cache-key`.

**Hosted evidence still required:** PMD logs `Validate cache destination` before the cache
restore and still shows "Using the cached archive". The open threads can be answered and resolved
once this is pushed.

### 2026-12-02 — Copilot review on `cdb1bb87`

**Finding (P2): valid, fixed.** `qodana-cli-asset.test.mjs` paired the live Qodana lock with a
request for the hard-coded version `2026.2.4` and a dummy checksum. Once the lock reaches 2026.2.4,
the resolver takes the lock path and rejects the dummy checksum before the mocked lookup, so a
routine Renovate update would fail Workflow policy. This has the same root cause as the
golangci-lint fixtures fixed in `cdb1bb87`. The bump test now uses a fixed synthetic base lock
(2026.2.3). The other tests in the file use the live lock consistently and are unaffected. A
search of every test that reads a lock or pin file found no other such coupling.

**Validation (local):** with the pin and lock temporarily set to Qodana 2026.2.4, the new test
passes and the previous version fails; files restored. Qodana asset, release-lock and relay suites
82/82. Workflow Quality command 250/254 (the same 4 platform skips, 0 fail). Script quality gate
exit 0.
