from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body, HTTPException, Query, Request, Response
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel

from ai_deep_research.config import settings
from ai_deep_research.db import session_scope
from ai_deep_research.enrichers.pipeline import run_multi_dimensional_enrichment
from ai_deep_research.eval_suite import (
    get_latest_eval_report,
    load_eval_dataset,
    render_eval_markdown,
    run_eval_benchmark,
)
from ai_deep_research.mcp_server import (
    MCP_PROMPTS,
    MCP_RESOURCES,
    MCP_TOOLS,
    build_agent_dossier,
    handle_mcp_jsonrpc,
    render_briefing_markdown,
    render_ontology_markdown,
    render_paper_dossier_markdown,
)
from ai_deep_research.qa_audit import (
    inspect_er_decisions,
    render_qa_report_markdown,
    run_full_qa_audit,
)

router = APIRouter(tags=["agent-mcp"])


class EvalRunRequest(BaseModel):
    tracks: list[str] | None = None


def build_client_mcp_configs(base_url: str = "http://127.0.0.1:8000") -> dict[str, Any]:
    repo_str = str(settings.repo_root)
    clean_base = base_url.rstrip("/")
    has_token = bool(settings.principia_api_token.strip())
    headers_snippet = (
        {"Authorization": "Bearer ${PRINCIPIA_API_TOKEN}"} if has_token else {}
    )

    antigravity_local = {
        "mcpServers": {
            "principia": {
                "command": "uv",
                "args": ["--directory", repo_str, "run", "research", "mcp"],
            }
        }
    }
    antigravity_remote_mac_mini = {
        "mcpServers": {
            "principia-mac-mini": {
                "serverUrl": f"{clean_base}/api/mcp",
                **({"headers": headers_snippet} if headers_snippet else {}),
            }
        }
    }
    gemini_cli_settings = {
        "mcpServers": {
            "principia": {
                "httpUrl": f"{clean_base}/api/mcp",
                **({"headers": headers_snippet} if headers_snippet else {}),
            }
        }
    }
    return {
        "antigravity_stdio_mcp_config": antigravity_local,
        "antigravity_remote_http_mcp_config": antigravity_remote_mac_mini,
        "gemini_cli_settings_json": gemini_cli_settings,
        "skills_paths": [
            f"{repo_str}/.agents/skills/principia-qa-inspector/SKILL.md",
            f"{repo_str}/.agents/skills/principia-research-copilot/SKILL.md",
        ],
    }


@router.get("/api/mcp")
def mcp_discovery_endpoint():
    """Return MCP Streamable HTTP server capabilities and tool/resource manifest."""
    return {
        "name": "principia-agent-mcp",
        "version": "0.9.0",
        "protocolVersion": "2025-03-26",
        "transport": ["streamable-http", "stdio"],
        "tools_count": len(MCP_TOOLS),
        "resources_count": len(MCP_RESOURCES),
        "prompts_count": len(MCP_PROMPTS),
        "tools": [t["name"] for t in MCP_TOOLS],
        "resources": [r["uri"] for r in MCP_RESOURCES],
    }


@router.post("/api/mcp")
def mcp_jsonrpc_endpoint(payload: dict[str, Any] | list[Any] = Body(...)):
    """Standard MCP JSON-RPC 2.0 Streamable HTTP endpoint for Antigravity (`agy`) & Gemini CLI."""
    resp = handle_mcp_jsonrpc(payload)
    if resp is None:
        return Response(status_code=202)
    return resp


@router.get("/llms.txt", response_class=PlainTextResponse)
def get_llms_txt(request: Request):
    """Standard Agent/LLM discovery index compatible with Gemini Desktop, Antigravity, and URL readers."""
    base = str(request.base_url).rstrip("/")
    lines = [
        "# Principia · AI Research Workbench (Parallel Agent Surface v9.0)",
        "",
        "> Local-first ASI research intelligence engine, Knowledge Ontology, and AI-distilled monograph studio.",
        "",
        "## Model Context Protocol (MCP) Endpoints",
        f"- Streamable HTTP JSON-RPC 2.0: {base}/api/mcp",
        "- Local stdio command: `uv run research mcp`",
        "",
        "## Agent-Readable Markdown Mirrors (Zero HTML Noise)",
        f"- [Executive Pulse Briefing]({base}/api/agent/briefing.md)",
        f"- [AI Researcher Tooling & Concept Ontology]({base}/api/agent/ontology.md)",
        f"- [10-Invariant Automated QA Report]({base}/api/agent/qa-report.md)",
        f"- [Eval Benchmark Scorecard]({base}/api/agent/eval-report.md)",
        f"- Paper Dossier Pattern: `{base}/api/agent/papers/{{canonical_key}}.md` (e.g. `{base}/api/agent/papers/arxiv:2501.00663.md`)",
        "",
        "## Bundled Agent Skills (`SKILL.md`)",
        "- `.agents/skills/principia-qa-inspector/SKILL.md`: Automated UI/Contrast/Graph/Data QA Inspector",
        "- `.agents/skills/principia-research-copilot/SKILL.md`: Grounded Cross-Paper Research Q&A & Note Synthesizer",
    ]
    return "\n".join(lines) + "\n"


@router.get("/api/agent/briefing.md", response_class=PlainTextResponse)
def get_agent_briefing_md():
    with session_scope() as session:
        return PlainTextResponse(
            render_briefing_markdown(session),
            media_type="text/markdown; charset=utf-8",
        )


@router.get("/api/agent/ontology.md", response_class=PlainTextResponse)
def get_agent_ontology_md():
    return PlainTextResponse(
        render_ontology_markdown(),
        media_type="text/markdown; charset=utf-8",
    )


@router.get("/api/agent/qa-report.md", response_class=PlainTextResponse)
def get_agent_qa_report_md():
    audit = run_full_qa_audit()
    return PlainTextResponse(
        render_qa_report_markdown(audit),
        media_type="text/markdown; charset=utf-8",
    )


@router.get("/api/agent/eval-report.md", response_class=PlainTextResponse)
def get_agent_eval_report_md():
    rep = get_latest_eval_report() or run_eval_benchmark()
    return PlainTextResponse(
        render_eval_markdown(rep),
        media_type="text/markdown; charset=utf-8",
    )


@router.get("/api/agent/papers/{raw_key:path}")
def get_agent_paper_markdown_or_json(raw_key: str):
    is_md = raw_key.endswith(".md")
    ck = raw_key[:-3] if is_md else raw_key
    try:
        if is_md:
            return PlainTextResponse(
                render_paper_dossier_markdown(ck),
                media_type="text/markdown; charset=utf-8",
            )
        return build_agent_dossier(ck)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/api/agent/dossier/{canonical_key:path}")
def get_agent_dossier_rest(canonical_key: str):
    """Return a single unified multi-dimensional JSON dossier designed for AI Agent consumption."""
    try:
        return build_agent_dossier(canonical_key)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/api/agent/qa-audit")
def get_qa_audit_json(check_lakehouse: bool = Query(default=True)):
    return run_full_qa_audit(check_lakehouse=check_lakehouse)


@router.get("/api/agent/er-audit")
def get_er_audit_json(sample_size: int = Query(default=15, ge=1, le=50)):
    return inspect_er_decisions(sample_size=sample_size)


@router.get("/api/agent/eval/dataset")
def get_eval_dataset_summary():
    ds = load_eval_dataset()
    return {
        "dataset_id": ds["dataset_id"],
        "version": ds["version"],
        "description": ds["description"],
        "track_counts": {k: len(v) for k, v in ds["tracks"].items()},
        "total_cases": sum(len(v) for v in ds["tracks"].values()),
    }


@router.get("/api/agent/eval/latest")
def get_eval_latest_endpoint():
    rep = get_latest_eval_report()
    if rep is None:
        rep = run_eval_benchmark()
    return rep


@router.post("/api/agent/eval/run")
def trigger_eval_benchmark_endpoint(body: EvalRunRequest | None = Body(default=None)):
    tracks = body.tracks if body else None
    return run_eval_benchmark(tracks=tracks)


@router.get("/api/agent/client-configs")
def get_agent_client_configs(request: Request):
    base = str(request.base_url).rstrip("/")
    return build_client_mcp_configs(base_url=base)


@router.post("/api/ops/enrich")
def trigger_enrichment(limit: int = Query(default=12, ge=1, le=50)):
    """Trigger bilingual ENxZH alignment + Semantic Scholar / OpenAlex / OpenReview / GitHub-HF enrichment."""
    with session_scope() as session:
        return run_multi_dimensional_enrichment(session, limit=limit)
