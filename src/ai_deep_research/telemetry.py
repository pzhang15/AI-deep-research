from __future__ import annotations

import json
import os
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ai_deep_research.config import settings

_TELEMETRY_LOCK = threading.Lock()
_LAST_FLUSH_MONO: dict[str, float] = {}
MAX_EVENTS = 90


def _state_file_path() -> Path:
    d = settings.lake_dir
    d.mkdir(parents=True, exist_ok=True)
    return d / "live_monitor_state.json"


def _pid_is_alive(pid: int | None) -> bool:
    if not pid or pid <= 0:
        return True
    if pid == os.getpid():
        return True
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except Exception:
        return True


def _load_raw_state(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {"operations": {}, "sources": {}, "events": [], "updated_at": None}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            data.setdefault("operations", {})
            data.setdefault("sources", {})
            data.setdefault("events", [])
            return data
    except Exception:
        pass
    return {"operations": {}, "sources": {}, "events": [], "updated_at": None}


def _atomic_save_state(path: Path, state: dict[str, Any]) -> None:
    state["updated_at"] = datetime.now(timezone.utc).isoformat()
    tmp = path.with_name(f".live_monitor_{os.getpid()}_{threading.get_ident()}.tmp")
    try:
        tmp.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, path)
    except Exception:
        try:
            if tmp.exists():
                tmp.unlink()
        except Exception:
            pass


def _prune_stale_ops(ops: dict[str, dict[str, Any]], now_epoch: float) -> dict[str, dict[str, Any]]:
    cleaned: dict[str, dict[str, Any]] = {}
    for op_id, info in ops.items():
        pid = info.get("pid")
        upd = float(info.get("updated_epoch") or 0.0)
        status = info.get("status", "running")
        if status == "running":
            # Prune if owning OS process exited or hasn't heartbeated in 20 minutes
            if not _pid_is_alive(pid) or (upd > 0 and (now_epoch - upd) > 1200):
                continue
            cleaned[op_id] = info
        else:
            # Keep recently completed/failed ops visible for 45 seconds so UI shows smooth completion
            if upd > 0 and (now_epoch - upd) <= 45:
                cleaned[op_id] = info
    return cleaned


def start_live_op(
    op_type: str,
    *,
    title_zh: str,
    title_en: str,
    phase_zh: str = "",
    phase_en: str = "",
    phase_index: int = 1,
    total_phases: int = 1,
    total: int = 0,
    op_id: str | None = None,
) -> str:
    """Register a new live operation across CLI, Worker, or API processes."""
    now_iso = datetime.now(timezone.utc).isoformat()
    now_ep = time.time()
    pid = os.getpid()
    resolved_id = op_id or f"{op_type}:{pid}:{int(now_ep * 1000) % 1000000}"

    with _TELEMETRY_LOCK:
        path = _state_file_path()
        state = _load_raw_state(path)
        state["operations"] = _prune_stale_ops(state.get("operations", {}), now_ep)
        state["operations"][resolved_id] = {
            "op_id": resolved_id,
            "op_type": op_type,
            "status": "running",
            "pid": pid,
            "title_zh": title_zh,
            "title_en": title_en,
            "phase_zh": phase_zh or title_zh,
            "phase_en": phase_en or title_en,
            "phase_index": phase_index,
            "total_phases": total_phases,
            "current": 0,
            "total": total,
            "percent": 0.0,
            "rate_per_sec": 0.0,
            "eta_sec": None,
            "current_item": "",
            "metrics": {},
            "started_at": now_iso,
            "started_epoch": now_ep,
            "phase_started_epoch": now_ep,
            "updated_at": now_iso,
            "updated_epoch": now_ep,
        }
        _push_event_unlocked(
            state,
            level="info",
            stage=op_type,
            message_zh=f"启动任务：{title_zh}",
            message_en=f"Started: {title_en}",
        )
        _atomic_save_state(path, state)
        _LAST_FLUSH_MONO[resolved_id] = time.monotonic()
    return resolved_id


def update_live_op(
    op_id: str | None,
    *,
    phase_zh: str | None = None,
    phase_en: str | None = None,
    phase_index: int | None = None,
    total_phases: int | None = None,
    current: int | None = None,
    total: int | None = None,
    current_item: str | None = None,
    metrics: dict[str, Any] | None = None,
    event_zh: str | None = None,
    event_en: str | None = None,
    force_flush: bool = False,
) -> None:
    """Update live progress, throughput, and ETA (throttled to <= 5 writes/sec on tight 25k loops)."""
    if not op_id:
        return
    mono = time.monotonic()
    if not force_flush and event_zh is None and phase_zh is None:
        last_m = _LAST_FLUSH_MONO.get(op_id, 0.0)
        if (mono - last_m) < 0.22:
            return

    now_ep = time.time()
    now_iso = datetime.now(timezone.utc).isoformat()

    with _TELEMETRY_LOCK:
        path = _state_file_path()
        state = _load_raw_state(path)
        ops = state.setdefault("operations", {})
        entry = ops.get(op_id)
        if entry is None:
            return

        phase_changed = False
        if phase_zh is not None and phase_zh != entry.get("phase_zh"):
            entry["phase_zh"] = phase_zh
            phase_changed = True
        if phase_en is not None:
            entry["phase_en"] = phase_en
        if phase_index is not None:
            entry["phase_index"] = phase_index
        if total_phases is not None:
            entry["total_phases"] = total_phases
        if phase_changed:
            entry["phase_started_epoch"] = now_ep

        if total is not None:
            entry["total"] = max(0, int(total))
        if current is not None:
            entry["current"] = max(0, int(current))
        if current_item is not None:
            entry["current_item"] = str(current_item)[:140]
        if metrics:
            merged_m = dict(entry.get("metrics") or {})
            merged_m.update(metrics)
            entry["metrics"] = merged_m

        cur_val = int(entry.get("current") or 0)
        tot_val = int(entry.get("total") or 0)
        if tot_val > 0:
            entry["percent"] = round(min(100.0, (cur_val / tot_val) * 100.0), 1)
            phase_elapsed = max(0.05, now_ep - float(entry.get("phase_started_epoch") or entry.get("started_epoch") or now_ep))
            if cur_val > 0:
                rate = cur_val / phase_elapsed
                entry["rate_per_sec"] = round(rate, 1)
                rem = max(0, tot_val - cur_val)
                entry["eta_sec"] = int(round(rem / rate)) if rate > 0.05 else None
            else:
                entry["rate_per_sec"] = 0.0
                entry["eta_sec"] = None
        else:
            p_idx = int(entry.get("phase_index") or 1)
            p_tot = max(1, int(entry.get("total_phases") or 1))
            entry["percent"] = round(min(95.0, ((p_idx - 0.5) / p_tot) * 100.0), 1)

        entry["updated_at"] = now_iso
        entry["updated_epoch"] = now_ep

        if event_zh or event_en:
            _push_event_unlocked(
                state,
                level="info",
                stage=str(entry.get("op_type") or "pipeline"),
                message_zh=event_zh or event_en or "",
                message_en=event_en or event_zh or "",
            )

        _atomic_save_state(path, state)
        _LAST_FLUSH_MONO[op_id] = mono


def finish_live_op(
    op_id: str | None,
    *,
    status: str = "completed",
    summary_zh: str = "",
    summary_en: str = "",
    metrics: dict[str, Any] | None = None,
) -> None:
    if not op_id:
        return
    now_ep = time.time()
    now_iso = datetime.now(timezone.utc).isoformat()

    with _TELEMETRY_LOCK:
        path = _state_file_path()
        state = _load_raw_state(path)
        ops = state.setdefault("operations", {})
        entry = ops.get(op_id)
        if entry is not None:
            entry["status"] = status
            if status == "completed":
                entry["percent"] = 100.0
                if entry.get("total"):
                    entry["current"] = entry["total"]
                entry["eta_sec"] = 0
            if summary_zh:
                entry["phase_zh"] = summary_zh
            if summary_en:
                entry["phase_en"] = summary_en
            if metrics:
                merged_m = dict(entry.get("metrics") or {})
                merged_m.update(metrics)
                entry["metrics"] = merged_m
            entry["updated_at"] = now_iso
            entry["updated_epoch"] = now_ep

        if summary_zh or summary_en:
            _push_event_unlocked(
                state,
                level="success" if status == "completed" else "error",
                stage=str((entry or {}).get("op_type") or "pipeline"),
                message_zh=summary_zh or summary_en,
                message_en=summary_en or summary_zh,
            )
        _atomic_save_state(path, state)
        _LAST_FLUSH_MONO.pop(op_id, None)


def set_live_sources_batch(sources_meta: list[dict[str, Any]], status: str = "fetching") -> None:
    """Mark a batch of harvester sources as actively `fetching` at the start of a sweep."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with _TELEMETRY_LOCK:
        path = _state_file_path()
        state = _load_raw_state(path)
        src_map = state.setdefault("sources", {})
        for s in sources_meta:
            sid = str(s.get("id") or s.get("source_id") or "")
            if not sid:
                continue
            src_map[sid] = {
                "source_id": sid,
                "source_name": s.get("name") or sid,
                "family": s.get("family", "custom"),
                "kind": s.get("kind", ""),
                "status": status,
                "items_fetched": 0,
                "elapsed_ms": 0,
                "error_message": None,
                "updated_at": now_iso,
            }
        _atomic_save_state(path, state)


def update_live_source_status(
    source_id: str,
    *,
    source_name: str,
    family: str = "custom",
    status: str = "ok",
    items_fetched: int = 0,
    elapsed_ms: int = 0,
    error_message: str | None = None,
    cursor: dict[str, Any] | None = None,
) -> None:
    now_iso = datetime.now(timezone.utc).isoformat()
    with _TELEMETRY_LOCK:
        path = _state_file_path()
        state = _load_raw_state(path)
        src_map = state.setdefault("sources", {})
        src_map[source_id] = {
            "source_id": source_id,
            "source_name": source_name,
            "family": family,
            "status": status,
            "items_fetched": items_fetched,
            "elapsed_ms": elapsed_ms,
            "error_message": error_message,
            "cursor": cursor or {},
            "updated_at": now_iso,
        }
        lvl = "error" if status == "error" else "info"
        msg_zh = (
            f"[{source_name}] 抓取失败: {error_message}"
            if status == "error"
            else f"[{source_name}] 拉取 {items_fetched} 篇 ({elapsed_ms}ms)"
        )
        msg_en = (
            f"[{source_id}] Error: {error_message}"
            if status == "error"
            else f"[{source_id}] Fetched {items_fetched} items ({elapsed_ms}ms)"
        )
        _push_event_unlocked(state, level=lvl, stage="harvest", message_zh=msg_zh, message_en=msg_en)
        _atomic_save_state(path, state)


def append_live_event(
    *,
    stage: str,
    message_zh: str,
    message_en: str,
    level: str = "info",
) -> None:
    with _TELEMETRY_LOCK:
        path = _state_file_path()
        state = _load_raw_state(path)
        _push_event_unlocked(state, level=level, stage=stage, message_zh=message_zh, message_en=message_en)
        _atomic_save_state(path, state)


def _push_event_unlocked(
    state: dict[str, Any],
    *,
    level: str,
    stage: str,
    message_zh: str,
    message_en: str,
) -> None:
    evts: list[dict[str, Any]] = list(state.get("events") or [])
    evts.append(
        {
            "id": f"{int(time.time() * 1000)}-{len(evts) % 1000}",
            "ts": datetime.now(timezone.utc).isoformat(),
            "pid": os.getpid(),
            "level": level,
            "stage": stage,
            "message_zh": message_zh[:260],
            "message_en": message_en[:260],
        }
    )
    if len(evts) > MAX_EVENTS:
        evts = evts[-MAX_EVENTS:]
    state["events"] = evts


def read_live_telemetry_snapshot() -> dict[str, Any]:
    """Read cross-process live operations, source statuses, and recent activity ring buffer."""
    now_ep = time.time()
    with _TELEMETRY_LOCK:
        path = _state_file_path()
        state = _load_raw_state(path)
        ops = _prune_stale_ops(state.get("operations", {}), now_ep)
        if len(ops) != len(state.get("operations", {})):
            state["operations"] = ops
            _atomic_save_state(path, state)

    op_list = sorted(
        ops.values(),
        key=lambda x: (0 if x.get("status") == "running" else 1, -float(x.get("started_epoch") or 0.0)),
    )
    for item in op_list:
        started_ep = float(item.get("started_epoch") or now_ep)
        item["elapsed_sec"] = max(0, int(round(now_ep - started_ep)))

    events = list(reversed(state.get("events") or []))
    return {
        "active_count": sum(1 for o in op_list if o.get("status") == "running"),
        "operations": op_list,
        "live_sources": state.get("sources") or {},
        "events": events,
        "updated_at": state.get("updated_at"),
    }
