# Pin the linter by digest; Renovate updates the version and digest together.
# The Debian variant supplies the bash that lint.sh needs; the scratch image has no shell.
FROM hadolint/hadolint:v2.18.0-debian@sha256:ddba402a69425c5b8f2a39e341b37cac51a461a67bce5a78b3f395eb762e515f
COPY lint.sh /usr/local/lib/hadolint-action/lint.sh
# Keep it numeric: the workflow reads this UID to grant report-directory access
# to this user alone.
USER 65532:65532
# Actions supplies its own HOME; use a writable temporary home for the linter.
ENTRYPOINT ["/usr/bin/env", "HOME=/tmp", "/bin/bash", "/usr/local/lib/hadolint-action/lint.sh"]
