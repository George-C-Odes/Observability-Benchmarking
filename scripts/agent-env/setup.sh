#!/usr/bin/env bash
# Prepare a cloud coding agent's checkout so it can run the Validate sections in
# .apm/instructions/. One script for every agent environment:
#   Copilot coding agent  .github/workflows/copilot-setup-steps.yml (after CI toolchain actions)
#   Cursor cloud agents   .cursor/environment.json "install"
#   Codex cloud, Claude Code on the web: environment setup script `bash scripts/agent-env/setup.sh`
#
# Installs only locked project dependencies, without npm lifecycle scripts. Toolchains
# come from the host image or CI actions; a missing or mismatched toolchain is reported
# instead of failing, so the agent can say which checks it could not run.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

ready=()
unavailable=()
failed=()

pin() {
  # compose/.env uses `KEY: value` lines; KEY is a fixed literal at every call site.
  awk -v key="$1" -F': *' '$1 == key { sub(/\r$/, "", $2); print $2; exit }' compose/.env
}

# $1 name, $2 expected version prefix, $3 actual version, $4 checks that need it.
toolchain() {
  if [[ -z "$3" ]]; then
    unavailable+=("$1 $2 not installed: skip $4")
    return 1
  fi
  if [[ "$3" != "$2"* ]]; then
    unavailable+=("$1 $3 found, $2 expected: $4 may differ from CI")
  else
    ready+=("$1 $3")
  fi
}

java_major="$(pin JAVA_MAJOR_VERSION)"
node_major="$(pin NODE_MAJOR_VERSION)"
go_version="$(pin GO_VERSION)"
python_minor="$(pin PYTHON_VERSION | cut -d. -f1,2)"

java_actual="$( { java -version 2>&1 || true; } | sed -n '/version "/{s/.*version "\([0-9]*\).*/\1/p;q;}')"
toolchain "JDK" "$java_major" "$java_actual" "Maven checks (mvn verify -B)" || true
if ! command -v mvn >/dev/null 2>&1; then
  unavailable+=("Maven not installed: skip Maven checks outside modules with ./mvnw")
fi

if toolchain "Node.js" "$node_major" "$(node --version 2>/dev/null | sed 's/^v//')" "dashboard and script checks"; then
  for package in utils/nextjs-dash scripts/quality scripts/pages scripts/ci; do
    if npm ci --prefix "$package" --ignore-scripts --no-audit --no-fund; then
      ready+=("npm dependencies: $package")
    else
      failed+=("npm ci in $package")
    fi
  done
fi

# Inside a module, Go switches to the go.mod toolchain (GOTOOLCHAIN=auto), fetching it from
# proxy.golang.org when the installed release is older. Accept only a real Go version: some images put
# an unrelated `go` (a board game) on PATH, whose error text would otherwise count as a version.
go_actual="$(cd services/go/simple && go env GOVERSION 2>/dev/null </dev/null | sed -n 's/^go\([0-9][^ ]*\)$/\1/p' || true)"
if toolchain "Go" "$go_version" "$go_actual" "Go checks"; then
  for module in services/go/simple services/go/enhanced; do
    if (cd "$module" && go mod download); then
      ready+=("Go modules: $module")
    else
      failed+=("go mod download in $module")
    fi
  done
fi
# Images may ship an older golangci-lint, built with a Go release older than go.mod's.
lint_pin="$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' .github/golangci-lint-lock.json)"
lint_actual="$(golangci-lint version --short 2>/dev/null || true)"
toolchain "golangci-lint" "$lint_pin" "$lint_actual" "golangci-lint" || true
for tool in actionlint shellcheck; do
  command -v "$tool" >/dev/null 2>&1 || unavailable+=("$tool not installed: skip it and report the gap")
done

# Prefer the pinned minor release when several interpreters are installed.
python_command="$(command -v "python$python_minor" || command -v python3 || command -v python || true)"
python_actual="$("${python_command:-false}" -c 'import platform; print(platform.python_version())' 2>/dev/null || true)"
python_ready=false
if toolchain "Python" "$python_minor" "$python_actual" "Django and scanner-helper checks"; then
  python_ready=true
  # Outside CI, install into the ignored .venv rather than an externally managed interpreter.
  if [[ -z "${GITHUB_ACTIONS:-}" && -z "${VIRTUAL_ENV:-}" ]]; then
    if "$python_command" -m venv .venv >/dev/null 2>&1; then
      python_command="$root/.venv/bin/python"
      ready+=("Python venv .venv (activate with: . .venv/bin/activate)")
    else
      python_ready=false
      unavailable+=("Python venv module missing: skip Django and scanner-helper checks")
    fi
  fi
fi
if [[ "$python_ready" == true ]]; then
  # The CI installer: hash-locked wheels only, shared pip bootstrap and constraints. The WSGI and ASGI
  # runtime pins agree, so one environment serves both wrappers' manage.py checks and tests, with the
  # shared package installed editable as in the Django coverage workflow.
  django=services/python/django/gunicorn
  if PYTHON_COMMAND="$python_command" EDITABLE=true LOCAL_PROJECT="$django/common" \
    REQUIREMENTS="$(printf '%s\n' "$django"/{WSGI,ASGI}/requirements{,-dev}.txt)" \
    bash .github/actions/install-python-dependencies/install.sh; then
    ready+=("Django runtime and dev requirements, obbench_django_common (editable)")
  else
    failed+=("hash-locked Django requirements and obbench_django_common")
  fi
fi

echo
echo "Agent environment ready:"
if ((${#ready[@]})); then printf '  + %s\n' "${ready[@]}"; else echo '  (nothing)'; fi
if ((${#unavailable[@]})); then
  echo "Unavailable (report these as skipped checks):"
  printf '  - %s\n' "${unavailable[@]}"
fi
# Every install is attempted; a failed one still fails the setup so that it is noticed.
if ((${#failed[@]})); then
  echo "Failed (report the affected checks as skipped):"
  printf '  ! %s\n' "${failed[@]}"
  exit 1
fi
