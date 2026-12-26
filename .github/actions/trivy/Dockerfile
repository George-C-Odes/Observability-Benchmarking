# Pin the scanner by digest; Renovate updates the version and digest together.
# The upstream trivy-action is not used: its tags were hijacked in March 2026
# (GHSA-69fq-xp46-6x23), while images referenced by digest were unaffected.
FROM aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36
COPY scan.sh /usr/local/lib/trivy-action/scan.sh
# Keep it numeric: the workflow reads this UID to grant report-directory access
# to this user alone. A non-root user also cannot open the Docker socket that
# the runner mounts into every container action.
USER 65532:65532
# Actions supplies its own HOME; use a writable temporary home for the scanner.
ENTRYPOINT ["/usr/bin/env", "HOME=/tmp", "/bin/sh", "/usr/local/lib/trivy-action/scan.sh"]
