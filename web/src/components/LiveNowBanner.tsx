"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Activity, ArrowRight, CheckCircle2, Loader2, Radio } from "lucide-react";
import { apiFetch, LiveMissionControlResponse, LiveOperationItem } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";

function fmtNum(n: number): string {
  return n.toLocaleString("en-US");
}

function fmtSec(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || sec < 0) return "--";
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

/**
 * Compact global live status pill for AppShell sidebar rail + full banner for /pipeline.
 * Polls `/api/monitor/live` adaptively (1.8s while active, 6s while idle) so background
 * CLI, Worker, or Scheduled 25k+ paper jobs are always surfaced immediately anywhere in the app.
 */
export function SidebarLiveActivityPill({
  collapsed,
  onActiveChange,
}: {
  collapsed: boolean;
  onActiveChange?: (activeCount: number, queuedCount: number) => void;
}) {
  const { locale, l } = useWorkbench();
  const [snap, setSnap] = useState<LiveMissionControlResponse | null>(null);
  const prevBusyRef = useRef(false);

  const poll = useCallback(async () => {
    try {
      const res = await apiFetch<LiveMissionControlResponse>("/api/monitor/live");
      setSnap(res);
      const runningCnt = res.live.active_count + res.queue.counts.running;
      const queuedCnt = res.queue.counts.queued;
      onActiveChange?.(runningCnt, queuedCnt);

      const nowBusy = res.busy || runningCnt > 0;
      if (prevBusyRef.current && !nowBusy) {
        window.dispatchEvent(new CustomEvent("observatory:refresh"));
      }
      prevBusyRef.current = nowBusy;
    } catch {
      // ignore offline transient
    }
  }, [onActiveChange]);

  useEffect(() => {
    poll();
    const isActive = Boolean(
      snap?.busy || (snap?.live.active_count ?? 0) > 0 || (snap?.queue.counts.queued ?? 0) > 0
    );
    const timer = setInterval(poll, isActive ? 1800 : 6000);
    return () => clearInterval(timer);
  }, [poll, snap?.busy, snap?.live.active_count, snap?.queue.counts.queued]);

  const runningOp: LiveOperationItem | undefined = snap?.live.operations.find(
    (o) => o.status === "running"
  );
  const queuedCount = snap?.queue.counts.queued ?? 0;

  if (!runningOp && !snap?.busy && queuedCount === 0) {
    return null;
  }

  if (collapsed) {
    return (
      <Link
        href="/ops"
        title={
          runningOp
            ? `${locale === "zh" ? runningOp.phase_zh : runningOp.phase_en} (${runningOp.percent}%)`
            : l("查看实时运行监控", "Open Live Monitor")
        }
        className="mx-auto mb-1.5 flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--accent-terracotta)]/40 bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)] transition-all hover:scale-105"
      >
        <Loader2 className="h-4 w-4 animate-spin" />
      </Link>
    );
  }

  return (
    <Link
      href="/ops"
      className="mb-1.5 block rounded-xl border border-[var(--accent-terracotta)]/35 bg-[var(--accent-terracotta-soft)]/75 px-2.5 py-2 text-[11px] transition-all hover:border-[var(--accent-terracotta)]"
    >
      <div className="flex items-center justify-between gap-1.5">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--accent-terracotta)] truncate">
          <Radio className="h-3 w-3 animate-pulse shrink-0" />
          <span className="truncate">
            {runningOp
              ? locale === "zh"
                ? runningOp.title_zh
                : runningOp.title_en
              : l("后台队列执行中", "Worker Active")}
          </span>
        </span>
        {runningOp && (
          <span className="font-mono text-[10.5px] font-semibold text-[var(--ink-primary)] shrink-0">
            {runningOp.percent.toFixed(0)}%
          </span>
        )}
      </div>

      {runningOp && (
        <>
          <div className="mt-1 truncate text-[10.5px] text-[var(--ink-secondary)]">
            {locale === "zh" ? runningOp.phase_zh : runningOp.phase_en}
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]/80">
            <div
              className="h-full rounded-full bg-[var(--accent-terracotta)] transition-[width] duration-300"
              style={{ width: `${Math.max(4, runningOp.percent)}%` }}
            />
          </div>
          <div className="mt-1 flex items-center justify-between font-mono text-[9.5px] text-[var(--ink-muted)]">
            <span>
              {runningOp.total > 0
                ? `${fmtNum(runningOp.current)} / ${fmtNum(runningOp.total)}`
                : `${fmtSec(runningOp.elapsed_sec)}`}
            </span>
            <span>
              {runningOp.rate_per_sec > 0 ? `${runningOp.rate_per_sec}/s` : ""}
              {runningOp.eta_sec !== null ? ` · ETA ${fmtSec(runningOp.eta_sec)}` : ""}
            </span>
          </div>
        </>
      )}
      {!runningOp && queuedCount > 0 && (
        <div className="mt-0.5 font-mono text-[10px] text-[var(--ink-secondary)]">
          {l(`${queuedCount} 个任务排队待执行 →`, `${queuedCount} jobs queued →`)}
        </div>
      )}
    </Link>
  );
}

export function PipelineLiveNowStrip() {
  const { locale, l } = useWorkbench();
  const [snap, setSnap] = useState<LiveMissionControlResponse | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await apiFetch<LiveMissionControlResponse>("/api/monitor/live");
        if (active) setSnap(res);
      } catch {}
    };
    load();
    const timer = setInterval(load, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  if (!snap) return null;
  const activeOps = snap.live.operations.filter((o) => o.status === "running");
  const recentDone = snap.live.operations.find((o) => o.status !== "running");

  return (
    <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-4 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {activeOps.length > 0 || snap.busy ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-terracotta-soft)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--accent-terracotta)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {l(`实时运行中 (${activeOps.length || 1})`, `LIVE RUNNING (${activeOps.length || 1})`)}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-sage-soft)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--accent-sage)]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {l("全链路就绪 · 空闲监听", "IDLE · READY")}
            </span>
          )}

          <div className="min-w-0 text-xs text-[var(--ink-secondary)] truncate">
            {activeOps[0] ? (
              <span className="font-medium text-[var(--ink-primary)]">
                {locale === "zh" ? activeOps[0].phase_zh : activeOps[0].phase_en}
                {activeOps[0].total > 0 && (
                  <span className="ml-2 font-mono text-[var(--accent-terracotta)]">
                    ({fmtNum(activeOps[0].current)} / {fmtNum(activeOps[0].total)} · {activeOps[0].percent}%)
                  </span>
                )}
              </span>
            ) : recentDone ? (
              <span>
                {locale === "zh" ? recentDone.phase_zh : recentDone.phase_en}
              </span>
            ) : (
              <span>
                {l(
                  `全库 ${fmtNum(snap.stages.active_papers)} 篇文献 · 向量索引 ${fmtNum(snap.stages.vectors_count)} · Silver 湖 ${fmtNum(snap.stages.silver_rows)} · 队列待处理 ${snap.queue.counts.queued}`,
                  `${fmtNum(snap.stages.active_papers)} active papers · ${fmtNum(snap.stages.vectors_count)} vectors · ${fmtNum(snap.stages.silver_rows)} Silver rows · ${snap.queue.counts.queued} queued`
                )}
              </span>
            )}
          </div>
        </div>

        <Link
          href="/ops"
          className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--ink-primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--bg-canvas)] hover:opacity-90 transition-opacity"
        >
          <Activity className="h-3.5 w-3.5" />
          <span>{l("打开全屏实时监控台", "Open Live Mission Control")}</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {activeOps[0] && (
        <div className="mt-3 space-y-1.5">
          <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div
              className="h-full rounded-full bg-[var(--accent-terracotta)] transition-[width] duration-300"
              style={{ width: `${Math.max(3, activeOps[0].percent)}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[var(--ink-muted)]">
            <span className="truncate">
              {activeOps[0].current_item || `PID ${activeOps[0].pid}`}
            </span>
            <span>
              {activeOps[0].rate_per_sec > 0 ? `${activeOps[0].rate_per_sec} items/s · ` : ""}
              {l("已运行", "Elapsed")} {fmtSec(activeOps[0].elapsed_sec)}
              {activeOps[0].eta_sec !== null ? ` · ETA ${fmtSec(activeOps[0].eta_sec)}` : ""}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
