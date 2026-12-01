from __future__ import annotations

import json
import re
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import desc, select

from ai_deep_research.api.schemas import serialize_artifact, serialize_source_run
from ai_deep_research.config import settings
from ai_deep_research.db import session_scope
from ai_deep_research.ingestors.radar import get_effective_sources, run_radar_ingestion
from ai_deep_research.llm import llm_client
from ai_deep_research.models import SourceRun, TechArtifact, WorkbenchSetting
from ai_deep_research.reviewer import load_deep_read_skill_prompt

router = APIRouter(prefix="/api/settings", tags=["settings"])

DEFAULT_PREFERENCES: dict[str, Any] = {
    "locale": "zh",
    "theme": "light",  # light | dark | system
    "title_display": "bilingual",  # bilingual (distilled headline + citation) | original
    "default_inspector_open": True,
}


class PreferencesUpdateRequest(BaseModel):
    locale: str | None = None
    theme: str | None = None
    title_display: str | None = None
    default_inspector_open: bool | None = None
    source_overrides: dict[str, bool] | None = None
    gemini_api_key: str | None = None
    deep_read_skill_md: str | None = None


class CustomSourceCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    url: str = Field(..., min_length=8, max_length=512)
    lang: str = "en"
    kind: str = "rss"  # rss | arxiv
    family: str = "custom"
    query_terms: list[str] = Field(default_factory=list)


def _get_json_setting(session, key: str, default: Any) -> Any:
    row = session.scalar(select(WorkbenchSetting).where(WorkbenchSetting.key == key))
    if not row:
        return default
    try:
        return json.loads(row.value_json)
    except Exception:
        return default


def _save_json_setting(session, key: str, value: Any) -> None:
    row = session.scalar(select(WorkbenchSetting).where(WorkbenchSetting.key == key))
    raw = json.dumps(value, ensure_ascii=False)
    if row is None:
        session.add(WorkbenchSetting(key=key, value_json=raw))
    else:
        row.value_json = raw


@router.get("")
def get_workbench_settings():
    with session_scope() as session:
        prefs = {**DEFAULT_PREFERENCES, **_get_json_setting(session, "preferences", {})}
        sources = get_effective_sources(session)
        custom_ids = {s["id"] for s in _get_json_setting(session, "custom_sources", [])}
        cred_data = _get_json_setting(session, "ai_credentials", {})
        stored_key = str(cred_data.get("gemini_api_key") or "").strip()
        skill_md = load_deep_read_skill_prompt(session)

        enriched_sources = []
        for s in sources:
            sid = s["id"]
            latest_run = session.scalar(
                select(SourceRun)
                .where(SourceRun.source_id == sid)
                .order_by(desc(SourceRun.ran_at))
                .limit(1)
            )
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
                    "last_run": serialize_source_run(latest_run) if latest_run else None,
                }
            )

        filtered_rows = session.scalars(
            select(TechArtifact)
            .where(TechArtifact.is_filtered_out.is_(True))
            .order_by(desc(TechArtifact.discovered_at))
            .limit(40)
        ).all()

        return {
            "preferences": prefs,
            "sources": enriched_sources,
            "filtered_items": [serialize_artifact(r) for r in filtered_rows],
            "deep_read_skill": {
                "instructions_md": skill_md,
                "has_stored_api_key": bool(stored_key),
                "masked_api_key": (f"{stored_key[:4]}…{stored_key[-4:]}" if len(stored_key) >= 10 else ("••••" if stored_key else "")),
            },
            "runtime": {
                "database_backend": "Cloud SQL (PostgreSQL)" if settings.database_url.startswith("postgresql") else "SQLite",
                "vault_dir": str(settings.vault_dir),
                "gcs_bucket": settings.gcs_bucket_name or None,
                "vertex_ready": llm_client.is_vertex_ready,
                "triage_model": settings.vertex_triage_model,
                "deep_read_model": settings.vertex_pass1_model,
            },
        }


@router.put("")
def update_workbench_settings(body: PreferencesUpdateRequest):
    with session_scope() as session:
        prefs = {**DEFAULT_PREFERENCES, **_get_json_setting(session, "preferences", {})}
        if body.locale in ("zh", "en"):
            prefs["locale"] = body.locale
        if body.theme in ("light", "dark", "system"):
            prefs["theme"] = body.theme
        if body.title_display in ("original", "bilingual"):
            prefs["title_display"] = body.title_display
        if body.default_inspector_open is not None:
            prefs["default_inspector_open"] = body.default_inspector_open
        _save_json_setting(session, "preferences", prefs)

        if body.source_overrides is not None:
            overrides = _get_json_setting(session, "source_overrides", {})
            for sid, enabled in body.source_overrides.items():
                overrides[sid] = bool(enabled)
            _save_json_setting(session, "source_overrides", overrides)

        if body.gemini_api_key is not None:
            _save_json_setting(session, "ai_credentials", {"gemini_api_key": body.gemini_api_key.strip()})
            llm_client.reset_client()

        if body.deep_read_skill_md is not None:
            _save_json_setting(session, "deep_read_skill", {"instructions_md": body.deep_read_skill_md.strip()})

        session.flush()
    return get_workbench_settings()


@router.post("/sources", status_code=201)
def add_custom_source(body: CustomSourceCreateRequest):
    slug = re.sub(r"[^a-z0-9_]+", "_", body.name.lower()).strip("_") or "feed"
    with session_scope() as session:
        custom_list: list[dict[str, Any]] = _get_json_setting(session, "custom_sources", [])
        sid = f"custom_{slug}_{len(custom_list) + 1}"
        valid_kinds = {"rss", "arxiv", "openalex", "dblp", "s2_search", "openreview"}
        entry = {
            "id": sid,
            "family": body.family or "custom",
            "name": body.name.strip(),
            "name_en": body.name.strip(),
            "lang": "zh" if body.lang == "zh" else "en",
            "kind": body.kind if body.kind in valid_kinds else "rss",
            "url": body.url.strip(),
            "enabled": True,
            "query_terms": body.query_terms,
            "queries": body.query_terms,
        }
        custom_list.append(entry)
        _save_json_setting(session, "custom_sources", custom_list)
        session.flush()
    return get_workbench_settings()


@router.delete("/sources/{source_id}")
def delete_custom_source(source_id: str):
    with session_scope() as session:
        custom_list: list[dict[str, Any]] = _get_json_setting(session, "custom_sources", [])
        updated = [s for s in custom_list if s.get("id") != source_id]
        if len(updated) == len(custom_list):
            raise HTTPException(status_code=404, detail="Custom source not found")
        _save_json_setting(session, "custom_sources", updated)
        session.flush()
    return get_workbench_settings()


@router.post("/sources/{source_id}/sync")
def sync_source(source_id: str, max_arxiv: int = 16):
    with session_scope() as session:
        filt = None if source_id == "all" else {source_id}
        stats = run_radar_ingestion(session, max_arxiv=max_arxiv, source_ids_filter=filt)
        return stats
