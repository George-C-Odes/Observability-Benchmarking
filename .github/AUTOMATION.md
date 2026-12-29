# GitHub automation

Keep this guide named `AUTOMATION.md`: GitHub gives `.github/README.md` precedence
over the repository's root `README.md` on its landing page.

## Responsibilities and execution

Workflows own triggers, job dependencies, permissions and deployment. Composite
actions own tool setup, locked installation, caching and uploads. Tested scripts
own report selection, diagnostics capture and quality policy. Keep those boundaries
explicit rather than introducing a universal workflow with conditional behavior.

- **Workflow Quality** runs on every PR and merge queue: actionlint 1.7.12,
  ShellCheck 0.11.0, hash-locked zizmor 1.32.0, workflow contracts and Pages/API
  boundary tests. Its `Workflow policy` check can be required without path skips.
- **Framework Version Consistency** checks generated versions and coverage policy.
- **SonarQube Cloud** coordinates reusable Java, Go, Django and dashboard jobs on
  every PR, main push, merge group and weekly/manual run. Each module tests once,
  retains its hard gate and Codecov upload, and publishes revision-stamped Sonar
  inputs. One dependent scan imports all coverage plus Java bytecode/libraries.
  No coverage from an older run is reused. Merge groups run coverage gates only;
  forks and Dependabot run tests without the secret-backed scan. `SONAR_TOKEN`
  is exposed only to the scanner step. Disable Sonar Automatic Analysis before
  enabling this workflow; CI waits for the Sonar quality gate.
- **Go Coverage / Django Python Coverage** own the only race-enabled Go and Django
  test executions per variant, including weekly runs. Quality workflows own lint,
  format, static analysis and builds. Django system checks run inside its default
  test runner during coverage, without a second management-command invocation.
- **Java Coverage / CodeQL** share the JVM inventory derived from
  `scripts/coverage/coverage-thresholds.json` via `scripts/coverage/java-modules.mjs`. Qodana discovers
  Maven modules, including native projects, under its configured source tree.
  Java Coverage owns the orchestrator's complete Maven quality profile; CodeQL and
  Qodana compile its symbols with that profile disabled. CodeQL retains its service
  Checkstyle pass and compiles every JVM module for security extraction, in one
  parallel Maven reactor that `scripts/ci/codeql-java-reactor.mjs` writes to the fixed,
  git-ignored `.codeql-java-reactor/` directory (it takes no path arguments). The
  generated aggregator merges each module's `.mvn/jvm.config` and `maven.config`,
  which a reactor would otherwise ignore. Checkstyle stays a per-module pass.
- **Snyk Security** runs Snyk Code (source only, no toolchains) and Snyk Open Source
  (toolchains, dependency install, test and main-only monitor) as parallel jobs.
  The `Snyk Security Scan` check is a dependent gate over both jobs' outputs; a scan
  job that fails before its scan step leaves empty outputs, which block. Diagnostics
  are retained as `snyk-results-code` and `snyk-results-open-source`.
- **Java Qodana** starts on every PR and merge group, then selects affected scopes
  with a bounded local Git diff. Unchanged scopes keep their existing successful
  check names without downloading or running the analyzer. Source, POM, resources
  and scanner configuration remain analysis inputs; Markdown alone under either
  source tree does not.
  Missing diff evidence selects both scopes. Main, manual and weekly runs analyze
  both scopes to retain complete paired Pages reports. A skipped PR scope has no
  fresh report artifact; report availability must not be interpreted as coverage.
  Each scan filters the IDE Maven import inventory to its selected scope, verifying
  that every scoped POM remains present. Other IDE settings and inspection thresholds
  remain intact. Bootstrap uses Maven bundled in the digest-pinned analyzer image,
  avoiding an additional wrapper JAR download.
- **Next.js Dashboard Quality** captures diagnostics and exit status during each
  original check, then collects coverage and builds once. Failed or missing checker
  execution cannot produce a passing quality report.

PR concurrency cancels superseded runs. Main scans, Renovate synchronization and
Pages publishing finish their active run. Language matrices retain `fail-fast: false`.

The repository does not use a GitHub merge queue, so workflows carry no merge-group
routing: the former `workflow-scope` action and its per-step guards were removed,
and every job checks out a single commit unless it needs history (Sonar blame,
Semgrep and Codex merge bases, Qodana scope selection). The `merge_group` triggers
remain, inert, so enabling a queue later would run complete checks. PR path
filtering is unchanged. CodeQL retains all language categories on every triggered
run. The reusable coverage workflows declare no concurrency of their own; the
SonarQube Cloud caller owns it. The dashboard's
Pages report is now collected from the SonarQube Cloud coordinator run.
To refresh just that report, choose **Actions > SonarQube Cloud > Run workflow**
and select **Run dashboard quality and refresh its Pages report only**. Select
`main` for the live report or a repository branch for the staging report.

### Django jobs

The Django pipeline has four independent jobs: one Ruff/helper job, two runtime
coverage jobs, and Qodana. The retained `Django common checks` job now checks all
three source trees using their own Ruff configurations and installs Ruff once.
The former `Django module checks (django-platform)` and
`Django module checks (django-reactive)` jobs are retired; remove those names from
any custom required-check settings. Qodana artifact names remain unchanged.
Reusable workflow checks gain caller prefixes (`java /`, `go /`, `python /`,
`dashboard /`); update custom required-check rules to the names displayed by the
first coordinator run. `Sonar analysis and coverage` is the new dependent scan check.

Coverage installs no Ruff, and the quality job installs no Django runtime.
Framework Version Consistency owns the dependency-lock freshness check; the common
quality job owns its projection tests. Ruff validates syntax, so CI no longer
performs overlapping `compileall` passes. Failed lint does not suppress formatting
or helper diagnostics after a successful tool install.

### On-demand Codex reviews

For general code review, comment `@codex review` on the pull request. The
connected GitHub integration posts its review on the PR and uses the requester's
included Codex allowance. For manual reviews on your PRs, set the repository's
**Review** policy to **Follow personal preferences** and keep your personal
**Automatic review** off. Keep **Use credits for reviews** off to stay within
the included allowance. See the [Codex GitHub review guide](https://learn.chatgpt.com/docs/third-party/github).

#### Codex Security scan

Add `codex-security` to request a security scan. The label launches a separate
GitHub Actions job with its own API credentials.

1. Create a dedicated project key in the [OpenAI API platform](https://platform.openai.com/api-keys).
   Enable API billing and ensure that the project can use `gpt-5.6-sol`, the default
   model in the pinned Action release. The Marketplace Action uses API billing,
   which is separate from ChatGPT Plus. See the [pinned Action guide](https://github.com/openai/codex-security/blob/02c70601a70dde2d1c9c9867d4ead298370890d1/github-action/README.md).
2. In this repository, open **Settings > Secrets and variables > Actions > New
   repository secret**. Save the API key as `CODEX_SECURITY_API_KEY`.
3. Create the `codex-security` label under **Issues > Labels > New label**. Once
   the workflow is on `main`, apply the label to an open PR from a trusted
   contributor's branch in this repository targeting `main`. Forks and Dependabot
   PRs are skipped. To scan an updated revision, remove and reapply the label.

Open **Actions > Codex Security** for the result for the revision that was labeled.
High and critical findings fail the scan job, as do execution errors. The check is
on demand and should stay optional in branch protection. The Action uses a $5
estimated stop threshold per scan. In-flight requests can exceed it.

The job summary shows findings and is visible to readers of this public repository.
Detailed logs, inline annotations, and downloadable scan artifacts are disabled.

## Caches and pins

The cache composite centralizes the upstream action SHA. Maven, Go, pip and npm
caches remain selected by their setup actions. Next.js caches only `.next/cache`,
keyed by OS, architecture, Node, lockfile, configuration and source. No credentials,
complete dependency installs or security-analysis databases are added to caches.

The CI JDK has one literal: the `java-version` default of `.github/actions/setup-java`
(distribution defaults to Temurin). `scripts/versions/sync-java-runtime-versions.mjs`
keeps it equal to `JAVA_MAJOR_VERSION` in `compose/.env`; workflows omit both inputs.
Framework Version Sync selects one route per Renovate PR, by label priority, with
`renovate-framework-sync.mjs route`; its steps gate on that route rather than label chains.
`pull_request` and `push` path lists are duplicated deliberately rather than
anchored (zizmor's YAML-anchor support is beta); a policy test keeps them identical.

Snyk CLI is explicitly version-pinned; the Checkov, Semgrep, Hadolint and Trivy images are
digest-pinned in their local Docker actions; the JVM Qodana image is digest-pinned in
both configuration fields. Update both image fields together. Validator archives
have checked-in SHA-256 digests in `scripts/ci/install-workflow-tools.sh`; zizmor's
standalone wheel hashes are in `requirements/workflow-lint.txt`. Refresh hashes
from official release metadata when upgrading. Renovate owns routine dependency
version PRs, including grouped CodeQL action pins. Dependabot's version PR limit is
zero for every configured ecosystem; its separate security-update channel remains
available. Existing Renovate vulnerability alerts are also retained.

Renovate looks up Maven packages in Google's Maven Central mirror, because Maven
Central rate-limits the IPs shared by Mend-hosted Renovate. The mirror's timestamps
trail Maven Central by some hours, so the release-age wait is slightly longer.
Remove that rule from `renovate.json` once Mend's own proxy is live
([announcement](https://github.com/renovatebot/renovate/discussions/48599)).
CPython minor releases, like majors, wait for approval on the Dependency Dashboard.

Pinned release archives (CodeQL bundle, golangci-lint, Qodana CLI, PMD) and the
Maven wrapper jar that Snyk Open Source installs into each native Java module download
through one composite, `.github/actions/download-verified`. It accepts only HTTPS
URLs and a regular-file destination under `RUNNER_TEMP`. Before creating any
directory it rejects a symbolic link at any path component between `RUNNER_TEMP`
and the file, then requires the resolved parent to stay under the resolved
`RUNNER_TEMP`. Each source runs under `timeout` with one elapsed `max-time`
deadline covering every attempt and retry delay; it then tries one static fallback
URL and verifies SHA-256 before callers extract anything. With `cache-key`, the same
destination checks run (`download.sh --validate-only`) before the cache restore writes
to the path; cached bytes are re-verified on every run and a mismatch
fails without downloading again. Its logic lives in `download.sh` (ShellCheck-linted,
tested by `scripts/ci/download-verified.test.mjs`); inputs reach it only via `env`.

golangci-lint and the Qodana CLI versions live in `.github/release-tools.json`; their
locks `.github/golangci-lint-lock.json` and `.github/qodana-cli-lock.json` add the
asset name, asset ID and SHA-256. `scripts/ci/release-lock.mjs` validates each lock
against its reviewed tool profile, requires it to match its pin, and derives the
release URL and the asset-ID API fallback, so installation needs no live lookup.

Renovate bumps only the pin file (regex managers on the `github-releases`
datasource) and labels the PR `release-tool-version`. Framework Version Sync's
`release-tools` route then runs trusted base code: it accepts a PR that changes only
the pin file (plus the generated locks on a repeat run), validates each changed
version, and anonymously reads that release's metadata. Asset IDs and the
GitHub-published SHA-256 digest come from that metadata, never from the PR, and
supplied URLs are ignored. It commits the regenerated locks with the scoped sync token
and refuses to overwrite a PR edit to a lock. A lock whose pin did not change must
equal the base lock, so a PR cannot carry an unvalidated lock edit. Releases without a published digest fail
closed. Manual upgrades follow the same rule: edit the pin, then regenerate the lock from
release metadata.

PMD reads its CLI version and archive SHA-256 from `pmd-lock.json`, which is generated from
`<pmd.version>` in the orchestrator POM and refreshed on Renovate PMD PRs from the upstream release
digest. The workflow fails if the lock and POM disagree. PMD caches its downloaded ZIP by version,
digest, OS and architecture through the shared downloader's `cache-key`. Downloading is bounded
to six minutes; analysis has a separate five-minute limit within a fifteen-minute job.

Java Qodana caches have separate service/orchestrator namespaces, keyed by OS,
architecture, analyzer/profile, scoped IDE inventory and Maven descriptors. Their restore
prefix omits the branch ref so PRs can find compatible default-branch caches;
only default-branch runs save them. The first run after a key change is cold.
The primary key ends in a UTC ISO-week bucket rather than the commit SHA, so each
scope saves at most one new entry per week unless its analysis inputs change;
per-commit entries (~1 GB per main push) previously exceeded the repository cache
quota. The workflow file is not part of the key; bump the `qodana-v2` prefix to
discard caches deliberately.
See [the workflow review](WORKFLOW_REVIEW.md) for measured Java startup costs,
remaining priorities and rollout checks, and the
archived [optimization plan](WORKFLOW_OPTIMIZATION_PLAN.md) for the completed phased follow-up.

Django and Snyk pip cache keys enumerate their consumed inputs, excluding unrelated
workflow-validator and documentation changes. Python Qodana checks out only one
commit; its provenance helper needs no history.
Its analyzer remains isolated with
fresh caches: reviewed run [43743627995](https://github.com/George-C-Odes/Observability-Benchmarking/actions/runs/43743627995)
spent about 20 seconds pulling the image and about 9 seconds bootstrapping packages,
with project opening/indexing dominating the remainder. Persistent scanner caching
needs a measured cold/warm comparison including cache-transfer cost and image,
inspection-profile and dependency invalidation before adoption. Runtime virtualenvs
cannot be reused for the analyzer's different Python environment.

## Pages publication

`scripts/pages/report-catalog.json` maps five producers to seven stable report
URLs. All producers accept success and failure in live and staging. The workflow
selects one trusted main commit for every job; branch artifacts are data and are
never executed by the publisher. Fork sources are excluded. Report collection
runs in parallel with the documentation build, with at most five concurrent jobs.
Each collection entry is one `Collect <id>` job that stages both scopes in turn:
live and staging keep separate run lookups, pinned digest-verifying downloads,
fixed directories (`.collected-live/`, `.collected-stage/`) and collection
artifacts, and `finish` rejects a source recorded under the other scope.
Qodana has one collection entry per scan scope, allowing services and orchestrator
reports to retain independent run IDs, commits and download outcomes.

Compiled Jekyll output is cached by documentation and build-workflow content.
Only docs/publisher changes trigger a direct push rebuild; completed quality
workflows still refresh reports. Short-lived collection artifacts feed a single
assembly and deployment stage. The assembly records availability, conclusion,
run ID and analyzed SHA, and rejects report symlinks.

The resolver selects the newest-created eligible scan for each report, not the run
that most recently finished or triggered Pages. For Qodana it skips a run only when
the matching job explicitly records an unaffected scope and a skipped scan. Failed
scans, failed startup and missing scope evidence never fall back to older green
reports. Legacy jobs without scope routing remain eligible. The resolver checks at
most five pages of 100 runs and five pages of jobs per candidate; a shared four-minute
lookup deadline bounds the complete selection including retries.
API errors and lookup-limit exhaustion are explicit unavailable states, never
clean assessments. Requests have fixed repository-scoped operations, component
validation/encoding, redirect rejection, 20-second attempt deadlines and up to
three transient retries. Missing artifacts do not select older green reports.

The two `dangerous-triggers` zizmor exceptions are local to Pages' `workflow_run`
and Renovate's `pull_request_target`. Their comments explain trusted-source
checkout and publication constraints. Reassess them if execution refs, token
scope, artifact handling or version-only publication change. No audit rule is
disabled globally.

## Claude Code Review

**Claude Code Review** (`claude_review.yml`) runs Claude Opus 5.5 on demand only,
never on push or synchronize, and is not a required check. It authenticates with
the `CLAUDE_CODE_OAUTH_TOKEN` secret and the installed Claude GitHub App, so its
usage counts against that Claude subscription.

- Request a review by adding the `claude-review` label to a same-repository PR
  into `main`, including Renovate and Dependabot PRs. Claude posts inline
  `[P0-P3]` findings and a progress-tracked summary comment, then the workflow
  removes the label. Add it again for a fresh review; re-labelling cancels a
  review still in progress. Whatever its result, a run leaves the label in place
  when the label was added again after the run started, so the newer request
  keeps it. A manually cancelled run still removes the label. If removal fails,
  or a run cannot tell whether a newer request exists (including a request
  timestamped in the same second as the run started), the run shows a warning;
  remove the label by hand before requesting another review.
- The workflow triggers only on `labeled`. Comment and review triggers were removed:
  GitHub cannot filter those events by author or text, so every bot comment
  registered a skipped run. Other labels still register a skipped run, which costs
  no runner time.
- The review applies `.apm/skills/change-review/SKILL.md` and the rule files it
  routes to (`.apm/instructions/`, `.apm/skills/`,
  `docs/AGENT_IMPLEMENTATION_MAP.md`), staged read-only from `main`, so a PR
  cannot weaken the rules it is reviewed against. Its changes to them are reviewed
  as ordinary files.
- The action restores `.claude/`, `.mcp.json`, `.claude.json`, `.gitmodules`,
  `.ripgreprc`, `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md` and `.husky/` from the
  PR's base branch and exposes the PR's copies under `.claude-pr/`. The
  `branches: [main]` filter makes that base branch `main`; a PR into a feature
  branch would otherwise run with that branch's unmerged agent configuration and
  hooks. The restore covers root paths only, so `claudeMdExcludes` stops every
  `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md` and `.claude/rules/` file loading as
  instructions; the prompt names the trusted root `AGENTS.md` and the staged rules
  for Claude to read instead.
- Fork PRs are skipped, and the action checks that the labeller has write access.
- The review checkout does not persist its credential. The action fetches the PR
  head with the checkout credential before it installs its own, and this
  repository is public, so the fetch needs none. If the repository becomes
  private, the fetch fails with `could not read Username`: set
  `persist-credentials: true` on that one checkout (the job's `GITHUB_TOKEN` only
  reads contents and pull requests, and the action removes it from the git config
  before Claude starts), and update the policy test, which requires every
  checkout to drop its credential.
- Repository contents are read-only. The action merges its requested app-token
  scopes over write-capable defaults, so the workflow lists every scope:
  `contents: read`, `pull_requests: write` for the tracking and inline comments,
  `issues: read`, and `actions: read` and `checks: read` for CI status. The token
  itself could also submit reviews or edit the PR; the session's tool allowlist
  is what limits its writes to the comments.
- The session uses `--permission-mode default` with an explicit allowlist (inline
  comments and `gh pr diff/view/checks`) and denies edit, git write and
  environment-dump commands. Read, Grep and Glob need no allow rule inside the
  workspace and the staged rules. `track_progress` selects tag mode, which adds
  bare `Glob`, `Grep`, `LS` and `Read` allow rules anyway; on their own those
  reach the whole runner, including `/proc/self/environ`, which holds the tokens.
  The action's `settings` input, written to the user settings layer, sets
  `blockReadsOutsideWorkingDirectories`, which overrides those allow rules
  (checked with Claude Code 2.1.337, the version the pinned action installs;
  recheck when the action pin changes), and denies reads of `.git`, where the
  action stores its app token in the `origin` URL. `git diff/log/show` stay off
  the allowlist because their `--output` option can write files that later steps
  execute. The prompt directs Claude to `gh pr diff`, because the action's
  built-in instructions suggest `git diff`.
- Claude does the whole review in one session, without helper agents. The action
  stops at the session's first result and drops work that finishes later
  ([claude-code-action#1499](https://github.com/anthropics/claude-code-action/issues/1499)):
  a review that waits for a background helper ends halfway, without findings. The
  workflow therefore denies `Agent`, `CronCreate`, `Monitor` and `ScheduleWakeup`
  (tool names checked with Claude Code 2.1.345). Reconsider this when the action
  waits for background work.
- Claude also reports whether the review is complete, as a structured result
  (`--json-schema`). The job fails when it reports `false` or when there is no
  result, so a green job means that Claude reported a finished review. Add the
  label again to retry.
- The label cleanup job runs inline with no checkout: a default checkout is the
  PR merge commit, which must not run with its `pull-requests: write` token. It
  also reads `actions` (this run's start time) and `issues` (the latest label
  event). Only HTTP 404 counts as the label already being gone. The policy test
  runs the cleanup script with a fake `gh` for each of these outcomes.
- `workflow-policy.test.mjs` parses the workflow with the pinned `yaml` package in
  `scripts/ci` and requires the exact trigger, job permissions, action inputs,
  arguments, settings, app-token scopes and restored-path routing, and the label
  cleanup guards. Only the OAuth token input may name the secrets context.
- Each run logs expected warnings. The action reports each `gh` Bash rule,
  because it cannot verify custom rules, and on bot-authored PRs it notes that
  commands that run checkout code are denied. Keep `restrict_untrusted_prs` at its
  default.
- A PR that changes `claude_review.yml` cannot be reviewed by it. The app-token
  exchange requires the workflow to match `main`, so the action logs "Workflow
  validation failed" and skips: no review is posted, the job fails for lack of a
  result, and the label is cleared. Test a workflow change by labelling another PR
  after it merges.

## Repository settings and rollout

Repository rulesets, secret values and environment approvals live in GitHub,
not these files. Deploy and observe the new workflows before requiring a new
check, so an unavailable check cannot block every PR.

1. Require `Workflow policy` and the existing framework consistency check.
2. Inspect existing required language checks before changing them. A workflow
   skipped by `paths` remains pending if required: retain path-aware rules or move
   routing inside an always-triggered workflow before requiring those checks
   globally. Merge-queue triggers are enabled in all PR validation workflows.
3. Retain protected main, reviewed workflow changes, least-privilege Actions
   defaults, fork-run approval policy and the protected `github-pages` environment.
4. Confirm required scanner secrets are configured. An absent Snyk token remains
   an explicit skip; findings remain non-blocking by the existing project policy.
5. Confirm `RENOVATE_SYNC_TOKEN` is repository-scoped with only the documented
   publication permissions; it remains restricted to the publication step.

No ruleset, secret, environment or repository setting is changed by editing this
directory. Fresh hosted scans and cache timing/hit measurements are required to
confirm production behavior and quantify performance changes.
