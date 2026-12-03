from __future__ import annotations

import json
import re
from collections import Counter
from datetime import timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from ai_deep_research.briefing import synthesize_distilled_headlines
from ai_deep_research.config import settings
from ai_deep_research.data_engine.lakehouse import query_lakehouse_telemetry
from ai_deep_research.db import session_scope
from ai_deep_research.entity_resolution import canonicalize_arxiv_id
from ai_deep_research.models import (
    ArtifactVector,
    DeepReview,
    LineageEdge,
    PipelineJob,
    ResearchNote,
    TechArtifact,
    utcnow,
)
from ai_deep_research.ontology import ONTOLOGY_EDGES, ONTOLOGY_NODES
from ai_deep_research.reviewer import AI_REVIEW_MODES

RAW_LATEX_LEAK_RE = re.compile(
    r"(\\documentclass\b|\\begin\{document\}|\\usepackage(?:\[[^\]]*\])?\{|\\maketitle\b)",
    re.IGNORECASE,
)
CSS_BLOCK_RE = re.compile(r"(:root|html\[data-theme=[\"']dark[\"']\])\s*\{([^}]+)\}", re.MULTILINE)
CSS_VAR_RE = re.compile(r"(--[a-z0-9-]+)\s*:\s*([^;]+);", re.IGNORECASE)
HEX_COLOR_RE = re.compile(r"^#([0-9a-f]{3}|[0-9a-f]{6})$", re.IGNORECASE)


def _hex_to_rgb(hex_str: str) -> tuple[float, float, float] | None:
    s = hex_str.strip()
    m = HEX_COLOR_RE.match(s)
    if not m:
        return None
    h = m.group(1)
    if len(h) == 3:
        h = "".join(ch * 2 for ch in h)
    r = int(h[0:2], 16) / 255.0
    g = int(h[2:4], 16) / 255.0
    b = int(h[4:6], 16) / 255.0
    return r, g, b


def _relative_luminance(rgb: tuple[float, float, float]) -> float:
    def _lin(c: float) -> float:
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = rgb
    return 0.2126 * _lin(r) + 0.7152 * _lin(g) + 0.0722 * _lin(b)


def wcag_contrast_ratio(hex_a: str, hex_b: str) -> float | None:
    rgb_a = _hex_to_rgb(hex_a)
    rgb_b = _hex_to_rgb(hex_b)
    if rgb_a is None or rgb_b is None:
        return None
    l1 = _relative_luminance(rgb_a)
    l2 = _relative_luminance(rgb_b)
    hi, lo = (l1, l2) if l1 >= l2 else (l2, l1)
    return round((hi + 0.05) / (lo + 0.05), 2)


def parse_theme_css_tokens(css_path: Path | None = None) -> dict[str, dict[str, str]]:
    target = css_path or (settings.repo_root / "web" / "src" / "app" / "globals.css")
    palettes: dict[str, dict[str, str]] = {"light": {}, "dark": {}}
    if not target.exists():
        return palettes
    raw = target.read_text(encoding="utf-8")
    for selector, body in CSS_BLOCK_RE.findall(raw):
        mode = "dark" if "dark" in selector else "light"
        for var_name, val in CSS_VAR_RE.findall(body):
            palettes[mode][var_name.strip()] = val.strip()
    return palettes


def audit_theme_wcag_tokens(
    theme_overrides: dict[str, dict[str, str]] | None = None,
) -> dict[str, Any]:
    palettes = parse_theme_css_tokens()
    if theme_overrides:
        for mode, kv in theme_overrides.items():
            if mode in palettes and isinstance(kv, dict):
                palettes[mode].update(kv)

    pair_specs = [
        ("--ink-primary", "--bg-canvas", 7.0, "AAA Primary Text on Canvas"),
        ("--ink-primary", "--bg-surface", 7.0, "AAA Primary Text on Surface"),
        ("--ink-body", "--bg-canvas", 4.5, "AA Body Text on Canvas"),
        ("--ink-body", "--bg-surface", 4.5, "AA Body Text on Surface"),
        ("--ink-secondary", "--bg-canvas", 4.5, "AA Secondary Text on Canvas"),
        ("--ink-secondary", "--bg-surface", 4.5, "AA Secondary Text on Surface"),
        ("--ink-secondary", "--bg-panel", 4.5, "AA Secondary Text on Sidepanel"),
        ("--ink-muted", "--bg-canvas", 3.5, "UI/Caption Muted Text on Canvas"),
        ("--ink-muted", "--bg-surface", 3.5, "UI/Caption Muted Text on Surface"),
        ("--accent-terracotta", "--bg-surface", 3.5, "Accent Terracotta on Surface"),
        ("--accent-sage", "--bg-surface", 3.5, "Accent Sage on Surface"),
        ("--accent-slate", "--bg-surface", 3.5, "Accent Slate on Surface"),
    ]

    violations: list[dict[str, Any]] = []
    measurements: list[dict[str, Any]] = []
    for mode in ("light", "dark"):
        tokens = palettes.get(mode) or {}
        if not tokens:
            violations.append({"mode": mode, "reason": "missing_css_palette"})
            continue
        for fg_var, bg_var, min_ratio, label in pair_specs:
            fg = tokens.get(fg_var, "")
            bg = tokens.get(bg_var, "")
            ratio = wcag_contrast_ratio(fg, bg)
            entry = {
                "mode": mode,
                "pair": f"{fg_var} / {bg_var}",
                "fg": fg,
                "bg": bg,
                "ratio": ratio,
                "min_required": min_ratio,
                "label": label,
            }
            measurements.append(entry)
            if ratio is None or ratio < min_ratio:
                violations.append(entry)

    return {
        "passed": len(violations) == 0,
        "checked_pairs": len(measurements),
        "violations": violations,
        "min_dark_ratio": min(
            (m["ratio"] for m in measurements if m["mode"] == "dark" and m["ratio"] is not None),
            default=0.0,
        ),
        "min_light_ratio": min(
            (m["ratio"] for m in measurements if m["mode"] == "light" and m["ratio"] is not None),
            default=0.0,
        ),
    }


def _audit_ui_structural_contracts() -> dict[str, Any]:
    comp_dir = settings.repo_root / "web" / "src" / "components"
    checks = [
        (
            "right_full_height_sidepanel",
            comp_dir / "CollapsibleInspector.tsx",
            ["cubic-bezier", "h-full", "data-agent-id"],
            [],
        ),
        (
            "left_subgraph_filter_panel",
            comp_dir / "CollapsibleFilterSidebar.tsx",
            ["cubic-bezier", "h-full", "data-agent-id"],
            [],
        ),
        (
            "ontology_graph_re_render_probe",
            comp_dir / "OntologyAtlasCanvas.tsx",
            ["data-rendered-nodes", "data-rendered-edges"],
            [],
        ),
        (
            "lineage_graph_re_render_probe",
            comp_dir / "MetroLineageCanvas.tsx",
            ["data-rendered-nodes", "data-rendered-edges"],
            [],
        ),
        (
            "agent_qa_window_bridge",
            comp_dir / "AgentQABridge.tsx",
            ["__PRINCIPIA_QA__", "dumpState", "auditDOM"],
            [],
        ),
        (
            "deep_reading_no_embedded_chat",
            comp_dir / "DeepReadingStudio.tsx",
            ["ResearchNote"],
            ["/api/chat/ask"],
        ),
    ]
    missing: list[dict[str, Any]] = []
    for check_id, fpath, required_substrings, forbidden_substrings in checks:
        if not fpath.exists():
            missing.append({"check": check_id, "file": fpath.name, "reason": "file_missing"})
            continue
        text_content = fpath.read_text(encoding="utf-8")
        for req in required_substrings:
            if req not in text_content:
                missing.append({"check": check_id, "file": fpath.name, "missing_token": req})
        for forb in forbidden_substrings:
            if forb in text_content:
                missing.append({"check": check_id, "file": fpath.name, "forbidden_token": forb})
    return {
        "passed": len(missing) == 0,
        "checked_contracts": len(checks),
        "violations": missing,
    }


def run_full_qa_audit(
    session: Session | None = None,
    *,
    theme_overrides: dict[str, dict[str, str]] | None = None,
    check_lakehouse: bool = True,
) -> dict[str, Any]:
    """
    Deterministic 10-Invariant Product, Data, Entity-Resolution & UX QA Suite
    designed for Antigravity (`agy`), Gemini CLI, and CI gating.
    """
    if session is None:
        with session_scope() as managed:
            return run_full_qa_audit(
                managed,
                theme_overrides=theme_overrides,
                check_lakehouse=check_lakehouse,
            )

    invariants: list[dict[str, Any]] = []

    # INV-01: Zero unprocessed raw LaTeX leaks in AI Deep Reviews or Distilled Headlines
    ai_reviews = session.scalars(
        select(DeepReview).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
    ).all()
    raw_review_leaks: list[int] = []
    for rev in ai_reviews:
        blob = (
            f"{rev.deconstruction_md or ''}\n{rev.critique_md or ''}\n{rev.synthesis_md or ''}\n"
            f"{rev.deconstruction_en_md or ''}\n{rev.critique_en_md or ''}\n{rev.synthesis_en_md or ''}"
        )
        if RAW_LATEX_LEAK_RE.search(blob):
            raw_review_leaks.append(rev.id)

    active_arts = session.scalars(
        select(TechArtifact).where(TechArtifact.is_filtered_out.is_(False))
    ).all()
    headline_leaks: list[str] = []
    for art in active_arts:
        explicit_blob = f"{art.title_zh or ''}\n{art.tldr_zh or ''}\n{art.headline_en or ''}"
        if RAW_LATEX_LEAK_RE.search(explicit_blob):
            headline_leaks.append(art.canonical_key)
            continue
        zh_h, en_h = synthesize_distilled_headlines(
            title=art.title,
            summary_text=art.summary_text,
            primary_pillar=art.primary_pillar,
            short_moniker=art.short_moniker or "",
            explicit_zh=art.title_zh or "",
            explicit_en=art.headline_en or "",
        )
        if not zh_h.strip() or not en_h.strip():
            headline_leaks.append(art.canonical_key)

    invariants.append(
        {
            "id": "INV-01",
            "name": "ai_distillation_purity",
            "title": "No Raw Unprocessed LaTeX Leaks in Deep Reads or Headlines",
            "passed": len(raw_review_leaks) == 0 and len(headline_leaks) == 0,
            "details": {
                "ai_reviews_checked": len(ai_reviews),
                "active_papers_checked": len(active_arts),
                "raw_review_leak_ids": raw_review_leaks[:10],
                "headline_leak_keys": headline_leaks[:10],
            },
        }
    )

    # INV-02: SQLite FTS5 Index Exact Row Parity
    total_all_arts = int(session.scalar(select(func.count(TechArtifact.id))) or 0)
    fts_count = -1
    fts_ok = True
    if session.bind is not None and session.bind.dialect.name == "sqlite":
        try:
            fts_count = int(session.execute(text("SELECT COUNT(*) FROM papers_fts")).scalar() or 0)
            fts_ok = fts_count == total_all_arts
        except Exception:
            fts_ok = False
    invariants.append(
        {
            "id": "INV-02",
            "name": "fts5_index_parity",
            "title": "SQLite FTS5 Virtual Table Exact Row Parity",
            "passed": fts_ok,
            "details": {"tech_artifacts_total": total_all_arts, "papers_fts_rows": fts_count},
        }
    )

    # INV-03: DuckDB + Zstd Silver Parquet Row Parity
    active_count = len(active_arts)
    if check_lakehouse:
        lake_info = query_lakehouse_telemetry()
        silver_ready = bool(lake_info.get("silver_ready"))
        silver_rows = int(lake_info.get("silver_rows") or 0)
        lake_ok = silver_ready and silver_rows == active_count
    else:
        silver_ready = True
        silver_rows = active_count
        lake_ok = True
    invariants.append(
        {
            "id": "INV-03",
            "name": "silver_lakehouse_parity",
            "title": "DuckDB Silver Parquet vs Active OLTP Corpus Parity",
            "passed": lake_ok,
            "details": {
                "active_oltp_rows": active_count,
                "silver_parquet_ready": silver_ready,
                "silver_parquet_rows": silver_rows,
            },
        }
    )

    # INV-04: Float16 Binary Vector Store Coverage
    active_keys = {a.canonical_key for a in active_arts}
    vec_keys = (
        set(
            session.scalars(
                select(ArtifactVector.canonical_key).where(ArtifactVector.canonical_key.in_(active_keys))
            ).all()
        )
        if active_keys
        else set()
    )
    vec_coverage = round(len(vec_keys) / max(1, len(active_keys)), 4) if active_keys else 1.0
    invariants.append(
        {
            "id": "INV-04",
            "name": "float16_vector_coverage",
            "title": "Float16 SIMD Vector Index Coverage (>= 95%)",
            "passed": vec_coverage >= 0.95,
            "details": {
                "active_papers": len(active_keys),
                "indexed_vectors": len(vec_keys),
                "coverage_ratio": vec_coverage,
            },
        }
    )

    # INV-05: Entity Resolution Canonical Integrity
    all_rows = session.scalars(select(TechArtifact)).all()
    arxiv_counter: Counter[str] = Counter()
    unpromoted_keys: list[str] = []
    for r in all_rows:
        aid = canonicalize_arxiv_id(r.arxiv_id) or canonicalize_arxiv_id(r.primary_url)
        if aid and r.artifact_type == "paper":
            arxiv_counter[aid] += 1
            if not r.canonical_key.startswith("arxiv:"):
                unpromoted_keys.append(r.canonical_key)
    dup_arxiv = [k for k, v in arxiv_counter.items() if v > 1]
    invariants.append(
        {
            "id": "INV-05",
            "name": "er_canonical_integrity",
            "title": "Entity Resolution Canonical Key & Duplicate-arXiv Guard",
            "passed": len(dup_arxiv) == 0 and len(unpromoted_keys) == 0,
            "details": {
                "duplicate_arxiv_ids": dup_arxiv[:10],
                "unpromoted_paper_keys": unpromoted_keys[:10],
            },
        }
    )

    # INV-06: Lineage & Knowledge Ontology Referential Integrity
    valid_paper_keys = {r.canonical_key for r in all_rows}
    dangling_lineage: list[dict[str, str]] = []
    for edge in session.scalars(select(LineageEdge)).all():
        if (
            edge.from_key == edge.to_key
            or edge.from_key not in valid_paper_keys
            or edge.to_key not in valid_paper_keys
        ):
            dangling_lineage.append({"from": edge.from_key, "to": edge.to_key})

    from ai_deep_research.models import OntologyConceptEdge, OntologyConceptNode

    db_ont_ids = set(session.scalars(select(OntologyConceptNode.id)).all())
    valid_ont_ids = ({n["id"] for n in ONTOLOGY_NODES} | db_ont_ids)
    dangling_ont: list[dict[str, str]] = []
    for oedge in ONTOLOGY_EDGES:
        if (
            oedge["from_id"] == oedge["to_id"]
            or oedge["from_id"] not in valid_ont_ids
            or oedge["to_id"] not in valid_ont_ids
        ):
            dangling_ont.append({"from": oedge["from_id"], "to": oedge["to_id"]})
    if db_ont_ids:
        for dbedge in session.scalars(select(OntologyConceptEdge)).all():
            if (
                dbedge.from_id == dbedge.to_id
                or dbedge.from_id not in db_ont_ids
                or dbedge.to_id not in db_ont_ids
            ):
                dangling_ont.append({"from": dbedge.from_id, "to": dbedge.to_id})

    invariants.append(
        {
            "id": "INV-06",
            "name": "graph_referential_integrity",
            "title": "Lineage DAG & Ontology Tooling Graph Referential Integrity",
            "passed": len(dangling_lineage) == 0 and len(dangling_ont) == 0,
            "details": {
                "dangling_lineage_edges": dangling_lineage[:10],
                "dangling_ontology_edges": dangling_ont[:10],
            },
        }
    )

    # INV-07: Research Notes Backlink Referential Integrity
    orphan_notes: list[dict[str, Any]] = []
    for note in session.scalars(select(ResearchNote)).all():
        if note.canonical_key and note.canonical_key not in valid_paper_keys:
            orphan_notes.append({"note_id": note.id, "canonical_key": note.canonical_key})
    invariants.append(
        {
            "id": "INV-07",
            "name": "notes_backlink_integrity",
            "title": "Research Notes & Double-Link Reference Integrity",
            "passed": len(orphan_notes) == 0,
            "details": {"orphaned_notes": orphan_notes[:10]},
        }
    )

    # INV-08: Background Worker Queue Liveness (No Hung Jobs > 60m)
    stale_cutoff = utcnow() - timedelta(minutes=60)
    hung_jobs = session.scalars(
        select(PipelineJob).where(
            PipelineJob.status == "running",
            PipelineJob.started_at.is_not(None),
            PipelineJob.started_at < stale_cutoff,
        )
    ).all()
    invariants.append(
        {
            "id": "INV-08",
            "name": "worker_queue_liveness",
            "title": "Async Worker Queue Liveness (Zero Hung Running Jobs)",
            "passed": len(hung_jobs) == 0,
            "details": {"hung_job_ids": [j.id for j in hung_jobs]},
        }
    )

    # INV-09: Dark & Light Mode WCAG 2.1 Contrast Audit
    contrast_audit = audit_theme_wcag_tokens(theme_overrides=theme_overrides)
    invariants.append(
        {
            "id": "INV-09",
            "name": "theme_wcag_contrast",
            "title": "Light & Dark Theme CSS Palette WCAG Contrast Audit",
            "passed": contrast_audit["passed"],
            "details": contrast_audit,
        }
    )

    # INV-10: Frontend Agent Landmarks & UX Structural Contracts
    ui_contracts = _audit_ui_structural_contracts()
    invariants.append(
        {
            "id": "INV-10",
            "name": "ui_structural_contracts",
            "title": "Docked Sidepanel, Subgraph Filter & Agent Probe Structural Contracts",
            "passed": ui_contracts["passed"],
            "details": ui_contracts,
        }
    )

    passed_count = sum(1 for inv in invariants if inv["passed"])
    failed = [inv for inv in invariants if not inv["passed"]]
    return {
        "overall_status": "PASS" if len(failed) == 0 else "FAIL",
        "passed_count": passed_count,
        "total_invariants": len(invariants),
        "failed_invariant_ids": [f["id"] for f in failed],
        "invariants": invariants,
    }


def inspect_er_decisions(session: Session | None = None, *, sample_size: int = 15) -> dict[str, Any]:
    """Return multi-source merged papers and cross-lingual EN×ZH alignments for Agent QA review."""
    if session is None:
        with session_scope() as managed:
            return inspect_er_decisions(managed, sample_size=sample_size)

    papers = session.scalars(
        select(TechArtifact).where(
            TechArtifact.artifact_type == "paper",
            TechArtifact.is_filtered_out.is_(False),
        )
    ).all()

    multi_source: list[dict[str, Any]] = []
    bilingual_hits: list[dict[str, Any]] = []
    for p in papers:
        en_m = json.loads(p.en_mentions_json or "[]")
        zh_m = json.loads(p.zh_mentions_json or "[]")
        sources = sorted({m.get("source", "") for m in (en_m + zh_m) if m.get("source")})
        entry = {
            "canonical_key": p.canonical_key,
            "title": p.title,
            "short_moniker": p.short_moniker,
            "en_mention_count": len(en_m),
            "zh_mention_count": len(zh_m),
            "distinct_sources": sources,
            "github_repo": p.github_repo,
        }
        if len(sources) >= 2:
            multi_source.append(entry)
        if en_m and zh_m:
            bilingual_hits.append(entry)

    multi_source.sort(key=lambda x: -(x["en_mention_count"] + x["zh_mention_count"]))
    bilingual_hits.sort(key=lambda x: -x["zh_mention_count"])
    return {
        "active_papers_scanned": len(papers),
        "multi_source_merged_total": len(multi_source),
        "bilingual_resonated_total": len(bilingual_hits),
        "multi_source_sample": multi_source[:sample_size],
        "bilingual_sample": bilingual_hits[:sample_size],
    }


def render_qa_report_markdown(audit: dict[str, Any]) -> str:
    lines = [
        f"# Principia Automated QA Audit Report — **{audit['overall_status']}** ({audit['passed_count']}/{audit['total_invariants']})",
        "",
        "| ID | Invariant | Status | Key Telemetry |",
        "| :--- | :--- | :--- | :--- |",
    ]
    for inv in audit["invariants"]:
        badge = "PASS" if inv["passed"] else "FAIL"
        det = json.dumps(inv["details"], ensure_ascii=False)
        if len(det) > 140:
            det = det[:137] + "..."
        lines.append(f"| `{inv['id']}` | {inv['title']} | **{badge}** | `{det}` |")
    return "\n".join(lines)
