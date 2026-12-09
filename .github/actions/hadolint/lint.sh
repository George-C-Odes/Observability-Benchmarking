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

# Succeeds for a non-empty path inside the workspace: not absolute, not
# option-like, and without a parent-directory component.
is_workspace_relative() {
  case "$1" in
    '' | /* | -* | .. | ../* | */.. | */../*) return 1 ;;
    *) return 0 ;;
  esac
}

# Succeeds when no component of a relative path is a symbolic link, so no
# read, removal or report write can be redirected outside the workspace. A
# path that does not exist yet has no link to follow.
is_unlinked() {
  local rest=$1 prefix=''
  while [[ -n $rest ]]; do
    prefix+=${rest%%/*}
    if [[ -n $prefix && -L $prefix ]]; then
      return 1
    fi
    if [[ $rest != */* ]]; then
      return 0
    fi
    rest=${rest#*/}
    prefix+=/
  done
  return 0
}

# Validate every path before any I/O, including the report's parent directories.
for path in "$config" "$list" "$sarif"; do
  if ! is_workspace_relative "$path"; then
    echo "::error::Expected a workspace-relative path: $path" >&2
    exit 2
  fi
  if ! is_unlinked "$path"; then
    echo "::error::Path must not pass through a symbolic link: $path" >&2
    exit 2
  fi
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
  if ! is_workspace_relative "$dockerfile"; then
    echo "::error::Expected a workspace-relative Dockerfile path: $dockerfile" >&2
    exit 2
  fi
  if ! is_unlinked "$dockerfile"; then
    echo "::error::Dockerfile path must not pass through a symbolic link: $dockerfile" >&2
    exit 2
  fi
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
