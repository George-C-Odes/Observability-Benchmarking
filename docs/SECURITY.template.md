# Security Guidelines

This document outlines practical security guidance for working with this repository.

> Scope: this project is optimized for **local benchmarking**. It is not a hardened production deployment.

## Docker Security

### Non-Root User Execution

All containers run as non-root users to minimize security risks:

#### Quarkus Services
- User: `quarkus` (UID 1001, GID 1001)
- Home directory: `/nonexistent`
- Shell: `/sbin/nologin`
- Configuration: `services/java/quarkus/jvm/Dockerfile`

#### Spring Services
- User: `spring` (UID 1001, GID 1001)
- Home directory: `/nonexistent`
- Shell: `/sbin/nologin`
- Configuration: `services/java/spring/jvm/Dockerfile`

#### Django Services
- User: `nonroot` (UID 65532, GID 65532), explicitly created in the Dockerfile
- Base image: `python:<version>-slim-bookworm`
- Configuration: `services/python/django/gunicorn/WSGI/Dockerfile`, `services/python/django/gunicorn/ASGI/Dockerfile`

**Note**: UID/GID 1001 is chosen for OpenShift compatibility, as it falls within the standard range for non-root users. Django services instead use UID/GID 65532.

### File Permissions

Proper file permissions are enforced in all Dockerfiles:

```dockerfile
# Quarkus example
RUN chown -R quarkus:quarkus /deployments /otel /work \
  && chmod -R g+rX,o-rwx /deployments /otel /work

# Spring example
RUN chown 1001:1001 /app/app.jar && chmod 0640 /app/app.jar
```

Key permission settings:
- **Application JARs**: `0640` (read/write for owner, read for group, no access for others)
- **OpenTelemetry agents**: `0640` (restricted access)
- **Directories**: `g+rX,o-rwx` (group can read/execute, no access for others)

### Multi-Stage Builds

All Dockerfiles use multi-stage builds to minimize attack surface:
1. **Builder stage**: Contains build tools and source code (not included in final image)
2. **Runtime stage**: Contains only runtime dependencies and compiled application

Benefits:
- Smaller image size
- Reduced attack surface
- No build tools or source code in production images
- Separate build-time and runtime dependencies

### Base Image Security

- Base images are from trusted sources (Amazon Corretto, Eclipse Temurin)
- Package managers clean caches after installations
- `install_weak_deps=False` prevents unnecessary package installations
- Regular base image updates recommended

Example:
```dockerfile
RUN dnf install -y --setopt=install_weak_deps=False shadow-utils \
    && dnf clean all && rm -rf /var/cache/dnf/*
```

## Configuration Security

### No Hardcoded Secrets

This repository is designed to avoid committing secrets.

However, always assume any repo you clone may contain sensitive configuration over time (via forks or local changes). Before sharing logs/screenshots or publishing results, do a quick hygiene pass:

- Don’t commit `.env` files containing secrets.
- Don’t publish Grafana API keys/tokens.
- Don’t include private hostnames or IPs in screenshots.

### Environment Variables

Sensitive data should be provided via environment variables:
- Database credentials (if applicable)
- API keys for external services
- Authentication tokens

Example usage in Docker Compose:
```yaml
environment:
  - DATABASE_PASSWORD=${DB_PASSWORD}
  - API_KEY=${EXTERNAL_API_KEY}
```

### Qodana Report Environment Trust Boundary

`scripts/scanners/qodana-python-report.py` is a local/CI report helper, not a privileged service for remote
requests. Its allowed results location is `RUNNER_TEMP/qodana-python/results`; without `RUNNER_TEMP`,
the root comes from `tempfile.gettempdir()`. GitHub runner configuration supplies `RUNNER_TEMP` in the
checked-in Django quality workflow. No separate remote request or LLM-supplied data is mapped to that
variable by the workflow. Locally, the launcher and its environment must be trusted.

The helper requires the CLI path to resolve to that exact location and rejects symlink redirection
of the results directory, parents below the root, and report files before I/O. These checks constrain
CLI paths relative to the configured root; they do **not** establish that the root itself is trustworthy.
`Path.resolve()` is canonicalization, not sanitization. An attacker controlling both the environment
and CLI path can select a different accepted root. The OS temporary-directory fallback also considers
environment variables (`TMPDIR`, `TEMP`, `TMP`), so using it alone does not remove this trust dependency.

Do not run this helper with elevated privileges and a caller-controlled environment, or accept remote
or agent-supplied environment overrides without a separate boundary. Such launchers must select and
protect an output root from trusted configuration independently of request/LLM data and construct the
child environment from trusted values. Use isolated output storage when other users/processes could
modify it concurrently; the pre-I/O symlink checks are not a guarantee against hostile filesystem races.

SnykCode alert [#345](https://github.com/George-C-Odes/Observability-Benchmarking/security/code-scanning/345)
(`python/PT`, this helper's environment-derived root) was reviewed as a context-specific false positive
under the above execution model: no lower-trust input-to-environment path or privilege boundary was
identified. Dismiss only this alert with that justification, not the rule or environment-source checks
globally. Reassess the finding if a new launcher introduces untrusted environment input, elevated
execution, or shared writable output storage. PR-controlled executable source is not made trusted by
these path checks; existing workflow permission and isolation constraints still apply.

`scripts/scanners/run-qodana-python.py` likewise expects a trusted local/CI-selected workspace, not a remote
filesystem selector. Before reading Qodana config or copying source, it rejects symlink/junction
redirection of `services`, `python`, and `django` below that workspace. Descendant symlinks are also
rejected. Host Git directories are not mounted into the scanner: revision, attached branch, and a
network remote URI are collected on the host and applied only to exported SARIF. The URI omits
userinfo, query strings, and fragments; local/unsupported remotes are omitted. This does not promise
to detect secrets placed in repository path names. No Git config, history, refs, or objects enter Docker.

SnykCode command-injection alerts [#346](https://github.com/George-C-Odes/Observability-Benchmarking/security/code-scanning/346)
and [#347](https://github.com/George-C-Odes/Observability-Benchmarking/security/code-scanning/347)
refer to the runner's `docker cp` and `docker rm` calls. Both use argument vectors and a resolved Docker
executable, with no shell. The export destination remains one absolute-path argument and the removal
target is an internally generated UUID-based name. They were reviewed as context-specific false positives;
dismiss only these instances, not command-injection checks globally. Reassess if execution gains a shell,
an untrusted executable selection, or caller-selected Docker operations. Path validation and Git-data
isolation remain separate requirements, not reasons to suppress the staging path-traversal finding.

### Configuration Files

Application configuration files contain:
- ✅ Port numbers
- ✅ Thread pool settings
- ✅ Memory configuration
- ✅ Logging levels
- ✅ Feature flags
- ❌ No passwords
- ❌ No API keys
- ❌ No tokens
- ❌ No credentials

## Dependency Security

### Maven Dependency Management

All dependencies are managed through Maven with version locking:
- Explicit version numbers specified
- Dependency management sections for BOM imports
- Regular updates recommended for security patches

### Known Vulnerabilities

Before adding new dependencies:
1. Check for known vulnerabilities in the pull request's Snyk Open Source and Dependency Review results (see [Snyk Automated Scanning](#snyk-automated-scanning))
2. Review security advisories on GitHub
3. Prefer well-maintained libraries with active security updates

## Network Security

### Port Exposure

Only necessary ports are exposed:
- **8080**: Application HTTP port
- Observability stack ports are documented in compose files

### Internal Communication

Services communicate over internal Docker networks:
- No unnecessary external exposure
- Bridge networks isolate services
- Service discovery through Docker DNS

## Logging and Monitoring

### Secure Logging Practices

Secure logging guidelines:

No sensitive data in logs (passwords, tokens, and keys).

Prefer structured logging (JSON) when practical.

Use appropriate log levels (INFO/WARN/ERROR) to avoid over-logging.

Ensure log rotation/retention is configured in the observability stack (Loki).

Example of safe logging:
```markdown
// Safe
log.info("User logged in: {}", username);

// Unsafe - never do this
log.info("User logged in with password: {}", password);
```

### OpenTelemetry Security

OpenTelemetry agents are configured with:
- Secure defaults
- No sensitive data collection in traces
- Controlled data export to local observability stack only

## Build Security

### Maven Settings

- Build artifacts are not committed to repository
- `.gitignore` properly configured to exclude:
  - `target/` directories
  - `*.class` files
  - `*.jar` files (except necessary ones)
  - IDE-specific files

### Source Code Security

- No credentials in source code
- Regular security scans recommended
- Code review process for security-sensitive changes

### CodeQL Automated Scanning

[GitHub CodeQL](https://codeql.github.com/) runs automated security vulnerability detection across all major languages in the repository (Java/Kotlin, Python, Go, JavaScript/TypeScript). The workflow (`.github/workflows/codeql.yml`) executes on every push to `main`, on pull requests, and on a weekly schedule to catch newly published CWE patterns.

- **SARIF results** are uploaded to GitHub's Security tab (Code Scanning alerts)
- **HTML report** is published to [GitHub Pages](https://george-c-odes.github.io/Observability-Benchmarking/quality/codeql/)
- Reports are always published, even when findings are detected, so the hosted page stays current

For details on the CodeQL configuration and how to run it locally, see [docs/LINTING_AND_CODE_QUALITY.md](LINTING_AND_CODE_QUALITY.md#codeql-configuration-security--quality-analysis).

### Snyk Automated Scanning

The workflow (`.github/workflows/snyk-security.yml`) runs Snyk Code and Open Source scans on pushes and pull requests
to `main`, manual dispatch, and a weekly schedule. Configure the repository secret `SNYK_TOKEN` to enable it.
Runs without a token (including fork pull requests) explicitly skip scanning; a skipped run is not a security assessment. The CLI version is pinned, and the token is supplied only to scan steps. Offline helper and workflow-security tests also run without scanner secrets in Workflow Quality.

- Java {{JAVA_MAJOR_VERSION}}, Python {{PYTHON_VERSION}}, Go from the service `go.mod`, and the dashboard's Node.js version are set up before scanning.
  Maven wrappers are made executable on Linux, and both Django dependency sets are installed through the shared
  hash-verified Python action. Snyk uses that same Python interpreter for dependency resolution.
- Open Source discovery includes deeply nested JVM/native variants and source dependency manifests. Generated
  directories such as `node_modules`, `vendor`, `_site`, `target`, `.next`, virtual environments, and `apm_modules`
  are excluded; source manifests and `.github` CI dependency inventories are not excluded.
- The gate distinguishes **findings** (test exit code 1) from **scan errors** (including exit code 2 and no supported
  projects, exit code 3). Findings produce **non-blocking warning annotations** and a warning in the job summary;
  GitHub Actions has no warning job conclusion, so a findings-only job check is successful. Scan errors and incomplete
  scans still fail CI. Open Source uses `--fail-fast` so unresolved projects cannot silently produce a passing partial
  assessment. Resolve the dependency error and rerun to obtain the full findings report; do not bypass coverage with
  `--skip-unresolved` or relax the severity threshold to make the job green.
- Available SARIF reports are uploaded to GitHub Code Scanning with separate Code and Open Source categories.
  Snyk Code and Open Source run as parallel jobs, gated by the `Snyk Security Scan` job. The `snyk-results-code` and
  `snyk-results-open-source` artifacts retain logs, status files, Open Source JSON, and available SARIF for 14 days, including
  after scan failures. Each scan also writes its result and exit code to the Actions step summary.
- `snyk monitor` uploads a dependency snapshot only on non-PR runs on `main`. PR and non-main manual runs still test,
  but do not overwrite the trusted dashboard snapshot. Monitor failures are operational errors and also fail CI.

Troubleshoot **errors** using the saved logs and runtime versions printed in the preparation step. Findings require
dependency or source remediation; fixing the workflow alone does not resolve genuine vulnerabilities.

### Trivy Container Image Scanning

The workflow (`.github/workflows/trivy.yml`) scans container images for known vulnerabilities in operating system
packages and bundled binaries, which Snyk's source dependency scan does not cover. It runs weekly, on manual dispatch,
in merge queues, and on pull requests and pushes to `main` that change an image pin or the scan itself.

- It scans the observability stack (`compose/obs.yml`), the image each final Dockerfile stage under `services/` and
  `utils/` starts from, and the Docker CLI image whose binaries the orchestrator ships. It does not build and scan
  the application images, and build-stage images are out of scope.
- Only high and critical vulnerabilities with a fixed version are reported. They are **non-blocking warnings**: package
  matches, not proven exploits. An image that could not be scanned fails the check.
- A local Docker action pins the `aquasec/trivy` image by digest, and Renovate waits three days before proposing a new
  release. The upstream `trivy-action` is not used, because its tags were
  [hijacked in March 2026](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23).
- The scan job has no secrets and a read-only token, runs as UID/GID 65532 and pulls images from their registries, not
  through the Docker socket. Pulls are anonymous, so a Docker Hub rate limit can fail a run; rerun it later.
- Complete scans of `main` upload to GitHub Code Scanning under the `trivy-images` category from a separate job. Pull
  requests report in the job summary and the `trivy-results` artifact (14 days) only.
- Alloy is held below 1.11 (see `compose/obs.yml`), so its findings stay open until that hold is lifted.
- Trivy cannot see libraries shaded into a single jar, such as those inside the OpenTelemetry Java agent.

### Checkov Configuration Scanning

The workflow (`.github/workflows/checkov.yml`) scans GitHub Actions workflows and source Dockerfiles in
independent jobs on pull requests, merge queues, pushes to `main`, manual dispatch, and a weekly schedule.
It uses a local Docker action with Checkov pinned by image digest and requires no API key.
The local action invokes the Checkov executable directly. The older `bridgecrewio/checkov-action`
v12.1347.0 shell wrapper exports its full output as `CHECKOV_RESULTS`,
which can exceed Linux environment limits and prevent report uploads and checkout cleanup from starting.
Reports remain on disk and scan output stays in the log; no report content is exported as a job variable.
Docker Compose is not scanned: it is not a supported Checkov framework. `scripts/ci/compose-policy.test.mjs`
covers it instead. Workflow Quality runs that test on every PR: only the services in its `approvedHostAccess` list may
be privileged, share a host namespace, share another service's namespaces or volumes, add capabilities or devices, build
with extra privileges, or mount the Docker socket (Alloy and the orchestrator today). Every image must have a version and
a digest, including images mounted as volumes or used as build contexts; only a service's own image is exempt, if it has
a `build` section and a pull policy that never pulls. The test reads the files through
`docker compose config`, so it needs the Docker CLI but no running daemon.

- Findings from enabled rules and scanner errors fail the check; there is no soft-fail setting or baseline.
- The scanner runs as UID/GID 65532 with a temporary home. The job grants that UID write access to the report
  directory alone through an ACL; source files keep their checkout permissions.
- `.github/checkov.yml` contains two user-approved repository-wide rule exclusions. `CKV_DOCKER_2`
  is excluded because image healthchecks are not required for this benchmark lab; existing optional
  healthchecks remain in place. `CKV_DOCKER_7` is excluded because Checkov checks literal
  `FROM ${IMAGE_*}` text without resolving versioned argument defaults.
- `scripts/ci/dockerfile-policy.test.mjs` enforces image versioning instead. It checks the Dockerfiles the
  Hadolint workflow lists (its `git ls-files` pathspec, plus untracked files locally) and rejects `latest`
  (including an omitted tag), unresolved arguments and malformed digests, in every image a build pulls:
  `FROM`, `COPY --from` and `RUN --mount=from`. Workflow Quality runs this test on every PR and merge queue.
  Reassess the exclusions if deployment requirements or Checkov's argument handling change.
- The test does not parse Dockerfiles itself. `.github/dockerfile-resolver` runs BuildKit's own Dockerfile
  frontend, without running any build step, and reports what a build would use: each stage's resulting
  user, every image reference it looks up (including base-image configuration read from their registries),
  the frontend's check warnings and any checks a `# check=skip=...` directive or comment turns off, which
  the test rejects. It reads the Dockerfiles on standard input and opens no paths, and looks images up only
  in the registries `.hadolint.yaml` trusts, failing any other before a request is sent. Its `go.mod` pins a
  BuildKit release whose frontend code is the exact `docker/dockerfile` release every `# syntax` line pins,
  and the test fails when they disagree; Renovate updates the two in one PR. The test therefore needs Go and
  network access to the trusted registries.
- These lookups are anonymous, which Docker Hub limits per runner IP. Configure the repository secrets
  `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` (a token with the **Public Repo Read-only** permission) so the
  resolver can log in when Docker Hub answers 429. It sends them to Docker Hub alone. Fork PRs receive neither,
  and Dependabot PRs read only Dependabot secrets, so add both there too to cover them.
- `.github/checkov.yml` excludes generated dependency/build directories while keeping source Dockerfiles
  and `.github` workflows in scope. External module and platform metadata downloads are disabled.
- Each framework retains its available SARIF report in `checkov-github_actions` or `checkov-dockerfile`
  artifacts for 14 days, including after a scan failure. A missing report also fails the check.
- Reports upload to GitHub Code Scanning under separate framework categories. Fork and Dependabot PRs
  still scan and retain artifacts, but skip that upload because their tokens cannot write security events.

Review findings in the scan log, artifacts, or Security tab. A passing workflow requires completion of
both framework jobs; configure both checks as required in branch protection if they should block merges.

### Hadolint Dockerfile Linting

The workflow (`.github/workflows/hadolint.yml`) lints every tracked Dockerfile (`Dockerfile`, `Dockerfile.*`
and `*.Dockerfile`, found with `git ls-files`) on pull requests, merge queues, pushes to `main`, and manual
dispatch. Hadolint checks Dockerfile instructions and, through its embedded ShellCheck, the shell in `RUN`
instructions; Checkov covers container security policy. The workflow has no path filter, so a new image is
linted without a workflow change.

- A local Docker action pins the `hadolint/hadolint` Debian image by digest; Renovate updates the version and
  digest together. It runs as UID/GID 65532 with a temporary home. The job grants that UID write access to
  the report directory alone through an ACL; source files keep their checkout permissions.
- The entrypoint (`.github/actions/hadolint/lint.sh`) rejects absolute, parent-relative, option-like, missing
  and linked paths, and an empty or truncated file list, before the linter runs. It lints all files in one run
  that writes SARIF, then prints the same findings readably for the log.
- `.hadolint.yaml` at the repository root sets `failure-threshold: style`: every finding fails the check, as do
  parse errors and a missing report. Editors and local Hadolint runs read the same file.
- The configuration has no repository-wide exclusions. An exception is an inline `# hadolint ignore=<rule>`
  pragma on the line above one instruction, with a comment line above it that gives the reason. The only
  ones are `DL3018` on wrk2's two `apk add` instructions: wrk2 compiles from source against Alpine packages,
  and Alpine keeps only the newest build of each package, so exact versions would break rebuilds.
  `scripts/ci/dockerfile-policy.test.mjs` rejects unexplained, file-wide or centrally duplicated pragmas and
  pins the configuration keys, threshold and empty exclusion list.
- Downloads use the `curl` that the stage's image already ships, so nothing is installed, and `sha256sum -c`
  checks the bytes against a reviewed pin before use. The Java agent stage reuses the build stage's Maven
  image. `ADD` is not used: Checkov's `CKV_DOCKER_4` rejects it.
- Every stage ends as a numeric user (`UID` or `UID:GID`), so a runtime such as Kubernetes `runAsNonRoot`
  can verify it, and the final stage is not UID 0. Hadolint's `DL3066` cannot see a `USER` held in a
  variable, so the policy test takes each stage's user from BuildKit's frontend, through `ARG`, `ENV`,
  stage inheritance and the base image's own `USER`. Name every stage but the last (`AS <name>`): the
  frontend resolves a stage on its own only by name.
- `trustedRegistries` in `.hadolint.yaml` is the registry allowlist for base images. Hadolint's `DL3026` skips
  images held in build arguments, so the policy test resolves those defaults and checks them against the same list.
- The job creates `hadolint-results` with `mkdir` (no `-p`), so a committed symlink at that path fails the job,
  and retention and upload run only after that step succeeds. `lint.sh` also rejects any path that passes through
  a symbolic link.
- The SARIF report is retained in the `hadolint-results` artifact for 14 days, including after a failure, and
  uploads to GitHub Code Scanning under the `hadolint` category. Fork and Dependabot PRs still lint and retain
  the artifact, but skip that upload because their tokens cannot write security events.

Run the same linter, configuration and file list locally from the repository root:

```bash
docker build -t obbench-hadolint .github/actions/hadolint
git ls-files -z -- ':(glob)**/Dockerfile' ':(glob)**/Dockerfile.*' ':(glob)**/*.Dockerfile' \
  | xargs -0 docker run --rm --network none -v "$PWD:/github/workspace:ro" -w /github/workspace \
      --entrypoint hadolint obbench-hadolint --config .hadolint.yaml --
```

The local run prints findings and exits non-zero on any of them. It runs without a network, so nothing in the
mounted checkout, such as `.git/config`, can leave the machine. It mounts the checkout read-only and writes no
SARIF report, so the linter's UID 65532 needs no write access to the host checkout. That keeps it working with
rootful and rootless Docker and Docker Desktop alike.

### Semgrep Static Analysis

The workflow (`.github/workflows/semgrep.yml`) runs `semgrep ci` on pull requests, merge queues, pushes to
`main`, manual dispatch, and a weekly schedule. Configure the repository secret `SEMGREP_APP_TOKEN` to enable it;
rules and blocking policies are managed in Semgrep AppSec Platform rather than in the repository.
Runs without the token (fork and Dependabot pull requests) explicitly skip scanning; a skipped run is not a
security assessment.

- A local Docker action pins the `semgrep/semgrep` non-root image by digest, mirroring the Checkov action.
  It runs with a temporary home and trusts only the mounted workspace for Git through process environment,
  without writing global configuration. Renovate updates the image version and digest together.
- `semgrep ci` fetches pull request commits into `.git` and, on a clean tree, scans the PR baseline by running
  `git reset --hard` to the merge base in place and then back to the head. The job therefore grants the scanner's
  UID (read from the action's numeric `USER`) write access to the checkout through ACLs. Nothing is made
  world-writable, and ownership and modes for other users are unchanged.
- Pull requests check out the PR head rather than the synthetic merge commit, so Semgrep does not switch the workspace
  itself. They run diff-aware scans and report only new findings, using full local history for the merge base.
  Pushes, merge queues, manual and scheduled runs scan the full tracked tree.
- Findings blocked by platform policy fail the scan step. `--no-suppress-errors` also fails it on scanner or
  platform errors instead of Semgrep's default successful exit.
- A final gate (`scripts/scanners/semgrep-report.mjs`) fails the check on every unsuppressed finding in the SARIF
  report, including those the platform policy only monitors or comments on, and lists them in the job summary with
  error annotations. A missing or malformed report (not SARIF 2.1.0, or a run without results or a named
  `tool.driver`) or an incomplete scan (a failed invocation or an error-level scanner notification) also fails; it is
  never shown as clean.
  Prefer fixing the flagged code. Suppress a verified false positive in source with a justified `nosemgrep`
  (layout checked by `npm run check --prefix scripts/quality`) or triage it in Semgrep AppSec Platform. GitHub
  Code Scanning does not apply the SARIF in-source suppression, so the matching alert still needs a scoped dismissal.
- The token is supplied only to the scan step. The SARIF report is retained in the `semgrep-results` artifact for
  14 days, including after failures, and is uploaded to GitHub Code Scanning under the `semgrep` category.

## Runtime Security

### Java Security Manager

While not currently enabled, Java Security Manager can be configured for:
- Restricted file system access
- Network permission controls
- Reflection restrictions

### JVM Security Flags

Applied security-related JVM flags:
```bash
-Djava.security.egd=file:/dev/./urandom  # Better entropy source
-XX:+ExitOnOutOfMemoryError              # Fail fast on OOM
```

## Observability Stack Security

### Grafana Security

Default credentials should be changed in production:
- Current: `a/a` (for local development only)
- Production: Use strong passwords and consider OAuth integration

### Data Retention

- Metrics, logs, and traces have configured retention periods
- Old data is automatically cleaned up
- Consider data privacy regulations (GDPR, etc.)

## Third-party licenses

This repository is Apache-2.0 licensed.

When you build or run the stack, Docker may pull/build third-party container images and dependencies that are governed by their own licenses.

In particular, native-image builds may use `container-registry-frankfurt.oracle.com/graalvm/native-image:{{JAVA_MAJOR_VERSION}}.{{JAVA_MINOR_PATCH_VERSION}}-ol9`. If you use those images, you are responsible for reviewing and complying with Oracle’s license terms.

## Security Checklist

Before deploying to production:

- [ ] Change all default passwords
- [ ] Configure TLS/SSL for external connections
- [ ] Review and restrict container capabilities
- [ ] Implement network policies
- [ ] Configure proper authentication and authorization
- [ ] Set up regular security scanning
- [ ] Implement rate limiting
- [ ] Configure CORS policies appropriately
- [ ] Review and update dependencies
- [ ] Implement audit logging
- [ ] Set up security monitoring and alerting
- [ ] Perform penetration testing
- [ ] Review access controls

## Incident Response

In case of a security incident:

1. **Identify**: Determine scope and impact
2. **Contain**: Isolate affected systems
3. **Eradicate**: Remove threat and vulnerabilities
4. **Recover**: Restore systems to normal operation
5. **Learn**: Document and improve processes

## Reporting Security Issues

If you discover a security vulnerability in the repository content:

- Please open a GitHub issue with a minimal repro and no secrets.
- If the issue involves credentials or sensitive information, redact it and provide a safe description.

## References

- [OWASP Top 10](https://owasp.org/www-project-top-ten/)
- [Docker Security Best Practices](https://docs.docker.com/engine/security/)
- [Spring Boot Security](https://spring.io/guides/gs/securing-web/)
- [Quarkus Security](https://quarkus.io/guides/security)
- [CIS Docker Benchmark](https://www.cisecurity.org/benchmark/docker)

## Compliance

This project follows industry-standard security practices but is designed for:
- ✅ Local development and benchmarking
- ✅ Testing and evaluation
- ⚠️ Production deployment (requires additional hardening)

For production deployment, additional security measures should be implemented based on your specific requirements and compliance needs.
