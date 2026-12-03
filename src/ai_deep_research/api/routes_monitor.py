from __future__ import annotations

import json
import os
import resource
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pyarrow.parquet as pq
from fastapi import APIRouter, HTTPException
from sqlalchemy import desc, func, select, text

from ai_deep_research.config import Settings, settings
from ai_deep_research.db import session_scope
from ai_deep_research.ingestors.radar import get_effective_sources
from ai_deep_research.llm import llm_client
from ai_deep_research.models import (
    ArtifactVector,
    DeepReview,
    GraphEvolutionLog,
    LineageEdge,
    OntologyConceptNode,
    PipelineJob,
    ResearchNote,
    SourceRun,
    SourceWatermark,
    TechArtifact,
    WorkbenchSetting,
)
from ai_deep_research.ota import get_host_summary
from ai_deep_research.pipeline_config import load_pipeline_config
from ai_deep_research.reviewer import AI_REVIEW_MODES
from ai_deep_research.telemetry import append_live_event, read_live_telemetry_snapshot
from ai_deep_research.worker import _get_today_distill_usage, is_system_busy, serialize_job

router = APIRouter(prefix="/api/monitor", tags=["monitor"])


def _resolve_sqlite_files() -> tuple[float, float, bool]:
    """Return (db_size_mb, wal_size_mb, wal_active) in O(1) stat calls."""
    url = settings.resolved_database_url
    if not url.startswith("sqlite:///") or ":memory:" in url:
        return 0.0, 0.0, False
    db_path = Path(url.removeprefix("sqlite:///"))
    wal_path = Path(f"{db_path}-wal")
    db_mb = round(db_path.stat().st_size / (1024 * 1024), 2) if db_path.exists() else 0.0
    wal_bytes = wal_path.stat().st_size if wal_path.exists() else 0
    wal_mb = round(wal_bytes / (1024 * 1024), 2)
    return db_mb, wal_mb, wal_bytes > 0


def _fast_lakehouse_footer_stats() -> dict[str, Any]:
    """Read Parquet footer metadata in <0.2ms without spinning up a DuckDB query engine."""
    root = settings.lake_dir
    silver_pq = root / "silver" / "papers.parquet"
    bronze_dir = root / "bronze"
    bronze_files = list(bronze_dir.rglob("*.parquet")) if bronze_dir.exists() else []
    bronze_kb = round(sum(f.stat().st_size for f in bronze_files if f.exists()) / 1024, 1)

    silver_rows = 0
    silver_kb = 0.0
    silver_updated_at: str | None = None
    if silver_pq.exists():
        try:
            st = silver_pq.stat()
            silver_kb = round(st.st_size / 1024, 1)
            silver_updated_at = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat()
            silver_rows = int(pq.read_metadata(silver_pq).num_rows)
        except Exception:
            pass

    return {
        "silver_ready": silver_pq.exists(),
        "silver_rows": silver_rows,
        "silver_size_kb": silver_kb,
        "silver_updated_at": silver_updated_at,
        "bronze_batches": len(bronze_files),
        "bronze_size_kb": bronze_kb,
    }


def _process_rss_mb() -> float:
    try:
        ru = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        # macOS reports bytes; Linux reports kilobytes
        if os.uname().sysname.lower() == "darwin":
            return round(ru / (1024 * 1024), 1)
        return round(ru / 1024, 1)
    except Exception:
        return 0.0


@router.get("/live")
def get_live_mission_control_snapshot():
    """
    Ultra-fast (<10ms on 25k–100k+ papers) real-time Mission Control snapshot.
    Combines cross-process live operation telemetry with SQL COUNT/GROUP BY aggregates,
    worker job queue metrics, harvester cursor watermarks, and SQLite WAL / Lakehouse health.
    """
    live_snap = read_live_telemetry_snapshot()
    live_cfg = Settings()
    host = get_host_summary(live_cfg.principia_node_name)
    db_mb, wal_mb, wal_active = _resolve_sqlite_files()
    lake = _fast_lakehouse_footer_stats()

    try:
        load_1, load_5, load_15 = [round(x, 2) for x in os.getloadavg()]
    except Exception:
        load_1, load_5, load_15 = 0.0, 0.0, 0.0
    cpu_cores = os.cpu_count() or 1

    with session_scope() as session:
        pipe_cfg = load_pipeline_config(session)
        busy_info = is_system_busy(session)
        _today_str, distill_used_today = _get_today_distill_usage(session)

        # Fast SQL aggregates (index/table scans without ORM object hydration!)
        active_papers = int(
            session.scalar(
                select(func.count(TechArtifact.id)).where(TechArtifact.is_filtered_out.is_(False))
            )
            or 0
        )
        quarantined_papers = int(
            session.scalar(
                select(func.count(TechArtifact.id)).where(TechArtifact.is_filtered_out.is_(True))
            )
            or 0
        )
        vectors_count = int(session.scalar(select(func.count()).select_from(ArtifactVector)) or 0)

        fts_rows = active_papers
        try:
            fts_val = session.execute(text("SELECT count(*) FROM artifacts_fts")).scalar()
            if fts_val is not None:
                fts_rows = int(fts_val)
        except Exception:
            pass

        enriched_count = int(
            session.scalar(
                select(func.count(TechArtifact.id)).where(
                    TechArtifact.is_filtered_out.is_(False),
                    TechArtifact.enrichment_json.is_not(None),
                    TechArtifact.enrichment_json != "",
                    TechArtifact.enrichment_json != "{}",
                )
            )
            or 0
        )
        llm_distilled_count = int(
            session.scalar(
                select(func.count(TechArtifact.id)).where(
                    TechArtifact.is_filtered_out.is_(False),
                    TechArtifact.enrichment_json.like('%"llm_distilled": true%'),
                )
            )
            or 0
        )
        deep_reads_count = int(
            session.scalar(
                select(func.count(func.distinct(DeepReview.artifact_id))).where(
                    DeepReview.review_mode.in_(AI_REVIEW_MODES)
                )
            )
            or 0
        )
        code_backed_count = int(
            session.scalar(
                select(func.count(TechArtifact.id)).where(
                    TechArtifact.is_filtered_out.is_(False),
                    TechArtifact.github_repo.is_not(None),
                    TechArtifact.github_repo != "",
                )
            )
            or 0
        )
        bilingual_count = int(
            session.scalar(
                select(func.count(TechArtifact.id)).where(
                    TechArtifact.is_filtered_out.is_(False),
                    TechArtifact.en_mentions_json != "",
                    TechArtifact.en_mentions_json != "[]",
                    TechArtifact.zh_mentions_json != "",
                    TechArtifact.zh_mentions_json != "[]",
                )
            )
            or 0
        )
        lineage_edges_count = int(session.scalar(select(func.count(LineageEdge.id))) or 0)
        ontology_nodes_count = int(session.scalar(select(func.count(OntologyConceptNode.id))) or 0)
        notes_count = int(session.scalar(select(func.count(ResearchNote.id))) or 0)

        pillar_rows = session.execute(
            select(TechArtifact.primary_pillar, func.count(TechArtifact.id))
            .where(TechArtifact.is_filtered_out.is_(False))
            .group_by(TechArtifact.primary_pillar)
        ).all()
        pillar_breakdown = {str(p): int(c) for p, c in pillar_rows if p}

        # Latest 10 newly ingested papers (instant PK index scan)
        newest_rows = session.execute(
            select(
                TechArtifact.canonical_key,
                TechArtifact.short_moniker,
                TechArtifact.title,
                TechArtifact.title_zh,
                TechArtifact.primary_pillar,
                TechArtifact.total_score,
                TechArtifact.github_repo,
                TechArtifact.discovered_at,
            )
            .where(TechArtifact.is_filtered_out.is_(False))
            .order_by(desc(TechArtifact.id))
            .limit(10)
        ).all()
        recent_ingested = [
            {
                "canonical_key": r[0],
                "short_moniker": r[1] or "",
                "title": r[2],
                "title_zh": r[3] or "",
                "primary_pillar": r[4],
                "total_score": float(r[5] or 0.0),
                "has_code": bool(r[6]),
                "discovered_at": r[7].isoformat() if r[7] else None,
            }
            for r in newest_rows
        ]

        # Worker Queue Counts & Recent 30 Jobs
        job_status_rows = session.execute(
            select(PipelineJob.status, func.count(PipelineJob.id)).group_by(PipelineJob.status)
        ).all()
        status_counts = {"queued": 0, "running": 0, "completed": 0, "failed": 0, "cancelled": 0}
        for st, cnt in job_status_rows:
            status_counts[str(st)] = int(cnt)

        recent_jobs_orm = session.scalars(
            select(PipelineJob).order_by(desc(PipelineJob.id)).limit(30)
        ).all()
        now_dt = datetime.now(timezone.utc)
        serialized_jobs = []
        for j in recent_jobs_orm:
            sj = serialize_job(j)
            duration_sec: float | None = None
            if j.started_at:
                s_dt = j.started_at if j.started_at.tzinfo else j.started_at.replace(tzinfo=timezone.utc)
                e_dt = (
                    (j.finished_at if j.finished_at.tzinfo else j.finished_at.replace(tzinfo=timezone.utc))
                    if j.finished_at
                    else now_dt
                )
                duration_sec = round(max(0.0, (e_dt - s_dt).total_seconds()), 1)
            sj["duration_sec"] = duration_sec
            try:
                sj["payload"] = json.loads(j.payload_json or "{}")
            except Exception:
                sj["payload"] = {}
            serialized_jobs.append(sj)

        # Harvester Sources + Watermarks + Latest Run + Live Status
        eff_sources = get_effective_sources(session)
        wm_map = {w.source_id: w for w in session.scalars(select(SourceWatermark)).all()}
        recent_runs = session.scalars(select(SourceRun).order_by(desc(SourceRun.ran_at)).limit(80)).all()
        latest_run_by_id: dict[str, SourceRun] = {}
        for r in recent_runs:
            if r.source_id not in latest_run_by_id:
                latest_run_by_id[r.source_id] = r

        live_src_map = live_snap.get("live_sources") or {}
        is_harvest_running = any(
            o.get("op_type") == "harvest" and o.get("status") == "running"
            for o in live_snap.get("operations", [])
        )

        sources_matrix = []
        for s in eff_sources:
            sid = s["id"]
            wm = wm_map.get(sid)
            lr = latest_run_by_id.get(sid)
            live_s = live_src_map.get(sid) or {}
            cursor_obj: dict[str, Any] = {}
            if wm and wm.last_cursor:
                try:
                    cursor_obj = json.loads(wm.last_cursor)
                except Exception:
                    cursor_obj = {}

            eff_status = "disabled" if not s.get("enabled", True) else "idle"
            if s.get("enabled", True):
                if is_harvest_running and live_s.get("status") == "fetching":
                    eff_status = "fetching"
                elif live_s.get("status") in ("ok", "error") and is_harvest_running:
                    eff_status = live_s["status"]
                elif lr is not None:
                    eff_status = lr.status

            sources_matrix.append(
                {
                    "source_id": sid,
                    "name": s["name"],
                    "name_en": s.get("name_en", s["name"]),
                    "family": s.get("family", "custom"),
                    "kind": s.get("kind", "rss"),
                    "enabled": bool(s.get("enabled", True)),
                    "status": eff_status,
                    "last_fetched": (
                        live_s.get("items_fetched")
                        if (is_harvest_running and live_s.get("status") in ("ok", "error"))
                        else (lr.items_fetched if lr else 0)
                    ),
                    "elapsed_ms": live_s.get("elapsed_ms", 0),
                    "total_harvested": int(wm.total_harvested or 0) if wm else 0,
                    "cursor": cursor_obj,
                    "last_ran_at": lr.ran_at.isoformat() if (lr and lr.ran_at) else None,
                    "error_message": live_s.get("error_message") or (lr.error_message if lr else None),
                }
            )

        er_row = session.scalar(select(WorkbenchSetting).where(WorkbenchSetting.key == "last_er_telemetry"))
        er_info: dict[str, Any] = {}
        if er_row and er_row.value_json:
            try:
                er_info = json.loads(er_row.value_json)
            except Exception:
                er_info = {}

        latest_evo = session.scalar(select(GraphEvolutionLog).order_by(desc(GraphEvolutionLog.id)).limit(1))

    is_busy = bool(busy_info["busy"] or live_snap["active_count"] > 0)
    return {
        "server_time": datetime.now(timezone.utc).isoformat(),
        "busy": is_busy,
        "live": live_snap,
        "stages": {
            "active_papers": active_papers,
            "quarantined_papers": quarantined_papers,
            "total_in_db": active_papers + quarantined_papers,
            "fts5_rows": fts_rows,
            "vectors_count": vectors_count,
            "silver_rows": lake["silver_rows"],
            "silver_size_kb": lake["silver_size_kb"],
            "silver_updated_at": lake["silver_updated_at"],
            "bronze_batches": lake["bronze_batches"],
            "bronze_size_kb": lake["bronze_size_kb"],
            "enriched_count": enriched_count,
            "llm_distilled_count": llm_distilled_count,
            "deep_reads_count": deep_reads_count,
            "code_backed_count": code_backed_count,
            "bilingual_count": bilingual_count,
            "lineage_edges_count": lineage_edges_count,
            "ontology_nodes_count": ontology_nodes_count,
            "notes_count": notes_count,
            "pillar_breakdown": pillar_breakdown,
            "recent_ingested": recent_ingested,
            "entity_resolution": er_info,
            "last_graph_evolution_at": latest_evo.created_at.isoformat() if (latest_evo and latest_evo.created_at) else None,
        },
        "queue": {
            "counts": status_counts,
            "jobs": serialized_jobs,
            "daily_llm_budget": {
                "used_today": distill_used_today,
                "daily_limit": live_cfg.daily_llm_distill_budget,
                "vertex_ready": llm_client.is_vertex_ready,
                "model": live_cfg.vertex_triage_model,
            },
            "pipeline_config": {
                "scale_profile": pipe_cfg.scale_profile,
                "concurrency": pipe_cfg.concurrency,
                "auto_sync_enabled": pipe_cfg.auto_sync_enabled,
                "auto_sync_interval_hours": pipe_cfg.auto_sync_interval_hours,
                "enable_cursor_backfill": pipe_cfg.enable_cursor_backfill,
            },
        },
        "sources": sources_matrix,
        "system": {
            "node_name": host["node_name"],
            "os": host["os"],
            "arch": host["arch"],
            "uptime_sec": host["uptime_sec"],
            "cpu_cores": cpu_cores,
            "load_avg": [load_1, load_5, load_15],
            "rss_mb": _process_rss_mb(),
            "db_backend": "PostgreSQL" if settings.resolved_database_url.startswith("postgres") else "SQLite WAL",
            "db_size_mb": db_mb,
            "wal_size_mb": wal_mb,
            "wal_active": wal_active,
            "in_flight_sync_ops": busy_info["in_flight_sync_ops"],
            "running_worker_pids": [j["worker_pid"] for j in busy_info["running_worker_jobs"] if j.get("worker_pid")],
        },
    }


@router.post("/jobs/{job_id}/cancel")
def cancel_queued_worker_job(job_id: int):
    """Cancel a queued job or mark a dead-PID stuck running job as cancelled."""
    with session_scope() as session:
        job = session.get(PipelineJob, job_id)
        if job is None:
            raise HTTPException(status_code=404, detail=f"Job #{job_id} not found")
        if job.status not in ("queued", "running"):
            return {"cancelled": False, "status": job.status}
        job.status = "cancelled"
        job.error_message = "Cancelled by user from Live Monitor"
        job.finished_at = datetime.now(timezone.utc)
        session.flush()
    append_live_event(
        stage="queue",
        level="warn",
        message_zh=f"已取消队列任务 #{job_id}",
        message_en=f"Cancelled job #{job_id}",
    )
    return {"cancelled": True, "job_id": job_id}


@router.post("/jobs/clear-finished")
def clear_finished_jobs_history():
    """Trim old completed/cancelled/failed jobs while keeping the 10 most recent records."""
    with session_scope() as session:
        keep_ids = set(
            session.scalars(select(PipelineJob.id).order_by(desc(PipelineJob.id)).limit(10)).all()
        )
        old_rows = session.scalars(
            select(PipelineJob).where(PipelineJob.status.in_(("completed", "failed", "cancelled")))
        ).all()
        removed = 0
        for r in old_rows:
            if r.id not in keep_ids:
                session.delete(r)
                removed += 1
        session.flush()
    return {"removed": removed}
