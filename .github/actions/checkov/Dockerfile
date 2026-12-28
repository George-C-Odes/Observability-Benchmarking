# Pin the scanner independently of the upstream GitHub Action wrapper.
FROM bridgecrew/checkov:3.4.18@sha256:b491df0a7df0000662db0480057b868d50c12318874a800043d8f3e80c80f0ac
USER 65532:65532
# Actions supplies its own HOME; use a writable temporary home for the scanner.
ENTRYPOINT ["/usr/bin/env", "HOME=/tmp", "/usr/local/bin/checkov"]
