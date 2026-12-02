#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
CONFIG_DIR="$HOME/.principia"
ENV_FILE="$CONFIG_DIR/mac-mini.env"
LOG_DIR="$HOME/Library/Logs/Principia"
LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"

BACKEND_PLIST="$LAUNCH_AGENTS_DIR/ai.principia.backend.plist"
OTA_PLIST="$LAUNCH_AGENTS_DIR/ai.principia.ota-watcher.plist"

echo "==> Principia · Mac mini Always-On Backend & OTA Installer"

if ! command -v uv >/dev/null 2>&1; then
  echo "==> Installing uv Python package manager..."
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
fi

mkdir -p "$CONFIG_DIR" "$LOG_DIR" "$LAUNCH_AGENTS_DIR" "$REPO_ROOT/data/backups"

if [[ ! -f "$ENV_FILE" ]]; then
  TOKEN="$(openssl rand -hex 24)"
  NODE_NAME="$(scutil --get ComputerName 2>/dev/null || hostname)"
  cat >"$ENV_FILE" <<EOF
# Principia Mac mini Always-On Node Configuration
API_HOST=0.0.0.0
API_PORT=8000
PRINCIPIA_NODE_NAME="${NODE_NAME}"
PRINCIPIA_API_TOKEN=${TOKEN}
PRINCIPIA_GIT_BRANCH=main
PRINCIPIA_AUTO_OTA=true
# Optional: GEMINI_API_KEY=your_key_here
EOF
  chmod 600 "$ENV_FILE"
  echo "==> Created secure node configuration at $ENV_FILE"
else
  echo "==> Preserving existing node configuration at $ENV_FILE"
fi

# shellcheck disable=SC1090
source "$ENV_FILE"

echo "==> Syncing Python dependencies with uv..."
cd "$REPO_ROOT"
uv sync

chmod +x "$SCRIPT_DIR/run_backend_daemon.sh" "$SCRIPT_DIR/ota_watcher.sh" "$SCRIPT_DIR/principia_ctl.sh"

cat >"$BACKEND_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>ai.principia.backend</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${SCRIPT_DIR}/run_backend_daemon.sh</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${REPO_ROOT}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>3</integer>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/backend.out.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/backend.err.log</string>
</dict>
</plist>
EOF

cat >"$OTA_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>ai.principia.ota-watcher</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${SCRIPT_DIR}/ota_watcher.sh</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${REPO_ROOT}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>StartInterval</key>
  <integer>900</integer>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/ota.out.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/ota.err.log</string>
</dict>
</plist>
EOF

if [[ "$(uname -s)" == "Darwin" ]]; then
  UID_NUM="$(id -u)"
  launchctl bootout "gui/$UID_NUM" "$BACKEND_PLIST" >/dev/null 2>&1 || true
  launchctl bootout "gui/$UID_NUM" "$OTA_PLIST" >/dev/null 2>&1 || true
  launchctl bootstrap "gui/$UID_NUM" "$BACKEND_PLIST"
  launchctl bootstrap "gui/$UID_NUM" "$OTA_PLIST"
  launchctl kickstart -k "gui/$UID_NUM/ai.principia.backend"
  sleep 2
fi

ENDPOINT="$(uv run python -c "
from ai_deep_research.ota import detect_tailscale_identity
ts = detect_tailscale_identity(${API_PORT:-8000})
print(ts.get('recommended_endpoint') or 'http://$(hostname):${API_PORT:-8000}')
")"

echo ""
echo "========================================================================"
echo "  Principia Mac mini Daemon Installed & Running (24/7 + Auto-OTA)"
echo "========================================================================"
echo "  Endpoint (Tailscale) : ${ENDPOINT}"
echo "  Bearer API Token     : ${PRINCIPIA_API_TOKEN}"
echo "  Logs                 : ${LOG_DIR}/backend.out.log"
echo ""
echo "  Paste this 1-Click Pairing URI into your Principia Desktop App:"
echo "  principia://connect?endpoint=${ENDPOINT}&token=${PRINCIPIA_API_TOKEN}"
echo "========================================================================"
