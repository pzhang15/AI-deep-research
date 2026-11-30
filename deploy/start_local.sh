#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

echo "==> [1/4] Syncing Python environment (uv)..."
uv sync --extra gcp

echo "==> [2/4] Upgrading SQLite schema, backfilling highlights & briefings..."
uv run research init

# Cleanly stop any stale backend on :8000 before starting fresh API
if lsof -ti tcp:8000 >/dev/null 2>&1; then
  echo "    Stopping previous FastAPI process on :8000..."
  kill $(lsof -ti tcp:8000) 2>/dev/null || true
  sleep 0.5
fi

echo "==> [3/4] Starting FastAPI backend on http://127.0.0.1:8000 ..."
uv run uvicorn ai_deep_research.api.app:app --host 127.0.0.1 --port 8000 &
API_PID=$!

trap 'kill "$API_PID" 2>/dev/null || true' EXIT

if lsof -ti tcp:3000 >/dev/null 2>&1; then
  echo "    Stopping previous Next.js process on :3000..."
  kill $(lsof -ti tcp:3000) 2>/dev/null || true
  sleep 0.5
fi

echo "==> [4/4] Starting Principia · AI Research Folio on http://localhost:3000 ..."
cd "${ROOT_DIR}/web"
npm install --no-audit --no-fund
npm run dev
