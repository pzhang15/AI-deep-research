from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import select

from ai_deep_research.api.schemas import serialize_artifact, serialize_briefing, serialize_edge
from ai_deep_research.briefing import (
    ensure_research_briefings,
    format_published_ym,
    infer_moniker,
    infer_published_at,
    resolve_subtopic_entry,
)
from ai_deep_research.db import session_scope
from ai_deep_research.models import DeepReview, LineageEdge, ResearchBriefing, ResearchNote, TechArtifact
from ai_deep_research.reviewer import AI_REVIEW_MODES

router = APIRouter(prefix="/api", tags=["researcher_workspace"])


def _build_lineage_lookup(
    artifacts: list[TechArtifact],
    edges: list[LineageEdge],
    reviewed_ids: set[int],
) -> dict[str, dict[str, list[dict[str, Any]]]]:
    node_brief: dict[str, dict[str, Any]] = {}
    for a in artifacts:
        pub_dt = a.published_at or infer_published_at(a.arxiv_id)
        sub = resolve_subtopic_entry(a.title, a.summary_text, a.primary_pillar, a.subtopic or "")
        node_brief[a.canonical_key] = {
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

    ctx: dict[str, dict[str, list[dict[str, Any]]]] = {
        a.canonical_key: {"predecessors": [], "successors": []} for a in artifacts
    }
    for e in edges:
        if e.to_key in ctx and e.from_key in node_brief:
            ctx[e.to_key]["predecessors"].append({**serialize_edge(e), "node": node_brief[e.from_key]})
        if e.from_key in ctx and e.to_key in node_brief:
            ctx[e.from_key]["successors"].append({**serialize_edge(e), "node": node_brief[e.to_key]})
    return ctx


@router.get("/briefing")
def get_research_briefing(
    scope: str = Query(default="global"),
    lang: str = Query(default="zh"),
):
    target_lang = "en" if lang == "en" else "zh"
    with session_scope() as session:
        row = session.scalar(
            select(ResearchBriefing).where(
                ResearchBriefing.scope == scope,
                ResearchBriefing.lang == target_lang,
            )
        )
        if row is None:
            ensure_research_briefings(session)
            row = session.scalar(
                select(ResearchBriefing).where(
                    ResearchBriefing.scope == scope,
                    ResearchBriefing.lang == target_lang,
                )
            )
        if row is None:
            row = session.scalar(
                select(ResearchBriefing).where(
                    ResearchBriefing.scope == "global",
                    ResearchBriefing.lang == target_lang,
                )
            )
        if row is None:
            raise HTTPException(status_code=404, detail="Briefing not available")

        reviewed_ids = set(
            session.scalars(
                select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
            ).all()
        )
        all_kept = session.scalars(select(TechArtifact).where(TechArtifact.is_filtered_out.is_(False))).all()
        citations_map: dict[str, dict[str, Any]] = {}
        for a in all_kept:
            pub_dt = a.published_at or infer_published_at(a.arxiv_id)
            sub = resolve_subtopic_entry(a.title, a.summary_text, a.primary_pillar, a.subtopic or "")
            citations_map[a.canonical_key] = {
                "canonical_key": a.canonical_key,
                "short_moniker": infer_moniker(a.title, a.short_moniker or ""),
                "title": a.title,
                "title_zh": getattr(a, "title_zh", "") or "",
                "primary_pillar": a.primary_pillar,
                "subtopic": sub["zh"],
                "subtopic_en": sub["en"],
                "published_ym": format_published_ym(pub_dt, a.arxiv_id),
                "tldr_zh": a.tldr_zh,
                "tldr_en": getattr(a, "tldr_en", "") or a.summary_text[:180],
                "has_review": a.id in reviewed_ids,
            }

        available_scopes = sorted(set(session.scalars(select(ResearchBriefing.scope)).all()))
        return {
            "briefing": serialize_briefing(row, citations_map),
            "available_scopes": available_scopes,
        }


@router.post("/briefing/refresh")
def refresh_research_briefing(
    scope: str = Query(default="global"),
    lang: str = Query(default="zh"),
):
    with session_scope() as session:
        ensure_research_briefings(session, refresh_dynamic=True)
    return get_research_briefing(scope=scope, lang=lang)


@router.get("/papers")
def list_papers(
    stream: str | None = Query(default=None),
    streams: str | None = Query(default=None),
    shackle: str | None = Query(default=None),
    subtopic: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    tags: str | None = Query(default=None),
    eras: str | None = Query(default=None),
    sources: str | None = Query(default=None),
    lens: str = Query(default="all"),
    sort: str = Query(default="chronological"),
    q: str | None = Query(default=None),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=500, ge=1, le=2000),
):
    with session_scope() as session:
        reviewed_ids = set(
            session.scalars(
                select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
            ).all()
        )
        note_counts: Counter[str] = Counter(
            ck for ck in session.scalars(select(ResearchNote.canonical_key)).all() if ck
        )
        rows = session.scalars(select(TechArtifact).where(TechArtifact.is_filtered_out.is_(False))).all()
        edges = session.scalars(select(LineageEdge)).all()
        lineage_lookup = _build_lineage_lookup(rows, edges, reviewed_ids)

        epoch_fallback = datetime(1970, 1, 1, tzinfo=timezone.utc)

        def _pub_ts(a: TechArtifact) -> datetime:
            dt = a.published_at or infer_published_at(a.arxiv_id) or a.discovered_at or epoch_fallback
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)

        def _disc_ts(a: TechArtifact) -> datetime:
            dt = a.discovered_at or epoch_fallback
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)

        if sort == "foundational":
            rows.sort(key=lambda a: (_pub_ts(a), a.canonical_key))
        elif sort == "recent_discovery":
            rows.sort(key=lambda a: (_disc_ts(a), _pub_ts(a)), reverse=True)
        else:
            rows.sort(key=lambda a: (_pub_ts(a), _disc_ts(a)), reverse=True)

        stream_set = {
            s.strip()
            for s in (streams or stream or "").split(",")
            if s.strip() and s.strip() not in ("all", "global")
        }
        tag_set = {
            t.strip()
            for t in (tags or tag or "").split(",")
            if t.strip() and t.strip() != "all"
        }
        era_set = {
            int(e.strip())
            for e in (eras or "").split(",")
            if e.strip().isdigit()
        }
        source_set = {
            s.strip()
            for s in (sources or "").split(",")
            if s.strip() and s.strip() != "all"
        }

        matched_items: list[dict[str, Any]] = []
        stream_counts: dict[str, int] = {}
        era_counts: dict[str, int] = {}
        source_counts: dict[str, int] = {}
        subtopic_counts: dict[str, int] = {}
        shackle_counts: dict[str, int] = {}
        tag_facets: dict[str, dict[str, Any]] = {}
        ql = q.strip().lower() if q else ""

        for a in rows:
            item = serialize_artifact(
                a,
                has_review=(a.id in reviewed_ids),
                note_count=note_counts.get(a.canonical_key, 0),
                lineage_context=lineage_lookup.get(a.canonical_key, {"predecessors": [], "successors": []}),
            )
            stream_counts[item["primary_pillar"]] = stream_counts.get(item["primary_pillar"], 0) + 1
            era_key = str(item["era_index"])
            era_counts[era_key] = era_counts.get(era_key, 0) + 1
            for ch in item.get("source_channels", []):
                source_counts[ch] = source_counts.get(ch, 0) + 1
            subtopic_counts[item["subtopic_id"]] = subtopic_counts.get(item["subtopic_id"], 0) + 1
            for sh in item["shackles"]:
                shackle_counts[sh] = shackle_counts.get(sh, 0) + 1
            for st in item["semantic_tags"]:
                tid = st["id"]
                if tid not in tag_facets:
                    tag_facets[tid] = {"id": tid, "zh": st["zh"], "en": st["en"], "is_custom": False, "count": 0}
                tag_facets[tid]["count"] += 1
            for ct in item["custom_tags"]:
                cid = f"custom:{ct}"
                if cid not in tag_facets:
                    tag_facets[cid] = {"id": cid, "zh": ct, "en": ct, "is_custom": True, "count": 0}
                tag_facets[cid]["count"] += 1

            if stream_set and item["primary_pillar"] not in stream_set:
                continue
            if era_set and item["era_index"] not in era_set:
                continue
            if source_set and not (set(item.get("source_channels", [])) & source_set):
                continue
            if shackle and shackle != "all" and shackle not in item["shackles"]:
                continue
            if subtopic and subtopic != "all" and item["subtopic_id"] != subtopic and item["subtopic"] != subtopic:
                continue
            if tag_set:
                all_tag_ids = (
                    {t["id"] for t in item["semantic_tags"]}
                    | {f"custom:{c}" for c in item["custom_tags"]}
                    | set(item["custom_tags"])
                )
                if not tag_set.issubset(all_tag_ids):
                    continue
            if lens == "deep_read" and not item["has_review"]:
                continue
            if lens == "with_code" and not item["github_repo"]:
                continue
            if lens == "bookmarked" and not item["is_bookmarked"]:
                continue
            if lens == "with_notes" and item["note_count"] == 0:
                continue
            if lens == "bilingual" and not item["is_bilingual"]:
                continue
            if lens == "foundational" and item["lineage_role"] != "foundational":
                continue

            if ql:
                labs = " ".join(item.get("enrichment", {}).get("scholar", {}).get("labs", []) or [])
                tags_str = " ".join(
                    [f"{t['zh']} {t['en']}" for t in item["semantic_tags"]] + item["custom_tags"]
                )
                hay = (
                    f"{item['title']} {item['title_zh']} {item['headline_en']} {item['short_moniker']} "
                    f"{item['subtopic']} {item['subtopic_en']} {item['authors']} {labs} {tags_str} "
                    f"{item['tldr_zh']} {item['tldr_en']} {item['canonical_key']}"
                ).lower()
                if ql not in hay:
                    continue

            matched_items.append(item)

        total_matching = len(matched_items)
        sliced_items = matched_items[offset : offset + limit]

        sorted_tags = sorted(
            tag_facets.values(),
            key=lambda x: (0 if x["is_custom"] else 1, -x["count"], x["id"]),
        )
        return {
            "items": sliced_items,
            "total": total_matching,
            "total_matching": total_matching,
            "total_corpus": len(rows),
            "offset": offset,
            "limit": limit,
            "facets": {
                "streams": stream_counts,
                "eras": era_counts,
                "sources": source_counts,
                "subtopics": subtopic_counts,
                "shackles": shackle_counts,
                "tags": sorted_tags,
                "deep_read_count": len(reviewed_ids),
                "bookmarked_count": sum(1 for r in rows if r.is_bookmarked),
                "with_code_count": sum(1 for r in rows if r.github_repo),
                "with_notes_count": sum(1 for r in rows if note_counts.get(r.canonical_key, 0) > 0),
                "bilingual_count": sum(
                    1
                    for r in rows
                    if r.en_mentions_json not in ("", "[]") and r.zh_mentions_json not in ("", "[]")
                ),
            },
        }


@router.post("/papers/{canonical_key:path}/bookmark")
def toggle_paper_bookmark(canonical_key: str):
    with session_scope() as session:
        art = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == canonical_key))
        if art is None:
            raise HTTPException(status_code=404, detail=f"Paper '{canonical_key}' not found")
        art.is_bookmarked = not bool(art.is_bookmarked)
        session.flush()
        return {"canonical_key": art.canonical_key, "is_bookmarked": bool(art.is_bookmarked)}


@router.post("/papers/{canonical_key:path}/tags")
def update_paper_custom_tags(canonical_key: str, body: dict[str, Any]):
    import json

    raw_tags = body.get("custom_tags") if "custom_tags" in body else body.get("tags")
    if not isinstance(raw_tags, list):
        raise HTTPException(status_code=400, detail="custom_tags must be a list of strings")
    cleaned = list(dict.fromkeys(str(t).strip()[:32] for t in raw_tags if str(t).strip()))

    with session_scope() as session:
        art = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == canonical_key))
        if art is None:
            raise HTTPException(status_code=404, detail=f"Paper '{canonical_key}' not found")
        art.custom_tags_json = json.dumps(cleaned, ensure_ascii=False)
        session.flush()
        return {"canonical_key": art.canonical_key, "custom_tags": cleaned}
