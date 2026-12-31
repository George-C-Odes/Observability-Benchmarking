# Pin the linter by digest; Renovate updates the version and digest together.
# The Debian variant supplies the bash that lint.sh needs; the scratch image has no shell.
FROM hadolint/hadolint:v2.20.0-debian@sha256:e80362ee79847a065ac8055b4142aaaf6cc49e1105bef45ffc0347c69fc2bacb
COPY lint.sh /usr/local/lib/hadolint-action/lint.sh
# Keep it numeric: the workflow reads this UID to grant report-directory access
# to this user alone.
USER 65532:65532
# Actions supplies its own HOME; use a writable temporary home for the linter.
ENTRYPOINT ["/usr/bin/env", "HOME=/tmp", "/bin/bash", "/usr/local/lib/hadolint-action/lint.sh"]
