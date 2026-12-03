from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Query
from sqlalchemy import select

from ai_deep_research.api.schemas import _loads, serialize_artifact
from ai_deep_research.briefing import (
    SUBTOPIC_CATALOG,
    build_dynamic_era_catalog,
    classify_era_bucket,
    infer_published_at,
    resolve_subtopic_entry,
)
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
    Compute macro research direction shifts for the Primary Dashboard across 3k–50k+ papers:
    - Streamgraph time-series across 5 Pillars
    - 12-Subtopic Velocity Heatmap & Momentum Slope
    - 5x5 Cross-Stream Convergence Matrix
    - Bilingual Direction Shift Digest
    Only serializes representative papers referenced by slices (`<= 280` works) instead of the entire corpus!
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

        now_utc = datetime.now(timezone.utc)
        max_future_dt = now_utc + timedelta(days=7)

        raw_by_key: dict[str, TechArtifact] = {}
        lite_items: list[dict[str, Any]] = []
        dated_items: list[tuple[datetime, dict[str, Any]]] = []

        for a in rows:
            raw_by_key[a.canonical_key] = a
            dt = infer_published_at(a.arxiv_id, fallback=a.published_at) or a.discovered_at or now_utc
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            if dt > max_future_dt:
                disc = a.discovered_at
                if disc is not None:
                    disc_u = disc if disc.tzinfo else disc.replace(tzinfo=timezone.utc)
                    dt = disc_u if disc_u <= max_future_dt else now_utc
                else:
                    dt = now_utc

            sub_entry = resolve_subtopic_entry(a.title, a.summary_text, a.primary_pillar, a.subtopic or "")
            sec_pillars = _loads(a.secondary_pillars_json, [])
            has_rev = a.id in reviewed_ids
            entry = {
                "canonical_key": a.canonical_key,
                "primary_pillar": a.primary_pillar,
                "secondary_pillars": sec_pillars if isinstance(sec_pillars, list) else [],
                "subtopic_id": sub_entry["id"],
                "arxiv_id": a.arxiv_id,
                "github_repo": a.github_repo,
                "has_review": has_rev,
                "is_seed_lineage": bool(a.is_seed_lineage),
                "total_score": float(a.total_score or 0.0),
                "dt": dt,
            }
            lite_items.append(entry)
            dated_items.append((dt, entry))

        dated_items.sort(key=lambda pair: pair[0])
        lite_by_key = {it["canonical_key"]: it for it in lite_items}

        def _rank_slice_keys(items_or_keys: list[Any], cap: int) -> list[str]:
            objs = [
                (lite_by_key[x] if isinstance(x, str) else x)
                for x in items_or_keys
                if (not isinstance(x, str)) or x in lite_by_key
            ]
            objs.sort(
                key=lambda it: (
                    1 if it["has_review"] else 0,
                    it["dt"],
                    it["total_score"],
                ),
                reverse=True,
            )
            return [it["canonical_key"] for it in objs[:cap]]

        referenced_keys: set[str] = set()

        # Build time buckets
        buckets: list[dict[str, Any]] = []
        if granularity == "era":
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
                top_b_keys = _rank_slice_keys(b_list, 18)
                referenced_keys.update(top_b_keys)
                buckets.append(
                    {
                        "key": f"era-{idx}",
                        "label": short_lbl,
                        "label_zh": zh_lbl,
                        "label_en": en_lbl,
                        "total": len(b_list),
                        "by_pillar": by_p,
                        "by_subtopic": by_s,
                        "paper_keys": top_b_keys,
                    }
                )
        else:
            by_week_monday: dict[datetime, list[dict[str, Any]]] = defaultdict(list)
            for dt, it in dated_items:
                by_week_monday[_monday_of(dt)].append(it)

            distinct_weeks = sorted(by_week_monday.keys())
            if len(distinct_weeks) >= 12:
                chosen_weeks = distinct_weeks[-12:]
            elif distinct_weeks:
                latest_w = distinct_weeks[-1]
                candidate_set = set(distinct_weeks)
                cursor = latest_w
                while len(candidate_set) < 12:
                    cursor = cursor - timedelta(days=7)
                    candidate_set.add(cursor)
                chosen_weeks = sorted(candidate_set)[-12:]
            else:
                now_w = _monday_of(now_utc)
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
                top_b_keys = _rank_slice_keys(b_list, 18)
                referenced_keys.update(top_b_keys)
                buckets.append(
                    {
                        "key": f"{iso_y}-W{iso_w:02d}",
                        "label": short_lbl,
                        "label_zh": f"{iso_y}年第{iso_w}周 ({short_lbl})",
                        "label_en": f"{iso_y}-W{iso_w:02d} ({short_lbl})",
                        "total": len(b_list),
                        "by_pillar": by_p,
                        "by_subtopic": by_s,
                        "paper_keys": top_b_keys,
                    }
                )

        # 2. Compute 12-Subtopic Velocity & Momentum Slope
        by_subtopic_all: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for it in lite_items:
            by_subtopic_all[it["subtopic_id"]].append(it)

        half = max(1, len(buckets) // 2)
        subtopic_rows: list[dict[str, Any]] = []
        for s in SUBTOPIC_CATALOG:
            sid = s["id"]
            counts = [b["by_subtopic"].get(sid, 0) for b in buckets]
            prev_sum = sum(counts[:half])
            recent_sum = sum(counts[half:])
            sub_all = by_subtopic_all.get(sid, [])
            total_all = len(sub_all)
            code_cnt = sum(1 for it in sub_all if it["github_repo"])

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

            top_sub_keys = _rank_slice_keys(sub_all, 15)
            referenced_keys.update(top_sub_keys)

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
                    "paper_keys": top_sub_keys,
                }
            )

        trend_rank = {"surging": 0, "rising": 1, "steady": 2, "cooling": 3}
        subtopic_rows.sort(
            key=lambda r: (trend_rank.get(r["trend"], 9), -r["recent_count"], -r["total_count"])
        )

        # 3. Compute 5x5 Cross-Stream Convergence Matrix
        pair_papers: dict[tuple[str, str], set[str]] = defaultdict(set)
        for it in lite_items:
            p1 = it["primary_pillar"]
            pair_papers[(p1, p1)].add(it["canonical_key"])
            for p2 in it["secondary_pillars"]:
                if p2 in PILLAR_ORDER and p2 != p1:
                    pair_papers[(p1, p2)].add(it["canonical_key"])
                    pair_papers[(p2, p1)].add(it["canonical_key"])

        for e in edges:
            src = lite_by_key.get(e.from_key)
            dst = lite_by_key.get(e.to_key)
            if src and dst and src["primary_pillar"] != dst["primary_pillar"]:
                pa, pb = src["primary_pillar"], dst["primary_pillar"]
                pair_papers[(pa, pb)].add(dst["canonical_key"])
                pair_papers[(pb, pa)].add(dst["canonical_key"])

        convergence_cells: list[dict[str, Any]] = []
        top_bridge: tuple[str, str, int] = (PILLAR_ORDER[0], PILLAR_ORDER[3], 0)
        for r_idx, rp in enumerate(PILLAR_ORDER):
            for c_idx, cp in enumerate(PILLAR_ORDER):
                pset = pair_papers.get((rp, cp), set())
                cnt = len(pset)
                if r_idx < c_idx and cnt > top_bridge[2]:
                    top_bridge = (rp, cp, cnt)
                top_cell_keys = _rank_slice_keys(list(pset), 15)
                referenced_keys.update(top_cell_keys)
                convergence_cells.append(
                    {
                        "row_pillar": rp,
                        "col_pillar": cp,
                        "is_diagonal": rp == cp,
                        "count": cnt,
                        "paper_keys": top_cell_keys,
                    }
                )

        # 4. Synthesize Bilingual Direction Shift Digest
        top_rising = subtopic_rows[:3]
        rising_zh = "、".join(f"「{r['label_zh']}」" for r in top_rising)
        rising_en = ", ".join(r["label_en"] for r in top_rising)
        newest_keys = [it["canonical_key"] for _, it in reversed(dated_items[-8:])]
        referenced_keys.update(newest_keys)

        papers_map = {
            k: serialize_artifact(raw_by_key[k], has_review=(raw_by_key[k].id in reviewed_ids))
            for k in referenced_keys
            if k in raw_by_key
        }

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
                        f"当前文献库共追踪 {len(lite_items)} 篇底层研究。"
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
                        f"Across {len(lite_items)} tracked fundamental works, recent windows show the strongest momentum in "
                        f"{top_rising[0]['label_en']} and {top_rising[1]['label_en']}, accompanied by intensifying cross-stream bridges. "
                        f"Select any stream ribbon or matrix cell to inspect the underlying papers in the right drawer."
                    )
                ),
            },
            "highlight_keys": newest_keys[:6],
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
            "total_tracked": len(lite_items),
        }

