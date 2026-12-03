from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Query
from sqlalchemy import select

from ai_deep_research.api.schemas import serialize_artifact
from ai_deep_research.briefing import SUBTOPIC_CATALOG, classify_era_bucket, infer_published_at
from ai_deep_research.db import session_scope
from ai_deep_research.models import DeepReview, LineageEdge, TechArtifact

router = APIRouter(prefix="/api/pulse", tags=["pulse_dashboard"])

PILLAR_ORDER = [
    "P1_architecture_extensions",
    "P2_training_dynamics_and_rl",
    "P3_agentic_training_and_world_models",
    "P4_continual_and_meta_learning",
    "P5_rsi_and_open_endedness",
]


def _monday_of(dt: datetime) -> datetime:
    d = dt.astimezone(timezone.utc)
    monday = d - timedelta(days=d.weekday())
    return datetime(monday.year, monday.month, monday.day, tzinfo=timezone.utc)


@router.get("")
def get_research_pulse(
    granularity: str = Query(default="weekly"),  # weekly | era
):
    """
    Compute macro research direction shifts for the Primary Dashboard:
    - Streamgraph time-series across 5 Pillars
    - 12-Subtopic Velocity Heatmap & Momentum Slope
    - 5x5 Cross-Stream Convergence Matrix
    - Bilingual Direction Shift Digest
    """
    with session_scope() as session:
        from ai_deep_research.reviewer import AI_REVIEW_MODES

        reviewed_ids = set(
            session.scalars(
                select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
            ).all()
        )
        rows = session.scalars(select(TechArtifact).where(TechArtifact.is_filtered_out.is_(False))).all()
        edges = session.scalars(select(LineageEdge)).all()

        serialized = [serialize_artifact(a, has_review=(a.id in reviewed_ids)) for a in rows]
        papers_map = {it["canonical_key"]: it for it in serialized}

        # Resolve publication/activity datetime per paper
        dated_items: list[tuple[datetime, dict[str, Any]]] = []
        for a, it in zip(rows, serialized):
            dt = a.published_at or infer_published_at(a.arxiv_id) or a.discovered_at or datetime.now(timezone.utc)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            dated_items.append((dt, it))

        dated_items.sort(key=lambda pair: pair[0])

        # Build time buckets
        buckets: list[dict[str, Any]] = []
        if granularity == "era":
            from ai_deep_research.briefing import build_dynamic_era_catalog

            bucket_items: dict[int, list[dict[str, Any]]] = defaultdict(list)
            for dt, it in dated_items:
                e_idx, _, _, _ = classify_era_bucket(dt, it["arxiv_id"])
                bucket_items[e_idx].append(it)

            era_defs = build_dynamic_era_catalog(set(bucket_items.keys()))
            for era_meta in era_defs:
                idx = era_meta["index"]
                short_lbl = era_meta["short"]
                zh_lbl = era_meta["label"]
                en_lbl = era_meta["label_en"]
                b_list = bucket_items[idx]
                by_p = {pid: 0 for pid in PILLAR_ORDER}
                by_s = {s["id"]: 0 for s in SUBTOPIC_CATALOG}
                for it in b_list:
                    by_p[it["primary_pillar"]] = by_p.get(it["primary_pillar"], 0) + 1
                    by_s[it["subtopic_id"]] = by_s.get(it["subtopic_id"], 0) + 1
                buckets.append(
                    {
                        "key": f"era-{idx}",
                        "label": short_lbl,
                        "label_zh": zh_lbl,
                        "label_en": en_lbl,
                        "total": len(b_list),
                        "by_pillar": by_p,
                        "by_subtopic": by_s,
                        "paper_keys": [it["canonical_key"] for it in b_list],
                    }
                )
        else:
            # Weekly / Active Rolling 12-Slice Window:
            # Group by ISO week; if active papers span fewer than 12 consecutive calendar weeks
            # or span wider intervals before full radar backfill, select the 12 most recent active weekly windows
            # (padding leading consecutive calendar weeks if < 12 exist) so the 12-column chart is always truthful & populated.
            by_week_monday: dict[datetime, list[dict[str, Any]]] = defaultdict(list)
            for dt, it in dated_items:
                by_week_monday[_monday_of(dt)].append(it)

            distinct_weeks = sorted(by_week_monday.keys())
            if len(distinct_weeks) >= 12:
                chosen_weeks = distinct_weeks[-12:]
            elif distinct_weeks:
                latest_w = distinct_weeks[-1]
                # Pad missing recent weeks cleanly while preserving active weeks
                candidate_set = set(distinct_weeks)
                cursor = latest_w
                while len(candidate_set) < 12:
                    cursor = cursor - timedelta(days=7)
                    candidate_set.add(cursor)
                chosen_weeks = sorted(candidate_set)[-12:]
            else:
                now_w = _monday_of(datetime.now(timezone.utc))
                chosen_weeks = [now_w - timedelta(days=7 * i) for i in range(11, -1, -1)]

            for wk in chosen_weeks:
                b_list = by_week_monday.get(wk, [])
                iso_y, iso_w, _ = wk.isocalendar()
                short_lbl = f"{wk.month:02d}/{wk.day:02d}"
                by_p = {pid: 0 for pid in PILLAR_ORDER}
                by_s = {s["id"]: 0 for s in SUBTOPIC_CATALOG}
                for it in b_list:
                    by_p[it["primary_pillar"]] = by_p.get(it["primary_pillar"], 0) + 1
                    by_s[it["subtopic_id"]] = by_s.get(it["subtopic_id"], 0) + 1
                buckets.append(
                    {
                        "key": f"{iso_y}-W{iso_w:02d}",
                        "label": short_lbl,
                        "label_zh": f"{iso_y}年第{iso_w}周 ({short_lbl})",
                        "label_en": f"{iso_y}-W{iso_w:02d} ({short_lbl})",
                        "total": len(b_list),
                        "by_pillar": by_p,
                        "by_subtopic": by_s,
                        "paper_keys": [it["canonical_key"] for it in b_list],
                    }
                )

        # 2. Compute 12-Subtopic Velocity & Momentum Slope
        half = max(1, len(buckets) // 2)
        subtopic_rows: list[dict[str, Any]] = []
        for s in SUBTOPIC_CATALOG:
            sid = s["id"]
            counts = [b["by_subtopic"].get(sid, 0) for b in buckets]
            prev_sum = sum(counts[:half])
            recent_sum = sum(counts[half:])
            total_all = sum(1 for it in serialized if it["subtopic_id"] == sid)
            code_cnt = sum(1 for it in serialized if it["subtopic_id"] == sid and it["github_repo"])

            if recent_sum > prev_sum and recent_sum >= 2:
                delta_pct = round(((recent_sum - prev_sum) / max(1, prev_sum)) * 100)
                trend = "surging" if delta_pct >= 60 else "rising"
            elif recent_sum == prev_sum and recent_sum > 0:
                delta_pct = 0
                trend = "steady"
            elif recent_sum < prev_sum:
                delta_pct = -round(((prev_sum - recent_sum) / max(1, prev_sum)) * 100)
                trend = "cooling"
            else:
                delta_pct = 0
                trend = "steady"

            matched_keys = [
                it["canonical_key"] for it in reversed(serialized) if it["subtopic_id"] == sid
            ]
            # Sort newest first
            matched_keys.sort(
                key=lambda k: papers_map[k].get("published_at") or "",
                reverse=True,
            )

            subtopic_rows.append(
                {
                    "subtopic_id": sid,
                    "pillar": s["pillar"],
                    "label_zh": s["zh"],
                    "label_en": s["en"],
                    "counts": counts,
                    "recent_count": recent_sum,
                    "prev_count": prev_sum,
                    "total_count": total_all,
                    "delta_pct": delta_pct,
                    "trend": trend,
                    "code_ratio": round(code_cnt / max(1, total_all), 2),
                    "paper_keys": matched_keys[:12],
                }
            )

        trend_rank = {"surging": 0, "rising": 1, "steady": 2, "cooling": 3}
        subtopic_rows.sort(
            key=lambda r: (trend_rank.get(r["trend"], 9), -r["recent_count"], -r["total_count"])
        )

        # 3. Compute 5x5 Cross-Stream Convergence Matrix (co-occurring secondary pillars + cross-stream lineage edges)
        pair_papers: dict[tuple[str, str], set[str]] = defaultdict(set)
        for it in serialized:
            p1 = it["primary_pillar"]
            pair_papers[(p1, p1)].add(it["canonical_key"])
            for p2 in it["secondary_pillars"]:
                if p2 in PILLAR_ORDER and p2 != p1:
                    pair_papers[(p1, p2)].add(it["canonical_key"])
                    pair_papers[(p2, p1)].add(it["canonical_key"])

        for e in edges:
            src = papers_map.get(e.from_key)
            dst = papers_map.get(e.to_key)
            if src and dst and src["primary_pillar"] != dst["primary_pillar"]:
                pa, pb = src["primary_pillar"], dst["primary_pillar"]
                pair_papers[(pa, pb)].add(dst["canonical_key"])
                pair_papers[(pb, pa)].add(dst["canonical_key"])

        convergence_cells: list[dict[str, Any]] = []
        top_bridge: tuple[str, str, int] = (PILLAR_ORDER[0], PILLAR_ORDER[3], 0)
        for r_idx, rp in enumerate(PILLAR_ORDER):
            for c_idx, cp in enumerate(PILLAR_ORDER):
                pkeys = sorted(
                    pair_papers.get((rp, cp), set()),
                    key=lambda k: papers_map[k].get("published_at") or "",
                    reverse=True,
                )
                cnt = len(pkeys)
                if r_idx < c_idx and cnt > top_bridge[2]:
                    top_bridge = (rp, cp, cnt)
                convergence_cells.append(
                    {
                        "row_pillar": rp,
                        "col_pillar": cp,
                        "is_diagonal": rp == cp,
                        "count": cnt,
                        "paper_keys": pkeys[:15],
                    }
                )

        # 4. Synthesize Bilingual Direction Shift Digest
        top_rising = subtopic_rows[:3]
        rising_zh = "、".join(f"「{r['label_zh']}」" for r in top_rising)
        rising_en = ", ".join(r["label_en"] for r in top_rising)
        newest_keys = [
            it["canonical_key"]
            for _, it in reversed(dated_items[-6:])
        ]

        from ai_deep_research.graph_evolution import get_graph_evolution_status

        evolution_status = get_graph_evolution_status(session)
        latest_evo = evolution_status.get("latest_log")

        digest = {
            "zh": {
                "headline": (
                    latest_evo["headline_zh"]
                    if latest_evo and latest_evo.get("synthesis_mode") == "llm" and latest_evo.get("headline_zh")
                    else f"近期研究重心加速向{rising_zh}聚集"
                ),
                "summary": (
                    latest_evo["summary_zh"]
                    if latest_evo and latest_evo.get("synthesis_mode") == "llm" and latest_evo.get("summary_zh")
                    else (
                        f"当前文献库共追踪 {len(serialized)} 篇底层研究。"
                        f"在最近观察周期内，{top_rising[0]['label_zh']}与{top_rising[1]['label_zh']}呈现最高活跃度，"
                        f"同时跨脉络交叉信号集中出现在高频共现区域（点击任意潮汐流带或矩阵热力格可在右侧检视对应代表文献）。"
                    )
                ),
            },
            "en": {
                "headline": (
                    latest_evo["headline_en"]
                    if latest_evo and latest_evo.get("synthesis_mode") == "llm" and latest_evo.get("headline_en")
                    else f"Research Momentum Concentrating Around {rising_en}"
                ),
                "summary": (
                    latest_evo["summary_en"]
                    if latest_evo and latest_evo.get("synthesis_mode") == "llm" and latest_evo.get("summary_en")
                    else (
                        f"Across {len(serialized)} tracked fundamental works, recent windows show the strongest momentum in "
                        f"{top_rising[0]['label_en']} and {top_rising[1]['label_en']}, accompanied by intensifying cross-stream bridges. "
                        f"Select any stream ribbon or matrix cell to inspect the underlying papers in the right drawer."
                    )
                ),
            },
            "highlight_keys": newest_keys,
            "top_bridge": {"pillar_a": top_bridge[0], "pillar_b": top_bridge[1], "count": top_bridge[2]},
        }

        return {
            "granularity": granularity,
            "pillars": PILLAR_ORDER,
            "buckets": buckets,
            "subtopic_momentum": subtopic_rows,
            "convergence_matrix": convergence_cells,
            "digest": digest,
            "evolution": evolution_status,
            "papers_map": papers_map,
            "total_tracked": len(serialized),
        }

