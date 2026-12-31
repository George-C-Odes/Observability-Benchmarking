#!/usr/bin/env bash
# Install the toolchains pinned in compose/.env on a Claude Code on the web VM (root, Ubuntu 24.04,
# "Limited" network with package managers allowed). Run it from the environment's Setup script, which
# is cached; session-start.sh runs it per session when the setup script has not, then installs the
# branch's dependencies.
# Every download comes from a host on the default allowlist and is checksum-verified or apt-signed.
# Writes /opt/agent-tools/env.sh, which session-start.sh loads into every session.
set -uo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root" || exit 1
tools=/opt/agent-tools
mkdir -p "$tools"
env_file="$tools/env.sh"
: > "$env_file"
failed=()

# Record a directory for later sessions and use it for the rest of this script.
use_path() {
  printf "export PATH=%q:\"\$PATH\"\n" "$1" >> "$env_file"
  export PATH="$1:$PATH"
}

pin() {
  # compose/.env uses `KEY: value` lines; KEY is a fixed literal at every call site.
  awk -v key="$1" -F': *' '$1 == key { sub(/\r$/, "", $2); print $2; exit }' compose/.env
}

java_major="$(pin JAVA_MAJOR_VERSION)"
node_version="$(pin NODE_MAJOR_VERSION).$(pin NODE_MINOR_PATCH_VERSION)"
python_version="$(pin PYTHON_VERSION)"

# JDK from Ubuntu's signed archive (Adoptium is not on the default allowlist).
if apt-get update -qq && apt-get install -y -qq --no-install-recommends "openjdk-$java_major-jdk-headless"; then
  java_home="/usr/lib/jvm/java-$java_major-openjdk-$(dpkg --print-architecture)"
  printf 'export JAVA_HOME=%q\n' "$java_home" >> "$env_file"
  use_path "$java_home/bin"
else
  failed+=("JDK $java_major (apt openjdk-$java_major-jdk-headless)")
fi

# Node.js from nodejs.org, verified against the release's published SHA-256 list.
# The official Linux binaries link against libatomic, which minimal Ubuntu images omit.
node_dir="$tools/node-v$node_version"
node_archive="node-v$node_version-linux-x64.tar.xz"
if [[ "$(uname -m)" == x86_64 ]] \
  && apt-get install -y -qq --no-install-recommends libatomic1 \
  && curl --fail --silent --show-error --location --proto '=https' --max-time 300 \
    -o "$tools/$node_archive" "https://nodejs.org/dist/v$node_version/$node_archive" \
  && curl --fail --silent --show-error --location --proto '=https' --max-time 60 \
    -o "$tools/SHASUMS256.txt" "https://nodejs.org/dist/v$node_version/SHASUMS256.txt" \
  && (cd "$tools" && grep " $node_archive\$" SHASUMS256.txt | sha256sum --check --strict) \
  && mkdir -p "$node_dir" && tar -xJf "$tools/$node_archive" -C "$node_dir" --strip-components=1; then
  use_path "$node_dir/bin"
else
  failed+=("Node.js $node_version (nodejs.org)")
fi
rm -f "$tools/$node_archive" "$tools/SHASUMS256.txt"

# Python: keep the image's interpreter when it is the pinned release. Otherwise install it through the
# preinstalled uv (python-build-standalone releases on GitHub). An older uv may not know a recent patch
# release, so fall back to its newest build of the pinned minor, which setup.sh accepts.
python_minor="${python_version%.*}"
python_current="$("python$python_minor" -c 'import platform; print(platform.python_version())' 2>/dev/null || true)"
if [[ "$python_current" == "$python_version" ]]; then
  echo "Python $python_version: preinstalled"
elif command -v uv >/dev/null 2>&1 \
  && { uv python install "$python_version" && python_bin="$(uv python find "$python_version")" \
    || { uv python install "$python_minor" && python_bin="$(uv python find "$python_minor")"; }; }; then
  use_path "$(dirname "$python_bin")"
else
  failed+=("Python $python_minor (uv python install)")
fi

# Go: the go.mod toolchain line makes the preinstalled go fetch the pinned release from proxy.golang.org.
(cd services/go/enhanced && go version) || failed+=("Go toolchain from services/go/enhanced/go.mod")

# Linters, from the same verified pins CI uses.
if RUNNER_TEMP="$tools" GITHUB_PATH=/dev/null bash scripts/ci/install-workflow-tools.sh; then
  use_path "$tools/workflow-tools"
else
  failed+=("actionlint and shellcheck")
fi
lock="$(node scripts/ci/release-lock.mjs golangci-lint)"
lint_version="$(sed -n 's/^version=//p' <<< "$lock")"
if [[ -n "$lint_version" ]] && DOWNLOAD_URL="$(sed -n 's/^url=//p' <<< "$lock")" FALLBACK_URL="$(sed -n 's/^fallback_url=//p' <<< "$lock")" \
  EXPECTED_SHA256="$(sed -n 's/^sha256=//p' <<< "$lock")" MAX_TIME=120 RUNNER_TEMP="$tools" \
  OUTPUT_FILE="$tools/golangci-lint.tar.gz" bash .github/actions/download-verified/download.sh \
  && mkdir -p "$tools/golangci-lint" \
  && tar -xzf "$tools/golangci-lint.tar.gz" -C "$tools/golangci-lint" --strip-components=1 \
    "golangci-lint-$lint_version-linux-amd64/golangci-lint"; then
  use_path "$tools/golangci-lint"
else
  failed+=("golangci-lint $lint_version")
fi
rm -f "$tools/golangci-lint.tar.gz"

echo "Toolchain environment written to $env_file:"
cat "$env_file"
if ((${#failed[@]})); then
  echo "Failed (the session reports these checks as unavailable):"
  printf '  ! %s\n' "${failed[@]}"
  exit 1
fi
