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


def _fetch_s2_bulk_map(arxiv_ids: list[str]) -> dict[str, dict[str, Any]]:
    """
    Fetch Semantic Scholar citation counts, venues, TLDRs, and references for up to 200 papers
    in ONE single `POST /graph/v1/paper/batch` request (100x fewer HTTP round-trips!).
    """
    from ai_deep_research.config import Settings

    clean_ids = [aid.strip() for aid in arxiv_ids if aid and aid.strip()]
    if not clean_ids:
        return {}

    s = Settings()
    headers = {"User-Agent": "Principia-AI-Research-Workbench/0.8"}
    if s.semantic_scholar_api_key.strip():
        headers["x-api-key"] = s.semantic_scholar_api_key.strip()

    out: dict[str, dict[str, Any]] = {}
    fields = "externalIds,citationCount,influentialCitationCount,venue,tldr,references.externalIds"
    url = f"https://api.semanticscholar.org/graph/v1/paper/batch?fields={fields}"

    try:
        with httpx.Client(timeout=18.0, headers=headers) as client:
            for start in range(0, len(clean_ids), 200):
                chunk = clean_ids[start : start + 200]
                resp = client.post(url, json={"ids": [f"ARXIV:{aid}" for aid in chunk]})
                if resp.status_code != 200:
                    continue
                items = resp.json()
                if not isinstance(items, list):
                    continue
                for aid, item in zip(chunk, items):
                    if not isinstance(item, dict):
                        continue
                    ref_arxiv_ids: list[str] = []
                    for ref in item.get("references") or []:
                        ext = (ref or {}).get("externalIds") or {}
                        raid = ext.get("ArXiv")
                        if raid:
                            ref_arxiv_ids.append(str(raid))
                    tldr_obj = item.get("tldr") or {}
                    out[aid] = {
                        "citation_count": int(item.get("citationCount") or 0),
                        "influential_citation_count": int(item.get("influentialCitationCount") or 0),
                        "venue": str(item.get("venue") or ""),
                        "s2_tldr": str(tldr_obj.get("text") or ""),
                        "reference_arxiv_ids": ref_arxiv_ids,
                    }
    except Exception:
        return out
    return out


def _fetch_enrichment_signals_parallel(
    arxiv_id: str | None,
    title: str,
    authors: str,
    artifact_type: str,
    github_repo: str | None,
    preloaded_s2: dict[str, Any] | None = None,
) -> dict[str, Any]:
    with httpx.Client(
        timeout=12.0,
        follow_redirects=True,
        headers={"User-Agent": "Principia-AI-Research-Workbench/0.8"},
    ) as client:
        s2 = preloaded_s2 if preloaded_s2 is not None else (fetch_semantic_scholar(arxiv_id, client) if arxiv_id else {})
        oa = (
            fetch_openalex(arxiv_id, title, authors, client)
            if arxiv_id
            else {"labs": detect_labs_from_text(authors)}
        )
        openreview = fetch_openreview_signals(title, client) if artifact_type == "paper" else {}
        alphaxiv = build_alphaxiv_signal(arxiv_id)
        gh = fetch_github_repro_signals(github_repo, client)
        hf = fetch_hf_assets(arxiv_id, client)
    return {
        "s2": s2,
        "oa": oa,
        "openreview": openreview,
        "alphaxiv": alphaxiv,
        "gh": gh,
        "hf": hf,
    }


def run_multi_dimensional_enrichment(
    session: Session,
    *,
    limit: int = 60,
    concurrency: int = 6,
) -> dict[str, Any]:
    """Run O(N) bilingual/cross-source alignment + S2 bulk POST /paper/batch + concurrent multi-worker enrichment."""
    from concurrent.futures import ThreadPoolExecutor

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

    if not targets:
        return {"bilingual": bilingual_stats, "papers_enriched": 0, "new_citation_edges": 0}

    from ai_deep_research.telemetry import finish_live_op, start_live_op, update_live_op

    op_id = start_live_op(
        "enrich",
        title_zh=f"学术图谱与开源复现多维富化 ({len(targets)} 篇)",
        title_en=f"Multi-Dimensional Scholarly & Code Enrichment ({len(targets)} papers)",
        phase_zh="[1/2] Semantic Scholar 批量引文查询 (POST /paper/batch)",
        phase_en="[1/2] Semantic Scholar Bulk Citation Batch",
        phase_index=1,
        total_phases=2,
        total=len(targets),
    )

    try:
        # Bulk-fetch Semantic Scholar in 1 single POST /paper/batch call!
        bulk_s2 = _fetch_s2_bulk_map([t.arxiv_id for t in targets if t.arxiv_id])

        known_by_key = {
            r.canonical_key: r
            for r in session.scalars(select(TechArtifact)).all()
        }
        existing_edges = {
            (e.from_key, e.to_key, e.relation_type)
            for e in session.scalars(select(LineageEdge)).all()
        }

        update_live_op(
            op_id,
            phase_zh=f"[2/2] 并行拉取 OpenAlex / OpenReview / GitHub / HF 信号 (0 / {len(targets)})",
            phase_en=f"[2/2] Parallel OpenAlex / OpenReview / GitHub / HF Signals (0 / {len(targets)})",
            phase_index=2,
            total_phases=2,
            current=0,
            total=len(targets),
            force_flush=True,
        )

        with ThreadPoolExecutor(max_workers=max(1, min(concurrency, len(targets)))) as pool:
            futs = [
                (
                    art,
                    pool.submit(
                        _fetch_enrichment_signals_parallel,
                        art.arxiv_id,
                        art.title,
                        art.authors,
                        art.artifact_type,
                        art.github_repo,
                        bulk_s2.get(art.arxiv_id or ""),
                    ),
                )
                for art in targets
            ]

            total_new_edges = 0
            for idx, (art, fut) in enumerate(futs, start=1):
                sig = fut.result()
                s2, oa, openreview, alphaxiv, gh, hf = (
                    sig["s2"],
                    sig["oa"],
                    sig["openreview"],
                    sig["alphaxiv"],
                    sig["gh"],
                    sig["hf"],
                )
                try:
                    enrichment: dict[str, Any] = json.loads(art.enrichment_json or "{}")
                except Exception:
                    enrichment = {}

                citation_count = max(int(s2.get("citation_count") or 0), int(oa.get("cited_by_count") or 0))
                labs = oa.get("labs") or detect_labs_from_text(art.authors)
                enrichment["scholar"] = {
                    "citation_count": citation_count,
                    "influential_citation_count": int(s2.get("influential_citation_count") or 0),
                    "venue": s2.get("venue") or "",
                    "labs": labs,
                    "concepts": oa.get("concepts") or [],
                    "s2_tldr": s2.get("s2_tldr") or "",
                }
                enrichment["discussions"] = {"openreview": openreview, "alphaxiv": alphaxiv}
                enrichment["repro"] = {"github": gh, "huggingface": hf}
                art.enrichment_json = json.dumps(enrichment, ensure_ascii=False)

                for rid in s2.get("reference_arxiv_ids") or []:
                    ck = f"arxiv:{rid}"
                    target = known_by_key.get(ck)
                    if target and target.canonical_key != art.canonical_key:
                        rel = "extends" if target.primary_pillar == art.primary_pillar else "transfers_to"
                        etup = (target.canonical_key, art.canonical_key, rel)
                        if etup not in existing_edges:
                            existing_edges.add(etup)
                            session.add(
                                LineageEdge(
                                    from_key=target.canonical_key,
                                    to_key=art.canonical_key,
                                    relation_type=rel,
                                    delta_summary=f"[Semantic Scholar Verified Citation] 《{art.title[:56]}》正式引用了前置工作《{target.title[:48]}》。",
                                )
                            )
                            total_new_edges += 1

                update_live_op(
                    op_id,
                    current=idx,
                    total=len(targets),
                    current_item=f"{art.canonical_key} · {art.short_moniker or art.title[:36]}",
                    metrics={"citation_edges_added": total_new_edges},
                )

        session.flush()
        finish_live_op(
            op_id,
            summary_zh=f"学术富化完成：{len(targets)} 篇文献 · 新增 +{total_new_edges} 条真实引文边",
            summary_en=f"Enrichment complete: {len(targets)} papers · +{total_new_edges} citation edges",
        )
        return {
            "bilingual": bilingual_stats,
            "papers_enriched": len(targets),
            "new_citation_edges": total_new_edges,
        }
    except Exception as exc:
        finish_live_op(op_id, status="failed", summary_zh=f"富化失败: {exc}", summary_en=f"Enrichment failed: {exc}")
        raise
