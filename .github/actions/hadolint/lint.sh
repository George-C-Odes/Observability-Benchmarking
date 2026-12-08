#!/usr/bin/env bash
# Lint every Dockerfile in a NUL-separated list with one Hadolint run, write
# SARIF, then print the same findings in readable form for the job log.
# The SARIF run's exit status decides the result; .hadolint.yaml sets the
# failure threshold.
set -euo pipefail

if (($# != 3)); then
  echo '::error::Usage: lint.sh <config> <NUL-separated Dockerfile list> <SARIF output>' >&2
  exit 2
fi
config=$1
list=$2
sarif=$3

for path in "$config" "$list" "$sarif"; do
  case "$path" in
    '' | /* | -* | .. | ../* | */.. | */../*)
      echo "::error::Expected a workspace-relative path: $path" >&2
      exit 2
      ;;
  esac
done
if [[ ! -f $config || -L $config ]]; then
  echo "::error file=$config::Hadolint configuration is missing or not a regular file." >&2
  exit 2
fi
if [[ ! -f $list || -L $list ]]; then
  echo "::error file=$list::Dockerfile list is missing or not a regular file." >&2
  exit 2
fi

dockerfiles=()
while IFS= read -r -d '' dockerfile; do
  case "$dockerfile" in
    /* | -* | .. | ../* | */.. | */../*)
      echo "::error::Expected a workspace-relative Dockerfile path: $dockerfile" >&2
      exit 2
      ;;
  esac
  if [[ ! -f $dockerfile || -L $dockerfile ]]; then
    echo "::error::Listed Dockerfile is missing or not a regular file: $dockerfile" >&2
    exit 2
  fi
  dockerfiles+=("$dockerfile")
done <"$list"
# A final entry without its NUL terminator means a truncated list.
if [[ -n $dockerfile ]]; then
  echo "::error file=$list::Dockerfile list must end with a NUL terminator." >&2
  exit 2
fi
if ((${#dockerfiles[@]} == 0)); then
  echo "::error file=$list::No Dockerfiles to lint." >&2
  exit 2
fi

rm -f -- "$sarif"
echo "$(hadolint --version): linting ${#dockerfiles[@]} Dockerfiles with $config"
status=0
hadolint --config "$config" --format sarif --output "$sarif" -- "${dockerfiles[@]}" || status=$?
if [[ ! -s $sarif ]]; then
  echo "::error::Hadolint wrote no SARIF report (exit $status)." >&2
  exit $((status == 0 ? 2 : status))
fi

# Readable copy for the log, including fork runs that cannot upload SARIF.
# --no-fail keeps findings from masking the SARIF status; scanner errors still fail.
log_status=0
hadolint --config "$config" --no-color --no-fail -- "${dockerfiles[@]}" || log_status=$?
if ((status == 0 && log_status != 0)); then
  status=$log_status
fi
if ((status == 0)); then
  echo "Hadolint: no findings in ${#dockerfiles[@]} Dockerfiles."
fi
exit "$status"
