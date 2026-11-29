#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

echo "==> [1/3] Initializing SQLite DB & seed lineage (if needed)..."
uv run research init

echo "==> [2/3] Starting FastAPI backend on :8000..."
uv run uvicorn ai_deep_research.api.app:app --host 127.0.0.1 --port 8000 &
API_PID=$!

trap 'kill "$API_PID" 2>/dev/null || true' EXIT

echo "==> [3/3] Starting Next.js Observatory frontend on :3000..."
cd "${ROOT_DIR}/web"
if [[ ! -d node_modules ]]; then
  npm install
fi
npm run dev
