from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import desc, select

from ai_deep_research.api.schemas import serialize_artifact
from ai_deep_research.db import session_scope
from ai_deep_research.models import DeepReview, SourceRun, TechArtifact

router = APIRouter(prefix="/api/radar", tags=["radar"])


@router.get("")
def list_radar(
    pillar: str | None = Query(default=None),
    tier: str | None = Query(default=None),
    bilingual_only: bool = Query(default=False),
    has_repo_only: bool = Query(default=False),
    has_review_only: bool = Query(default=False),
    include_seeds: bool = Query(default=True),
    q: str | None = Query(default=None),
    limit: int = Query(default=60, ge=1, le=200),
):
    with session_scope() as session:
        reviewed_ids = set(session.scalars(select(DeepReview.artifact_id)).all())
        stmt = select(TechArtifact).where(TechArtifact.is_filtered_out.is_(False))
        if pillar and pillar != "all":
            stmt = stmt.where(TechArtifact.primary_pillar == pillar)
        if tier and tier != "all":
            stmt = stmt.where(TechArtifact.tier == tier)
        if not include_seeds:
            stmt = stmt.where(TechArtifact.is_seed_lineage.is_(False))
        stmt = stmt.order_by(desc(TechArtifact.total_score), desc(TechArtifact.discovered_at))
        rows = session.scalars(stmt).all()

        items = []
        for a in rows:
            item = serialize_artifact(a, has_review=(a.id in reviewed_ids))
            if bilingual_only and not item["is_bilingual"]:
                continue
            if has_repo_only and not item["github_repo"]:
                continue
            if has_review_only and not item["has_review"]:
                continue
            if q:
                ql = q.lower()
                hay = f"{item['title']} {item['tldr_zh']} {item['summary_text']} {item['authors']} {item['canonical_key']}".lower()
                if ql not in hay:
                    continue
            items.append(item)
            if len(items) >= limit:
                break
        return {"items": items, "total": len(items)}


@router.get("/stats")
def radar_stats():
    with session_scope() as session:
        all_rows = session.scalars(select(TechArtifact)).all()
        reviewed_ids = set(session.scalars(select(DeepReview.artifact_id)).all())
        sources_count = len(set(session.scalars(select(SourceRun.source_id)).all()))

        kept = [a for a in all_rows if not a.is_filtered_out]
        filtered = [a for a in all_rows if a.is_filtered_out]
        deep_dive_queue = [a for a in kept if a.tier in ("deep_dive", "seed")]
        radar_tier = [a for a in kept if a.tier == "radar"]
        bilingual_hits = [
            a for a in kept if (a.en_mentions_json not in ("", "[]") and a.zh_mentions_json not in ("", "[]"))
        ]

        pillar_counts: dict[str, int] = {}
        for a in kept:
            pillar_counts[a.primary_pillar] = pillar_counts.get(a.primary_pillar, 0) + 1

        return {
            "sources_scanned": max(sources_count, 4),
            "deep_dive_count": len(deep_dive_queue),
            "radar_count": len(radar_tier),
            "reviewed_count": len(reviewed_ids),
            "bilingual_resonance_count": len(bilingual_hits),
            "filtered_noise_count": len(filtered),
            "pillar_counts": pillar_counts,
        }


@router.get("/filtered")
def list_filtered_noise(limit: int = Query(default=50, ge=1, le=200)):
    with session_scope() as session:
        rows = session.scalars(
            select(TechArtifact)
            .where(TechArtifact.is_filtered_out.is_(True))
            .order_by(desc(TechArtifact.discovered_at))
            .limit(limit)
        ).all()
        return {"items": [serialize_artifact(a) for a in rows], "total": len(rows)}


@router.post("/{canonical_key:path}/rescue")
def rescue_filtered_artifact(canonical_key: str):
    """Rescue a falsely filtered artifact back into the active radar feed."""
    with session_scope() as session:
        art = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == canonical_key))
        if art is None:
            raise HTTPException(status_code=404, detail="Artifact not found")
        art.is_filtered_out = False
        art.filter_reason = None
        if art.tier == "archive":
            art.tier = "radar"
        session.flush()
        return {"rescued": True, "artifact": serialize_artifact(art)}
