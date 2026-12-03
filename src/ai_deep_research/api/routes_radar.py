from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import desc, select

from ai_deep_research.api.schemas import serialize_artifact
from ai_deep_research.db import session_scope
from ai_deep_research.models import DeepReview, LineageEdge, ResearchHypothesis, ResearchNote, SourceRun, TechArtifact
from ai_deep_research.reviewer import AI_REVIEW_MODES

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
    limit: int = Query(default=120, ge=1, le=2000),
):
    with session_scope() as session:
        reviewed_ids = set(
            session.scalars(
                select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
            ).all()
        )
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
        ql = q.strip().lower() if q else ""
        for a in rows:
            is_rev = a.id in reviewed_ids
            if has_review_only and not is_rev:
                continue
            if has_repo_only and not a.github_repo:
                continue
            if bilingual_only and (
                a.en_mentions_json in ("", "[]") or a.zh_mentions_json in ("", "[]")
            ):
                continue
            if ql:
                hay = f"{a.title} {a.tldr_zh} {a.summary_text} {a.authors} {a.canonical_key}".lower()
                if ql not in hay:
                    continue
            items.append(serialize_artifact(a, has_review=is_rev))
            if len(items) >= limit:
                break
        return {"items": items, "total": len(items)}


@router.get("/stats")
def radar_stats():
    import json

    with session_scope() as session:
        all_rows = session.scalars(select(TechArtifact)).all()
        reviews = session.scalars(
            select(DeepReview)
            .where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
            .order_by(desc(DeepReview.reviewed_at))
        ).all()
        reviewed_ids = {r.artifact_id for r in reviews}
        sources_count = len(set(session.scalars(select(SourceRun.source_id)).all()))
        edge_count = len(session.scalars(select(LineageEdge.id)).all())
        hyp_count = len(session.scalars(select(ResearchHypothesis.id)).all())
        note_count = len(session.scalars(select(ResearchNote.id)).all())

        art_by_id = {a.id: a for a in all_rows}
        seen_art: set[int] = set()
        recent_dossiers = []
        for r in reviews:
            if r.artifact_id in seen_art:
                continue
            art = art_by_id.get(r.artifact_id)
            if not art or art.is_filtered_out:
                continue
            seen_art.add(r.artifact_id)
            eq_cnt = len(json.loads(r.extracted_equations_json or "[]"))
            code_cnt = len(json.loads(r.extracted_code_json or "[]"))
            short_title = art.title.split(":")[0].strip()
            if len(short_title) > 28:
                short_title = short_title[:26] + "…"
            recent_dossiers.append(
                {
                    "canonical_key": art.canonical_key,
                    "short_title": short_title,
                    "title": art.title,
                    "primary_pillar": art.primary_pillar,
                    "total_score": art.total_score,
                    "equation_count": eq_cnt,
                    "code_count": code_cnt,
                    "reviewed_at": r.reviewed_at.isoformat() if r.reviewed_at else None,
                }
            )
            if len(recent_dossiers) >= 12:
                break

        kept = [a for a in all_rows if not a.is_filtered_out]
        filtered = [a for a in all_rows if a.is_filtered_out]
        deep_dive_queue = [a for a in kept if a.tier in ("deep_dive", "seed")]
        radar_tier = [a for a in kept if a.tier == "radar"]
        bilingual_hits = [
            a for a in kept if (a.en_mentions_json not in ("", "[]") and a.zh_mentions_json not in ("", "[]"))
        ]
        code_backed = [a for a in kept if a.github_repo]

        pillar_counts: dict[str, int] = {}
        pillar_telemetry: dict[str, dict] = {}
        for a in kept:
            pid = a.primary_pillar
            pillar_counts[pid] = pillar_counts.get(pid, 0) + 1
            entry = pillar_telemetry.setdefault(
                pid,
                {"count": 0, "reviewed": 0, "high_snr": 0, "scores": []},
            )
            entry["count"] += 1
            if a.id in reviewed_ids:
                entry["reviewed"] += 1
            if a.total_score >= 85:
                entry["high_snr"] += 1
            entry["scores"].append(a.total_score)

        for pid, entry in pillar_telemetry.items():
            scs = sorted(entry["scores"], reverse=True)
            entry["max_score"] = scs[0] if scs else 0.0
            entry["avg_score"] = round(sum(scs) / len(scs), 1) if scs else 0.0
            entry["top_scores"] = scs[:8]
            del entry["scores"]

        from ai_deep_research.graph_evolution import ensure_dynamic_ontology_seeded
        from ai_deep_research.ingestors.radar import get_effective_sources
        from ai_deep_research.models import OntologyConceptEdge, OntologyConceptNode

        ensure_dynamic_ontology_seeded(session)
        ont_node_count = len(session.scalars(select(OntologyConceptNode.id)).all())
        ont_edge_count = len(session.scalars(select(OntologyConceptEdge.id)).all())

        eff_sources = get_effective_sources(session)
        enabled_sources_count = sum(1 for s in eff_sources if s.get("enabled", True))

        return {
            "sources_scanned": max(sources_count, enabled_sources_count),
            "enabled_sources_count": enabled_sources_count,
            "total_sources_count": len(eff_sources),
            "total_kept": len(kept),
            "deep_dive_count": len(deep_dive_queue),
            "radar_count": len(radar_tier),
            "reviewed_count": len(reviewed_ids),
            "bilingual_resonance_count": len(bilingual_hits),
            "code_backed_count": len(code_backed),
            "filtered_noise_count": len(filtered),
            "lineage_edge_count": edge_count,
            "ontology_node_count": ont_node_count,
            "ontology_edge_count": ont_edge_count,
            "hypothesis_count": hyp_count,
            "note_count": note_count,
            "pillar_counts": pillar_counts,
            "pillar_telemetry": pillar_telemetry,
            "recent_dossiers": recent_dossiers[:8],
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
