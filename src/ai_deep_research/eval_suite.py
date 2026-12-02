from __future__ import annotations

import json
import math
import re
import tempfile
import time
from datetime import timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from ai_deep_research.config import settings
from ai_deep_research.data_engine.lakehouse import refresh_silver_parquet
from ai_deep_research.data_engine.vector_store import sync_corpus_vectors
from ai_deep_research.db import init_db, session_scope
from ai_deep_research.entity_resolution import (
    canonicalize_arxiv_id,
    informative_title_tokens,
    titles_refer_to_same_work,
)
from ai_deep_research.mcp_server import (
    build_agent_dossier,
    hybrid_search_corpus,
    trace_ontology_and_lineage,
)
from ai_deep_research.models import (
    ArtifactVector,
    DeepReview,
    LineageEdge,
    PipelineJob,
    ResearchNote,
    TechArtifact,
    utcnow,
)
from ai_deep_research.qa_audit import run_full_qa_audit
from ai_deep_research.seed import seed_lineage_data
from ai_deep_research.semantic_matcher import (
    _unbiased_pair_cosine,
    build_feature_counts,
    extract_bilingual_concepts,
    has_conflicting_exclusive_methods,
    pairwise_semantic_paper_match,
)

ALL_TRACK_NAMES = (
    "er_matching",
    "hybrid_retrieval",
    "ontology_lineage",
    "research_qa",
    "qa_fault_detection",
)


def default_eval_dataset_path() -> Path:
    return settings.repo_root / "benchmarks" / "principia_eval_v1.json"


def latest_eval_report_path() -> Path:
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    return settings.data_dir / "eval_latest.json"


def load_eval_dataset(path: Path | None = None) -> dict[str, Any]:
    target = path or default_eval_dataset_path()
    return json.loads(target.read_text(encoding="utf-8"))


def get_latest_eval_report() -> dict[str, Any] | None:
    p = latest_eval_report_path()
    if not p.exists():
        return None
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return None


def _predict_er_pair_match(left: dict[str, Any], right: dict[str, Any]) -> tuple[bool, str, float]:
    aid_l = canonicalize_arxiv_id(left.get("arxiv_id"))
    aid_r = canonicalize_arxiv_id(right.get("arxiv_id"))
    if aid_l and aid_r:
        if aid_l == aid_r:
            return True, "stage1_exact_arxiv", 1.0
        return False, "stage1_disjoint_arxiv", 0.0

    title_l = str(left.get("title") or "")
    title_r = str(right.get("title") or "")
    sum_l = str(left.get("summary") or "")
    sum_r = str(right.get("summary") or "")
    auth_l = ", ".join(left.get("authors") or [])
    auth_r = ", ".join(right.get("authors") or [])

    if titles_refer_to_same_work(title_l, auth_l, title_r, auth_r, sum_l, sum_r):
        return True, "stage2_3_title_fingerprint_or_fuzzy", 0.96

    sem_ok, sem_score = pairwise_semantic_paper_match(
        title_l, sum_l, auth_l, title_r, sum_r, auth_r
    )
    if sem_ok:
        return True, "stage4_semantic_abstract", round(sem_score, 4)

    # Cross-lingual commentary resonance check (when one side is Chinese media commentary)
    combined_r = f"{title_r} {sum_r}"
    combined_l = f"{title_l} {sum_l}"
    has_zh = bool(re.search(r"[\u4e00-\u9fff]", combined_l + combined_r))
    if has_zh and not has_conflicting_exclusive_methods(title_l, title_r):
        c_l = extract_bilingual_concepts(combined_l)
        c_r = extract_bilingual_concepts(combined_r)
        shared_c = c_l & c_r
        toks_l = informative_title_tokens(combined_l)
        toks_r = informative_title_tokens(combined_r)
        shared_toks = toks_l & toks_r

        fc_l = build_feature_counts(title_l, sum_l)
        fc_r = build_feature_counts(title_r, sum_r)
        bridge_l = fc_l.__class__({k: v for k, v in fc_l.items() if not k.startswith("zh:")})
        bridge_r = fc_r.__class__({k: v for k, v in fc_r.items() if not k.startswith("zh:")})
        b_cos = _unbiased_pair_cosine(bridge_l or fc_l, bridge_r or fc_r)
        if (len(shared_c) >= 2 and b_cos >= 0.22) or (
            len(shared_c) >= 1 and len(shared_toks) >= 1 and b_cos >= 0.26
        ):
            return True, "stage4_cross_lingual_bridge", round(b_cos, 4)

    return False, "rejected", round(sem_score, 4)


def _eval_track_er_matching(cases: list[dict[str, Any]]) -> dict[str, Any]:
    tp = fp = tn = fn = 0
    hard_neg_total = 0
    hard_neg_rejected = 0
    failures: list[dict[str, Any]] = []

    for c in cases:
        expected = bool(c["expected_match"])
        pred, stage, score = _predict_er_pair_match(c["left"], c["right"])
        if not expected:
            hard_neg_total += 1
            if not pred:
                hard_neg_rejected += 1

        if expected and pred:
            tp += 1
        elif not expected and not pred:
            tn += 1
        elif not expected and pred:
            fp += 1
            failures.append({"id": c["id"], "category": c["category"], "expected": False, "predicted": True, "stage": stage, "score": score})
        else:
            fn += 1
            failures.append({"id": c["id"], "category": c["category"], "expected": True, "predicted": False, "stage": stage, "score": score})

    precision = tp / max(1, tp + fp)
    recall = tp / max(1, tp + fn)
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0
    return {
        "total_cases": len(cases),
        "passed_cases": tp + tn,
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "hard_negative_rejection_rate": round(hard_neg_rejected / max(1, hard_neg_total), 4),
        "confusion": {"tp": tp, "tn": tn, "fp": fp, "fn": fn},
        "failures": failures,
    }


def _eval_track_hybrid_retrieval(session: Session, cases: list[dict[str, Any]]) -> dict[str, Any]:
    recalls: list[float] = []
    rrs: list[float] = []
    ndcgs: list[float] = []
    hits = 0
    latencies: list[float] = []
    failures: list[dict[str, Any]] = []

    for c in cases:
        res = hybrid_search_corpus(
            session,
            c["query"],
            pillar=c.get("pillar"),
            top_k=5,
        )
        latencies.append(float(res.get("latency_ms") or 0.0))
        returned_keys = [it["canonical_key"] for it in res["items"]]
        expected_set = set(c["expected_keys"])

        found = [k for k in expected_set if k in returned_keys]
        rec = len(found) / max(1, len(expected_set))
        recalls.append(rec)

        rr = 0.0
        dcg = 0.0
        for idx, rk in enumerate(returned_keys):
            if rk in expected_set:
                if rr == 0.0:
                    rr = 1.0 / (idx + 1)
                dcg += 1.0 / math.log2(idx + 2)
        idcg = sum(1.0 / math.log2(i + 2) for i in range(min(5, len(expected_set))))
        ndcg = dcg / max(1e-9, idcg)

        rrs.append(rr)
        ndcgs.append(ndcg)
        if rr > 0:
            hits += 1
        else:
            failures.append(
                {
                    "id": c["id"],
                    "query": c["query"],
                    "expected": list(expected_set),
                    "top5_returned": returned_keys,
                }
            )

    sorted_lat = sorted(latencies)
    p95_idx = min(len(sorted_lat) - 1, max(0, int(math.ceil(0.95 * len(sorted_lat))) - 1))
    return {
        "total_cases": len(cases),
        "hit_rate_at_5": round(hits / max(1, len(cases)), 4),
        "recall_at_5": round(sum(recalls) / max(1, len(recalls)), 4),
        "mrr_at_5": round(sum(rrs) / max(1, len(rrs)), 4),
        "ndcg_at_5": round(sum(ndcgs) / max(1, len(ndcgs)), 4),
        "avg_latency_ms": round(sum(latencies) / max(1, len(latencies)), 2),
        "p95_latency_ms": round(sorted_lat[p95_idx], 2) if sorted_lat else 0.0,
        "failures": failures,
    }


def _eval_track_ontology_lineage(session: Session, cases: list[dict[str, Any]]) -> dict[str, Any]:
    passed = 0
    ancestor_recalls: list[float] = []
    paper_recalls: list[float] = []
    failures: list[dict[str, Any]] = []

    for c in cases:
        if "target_ontology_id" in c:
            tr = trace_ontology_and_lineage(session, ontology_id=c["target_ontology_id"])
            ot = tr.get("ontology_trace") or {}
            anc_ids = {a["id"] for a in (ot.get("ancestors") or [])}
            linked_pkeys = {p["canonical_key"] for p in (ot.get("linked_papers") or [])}
            exp_anc = set(c.get("expected_ancestors") or [])
            exp_papers = set(c.get("expected_linked_papers") or [])

            a_rec = len(exp_anc & anc_ids) / max(1, len(exp_anc))
            p_rec = len(exp_papers & linked_pkeys) / max(1, len(exp_papers))
            node = ot.get("node") or {}
            bottleneck_ok = bool(node.get("role_zh") and node.get("demystified_zh")) if c.get("must_explain_bottleneck") else True

            ancestor_recalls.append(a_rec)
            paper_recalls.append(p_rec)
            if a_rec == 1.0 and p_rec == 1.0 and bottleneck_ok:
                passed += 1
            else:
                failures.append({"id": c["id"], "anc_recall": a_rec, "paper_recall": p_rec, "found_ancestors": sorted(anc_ids)})
        else:
            tr = trace_ontology_and_lineage(session, paper_key=c["target_paper_key"])
            pt = tr.get("paper_lineage_trace") or {}
            up_keys = {e["from_key"] for e in (pt.get("upstream_ancestors") or [])}
            exp_up = set(c.get("expected_upstream_papers") or [])
            u_rec = len(exp_up & up_keys) / max(1, len(exp_up))
            pillar_ok = pt.get("primary_pillar") == c.get("expected_pillar")
            ancestor_recalls.append(u_rec)
            if u_rec == 1.0 and pillar_ok:
                passed += 1
            else:
                failures.append({"id": c["id"], "upstream_recall": u_rec, "found_upstream": sorted(up_keys)})

    return {
        "total_cases": len(cases),
        "passed_cases": passed,
        "pass_rate": round(passed / max(1, len(cases)), 4),
        "ancestor_recall": round(sum(ancestor_recalls) / max(1, len(ancestor_recalls)), 4),
        "linked_paper_recall": round(sum(paper_recalls) / max(1, len(paper_recalls)), 4) if paper_recalls else 1.0,
        "failures": failures,
    }


def _eval_track_research_qa(session: Session, cases: list[dict[str, Any]]) -> dict[str, Any]:
    citation_recalls: list[float] = []
    concept_coverages: list[float] = []
    token_counts: list[int] = []
    budget_passes = 0
    full_passes = 0
    failures: list[dict[str, Any]] = []

    for c in cases:
        search_res = hybrid_search_corpus(session, c["query_hint"], top_k=6)
        ont_res = trace_ontology_and_lineage(session, ontology_id=c.get("ontology_hint"))

        assembled_keys: set[str] = {it["canonical_key"] for it in search_res["items"]}
        ot = ont_res.get("ontology_trace") or {}
        for lp in ot.get("linked_papers") or []:
            assembled_keys.add(lp["canonical_key"])

        # Pull full agent dossiers for top-3 candidates to measure context richness + token discipline
        dossier_blobs: list[str] = [json.dumps(ot.get("node") or {}, ensure_ascii=False)]
        for ck in list(it["canonical_key"] for it in search_res["items"][:3]):
            try:
                d = build_agent_dossier(ck)
                for edge in d.get("lineage_edges") or []:
                    assembled_keys.add(edge["from_key"])
                    assembled_keys.add(edge["to_key"])
                art = d["artifact"]
                dossier_blobs.append(
                    f"{art['title']} {art.get('title_zh_distilled', '')} {art.get('summary_text', '')} {art.get('tldr_zh', '')}"
                )
            except Exception:
                pass

        evidence_text = "\n".join(dossier_blobs).lower()
        est_tokens = int(len(evidence_text) / 3.8)
        token_counts.append(est_tokens)

        exp_cites = set(c["expected_citations"])
        c_rec = len(exp_cites & assembled_keys) / max(1, len(exp_cites))
        citation_recalls.append(c_rec)

        req_concepts = [kw.lower() for kw in (c.get("required_concepts") or [])]
        hit_concepts = [kw for kw in req_concepts if kw in evidence_text]
        c_cov = len(hit_concepts) / max(1, len(req_concepts))
        concept_coverages.append(c_cov)

        max_tok = int(c.get("max_context_tokens") or 5500)
        within_budget = est_tokens <= max_tok
        if within_budget:
            budget_passes += 1

        if c_rec == 1.0 and c_cov >= 0.67 and within_budget:
            full_passes += 1
        else:
            failures.append(
                {
                    "id": c["id"],
                    "citation_recall": round(c_rec, 3),
                    "concept_coverage": round(c_cov, 3),
                    "est_tokens": est_tokens,
                    "assembled_keys": sorted(assembled_keys),
                }
            )

    return {
        "total_cases": len(cases),
        "passed_cases": full_passes,
        "pass_rate": round(full_passes / max(1, len(cases)), 4),
        "citation_evidence_recall": round(sum(citation_recalls) / max(1, len(citation_recalls)), 4),
        "mechanistic_concept_coverage": round(sum(concept_coverages) / max(1, len(concept_coverages)), 4),
        "token_budget_compliance_rate": round(budget_passes / max(1, len(cases)), 4),
        "avg_context_tokens": int(sum(token_counts) / max(1, len(token_counts))),
        "failures": failures,
    }


def _eval_track_qa_fault_detection(cases: list[dict[str, Any]]) -> dict[str, Any]:
    """
    Spin up an isolated sandboxed SQLite + Lakehouse environment so adversarial
    fault injection NEVER touches the live production database!
    """
    orig_db_url = settings.database_url
    detected = 0
    failures: list[dict[str, Any]] = []

    with tempfile.TemporaryDirectory(prefix="principia_qa_sandbox_") as tmpdir:
        sandbox_db = Path(tmpdir) / "sandbox.db"
        sandbox_url = f"sqlite:///{sandbox_db}"
        engine = init_db(sandbox_url)

        try:
            settings.database_url = sandbox_url
            with Session(engine) as sbx:
                seed_lineage_data(sbx)
                sbx.commit()
                sync_corpus_vectors(sbx, allow_cloud_embed=False)
                sbx.commit()
                refresh_silver_parquet(sbx)

                baseline = run_full_qa_audit(sbx, check_lakehouse=True)
                baseline_clean = baseline["overall_status"] == "PASS"

                first_art = sbx.query(TechArtifact).filter(TechArtifact.is_filtered_out.is_(False)).first()
                assert first_art is not None

                for c in cases:
                    ftype = c["fault_type"]
                    exp_inv = c["expected_invariant"]
                    theme_ov: dict[str, dict[str, str]] | None = None

                    savepoint = sbx.begin_nested()
                    try:
                        if ftype == "raw_undistilled_latex_review":
                            sbx.add(
                                DeepReview(
                                    artifact_id=first_art.id,
                                    review_mode="ai_synthesized",
                                    extraction_mode="latex_eprint",
                                    deconstruction_md="\\documentclass{article}\\begin{document}Raw unprocessed dump",
                                    critique_md="ok",
                                    synthesis_md="ok",
                                )
                            )
                            sbx.flush()
                        elif ftype == "fts5_index_desync":
                            sbx.execute(text(f"DELETE FROM papers_fts WHERE rowid = {first_art.id}"))
                            sbx.flush()
                        elif ftype == "silver_lakehouse_row_drift":
                            sbx.add(
                                TechArtifact(
                                    canonical_key="arxiv:9912.99999",
                                    arxiv_id="9912.99999",
                                    artifact_type="paper",
                                    title="Synthetic Drift Test Paper",
                                    summary_text="Testing Silver Parquet drift detection.",
                                    primary_url="https://arxiv.org/abs/9912.99999",
                                    primary_pillar="P1_architecture_extensions",
                                    is_filtered_out=False,
                                )
                            )
                            sbx.flush()
                            # Sync vector so only INV-03 triggers
                            sync_corpus_vectors(sbx, allow_cloud_embed=False)
                        elif ftype == "missing_float16_vectors":
                            sbx.query(ArtifactVector).delete()
                            sbx.flush()
                        elif ftype == "unpromoted_openreview_with_arxiv":
                            sbx.add(
                                TechArtifact(
                                    canonical_key="url:https://openreview.net/forum?id=unpromoted99",
                                    arxiv_id="2599.12345",
                                    artifact_type="paper",
                                    title="Unpromoted OpenReview Artifact Carrying Known ArXiv ID",
                                    summary_text="Should have been promoted to arxiv:2599.12345.",
                                    primary_url="https://openreview.net/forum?id=unpromoted99",
                                    primary_pillar="P1_architecture_extensions",
                                    is_filtered_out=True,
                                )
                            )
                            sbx.flush()
                        elif ftype == "dangling_lineage_edge":
                            sbx.add(
                                LineageEdge(
                                    from_key=first_art.canonical_key,
                                    to_key="arxiv:0000.00000_ghost",
                                    relation_type="extends",
                                    delta_summary="Dangling edge target",
                                )
                            )
                            sbx.flush()
                        elif ftype == "orphaned_research_note":
                            sbx.add(
                                ResearchNote(
                                    canonical_key="arxiv:0000.00000_missing",
                                    title="Orphaned Note",
                                    content_md="Points to missing paper",
                                )
                            )
                            sbx.flush()
                        elif ftype == "stuck_worker_job":
                            sbx.add(
                                PipelineJob(
                                    job_type="harvest",
                                    status="running",
                                    started_at=utcnow() - timedelta(hours=3),
                                )
                            )
                            sbx.flush()
                        elif ftype == "dark_mode_low_contrast_token":
                            theme_ov = {"dark": {"--ink-secondary": "#3a3935"}}
                        elif ftype == "missing_distilled_headline_leak":
                            first_art.title_zh = "\\documentclass{article} \\usepackage{amsmath}"
                            sbx.flush()

                        audit_res = run_full_qa_audit(
                            sbx,
                            theme_overrides=theme_ov,
                            check_lakehouse=True,
                        )
                        if exp_inv in audit_res["failed_invariant_ids"]:
                            detected += 1
                        else:
                            failures.append(
                                {
                                    "id": c["id"],
                                    "fault_type": ftype,
                                    "expected_invariant": exp_inv,
                                    "actual_failed": audit_res["failed_invariant_ids"],
                                }
                            )
                    finally:
                        savepoint.rollback()
                        fts_cnt = int(sbx.execute(text("SELECT COUNT(*) FROM papers_fts")).scalar() or 0)
                        art_cnt = int(sbx.query(TechArtifact).count())
                        if fts_cnt != art_cnt:
                            sbx.execute(
                                text(
                                    """
                                    INSERT INTO papers_fts (
                                        rowid, canonical_key, title, title_zh, headline_en, short_moniker,
                                        authors, subtopic, summary_text, tldr_zh, tldr_en, custom_tags_json
                                    )
                                    SELECT
                                        id, canonical_key, title, title_zh, headline_en, short_moniker,
                                        authors, subtopic, summary_text, tldr_zh, tldr_en, custom_tags_json
                                    FROM tech_artifacts
                                    WHERE id NOT IN (SELECT rowid FROM papers_fts)
                                    """
                                )
                            )
                            sbx.commit()
        finally:
            settings.database_url = orig_db_url
            engine.dispose()

    return {
        "total_cases": len(cases),
        "baseline_clean_pass": baseline_clean,
        "false_positive_rate": 0.0 if baseline_clean else 1.0,
        "detected_faults": detected,
        "fault_detection_recall": round(detected / max(1, len(cases)), 4),
        "failures": failures,
    }


def run_eval_benchmark(
    *,
    tracks: list[str] | None = None,
    persist_report: bool = True,
) -> dict[str, Any]:
    t0 = time.perf_counter()
    dataset = load_eval_dataset()
    selected = [t for t in (tracks or list(ALL_TRACK_NAMES)) if t in dataset["tracks"]]

    track_results: dict[str, Any] = {}
    with session_scope() as session:
        # Ensure float16 vectors are warm for hybrid retrieval eval
        sync_corpus_vectors(session, allow_cloud_embed=False)
        session.flush()

        for tname in selected:
            cases = dataset["tracks"][tname]
            if tname == "er_matching":
                track_results[tname] = _eval_track_er_matching(cases)
            elif tname == "hybrid_retrieval":
                track_results[tname] = _eval_track_hybrid_retrieval(session, cases)
            elif tname == "ontology_lineage":
                track_results[tname] = _eval_track_ontology_lineage(session, cases)
            elif tname == "research_qa":
                track_results[tname] = _eval_track_research_qa(session, cases)
            elif tname == "qa_fault_detection":
                track_results[tname] = _eval_track_qa_fault_detection(cases)

    primary_scores: list[float] = []
    if "er_matching" in track_results:
        primary_scores.append(track_results["er_matching"]["f1"])
    if "hybrid_retrieval" in track_results:
        primary_scores.append(track_results["hybrid_retrieval"]["mrr_at_5"])
    if "ontology_lineage" in track_results:
        primary_scores.append(track_results["ontology_lineage"]["pass_rate"])
    if "research_qa" in track_results:
        primary_scores.append(track_results["research_qa"]["citation_evidence_recall"])
    if "qa_fault_detection" in track_results:
        primary_scores.append(track_results["qa_fault_detection"]["fault_detection_recall"])

    composite = round(sum(primary_scores) / max(1, len(primary_scores)), 4)
    total_cases_run = sum(int(v.get("total_cases") or 0) for v in track_results.values())
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)

    report = {
        "dataset_id": dataset["dataset_id"],
        "dataset_version": dataset["version"],
        "evaluated_at": utcnow().isoformat(),
        "total_cases": total_cases_run,
        "composite_score": composite,
        "duration_ms": elapsed_ms,
        "tracks": track_results,
    }
    if persist_report and len(selected) == len(ALL_TRACK_NAMES):
        try:
            latest_eval_report_path().write_text(
                json.dumps(report, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
        except Exception:
            pass
    return report


def render_eval_markdown(report: dict[str, Any]) -> str:
    tr = report.get("tracks") or {}
    lines = [
        f"# Principia Eval Benchmark Scorecard (`{report.get('dataset_id')}`)",
        f"- **Composite Score**: **`{report.get('composite_score', 0) * 100:.1f}%`** across `{report.get('total_cases', 0)}` golden cases (`{report.get('duration_ms', 0)} ms`)",
        "",
        "| Track | Cases | Primary Metric | Secondary Metric | Failures |",
        "| :--- | ---: | :--- | :--- | ---: |",
    ]
    if "er_matching" in tr:
        m = tr["er_matching"]
        lines.append(
            f"| `er_matching` | {m['total_cases']} | F1 = **`{m['f1']:.3f}`** | P=`{m['precision']:.3f}`, R=`{m['recall']:.3f}`, HardNeg=`{m['hard_negative_rejection_rate']:.3f}` | {len(m['failures'])} |"
        )
    if "hybrid_retrieval" in tr:
        m = tr["hybrid_retrieval"]
        lines.append(
            f"| `hybrid_retrieval` | {m['total_cases']} | MRR@5 = **`{m['mrr_at_5']:.3f}`** | Recall@5=`{m['recall_at_5']:.3f}`, NDCG@5=`{m['ndcg_at_5']:.3f}`, p95=`{m['p95_latency_ms']}ms` | {len(m['failures'])} |"
        )
    if "ontology_lineage" in tr:
        m = tr["ontology_lineage"]
        lines.append(
            f"| `ontology_lineage` | {m['total_cases']} | Pass = **`{m['pass_rate']:.3f}`** | Ancestor Recall=`{m['ancestor_recall']:.3f}` | {len(m['failures'])} |"
        )
    if "research_qa" in tr:
        m = tr["research_qa"]
        lines.append(
            f"| `research_qa` | {m['total_cases']} | Cite Recall = **`{m['citation_evidence_recall']:.3f}`** | Concept Cov=`{m['mechanistic_concept_coverage']:.3f}`, AvgTok=`{m['avg_context_tokens']}` | {len(m['failures'])} |"
        )
    if "qa_fault_detection" in tr:
        m = tr["qa_fault_detection"]
        lines.append(
            f"| `qa_fault_detection` | {m['total_cases']} | Fault Recall = **`{m['fault_detection_recall']:.3f}`** | False Positive Rate=`{m['false_positive_rate']:.3f}` | {len(m['failures'])} |"
        )
    return "\n".join(lines)
