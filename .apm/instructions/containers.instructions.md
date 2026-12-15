---
description: "Keep Dockerfiles multi-stage, minimal, and non-root"
applyTo: "**/Dockerfile, **/Dockerfile.*, **/*.Dockerfile"
---

# Container Images

- Multi-stage builds (builder → runtime); no build tools, sources, or package caches in the final stage (`dnf clean all`, `apt-get clean`, `rm -rf /var/cache/...`).
- Runtime stages run as a numeric non-root user (UID 65532 for Java, Django and distroless Go; 1001 for the dashboard); never `USER root`.
- Reuse the base images sibling Dockerfiles already use (Maven, Corretto/Temurin, Oracle GraalVM native-image, golang, distroless, alpine, `python:*-slim`). Do not introduce unvetted registries; follow the sibling's version build-arg or digest pinning.
- File permissions: JARs `0640`, directories `g+rX,o-rwx`. No secrets in layers. Keep health checks.

## Validate

`npm ci --prefix scripts/ci --ignore-scripts --no-audit --no-fund && node --test scripts/ci/dockerfile-policy.test.mjs` enforces parts of this contract; extend it when the contract changes. It builds `.github/dockerfile-resolver`, which resolves each Dockerfile with BuildKit's own frontend, so it needs the Go version in that `go.mod` and access to the trusted registries. Name every stage but the last, pin `# syntax` to the exact `docker/dockerfile` release (`1.N.P`) by digest, and do not skip checks with `# check` directives or comments.

Hadolint (`.hadolint.yaml`, `.github/workflows/hadolint.yml`) lints every tracked Dockerfile and fails on any finding. Fix findings rather than suppressing them: download with a `curl` the image already ships and check a pinned SHA-256 with `sha256sum -c`, rather than installing a package or using `ADD` (Checkov `CKV_DOCKER_4`), and set `USER` to a numeric UID:GID, directly or through `ARG` and `ENV`. A deliberate exception is a `# hadolint ignore=<rule>` pragma directly above one instruction, under a comment line giving the reason. Run it locally with the commands in `docs/SECURITY.md` (Hadolint Dockerfile Linting); base images must come from its `trustedRegistries`.

Checkov (`.github/workflows/checkov.yml`) also scans every Dockerfile with `.github/checkov.yml` and fails on any enabled rule, so a change that clears Hadolint must pass Checkov too. From the repository root, with the image pinned in `.github/actions/checkov/Dockerfile`:

```bash
docker build -t obbench-checkov .github/actions/checkov
docker run --rm -e CKV_IGNORE_HIDDEN_DIRECTORIES=false -v "$PWD:/src:ro" -w /tmp obbench-checkov --directory /src --framework dockerfile --config-file /src/.github/checkov.yml --compact --quiet
```

Checkov skips hidden directories by default; the variable keeps the action Dockerfiles under `.github/` in the scan, as CI does. The working directory `/tmp` receives the report file that the config writes. In Git Bash, prefix the command with `MSYS_NO_PATHCONV=1` and mount `$(pwd -W)` instead of `$PWD`.
