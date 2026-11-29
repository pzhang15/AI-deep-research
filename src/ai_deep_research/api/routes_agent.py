from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query

from ai_deep_research.db import session_scope
from ai_deep_research.enrichers.pipeline import run_multi_dimensional_enrichment
from ai_deep_research.mcp_server import build_agent_dossier, handle_mcp_jsonrpc

router = APIRouter(tags=["agent-mcp"])


@router.post("/api/mcp")
def mcp_jsonrpc_endpoint(payload: dict[str, Any]):
    """Standard MCP JSON-RPC 2.0 HTTP endpoint for downstream Research & Coding Agents."""
    return handle_mcp_jsonrpc(payload)


@router.get("/api/agent/dossier/{canonical_key:path}")
def get_agent_dossier_rest(canonical_key: str):
    """Return a single unified multi-dimensional JSON dossier designed for AI Agent consumption."""
    try:
        return build_agent_dossier(canonical_key)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/api/ops/enrich")
def trigger_enrichment(limit: int = Query(default=12, ge=1, le=50)):
    """Trigger bilingual ENxZH alignment + Semantic Scholar / OpenAlex / OpenReview / GitHub-HF enrichment."""
    with session_scope() as session:
        return run_multi_dimensional_enrichment(session, limit=limit)
