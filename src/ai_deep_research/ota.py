from __future__ import annotations

import json
import logging
import os
import platform
import shutil
import signal
import socket
import sqlite3
import subprocess
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

BOOT_MONOTONIC = time.monotonic()
BOOT_UTC = datetime.now(timezone.utc).isoformat()
_OTA_LOCK = threading.Lock()


def _run_cmd(
    args: list[str],
    *,
    cwd: Path | None = None,
    timeout: int = 45,
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        args,
        cwd=str(cwd) if cwd else None,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )


def get_git_revision_info(repo_root: Path, default_branch: str = "main") -> dict[str, Any]:
    branch_res = _run_cmd(["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=repo_root, timeout=5)
    sha_res = _run_cmd(["git", "rev-parse", "HEAD"], cwd=repo_root, timeout=5)
    log_res = _run_cmd(
        ["git", "log", "-1", "--format=%s%n%cI%n%an"],
        cwd=repo_root,
        timeout=5,
    )
    status_res = _run_cmd(["git", "status", "--porcelain", "-uno"], cwd=repo_root, timeout=5)

    sha = sha_res.stdout.strip() if sha_res.returncode == 0 else "unknown"
    branch = branch_res.stdout.strip() if branch_res.returncode == 0 else default_branch
    lines = (log_res.stdout or "").splitlines()
    subject = lines[0] if len(lines) >= 1 else ""
    commit_time = lines[1] if len(lines) >= 2 else ""
    author = lines[2] if len(lines) >= 3 else ""

    return {
        "branch": branch,
        "sha": sha,
        "short_sha": sha[:7] if sha != "unknown" else "unknown",
        "subject": subject,
        "commit_time": commit_time,
        "author": author,
        "dirty": bool(status_res.stdout.strip()) if status_res.returncode == 0 else False,
    }


def detect_tailscale_identity(api_port: int = 8000) -> dict[str, Any]:
    """Detect Tailscale MagicDNS name & 100.x IP on Mac mini / Linux host if Tailscale is running."""
    candidates = [
        shutil.which("tailscale"),
        "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
        "/usr/local/bin/tailscale",
        "/opt/homebrew/bin/tailscale",
    ]
    ts_bin = next((c for c in candidates if c and Path(c).exists()), None)
    if not ts_bin:
        return {"installed": False, "connected": False}

    try:
        res = _run_cmd([ts_bin, "status", "--json"], timeout=4)
        if res.returncode != 0 or not res.stdout.strip():
            return {"installed": True, "connected": False}
        data = json.loads(res.stdout)
        backend_state = str(data.get("BackendState") or "")
        self_node = data.get("Self") or {}
        dns_name = str(self_node.get("DNSName") or "").rstrip(".")
        ips = self_node.get("TailscaleIPs") or []
        ipv4 = next((ip for ip in ips if "." in ip), ips[0] if ips else "")
        host_short = dns_name.split(".")[0] if dns_name else ""
        endpoint = (
            f"http://{dns_name}:{api_port}"
            if dns_name
            else (f"http://{ipv4}:{api_port}" if ipv4 else "")
        )
        return {
            "installed": True,
            "connected": backend_state == "Running",
            "backend_state": backend_state,
            "dns_name": dns_name,
            "short_host": host_short,
            "ipv4": ipv4,
            "recommended_endpoint": endpoint,
        }
    except Exception:
        return {"installed": True, "connected": False}


def create_sqlite_hot_backup(
    db_file: Path,
    backup_dir: Path,
    tag: str,
    *,
    keep_last: int = 5,
) -> Path | None:
    """Online atomic SQLite WAL backup using sqlite3.Connection.backup()."""
    if not db_file.exists():
        return None
    backup_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    dest = backup_dir / f"research-{tag[:7]}-{ts}.db"

    src_conn = sqlite3.connect(str(db_file), timeout=15.0)
    dst_conn = sqlite3.connect(str(dest))
    try:
        with dst_conn:
            src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()

    backups = sorted(backup_dir.glob("research-*.db"), key=lambda p: p.stat().st_mtime, reverse=True)
    for stale in backups[keep_last:]:
        try:
            stale.unlink()
        except OSError:
            pass
    return dest


def list_sqlite_backups(backup_dir: Path) -> list[dict[str, Any]]:
    if not backup_dir.exists():
        return []
    out: list[dict[str, Any]] = []
    for p in sorted(backup_dir.glob("research-*.db"), key=lambda f: f.stat().st_mtime, reverse=True):
        st = p.stat()
        out.append(
            {
                "filename": p.name,
                "size_mb": round(st.st_size / (1024 * 1024), 2),
                "created_at": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat(),
            }
        )
    return out


def check_remote_git_updates(repo_root: Path, branch: str = "main") -> dict[str, Any]:
    """Fetch `origin/<branch>` and inspect incoming commits without mutating working tree."""
    cur = get_git_revision_info(repo_root, branch)
    fetch_res = _run_cmd(["git", "fetch", "origin", branch, "--quiet"], cwd=repo_root, timeout=25)
    if fetch_res.returncode != 0:
        return {
            "checked": False,
            "error": (fetch_res.stderr or fetch_res.stdout or "git fetch failed").strip()[:240],
            "update_available": False,
            "current_sha": cur["sha"],
            "current_short_sha": cur["short_sha"],
            "remote_sha": cur["sha"],
            "remote_short_sha": cur["short_sha"],
            "behind_count": 0,
            "ahead_count": 0,
            "changelog": [],
        }

    rem_res = _run_cmd(["git", "rev-parse", f"origin/{branch}"], cwd=repo_root, timeout=5)
    remote_sha = rem_res.stdout.strip() if rem_res.returncode == 0 else cur["sha"]

    counts_res = _run_cmd(
        ["git", "rev-list", "--left-right", "--count", f"HEAD...origin/{branch}"],
        cwd=repo_root,
        timeout=5,
    )
    ahead_count, behind_count = 0, 0
    if counts_res.returncode == 0 and counts_res.stdout.strip():
        parts = counts_res.stdout.strip().split()
        if len(parts) == 2:
            ahead_count, behind_count = int(parts[0]), int(parts[1])

    changelog: list[dict[str, str]] = []
    if behind_count > 0:
        log_res = _run_cmd(
            [
                "git",
                "log",
                f"HEAD..origin/{branch}",
                "-n",
                "15",
                "--format=%H%x1f%s%x1f%an%x1f%cI",
            ],
            cwd=repo_root,
            timeout=8,
        )
        if log_res.returncode == 0:
            for line in log_res.stdout.splitlines():
                segs = line.split("\x1f")
                if len(segs) == 4:
                    changelog.append(
                        {
                            "sha": segs[0][:7],
                            "subject": segs[1],
                            "author": segs[2],
                            "date": segs[3],
                        }
                    )

    return {
        "checked": True,
        "branch": branch,
        "update_available": behind_count > 0,
        "current_sha": cur["sha"],
        "current_short_sha": cur["short_sha"],
        "remote_sha": remote_sha,
        "remote_short_sha": remote_sha[:7],
        "behind_count": behind_count,
        "ahead_count": ahead_count,
        "dirty": cur["dirty"],
        "changelog": changelog,
        "checked_at": datetime.now(timezone.utc).isoformat(),
    }


def schedule_graceful_daemon_restart(delay_sec: float = 0.9) -> None:
    """Send SIGTERM to current process after HTTP response flushes; macOS launchd KeepAlive respawns immediately."""
    pid = os.getpid()

    def _terminate() -> None:
        logger.info("Principia OTA: triggering graceful SIGTERM restart on PID %d", pid)
        os.kill(pid, signal.SIGTERM)

    t = threading.Timer(delay_sec, _terminate)
    t.daemon = True
    t.start()


def perform_transactional_ota_update(
    repo_root: Path,
    *,
    branch: str = "main",
    sqlite_db_path: Path | None = None,
    restart_daemon: bool = True,
) -> dict[str, Any]:
    """
    Transactional Over-The-Air backend self-update for always-on Mac mini daemon:
      1. Hot-backup SQLite DB into `data/backups/`
      2. Fast-forward pull `origin/<branch>`
      3. Sync Python environment via `uv sync`
      4. Validate FastAPI app import before restarting; auto-rollback `git reset --hard` on failure!
      5. Trigger graceful `SIGTERM` so `launchd` respawns the new release seamlessly.
    """
    if not _OTA_LOCK.acquire(blocking=False):
        return {"ok": False, "status": "busy", "message": "Another OTA update is already running."}

    try:
        before = get_git_revision_info(repo_root, branch)
        prev_sha = before["sha"]
        check = check_remote_git_updates(repo_root, branch)
        if not check.get("checked"):
            return {"ok": False, "status": "fetch_failed", "message": check.get("error", "git fetch failed")}

        if check["behind_count"] == 0:
            return {
                "ok": True,
                "status": "up_to_date",
                "from_sha": before["short_sha"],
                "to_sha": before["short_sha"],
                "restarting": False,
                "message": "Backend is already at the latest commit.",
            }

        backup_path: Path | None = None
        if sqlite_db_path and sqlite_db_path.exists():
            backup_path = create_sqlite_hot_backup(
                sqlite_db_path,
                sqlite_db_path.parent / "backups",
                prev_sha,
            )

        pull_res = _run_cmd(["git", "merge", "--ff-only", f"origin/{branch}"], cwd=repo_root, timeout=30)
        if pull_res.returncode != 0:
            return {
                "ok": False,
                "status": "merge_conflict",
                "from_sha": before["short_sha"],
                "message": (pull_res.stderr or pull_res.stdout or "Fast-forward merge failed").strip()[:300],
            }

        uv_bin = shutil.which("uv") or str(Path.home() / ".local" / "bin" / "uv")
        if Path(uv_bin).exists() or shutil.which("uv"):
            sync_res = _run_cmd([uv_bin, "sync"], cwd=repo_root, timeout=120)
            if sync_res.returncode != 0:
                _run_cmd(["git", "reset", "--hard", prev_sha], cwd=repo_root, timeout=15)
                return {
                    "ok": False,
                    "status": "rolled_back",
                    "from_sha": before["short_sha"],
                    "message": f"uv sync failed; rolled back cleanly: {(sync_res.stderr or '')[:240]}",
                }

            verify_res = _run_cmd(
                [uv_bin, "run", "python", "-c", "import ai_deep_research.api.app"],
                cwd=repo_root,
                timeout=25,
            )
            if verify_res.returncode != 0:
                _run_cmd(["git", "reset", "--hard", prev_sha], cwd=repo_root, timeout=15)
                return {
                    "ok": False,
                    "status": "rolled_back",
                    "from_sha": before["short_sha"],
                    "message": f"Post-update sanity check failed; rolled back to {before['short_sha']}: {(verify_res.stderr or '')[:240]}",
                }

        after = get_git_revision_info(repo_root, branch)
        if restart_daemon:
            schedule_graceful_daemon_restart(delay_sec=0.9)

        return {
            "ok": True,
            "status": "restarting" if restart_daemon else "updated",
            "from_sha": before["short_sha"],
            "to_sha": after["short_sha"],
            "commits_applied": check["behind_count"],
            "changelog": check["changelog"],
            "backup_file": backup_path.name if backup_path else None,
            "restarting": restart_daemon,
        }
    finally:
        _OTA_LOCK.release()


def get_host_summary(node_name_override: str = "") -> dict[str, Any]:
    hostname = socket.gethostname()
    return {
        "node_name": node_name_override.strip() or hostname,
        "hostname": hostname,
        "os": platform.system(),
        "os_release": platform.release(),
        "arch": platform.machine(),
        "python_version": platform.python_version(),
        "pid": os.getpid(),
        "boot_utc": BOOT_UTC,
        "uptime_sec": int(time.monotonic() - BOOT_MONOTONIC),
    }
