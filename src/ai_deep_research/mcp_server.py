from __future__ import annotations

import json
import re
import sys
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

from sqlalchemy import desc, or_, select
from sqlalchemy.orm import Session

from ai_deep_research.api.schemas import (
    serialize_artifact,
    serialize_edge,
    serialize_hypothesis,
    serialize_note,
    serialize_review,
)
from ai_deep_research.briefing import (
    format_published_ym,
    infer_moniker,
    infer_published_at,
    synthesize_distilled_headlines,
)
from ai_deep_research.config import settings
from ai_deep_research.data_engine.fts import fts_search_artifact_ids
from ai_deep_research.data_engine.vector_store import (
    _ensure_simd_matrix,
    compute_offline_hybrid_vector,
    find_similar_artifact_keys,
)
from ai_deep_research.db import init_db, session_scope
from ai_deep_research.enrichers.pipeline import enrich_artifact
from ai_deep_research.models import (
    DeepReview,
    LineageEdge,
    ResearchHypothesis,
    ResearchNote,
    TechArtifact,
)
from ai_deep_research.ontology import (
    ONTOLOGY_EDGES,
    ONTOLOGY_ERAS,
    ONTOLOGY_LANES,
    ONTOLOGY_NODES,
)
from ai_deep_research.reviewer import AI_REVIEW_MODES, run_deep_dive
from ai_deep_research.seed import seed_lineage_data
from ai_deep_research.semantic_matcher import CorpusSemanticIndex, build_feature_counts

SUPPORTED_MCP_VERSIONS = {"2025-06-18", "2025-03-26", "2024-11-05"}
_HYBRID_SEM_CACHE: dict[Any, tuple[int, CorpusSemanticIndex]] = {}

MCP_TOOLS: list[dict[str, Any]] = [
    {
        "name": "query_corpus_hybrid",
        "description": "Hybrid cross-lingual search over Principia's paper corpus fusing SQLite FTS5 lexical ranking, bilingual ENxZH concept bridges, and float16 SIMD vector similarity. Returns high-signal AI-distilled paper cards.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "English or Chinese technical query, moniker, author, or arXiv ID"},
                "pillar": {"type": "string", "description": "Optional pillar filter (e.g. P1_architecture_extensions)"},
                "bilingual_only": {"type": "boolean", "default": False},
                "reviewed_only": {"type": "boolean", "default": False},
                "top_k": {"type": "integer", "default": 8, "minimum": 1, "maximum": 30},
            },
            "required": ["query"],
        },
    },
    {
        "name": "get_paper_agent_dossier",
        "description": "Fetch a token-disciplined, zero-raw-noise research dossier for a paper: AI-distilled EN/ZH headlines, TL;DR, 3-pass AI monograph review, key LaTeX equations, upstream/downstream lineage edges, linked Ontology concepts, and user double-linked notes.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "canonical_key": {"type": "string", "description": "e.g. arxiv:2501.00663"},
            },
            "required": ["canonical_key"],
        },
    },
    {
        "name": "find_semantically_similar_papers",
        "description": "Find nearest conceptual neighbor papers across all pillars using the sub-5ms float16 BLAS SIMD vector store.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "canonical_key": {"type": "string", "description": "Seed paper canonical_key (e.g. arxiv:2501.00663)"},
                "limit": {"type": "integer", "default": 6, "minimum": 1, "maximum": 20},
            },
            "required": ["canonical_key"],
        },
    },
    {
        "name": "trace_concept_ontology_and_lineage",
        "description": "Traverse the AI Researcher Tooling Ontology (from classical MLE/SGD/RNN/REINFORCE to Transformers/SSM/Titans/GRPO/DGM) OR paper-level Lineage DAG to uncover multi-hop ancestors, downstream derivatives, bottlenecks solved, and demystified mathematical essence.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "ontology_id": {"type": "string", "description": "Optional Ontology node ID (e.g. rlvr_grpo, ttt_titans_memory, spectral_ortho_muon)"},
                "paper_key": {"type": "string", "description": "Optional paper canonical_key (e.g. arxiv:2501.00663)"},
                "query": {"type": "string", "description": "Optional concept search keyword if exact ontology_id is unknown"},
            },
        },
    },
    {
        "name": "search_and_read_notes",
        "description": "Search and read the researcher's personal double-linked notes and reading highlights across the workbench.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "q": {"type": "string", "description": "Optional search keyword"},
                "canonical_key": {"type": "string", "description": "Optional filter for notes attached to a specific paper"},
                "tag": {"type": "string", "description": "Optional tag filter"},
                "limit": {"type": "integer", "default": 15},
            },
        },
    },
    {
        "name": "commit_agent_synthesis_note",
        "description": "Persist an Agent-synthesized research note or Q&A conclusion into Principia's SQLite workbench AND export a [[wikilink]] Markdown file into vault/notes/.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Concise synthesis note title"},
                "content_md": {"type": "string", "description": "Structured Markdown note body with citations (e.g. [[arxiv:2501.00663]])"},
                "canonical_key": {"type": "string", "description": "Optional primary paper canonical_key to anchor this note"},
                "tags": {"type": "array", "items": {"type": "string"}, "default": ["agent-synthesis"]},
                "is_pinned": {"type": "boolean", "default": False},
            },
            "required": ["title", "content_md"],
        },
    },
    {
        "name": "enqueue_pipeline_action",
        "description": "Enqueue an asynchronous background worker job on the Mac mini daemon (harvest, enrich, llm_distill, graph_evolve, deep_read, or backup) or inspect worker queue status.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "job_type": {
                    "type": "string",
                    "enum": ["status_only", "harvest", "enrich", "llm_distill", "graph_evolve", "deep_read", "backup"],
                    "default": "status_only",
                },
                "target_key": {"type": "string", "description": "Required when job_type='deep_read' (e.g. arxiv:2501.00663)"},
                "limit": {"type": "integer", "default": 20},
            },
        },
    },
    {
        "name": "run_full_qa_audit",
        "description": "Run Principia's deterministic 10-invariant Product, Data, Entity-Resolution, Lakehouse Parity, and Light/Dark WCAG Contrast QA Audit.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "check_lakehouse": {"type": "boolean", "default": True},
            },
        },
    },
    {
        "name": "inspect_er_decisions",
        "description": "Inspect multi-source Entity Resolution merges and bilingual ENxZH cross-lingual alignments for precision/recall QA.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "sample_size": {"type": "integer", "default": 15, "minimum": 1, "maximum": 50},
            },
        },
    },
    {
        "name": "run_eval_benchmark",
        "description": "Execute Principia's 60-case Golden Multi-Track Evaluation Suite (er_matching, hybrid_retrieval, ontology_lineage, research_qa, qa_fault_detection) and return quantitative metrics.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "tracks": {
                    "type": "array",
                    "items": {
                        "type": "string",
                        "enum": [
                            "er_matching",
                            "hybrid_retrieval",
                            "ontology_lineage",
                            "research_qa",
                            "qa_fault_detection",
                        ],
                    },
                    "description": "Optional subset of eval tracks to execute (omit to run all 5 tracks).",
                },
            },
        },
    },
    {
        "name": "search_asi_radar",
        "description": "Alias for query_corpus_hybrid: search the 5-pillar ASI research radar with optional pillar, bilingual resonance, or keyword filters.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "pillar": {"type": "string"},
                "q": {"type": "string"},
                "bilingual_only": {"type": "boolean", "default": False},
                "limit": {"type": "integer", "default": 10},
            },
        },
    },
    {
        "name": "get_paper_dossier",
        "description": "Alias for get_paper_agent_dossier: fetch multi-dimensional AI-readable dossier for a canonical_key.",
        "inputSchema": {
            "type": "object",
            "properties": {"canonical_key": {"type": "string"}},
            "required": ["canonical_key"],
        },
    },
    {
        "name": "query_lineage_graph",
        "description": "Query the directed ASI technical evolution DAG (nodes and extends/unifies/challenges/transfers_to edges).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "pillar": {"type": "string"},
                "cross_pillar_only": {"type": "boolean", "default": False},
            },
        },
    },
    {
        "name": "list_open_hypotheses",
        "description": "List falsifiable cross-pillar hypotheses and 24h single-GPU toy experiment designs.",
        "inputSchema": {
            "type": "object",
            "properties": {"status": {"type": "string"}, "pillar": {"type": "string"}},
        },
    },
]

MCP_RESOURCES: list[dict[str, Any]] = [
    {
        "uri": "principia://briefing/latest",
        "name": "Principia Executive Research Briefing",
        "description": " Distilled pulse across P1-P5 pillars, momentum leaders, and top high-signal papers.",
        "mimeType": "text/markdown",
    },
    {
        "uri": "principia://qa/audit",
        "name": "Principia 10-Invariant QA Audit Report",
        "description": "Live pass/fail audit across AI distillation purity, FTS5/Parquet/Vector parity, ER integrity, and WCAG dark/light contrast.",
        "mimeType": "text/markdown",
    },
    {
        "uri": "principia://ontology/atlas",
        "name": "AI Researcher Tooling & Concept Ontology",
        "description": "Complete evolutionary map of AI mechanisms from classical MLE/SGD to SSMs, Titans, RLVR, and Darwin Gödel Machines.",
        "mimeType": "text/markdown",
    },
    {
        "uri": "principia://eval/summary",
        "name": "Principia v9.0 Eval Benchmark Scorecard",
        "description": "Latest quantitative benchmark results across all 5 evaluation tracks.",
        "mimeType": "text/markdown",
    },
]

MCP_PROMPTS: list[dict[str, Any]] = [
    {
        "name": "qa-full-inspection",
        "description": "Run a comprehensive backend + frontend UI + data quality QA inspection of Principia.",
        "arguments": [
            {"name": "focus_area", "description": "Optional focus: all | dark_mode | graphs | data_pipeline", "required": False}
        ],
    },
    {
        "name": "cross-paper-synthesis",
        "description": "Answer a deep research question grounded in Principia's corpus, trace its Ontology ancestry, and save a double-linked synthesis note.",
        "arguments": [
            {"name": "question", "description": "Research question to investigate", "required": True}
        ],
    },
]


def _normalize_canonical_lookup(session: Session, raw_key: str) -> TechArtifact | None:
    key = raw_key.strip()
    art = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == key))
    if art is not None:
        return art
    if not key.startswith("arxiv:") and re.match(r"^\d{4}\.\d{4,5}", key):
        return session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == f"arxiv:{key}"))
    return None


def hybrid_search_corpus(
    session: Session,
    query: str,
    *,
    pillar: str | None = None,
    bilingual_only: bool = False,
    reviewed_only: bool = False,
    top_k: int = 8,
) -> dict[str, Any]:
    """
    Reciprocal Rank Fusion (RRF) over:
      1. SQLite FTS5 `papers_fts` BM25 match
      2. Cross-lingual `CorpusSemanticIndex` (enables pure-Chinese queries to match English abstracts via `c:*` concept bridges!)
      3. `float16` BLAS SIMD dense/hashed vector cosine similarity
    """
    t0 = time.perf_counter()
    q_clean = (query or "").strip()
    top_k = min(30, max(1, int(top_k)))

    reviewed_ids = set(
        session.scalars(select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))).all()
    )

    stmt = select(TechArtifact).where(TechArtifact.is_filtered_out.is_(False))
    if pillar and pillar != "all":
        stmt = stmt.where(TechArtifact.primary_pillar == pillar)
    if reviewed_only:
        if not reviewed_ids:
            return {"query": q_clean, "count": 0, "latency_ms": 0.0, "items": []}
        stmt = stmt.where(TechArtifact.id.in_(reviewed_ids))

    candidates = list(session.scalars(stmt).all())
    if bilingual_only:
        candidates = [
            a
            for a in candidates
            if json.loads(a.en_mentions_json or "[]") and json.loads(a.zh_mentions_json or "[]")
        ]
    if not candidates:
        return {"query": q_clean, "count": 0, "latency_ms": 0.0, "items": []}

    by_id = {a.id: a for a in candidates}
    rrf_scores: dict[int, float] = defaultdict(float)

    if not q_clean:
        ranked_arts = sorted(candidates, key=lambda a: a.total_score, reverse=True)[:top_k]
    else:
        # Signal 1: Exact canonical_key / moniker / substring hit boost
        ql = q_clean.lower()
        q_terms = [w for w in re.findall(r"[a-z0-9μ\u4e00-\u9fff.-]{2,}", ql)]
        for a in candidates:
            if ql == a.canonical_key.lower() or (a.arxiv_id and a.arxiv_id in ql):
                rrf_scores[a.id] += 2.5
            mon = (a.short_moniker or "").lower()
            if mon and len(mon) >= 3 and mon in ql:
                rrf_scores[a.id] += 0.65
            title_hay = f"{a.title} {a.title_zh or ''} {a.tldr_zh or ''}".lower()
            term_hits = sum(1 for t in q_terms if t in title_hay)
            if term_hits:
                rrf_scores[a.id] += 0.12 * term_hits

        # Signal 2: SQLite FTS5 Exact + BM25 Ranked Match
        fts_and_ids = fts_search_artifact_ids(session, q_clean)
        if fts_and_ids:
            for aid in fts_and_ids:
                if aid in by_id:
                    rrf_scores[aid] += 0.35
        latin_toks = re.findall(r"[A-Za-z0-9]{2,}", q_clean)
        if latin_toks and session.get_bind().dialect.name == "sqlite":
            from sqlalchemy import text as sql_text

            or_expr = " OR ".join(f'"{t}"*' for t in latin_toks[:10])
            try:
                bm25_rows = session.execute(
                    sql_text("SELECT rowid FROM papers_fts WHERE papers_fts MATCH :expr ORDER BY bm25(papers_fts) LIMIT 60"),
                    {"expr": or_expr},
                ).fetchall()
                for rank_idx, (rid,) in enumerate(bm25_rows):
                    aid = int(rid)
                    if aid in by_id:
                        rrf_scores[aid] += 1.0 / (12 + rank_idx)
            except Exception:
                pass

        # Signal 3: Cached O(1)-invalidated Cross-Lingual Concept & BM25 Sparse Semantic Index
        from ai_deep_research.data_engine.fts import corpus_state_signature

        sig_key = (corpus_state_signature(session), pillar or "all", bilingual_only, reviewed_only)
        cached_sem = _HYBRID_SEM_CACHE.get(sig_key)
        if cached_sem is not None and cached_sem[0] == len(candidates):
            sem_idx = cached_sem[1]
        else:
            doc_counters = [
                build_feature_counts(
                    f"{a.title} {a.short_moniker or ''} {a.title_zh or ''}",
                    f"{a.summary_text} {a.tldr_zh or ''}",
                )
                for a in candidates
            ]
            sem_idx = CorpusSemanticIndex(doc_counters, max_terms_per_doc=36)
            if len(_HYBRID_SEM_CACHE) > 12:
                _HYBRID_SEM_CACHE.clear()
            _HYBRID_SEM_CACHE[sig_key] = (len(candidates), sem_idx)

        raw_q = build_feature_counts(q_clean, "")
        has_cjk = bool(re.search(r"[\u4e00-\u9fff]", q_clean))
        if has_cjk:
            bridge_only = raw_q.__class__({k: v for k, v in raw_q.items() if not k.startswith("zh:")})
            q_vec = (
                sem_idx._encode_counter(bridge_only, max_terms=24)
                if bridge_only
                else sem_idx._encode_counter(raw_q, max_terms=24)
            )
        else:
            q_vec = sem_idx._encode_counter(raw_q, max_terms=24)

        for doc_idx, sim_score in sem_idx.top_k_similar(q_vec, k=25, min_score=0.08):
            aid = candidates[doc_idx].id
            rrf_scores[aid] += 1.25 / (8 + doc_idx) + 0.35 * sim_score

        # Signal 4: Float16 BLAS SIMD Vector Cosine
        try:
            import numpy as np

            by_key = {a.canonical_key: a.id for a in candidates}
            keys_list, _k2i, mat, dim = _ensure_simd_matrix(session)
            if mat is not None and mat.shape[0] > 0:
                q_dense = compute_offline_hybrid_vector(q_clean, "", "")
                if q_dense.shape[0] == dim:
                    sims = mat @ q_dense
                    top_vec_idx = np.argsort(-sims)[:20]
                    for r_i, m_idx in enumerate(top_vec_idx):
                        sc = float(sims[int(m_idx)])
                        ck = keys_list[int(m_idx)]
                        aid = by_key.get(ck)
                        if sc > 0.04 and aid is not None:
                            rrf_scores[aid] += 0.75 / (14 + r_i) + 0.15 * sc
        except Exception:
            pass

        # Small quality tie-breaker
        for aid in list(rrf_scores.keys()):
            rrf_scores[aid] += (by_id[aid].total_score or 0.0) * 0.0005

        ranked_ids = sorted(rrf_scores.keys(), key=lambda i: -rrf_scores[i])[:top_k]
        ranked_arts = [by_id[i] for i in ranked_ids]

    items: list[dict[str, Any]] = []
    for a in ranked_arts:
        pub_dt = a.published_at or infer_published_at(a.arxiv_id)
        moniker = infer_moniker(a.title, a.short_moniker or "")
        zh_h, en_h = synthesize_distilled_headlines(
            title=a.title,
            summary_text=a.summary_text,
            primary_pillar=a.primary_pillar,
            short_moniker=moniker,
            explicit_zh=a.title_zh or "",
            explicit_en=a.headline_en or "",
        )
        items.append(
            {
                "canonical_key": a.canonical_key,
                "short_moniker": moniker,
                "title": a.title,
                "title_zh": zh_h,
                "headline_en": en_h,
                "tldr_zh": (a.tldr_zh or "")[:280],
                "summary_excerpt": (a.summary_text or "")[:360],
                "primary_pillar": a.primary_pillar,
                "total_score": a.total_score,
                "published_ym": format_published_ym(pub_dt, a.arxiv_id),
                "github_repo": a.github_repo,
                "has_ai_deep_read": a.id in reviewed_ids,
                "rrf_score": round(rrf_scores.get(a.id, 0.0), 4),
            }
        )

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return {
        "query": q_clean,
        "count": len(items),
        "latency_ms": elapsed_ms,
        "items": items,
    }


def build_agent_dossier(canonical_key: str) -> dict[str, Any]:
    with session_scope() as session:
        art = _normalize_canonical_lookup(session, canonical_key)
        if art is None:
            raise ValueError(f"Artifact not found: {canonical_key}")

        # Strictly surface ONLY AI-distilled DeepReviews (never raw unprocessed LaTeX dumps)
        rev = session.scalar(
            select(DeepReview)
            .where(DeepReview.artifact_id == art.id, DeepReview.review_mode.in_(AI_REVIEW_MODES))
            .order_by(desc(DeepReview.reviewed_at))
        )
        edges = session.scalars(
            select(LineageEdge).where(
                or_(LineageEdge.from_key == art.canonical_key, LineageEdge.to_key == art.canonical_key)
            )
        ).all()
        hyps = session.scalars(
            select(ResearchHypothesis).where(ResearchHypothesis.source_canonical_key == art.canonical_key)
        ).all()
        notes = session.scalars(
            select(ResearchNote)
            .where(ResearchNote.canonical_key == art.canonical_key)
            .order_by(desc(ResearchNote.is_pinned), desc(ResearchNote.updated_at))
        ).all()

        from ai_deep_research.graph_evolution import get_dynamic_ontology_payload

        ont_payload = get_dynamic_ontology_payload(session)
        linked_ontology = [
            {
                "id": n["id"],
                "name_zh": n["name_zh"],
                "name_en": n["name_en"],
                "era_index": n["era_index"],
                "year_hint": n.get("year_hint", ""),
                "lane": n["lane"],
                "essence_zh": n.get("role_zh", ""),
                "essence_en": n.get("role_en", ""),
                "demystify_zh": n.get("demystified_zh", ""),
            }
            for n in ont_payload["nodes"]
            if art.canonical_key in (n.get("paper_keys") or [])
        ]

        moniker = infer_moniker(art.title, art.short_moniker or "")
        zh_h, en_h = synthesize_distilled_headlines(
            title=art.title,
            summary_text=art.summary_text,
            primary_pillar=art.primary_pillar,
            short_moniker=moniker,
            explicit_zh=art.title_zh or "",
            explicit_en=art.headline_en or "",
        )

        serialized_art = serialize_artifact(art, has_review=(rev is not None))
        serialized_art["title_zh_distilled"] = zh_h
        serialized_art["headline_en_distilled"] = en_h

        upstream = [serialize_edge(e) for e in edges if e.to_key == art.canonical_key]
        downstream = [serialize_edge(e) for e in edges if e.from_key == art.canonical_key]

        return {
            "artifact": serialized_art,
            "review": serialize_review(rev) if rev else None,
            "lineage_edges": [serialize_edge(e) for e in edges],
            "lineage_upstream": upstream,
            "lineage_downstream": downstream,
            "linked_ontology_concepts": linked_ontology,
            "notes": [serialize_note(n) for n in notes],
            "hypotheses": [serialize_hypothesis(h) for h in hyps],
        }


def render_paper_dossier_markdown(canonical_key: str) -> str:
    d = build_agent_dossier(canonical_key)
    art = d["artifact"]
    rev = d["review"]
    lines = [
        f"# [{art['canonical_key']}] {art['title']}",
        f"- **中文凝练标题**: {art.get('title_zh_distilled') or art.get('title_zh') or ''}",
        f"- **Core Takeaway**: {art.get('headline_en_distilled') or ''}",
        f"- **Pillar**: `{art['primary_pillar']}` | **Score**: `{art['total_score']}` | **GitHub**: `{art.get('github_repo') or 'N/A'}`",
        "",
        "## Distilled Summary",
        art.get("tldr_zh") or art.get("summary_text") or "",
        "",
    ]
    if d["linked_ontology_concepts"]:
        lines.append("## AI Tooling Ontology Anchors")
        for c in d["linked_ontology_concepts"]:
            lines.append(f"- **`{c['id']}` ({c['name_zh']} / {c['name_en']})**: {c['essence_zh']} — *{c.get('demystify_zh', '')}*")
        lines.append("")
    if d["lineage_upstream"] or d["lineage_downstream"]:
        lines.append("## Evolutionary Lineage")
        for e in d["lineage_upstream"]:
            lines.append(f"- **Upstream (`{e['relation_type']}`)**: `{e['from_key']}` → `{e['to_key']}`: {e['delta_summary']}")
        for e in d["lineage_downstream"]:
            lines.append(f"- **Downstream (`{e['relation_type']}`)**: `{e['from_key']}` → `{e['to_key']}`: {e['delta_summary']}")
        lines.append("")
    if rev:
        lines.extend(
            [
                f"## AI Deep-Reading Monograph (`{rev['review_mode']}`)",
                "### Act I · First-Principles Deconstruction",
                (rev.get("deconstruction_md") or rev.get("deconstruction_en_md") or "")[:1800],
                "",
                "### Act II · Critique & Failure Boundaries",
                (rev.get("critique_md") or rev.get("critique_en_md") or "")[:1800],
                "",
                "### Act III · Evolutionary Synthesis",
                (rev.get("synthesis_md") or rev.get("synthesis_en_md") or "")[:1600],
                "",
            ]
        )
    if d["notes"]:
        lines.append("## Researcher Double-Linked Notes")
        for n in d["notes"]:
            lines.append(f"- **{n['title']}**: {n['content_md'][:500]}")
    return "\n".join(lines)


def trace_ontology_and_lineage(
    session: Session,
    *,
    ontology_id: str | None = None,
    paper_key: str | None = None,
    query: str | None = None,
) -> dict[str, Any]:
    from ai_deep_research.graph_evolution import get_dynamic_ontology_payload

    ont_payload = get_dynamic_ontology_payload(session)
    ont_nodes = ont_payload["nodes"]
    ont_edges = ont_payload["edges"]
    ont_by_id = {n["id"]: n for n in ont_nodes}
    result: dict[str, Any] = {}

    resolved_ont_id = (ontology_id or "").strip()
    if not resolved_ont_id and query:
        ql = query.strip().lower()
        for n in ont_nodes:
            hay = f"{n['id']} {n['name_en']} {n['name_zh']} {n.get('role_en', '')} {n.get('role_zh', '')}".lower()
            if ql in hay:
                resolved_ont_id = n["id"]
                break

    if resolved_ont_id and resolved_ont_id in ont_by_id:
        target = ont_by_id[resolved_ont_id]
        parents_map: dict[str, list[dict[str, Any]]] = defaultdict(list)
        children_map: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for e in ont_edges:
            parents_map[e["to_id"]].append(e)
            children_map[e["from_id"]].append(e)

        # Multi-hop upstream BFS
        ancestors: list[dict[str, Any]] = []
        seen_up: set[str] = {resolved_ont_id}
        frontier = [(resolved_ont_id, 1)]
        while frontier:
            cur_id, depth = frontier.pop(0)
            for edge in parents_map.get(cur_id, []):
                pid = edge["from_id"]
                pnode = ont_by_id.get(pid)
                if pnode and pid not in seen_up:
                    seen_up.add(pid)
                    ancestors.append(
                        {
                            "id": pid,
                            "depth": depth,
                            "name_zh": pnode["name_zh"],
                            "name_en": pnode["name_en"],
                            "era_index": pnode["era_index"],
                            "relation_to_child": edge["relation"],
                            "delta_zh": edge.get("delta_zh", ""),
                            "delta_en": edge.get("delta_en", ""),
                        }
                    )
                    frontier.append((pid, depth + 1))

        # Multi-hop downstream BFS
        descendants: list[dict[str, Any]] = []
        seen_down: set[str] = {resolved_ont_id}
        frontier_d = [(resolved_ont_id, 1)]
        while frontier_d:
            cur_id, depth = frontier_d.pop(0)
            for edge in children_map.get(cur_id, []):
                cid = edge["to_id"]
                cnode = ont_by_id.get(cid)
                if cnode and cid not in seen_down:
                    seen_down.add(cid)
                    descendants.append(
                        {
                            "id": cid,
                            "depth": depth,
                            "name_zh": cnode["name_zh"],
                            "name_en": cnode["name_en"],
                            "era_index": cnode["era_index"],
                            "relation_from_parent": edge["relation"],
                            "delta_zh": edge.get("delta_zh", ""),
                            "delta_en": edge.get("delta_en", ""),
                        }
                    )
                    frontier_d.append((cid, depth + 1))

        pkeys = target.get("paper_keys") or []
        linked_rows = (
            session.scalars(select(TechArtifact).where(TechArtifact.canonical_key.in_(pkeys))).all()
            if pkeys
            else []
        )
        result["ontology_trace"] = {
            "node": target,
            "ancestors": ancestors,
            "descendants": descendants,
            "linked_papers": [
                {
                    "canonical_key": r.canonical_key,
                    "short_moniker": r.short_moniker,
                    "title": r.title,
                    "primary_pillar": r.primary_pillar,
                }
                for r in linked_rows
            ],
        }

    if paper_key:
        art = _normalize_canonical_lookup(session, paper_key)
        if art is not None:
            all_edges = session.scalars(select(LineageEdge)).all()
            up_edges: dict[str, list[LineageEdge]] = defaultdict(list)
            down_edges: dict[str, list[LineageEdge]] = defaultdict(list)
            for e in all_edges:
                up_edges[e.to_key].append(e)
                down_edges[e.from_key].append(e)

            up_chain: list[dict[str, Any]] = []
            visited_u = {art.canonical_key}
            q_u = [(art.canonical_key, 1)]
            while q_u:
                ck, d = q_u.pop(0)
                for e in up_edges.get(ck, []):
                    if e.from_key not in visited_u:
                        visited_u.add(e.from_key)
                        up_chain.append({"depth": d, **serialize_edge(e)})
                        q_u.append((e.from_key, d + 1))

            down_chain: list[dict[str, Any]] = []
            visited_d = {art.canonical_key}
            q_d = [(art.canonical_key, 1)]
            while q_d:
                ck, d = q_d.pop(0)
                for e in down_edges.get(ck, []):
                    if e.to_key not in visited_d:
                        visited_d.add(e.to_key)
                        down_chain.append({"depth": d, **serialize_edge(e)})
                        q_d.append((e.to_key, d + 1))

            result["paper_lineage_trace"] = {
                "canonical_key": art.canonical_key,
                "title": art.title,
                "primary_pillar": art.primary_pillar,
                "upstream_ancestors": up_chain,
                "downstream_derivatives": down_chain,
            }

    return result


def commit_agent_note(
    session: Session,
    *,
    title: str,
    content_md: str,
    canonical_key: str | None = None,
    tags: list[str] | None = None,
    is_pinned: bool = False,
) -> dict[str, Any]:
    clean_ck = canonical_key.strip() if canonical_key and canonical_key.strip() else None
    if clean_ck:
        art = _normalize_canonical_lookup(session, clean_ck)
        if art is None:
            raise ValueError(f"Referenced canonical_key does not exist in corpus: {clean_ck}")
        clean_ck = art.canonical_key

    clean_tags = sorted({t.strip() for t in (tags or ["agent-synthesis"]) if str(t).strip()})
    row = ResearchNote(
        canonical_key=clean_ck,
        section_key="agent_synthesis",
        anchor_quote="",
        title=title.strip() or "Agent Research Synthesis",
        content_md=content_md.strip(),
        tags_json=json.dumps(clean_tags, ensure_ascii=False),
        is_pinned=1 if is_pinned else 0,
    )
    session.add(row)
    session.flush()

    notes_dir: Path = settings.vault_dir / "notes"
    notes_dir.mkdir(parents=True, exist_ok=True)
    slug = re.sub(r"[^a-zA-Z0-9\u4e00-\u9fff_-]+", "_", row.title)[:48].strip("_") or f"note_{row.id}"
    md_path = notes_dir / f"{row.id:04d}_{slug}.md"
    fm = [
        "---",
        f"note_id: {row.id}",
        f'title: "{row.title.replace(chr(34), chr(39))}"',
        f'canonical_key: "{clean_ck or ""}"',
        f"tags: {json.dumps(clean_tags, ensure_ascii=False)}",
        "source: agent-mcp",
        "---",
        "",
        f"# {row.title}",
        "",
    ]
    if clean_ck:
        fm.append(f"> Primary Anchor: [[{clean_ck}]]\n")
    fm.append(row.content_md)
    md_path.write_text("\n".join(fm) + "\n", encoding="utf-8")

    return {
        "note": serialize_note(row),
        "vault_markdown_path": str(md_path),
    }


def render_briefing_markdown(session: Session) -> str:
    reviewed_ids = set(
        session.scalars(select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))).all()
    )
    top_rows = session.scalars(
        select(TechArtifact)
        .where(TechArtifact.is_filtered_out.is_(False))
        .order_by(desc(TechArtifact.total_score))
        .limit(12)
    ).all()
    total = len(
        session.scalars(select(TechArtifact.id).where(TechArtifact.is_filtered_out.is_(False))).all()
    )
    lines = [
        "# Principia · AI Research Intelligence Briefing (Agent Surface)",
        f"- **Active Deduplicated Papers**: `{total}` | **AI-Distilled Deep Reads**: `{len(reviewed_ids)}`",
        "",
        "## Top High-Signal Papers Across P1–P5 Pillars",
    ]
    for r in top_rows:
        zh_h, en_h = synthesize_distilled_headlines(
            title=r.title,
            summary_text=r.summary_text,
            primary_pillar=r.primary_pillar,
            short_moniker=r.short_moniker or "",
            explicit_zh=r.title_zh or "",
            explicit_en=r.headline_en or "",
        )
        badge = "[AI-READ]" if r.id in reviewed_ids else ""
        lines.append(
            f"- **`{r.canonical_key}`** {badge} ({r.primary_pillar}, score `{r.total_score}`): **{r.title}**\n"
            f"  - 中文提炼: {zh_h}\n"
            f"  - Core Thesis: {en_h}"
        )
    return "\n".join(lines)


def render_ontology_markdown() -> str:
    from ai_deep_research.graph_evolution import get_dynamic_ontology_payload

    with session_scope() as session:
        ont = get_dynamic_ontology_payload(session)
    eras = ont["eras"]
    lanes = ont["lanes"]
    nodes = ont["nodes"]
    edges = ont["edges"]
    lines = [
        "# Principia · AI Researcher Tooling & Concept Ontology (Dynamic)",
        f"- **Eras**: `{len(eras)}` | **Lanes**: `{len(lanes)}` | **Nodes**: `{len(nodes)}` | **Evolutionary Edges**: `{len(edges)}`",
        "",
    ]
    for n in nodes:
        pkeys = ", ".join(f"`{k}`" for k in (n.get("paper_keys") or []))
        lines.append(
            f"## `{n['id']}` — {n['name_zh']} ({n['name_en']})\n"
            f"- **Era / Lane**: `Era {n['era_index']} ({n.get('year_hint', '')})` / `{n['lane']}`\n"
            f"- **Mathematical Role**: {n.get('role_zh', '')} ({n.get('role_en', '')})\n"
            f"- **Demystification (Old Root → True Delta)**: {n.get('demystified_zh', '')}\n"
            f"- **Canonical Papers**: {pkeys or 'Foundational Textbook Tool'}\n"
        )
    return "\n".join(lines)


def execute_mcp_tool(name: str, arguments: dict[str, Any] | None = None) -> dict[str, Any]:
    args = arguments or {}

    if name in ("query_corpus_hybrid", "search_asi_radar"):
        q = str(args.get("query") if "query" in args else (args.get("q") or ""))
        limit = int(args.get("top_k") if "top_k" in args else args.get("limit", 10))
        with session_scope() as session:
            return hybrid_search_corpus(
                session,
                q,
                pillar=args.get("pillar"),
                bilingual_only=bool(args.get("bilingual_only", False)),
                reviewed_only=bool(args.get("reviewed_only", False)),
                top_k=limit,
            )

    if name in ("get_paper_agent_dossier", "get_paper_dossier"):
        key = str(args.get("canonical_key") or "").strip()
        if not key:
            raise ValueError("canonical_key is required")
        return build_agent_dossier(key)

    if name == "find_semantically_similar_papers":
        key = str(args.get("canonical_key") or "").strip()
        limit = min(20, max(1, int(args.get("limit", 6))))
        if not key:
            raise ValueError("canonical_key is required")
        with session_scope() as session:
            art = _normalize_canonical_lookup(session, key)
            if art is None:
                raise ValueError(f"Artifact not found: {key}")
            hits = find_similar_artifact_keys(session, art.canonical_key, top_k=limit)
            hit_keys = [k for k, _ in hits]
            rows = (
                {
                    r.canonical_key: r
                    for r in session.scalars(
                        select(TechArtifact).where(TechArtifact.canonical_key.in_(hit_keys))
                    ).all()
                }
                if hit_keys
                else {}
            )
            return {
                "seed_key": art.canonical_key,
                "count": len(hits),
                "similar": [
                    {
                        "canonical_key": k,
                        "similarity": sc,
                        "title": rows[k].title if k in rows else k,
                        "primary_pillar": rows[k].primary_pillar if k in rows else "",
                    }
                    for k, sc in hits
                    if k in rows
                ],
            }

    if name == "trace_concept_ontology_and_lineage":
        with session_scope() as session:
            return trace_ontology_and_lineage(
                session,
                ontology_id=args.get("ontology_id"),
                paper_key=args.get("paper_key"),
                query=args.get("query"),
            )

    if name == "search_and_read_notes":
        q = (args.get("q") or "").strip().lower()
        ck = (args.get("canonical_key") or "").strip()
        tag = (args.get("tag") or "").strip()
        limit = min(50, max(1, int(args.get("limit", 15))))
        with session_scope() as session:
            rows = session.scalars(
                select(ResearchNote).order_by(desc(ResearchNote.is_pinned), desc(ResearchNote.updated_at))
            ).all()
            out = []
            for r in rows:
                sn = serialize_note(r)
                if ck and r.canonical_key != ck:
                    continue
                if tag and tag not in sn["tags"]:
                    continue
                if q and q not in f"{sn['title']} {sn['content_md']} {' '.join(sn['tags'])}".lower():
                    continue
                out.append(sn)
                if len(out) >= limit:
                    break
            return {"count": len(out), "items": out}

    if name == "commit_agent_synthesis_note":
        title = str(args.get("title") or "").strip()
        content_md = str(args.get("content_md") or "").strip()
        if not title or not content_md:
            raise ValueError("Both title and content_md are required")
        with session_scope() as session:
            return commit_agent_note(
                session,
                title=title,
                content_md=content_md,
                canonical_key=args.get("canonical_key"),
                tags=args.get("tags"),
                is_pinned=bool(args.get("is_pinned", False)),
            )

    if name == "enqueue_pipeline_action":
        from ai_deep_research.worker import enqueue_job, get_job_queue_telemetry

        job_type = str(args.get("job_type") or "status_only").strip()
        with session_scope() as session:
            if job_type == "status_only":
                return get_job_queue_telemetry(session)
            payload: dict[str, Any] = {"limit": int(args.get("limit", 20))}
            if job_type == "deep_read":
                target = str(args.get("target_key") or "").strip()
                if not target:
                    raise ValueError("target_key is required when job_type='deep_read'")
                payload["target"] = target
            job = enqueue_job(session, job_type, payload)
            return {
                "enqueued_job_id": job.id,
                "job_type": job.job_type,
                "status": job.status,
                "queue": get_job_queue_telemetry(session),
            }

    if name == "run_full_qa_audit":
        from ai_deep_research.qa_audit import run_full_qa_audit

        return run_full_qa_audit(check_lakehouse=bool(args.get("check_lakehouse", True)))

    if name == "inspect_er_decisions":
        from ai_deep_research.qa_audit import inspect_er_decisions

        return inspect_er_decisions(sample_size=int(args.get("sample_size", 15)))

    if name == "run_eval_benchmark":
        from ai_deep_research.eval_suite import run_eval_benchmark

        tracks = args.get("tracks")
        return run_eval_benchmark(tracks=tracks if isinstance(tracks, list) else None)

    # Legacy v0.2.0 tool compatibility
    if name == "query_lineage_graph":
        pillar = args.get("pillar")
        cross_only = bool(args.get("cross_pillar_only", False))
        with session_scope() as session:
            arts = {
                a.canonical_key: serialize_artifact(a)
                for a in session.scalars(select(TechArtifact).where(TechArtifact.is_filtered_out.is_(False))).all()
            }
            edges = []
            for e in session.scalars(select(LineageEdge)).all():
                s, t = arts.get(e.from_key), arts.get(e.to_key)
                if not s or not t:
                    continue
                is_cross = s["primary_pillar"] != t["primary_pillar"] or e.relation_type == "transfers_to"
                if cross_only and not is_cross:
                    continue
                if pillar and pillar != "all" and s["primary_pillar"] != pillar and t["primary_pillar"] != pillar:
                    continue
                edges.append({**serialize_edge(e), "is_cross_pillar": is_cross})
            return {"edge_count": len(edges), "edges": edges}

    if name == "list_open_hypotheses":
        status = args.get("status")
        pillar = args.get("pillar")
        with session_scope() as session:
            stmt = select(ResearchHypothesis).order_by(desc(ResearchHypothesis.created_at))
            if status and status != "all":
                stmt = stmt.where(ResearchHypothesis.status == status)
            items = []
            for h in session.scalars(stmt).all():
                sh = serialize_hypothesis(h)
                if pillar and pillar != "all" and pillar not in sh["bridged_pillars"]:
                    continue
                items.append(sh)
            return {"count": len(items), "items": items}

    if name == "trigger_paper_deep_dive":
        target = str(args.get("target") or "").strip()
        if not target:
            raise ValueError("target is required")
        with session_scope() as session:
            art, rev = run_deep_dive(session, target)
            enrich_artifact(session, art)
            return {
                "canonical_key": art.canonical_key,
                "title": art.title,
                "extraction_mode": rev.extraction_mode,
                "review_mode": rev.review_mode,
                "vault_path": rev.vault_path,
            }

    raise ValueError(f"Unknown MCP tool: {name}")


def _read_mcp_resource(uri: str) -> dict[str, Any]:
    if uri == "principia://briefing/latest":
        with session_scope() as session:
            text_md = render_briefing_markdown(session)
        return {"contents": [{"uri": uri, "mimeType": "text/markdown", "text": text_md}]}

    if uri == "principia://qa/audit":
        from ai_deep_research.qa_audit import render_qa_report_markdown, run_full_qa_audit

        text_md = render_qa_report_markdown(run_full_qa_audit())
        return {"contents": [{"uri": uri, "mimeType": "text/markdown", "text": text_md}]}

    if uri == "principia://ontology/atlas":
        return {"contents": [{"uri": uri, "mimeType": "text/markdown", "text": render_ontology_markdown()}]}

    if uri == "principia://eval/summary":
        from ai_deep_research.eval_suite import get_latest_eval_report, render_eval_markdown, run_eval_benchmark

        rep = get_latest_eval_report() or run_eval_benchmark()
        return {"contents": [{"uri": uri, "mimeType": "text/markdown", "text": render_eval_markdown(rep)}]}

    if uri.startswith("principia://paper/"):
        ck = uri.removeprefix("principia://paper/")
        return {
            "contents": [
                {"uri": uri, "mimeType": "text/markdown", "text": render_paper_dossier_markdown(ck)}
            ]
        }

    raise ValueError(f"Unknown MCP resource URI: {uri}")


def _get_mcp_prompt(name: str, arguments: dict[str, Any] | None = None) -> dict[str, Any]:
    args = arguments or {}
    if name == "qa-full-inspection":
        focus = args.get("focus_area") or "all"
        return {
            "description": "Principia Full-Stack Agentic QA Playbook",
            "messages": [
                {
                    "role": "user",
                    "content": {
                        "type": "text",
                        "text": (
                            f"Run a deterministic Principia QA inspection (focus: {focus}).\n"
                            "1. Call `run_full_qa_audit` and `run_eval_benchmark` via MCP.\n"
                            "2. If inspecting the live Web/Tauri UI, evaluate `window.__PRINCIPIA_QA__.dumpState()` and `window.__PRINCIPIA_QA__.auditDOM()` across both `light` and `dark` themes.\n"
                            "3. Verify that Ontology (`/ontology`) and Lineage (`/lineage`) left filters actually change `data-rendered-nodes` / `data-rendered-edges` (true subgraph re-render) and that right sidepanels (`CollapsibleInspector`) glide at 100vh.\n"
                            "4. Report any failed invariant or UX regression with exact file/component anchors."
                        ),
                    },
                }
            ],
        }
    if name == "cross-paper-synthesis":
        question = args.get("question") or "Summarize recent breakthroughs across P1-P5."
        return {
            "description": "Principia Grounded Research Q&A & Note Synthesis",
            "messages": [
                {
                    "role": "user",
                    "content": {
                        "type": "text",
                        "text": (
                            f"Research Question: {question}\n\n"
                            "Instructions:\n"
                            "1. Call `query_corpus_hybrid` and `trace_concept_ontology_and_lineage` to anchor the question in Principia's corpus and classical-to-modern Ontology.\n"
                            "2. Call `get_paper_agent_dossier` on the top 2-4 canonical papers.\n"
                            "3. Synthesize a rigorous mechanistic answer citing exact `arxiv:...` keys, contrasting true mathematical deltas against historical predecessors.\n"
                            "4. Persist the synthesis back to the workbench using `commit_agent_synthesis_note`."
                        ),
                    },
                }
            ],
        }
    raise ValueError(f"Unknown MCP prompt: {name}")


def handle_mcp_jsonrpc(payload: dict[str, Any] | list[Any]) -> dict[str, Any] | list[Any] | None:
    """
    Handle MCP JSON-RPC 2.0 single requests, batch arrays, and notifications
    (compatible with Antigravity `agy`, Gemini CLI, and Claude/Cursor MCP clients).
    """
    if isinstance(payload, list):
        responses = [r for item in payload if isinstance(item, dict) and (r := handle_mcp_jsonrpc(item)) is not None]
        return responses if responses else None

    is_notification = "id" not in payload or payload.get("id") is None
    req_id = payload.get("id")
    method = str(payload.get("method") or "")
    params = payload.get("params") or {}

    if is_notification or method.startswith("notifications/"):
        return None

    try:
        if method == "initialize":
            requested_ver = str(params.get("protocolVersion") or "2025-03-26")
            negotiated = requested_ver if requested_ver in SUPPORTED_MCP_VERSIONS else "2025-03-26"
            result: dict[str, Any] = {
                "protocolVersion": negotiated,
                "serverInfo": {"name": "ai-deep-research-mcp", "title": "Principia Agent MCP", "version": "0.9.0"},
                "capabilities": {
                    "tools": {"listChanged": False},
                    "resources": {"subscribe": False, "listChanged": False},
                    "prompts": {"listChanged": False},
                },
                "instructions": (
                    "Principia AI Research Workbench Agent Surface. Use `query_corpus_hybrid`, "
                    "`get_paper_agent_dossier`, and `trace_concept_ontology_and_lineage` for grounded Research Q&A, "
                    "`commit_agent_synthesis_note` to write back double-linked notes, and `run_full_qa_audit` / "
                    "`run_eval_benchmark` for deterministic Product & Data QA."
                ),
            }
        elif method == "ping":
            result = {}
        elif method == "tools/list":
            result = {"tools": MCP_TOOLS}
        elif method == "tools/call":
            tool_name = str(params.get("name") or "")
            tool_args = params.get("arguments") or {}
            data = execute_mcp_tool(tool_name, tool_args)
            result = {
                "content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False, indent=2)}],
                "structuredContent": data,
                "isError": False,
            }
        elif method == "resources/list":
            result = {"resources": MCP_RESOURCES}
        elif method == "resources/read":
            uri = str(params.get("uri") or "")
            result = _read_mcp_resource(uri)
        elif method == "prompts/list":
            result = {"prompts": MCP_PROMPTS}
        elif method == "prompts/get":
            pname = str(params.get("name") or "")
            pargs = params.get("arguments") or {}
            result = _get_mcp_prompt(pname, pargs)
        else:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32601, "message": f"Method not found: {method}"},
            }
        return {"jsonrpc": "2.0", "id": req_id, "result": result}
    except Exception as exc:
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32000, "message": str(exc)},
        }


def run_stdio_mcp_server() -> None:
    """Run MCP JSON-RPC 2.0 server over stdin/stdout for Antigravity (`agy`) & Gemini CLI."""
    init_db()
    with session_scope() as session:
        seed_lineage_data(session)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            continue
        resp = handle_mcp_jsonrpc(req)
        if resp is not None:
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()
