#!/usr/bin/env bash
# Claude Code on the web SessionStart hook: install this branch's locked dependencies with the
# toolchains from cloud-toolchains.sh. .claude/settings.json runs it only when CLAUDE_CODE_REMOTE
# is true, so local sessions and the CI review never execute it.
set -uo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
env_file=/opt/agent-tools/env.sh
# The environment's setup script normally installs the toolchains once and caches them. When it has
# not (no setup script, or a cached run from before the script existed), install them for this session.
if [[ ! -f "$env_file" && "$(id -u)" == 0 ]]; then
  toolchain_log="$(mktemp)"
  started=$SECONDS
  bash "$root/scripts/agent-env/cloud-toolchains.sh" > "$toolchain_log" 2>&1
  echo "Toolchains installed for this session only ($((SECONDS - started))s): the environment's setup script has not run" \
    "cloud-toolchains.sh. Edit and save the setup script (docs/AGENT_KIT.md#cloud-agent-environments) to cache them."
  sed -n '/^Failed/,$p' "$toolchain_log"
fi
if [[ -f "$env_file" ]]; then
  # shellcheck source=/dev/null
  . "$env_file"
  # Exports appended here persist into Claude's Bash tool for the session.
  if [[ -n "${CLAUDE_ENV_FILE:-}" ]]; then cat "$env_file" >> "$CLAUDE_ENV_FILE"; fi
else
  echo "No $env_file: add scripts/agent-env/cloud-toolchains.sh to the environment's setup script (docs/AGENT_KIT.md#cloud-agent-environments)."
fi

log="$(mktemp)"
bash "$root/scripts/agent-env/setup.sh" > "$log" 2>&1
status=$?
# Hook output becomes session context: keep the summary, not the install logs.
sed -n '/^Agent environment ready:/,$p' "$log"
if ((status != 0)); then echo "Full setup log: $log"; fi
exit 0
