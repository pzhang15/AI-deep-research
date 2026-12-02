from __future__ import annotations

import json
import logging
import threading
import time
from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_deep_research.models import WorkbenchSetting

logger = logging.getLogger(__name__)

PIPELINE_PRESETS: dict[str, dict[str, Any]] = {
    "light": {
        "label_zh": "快速增量巡检 (~80–140 篇/次)",
        "label_en": "Quick Incremental Sweep (~80–140 papers)",
        "arxiv_max_per_source": 18,
        "arxiv_page_size": 18,
        "openalex_per_query": 10,
        "dblp_per_query": 8,
        "s2_search_per_query": 6,
        "openreview_per_query": 4,
        "s2_citations_per_seed": 4,
        "openalex_citations_per_seed": 6,
        "hf_backfill_weeks": 2,
        "hf_per_day_limit": 15,
        "github_per_query": 3,
        "hn_per_query": 8,
        "rss_limit_per_feed": 8,
        "concurrency": 4,
    },
    "standard": {
        "label_zh": "标准研究采集 (~250–400 篇/次)",
        "label_en": "Standard Research Harvest (~250–400 papers)",
        "arxiv_max_per_source": 45,
        "arxiv_page_size": 45,
        "openalex_per_query": 22,
        "dblp_per_query": 15,
        "s2_search_per_query": 12,
        "openreview_per_query": 8,
        "s2_citations_per_seed": 8,
        "openalex_citations_per_seed": 12,
        "hf_backfill_weeks": 5,
        "hf_per_day_limit": 28,
        "github_per_query": 5,
        "hn_per_query": 15,
        "rss_limit_per_feed": 15,
        "concurrency": 6,
    },
    "production": {
        "label_zh": "大规模生产采集 (~600–1200+ 篇/次)",
        "label_en": "Production Deep Harvest (~600–1200+ papers)",
        "arxiv_max_per_source": 120,
        "arxiv_page_size": 60,
        "openalex_per_query": 45,
        "dblp_per_query": 30,
        "s2_search_per_query": 25,
        "openreview_per_query": 18,
        "s2_citations_per_seed": 16,
        "openalex_citations_per_seed": 25,
        "hf_backfill_weeks": 10,
        "hf_per_day_limit": 45,
        "github_per_query": 10,
        "hn_per_query": 25,
        "rss_limit_per_feed": 25,
        "concurrency": 8,
    },
}


class PipelineConfig(BaseModel):
    scale_profile: str = Field(default="standard")  # light | standard | production | custom
    arxiv_max_per_source: int = Field(default=45, ge=5, le=500)
    arxiv_page_size: int = Field(default=45, ge=10, le=100)
    openalex_per_query: int = Field(default=22, ge=5, le=100)
    dblp_per_query: int = Field(default=15, ge=5, le=80)
    s2_search_per_query: int = Field(default=12, ge=3, le=50)
    openreview_per_query: int = Field(default=8, ge=2, le=50)
    s2_citations_per_seed: int = Field(default=8, ge=2, le=40)
    openalex_citations_per_seed: int = Field(default=12, ge=2, le=50)
    hf_backfill_weeks: int = Field(default=5, ge=1, le=24)
    hf_per_day_limit: int = Field(default=28, ge=5, le=80)
    github_per_query: int = Field(default=5, ge=1, le=30)
    hn_per_query: int = Field(default=15, ge=3, le=50)
    rss_limit_per_feed: int = Field(default=15, ge=3, le=60)
    concurrency: int = Field(default=6, ge=1, le=12)
    request_timeout_sec: float = Field(default=18.0, ge=5.0, le=60.0)

    # Admission & Quality Gate
    min_admission_score: float = Field(default=0.0, ge=0.0, le=75.0)
    require_abstract_min_chars: int = Field(default=35, ge=0, le=300)
    auto_wire_lineage: bool = Field(default=True)
    auto_distill_headlines: bool = Field(default=True)
    custom_negative_keywords: list[str] = Field(default_factory=list)
    custom_boost_keywords: list[str] = Field(default_factory=list)

    # Optional Background Periodic Sync
    auto_sync_enabled: bool = Field(default=False)
    auto_sync_interval_hours: int = Field(default=12, ge=1, le=72)


def load_pipeline_config(session: Session) -> PipelineConfig:
    row = session.scalar(select(WorkbenchSetting).where(WorkbenchSetting.key == "pipeline_config"))
    if not row or not row.value_json:
        return PipelineConfig()
    try:
        raw = json.loads(row.value_json)
        return PipelineConfig(**raw)
    except Exception:
        return PipelineConfig()


def save_pipeline_config(session: Session, cfg: PipelineConfig) -> PipelineConfig:
    raw = json.dumps(cfg.model_dump(), ensure_ascii=False)
    row = session.scalar(select(WorkbenchSetting).where(WorkbenchSetting.key == "pipeline_config"))
    if row is None:
        session.add(WorkbenchSetting(key="pipeline_config", value_json=raw))
    else:
        row.value_json = raw
    session.flush()
    return cfg


def apply_preset_to_config(cfg: PipelineConfig, preset_name: str) -> PipelineConfig:
    preset = PIPELINE_PRESETS.get(preset_name)
    if not preset:
        return cfg
    data = cfg.model_dump()
    data["scale_profile"] = preset_name
    for k, v in preset.items():
        if k in data:
            data[k] = v
    return PipelineConfig(**data)


# Persistent SQLite-backed background auto-sync scheduler
_scheduler_lock = threading.Lock()
_scheduler_started = False


def ensure_background_scheduler() -> None:
    global _scheduler_started
    with _scheduler_lock:
        if _scheduler_started:
            return
        _scheduler_started = True

    def _loop() -> None:
        while True:
            time.sleep(60)
            try:
                from ai_deep_research.db import session_scope
                from ai_deep_research.worker import enqueue_pipeline_job, execute_single_queued_job

                should_execute_fallback = False
                with session_scope() as session:
                    cfg = load_pipeline_config(session)
                    if not cfg.auto_sync_enabled:
                        continue

                    ts_row = session.scalar(
                        select(WorkbenchSetting).where(WorkbenchSetting.key == "last_auto_sync_ts")
                    )
                    last_ts = float(json.loads(ts_row.value_json).get("ts", 0.0)) if (ts_row and ts_row.value_json) else 0.0
                    now = time.time()
                    if now - last_ts < cfg.auto_sync_interval_hours * 3600:
                        continue

                    payload_str = json.dumps({"ts": now})
                    if ts_row is None:
                        session.add(WorkbenchSetting(key="last_auto_sync_ts", value_json=payload_str))
                    else:
                        ts_row.value_json = payload_str

                    enqueue_pipeline_job(session, "harvest", {}, priority=60)
                    should_execute_fallback = True

                # If standalone worker daemon hasn't claimed the job within 4s (single-process mode), run it
                if should_execute_fallback:
                    time.sleep(4.0)
                    execute_single_queued_job()
            except Exception as exc:
                logger.warning("Scheduled background sync skipped: %s", exc)

    threading.Thread(target=_loop, daemon=True, name="principia-pipeline-scheduler").start()
