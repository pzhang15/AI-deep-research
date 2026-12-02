#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
KEY_DIR="$HOME/.tauri"
KEY_FILE="$KEY_DIR/principia.key"
TAURI_CONF="$DESKTOP_DIR/src-tauri/tauri.conf.json"

mkdir -p "$KEY_DIR"

if [[ ! -f "$KEY_FILE" ]]; then
  echo "==> Generating Ed25519 Tauri v2 OTA Signing Keypair at $KEY_FILE ..."
  npx --prefix "$DESKTOP_DIR" tauri signer generate -w "$KEY_FILE" --ci
fi

PUBKEY="$(cat "${KEY_FILE}.pub")"
python3 - "$TAURI_CONF" "$PUBKEY" <<'PY'
import json, sys
from pathlib import Path
conf_path = Path(sys.argv[1])
pub = sys.argv[2].strip()
data = json.loads(conf_path.read_text(encoding="utf-8"))
data.setdefault("plugins", {}).setdefault("updater", {})["pubkey"] = pub
conf_path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
print("==> Injected Ed25519 pubkey into", conf_path)
PY

echo ""
echo "========================================================================"
echo "  Add the following secret to GitHub Actions (TAURI_SIGNING_PRIVATE_KEY):"
echo "========================================================================"
cat "$KEY_FILE"
echo ""
