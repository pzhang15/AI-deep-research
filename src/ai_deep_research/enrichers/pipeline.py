from __future__ import annotations

import json
import logging
from typing import Any

import httpx
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from ai_deep_research.enrichers.discussions import build_alphaxiv_signal, fetch_openreview_signals
from ai_deep_research.enrichers.repro import fetch_github_repro_signals, fetch_hf_assets
from ai_deep_research.enrichers.scholar import detect_labs_from_text, fetch_openalex, fetch_semantic_scholar
from ai_deep_research.ingestors.bilingual import align_bilingual_mentions
from ai_deep_research.models import LineageEdge, TechArtifact

logger = logging.getLogger(__name__)


def enrich_artifact(session: Session, artifact: TechArtifact, client: httpx.Client | None = None) -> dict[str, Any]:
    """Run all 4 multi-dimensional enrichers (Scholar/OpenAlex, OpenReview/alphaXiv, GitHub/HF) on one artifact."""
    close_client = False
    if client is None:
        client = httpx.Client(
            timeout=15.0,
            follow_redirects=True,
            headers={"User-Agent": "AI-Deep-Research-Observatory/0.2 (+https://github.com/pzhang15/AI-deep-research)"},
        )
        close_client = True

    try:
        try:
            enrichment: dict[str, Any] = json.loads(artifact.enrichment_json or "{}")
        except Exception:
            enrichment = {}

        # 1. Academic Citation & Lab Graph (Semantic Scholar + OpenAlex)
        s2 = fetch_semantic_scholar(artifact.arxiv_id, client) if artifact.arxiv_id else {}
        oa = (
            fetch_openalex(artifact.arxiv_id, artifact.title, artifact.authors, client)
            if artifact.arxiv_id
            else {"labs": detect_labs_from_text(artifact.authors)}
        )

        citation_count = max(int(s2.get("citation_count") or 0), int(oa.get("cited_by_count") or 0))
        influential_citations = int(s2.get("influential_citation_count") or 0)
        labs = oa.get("labs") or detect_labs_from_text(artifact.authors)

        enrichment["scholar"] = {
            "citation_count": citation_count,
            "influential_citation_count": influential_citations,
            "venue": s2.get("venue") or "",
            "labs": labs,
            "concepts": oa.get("concepts") or [],
            "s2_tldr": s2.get("s2_tldr") or "",
        }

        # Automatically link real Semantic Scholar references to known papers in DB
        ref_ids = s2.get("reference_arxiv_ids") or []
        new_edges = 0
        if ref_ids:
            candidate_keys = [f"arxiv:{rid}" for rid in ref_ids]
            known = session.scalars(
                select(TechArtifact).where(TechArtifact.canonical_key.in_(candidate_keys))
            ).all()
            for target in known:
                if target.canonical_key == artifact.canonical_key:
                    continue
                rel = "extends" if target.primary_pillar == artifact.primary_pillar else "transfers_to"
                exists = session.scalar(
                    select(LineageEdge).where(
                        LineageEdge.from_key == target.canonical_key,
                        LineageEdge.to_key == artifact.canonical_key,
                        LineageEdge.relation_type == rel,
                    )
                )
                if exists is None:
                    session.add(
                        LineageEdge(
                            from_key=target.canonical_key,
                            to_key=artifact.canonical_key,
                            relation_type=rel,
                            delta_summary=f"[Semantic Scholar Verified Citation] 《{artifact.title[:56]}》正式引用了前置工作《{target.title[:48]}》。",
                        )
                    )
                    new_edges += 1

        # 2. Peer Debate & Review Signals (OpenReview + alphaXiv)
        openreview = fetch_openreview_signals(artifact.title, client) if artifact.artifact_type == "paper" else {}
        alphaxiv = build_alphaxiv_signal(artifact.arxiv_id)
        enrichment["discussions"] = {
            "openreview": openreview,
            "alphaxiv": alphaxiv,
        }

        # Attach alphaXiv / OpenReview links to en_mentions if missing
        en_mentions = json.loads(artifact.en_mentions_json or "[]")
        existing_urls = {m.get("url") for m in en_mentions}
        if alphaxiv.get("url") and alphaxiv["url"] not in existing_urls:
            en_mentions.append({"source": "alphaXiv", "url": alphaxiv["url"], "label": alphaxiv["label"]})
            existing_urls.add(alphaxiv["url"])
        if openreview.get("url") and openreview["url"] not in existing_urls:
            en_mentions.append(
                {
                    "source": "OpenReview",
                    "url": openreview["url"],
                    "label": openreview.get("venue") or "OpenReview",
                }
            )
        artifact.en_mentions_json = json.dumps(en_mentions, ensure_ascii=False)

        # 3. Implementation & Reproducibility Signals (GitHub + HuggingFace Hub)
        gh = fetch_github_repro_signals(artifact.github_repo, client)
        hf = fetch_hf_assets(artifact.arxiv_id, client)
        enrichment["repro"] = {
            "github": gh,
            "huggingface": hf,
        }

        artifact.enrichment_json = json.dumps(enrichment, ensure_ascii=False)

        # Refine Rigor & Resonance scores based on verified multi-dimensional signals
        rigor_boost = 0.0
        if gh.get("has_training_code"):
            rigor_boost += 2.0
        if openreview.get("venue"):
            rigor_boost += 2.0
        if labs:
            rigor_boost += 1.5
        if rigor_boost > 0 and not artifact.is_seed_lineage:
            artifact.rigor_score = min(98.0, round(artifact.rigor_score + rigor_boost, 1))

        res_boost = 0.0
        if citation_count >= 50:
            res_boost += 3.0
        if gh.get("stars", 0) >= 500:
            res_boost += 2.5
        if hf.get("model_count", 0) > 0:
            res_boost += 1.5
        if res_boost > 0 and not artifact.is_seed_lineage:
            artifact.resonance_score = min(98.0, round(artifact.resonance_score + res_boost, 1))

        artifact.total_score = round(
            artifact.paradigm_score * 0.45 + artifact.rigor_score * 0.35 + artifact.resonance_score * 0.20, 1
        )
        session.flush()
        return {"canonical_key": artifact.canonical_key, "new_citation_edges": new_edges, "enrichment": enrichment}
    finally:
        if close_client:
            client.close()


def run_multi_dimensional_enrichment(session: Session, *, limit: int = 12) -> dict[str, Any]:
    """Run bilingual ENxZH alignment + multi-dimensional enrichment on top priority papers."""
    bilingual_stats = align_bilingual_mentions(session)

    targets = session.scalars(
        select(TechArtifact)
        .where(
            TechArtifact.artifact_type == "paper",
            TechArtifact.is_filtered_out.is_(False),
            TechArtifact.arxiv_id.is_not(None),
        )
        .order_by(desc(TechArtifact.total_score))
        .limit(limit)
    ).all()

    enriched = 0
    total_new_edges = 0
    with httpx.Client(
        timeout=15.0,
        follow_redirects=True,
        headers={"User-Agent": "AI-Deep-Research-Observatory/0.2 (+https://github.com/pzhang15/AI-deep-research)"},
    ) as client:
        for art in targets:
            res = enrich_artifact(session, art, client=client)
            enriched += 1
            total_new_edges += int(res.get("new_citation_edges") or 0)

    return {
        "bilingual": bilingual_stats,
        "papers_enriched": enriched,
        "new_citation_edges": total_new_edges,
    }
