#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

echo "==> [1/4] Syncing Python environment (uv)..."
uv sync --extra gcp

echo "==> [2/4] Initializing local SQLite DB & foundational ASI lineage..."
uv run research init

echo "==> [3/4] Starting FastAPI backend on http://127.0.0.1:8000 ..."
uv run uvicorn ai_deep_research.api.app:app --host 127.0.0.1 --port 8000 &
API_PID=$!

trap 'kill "$API_PID" 2>/dev/null || true' EXIT

echo "==> [4/4] Syncing Next.js dependencies & starting Enterprise Workspace on :3000 ..."
cd "${ROOT_DIR}/web"
npm install --no-audit --no-fund
npm run dev
