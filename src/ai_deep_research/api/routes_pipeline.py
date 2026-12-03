from __future__ import annotations

import json
import queue
import threading
from collections import Counter
from typing import Any, Iterator

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy import desc, select

from ai_deep_research.api.schemas import serialize_artifact, serialize_source_run
from ai_deep_research.config import settings
from ai_deep_research.db import session_scope
from ai_deep_research.ingestors.radar import get_effective_sources, run_radar_ingestion
from ai_deep_research.llm import llm_client
from ai_deep_research.models import LineageEdge, SourceRun, TechArtifact, WorkbenchSetting
from ai_deep_research.pipeline_config import (
    PIPELINE_PRESETS,
    PipelineConfig,
    apply_preset_to_config,
    load_pipeline_config,
    save_pipeline_config,
)

router = APIRouter(prefix="/api/pipeline", tags=["pipeline"])

SOURCE_FAMILIES_META: list[dict[str, str]] = [
    {
        "id": "preprints",
        "name_zh": "预印本多路采集器 (arXiv Paginated)",
        "name_en": "Paginated Preprint Harvesters (arXiv)",
    },
    {
        "id": "academic_indexes",
        "name_zh": "全球开放学术索引 (OpenAlex / DBLP / S2)",
        "name_en": "Open Scholarly Graph Indexes (OpenAlex / DBLP / S2)",
    },
    {
        "id": "conferences",
        "name_zh": "顶会审稿论坛 (OpenReview ICLR / NeurIPS / ICML)",
        "name_en": "Peer-Reviewed Conference Forums (OpenReview)",
    },
    {
        "id": "citations",
        "name_zh": "前向引用雪球网络 (Citation Snowballing)",
        "name_en": "Forward-Citation Snowballing Radars",
    },
    {
        "id": "community_code",
        "name_zh": "社区热度与底层代码库 (HF / GitHub / HN)",
        "name_en": "Community Rankings & Research Code",
    },
    {
        "id": "frontier_labs",
        "name_zh": "前沿实验室官方博客 (DeepMind / OpenAI / BAIR / MIT)",
        "name_en": "Official Frontier AI Lab Feeds",
    },
    {
        "id": "research_columnists",
        "name_zh": "资深学者深度专栏 (Lil'Log / Interconnects / Raschka)",
        "name_en": "Principal Researcher Technical Columns",
    },
    {
        "id": "zh_research",
        "name_zh": "中文硬核数学与学术社区 (科学空间 / 量子位 / 机器之心)",
        "name_en": "Chinese Mathematical & Research Channels",
    },
    {
        "id": "custom",
        "name_zh": "自定义扩展信源",
        "name_en": "Custom Researcher Feeds",
    },
]


class PipelineConfigUpdateRequest(BaseModel):
    apply_preset: str | None = None
    config: dict[str, Any] | None = None


class PipelineRunRequest(BaseModel):
    scale_profile: str | None = None
    source_ids: list[str] | None = None
    family: str | None = None


@router.get("")
def get_pipeline_console_state():
    with session_scope() as session:
        cfg = load_pipeline_config(session)
        sources = get_effective_sources(session)
        custom_row = session.scalar(
            select(WorkbenchSetting).where(WorkbenchSetting.key == "custom_sources")
        )
        custom_ids: set[str] = set()
        if custom_row and custom_row.value_json:
            try:
                custom_ids = {s["id"] for s in json.loads(custom_row.value_json)}
            except Exception:
                custom_ids = set()

        recent_runs_rows = session.scalars(
            select(SourceRun).order_by(desc(SourceRun.ran_at)).limit(60)
        ).all()
        latest_by_source: dict[str, dict[str, Any]] = {}
        for r in recent_runs_rows:
            if r.source_id not in latest_by_source:
                latest_by_source[r.source_id] = serialize_source_run(r)

        enriched_sources = []
        for s in sources:
            sid = s["id"]
            enriched_sources.append(
                {
                    "source_id": sid,
                    "family": s.get("family", "custom"),
                    "name": s["name"],
                    "name_en": s.get("name_en", s["name"]),
                    "lang": s.get("lang", "en"),
                    "kind": s.get("kind", "rss"),
                    "url": s.get("url", ""),
                    "enabled": bool(s.get("enabled", True)),
                    "is_custom": sid in custom_ids,
                    "query_count": len(
                        s.get("query_terms")
                        or s.get("queries")
                        or s.get("seed_arxiv_ids")
                        or s.get("seed_dois")
                        or []
                    ),
                    "last_run": latest_by_source.get(sid),
                }
            )

        all_arts = session.scalars(select(TechArtifact)).all()
        kept_arts = [a for a in all_arts if not a.is_filtered_out]
        quarantined_arts = [a for a in all_arts if a.is_filtered_out]
        quarantined_arts.sort(
            key=lambda x: x.discovered_at.isoformat() if x.discovered_at else "",
            reverse=True,
        )

        channel_counts: Counter[str] = Counter()
        pillar_counts: Counter[str] = Counter()
        for a in kept_arts:
            pillar_counts[a.primary_pillar] += 1
            seen_ch: set[str] = set()
            if a.arxiv_id:
                seen_ch.add("arXiv")
            for raw_j in (a.en_mentions_json, a.zh_mentions_json):
                if raw_j and raw_j != "[]":
                    try:
                        for m in json.loads(raw_j):
                            src_lbl = m.get("source")
                            if src_lbl:
                                seen_ch.add(str(src_lbl))
                    except Exception:
                        pass
            for ch in seen_ch:
                channel_counts[ch] += 1

        edge_count = len(session.scalars(select(LineageEdge.id)).all())

        er_row = session.scalar(
            select(WorkbenchSetting).where(WorkbenchSetting.key == "last_er_telemetry")
        )
        last_er: dict[str, Any] = {}
        if er_row and er_row.value_json:
            try:
                last_er = json.loads(er_row.value_json)
            except Exception:
                last_er = {}

        by_type = Counter(a.artifact_type for a in kept_arts)
        by_id_namespace = Counter(a.canonical_key.split(":", 1)[0] for a in kept_arts)

        from sqlalchemy import func
        from ai_deep_research.models import ArtifactVector, PipelineJob, SourceWatermark
        from ai_deep_research.data_engine.lakehouse import query_lakehouse_telemetry
        from ai_deep_research.worker import serialize_job

        vec_count = int(session.scalar(select(func.count()).select_from(ArtifactVector)) or 0)
        wm_count = int(session.scalar(select(func.count()).select_from(SourceWatermark)) or 0)
        job_rows = session.scalars(
            select(PipelineJob).order_by(desc(PipelineJob.id)).limit(20)
        ).all()
        lakehouse_info = query_lakehouse_telemetry(session)

        return {
            "config": cfg.model_dump(),
            "presets": PIPELINE_PRESETS,
            "families": SOURCE_FAMILIES_META,
            "sources": enriched_sources,
            "corpus": {
                "total_in_db": len(all_arts),
                "kept_papers": len(kept_arts),
                "seed_papers": sum(1 for a in kept_arts if a.is_seed_lineage),
                "harvested_papers": sum(1 for a in kept_arts if not a.is_seed_lineage),
                "quarantined_count": len(quarantined_arts),
                "lineage_edges": edge_count,
                "enabled_sources": sum(1 for s in enriched_sources if s["enabled"]),
                "total_sources": len(enriched_sources),
                "vectors_f16_count": vec_count,
                "watermarks_count": wm_count,
                "by_channel": dict(channel_counts.most_common()),
                "by_pillar": dict(pillar_counts),
                "by_type": dict(by_type),
                "by_namespace": dict(by_id_namespace),
            },
            "lakehouse": lakehouse_info,
            "worker_jobs": [serialize_job(j) for j in job_rows],
            "entity_resolution": last_er,
            "recent_runs": [serialize_source_run(r) for r in recent_runs_rows[:25]],
            "quarantine_items": [serialize_artifact(a) for a in quarantined_arts[:60]],
            "runtime": {
                "database_backend": "PostgreSQL" if settings.resolved_database_url.startswith("postgres") else "SQLite (WAL + FTS5)",
                "vertex_ready": llm_client.is_vertex_ready,
                "triage_model": settings.vertex_triage_model,
                "deep_read_model": settings.vertex_pass1_model,
            },
        }


class EnqueueJobRequest(BaseModel):
    job_type: str  # harvest | enrich | llm_distill | deep_read | backup
    payload: dict[str, Any] = {}
    priority: int = 60
    execute_immediately: bool = False


@router.post("/jobs")
def enqueue_or_run_worker_job(body: EnqueueJobRequest):
    """Enqueue a decoupled compute job into `pipeline_jobs` (optionally executing immediately if no external worker is running)."""
    from ai_deep_research.worker import enqueue_pipeline_job, execute_single_queued_job, serialize_job

    with session_scope() as session:
        job = enqueue_pipeline_job(
            session,
            body.job_type,
            body.payload,
            priority=body.priority,
            deduplicate_queued=False,
        )
        queued_info = serialize_job(job)

    if body.execute_immediately:
        outcome = execute_single_queued_job()
        return {"enqueued": queued_info, "executed": outcome}
    return {"enqueued": queued_info}


@router.post("/consolidate")
def trigger_corpus_entity_consolidation():
    """Run full-corpus retroactive entity deduplication, canonical key promotion, and O(N) bilingual mention linking."""
    import time
    from ai_deep_research.entity_resolution import consolidate_existing_corpus
    from ai_deep_research.ingestors.bilingual import align_bilingual_mentions
    from ai_deep_research.data_engine.fts import invalidate_corpus_caches
    from ai_deep_research.data_engine.lakehouse import refresh_silver_parquet
    from ai_deep_research.data_engine.vector_store import sync_corpus_vectors

    t0 = time.perf_counter()
    with session_scope() as session:
        consol = consolidate_existing_corpus(session)
        bilingual = align_bilingual_mentions(session)
        refresh_silver_parquet(session)
        sync_corpus_vectors(session)
        invalidate_corpus_caches()
        elapsed_ms = int((time.perf_counter() - t0) * 1000)

        er_row = session.scalar(
            select(WorkbenchSetting).where(WorkbenchSetting.key == "last_er_telemetry")
        )
        payload = {}
        if er_row and er_row.value_json:
            try:
                payload = json.loads(er_row.value_json)
            except Exception:
                payload = {}
        payload["retroactive_db_merges"] = int(payload.get("retroactive_db_merges") or 0) + consol["merged_duplicates_removed"]
        payload["semantic_abstract_merges"] = int(payload.get("semantic_abstract_merges") or 0) + consol.get("semantic_merges", 0)
        payload["bilingual_mentions_linked"] = bilingual["links_added"]
        payload["er_elapsed_ms"] = elapsed_ms

        if er_row is None:
            session.add(WorkbenchSetting(key="last_er_telemetry", value_json=json.dumps(payload)))
        else:
            er_row.value_json = json.dumps(payload)
        session.flush()

        return {
            **consol,
            "bilingual": bilingual,
            "elapsed_ms": elapsed_ms,
        }


@router.put("/config")
def update_pipeline_configuration(body: PipelineConfigUpdateRequest):
    with session_scope() as session:
        cfg = load_pipeline_config(session)
        if body.apply_preset and body.apply_preset in PIPELINE_PRESETS:
            cfg = apply_preset_to_config(cfg, body.apply_preset)
        if body.config:
            merged = {**cfg.model_dump(), **body.config}
            if not body.apply_preset and "scale_profile" not in body.config:
                merged["scale_profile"] = "custom"
            cfg = PipelineConfig(**merged)
        save_pipeline_config(session, cfg)
    return get_pipeline_console_state()


def _resolve_run_filter(session, body: PipelineRunRequest) -> tuple[PipelineConfig, set[str] | None]:
    cfg = load_pipeline_config(session)
    if body.scale_profile and body.scale_profile in PIPELINE_PRESETS:
        cfg = apply_preset_to_config(cfg, body.scale_profile)

    source_filter: set[str] | None = None
    if body.source_ids:
        source_filter = set(body.source_ids)
    elif body.family:
        sources = get_effective_sources(session)
        source_filter = {
            s["id"]
            for s in sources
            if s.get("family") == body.family and s.get("enabled", True)
        }
    return cfg, source_filter


@router.post("/run")
def run_pipeline_synchronously(body: PipelineRunRequest):
    from ai_deep_research.worker import mark_sync_op_end, mark_sync_op_start

    mark_sync_op_start()
    try:
        with session_scope() as session:
            cfg, source_filter = _resolve_run_filter(session, body)
            return run_radar_ingestion(
                session,
                source_ids_filter=source_filter,
                pipeline_cfg=cfg,
            )
    finally:
        mark_sync_op_end()


@router.post("/run-stream")
def run_pipeline_streaming(body: PipelineRunRequest):
    """Stream real-time concurrent multi-source harvesting progress via SSE."""
    from ai_deep_research.worker import mark_sync_op_end, mark_sync_op_start

    q: queue.Queue[dict[str, Any] | None] = queue.Queue()

    def _worker() -> None:
        mark_sync_op_start()
        try:
            with session_scope() as session:
                cfg, source_filter = _resolve_run_filter(session, body)
                run_radar_ingestion(
                    session,
                    source_ids_filter=source_filter,
                    pipeline_cfg=cfg,
                    progress_cb=lambda evt: q.put(evt),
                )
        except Exception as exc:
            q.put({"event": "error", "message": str(exc)})
        finally:
            mark_sync_op_end()
            q.put(None)

    threading.Thread(target=_worker, daemon=True).start()

    def _stream() -> Iterator[str]:
        while True:
            item = q.get()
            if item is None:
                break
            yield f"data: {json.dumps(item, ensure_ascii=False)}\n\n"

    return StreamingResponse(_stream(), media_type="text/event-stream")


@router.post("/quarantine/{canonical_key:path}/rescue")
def rescue_quarantined_paper(canonical_key: str):
    """Rescue an artifact from the noise quarantine into the active workbench."""
    from ai_deep_research.data_engine.fts import invalidate_corpus_caches

    with session_scope() as session:
        art = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == canonical_key))
        if art is None:
            raise HTTPException(status_code=404, detail=f"Artifact '{canonical_key}' not found")
        art.is_filtered_out = False
        art.filter_reason = None
        session.flush()
        invalidate_corpus_caches()
        return {"rescued": True, "canonical_key": canonical_key}
