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

if [[ "${PRINCIPIA_AUTO_OTA:-true}" != "true" && "${PRINCIPIA_AUTO_OTA:-1}" != "1" ]]; then
  exit 0
fi

BRANCH="${PRINCIPIA_GIT_BRANCH:-main}"
cd "$REPO_ROOT"

git fetch origin "$BRANCH" --quiet
LOCAL_SHA="$(git rev-parse HEAD)"
REMOTE_SHA="$(git rev-parse "origin/$BRANCH")"

if [[ "$LOCAL_SHA" == "$REMOTE_SHA" ]]; then
  exit 0
fi

echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Principia OTA: updating $LOCAL_SHA -> $REMOTE_SHA on branch $BRANCH"

# 1. Online hot backup of SQLite WAL database
uv run python -c "
from pathlib import Path
from ai_deep_research.ota import create_sqlite_hot_backup
create_sqlite_hot_backup(Path('data/research.db'), Path('data/backups'), '${LOCAL_SHA}')
"

# 2. Fast-forward pull + uv sync + import sanity check (auto-rollback on error)
if ! git merge --ff-only "origin/$BRANCH"; then
  echo "[OTA ERROR] Fast-forward merge failed; keeping $LOCAL_SHA"
  exit 1
fi

if ! uv sync; then
  echo "[OTA ERROR] uv sync failed; rolling back to $LOCAL_SHA"
  git reset --hard "$LOCAL_SHA"
  exit 1
fi

if ! uv run python -c "import ai_deep_research.api.app"; then
  echo "[OTA ERROR] Sanity import failed; rolling back to $LOCAL_SHA"
  git reset --hard "$LOCAL_SHA"
  exit 1
fi

# 3. Kickstart launchd backend service on macOS
if [[ "$(uname -s)" == "Darwin" ]]; then
  launchctl kickstart -k "gui/$(id -u)/ai.principia.backend"
  echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Principia OTA: restarted ai.principia.backend at $REMOTE_SHA"
fi
