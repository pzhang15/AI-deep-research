#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

ENV_FILE="${PRINCIPIA_ENV_FILE:-$HOME/.principia/mac-mini.env}"
if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

cd "$REPO_ROOT"
mkdir -p "$REPO_ROOT/data" "$REPO_ROOT/data/backups" "$REPO_ROOT/data/lake"

# On macOS, wrap the background compute worker with `caffeinate -i` so Apple Silicon never idle-sleeps mid-job
if [[ "$(uname -s)" == "Darwin" ]] && command -v caffeinate >/dev/null 2>&1; then
  exec caffeinate -i uv run python -m ai_deep_research.worker
else
  exec uv run python -m ai_deep_research.worker
fi
