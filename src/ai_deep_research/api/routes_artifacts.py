from __future__ import annotations

import json
import queue
import threading
from typing import Iterator

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy import or_, select

from ai_deep_research.api.schemas import (
    AskQuestionRequest,
    serialize_artifact,
    serialize_edge,
    serialize_hypothesis,
    serialize_note,
    serialize_review,
)
from ai_deep_research.db import session_scope
from ai_deep_research.extractors.latex import unpack_tex_from_bytes
from ai_deep_research.llm import llm_client
from ai_deep_research.models import DeepReview, LineageEdge, ResearchHypothesis, ResearchNote, TechArtifact
from ai_deep_research.reviewer import AI_REVIEW_MODES, run_deep_dive
from ai_deep_research.storage import storage

router = APIRouter(prefix="/api/artifacts", tags=["artifacts"])


@router.get("/{canonical_key:path}/detail")
def get_artifact_detail(canonical_key: str):
    with session_scope() as session:
        art = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == canonical_key))
        if art is None:
            raise HTTPException(status_code=404, detail=f"Artifact '{canonical_key}' not found")

        latest_review = session.scalar(
            select(DeepReview)
            .where(DeepReview.artifact_id == art.id, DeepReview.review_mode.in_(AI_REVIEW_MODES))
            .order_by(DeepReview.reviewed_at.desc())
        )
        edges = session.scalars(
            select(LineageEdge).where(
                or_(LineageEdge.from_key == art.canonical_key, LineageEdge.to_key == art.canonical_key)
            )
        ).all()

        related_keys = {e.from_key for e in edges} | {e.to_key for e in edges}
        related_keys.discard(art.canonical_key)
        related_map: dict[str, dict] = {}
        if related_keys:
            from ai_deep_research.briefing import format_published_ym, infer_moniker, infer_published_at

            rel_rows = session.scalars(
                select(TechArtifact).where(TechArtifact.canonical_key.in_(related_keys))
            ).all()
            for r in rel_rows:
                r_dt = r.published_at or infer_published_at(r.arxiv_id)
                related_map[r.canonical_key] = {
                    "canonical_key": r.canonical_key,
                    "short_moniker": infer_moniker(r.title, r.short_moniker or ""),
                    "title": r.title,
                    "primary_pillar": r.primary_pillar,
                    "subtopic": r.subtopic,
                    "published_ym": format_published_ym(r_dt, r.arxiv_id),
                    "is_seed_lineage": r.is_seed_lineage,
                }

        hyps = session.scalars(
            select(ResearchHypothesis)
            .where(ResearchHypothesis.source_canonical_key == art.canonical_key)
            .order_by(ResearchHypothesis.created_at.desc())
        ).all()

        notes = session.scalars(
            select(ResearchNote)
            .where(ResearchNote.canonical_key == art.canonical_key)
            .order_by(ResearchNote.is_pinned.desc(), ResearchNote.updated_at.desc())
        ).all()

        has_eprint_cache = bool(art.arxiv_id and storage.eprint_local_path(art.arxiv_id).exists())

        return {
            "artifact": serialize_artifact(
                art,
                has_review=(latest_review is not None),
                note_count=len(notes),
            ),
            "review": serialize_review(latest_review) if latest_review else None,
            "notes": [serialize_note(n) for n in notes],
            "lineage": {
                "predecessors": [
                    {**serialize_edge(e), "node": related_map.get(e.from_key)}
                    for e in edges
                    if e.to_key == art.canonical_key
                ],
                "successors": [
                    {**serialize_edge(e), "node": related_map.get(e.to_key)}
                    for e in edges
                    if e.from_key == art.canonical_key
                ],
            },
            "hypotheses": [serialize_hypothesis(h) for h in hyps],
            "has_eprint_cache": has_eprint_cache,
            "vertex_ready": llm_client.is_vertex_ready,
        }


@router.post("/{canonical_key:path}/deep-dive")
def trigger_deep_dive_sse(canonical_key: str):
    """Trigger the 4-step LaTeX & code deep-dive and stream progress via SSE."""
    q: queue.Queue[dict | None] = queue.Queue()

    def _worker() -> None:
        try:
            def _cb(step: str, msg: str) -> None:
                q.put({"event": "progress", "step": step, "message": msg})

            with session_scope() as session:
                art, rev = run_deep_dive(session, canonical_key, progress_cb=_cb)
                q.put(
                    {
                        "event": "complete",
                        "canonical_key": art.canonical_key,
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


@router.post("/{canonical_key:path}/ask")
def ask_artifact_tex_sse(canonical_key: str, body: AskQuestionRequest):
    """Stream an interactive QA answer grounded in the artifact's cached .tex source & training code."""
    with session_scope() as session:
        art = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == canonical_key))
        if art is None:
            raise HTTPException(status_code=404, detail="Artifact not found")
        latest_review = session.scalar(
            select(DeepReview)
            .where(DeepReview.artifact_id == art.id)
            .order_by(DeepReview.reviewed_at.desc())
        )
        title = art.title
        summary = art.summary_text
        arxiv_id = art.arxiv_id
        equations = json.loads(latest_review.extracted_equations_json) if latest_review else []
        code_items = json.loads(latest_review.extracted_code_json) if latest_review else []

    tex_context = summary
    if arxiv_id:
        raw_bytes = storage.load_eprint(arxiv_id)
        if raw_bytes:
            unpacked, _ = unpack_tex_from_bytes(raw_bytes)
            if unpacked:
                tex_context = unpacked

    code_context = "\n\n".join(f"# {c.get('path', '')}\n{c.get('code', '')}" for c in code_items)

    def _stream() -> Iterator[str]:
        yield ": connected\n\n"
        for delta in llm_client.stream_tex_qa(
            title=title,
            question=body.question,
            tex_context=tex_context,
            code_context=code_context,
            equations=equations,
            lang=body.lang,
        ):
            yield f"data: {json.dumps({'delta': delta}, ensure_ascii=False)}\n\n"
        yield f"data: {json.dumps({'done': True})}\n\n"

    return StreamingResponse(
        _stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
