from __future__ import annotations

import json
import queue
import threading
from typing import Iterator

from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from sqlalchemy import desc, select

from ai_deep_research.api.schemas import OpsDeepDiveRequest, serialize_source_run
from ai_deep_research.config import settings
from ai_deep_research.db import session_scope
from ai_deep_research.ingestors.radar import run_radar_ingestion
from ai_deep_research.llm import llm_client
from ai_deep_research.models import SourceRun
from ai_deep_research.reviewer import run_deep_dive
from ai_deep_research.taxonomy import load_sources_config, load_taxonomy

router = APIRouter(prefix="/api/ops", tags=["ops"])


@router.post("/deep-dive")
def ops_trigger_deep_dive(body: OpsDeepDiveRequest):
    """Trigger ad-hoc deep-dive by arXiv URL/ID and stream 4-step pipeline logs via SSE."""
    q: queue.Queue[dict | None] = queue.Queue()

    def _worker() -> None:
        try:
            def _cb(step: str, msg: str) -> None:
                q.put({"event": "progress", "step": step, "message": msg})

            with session_scope() as session:
                art, rev = run_deep_dive(session, body.target, progress_cb=_cb)
                q.put(
                    {
                        "event": "complete",
                        "canonical_key": art.canonical_key,
                        "title": art.title,
                        "extraction_mode": rev.extraction_mode,
                        "review_mode": rev.review_mode,
                        "vault_path": rev.vault_path,
                    }
                )
        except Exception as exc:
            q.put({"event": "error", "message": str(exc)})
        finally:
            q.put(None)

    threading.Thread(target=_worker, daemon=True).start()

    def _stream() -> Iterator[str]:
        while True:
            item = q.get()
            if item is None:
                break
            yield f"data: {json.dumps(item, ensure_ascii=False)}\n\n"

    return StreamingResponse(_stream(), media_type="text/event-stream")


@router.post("/radar")
def ops_trigger_radar(max_arxiv: int = 12):
    with session_scope() as session:
        stats = run_radar_ingestion(session, max_arxiv=max_arxiv)
    return stats


@router.get("/sources")
def ops_sources_health():
    sources_cfg = load_sources_config().get("sources", [])
    with session_scope() as session:
        runs = session.scalars(select(SourceRun).order_by(desc(SourceRun.ran_at)).limit(40)).all()
        latest_by_id: dict[str, dict] = {}
        for r in runs:
            if r.source_id not in latest_by_id:
                latest_by_id[r.source_id] = serialize_source_run(r)

    items = []
    for src in sources_cfg:
        sid = src["id"]
        items.append(
            {
                "source_id": sid,
                "name": src["name"],
                "lang": src.get("lang", "en"),
                "kind": src.get("kind", ""),
                "url": src.get("url", ""),
                "enabled": src.get("enabled", True),
                "last_run": latest_by_id.get(sid),
            }
        )
    return {
        "sources": items,
        "runtime": {
            "database_backend": "postgresql" if settings.resolved_database_url.startswith("postgres") else "sqlite",
            "gcs_bucket": settings.gcs_bucket_name or None,
            "vertex_ready": llm_client.is_vertex_ready,
            "vertex_pass1_model": settings.vertex_pass1_model,
            "vertex_pass2_model": settings.vertex_pass2_model,
        },
    }


@router.get("/taxonomy")
def ops_taxonomy_preview():
    return load_taxonomy()
