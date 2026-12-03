from __future__ import annotations

import json
import logging
import os
import re
import shutil
import signal
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from ai_deep_research.config import Settings, settings
from ai_deep_research.db import init_db, session_scope
from ai_deep_research.llm import llm_client
from ai_deep_research.models import (
    DeepReview,
    PipelineJob,
    ResearchNote,
    TechArtifact,
    WorkbenchSetting,
)
from ai_deep_research.ota import create_sqlite_hot_backup
from ai_deep_research.reviewer import AI_REVIEW_MODES, run_deep_dive
from ai_deep_research.data_engine.fts import invalidate_corpus_caches
from ai_deep_research.data_engine.lakehouse import (
    compact_eprint_cache_strip_figures,
    refresh_silver_parquet,
)
from ai_deep_research.data_engine.vector_store import sync_corpus_vectors

logger = logging.getLogger(__name__)

# In-process counter for synchronous SSE deep-dives or pipeline runs inside API process
_IN_FLIGHT_SYNC_OPS = 0


def mark_sync_op_start() -> None:
    global _IN_FLIGHT_SYNC_OPS
    _IN_FLIGHT_SYNC_OPS += 1


def mark_sync_op_end() -> None:
    global _IN_FLIGHT_SYNC_OPS
    _IN_FLIGHT_SYNC_OPS = max(0, _IN_FLIGHT_SYNC_OPS - 1)


def is_system_busy(session: Session) -> dict[str, Any]:
    """
    Graceful Drain Check used by OTA self-updater & `ota_watcher.sh`:
    Returns `busy=True` if any background worker job is currently `running` (within last 15 min)
    or if an interactive SSE harvest / `.tex` deep-read is executing in-process.
    """
    cutoff = datetime.now(timezone.utc) - timedelta(minutes=15)
    running_jobs = session.scalars(
        select(PipelineJob).where(
            PipelineJob.status == "running",
            PipelineJob.started_at >= cutoff,
        )
    ).all()
    busy = bool(running_jobs) or (_IN_FLIGHT_SYNC_OPS > 0)
    return {
        "busy": busy,
        "in_flight_sync_ops": _IN_FLIGHT_SYNC_OPS,
        "running_worker_jobs": [
            {"id": j.id, "job_type": j.job_type, "worker_pid": j.worker_pid}
            for j in running_jobs
        ],
    }


def enqueue_pipeline_job(
    session: Session,
    job_type: str,
    payload: dict[str, Any] | None = None,
    *,
    priority: int = 50,
    deduplicate_queued: bool = True,
) -> PipelineJob:
    if deduplicate_queued:
        existing = session.scalar(
            select(PipelineJob).where(
                PipelineJob.job_type == job_type,
                PipelineJob.status.in_(("queued", "running")),
            )
        )
        if existing is not None:
            return existing

    job = PipelineJob(
        job_type=job_type,
        status="queued",
        priority=priority,
        payload_json=json.dumps(payload or {}, ensure_ascii=False),
    )
    session.add(job)
    session.flush()
    return job


def serialize_job(j: PipelineJob) -> dict[str, Any]:
    try:
        res = json.loads(j.result_json or "{}")
    except Exception:
        res = {}
    return {
        "id": j.id,
        "job_type": j.job_type,
        "status": j.status,
        "priority": j.priority,
        "attempts": j.attempts,
        "worker_pid": j.worker_pid,
        "result": res,
        "error_message": j.error_message,
        "created_at": j.created_at.isoformat() if j.created_at else None,
        "started_at": j.started_at.isoformat() if j.started_at else None,
        "finished_at": j.finished_at.isoformat() if j.finished_at else None,
    }


# ---------------------------------------------------------------------------
# Background Asynchronous AI Triage & Structured Highlight Distiller (P0.3)
# ---------------------------------------------------------------------------

def _get_today_distill_usage(session: Session) -> tuple[str, int]:
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    row = session.scalar(
        select(WorkbenchSetting).where(WorkbenchSetting.key == "llm_distill_daily_usage")
    )
    if row and row.value_json:
        try:
            d = json.loads(row.value_json)
            if d.get("date") == today:
                return today, int(d.get("count") or 0)
        except Exception:
            pass
    return today, 0


def _record_today_distill_usage(session: Session, date_str: str, new_total: int) -> None:
    row = session.scalar(
        select(WorkbenchSetting).where(WorkbenchSetting.key == "llm_distill_daily_usage")
    )
    payload = json.dumps({"date": date_str, "count": new_total})
    if row is None:
        session.add(WorkbenchSetting(key="llm_distill_daily_usage", value_json=payload))
    else:
        row.value_json = payload


def run_async_llm_distillation_batch(
    session: Session,
    *,
    batch_limit: int = 12,
) -> dict[str, Any]:
    """
    Background AI Auto-Researcher Distillation Pass:
    Uses `gemini-2.5-flash` (when credentials are configured) to replace heuristic template
    summaries on newly harvested papers with genuine AI-distilled `title_zh`, `headline_en`,
    `tldr_zh`, `tldr_en`, and 4-part structured `highlights`, respecting daily token budgets!
    """
    live_cfg = Settings()
    if not llm_client.is_vertex_ready:
        return {"status": "skipped_no_ai_key", "distilled": 0}

    today, used = _get_today_distill_usage(session)
    remaining_budget = max(0, live_cfg.daily_llm_distill_budget - used)
    if remaining_budget == 0:
        return {"status": "daily_budget_reached", "distilled": 0, "used_today": used}

    candidates = session.scalars(
        select(TechArtifact)
        .where(
            TechArtifact.artifact_type == "paper",
            TechArtifact.is_filtered_out.is_(False),
            TechArtifact.is_seed_lineage.is_(False),
        )
        .order_by(desc(TechArtifact.total_score), desc(TechArtifact.published_at))
        .limit(80)
    ).all()

    todo: list[TechArtifact] = []
    for art in candidates:
        if len(todo) >= min(batch_limit, remaining_budget):
            break
        try:
            enr = json.loads(art.enrichment_json or "{}")
        except Exception:
            enr = {}
        if not enr.get("llm_distilled") and len((art.summary_text or "").strip()) >= 80:
            todo.append(art)

    if not todo:
        return {"status": "all_caught_up", "distilled": 0, "used_today": used}

    from ai_deep_research.telemetry import finish_live_op, start_live_op, update_live_op

    distill_op = start_live_op(
        "llm_distill",
        title_zh=f"Gemini 异步双语深度提炼 ({len(todo)} 篇)",
        title_en=f"Gemini Async Bilingual Distillation ({len(todo)} papers)",
        total=len(todo),
    )

    distilled_count = 0
    for idx, art in enumerate(todo, start=1):
        update_live_op(
            distill_op,
            current=idx - 1,
            total=len(todo),
            current_item=f"{art.canonical_key} · {art.short_moniker or art.title[:36]}",
            force_flush=True,
        )
        prompt = (
            "You are a principal AI research scientist. Distill the following paper into strict JSON with ZERO Chinglish mixing:\n"
            f"Title: {art.title}\n"
            f"Moniker: {art.short_moniker}\n"
            f"Abstract: {art.summary_text[:2000]}\n\n"
            "Return ONLY valid JSON with exact schema:\n"
            "{\n"
            '  "title_zh": "<Moniker> · <12-20字精炼中文核心机制概括>",\n'
            '  "headline_en": "<Moniker> · <6-10 word crisp English conceptual mechanism headline>",\n'
            '  "tldr_zh": "<纯粹地道的中文一句话核心贡献总结，不含整句英文粘贴>",\n'
            '  "tldr_en": "<Crisp 1-sentence English core takeaway>",\n'
            '  "zh": {"executive_summary": "...", "bottleneck": "...", "mechanism_delta": "...", "empirical_verdict": "..."},\n'
            '  "en": {"executive_summary": "...", "bottleneck": "...", "mechanism_delta": "...", "empirical_verdict": "..."}\n'
            "}"
        )
        raw = llm_client.generate(prompt, role="triage")
        if not raw:
            break
        m = re.search(r"\{.*\}", raw, re.DOTALL)
        if not m:
            continue
        try:
            parsed = json.loads(m.group(0))
            if parsed.get("title_zh"):
                art.title_zh = str(parsed["title_zh"])[:500]
            if parsed.get("headline_en"):
                art.headline_en = str(parsed["headline_en"])[:500]
            if parsed.get("tldr_zh"):
                art.tldr_zh = str(parsed["tldr_zh"])
            if parsed.get("tldr_en"):
                art.tldr_en = str(parsed["tldr_en"])
            if isinstance(parsed.get("zh"), dict) and isinstance(parsed.get("en"), dict):
                art.highlights_json = json.dumps(
                    {"zh": parsed["zh"], "en": parsed["en"]},
                    ensure_ascii=False,
                )
            enr = json.loads(art.enrichment_json or "{}")
            enr["llm_distilled"] = True
            art.enrichment_json = json.dumps(enr, ensure_ascii=False)
            distilled_count += 1
        except Exception:
            continue

    finish_live_op(
        distill_op,
        summary_zh=f"AI 蒸馏完成：+{distilled_count} 篇双语提炼",
        summary_en=f"AI distillation complete: +{distilled_count} papers",
    )

    if distilled_count > 0:
        _record_today_distill_usage(session, today, used + distilled_count)
        session.flush()
        invalidate_corpus_caches()

    # Optional overnight auto-compilation of full `.tex` Deep-Read monographs for top-K unread papers
    deep_compiled = 0
    if live_cfg.auto_deep_read_top_k > 0 and llm_client.is_vertex_ready:
        reviewed_ids = set(
            session.scalars(
                select(DeepReview.artifact_id).where(DeepReview.review_mode.in_(AI_REVIEW_MODES))
            ).all()
        )
        top_unread = [
            a for a in candidates if a.arxiv_id and a.id not in reviewed_ids
        ][: live_cfg.auto_deep_read_top_k]
        for target_art in top_unread:
            try:
                run_deep_dive(session, target_art.canonical_key)
                deep_compiled += 1
            except Exception as exc:
                logger.warning("Auto deep-read failed for %s: %s", target_art.canonical_key, exc)

    return {
        "status": "ok",
        "distilled": distilled_count,
        "auto_deep_reads_compiled": deep_compiled,
        "used_today": used + distilled_count,
    }


# ---------------------------------------------------------------------------
# Off-Host Vault & Compressed Snapshot Sync (iCloud Drive / External Volume)
# ---------------------------------------------------------------------------

def export_vault_and_offhost_backup(session: Session, target_dir: Path | None = None) -> dict[str, Any]:
    """
    Export researcher's personal knowledge assets (`ResearchNote`s, Bookmarks, AI Monographs)
    plus an atomic SQLite snapshot to `PRINCIPIA_BACKUP_SYNC_DIR` (or `vault/backup_bundle/`).
    """
    live_cfg = Settings()
    sync_root = (
        target_dir
        or (Path(live_cfg.principia_backup_sync_dir).expanduser() if live_cfg.principia_backup_sync_dir.strip() else None)
        or (settings.vault_dir / "snapshots")
    )
    sync_root.mkdir(parents=True, exist_ok=True)

    notes = session.scalars(select(ResearchNote).order_by(desc(ResearchNote.updated_at))).all()
    bookmarks = session.scalars(
        select(TechArtifact).where(TechArtifact.is_bookmarked.is_(True))
    ).all()

    notes_dir = sync_root / "notes"
    notes_dir.mkdir(parents=True, exist_ok=True)
    for n in notes:
        slug = re.sub(r"[^A-Za-z0-9\u4e00-\u9fff_-]+", "_", (n.title or f"note_{n.id}"))[:48]
        md = (
            f"---\nid: {n.id}\ncanonical_key: {n.canonical_key or ''}\nsection: {n.section_key}\n"
            f"pinned: {n.is_pinned}\nupdated_at: {n.updated_at.isoformat() if n.updated_at else ''}\n---\n\n"
            f"# {n.title or 'Research Note'}\n\n"
            + (f"> {n.anchor_quote}\n\n" if n.anchor_quote else "")
            + f"{n.content_md}\n"
        )
        (notes_dir / f"{n.id:04d}_{slug}.md").write_text(md, encoding="utf-8")

    manifest = {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "notes_count": len(notes),
        "bookmarks": [
            {"canonical_key": b.canonical_key, "title": b.title, "title_zh": b.title_zh}
            for b in bookmarks
        ],
    }
    (sync_root / "personal_assets_manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    db_file = settings.data_dir / "research.db"
    snap = create_sqlite_hot_backup(db_file, sync_root / "db_snapshots", "vault", keep_last=5)
    compact = compact_eprint_cache_strip_figures()

    return {
        "sync_dir": str(sync_root),
        "notes_exported": len(notes),
        "bookmarks_exported": len(bookmarks),
        "db_snapshot": snap.name if snap else None,
        "eprint_compaction": compact,
    }


# ---------------------------------------------------------------------------
# Worker Job Execution Engine (`python -m ai_deep_research.worker`)
# ---------------------------------------------------------------------------

def execute_single_queued_job(database_url: str | None = None) -> dict[str, Any] | None:
    """Claim and execute the highest-priority `queued` job from `pipeline_jobs`."""
    from ai_deep_research.enrichers.pipeline import run_multi_dimensional_enrichment
    from ai_deep_research.ingestors.radar import run_radar_ingestion
    from ai_deep_research.pipeline_config import apply_preset_to_config, load_pipeline_config
    from ai_deep_research.telemetry import append_live_event, finish_live_op, start_live_op, update_live_op

    with session_scope(database_url) as session:
        job = session.scalar(
            select(PipelineJob)
            .where(PipelineJob.status == "queued")
            .order_by(desc(PipelineJob.priority), PipelineJob.id.asc())
            .limit(1)
        )
        if job is None:
            return None
        job.status = "running"
        job.started_at = datetime.now(timezone.utc)
        job.attempts = (job.attempts or 0) + 1
        job.worker_pid = os.getpid()
        job_id = job.id
        job_type = job.job_type
        payload = json.loads(job.payload_json or "{}")
        session.flush()

    append_live_event(
        stage=job_type,
        message_zh=f"Worker 认领任务 #{job_id} ({job_type})",
        message_en=f"Worker claimed job #{job_id} ({job_type})",
    )

    try:
        with session_scope(database_url) as session:
            result: dict[str, Any] = {}
            if job_type == "harvest":
                cfg = load_pipeline_config(session)
                if payload.get("scale_profile"):
                    cfg = apply_preset_to_config(cfg, str(payload["scale_profile"]))
                src_filter = set(payload["source_ids"]) if payload.get("source_ids") else None
                result = run_radar_ingestion(session, source_ids_filter=src_filter, pipeline_cfg=cfg)
                # Chain enrichment, async AI distillation & dynamic graph evolution automatically
                enqueue_pipeline_job(session, "enrich", {"limit": 60}, priority=40)
                if llm_client.is_vertex_ready:
                    enqueue_pipeline_job(session, "llm_distill", {"limit": 15}, priority=35)
                enqueue_pipeline_job(session, "graph_evolve", {"trigger": "weekly_harvest"}, priority=30)
            elif job_type == "enrich":
                result = run_multi_dimensional_enrichment(
                    session, limit=int(payload.get("limit") or 60)
                )
                refresh_silver_parquet(session)
                sync_corpus_vectors(session)
                invalidate_corpus_caches()
            elif job_type == "llm_distill":
                result = run_async_llm_distillation_batch(
                    session, batch_limit=int(payload.get("limit") or 12)
                )
                refresh_silver_parquet(session)
                sync_corpus_vectors(session, allow_cloud_embed=True)
                enqueue_pipeline_job(session, "graph_evolve", {"trigger": "llm_distill"}, priority=30)
            elif job_type == "deep_read":
                target_key = str(payload.get("canonical_key") or payload.get("target") or "")
                dr_op = start_live_op(
                    "deep_read",
                    title_zh=f"LaTeX 源码深度精读 ({target_key})",
                    title_en=f"LaTeX Source Deep Read ({target_key})",
                    total=4,
                )
                step_idx = 0

                def _dr_cb(step: str, msg: str) -> None:
                    nonlocal step_idx
                    step_idx = min(4, step_idx + 1)
                    update_live_op(
                        dr_op,
                        phase_zh=f"[{step}] {msg}",
                        phase_en=f"[{step}] {msg}",
                        current=step_idx,
                        total=4,
                        current_item=target_key,
                        force_flush=True,
                    )

                try:
                    _art, rev = run_deep_dive(session, target_key, progress_cb=_dr_cb)
                    finish_live_op(
                        dr_op,
                        summary_zh=f"《{target_key}》深度精读手稿已生成",
                        summary_en=f"Deep Read monograph ready for {target_key}",
                    )
                except Exception as dr_exc:
                    finish_live_op(dr_op, status="failed", summary_zh=str(dr_exc)[:140], summary_en=str(dr_exc)[:140])
                    raise
                result = {"canonical_key": target_key, "review_id": rev.id}
                invalidate_corpus_caches()
            elif job_type == "graph_evolve":
                from ai_deep_research.graph_evolution import run_weekly_graph_evolution

                ge_op = start_live_op(
                    "graph_evolve",
                    title_zh="知识图谱与方法论本体增量演化",
                    title_en="Knowledge Graph & Ontology Incremental Evolution",
                )
                try:
                    result = run_weekly_graph_evolution(
                        session, trigger_source=str(payload.get("trigger") or "worker")
                    )
                    finish_live_op(
                        ge_op,
                        summary_zh=result.get("summary_zh") or "图谱演化完成",
                        summary_en=result.get("summary_en") or "Graph evolution complete",
                    )
                except Exception as ge_exc:
                    finish_live_op(ge_op, status="failed", summary_zh=str(ge_exc)[:140], summary_en=str(ge_exc)[:140])
                    raise
            elif job_type == "backup":
                result = export_vault_and_offhost_backup(session)
            else:
                raise ValueError(f"Unknown job_type '{job_type}'")

            j_done = session.get(PipelineJob, job_id)
            if j_done:
                j_done.status = "completed"
                j_done.result_json = json.dumps(result, ensure_ascii=False)
                j_done.finished_at = datetime.now(timezone.utc)
            append_live_event(
                stage=job_type,
                level="success",
                message_zh=f"任务 #{job_id} ({job_type}) 执行完成",
                message_en=f"Job #{job_id} ({job_type}) completed",
            )
            return {"job_id": job_id, "job_type": job_type, "status": "completed", "result": result}

    except Exception as exc:
        logger.exception("Worker job #%d (%s) failed: %s", job_id, job_type, exc)
        with session_scope(database_url) as session:
            j_fail = session.get(PipelineJob, job_id)
            if j_fail:
                j_fail.status = "failed"
                j_fail.error_message = str(exc)[:500]
                j_fail.finished_at = datetime.now(timezone.utc)
        return {"job_id": job_id, "job_type": job_type, "status": "failed", "error": str(exc)}


def run_worker_daemon_forever(poll_interval_sec: float = 3.0) -> None:
    """
    Standalone long-running Mac mini compute worker (`ai.principia.worker`).
    Handles graceful SIGTERM shutdown (finishes current job before exiting!).
    """
    init_db()
    stop_flag = False

    def _on_sig(_signum: int, _frame: Any) -> None:
        nonlocal stop_flag
        logger.info("Principia Worker received shutdown signal; draining current job cleanly...")
        stop_flag = True

    signal.signal(signal.SIGTERM, _on_sig)
    signal.signal(signal.SIGINT, _on_sig)

    logger.info("Principia Async Compute Worker started (PID=%d)", os.getpid())
    while not stop_flag:
        outcome = execute_single_queued_job()
        if outcome is None:
            time.sleep(poll_interval_sec)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    run_worker_daemon_forever()
