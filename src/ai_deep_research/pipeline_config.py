from __future__ import annotations

import json
import logging
import os
import threading
import time
from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ai_deep_research.models import TechArtifact, WorkbenchSetting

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
        "max_dynamic_snowball_seeds": 4,
        "concurrency": 4,
    },
    "standard": {
        "label_zh": "标准研究采集 (~300–500 篇/次)",
        "label_en": "Standard Research Harvest (~300–500 papers)",
        "arxiv_max_per_source": 50,
        "arxiv_page_size": 50,
        "openalex_per_query": 25,
        "dblp_per_query": 18,
        "s2_search_per_query": 14,
        "openreview_per_query": 10,
        "s2_citations_per_seed": 8,
        "openalex_citations_per_seed": 14,
        "hf_backfill_weeks": 6,
        "hf_per_day_limit": 30,
        "github_per_query": 6,
        "hn_per_query": 15,
        "rss_limit_per_feed": 15,
        "max_dynamic_snowball_seeds": 8,
        "concurrency": 6,
    },
    "production": {
        "label_zh": "大规模生产采集 (~800–1600+ 篇/次 · 游标深挖)",
        "label_en": "Production Deep Harvest (~800–1600+ papers · Cursor Backfill)",
        "arxiv_max_per_source": 150,
        "arxiv_page_size": 75,
        "openalex_per_query": 60,
        "dblp_per_query": 40,
        "s2_search_per_query": 30,
        "openreview_per_query": 24,
        "s2_citations_per_seed": 20,
        "openalex_citations_per_seed": 30,
        "hf_backfill_weeks": 16,
        "hf_per_day_limit": 50,
        "github_per_query": 12,
        "hn_per_query": 30,
        "rss_limit_per_feed": 30,
        "max_dynamic_snowball_seeds": 14,
        "concurrency": 8,
    },
}


class PipelineConfig(BaseModel):
    scale_profile: str = Field(default="production")  # light | standard | production | custom
    arxiv_max_per_source: int = Field(default=150, ge=5, le=500)
    arxiv_page_size: int = Field(default=75, ge=10, le=100)
    openalex_per_query: int = Field(default=60, ge=5, le=100)
    dblp_per_query: int = Field(default=40, ge=5, le=80)
    s2_search_per_query: int = Field(default=30, ge=3, le=50)
    openreview_per_query: int = Field(default=24, ge=2, le=50)
    s2_citations_per_seed: int = Field(default=20, ge=2, le=40)
    openalex_citations_per_seed: int = Field(default=30, ge=2, le=50)
    hf_backfill_weeks: int = Field(default=16, ge=1, le=36)
    hf_per_day_limit: int = Field(default=50, ge=5, le=80)
    github_per_query: int = Field(default=12, ge=1, le=30)
    hn_per_query: int = Field(default=30, ge=3, le=50)
    rss_limit_per_feed: int = Field(default=30, ge=3, le=60)
    concurrency: int = Field(default=8, ge=1, le=12)
    request_timeout_sec: float = Field(default=22.0, ge=5.0, le=60.0)

    # Stateful Cursor Backfill & Dynamic Citation Snowballing
    enable_cursor_backfill: bool = Field(default=True)
    max_dynamic_snowball_seeds: int = Field(default=14, ge=0, le=50)

    # Admission & Quality Gate
    min_admission_score: float = Field(default=0.0, ge=0.0, le=75.0)
    require_abstract_min_chars: int = Field(default=35, ge=0, le=300)
    auto_wire_lineage: bool = Field(default=True)
    auto_distill_headlines: bool = Field(default=True)
    custom_negative_keywords: list[str] = Field(default_factory=list)
    custom_boost_keywords: list[str] = Field(default_factory=list)

    # Background Periodic Sync (enabled by default for Always-On Mac mini)
    auto_sync_enabled: bool = Field(default=True)
    auto_sync_interval_hours: int = Field(default=8, ge=1, le=72)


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


def ensure_production_pipeline_defaults(session: Session) -> PipelineConfig:
    """
    One-time idempotent migration upgrading older Mac mini databases that were initialized
    under legacy light/standard defaults (auto_sync_enabled=False) up to full `production`
    scale with stateful cursor backfill & automatic background harvesting enabled.
    """
    marker_key = "pipeline_production_v10_upgraded"
    marker = session.scalar(select(WorkbenchSetting).where(WorkbenchSetting.key == marker_key))
    cfg = load_pipeline_config(session)
    if marker is not None:
        return cfg

    upgraded = apply_preset_to_config(cfg, "production")
    upgraded.enable_cursor_backfill = True
    upgraded.auto_sync_enabled = True
    if upgraded.auto_sync_interval_hours > 12:
        upgraded.auto_sync_interval_hours = 8
    save_pipeline_config(session, upgraded)
    session.add(
        WorkbenchSetting(
            key=marker_key,
            value_json=json.dumps({"upgraded": True, "ts": time.time()}),
        )
    )
    session.flush()
    return upgraded


# Persistent SQLite-backed background auto-sync scheduler
_scheduler_lock = threading.Lock()
_scheduler_started = False


def ensure_background_scheduler() -> None:
    global _scheduler_started
    if os.environ.get("PYTEST_CURRENT_TEST"):
        return
    with _scheduler_lock:
        if _scheduler_started:
            return
        _scheduler_started = True

    def _loop() -> None:
        first_boot_tick = True
        while True:
            time.sleep(10 if first_boot_tick else 60)
            first_boot_tick = False
            if os.environ.get("PYTEST_CURRENT_TEST"):
                continue
            try:
                from ai_deep_research.db import session_scope
                from ai_deep_research.worker import enqueue_pipeline_job, execute_single_queued_job

                should_execute_fallback = False
                with session_scope() as session:
                    cfg = load_pipeline_config(session)
                    if not cfg.auto_sync_enabled:
                        continue

                    kept_count = int(
                        session.scalar(
                            select(func.count(TechArtifact.id)).where(TechArtifact.is_filtered_out.is_(False))
                        )
                        or 0
                    )
                    ts_row = session.scalar(
                        select(WorkbenchSetting).where(WorkbenchSetting.key == "last_auto_sync_ts")
                    )
                    last_ts = float(json.loads(ts_row.value_json).get("ts", 0.0)) if (ts_row and ts_row.value_json) else 0.0
                    now = time.time()
                    # Immediately trigger initial production expansion if corpus is still small (< 300 papers) and hasn't synced recently
                    min_interval = 900 if kept_count < 300 else (cfg.auto_sync_interval_hours * 3600)
                    if now - last_ts < min_interval:
                        continue

                    payload_str = json.dumps({"ts": now})
                    if ts_row is None:
                        session.add(WorkbenchSetting(key="last_auto_sync_ts", value_json=payload_str))
                    else:
                        ts_row.value_json = payload_str

                    enqueue_pipeline_job(session, "harvest", {"scale_profile": cfg.scale_profile}, priority=60)
                    should_execute_fallback = True

                # If standalone worker daemon hasn't claimed the job within 4s (single-process mode), run it
                if should_execute_fallback:
                    time.sleep(4.0)
                    execute_single_queued_job()
            except Exception as exc:
                logger.warning("Scheduled background sync skipped: %s", exc)

    threading.Thread(target=_loop, daemon=True, name="principia-pipeline-scheduler").start()
