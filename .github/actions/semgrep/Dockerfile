# Pin the scanner by digest; Renovate updates the version and digest together.
# The nonroot variant matches the version currently published as latest-nonroot.
FROM semgrep/semgrep:1.189.0-nonroot@sha256:53864f6c866bafe12fb1563940bae79512eef9fa910c5ffd560cb9465ca3a34e
# The image's own semgrep user. Keep it numeric: the workflow reads this UID
# to grant workspace access to this user alone.
USER 1000:1000
# Actions supplies its own HOME; use a writable temporary home for the scanner.
# The checkout is owned by the runner UID, so trust only the mounted workspace
# for Git without writing any global configuration.
ENTRYPOINT ["/usr/bin/env", "HOME=/tmp", "GIT_CONFIG_COUNT=1", "GIT_CONFIG_KEY_0=safe.directory", "GIT_CONFIG_VALUE_0=/github/workspace", "semgrep"]
