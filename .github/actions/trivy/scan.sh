#!/bin/sh
# Scan every image listed in <report directory>/images.txt ("<id> <image>" per
# line, written by scripts/scanners/trivy-images.mjs) and write <id>.json for
# each. Findings do not affect the exit status; an image that could not be
# scanned does. The report step decides what findings mean.
set -eu

cache=/tmp/trivy-cache

# Shared by every call. The empty --config keeps Trivy from loading a trivy.yaml
# from the workspace, which could change what these scans report.
trivy_image() {
  trivy image --config '' --cache-dir "$cache" --no-progress --disable-telemetry --skip-version-check "$@"
}

# One retry covers a dropped connection; a registry rate limit still fails.
retry() {
  "$@" && return 0
  sleep "${TRIVY_RETRY_DELAY:-15}"
  "$@"
}

if [ "${1:-}" = --one ]; then
  directory=$2
  id=$3
  image=$4
  # The in-memory scan cache lets parallel scans share one database directory.
  # --image-src remote keeps Trivy off the Docker socket. Two stalled images in
  # one lane, each retried, must fit the workflow's 20-minute step limit.
  if retry trivy_image --cache-backend memory --skip-db-update --skip-java-db-update \
    --image-src remote --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed \
    --timeout 4m --format json --output "$directory/$id.json" -- "$image" >"$directory/$id.log" 2>&1; then
    echo "Scanned $image"
    exit 0
  fi
  # Drop a partial report, so the report step cannot read it as a result.
  rm -f -- "$directory/$id.json"
  echo "::error title=Trivy scan failed::$image could not be scanned; see $id.log in the trivy-results artifact."
  tail -n 5 "$directory/$id.log"
  exit 1
fi

if [ "$#" -ne 1 ]; then
  echo '::error::Usage: scan.sh <report directory>' >&2
  exit 2
fi
directory=$1
case "$directory" in
  '' | -* | *[!A-Za-z0-9_-]*)
    echo '::error::The report directory must be a plain directory name in the workspace.' >&2
    exit 2
    ;;
  *) ;;
esac
list=$directory/images.txt
if [ -L "$directory" ] || [ ! -d "$directory" ] || [ -L "$list" ] || [ ! -s "$list" ]; then
  echo "::error::$list is missing, empty or a symbolic link." >&2
  exit 2
fi
# xargs splits on blanks and interprets quotes, so accept only plain references.
if grep -Evq '^[0-9]{2} [a-z0-9][A-Za-z0-9._:/@-]*$' "$list"; then
  echo "::error::$list has a line that is not \"<two-digit id> <image reference>\"." >&2
  exit 2
fi

echo "$(trivy --version | head -n 1): scanning $(wc -l <"$list") images."
retry trivy_image --download-db-only
retry trivy_image --download-java-db-only
# xargs exits non-zero when any scan fails, after the remaining scans have run.
xargs -n 2 -P 4 /bin/sh "$0" --one "$directory" <"$list"
