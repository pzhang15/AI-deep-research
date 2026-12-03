from __future__ import annotations

import json
import logging
import re
from collections import Counter
from datetime import datetime, timezone
from typing import Any

import numpy as np
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from ai_deep_research.briefing import (
    ensure_research_briefings,
    format_published_ym,
    infer_moniker,
    infer_published_at,
    resolve_subtopic_entry,
    synthesize_distilled_headlines,
)
from ai_deep_research.data_engine.vector_store import compute_offline_hybrid_vector
from ai_deep_research.llm import llm_client
from ai_deep_research.models import (
    DeepReview,
    GraphEvolutionLog,
    LineageEdge,
    OntologyConceptEdge,
    OntologyConceptNode,
    TechArtifact,
)
from ai_deep_research.ontology import (
    ONTOLOGY_EDGES,
    ONTOLOGY_ERAS,
    ONTOLOGY_LANES,
    ONTOLOGY_NODES,
)
from ai_deep_research.reviewer import AI_REVIEW_MODES

logger = logging.getLogger(__name__)

VALID_LANE_IDS = {ln["id"] for ln in ONTOLOGY_LANES}
VALID_ONT_RELATIONS = {"generalizes", "recombines", "fixes_bottleneck", "dual_of"}


def _loads_list(raw: str | None) -> list[Any]:
    if not raw:
        return []
    try:
        val = json.loads(raw)
        return val if isinstance(val, list) else []
    except Exception:
        return []


def current_iso_week_key(dt: datetime | None = None) -> str:
    now = dt or datetime.now(timezone.utc)
    iso_y, iso_w, _ = now.isocalendar()
    return f"{iso_y}-W{iso_w:02d}"


def ensure_dynamic_ontology_seeded(session: Session) -> dict[str, int]:
    """Idempotently bootstrap persisted OntologyConceptNode and OntologyConceptEdge rows from foundational seeds."""
    existing_ids = set(session.scalars(select(OntologyConceptNode.id)).all())
    nodes_added = 0
    for item in ONTOLOGY_NODES:
        nid = item["id"]
        if nid in existing_ids:
            continue
        session.add(
            OntologyConceptNode(
                id=nid,
                lane=item["lane"],
                era_index=int(item["era_index"]),
                year_hint=str(item.get("year_hint") or "2025"),
                is_modern_synthesis=bool(item.get("is_modern_synthesis", False)),
                source_mode="seed",
                name_zh=item["name_zh"],
                name_en=item["name_en"],
                short_zh=item["short_zh"],
                short_en=item["short_en"],
                subtitle_zh=item.get("subtitle_zh") or "",
                subtitle_en=item.get("subtitle_en") or "",
                formula=item.get("formula") or "",
                demystified_zh=item.get("demystified_zh") or "",
                demystified_en=item.get("demystified_en") or "",
                role_zh=item.get("role_zh") or "",
                role_en=item.get("role_en") or "",
                properties_zh_json=json.dumps(item.get("properties_zh") or [], ensure_ascii=False),
                properties_en_json=json.dumps(item.get("properties_en") or [], ensure_ascii=False),
                why_important_zh=item.get("why_important_zh") or "",
                why_important_en=item.get("why_important_en") or "",
                limitations_zh=item.get("limitations_zh") or "",
                limitations_en=item.get("limitations_en") or "",
                paper_keys_json=json.dumps(item.get("paper_keys") or [], ensure_ascii=False),
            )
        )
        existing_ids.add(nid)
        nodes_added += 1

    if nodes_added > 0:
        session.flush()

    existing_edge_triples = {
        (e.from_id, e.to_id, e.relation)
        for e in session.scalars(select(OntologyConceptEdge)).all()
    }
    edges_added = 0
    for ed in ONTOLOGY_EDGES:
        triple = (ed["from_id"], ed["to_id"], ed["relation"])
        if triple in existing_edge_triples:
            continue
        if ed["from_id"] not in existing_ids or ed["to_id"] not in existing_ids:
            continue
        session.add(
            OntologyConceptEdge(
                from_id=ed["from_id"],
                to_id=ed["to_id"],
                relation=ed["relation"],
                delta_zh=ed.get("delta_zh") or "",
                delta_en=ed.get("delta_en") or "",
                source_mode="seed",
            )
        )
        existing_edge_triples.add(triple)
        edges_added += 1

    if edges_added > 0:
        session.flush()

    return {"nodes_added": nodes_added, "edges_added": edges_added}


def link_papers_to_ontology_dynamically(session: Session) -> int:
    """
    Dynamically attach active & AI-reviewed corpus papers to matching OntologyConceptNodes
    via cross-lingual semantic vector similarity + lexical concept signature matching.
    """
    ensure_dynamic_ontology_seeded(session)
    nodes = session.scalars(select(OntologyConceptNode)).all()
    if not nodes:
        return 0

    reviewed_ids = set(
        session.scalars(
            select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
        ).all()
    )
    active_papers = session.scalars(
        select(TechArtifact)
        .where(TechArtifact.is_filtered_out.is_(False), TechArtifact.artifact_type == "paper")
        .order_by(desc(TechArtifact.total_score), desc(TechArtifact.published_at))
        .limit(300)
    ).all()
    if not active_papers:
        return 0

    # Build L2-normalized semantic vectors for ontology nodes and papers
    node_vecs = np.stack(
        [
            compute_offline_hybrid_vector(
                f"{n.name_en} {n.short_en} {n.subtitle_en}",
                f"{n.name_zh} {n.short_zh} {n.subtitle_zh}",
                f"{n.demystified_en} {n.demystified_zh} {n.role_en}",
            )
            for n in nodes
        ],
        axis=0,
    )
    paper_vecs = np.stack(
        [
            compute_offline_hybrid_vector(
                p.title,
                p.title_zh or "",
                f"{p.summary_text[:1000]} {p.tldr_en or ''} {p.tldr_zh or ''}",
            )
            for p in active_papers
        ],
        axis=0,
    )
    # Cosine similarity matrix: shape (num_papers, num_nodes)
    sim_matrix = paper_vecs @ node_vecs.T

    updated_links = 0
    node_key_sets: dict[str, list[str]] = {
        n.id: [str(k) for k in _loads_list(n.paper_keys_json) if str(k)] for n in nodes
    }

    for p_idx, paper in enumerate(active_papers):
        is_reviewed = paper.id in reviewed_ids
        if not is_reviewed and paper.total_score < 78 and not paper.is_seed_lineage:
            continue
        scores = sim_matrix[p_idx]
        best_n_idx = int(np.argmax(scores))
        best_sim = float(scores[best_n_idx])
        threshold = 0.34 if is_reviewed else 0.42
        if best_sim >= threshold:
            target_node = nodes[best_n_idx]
            cur_list = node_key_sets[target_node.id]
            if paper.canonical_key not in cur_list and len(cur_list) < 8:
                cur_list.append(paper.canonical_key)
                target_node.paper_keys_json = json.dumps(cur_list, ensure_ascii=False)
                updated_links += 1

    if updated_links > 0:
        session.flush()
    return updated_links


def discover_semantic_lineage_edges(
    session: Session,
    *,
    focus_keys: set[str] | None = None,
    max_new_edges: int = 24,
) -> list[LineageEdge]:
    """
    Dynamically discover missing directed intellectual evolution edges across the active corpus
    using Float16/512d vector similarity, subtopic continuity, and strict chronological DAG ordering.
    Bounded to the top 240 priority/high-SNR works so 25k+ corpora execute in <12ms.
    """
    from ai_deep_research.data_engine.vector_store import HASH_DIM, _decode_f16
    from ai_deep_research.models import ArtifactVector

    reviewed_ids = set(
        session.scalars(
            select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
        ).all()
    )

    priority_stmt = select(TechArtifact).where(
        TechArtifact.is_filtered_out.is_(False),
        TechArtifact.artifact_type == "paper",
        (
            TechArtifact.is_seed_lineage.is_(True)
            | TechArtifact.is_bookmarked.is_(True)
            | (TechArtifact.id.in_(reviewed_ids) if reviewed_ids else False)
            | (TechArtifact.canonical_key.in_(focus_keys) if focus_keys else False)
        ),
    )
    priority_papers = list(session.scalars(priority_stmt).all())
    seen_ids = {p.id for p in priority_papers}

    cap = 240
    if len(priority_papers) < cap:
        top_extra = session.scalars(
            select(TechArtifact)
            .where(
                TechArtifact.is_filtered_out.is_(False),
                TechArtifact.artifact_type == "paper",
            )
            .order_by(desc(TechArtifact.total_score), desc(TechArtifact.published_at))
            .limit(cap)
        ).all()
        for p in top_extra:
            if p.id not in seen_ids:
                priority_papers.append(p)
                seen_ids.add(p.id)
                if len(priority_papers) >= cap:
                    break

    papers = priority_papers
    if len(papers) < 2:
        return []

    existing_pairs = {
        (e.from_key, e.to_key)
        for e in session.scalars(select(LineageEdge)).all()
    }
    in_degree: Counter[str] = Counter(to_k for _, to_k in existing_pairs)

    cand_keys = [p.canonical_key for p in papers]
    stored_vecs: dict[str, np.ndarray] = {}
    for vrow in session.scalars(
        select(ArtifactVector).where(
            ArtifactVector.canonical_key.in_(cand_keys),
            ArtifactVector.dim == HASH_DIM,
        )
    ).all():
        try:
            stored_vecs[vrow.canonical_key] = _decode_f16(vrow.vector_f16_b85, HASH_DIM)
        except Exception:
            pass

    now_utc = datetime.now(timezone.utc)
    dated_papers: list[tuple[datetime, TechArtifact, np.ndarray, str]] = []
    for p in papers:
        dt = infer_published_at(p.arxiv_id, fallback=p.published_at) or p.discovered_at or now_utc
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        vec = stored_vecs.get(p.canonical_key)
        if vec is None:
            vec = compute_offline_hybrid_vector(
                p.title,
                p.title_zh or "",
                f"{p.summary_text[:1000]} {p.tldr_en or ''}",
            )
        moniker_lc = infer_moniker(p.title, p.short_moniker or "").strip().lower()
        dated_papers.append((dt, p, vec, moniker_lc))

    dated_papers.sort(key=lambda item: (item[0], item[1].canonical_key))
    vecs = np.stack([item[2] for item in dated_papers], axis=0)
    sim_mat = vecs @ vecs.T

    created: list[LineageEdge] = []
    # Iterate newest-to-oldest so newly ingested & AI-reviewed weekly papers are prioritized first!
    for idx in range(len(dated_papers) - 1, 0, -1):
        dt_new, art_new, _, _ = dated_papers[idx]
        if focus_keys is not None and art_new.canonical_key not in focus_keys:
            continue
        is_important = (
            art_new.id in reviewed_ids
            or art_new.is_seed_lineage
            or art_new.is_bookmarked
            or (focus_keys is not None and art_new.canonical_key in focus_keys)
            or art_new.total_score >= 82.0
        )
        if not is_important or in_degree[art_new.canonical_key] >= 3:
            continue

        candidates: list[tuple[float, TechArtifact]] = []
        hay_new = f"{art_new.title} {art_new.summary_text}".lower()
        for prev_idx in range(idx):
            dt_old, art_old, _, old_moniker = dated_papers[prev_idx]
            if dt_old >= dt_new or art_old.canonical_key == art_new.canonical_key:
                continue
            if (art_old.canonical_key, art_new.canonical_key) in existing_pairs:
                continue
            if (art_new.canonical_key, art_old.canonical_key) in existing_pairs:
                continue
            sim = float(sim_mat[idx, prev_idx])
            if sim < 0.08:
                continue
            explicit_mention = (
                (len(old_moniker) >= 4 and old_moniker in hay_new)
                or (bool(art_old.arxiv_id) and art_old.arxiv_id.lower() in hay_new)
            )
            eff_score = sim + (0.28 if explicit_mention else 0.0)
            if eff_score >= 0.36:
                candidates.append((eff_score, art_old))

        candidates.sort(key=lambda x: x[0], reverse=True)
        for _, parent in candidates[:2]:
            if len(created) >= max_new_edges:
                break
            rel = "extends" if parent.primary_pillar == art_new.primary_pillar else "transfers_to"
            p_moniker = infer_moniker(parent.title, parent.short_moniker or "")
            c_moniker = infer_moniker(art_new.title, art_new.short_moniker or "")
            sub_entry = resolve_subtopic_entry(
                art_new.title, art_new.summary_text, art_new.primary_pillar, art_new.subtopic or ""
            )
            edge = LineageEdge(
                from_key=parent.canonical_key,
                to_key=art_new.canonical_key,
                relation_type=rel,
                mechanism_delta_short=f"承接 {p_moniker} 深化{sub_entry['zh']}"[:36],
                mechanism_delta_short_en=f"Advances {p_moniker} on {sub_entry['en']}"[:44],
                delta_summary=f"{c_moniker} 在 {p_moniker} 的基础上围绕「{sub_entry['zh']}」推进了机制建模与实证边界。",
                delta_summary_en=f"{c_moniker} builds on {p_moniker} with refined mechanisms and empirical validation in {sub_entry['en']}.",
            )
            session.add(edge)
            existing_pairs.add((parent.canonical_key, art_new.canonical_key))
            in_degree[art_new.canonical_key] += 1
            created.append(edge)
        if len(created) >= max_new_edges:
            break

    if created:
        session.flush()
    return created


def _run_llm_ontology_curator(
    session: Session,
    reviewed_papers: list[tuple[TechArtifact, DeepReview]],
    existing_nodes: list[OntologyConceptNode],
) -> tuple[int, int, str, str, str, str]:
    """
    When Gemini/Vertex credentials are active, ask the AI curator to review newly distilled
    monographs, synthesize weekly structural insights, and optionally add emerging Era 4+ concept nodes.
    """
    if not llm_client.is_vertex_ready or not reviewed_papers:
        return (0, 0, "", "", "", "")

    node_catalog_str = "\n".join(
        f"- {n.id} ({n.lane}, era={n.era_index}): {n.short_en} / {n.short_zh}"
        for n in existing_nodes
    )
    papers_ctx = "\n\n".join(
        f"[{art.canonical_key}] {art.title}\nPillar: {art.primary_pillar} | Subtopic: {art.subtopic}\n"
        f"Summary: {(art.tldr_en or art.summary_text[:360])}\n"
        f"Synthesis Excerpt: {(rev.synthesis_en_md or rev.synthesis_md)[:500]}"
        for art, rev in reviewed_papers[:8]
    )

    prompt = (
        "You are Principia's Chief AI Knowledge Graph Curator. Review the latest AI-distilled papers "
        "against our existing Methodology Ontology.\n\n"
        f"=== EXISTING ONTOLOGY NODES ===\n{node_catalog_str}\n\n"
        f"=== RECENTLY REVIEWED PAPERS ===\n{papers_ctx}\n\n"
        "Tasks:\n"
        "1. Write a crisp bilingual weekly evolution headline & 2-sentence structural summary explaining how "
        "recent papers recombine or advance existing mathematical primitives.\n"
        "2. ONLY if a genuinely distinct modern tool/concept synthesis is missing from the existing node list, "
        "propose at most 1 new concept node (lane in: objective, optimization, memory_routing, architecture, world_evolution) "
        "and 1-2 directed edges from existing node IDs (relation in: generalizes, recombines, fixes_bottleneck, dual_of).\n"
        "Return ONLY valid JSON:\n"
        "{\n"
        '  "headline_zh": "...",\n'
        '  "headline_en": "...",\n'
        '  "summary_zh": "...",\n'
        '  "summary_en": "...",\n'
        '  "new_nodes": [\n'
        '    {"id": "snake_case_id", "lane": "memory_routing", "year_hint": "2025+", '
        '"name_zh": "...", "name_en": "...", "short_zh": "...", "short_en": "...", '
        '"subtitle_zh": "...", "subtitle_en": "...", "formula": "LaTeX without $$", '
        '"demystified_zh": "...", "demystified_en": "...", "role_zh": "...", "role_en": "...", '
        '"properties_zh": ["..."], "properties_en": ["..."], '
        '"why_important_zh": "...", "why_important_en": "...", '
        '"limitations_zh": "...", "limitations_en": "...", "paper_keys": ["arxiv:..."]}\n'
        "  ],\n"
        '  "new_edges": [\n'
        '    {"from_id": "existing_id", "to_id": "snake_case_id", "relation": "recombines", "delta_zh": "...", "delta_en": "..."}\n'
        "  ]\n"
        "}"
    )

    raw = llm_client.generate(prompt, role="triage")
    if not raw:
        return (0, 0, "", "", "", "")
    m = re.search(r"\{.*\}", raw, re.DOTALL)
    if not m:
        return (0, 0, "", "", "", "")

    try:
        data = json.loads(m.group(0))
    except Exception:
        return (0, 0, "", "", "", "")

    valid_ids = {n.id for n in existing_nodes}
    valid_paper_keys = set(session.scalars(select(TechArtifact.canonical_key)).all())
    added_n = 0
    added_e = 0

    for nn in (data.get("new_nodes") or [])[:2]:
        nid = re.sub(r"[^a-z0-9_]", "_", str(nn.get("id") or "").strip().lower()).strip("_")
        lane = str(nn.get("lane") or "").strip()
        if not nid or len(nid) < 4 or nid in valid_ids or lane not in VALID_LANE_IDS:
            continue
        if not nn.get("name_zh") or not nn.get("name_en") or not nn.get("short_zh") or not nn.get("short_en"):
            continue
        pkeys = [k for k in (nn.get("paper_keys") or []) if k in valid_paper_keys]
        session.add(
            OntologyConceptNode(
                id=nid,
                lane=lane,
                era_index=4,
                year_hint=str(nn.get("year_hint") or "2025+")[:32],
                is_modern_synthesis=True,
                source_mode="ai_evolved",
                name_zh=str(nn["name_zh"])[:500],
                name_en=str(nn["name_en"])[:500],
                short_zh=str(nn["short_zh"])[:140],
                short_en=str(nn["short_en"])[:140],
                subtitle_zh=str(nn.get("subtitle_zh") or "")[:500],
                subtitle_en=str(nn.get("subtitle_en") or "")[:500],
                formula=str(nn.get("formula") or "").strip("$ "),
                demystified_zh=str(nn.get("demystified_zh") or ""),
                demystified_en=str(nn.get("demystified_en") or ""),
                role_zh=str(nn.get("role_zh") or ""),
                role_en=str(nn.get("role_en") or ""),
                properties_zh_json=json.dumps(nn.get("properties_zh") or [], ensure_ascii=False),
                properties_en_json=json.dumps(nn.get("properties_en") or [], ensure_ascii=False),
                why_important_zh=str(nn.get("why_important_zh") or ""),
                why_important_en=str(nn.get("why_important_en") or ""),
                limitations_zh=str(nn.get("limitations_zh") or ""),
                limitations_en=str(nn.get("limitations_en") or ""),
                paper_keys_json=json.dumps(pkeys, ensure_ascii=False),
            )
        )
        valid_ids.add(nid)
        added_n += 1

    if added_n > 0:
        session.flush()

    existing_triples = {
        (e.from_id, e.to_id, e.relation)
        for e in session.scalars(select(OntologyConceptEdge)).all()
    }
    for ne in (data.get("new_edges") or [])[:4]:
        fid = str(ne.get("from_id") or "").strip()
        tid = str(ne.get("to_id") or "").strip()
        rel = str(ne.get("relation") or "recombines").strip()
        if (
            fid == tid
            or fid not in valid_ids
            or tid not in valid_ids
            or rel not in VALID_ONT_RELATIONS
            or (fid, tid, rel) in existing_triples
        ):
            continue
        session.add(
            OntologyConceptEdge(
                from_id=fid,
                to_id=tid,
                relation=rel,
                delta_zh=str(ne.get("delta_zh") or "跨脉机制演化合流"),
                delta_en=str(ne.get("delta_en") or "Cross-stream mechanism synthesis"),
                source_mode="ai_evolved",
            )
        )
        existing_triples.add((fid, tid, rel))
        added_e += 1

    if added_e > 0:
        session.flush()

    return (
        added_n,
        added_e,
        str(data.get("headline_zh") or "").strip(),
        str(data.get("headline_en") or "").strip(),
        str(data.get("summary_zh") or "").strip(),
        str(data.get("summary_en") or "").strip(),
    )


def run_weekly_graph_evolution(
    session: Session,
    *,
    trigger_source: str = "manual",
    focus_keys: set[str] | None = None,
) -> dict[str, Any]:
    """
    Execute an incremental AI-reviewed Knowledge Graph Evolution pass:
    1. Seed & synchronize OntologyConceptNode / OntologyConceptEdge tables;
    2. Dynamically link newly harvested & AI-reviewed papers to Ontology nodes;
    3. Discover missing directed LineageEdges via cross-lingual vector similarity + DAG guards;
    4. Run LLM Graph Curator (when credentials ready) or deterministic semantic synthesis over
       AI-reviewed changes, refreshing ResearchBriefings and recording a GraphEvolutionLog!
    """
    ensure_dynamic_ontology_seeded(session)
    linked_updated = link_papers_to_ontology_dynamically(session)
    new_lineage_edges = discover_semantic_lineage_edges(session, focus_keys=focus_keys)

    reviews = session.scalars(
        select(DeepReview)
        .where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
        .order_by(desc(DeepReview.reviewed_at))
        .limit(16)
    ).all()
    reviewed_pairs: list[tuple[TechArtifact, DeepReview]] = []
    seen_art_ids: set[int] = set()
    for rev in reviews:
        if rev.artifact_id in seen_art_ids:
            continue
        art = session.get(TechArtifact, rev.artifact_id)
        if art and not art.is_filtered_out:
            seen_art_ids.add(rev.artifact_id)
            reviewed_pairs.append((art, rev))

    existing_nodes = session.scalars(select(OntologyConceptNode)).all()
    added_ont_nodes, added_ont_edges, h_zh, h_en, s_zh, s_en = _run_llm_ontology_curator(
        session, reviewed_pairs, existing_nodes
    )

    synthesis_mode = "llm" if h_zh and h_en else "semantic"
    week_key = current_iso_week_key()

    if not h_zh or not h_en:
        top_monikers = [
            infer_moniker(a.title, a.short_moniker or "") for a, _ in reviewed_pairs[:4]
        ]
        moniker_str_zh = "、".join(top_monikers) if top_monikers else "核心种子谱系"
        moniker_str_en = ", ".join(top_monikers) if top_monikers else "core foundational works"
        total_ont_nodes = len(existing_nodes) + added_ont_nodes
        total_lin_edges = len(session.scalars(select(LineageEdge.id)).all())

        h_zh = f"{week_key} 图谱演化审阅：已对齐 {len(reviewed_pairs)} 篇 AI 精读与 {total_ont_nodes} 个方法论节点"
        h_en = f"{week_key} Graph Evolution Review: Aligned {len(reviewed_pairs)} AI Monographs & {total_ont_nodes} Ontology Nodes"
        s_zh = (
            f"本次动态归纳扫描了近期 AI 深度精读文献（涵盖 {moniker_str_zh}），"
            f"新增 {len(new_lineage_edges)} 条有向演化边与 {linked_updated} 处本体文献挂载（当前全图共 {total_lin_edges} 条族谱演化边）。"
        )
        s_en = (
            f"Scanned recent AI-distilled monographs ({moniker_str_en}), dynamically linking "
            f"{linked_updated} paper-concept anchors and {len(new_lineage_edges)} new directed lineage edges "
            f"({total_lin_edges} total edges active)."
        )

    try:
        ensure_research_briefings(session)
    except Exception as exc:
        logger.warning("Briefing refresh during graph evolution skipped: %s", exc)

    log_entry = GraphEvolutionLog(
        week_key=week_key,
        trigger_source=trigger_source,
        synthesis_mode=synthesis_mode,
        reviewed_papers_count=len(reviewed_pairs),
        added_ontology_nodes=added_ont_nodes,
        added_ontology_edges=added_ont_edges,
        added_lineage_edges=len(new_lineage_edges),
        linked_papers_updated=linked_updated,
        headline_zh=h_zh[:512],
        headline_en=h_en[:512],
        summary_zh=s_zh,
        summary_en=s_en,
        delta_details_json=json.dumps(
            {
                "reviewed_keys": [a.canonical_key for a, _ in reviewed_pairs[:8]],
                "new_lineage_pairs": [[e.from_key, e.to_key] for e in new_lineage_edges[:10]],
            },
            ensure_ascii=False,
        ),
    )
    session.add(log_entry)
    session.flush()

    return serialize_evolution_log(log_entry)


def serialize_evolution_log(log: GraphEvolutionLog) -> dict[str, Any]:
    try:
        details = json.loads(log.delta_details_json or "{}")
    except Exception:
        details = {}
    return {
        "id": log.id,
        "week_key": log.week_key,
        "trigger_source": log.trigger_source,
        "synthesis_mode": log.synthesis_mode,
        "reviewed_papers_count": log.reviewed_papers_count,
        "added_ontology_nodes": log.added_ontology_nodes,
        "added_ontology_edges": log.added_ontology_edges,
        "added_lineage_edges": log.added_lineage_edges,
        "linked_papers_updated": log.linked_papers_updated,
        "headline_zh": log.headline_zh,
        "headline_en": log.headline_en,
        "summary_zh": log.summary_zh,
        "summary_en": log.summary_en,
        "details": details,
        "created_at": log.created_at.isoformat() if log.created_at else None,
    }


def get_graph_evolution_status(session: Session) -> dict[str, Any]:
    recent_logs = session.scalars(
        select(GraphEvolutionLog).order_by(desc(GraphEvolutionLog.id)).limit(6)
    ).all()
    latest = recent_logs[0] if recent_logs else None
    last_ts = latest.created_at if latest else None

    stmt = select(DeepReview).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
    all_ai_reviews = session.scalars(stmt).all()
    pending_reviews = 0
    if last_ts is None:
        pending_reviews = len(all_ai_reviews)
    else:
        norm_last = last_ts if last_ts.tzinfo else last_ts.replace(tzinfo=timezone.utc)
        for r in all_ai_reviews:
            rt = r.reviewed_at
            if rt:
                norm_rt = rt if rt.tzinfo else rt.replace(tzinfo=timezone.utc)
                if norm_rt > norm_last:
                    pending_reviews += 1

    return {
        "current_week": current_iso_week_key(),
        "ai_ready": bool(llm_client.is_vertex_ready),
        "total_ai_reviews": len(all_ai_reviews),
        "pending_ai_reviewed_changes": pending_reviews,
        "latest_log": serialize_evolution_log(latest) if latest else None,
        "history": [serialize_evolution_log(x) for x in recent_logs],
    }


def get_dynamic_ontology_payload(session: Session) -> dict[str, Any]:
    """Assemble the live DB-backed Knowledge Ontology hydrated with corpus papers, dynamic spotlights, and evolution telemetry."""
    ensure_dynamic_ontology_seeded(session)
    link_papers_to_ontology_dynamically(session)

    db_nodes = session.scalars(
        select(OntologyConceptNode).order_by(OntologyConceptNode.era_index.asc(), OntologyConceptNode.id.asc())
    ).all()
    db_edges = session.scalars(
        select(OntologyConceptEdge).order_by(OntologyConceptEdge.id.asc())
    ).all()

    reviewed_ids = set(
        session.scalars(
            select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
        ).all()
    )

    all_keys: set[str] = set()
    node_pkeys_map: dict[str, list[str]] = {}
    for n in db_nodes:
        pks = [str(k) for k in _loads_list(n.paper_keys_json) if str(k)]
        node_pkeys_map[n.id] = pks
        all_keys.update(pks)

    paper_rows = (
        session.scalars(select(TechArtifact).where(TechArtifact.canonical_key.in_(all_keys))).all()
        if all_keys
        else []
    )
    papers_map: dict[str, dict[str, Any]] = {}
    for a in paper_rows:
        if a.is_filtered_out:
            continue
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

    degree_counter: Counter[str] = Counter()
    serialized_edges: list[dict[str, Any]] = []
    valid_node_ids = {n.id for n in db_nodes}
    for e in db_edges:
        if e.from_id not in valid_node_ids or e.to_id not in valid_node_ids or e.from_id == e.to_id:
            continue
        degree_counter[e.from_id] += 1
        degree_counter[e.to_id] += 1
        serialized_edges.append(
            {
                "id": e.id,
                "from_id": e.from_id,
                "to_id": e.to_id,
                "relation": e.relation,
                "delta_zh": e.delta_zh,
                "delta_en": e.delta_en,
                "source_mode": e.source_mode,
            }
        )

    hydrated_nodes: list[dict[str, Any]] = []
    for n in db_nodes:
        linked = [papers_map[k] for k in node_pkeys_map.get(n.id, []) if k in papers_map]
        hydrated_nodes.append(
            {
                "id": n.id,
                "lane": n.lane,
                "era_index": n.era_index,
                "year_hint": n.year_hint,
                "is_modern_synthesis": n.is_modern_synthesis,
                "source_mode": n.source_mode,
                "name_zh": n.name_zh,
                "name_en": n.name_en,
                "short_zh": n.short_zh,
                "short_en": n.short_en,
                "subtitle_zh": n.subtitle_zh,
                "subtitle_en": n.subtitle_en,
                "formula": n.formula,
                "demystified_zh": n.demystified_zh,
                "demystified_en": n.demystified_en,
                "role_zh": n.role_zh,
                "role_en": n.role_en,
                "properties_zh": _loads_list(n.properties_zh_json),
                "properties_en": _loads_list(n.properties_en_json),
                "why_important_zh": n.why_important_zh,
                "why_important_en": n.why_important_en,
                "limitations_zh": n.limitations_zh,
                "limitations_en": n.limitations_en,
                "paper_keys": node_pkeys_map.get(n.id, []),
                "linked_papers": linked,
            }
        )

    # Dynamically compute Frontier Spotlights (no hardcoded frontend array!)
    modern_candidates = [n for n in hydrated_nodes if n["is_modern_synthesis"]] or hydrated_nodes
    modern_candidates.sort(
        key=lambda n: (
            1 if n.get("source_mode") == "ai_evolved" else 0,
            sum(1 for lp in n["linked_papers"] if lp.get("has_review")),
            len(n["linked_papers"]),
            degree_counter[n["id"]],
        ),
        reverse=True,
    )
    spotlights = [
        {
            "id": n["id"],
            "zh": n["short_zh"],
            "en": n["short_en"],
            "lane": n["lane"],
            "linked_count": len(n["linked_papers"]),
            "source_mode": n.get("source_mode", "seed"),
        }
        for n in modern_candidates[:8]
    ]

    max_era = max((n["era_index"] for n in hydrated_nodes), default=4)
    eras = list(ONTOLOGY_ERAS)
    for extra_idx in range(len(eras), max_era + 1):
        eras.append(
            {
                "index": extra_idx,
                "short_zh": f"0{extra_idx + 1} · 周度涌现新范式",
                "short_en": f"0{extra_idx + 1} · Weekly Emerging Synthesis",
                "subtitle_zh": "AI 审阅动态归纳节点",
                "subtitle_en": "AI-reviewed dynamic concept syntheses",
            }
        )

    return {
        "eras": eras,
        "lanes": ONTOLOGY_LANES,
        "nodes": hydrated_nodes,
        "edges": serialized_edges,
        "spotlights": spotlights,
        "evolution": get_graph_evolution_status(session),
    }
