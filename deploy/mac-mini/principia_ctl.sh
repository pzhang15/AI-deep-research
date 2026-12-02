#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${PRINCIPIA_ENV_FILE:-$HOME/.principia/mac-mini.env}"
LOG_DIR="$HOME/Library/Logs/Principia"
LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"

if [[ -f "$ENV_FILE" ]]; then
  # shellcheck disable=SC1090
  source "$ENV_FILE"
fi

CMD="${1:-status}"

case "$CMD" in
  status)
    curl -fsS "http://127.0.0.1:${API_PORT:-8000}/api/system/ping" && echo ""
    if [[ "$(uname -s)" == "Darwin" ]]; then
      launchctl print "gui/$(id -u)/ai.principia.backend" | head -n 25 || true
    fi
    ;;
  logs)
    tail -n 80 -f "$LOG_DIR/backend.out.log" "$LOG_DIR/backend.err.log" "$LOG_DIR/ota.out.log"
    ;;
  ota-now)
    bash "$SCRIPT_DIR/ota_watcher.sh"
    ;;
  restart)
    if [[ "$(uname -s)" == "Darwin" ]]; then
      launchctl kickstart -k "gui/$(id -u)/ai.principia.backend"
      echo "Restarted ai.principia.backend"
    fi
    ;;
  pairing-code)
    ENDPOINT="http://$(hostname):${API_PORT:-8000}"
    echo "principia://connect?endpoint=${ENDPOINT}&token=${PRINCIPIA_API_TOKEN:-}"
    ;;
  uninstall)
    if [[ "$(uname -s)" == "Darwin" ]]; then
      launchctl bootout "gui/$(id -u)" "$LAUNCH_AGENTS_DIR/ai.principia.backend.plist" >/dev/null 2>&1 || true
      launchctl bootout "gui/$(id -u)" "$LAUNCH_AGENTS_DIR/ai.principia.ota-watcher.plist" >/dev/null 2>&1 || true
    fi
    rm -f "$LAUNCH_AGENTS_DIR/ai.principia.backend.plist" "$LAUNCH_AGENTS_DIR/ai.principia.ota-watcher.plist"
    echo "Uninstalled Principia launchd agents (data/research.db and ~/.principia/mac-mini.env preserved)."
    ;;
  *)
    echo "Usage: $0 {status|logs|ota-now|restart|pairing-code|uninstall}"
    exit 1
    ;;
esac
