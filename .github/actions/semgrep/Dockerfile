# Pin the scanner by digest; Renovate updates the version and digest together.
# The nonroot variant matches the version currently published as latest-nonroot.
FROM semgrep/semgrep:1.190.0-nonroot@sha256:450e7629f8bf35e13a25f1a0824c8cfebdebd08e7325823d8ac2cc8be189de45
# The image's own semgrep user. Keep it numeric: the workflow reads this UID
# to grant workspace access to this user alone.
USER 1000:1000
# Actions supplies its own HOME; use a writable temporary home for the scanner.
# The checkout is owned by the runner UID, so trust only the mounted workspace
# for Git without writing any global configuration.
ENTRYPOINT ["/usr/bin/env", "HOME=/tmp", "GIT_CONFIG_COUNT=1", "GIT_CONFIG_KEY_0=safe.directory", "GIT_CONFIG_VALUE_0=/github/workspace", "semgrep"]
