# Pin the linter by digest; Renovate updates the version and digest together.
# The Debian variant supplies the bash that lint.sh needs; the scratch image has no shell.
FROM hadolint/hadolint:v2.17.0-debian@sha256:60a367c4f6679361127a2ab02bf783bbcea8f08bc6abc244416824423861c92b
COPY lint.sh /usr/local/lib/hadolint-action/lint.sh
# Keep it numeric: the workflow reads this UID to grant report-directory access
# to this user alone.
USER 65532:65532
# Actions supplies its own HOME; use a writable temporary home for the linter.
ENTRYPOINT ["/usr/bin/env", "HOME=/tmp", "/bin/bash", "/usr/local/lib/hadolint-action/lint.sh"]
