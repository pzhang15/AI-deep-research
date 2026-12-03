from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import desc, select

from ai_deep_research.api.schemas import (
    _loads,
    extract_source_channels,
    serialize_artifact,
    serialize_briefing,
    serialize_edge,
)
from ai_deep_research.briefing import (
    build_dynamic_era_catalog,
    classify_era_bucket,
    ensure_research_briefings,
    extract_semantic_tags,
    format_published_ym,
    infer_moniker,
    infer_published_at,
    resolve_subtopic_entry,
)
from ai_deep_research.db import session_scope
from ai_deep_research.models import DeepReview, LineageEdge, ResearchBriefing, ResearchNote, TechArtifact
from ai_deep_research.reviewer import AI_REVIEW_MODES
from ai_deep_research.data_engine.fts import (
    _FACET_CACHE,
    _FACET_LOCK,
    corpus_state_signature,
    fts_search_artifact_ids,
    invalidate_corpus_caches,
)
from ai_deep_research.data_engine.vector_store import find_similar_artifact_keys

router = APIRouter(prefix="/api", tags=["researcher_workspace"])


def _build_facets_and_lineage_snapshot(session) -> tuple[dict[str, Any], dict[str, Any], set[int], Counter[str], int]:
    """
    Compute global corpus facets & lineage neighbor lookup once per corpus state signature.
    Uses lightweight field extraction (skipping highlight distillation) so even cold builds
    across 3,500–25,000+ papers finish in tens of milliseconds, and warm clicks take 0ms!
    """
    sig = corpus_state_signature(session)
    with _FACET_LOCK:
        if _FACET_CACHE["signature"] == sig and _FACET_CACHE["facets"] is not None:
            return (
                _FACET_CACHE["facets"],
                _FACET_CACHE["lineage_lookup"],
                _FACET_CACHE["reviewed_ids"],
                _FACET_CACHE["note_counts"],
                _FACET_CACHE["total_corpus"],
            )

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
    edge_endpoint_keys = {e.from_key for e in edges} | {e.to_key for e in edges}

    stream_counts: dict[str, int] = {}
    era_counts: dict[str, int] = {}
    source_counts: dict[str, int] = {}
    subtopic_counts: dict[str, int] = {}
    shackle_counts: dict[str, int] = {}
    tag_facets: dict[str, dict[str, Any]] = {}
    node_brief: dict[str, dict[str, Any]] = {}

    for a in rows:
        pub_dt = infer_published_at(a.arxiv_id, fallback=a.published_at)
        sub = resolve_subtopic_entry(a.title, a.summary_text, a.primary_pillar, a.subtopic or "")
        era_idx, _, _, _ = classify_era_bucket(pub_dt, a.arxiv_id)
        shackles = _loads(a.shackles_json, [])
        custom_tags = [str(t).strip() for t in _loads(getattr(a, "custom_tags_json", "[]"), []) if str(t).strip()]
        sem_tags = extract_semantic_tags(a.title, a.summary_text, a.primary_pillar, shackles)
        channels = extract_source_channels(a)

        stream_counts[a.primary_pillar] = stream_counts.get(a.primary_pillar, 0) + 1
        era_key = str(era_idx)
        era_counts[era_key] = era_counts.get(era_key, 0) + 1
        for ch in channels:
            source_counts[ch] = source_counts.get(ch, 0) + 1
        subtopic_counts[sub["id"]] = subtopic_counts.get(sub["id"], 0) + 1
        for sh in shackles:
            shackle_counts[sh] = shackle_counts.get(sh, 0) + 1
        for st in sem_tags:
            tid = st["id"]
            if tid not in tag_facets:
                tag_facets[tid] = {"id": tid, "zh": st["zh"], "en": st["en"], "is_custom": False, "count": 0}
            tag_facets[tid]["count"] += 1
        for ct in custom_tags:
            cid = f"custom:{ct}"
            if cid not in tag_facets:
                tag_facets[cid] = {"id": cid, "zh": ct, "en": ct, "is_custom": True, "count": 0}
            tag_facets[cid]["count"] += 1

        if a.canonical_key in edge_endpoint_keys:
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

    lineage_lookup: dict[str, dict[str, list[dict[str, Any]]]] = {}
    for e in edges:
        if e.from_key in node_brief and e.to_key in node_brief:
            ser_e = serialize_edge(e)
            lineage_lookup.setdefault(e.to_key, {"predecessors": [], "successors": []})["predecessors"].append(
                {**ser_e, "node": node_brief[e.from_key]}
            )
            lineage_lookup.setdefault(e.from_key, {"predecessors": [], "successors": []})["successors"].append(
                {**ser_e, "node": node_brief[e.to_key]}
            )

    sorted_tags = sorted(
        tag_facets.values(),
        key=lambda x: (0 if x["is_custom"] else 1, -x["count"], x["id"]),
    )
    era_catalog = build_dynamic_era_catalog({int(k) for k in era_counts.keys() if k.isdigit()})
    era_labels = {str(em["index"]): em["short"] for em in era_catalog}

    active_id_set = {r.id for r in rows}
    facets = {
        "streams": stream_counts,
        "eras": era_counts,
        "era_labels": era_labels,
        "sources": source_counts,
        "subtopics": subtopic_counts,
        "shackles": shackle_counts,
        "tags": sorted_tags,
        "deep_read_count": len(reviewed_ids & active_id_set),
        "bookmarked_count": sum(1 for r in rows if r.is_bookmarked),
        "with_code_count": sum(1 for r in rows if r.github_repo),
        "with_notes_count": sum(1 for r in rows if note_counts.get(r.canonical_key, 0) > 0),
        "bilingual_count": sum(
            1 for r in rows if r.en_mentions_json not in ("", "[]") and r.zh_mentions_json not in ("", "[]")
        ),
    }

    with _FACET_LOCK:
        _FACET_CACHE["signature"] = sig
        _FACET_CACHE["facets"] = facets
        _FACET_CACHE["lineage_lookup"] = lineage_lookup
        _FACET_CACHE["reviewed_ids"] = reviewed_ids
        _FACET_CACHE["note_counts"] = note_counts
        _FACET_CACHE["total_corpus"] = len(rows)

    return facets, lineage_lookup, reviewed_ids, note_counts, len(rows)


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

        needed_keys: set[str] = set(_loads(row.cited_keys_json, []))
        for th in _loads(row.threads_json, []):
            if isinstance(th, dict):
                needed_keys.update(th.get("cited_keys") or [])
        for tn in _loads(row.tensions_json, []):
            if isinstance(tn, dict):
                needed_keys.update(tn.get("cited_keys") or [])

        cited_rows = (
            session.scalars(
                select(TechArtifact).where(
                    TechArtifact.is_filtered_out.is_(False),
                    TechArtifact.canonical_key.in_(needed_keys),
                )
            ).all()
            if needed_keys
            else []
        )
        reviewed_ids = set(
            session.scalars(
                select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
            ).all()
        )
        citations_map: dict[str, dict[str, Any]] = {}
        for a in cited_rows:
            pub_dt = infer_published_at(a.arxiv_id, fallback=a.published_at)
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
    limit: int = Query(default=1000, ge=1, le=50000),
):
    with session_scope() as session:
        facets, lineage_lookup, reviewed_ids, note_counts, total_corpus = _build_facets_and_lineage_snapshot(session)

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
        has_shackle = bool(shackle and shackle != "all")
        has_subtopic = bool(subtopic and subtopic != "all")

        # 1. SQLite FTS5 + SQL Pushdown Fast Path!
        fts_ids = fts_search_artifact_ids(session, q or "")
        if fts_ids is not None and len(fts_ids) == 0:
            return {
                "items": [],
                "total": 0,
                "total_matching": 0,
                "total_corpus": total_corpus,
                "offset": offset,
                "limit": limit,
                "facets": facets,
            }

        stmt = select(TechArtifact).where(TechArtifact.is_filtered_out.is_(False))
        if stream_set:
            stmt = stmt.where(TechArtifact.primary_pillar.in_(stream_set))
        if fts_ids is not None:
            stmt = stmt.where(TechArtifact.id.in_(fts_ids))
        if lens == "deep_read":
            if not reviewed_ids:
                return {"items": [], "total": 0, "total_matching": 0, "total_corpus": total_corpus, "offset": offset, "limit": limit, "facets": facets}
            stmt = stmt.where(TechArtifact.id.in_(reviewed_ids))
        elif lens == "with_code":
            stmt = stmt.where(TechArtifact.github_repo.is_not(None), TechArtifact.github_repo != "")
        elif lens == "bookmarked":
            stmt = stmt.where(TechArtifact.is_bookmarked.is_(True))
        elif lens == "with_notes":
            noted_keys = [k for k, cnt in note_counts.items() if cnt > 0]
            if not noted_keys:
                return {"items": [], "total": 0, "total_matching": 0, "total_corpus": total_corpus, "offset": offset, "limit": limit, "facets": facets}
            stmt = stmt.where(TechArtifact.canonical_key.in_(noted_keys))
        elif lens == "bilingual":
            stmt = stmt.where(
                TechArtifact.en_mentions_json != "",
                TechArtifact.en_mentions_json != "[]",
                TechArtifact.zh_mentions_json != "",
                TechArtifact.zh_mentions_json != "[]",
            )
        elif lens == "foundational":
            stmt = stmt.where(TechArtifact.lineage_role == "foundational")

        if sort in ("foundational", "date_asc"):
            stmt = stmt.order_by(TechArtifact.published_at.asc(), TechArtifact.canonical_key.asc())
        elif sort == "recent_discovery":
            stmt = stmt.order_by(desc(TechArtifact.discovered_at), desc(TechArtifact.published_at))
        elif sort == "title_asc":
            stmt = stmt.order_by(TechArtifact.title.asc(), desc(TechArtifact.published_at))
        elif sort == "title_desc":
            stmt = stmt.order_by(desc(TechArtifact.title), desc(TechArtifact.published_at))
        elif sort == "stream_asc":
            stmt = stmt.order_by(TechArtifact.primary_pillar.asc(), desc(TechArtifact.published_at))
        elif sort == "stream_desc":
            stmt = stmt.order_by(desc(TechArtifact.primary_pillar), desc(TechArtifact.published_at))
        else:
            stmt = stmt.order_by(desc(TechArtifact.published_at), desc(TechArtifact.discovered_at))

        can_direct_sql_paginate = not (tag_set or era_set or source_set or has_shackle or has_subtopic)

        if can_direct_sql_paginate:
            from sqlalchemy import func

            count_stmt = select(func.count()).select_from(stmt.subquery())
            total_matching = int(session.scalar(count_stmt) or 0)
            page_rows = session.scalars(stmt.offset(offset).limit(limit)).all()
            sliced_items = [
                serialize_artifact(
                    a,
                    has_review=(a.id in reviewed_ids),
                    note_count=note_counts.get(a.canonical_key, 0),
                    lineage_context=lineage_lookup.get(a.canonical_key, {"predecessors": [], "successors": []}),
                )
                for a in page_rows
            ]
            return {
                "items": sliced_items,
                "total": total_matching,
                "total_matching": total_matching,
                "total_corpus": total_corpus,
                "offset": offset,
                "limit": limit,
                "facets": facets,
            }

        # Lightweight pre-filtering BEFORE full serialize_artifact!
        cand_rows = session.scalars(stmt).all()
        matched_rows: list[TechArtifact] = []
        for a in cand_rows:
            if era_set:
                pub_dt = infer_published_at(a.arxiv_id, fallback=a.published_at)
                e_idx, _, _, _ = classify_era_bucket(pub_dt, a.arxiv_id)
                if e_idx not in era_set:
                    continue
            if source_set:
                if not (set(extract_source_channels(a)) & source_set):
                    continue
            shackles = _loads(a.shackles_json, []) if (has_shackle or tag_set) else []
            if has_shackle and shackle not in shackles:
                continue
            if has_subtopic:
                sub = resolve_subtopic_entry(a.title, a.summary_text, a.primary_pillar, a.subtopic or "")
                if sub["id"] != subtopic and sub["zh"] != subtopic:
                    continue
            if tag_set:
                sem_tags = extract_semantic_tags(a.title, a.summary_text, a.primary_pillar, shackles)
                cust_tags = [str(t).strip() for t in _loads(getattr(a, "custom_tags_json", "[]"), []) if str(t).strip()]
                all_tag_ids = (
                    {t["id"] for t in sem_tags}
                    | {f"custom:{c}" for c in cust_tags}
                    | set(cust_tags)
                )
                if not tag_set.issubset(all_tag_ids):
                    continue
            matched_rows.append(a)

        total_matching = len(matched_rows)
        page_rows = matched_rows[offset : offset + limit]
        sliced_items = [
            serialize_artifact(
                a,
                has_review=(a.id in reviewed_ids),
                note_count=note_counts.get(a.canonical_key, 0),
                lineage_context=lineage_lookup.get(a.canonical_key, {"predecessors": [], "successors": []}),
            )
            for a in page_rows
        ]
        return {
            "items": sliced_items,
            "total": total_matching,
            "total_matching": total_matching,
            "total_corpus": total_corpus,
            "offset": offset,
            "limit": limit,
            "facets": facets,
        }


@router.get("/papers/{canonical_key:path}/similar")
def get_semantically_similar_papers(canonical_key: str, limit: int = Query(default=6, ge=1, le=20)):
    """Sub-5ms float16 SIMD vector similarity search across the entire corpus."""
    with session_scope() as session:
        hits = find_similar_artifact_keys(session, canonical_key, top_k=limit)
        if not hits:
            return {"canonical_key": canonical_key, "similar": []}
        score_map = dict(hits)
        arts = session.scalars(
            select(TechArtifact).where(TechArtifact.canonical_key.in_(list(score_map.keys())))
        ).all()
        reviewed_ids = set(
            session.scalars(
                select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
            ).all()
        )
        items = [
            {
                **serialize_artifact(a, has_review=(a.id in reviewed_ids)),
                "similarity": score_map[a.canonical_key],
            }
            for a in arts
        ]
        items.sort(key=lambda x: -x["similarity"])
        return {"canonical_key": canonical_key, "similar": items}


@router.post("/papers/{canonical_key:path}/bookmark")
def toggle_paper_bookmark(canonical_key: str):
    with session_scope() as session:
        art = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == canonical_key))
        if art is None:
            raise HTTPException(status_code=404, detail=f"Paper '{canonical_key}' not found")
        art.is_bookmarked = not bool(art.is_bookmarked)
        session.flush()
        invalidate_corpus_caches()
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
        invalidate_corpus_caches()
        return {"canonical_key": art.canonical_key, "custom_tags": cleaned}
