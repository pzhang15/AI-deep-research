from __future__ import annotations

from typing import Any

from fastapi import APIRouter
from sqlalchemy import select

from ai_deep_research.briefing import format_published_ym, infer_moniker, infer_published_at, synthesize_distilled_headlines
from ai_deep_research.db import session_scope
from ai_deep_research.models import DeepReview, TechArtifact
from ai_deep_research.ontology import (
    ONTOLOGY_EDGES,
    ONTOLOGY_ERAS,
    ONTOLOGY_LANES,
    ONTOLOGY_NODES,
)
from ai_deep_research.reviewer import AI_REVIEW_MODES

router = APIRouter(prefix="/api/ontology", tags=["ontology"])


@router.get("")
def get_knowledge_ontology():
    """Return the complete AI Researcher Tooling & Concept Ontology hydrated with linked workbench papers."""
    with session_scope() as session:
        reviewed_ids = set(
            session.scalars(
                select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
            ).all()
        )
        all_keys: set[str] = set()
        for n in ONTOLOGY_NODES:
            all_keys.update(n.get("paper_keys") or [])

        paper_rows = (
            session.scalars(select(TechArtifact).where(TechArtifact.canonical_key.in_(all_keys))).all()
            if all_keys
            else []
        )
        papers_map: dict[str, dict[str, Any]] = {}
        for a in paper_rows:
            pub_dt = a.published_at or infer_published_at(a.arxiv_id)
            moniker = infer_moniker(a.title, a.short_moniker or "")
            zh_head, en_head = synthesize_distilled_headlines(
                title=a.title,
                summary_text=a.summary_text,
                primary_pillar=a.primary_pillar,
                short_moniker=moniker,
                explicit_zh=getattr(a, "title_zh", "") or "",
                explicit_en=getattr(a, "headline_en", "") or "",
            )
            papers_map[a.canonical_key] = {
                "canonical_key": a.canonical_key,
                "short_moniker": moniker,
                "title": a.title,
                "title_zh": zh_head,
                "headline_en": en_head,
                "primary_pillar": a.primary_pillar,
                "published_ym": format_published_ym(pub_dt, a.arxiv_id),
                "has_review": a.id in reviewed_ids,
            }

        hydrated_nodes = []
        for n in ONTOLOGY_NODES:
            linked = [papers_map[k] for k in (n.get("paper_keys") or []) if k in papers_map]
            hydrated_nodes.append({**n, "linked_papers": linked})

        return {
            "eras": ONTOLOGY_ERAS,
            "lanes": ONTOLOGY_LANES,
            "nodes": hydrated_nodes,
            "edges": ONTOLOGY_EDGES,
        }
