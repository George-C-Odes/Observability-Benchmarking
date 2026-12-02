#!/usr/bin/env bash
# Download a pinned archive and verify its SHA-256 before any caller uses it.
# Inputs arrive through the environment only; see action.yml. With
# --validate-only it checks the inputs and destination, then exits without writing.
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
[[ -n "${RUNNER_TEMP:-}" && "${OUTPUT_FILE:-}" == "$RUNNER_TEMP"/* && "$OUTPUT_FILE" != *..* && "$OUTPUT_FILE" != */ ]] \
  || fail 'output must be an absolute file path under RUNNER_TEMP without "..".'
[[ -d "$RUNNER_TEMP" ]] || fail 'RUNNER_TEMP must be an existing directory.'
# Check every directory between RUNNER_TEMP and the file before creating any of
# them: mkdir -p and curl would otherwise follow a linked component outside it.
IFS='/' read -r -a components <<< "${OUTPUT_FILE#"$RUNNER_TEMP"/}"
(( ${#components[@]} >= 1 )) || fail 'output must name a file under RUNNER_TEMP.'
current=$RUNNER_TEMP
for component in "${components[@]:0:${#components[@]}-1}"; do
  [[ -n "$component" && "$component" != . ]] || fail 'output must not contain empty or "." path components.'
  current+="/$component"
  [[ ! -L "$current" ]] || fail 'output directories must not be symbolic links.'
  [[ ! -e "$current" || -d "$current" ]] || fail 'output directories must be directories.'
done
file_name=${components[${#components[@]}-1]}
[[ -n "$file_name" && "$file_name" != . ]] || fail 'output must name a file under RUNNER_TEMP.'
[[ ! -L "$OUTPUT_FILE" ]] || fail 'output must not be a symbolic link.'
[[ ! -e "$OUTPUT_FILE" || -f "$OUTPUT_FILE" ]] || fail 'output must be a regular file.'
# The action runs this preflight before restoring a cache entry, so a cache
# restore can never write through a link either.
case "${1:-}" in
  '') ;;
  --validate-only) exit 0 ;;
  *) fail 'Unknown argument.' ;;
esac

mkdir -p "$(dirname "$OUTPUT_FILE")"
# Compare resolved paths too, so a linked RUNNER_TEMP or a later swap cannot escape.
real_temp=$(cd "$RUNNER_TEMP" && pwd -P)
real_parent=$(cd "$(dirname "$OUTPUT_FILE")" && pwd -P)
[[ "$real_parent" == "$real_temp" || "$real_parent" == "$real_temp"/* ]] \
  || fail 'output must resolve to a directory under RUNNER_TEMP.'

# One elapsed deadline per source covers every attempt and retry delay.
fetch() {
  timeout --kill-after=5 "$MAX_TIME" curl --fail --silent --show-error --location \
    --retry 3 --retry-all-errors --retry-delay 10 --retry-max-time "$MAX_TIME" \
    --connect-timeout 15 --max-time "$MAX_TIME" \
    --proto '=https' --proto-redir '=https' \
    --header 'Accept: application/octet-stream' \
    --output "$OUTPUT_FILE" "$1"
}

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
