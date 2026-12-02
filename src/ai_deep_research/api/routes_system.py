from __future__ import annotations

import os
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import func, select

from ai_deep_research.config import Settings, settings
from ai_deep_research.db import session_scope
from ai_deep_research.models import ArtifactVector, TechArtifact
from ai_deep_research.ota import (
    check_remote_git_updates,
    detect_tailscale_identity,
    get_git_revision_info,
    get_host_summary,
    list_sqlite_backups,
    perform_transactional_ota_update,
)
from ai_deep_research.pipeline_config import load_pipeline_config
from ai_deep_research.data_engine.lakehouse import query_lakehouse_telemetry
from ai_deep_research.worker import export_vault_and_offhost_backup, is_system_busy

router = APIRouter(prefix="/api/system", tags=["system"])

APP_VERSION = "0.8.0"


def resolve_active_api_token() -> str:
    live = Settings()
    return (
        os.getenv("PRINCIPIA_API_TOKEN", "")
        or live.principia_api_token
        or settings.principia_api_token
    ).strip()


class OtaApplyRequest(BaseModel):
    branch: str | None = None
    restart_daemon: bool = True
    force: bool = False


@router.get("/ping")
def public_node_ping():
    """Public unauthenticated handshake endpoint for Tailscale latency & node identity probing."""
    live = Settings()
    git = get_git_revision_info(settings.repo_root, live.principia_git_branch)
    host = get_host_summary(live.principia_node_name)
    return {
        "ok": True,
        "service": "principia-mac-mini-daemon",
        "version": APP_VERSION,
        "node_name": host["node_name"],
        "os": host["os"],
        "arch": host["arch"],
        "git_short_sha": git["short_sha"],
        "git_branch": git["branch"],
        "auth_required": bool(resolve_active_api_token()),
        "uptime_sec": host["uptime_sec"],
        "server_time": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/busy")
def get_system_busy_drain_state():
    """Graceful drain probe consulted before OTA restarts so active harvests/deep-reads are never killed."""
    with session_scope() as session:
        return is_system_busy(session)


@router.get("/status")
def get_node_system_status():
    """Authenticated Mac mini node diagnostics, Lakehouse & Vector telemetry, and OTA backup state."""
    live = Settings()
    git = get_git_revision_info(settings.repo_root, live.principia_git_branch)
    host = get_host_summary(live.principia_node_name)
    tailscale = detect_tailscale_identity(live.api_port)

    db_file = settings.data_dir / "research.db"
    db_size_mb = round(db_file.stat().st_size / (1024 * 1024), 2) if db_file.exists() else 0.0
    backups = list_sqlite_backups(settings.data_dir / "backups")

    with session_scope() as session:
        active_papers = int(
            session.scalar(
                select(func.count()).select_from(TechArtifact).where(TechArtifact.is_filtered_out.is_(False))
            )
            or 0
        )
        vec_count = int(session.scalar(select(func.count()).select_from(ArtifactVector)) or 0)
        pipe_cfg = load_pipeline_config(session)
        busy_state = is_system_busy(session)
        lakehouse = query_lakehouse_telemetry(session)

    return {
        "version": APP_VERSION,
        "host": host,
        "git": git,
        "tailscale": tailscale,
        "busy": busy_state,
        "auth_enabled": bool(resolve_active_api_token()),
        "auto_ota_enabled": bool(
            os.getenv("PRINCIPIA_AUTO_OTA", "").lower() in {"1", "true", "yes"} or live.principia_auto_ota
        ),
        "auto_sync_enabled": pipe_cfg.auto_sync_enabled,
        "auto_sync_interval_hours": pipe_cfg.auto_sync_interval_hours,
        "database": {
            "backend": "PostgreSQL" if settings.resolved_database_url.startswith("postgres") else "SQLite (WAL + FTS5)",
            "size_mb": db_size_mb,
            "active_papers": active_papers,
            "vectors_f16_count": vec_count,
            "backups": backups,
        },
        "lakehouse": lakehouse,
    }


@router.get("/ota/check")
def check_backend_ota(branch: str | None = None):
    live = Settings()
    target_branch = (branch or live.principia_git_branch or "main").strip()
    return check_remote_git_updates(settings.repo_root, target_branch)


@router.post("/ota/apply")
def apply_backend_ota(body: OtaApplyRequest):
    if not body.force:
        with session_scope() as session:
            drain = is_system_busy(session)
            if drain["busy"]:
                return {
                    "ok": False,
                    "status": "busy_draining",
                    "restarting": False,
                    "busy": drain,
                    "message": "Active background job or deep-read is running; deferring OTA restart until idle.",
                }

    live = Settings()
    target_branch = (body.branch or live.principia_git_branch or "main").strip()
    db_file: Path | None = (
        None
        if settings.resolved_database_url.startswith("postgres")
        else (settings.data_dir / "research.db")
    )
    return perform_transactional_ota_update(
        settings.repo_root,
        branch=target_branch,
        sqlite_db_path=db_file,
        restart_daemon=body.restart_daemon,
    )


@router.post("/backup")
def trigger_offhost_vault_and_db_backup():
    """Export ResearchNotes Markdown vault, bookmarks manifest, and atomic SQLite snapshot."""
    with session_scope() as session:
        return export_vault_and_offhost_backup(session)
