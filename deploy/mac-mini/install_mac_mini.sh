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
WORKER_PLIST="$LAUNCH_AGENTS_DIR/ai.principia.worker.plist"
OTA_PLIST="$LAUNCH_AGENTS_DIR/ai.principia.ota-watcher.plist"

echo "==> Principia v8.0 · Mac mini Dual-Daemon (API + Worker) & Lakehouse Installer"

if ! command -v uv >/dev/null 2>&1; then
  echo "==> Installing uv Python package manager..."
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
fi

mkdir -p "$CONFIG_DIR" "$LOG_DIR" "$LAUNCH_AGENTS_DIR" "$REPO_ROOT/data/backups" "$REPO_ROOT/data/lake"

ICLOUD_DEFAULT="$HOME/Library/Mobile Documents/com~apple~CloudDocs/PrincipiaVault"

if [[ ! -f "$ENV_FILE" ]]; then
  TOKEN="$(openssl rand -hex 24)"
  NODE_NAME="$(scutil --get ComputerName 2>/dev/null || hostname)"
  cat >"$ENV_FILE" <<EOF
# Principia Mac mini Always-On Node Configuration (v8.0)
API_HOST=0.0.0.0
API_PORT=8000
PRINCIPIA_NODE_NAME="${NODE_NAME}"
PRINCIPIA_API_TOKEN=${TOKEN}
PRINCIPIA_GIT_BRANCH=main
PRINCIPIA_AUTO_OTA=true

# Off-Host Encrypted/Cloud Sync Directory (defaults to iCloud Drive if available)
PRINCIPIA_BACKUP_SYNC_DIR="${ICLOUD_DEFAULT}"

# Optional Upstream Polite-Pool & Scholarly Rate-Limit Keys (10x higher throughput)
OPENALEX_MAILTO=
SEMANTIC_SCHOLAR_API_KEY=
GITHUB_TOKEN=

# Optional AI Auto-Researcher Distillation & Overnight Deep-Read Budgets
GEMINI_API_KEY=
DAILY_LLM_DISTILL_BUDGET=60
AUTO_DEEP_READ_TOP_K=2
EOF
  chmod 600 "$ENV_FILE"
  echo "==> Created secure node configuration at $ENV_FILE"
else
  echo "==> Preserving existing node configuration at $ENV_FILE"
fi

# shellcheck disable=SC1090
source "$ENV_FILE"

echo "==> Syncing Python & Lakehouse (DuckDB + PyArrow + NumPy) dependencies..."
cd "$REPO_ROOT"
uv sync

chmod +x "$SCRIPT_DIR/run_backend_daemon.sh" "$SCRIPT_DIR/run_worker_daemon.sh" "$SCRIPT_DIR/ota_watcher.sh" "$SCRIPT_DIR/principia_ctl.sh"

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

cat >"$WORKER_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>ai.principia.worker</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${SCRIPT_DIR}/run_worker_daemon.sh</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${REPO_ROOT}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/worker.out.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/worker.err.log</string>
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
  for PL in "$BACKEND_PLIST" "$WORKER_PLIST" "$OTA_PLIST"; do
    launchctl bootout "gui/$UID_NUM" "$PL" >/dev/null 2>&1 || true
    launchctl bootstrap "gui/$UID_NUM" "$PL"
  done
  launchctl kickstart -k "gui/$UID_NUM/ai.principia.backend"
  launchctl kickstart -k "gui/$UID_NUM/ai.principia.worker"
  sleep 2
fi

# Opportunistically configure Tailscale HTTPS (`tailscale serve --bg 8000`) if available
if command -v tailscale >/dev/null 2>&1; then
  tailscale serve --bg "${API_PORT:-8000}" >/dev/null 2>&1 || true
fi

ENDPOINT="$(uv run python -c "
from ai_deep_research.ota import detect_tailscale_identity
ts = detect_tailscale_identity(${API_PORT:-8000})
print(ts.get('recommended_endpoint') or 'http://$(hostname):${API_PORT:-8000}')
")"

echo ""
echo "========================================================================"
echo "  Principia v8.0 Mac mini Dual-Daemon (API + Worker + Lakehouse) Ready"
echo "========================================================================"
echo "  Endpoint (Tailscale) : ${ENDPOINT}"
echo "  Bearer API Token     : ${PRINCIPIA_API_TOKEN}"
echo "  Logs                 : ${LOG_DIR}/backend.out.log & worker.out.log"
echo ""
echo "  Paste this 1-Click Pairing URI into your Principia Desktop App:"
echo "  principia://connect?endpoint=${ENDPOINT}&token=${PRINCIPIA_API_TOKEN}"
echo "========================================================================"
