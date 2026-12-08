# Pin the linter by digest; Renovate updates the version and digest together.
# The Debian variant supplies the bash that lint.sh needs; the scratch image has no shell.
FROM hadolint/hadolint:v2.16.1-debian@sha256:951bcea0b2477d88ccee6bb87c5b089a2f7820e47a0690ad57ba3e1595124d90
COPY lint.sh /usr/local/lib/hadolint-action/lint.sh
# Keep it numeric: the workflow reads this UID to grant report-directory access
# to this user alone.
USER 65532:65532
# Actions supplies its own HOME; use a writable temporary home for the linter.
ENTRYPOINT ["/usr/bin/env", "HOME=/tmp", "/bin/bash", "/usr/local/lib/hadolint-action/lint.sh"]
