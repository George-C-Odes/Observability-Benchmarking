#!/usr/bin/env bash
# Download a pinned archive and verify its SHA-256 before any caller uses it.
# Inputs arrive through the environment only; see action.yml.
set -euo pipefail

fail() {
  echo "::error::$1"
  exit 1
}

[[ "${EXPECTED_SHA256:-}" =~ ^[a-f0-9]{64}$ ]] || fail 'sha256 must be 64 lowercase hex characters.'
# No leading zeros: (( )) would read them as octal.
if [[ ! "${MAX_TIME:-}" =~ ^[1-9][0-9]{1,2}$ ]] || (( MAX_TIME > 600 )); then
  fail 'max-time must be an integer from 10 to 600.'
fi
[[ "${DOWNLOAD_URL:-}" == https://* ]] || fail 'url must use HTTPS.'
[[ -z "${FALLBACK_URL:-}" || "$FALLBACK_URL" == https://* ]] || fail 'fallback-url must use HTTPS.'
# Write only below the runner's temporary directory, never through a link.
[[ -n "${RUNNER_TEMP:-}" && "${OUTPUT_FILE:-}" == "$RUNNER_TEMP"/* && "$OUTPUT_FILE" != *..* ]] \
  || fail 'output must be an absolute path under RUNNER_TEMP without "..".'
[[ ! -L "$OUTPUT_FILE" ]] || fail 'output must not be a symbolic link.'

fetch() {
  curl --fail --silent --show-error --location \
    --retry 3 --retry-all-errors --retry-delay 10 --retry-max-time "$MAX_TIME" \
    --connect-timeout 15 --max-time "$MAX_TIME" \
    --proto '=https' --proto-redir '=https' \
    --header 'Accept: application/octet-stream' \
    --output "$OUTPUT_FILE" "$1"
}

mkdir -p "$(dirname "$OUTPUT_FILE")"
if [[ -f "$OUTPUT_FILE" ]]; then
  echo 'Using the cached archive; verifying it before use.'
elif ! fetch "$DOWNLOAD_URL"; then
  [[ -n "${FALLBACK_URL:-}" ]] || fail 'Download failed and no fallback URL is configured.'
  echo '::warning::Primary download failed; trying the fallback URL.'
  rm -f "$OUTPUT_FILE"
  fetch "$FALLBACK_URL"
fi

# Verify restored and downloaded bytes alike, before extraction or execution.
printf '%s  %s\n' "$EXPECTED_SHA256" "$OUTPUT_FILE" | sha256sum --check --strict
