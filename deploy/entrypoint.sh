#!/usr/bin/env bash
set -euo pipefail

# Support running as a Cloud Run Job (e.g., `radar --max-arxiv 30` or `deep-dive 2501.00663`)
if [[ "${1:-}" == "research" ]]; then
  shift
  exec uv run research "$@"
fi

# Default: Cloud Run Web Service (FastAPI internal on :8000 + Next.js public on :$PORT)
uv run research init
uv run uvicorn ai_deep_research.api.app:app --host 127.0.0.1 --port 8000 &
API_PID=$!

trap 'kill "$API_PID" 2>/dev/null || true' EXIT

PORT="${PORT:-8080}" HOSTNAME="0.0.0.0" exec node /app/web/server.js
