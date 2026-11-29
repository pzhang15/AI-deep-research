from __future__ import annotations

import json
import sys
from typing import Any

from sqlalchemy import desc, or_, select

from ai_deep_research.api.schemas import (
    serialize_artifact,
    serialize_edge,
    serialize_hypothesis,
    serialize_review,
)
from ai_deep_research.db import init_db, session_scope
from ai_deep_research.enrichers.pipeline import enrich_artifact
from ai_deep_research.models import DeepReview, LineageEdge, ResearchHypothesis, TechArtifact
from ai_deep_research.reviewer import run_deep_dive
from ai_deep_research.seed import seed_lineage_data

MCP_TOOLS: list[dict[str, Any]] = [
    {
        "name": "search_asi_radar",
        "description": "Search the 5-pillar ASI research radar with optional pillar, bilingual resonance, or keyword filters.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "pillar": {"type": "string", "description": "Optional pillar ID (e.g. P1_architecture_extensions)"},
                "q": {"type": "string", "description": "Optional keyword query"},
                "bilingual_only": {"type": "boolean", "default": False},
                "limit": {"type": "integer", "default": 10},
            },
        },
    },
    {
        "name": "get_paper_dossier",
        "description": "Fetch a complete multi-dimensional AI-readable dossier for a paper (citations, labs, OpenReview peer weaknesses, GitHub/HF repro signals, LaTeX equations, training code, 3-pass review, lineage, and hypotheses).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "canonical_key": {"type": "string", "description": "e.g. arxiv:2501.00663"},
            },
            "required": ["canonical_key"],
        },
    },
    {
        "name": "query_lineage_graph",
        "description": "Query the directed ASI technical evolution DAG (nodes and extends/unifies/challenges/transfers_to edges).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "pillar": {"type": "string"},
                "cross_pillar_only": {"type": "boolean", "default": False},
            },
        },
    },
    {
        "name": "list_open_hypotheses",
        "description": "List falsifiable cross-pillar hypotheses and 24h single-GPU toy experiment designs.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "status": {"type": "string", "description": "proposed|queued|validated|falsified"},
                "pillar": {"type": "string"},
            },
        },
    },
    {
        "name": "trigger_paper_deep_dive",
        "description": "Run live multi-dimensional enrichment + arXiv .tar.gz LaTeX & GitHub code deep-dive for an arXiv ID or canonical_key.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "target": {"type": "string", "description": "arXiv ID or canonical_key (e.g. 2501.00663)"},
            },
            "required": ["target"],
        },
    },
]


def build_agent_dossier(canonical_key: str) -> dict[str, Any]:
    with session_scope() as session:
        art = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == canonical_key))
        if art is None:
            raise ValueError(f"Artifact not found: {canonical_key}")
        rev = session.scalar(
            select(DeepReview).where(DeepReview.artifact_id == art.id).order_by(desc(DeepReview.reviewed_at))
        )
        edges = session.scalars(
            select(LineageEdge).where(
                or_(LineageEdge.from_key == art.canonical_key, LineageEdge.to_key == art.canonical_key)
            )
        ).all()
        hyps = session.scalars(
            select(ResearchHypothesis).where(ResearchHypothesis.source_canonical_key == art.canonical_key)
        ).all()
        return {
            "artifact": serialize_artifact(art, has_review=(rev is not None)),
            "review": serialize_review(rev) if rev else None,
            "lineage_edges": [serialize_edge(e) for e in edges],
            "hypotheses": [serialize_hypothesis(h) for h in hyps],
        }


def execute_mcp_tool(name: str, arguments: dict[str, Any] | None = None) -> dict[str, Any]:
    args = arguments or {}
    if name == "search_asi_radar":
        pillar = args.get("pillar")
        q = (args.get("q") or "").lower().strip()
        bilingual_only = bool(args.get("bilingual_only", False))
        limit = min(50, max(1, int(args.get("limit", 10))))
        with session_scope() as session:
            reviewed_ids = set(session.scalars(select(DeepReview.artifact_id)).all())
            stmt = select(TechArtifact).where(TechArtifact.is_filtered_out.is_(False))
            if pillar and pillar != "all":
                stmt = stmt.where(TechArtifact.primary_pillar == pillar)
            rows = session.scalars(stmt.order_by(desc(TechArtifact.total_score))).all()
            out = []
            for a in rows:
                item = serialize_artifact(a, has_review=(a.id in reviewed_ids))
                if bilingual_only and not item["is_bilingual"]:
                    continue
                if q and q not in f"{item['title']} {item['tldr_zh']} {item['canonical_key']}".lower():
                    continue
                out.append(item)
                if len(out) >= limit:
                    break
            return {"count": len(out), "items": out}

    if name == "get_paper_dossier":
        key = str(args.get("canonical_key") or "").strip()
        if not key:
            raise ValueError("canonical_key is required")
        return build_agent_dossier(key)

    if name == "query_lineage_graph":
        pillar = args.get("pillar")
        cross_only = bool(args.get("cross_pillar_only", False))
        with session_scope() as session:
            arts = {
                a.canonical_key: serialize_artifact(a)
                for a in session.scalars(select(TechArtifact).where(TechArtifact.is_filtered_out.is_(False))).all()
            }
            edges = []
            for e in session.scalars(select(LineageEdge)).all():
                s, t = arts.get(e.from_key), arts.get(e.to_key)
                if not s or not t:
                    continue
                is_cross = s["primary_pillar"] != t["primary_pillar"] or e.relation_type == "transfers_to"
                if cross_only and not is_cross:
                    continue
                if pillar and pillar != "all" and s["primary_pillar"] != pillar and t["primary_pillar"] != pillar:
                    continue
                edges.append({**serialize_edge(e), "is_cross_pillar": is_cross})
            return {"edge_count": len(edges), "edges": edges}

    if name == "list_open_hypotheses":
        status = args.get("status")
        pillar = args.get("pillar")
        with session_scope() as session:
            stmt = select(ResearchHypothesis).order_by(desc(ResearchHypothesis.created_at))
            if status and status != "all":
                stmt = stmt.where(ResearchHypothesis.status == status)
            items = []
            for h in session.scalars(stmt).all():
                sh = serialize_hypothesis(h)
                if pillar and pillar != "all" and pillar not in sh["bridged_pillars"]:
                    continue
                items.append(sh)
            return {"count": len(items), "items": items}

    if name == "trigger_paper_deep_dive":
        target = str(args.get("target") or "").strip()
        if not target:
            raise ValueError("target is required")
        with session_scope() as session:
            art, rev = run_deep_dive(session, target)
            enrich_artifact(session, art)
            return {
                "canonical_key": art.canonical_key,
                "title": art.title,
                "extraction_mode": rev.extraction_mode,
                "review_mode": rev.review_mode,
                "vault_path": rev.vault_path,
            }

    raise ValueError(f"Unknown MCP tool: {name}")


def handle_mcp_jsonrpc(payload: dict[str, Any]) -> dict[str, Any]:
    """Handle a standard MCP JSON-RPC 2.0 request (initialize, tools/list, tools/call)."""
    req_id = payload.get("id")
    method = payload.get("method", "")
    params = payload.get("params") or {}

    try:
        if method == "initialize":
            result = {
                "protocolVersion": "2024-11-05",
                "serverInfo": {"name": "ai-deep-research-mcp", "version": "0.2.0"},
                "capabilities": {"tools": {}},
            }
        elif method == "tools/list":
            result = {"tools": MCP_TOOLS}
        elif method == "tools/call":
            tool_name = params.get("name", "")
            tool_args = params.get("arguments") or {}
            data = execute_mcp_tool(tool_name, tool_args)
            result = {
                "content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False, indent=2)}],
                "structuredContent": data,
                "isError": False,
            }
        else:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32601, "message": f"Method not found: {method}"},
            }
        return {"jsonrpc": "2.0", "id": req_id, "result": result}
    except Exception as exc:
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32000, "message": str(exc)},
        }


def run_stdio_mcp_server() -> None:
    """Run MCP JSON-RPC 2.0 server over stdin/stdout for local Coding/Research Agents."""
    init_db()
    with session_scope() as session:
        seed_lineage_data(session)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            continue
        resp = handle_mcp_jsonrpc(req)
        sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
        sys.stdout.flush()
