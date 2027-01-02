# Observability Benchmarking Agent Kit

The repository root is a Microsoft Agent Package Manager (APM) project: `apm.yml`, `apm.lock.yaml`, and the authored primitives in `.apm/` produce the per-tool agent files that are committed beside them.

## Where each tool finds the guidance

| Tool | Always loaded | Path-scoped rules | Skills | Other |
|------|---------------|-------------------|--------|-------|
| Claude Code | `AGENTS.md` | `.claude/rules/` | `.claude/skills/` | `.claude/agents/`, `.claude/commands/`, shared `.claude/settings.json` (only the generated-file hook, the cloud `SessionStart` hook and the setting that turns attribution text off; keep permission allow rules in your untracked `.claude/settings.local.json`, because the review workflow loads main's copy of the shared file) |
| Codex | `AGENTS.md` | — (routed from `AGENTS.md`) | `.agents/skills/` | `.codex/agents/` |
| GitHub Copilot | `.github/copilot-instructions.md`, `AGENTS.md` | `.github/instructions/` | `.agents/skills/` | `.github/agents/`, `.github/prompts/` |
| Cursor | `AGENTS.md` | `.cursor/rules/` | `.agents/skills/` | `.cursor/agents/`, `.cursor/commands/` |
| Antigravity | `AGENTS.md` | `.agents/rules/` | `.agents/skills/` | — |

Other tools that read `AGENTS.md` get the router and contracts without deployments. To support one fully, add its APM target to `apm.yml` and run the upgrade script; unused targets are left out because every deployment is a committed copy to keep in sync.

Everything in the rules, skills, agents, commands, and prompts columns is generated from `.apm/`. `AGENTS.md`, `.github/copilot-instructions.md`, `.claude/settings.json`, and `.cursor/environment.json` are hand-authored. The deployments are committed because cloud agents (Copilot coding agent, Codex cloud, Cursor background agents, `claude-code-action`) read the checkout without running APM.

## Cloud agent environments

`scripts/agent-env/setup.sh` prepares a cloud agent's checkout to run the **Validate** sections. It installs the locked npm, Go, and Python dependencies (no npm lifecycle scripts, hash-locked wheels only) and ends with a summary: toolchains it could not find, which the agent reports as skipped checks, and installs that failed, which also make it exit non-zero.

| Agent | Toolchains | Dependencies |
|-------|------------|--------------|
| Copilot coding agent | Shared CI setup actions and verified linter downloads in `.github/workflows/copilot-setup-steps.yml` | `setup.sh`, the workflow's last step |
| Cursor cloud agents | The host image | `setup.sh` from `install` in `.cursor/environment.json` |
| Codex cloud | The image, with **Set package versions** for Node and Python where offered | `setup.sh` as the environment's install script |
| Claude Code on the web | `scripts/agent-env/cloud-toolchains.sh`, from the environment's setup script (cached), or from the hook when that has not run | `scripts/agent-env/session-start.sh`, from the `SessionStart` hook in `.claude/settings.json` |

**Codex cloud.** In ChatGPT, open Settings > Codex Cloud > Environments, edit (or create) this repository's environment, set the **Install script** to `cd /workspace/Observability-Benchmarking && bash scripts/agent-env/setup.sh` (Codex checks the repository out under `/workspace`), enable package manager domains, and choose **Save & publish**. Publishing runs the script against the environment's branch, so publish again whenever `setup.sh` changes on that branch.

**Claude Code on the web.** At claude.ai/code, open the environment selector under the message box, choose the environment's settings icon, keep network access at **Limited** with **Allow package managers**, and paste this as the **Setup script**:

```bash
#!/bin/bash
# Toolchains pinned in compose/.env; see docs/AGENT_KIT.md#cloud-agent-environments.
script=scripts/agent-env/cloud-toolchains.sh
root="$(git rev-parse --show-toplevel 2>/dev/null)"
[ -f "$root/$script" ] || root="$(find / -maxdepth 8 \( -path /proc -o -path /sys -o -path /dev \) -prune \
  -o -path "*/$script" -print -quit 2>/dev/null | sed "s#/$script\$##")"
bash "$root/$script" || true
```

The repository is cloned before the setup script runs, but its location is not documented, hence the search. The script installs the JDK from Ubuntu's archive, Node.js from nodejs.org (checksum-verified), Python through the preinstalled `uv` unless the image already has the pinned release, the go.mod Go toolchain through `proxy.golang.org`, and the linters from the CI pins, then writes `/opt/agent-tools/env.sh`. If the file is missing, the hook runs `cloud-toolchains.sh` itself, which slows that session's start and says so in the summary. Each session's hook loads that file, installs the branch's dependencies, and adds the summary to Claude's context. The hook does nothing unless `CLAUDE_CODE_REMOTE` is `true`, so local sessions and the CI review skip it. Toolchain changes take effect after editing the setup script or when the environment cache expires (about seven days). The cache keeps a run that found no script, for example one made before these files reached the default branch: make any edit to the setup script and save it to run it again.

Local upgrades and the **APM package** CI job share the reviewed CLI pin in [`scripts/apm-version.txt`](../scripts/apm-version.txt).

## Guidance ownership

Each fact has exactly one owner. Other files may name a rule in a clause and point to its owner; they do not restate its details, commands, or lists. Restated details drift: a copied Checkstyle warning and diverging `go test` flags were both found this way.

| Kind of guidance | Owner | Loaded |
|------------------|-------|--------|
| Repository-wide contracts | `AGENTS.md` "Non-negotiable contracts" | Always, by every tool |
| Area router | `AGENTS.md` "Path router" | Always |
| One module's conventions and validation commands | `.apm/instructions/<area>.instructions.md`, including its **Validate** section | Automatically for matching paths |
| Procedures (review, validation choice, parity check, CI safety) | `.apm/skills/<name>/` | On demand |
| Recipes spanning modules, and their focused suites | `docs/AGENT_IMPLEMENTATION_MAP.md` | On demand |
| Helper-to-check mapping for `scripts/` | `scripts/README.md` | On demand |
| Pull request description sections | `.github/pull_request_template.md` | When a PR is opened |
| APM workflow, tool discovery, cloud environments, this table | `docs/AGENT_KIT.md` | On demand |

`.github/copilot-instructions.md` is the one deliberate exception: Copilot code review reads only that file and `.github/instructions/`, so it carries a short review-focused summary of the contracts. Keep it short (a 4,000-character budget, which also fits the limit Copilot code review is reported to apply) and free of module commands.

`node --test scripts/ci/agent-guidance.test.mjs` (run by the Workflow policy job) enforces the mechanical part:

- each module's validation commands appear only in its owning instruction file, and still appear there;
- no two authored guidance files share long verbatim passages;
- every repository path named in authored guidance exists;
- every npm script named in authored guidance exists in its package;
- `.github/copilot-instructions.md` stays under its size budget.

## Upgrade and refresh

From any working directory, run `python <repo>/scripts/upgrade-apm.py` with Python 3.11+ and Git available. In IntelliJ, run the shared **[upgrade] APM** configuration (Shell Script plugin). From the repository root:

```powershell
python scripts/upgrade-apm.py --dry-run
python scripts/upgrade-apm.py
```

The script installs the exact `apm-cli` pin into the ignored root `.venv-apm/` environment and prints the version and path of the executable it uses. The bare `apm --version` command reports whichever executable is on your `PATH`, which may be a separate system or Scoop installation. From the repository root, verify the CLI used by the upgrade with `./.venv-apm/Scripts/apm.exe --version` on Windows or `./.venv-apm/bin/apm --version` on Unix. Initial installation and dependency staging require network access and any GitHub authentication your environment needs. The CLI version is pinned; pip resolves its transitive Python dependencies.

To adopt a newer stable release, review [upstream releases](https://github.com/microsoft/apm/releases), change `scripts/apm-version.txt` to its exact version, then run the script or IntelliJ **[upgrade] APM**. Review the generated lockfile diff and commit it with the new pin. The pin selects the project version even when a newer CLI is installed on your `PATH`.

Renovate proposes stable APM CLI pin updates for manual review. The [Framework Version Sync workflow](../scripts/guides/versions.md#renovate-pr-synchronization) runs the full upgrade script and commits the refreshed lockfile to the same PR. Review the generated diff with the proposed pin. The relay publishes only the lockfile: if a new CLI also changes deployed file content, the **APM package** job fails on that PR. Close it and land the pin with `python scripts/upgrade-apm.py` output in a manual PR.

For a Modern Web Guidance CLI update, the Framework Version Sync workflow refreshes the deployed skill copies and their lockfile hashes on the Renovate PR, which must change only the pinned version. Review the release and test search and retrieval there. If the matching upstream skill commit changed, update its link in the authored skill in a separate follow-up PR and run the upgrade script there: the relay refuses any other edit to the Renovate PR.

The refresh stages only `apm.yml` and authored `.apm/` sources in a clean temporary directory, generates a replacement lockfile, verifies unchanged dependency provenance (including commits, hashes, and deployment paths), and runs all four validation commands below. It then adopts the validated candidate lockfile while retaining APM's local ownership state, reconciles local deployments, requires agreement with the clean deployment inventory, and validates again. Existing locally modified managed deployments stop the refresh. A skipped or unmanaged deployment that prevents agreement also fails; reconcile it manually rather than forcing ownership. Hand-authored guidance (`AGENTS.md`, `.github/copilot-instructions.md`, `docs/AGENT_IMPLEMENTATION_MAP.md`, and the settings files above) is not generated by this script.

APM 0.37 introduces lockfile schema 4 and changes package digests to use framed hashes. On this migration, the script verifies the legacy lock with `apm install --frozen` in staging and requires APM to reproduce the candidate digests by promoting that legacy lock. APM 0.37 or later is required to read the resulting lockfile. [APM 0.37 release notes](https://github.com/microsoft/apm/releases/tag/v0.37.0)

The reviewed 0.36 migration additionally permits APM to carry the catalog's MIT `LICENSE` into the two existing skill deployment roots. The script checks the exact reviewed license hash; all existing skill content and dependency pins must remain unchanged.

Cached 0.36 installs can omit these new license entries from an existing deployment ledger. The script completes only those reviewed entries from clean staging and lets APM materialize missing licenses to establish its local trust baseline. Existing identical license files without that baseline are backed up temporarily; differing local license content stops the refresh. On failure, missing backed-up files are restored.

Failures stop immediately. The original lockfile is restored if the local refresh fails; generated deployments may already have changed and should be inspected before retrying. Temporary staging is removed automatically. If a future CLI intentionally changes dependency deployment layout or lock schema, review and adapt the provenance check separately instead of bypassing it.

On retry, a deployed file matching the validated clean candidate is also accepted, allowing recovery from a partially completed refresh without accepting unrelated local edits.

## Source of truth

- `apm.yml` defines package metadata, targets, and dependencies.
- `.apm/` contains authored instructions, prompts, agents, and skills.
- `apm.lock.yaml` is generated dependency and deployment state.
- `apm_modules/` is an ignored cache. Platform deployment directories are generated and committed; `.gitattributes` marks them `linguist-generated` so pull requests collapse them.

Never edit `apm_modules/` or a deployed copy. Edit `.apm/`, run `python scripts/upgrade-apm.py`, and commit the source, lockfile, and deployments together. The Claude Code hook in `scripts/agent-hooks/guard-generated.mjs` refuses agent edits to deployed copies, and the **APM package** CI job fails when committed deployments differ from a fresh `apm install --frozen`.

## Curated dependencies

The package installs one skill from the MIT-licensed `github/awesome-copilot` catalog: `github-actions-hardening`, for workflow trust boundaries, expression injection, token permissions, and action pinning.

The catalog's `security-review` skill was removed: its name hid Claude Code's built-in `/security-review` command, and `change-review`, `ci-report-safety`, and the CodeQL, Semgrep, and Snyk scans already cover its scope.

The catalog is pinned to an audited full commit SHA in `apm.yml`; `apm.lock.yaml` records file hashes. Review upstream changes before moving the pin. Generic Docker, framework, and browser-testing skills are intentionally excluded where they duplicate or conflict with repository-specific guidance.

## Repository-authored skills

- `.apm/skills/change-review/SKILL.md` is the single review contract. The **Claude Code Review** workflow stages it, with the rule files it routes to, from `main`; the `repository-reviewer` agent and `review-change` prompt wrap it. Codex code review reaches it through the `## Code Review Rules` section of `AGENTS.md`; request one by commenting `@codex review` on a pull request. Reviews stay on demand: keep **Automatic review** off at chatgpt.com/settings/code-review, both in your personal preferences and in this repository's own setting, which takes priority.
- `.apm/skills/review-feedback/SKILL.md` runs a round of pull request feedback from people and bots: it collects threads, review bodies, conversation comments and checks, triages them as evidence, answers each thread with the fixing commit and its verification, leaves resolution to the maintainer, and proposes a guard per recurring finding class. Lessons go into the repository rather than into a bot's own memory, such as CodeRabbit's learnings.
- CodeRabbit reviews pull requests automatically and reviews each later push, until five pushes have been reviewed. Pushes that only merge the base branch don't count. It then pauses: comment `@coderabbitai review` to review the new commits, or `@coderabbitai resume` to restart automatic reviews. `.coderabbit.yaml` excludes the generated files (the same set the generated-file hook protects). It also maps each `.apm/instructions/` file to the paths its `applyTo` names, because a plain pattern would apply a rule only inside its own directory. The agent-guidance test keeps both lists in step with the repository. CodeRabbit also reads `AGENTS.md` and `.github/copilot-instructions.md` by default. It skips Renovate pull requests as a bot without a review seat.
- `.apm/skills/benchmark-integrity/SKILL.md` protects comparable endpoint, telemetry, and resource behavior and lists what a new target needs.
- `.apm/skills/focused-validation/SKILL.md` selects failure-mode-appropriate checks and reports validation limits.
- `.apm/skills/ci-report-safety/SKILL.md` is a short router to one reference file per topic under `references/`, so an agent loads only the section a change needs. Together they cover workflow context validity, scanner/helper trust boundaries, authenticated API URL/credential boundaries, subprocess deadlines, Git-data isolation, fail-closed reports, scoped security-alert triage with fresh-scan confirmation, version pins and generated locks (tests that survive routine updates, relay allowlists), and scanner suppressions (fix-first order, formatter-safe `nosemgrep` layout, and why in-source suppressions do not close GitHub code-scanning alerts).
- [Dashboard web guidance](../.apm/skills/dashboard-web-guidance/SKILL.md) uses the pinned Modern Web Guidance npm CLI for browser compatibility and UI patterns in `utils/nextjs-dash/`. Renovate proposes npm version updates and Framework Version Sync refreshes the deployed copies and lockfile hashes on the same PR; review the release, and update the upstream skill reference with `python scripts/upgrade-apm.py` in a separate follow-up PR when the upstream skill changes.

Path-scoped instructions in `.apm/instructions/` carry per-module conventions (Java, orchestrator, Go, Django, containers, workflows, scripts, benchmark parity, dashboard UI). Use comma-separated `applyTo` globs, not brace alternation: Cursor splits `globs` on commas. The root router loads skills only for matching tasks. They complement the pinned upstream skills with local contracts; do not manually copy them into generated deployments or edit upstream dependency sources. `includes: auto` discovers authored primitives without dependency pin changes, but adding or changing deployed primitives can require refreshed lockfile deployment records.

## Validate

Run from the repository root with the pinned `.venv-apm` activated, or invoke its APM executable by path:

```powershell
apm install --frozen
apm compile --validate
apm audit --ci --no-policy
apm pack --dry-run
```

After changing dependencies, regenerate the lockfile before validating:

```powershell
apm lock
apm install --frozen
```

When the CLI pin or authored primitives change, use [the upgrade and refresh script](#upgrade-and-refresh) to regenerate the lockfile and reconcile local deployments. Reserve `--update` and `--refresh` for intentional dependency changes.

The **APM package** job in [Workflow Quality](../.github/workflows/workflow_quality.yml) runs the four validation commands on a clean checkout, checks that the lockfile records the pinned CLI version, fails if the lockfile or any committed deployment changes or appears during validation, and runs the offline upgrade script tests. It installs the CLI with `microsoft/apm-action` and disables APM lifecycle scripts.

To evaluate an upstream skill update, inspect the available refs and use `apm install --dry-run` before changing the pinned commit:

```powershell
apm view github/awesome-copilot versions
# The list shows 8-character SHAs. Set $ref to the chosen tag, branch or short SHA,
# then resolve it to the full SHA that the pin requires.
$commit = gh api "repos/github/awesome-copilot/commits/$ref" --jq .sha
apm install "github/awesome-copilot/skills/github-actions-hardening#$commit" --dry-run
```

Use an explicit target to preview placement without writing files:

```powershell
apm compile --dry-run --target copilot --verbose
```

## Design principles

1. Keep repository-wide routing concise in the root `AGENTS.md`.
2. Put reusable agent primitives in `.apm/` and avoid copying large repository documents into them.
3. Preserve benchmark parity across endpoints, telemetry, resources, and service identity.
4. Apply UI guidance only to the Next.js dashboard, not to benchmark services or infrastructure files.
5. Prefer focused validation for the changed subsystem and report commands that actually ran.
