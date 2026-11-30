from __future__ import annotations

import json
from collections import Counter
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import desc, select

from ai_deep_research.api.schemas import (
    NoteCreateRequest,
    NoteUpdateRequest,
    serialize_note,
)
from ai_deep_research.briefing import format_published_ym, infer_moniker, infer_published_at, resolve_subtopic_entry
from ai_deep_research.db import session_scope
from ai_deep_research.models import DeepReview, ResearchNote, TechArtifact, utcnow
from ai_deep_research.reviewer import AI_REVIEW_MODES

router = APIRouter(prefix="/api/notes", tags=["notes"])


def _build_paper_brief_map(session, keys: set[str]) -> dict[str, dict[str, Any]]:
    if not keys:
        return {}
    reviewed_ids = set(
        session.scalars(
            select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
        ).all()
    )
    rows = session.scalars(select(TechArtifact).where(TechArtifact.canonical_key.in_(keys))).all()
    out: dict[str, dict[str, Any]] = {}
    for a in rows:
        pub_dt = a.published_at or infer_published_at(a.arxiv_id)
        sub = resolve_subtopic_entry(a.title, a.summary_text, a.primary_pillar, a.subtopic or "")
        out[a.canonical_key] = {
            "canonical_key": a.canonical_key,
            "short_moniker": infer_moniker(a.title, a.short_moniker or ""),
            "title": a.title,
            "title_zh": getattr(a, "title_zh", "") or "",
            "primary_pillar": a.primary_pillar,
            "subtopic": sub["zh"],
            "subtopic_en": sub["en"],
            "published_ym": format_published_ym(pub_dt, a.arxiv_id),
            "has_review": a.id in reviewed_ids,
        }
    return out


@router.get("")
def list_notes(
    canonical_key: str | None = Query(default=None),
    pillar: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    pinned_only: bool = Query(default=False),
    standalone_only: bool = Query(default=False),
    q: str | None = Query(default=None),
):
    with session_scope() as session:
        rows = session.scalars(
            select(ResearchNote).order_by(desc(ResearchNote.is_pinned), desc(ResearchNote.updated_at))
        ).all()

        all_keys = {r.canonical_key for r in rows if r.canonical_key}
        paper_map = _build_paper_brief_map(session, all_keys)

        tag_counter: Counter[str] = Counter()
        for r in rows:
            try:
                for t in json.loads(r.tags_json or "[]"):
                    if str(t).strip():
                        tag_counter[str(t).strip()] += 1
            except Exception:
                pass

        items: list[dict[str, Any]] = []
        ql = q.strip().lower() if q else ""
        for r in rows:
            pb = paper_map.get(r.canonical_key) if r.canonical_key else None
            serialized = serialize_note(r, pb)

            if canonical_key and r.canonical_key != canonical_key:
                continue
            if standalone_only and r.canonical_key is not None:
                continue
            if pinned_only and not serialized["is_pinned"]:
                continue
            if pillar and pillar != "all":
                if not pb or pb.get("primary_pillar") != pillar:
                    continue
            if tag and tag not in serialized["tags"]:
                continue
            if ql:
                hay = (
                    f"{serialized['title']} {serialized['content_md']} {serialized['anchor_quote']} "
                    f"{' '.join(serialized['tags'])} {(pb or {}).get('title', '')} {(pb or {}).get('short_moniker', '')}"
                ).lower()
                if ql not in hay:
                    continue

            items.append(serialized)

        return {
            "items": items,
            "total": len(items),
            "all_tags": [{"tag": k, "count": v} for k, v in tag_counter.most_common(24)],
        }


@router.post("", status_code=201)
def create_note(body: NoteCreateRequest):
    with session_scope() as session:
        ck = body.canonical_key.strip() if body.canonical_key and body.canonical_key.strip() else None
        clean_tags = [t.strip() for t in body.tags if t.strip()]
        row = ResearchNote(
            canonical_key=ck,
            section_key=body.section_key or "general",
            anchor_quote=body.anchor_quote.strip(),
            title=body.title.strip(),
            content_md=body.content_md,
            tags_json=json.dumps(clean_tags, ensure_ascii=False),
            is_pinned=bool(body.is_pinned),
        )
        session.add(row)
        session.flush()
        pb_map = _build_paper_brief_map(session, {ck} if ck else set())
        return serialize_note(row, pb_map.get(ck) if ck else None)


@router.patch("/{note_id}")
def update_note(note_id: int, body: NoteUpdateRequest):
    with session_scope() as session:
        row = session.scalar(select(ResearchNote).where(ResearchNote.id == note_id))
        if row is None:
            raise HTTPException(status_code=404, detail="Note not found")
        if body.title is not None:
            row.title = body.title
        if body.content_md is not None:
            row.content_md = body.content_md
        if body.anchor_quote is not None:
            row.anchor_quote = body.anchor_quote
        if body.section_key is not None:
            row.section_key = body.section_key
        if body.tags is not None:
            clean_tags = [t.strip() for t in body.tags if t.strip()]
            row.tags_json = json.dumps(clean_tags, ensure_ascii=False)
        if body.is_pinned is not None:
            row.is_pinned = bool(body.is_pinned)
        row.updated_at = utcnow()
        session.flush()
        ck = row.canonical_key
        pb_map = _build_paper_brief_map(session, {ck} if ck else set())
        return serialize_note(row, pb_map.get(ck) if ck else None)


@router.delete("/{note_id}")
def delete_note(note_id: int):
    with session_scope() as session:
        row = session.scalar(select(ResearchNote).where(ResearchNote.id == note_id))
        if row is None:
            raise HTTPException(status_code=404, detail="Note not found")
        session.delete(row)
        session.flush()
        return {"deleted": True, "id": note_id}
