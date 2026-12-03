"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  FileCode2,
  GitFork,
  Globe,
  HardDrive,
  Layers,
  Loader2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Server,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  XCircle,
  Zap,
} from "lucide-react";
import {
  apiFetch,
  LiveMissionControlResponse,
  LiveOperationItem,
  paperHref,
} from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta, PILLARS } from "@/lib/pillars";
import { InlineMathText } from "@/components/MarkdownMath";

type PollMode = "fast" | "relaxed" | "paused";
type MonitorTab = "stream" | "sources" | "queue" | "arrivals";

function fmtNum(n: number | undefined | null): string {
  return (n ?? 0).toLocaleString("en-US");
}

function fmtDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || sec < 0) return "--";
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (m < 60) return `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function fmtUptime(sec: number): string {
  if (!sec || sec <= 0) return "--";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function fmtClock(iso: string | null | undefined): string {
  if (!iso) return "--:--:--";
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "--:--:--";
  }
}

const HARVEST_PHASES = [
  { idx: 1, zh: "多源并发抓取", en: "Source Fetch" },
  { idx: 2, zh: "四阶实体去重", en: "4-Stage ER" },
  { idx: 3, zh: "SQLite 批量入库", en: "WAL Upsert" },
  { idx: 4, zh: "双语合并对齐", en: "EN×ZH Align" },
  { idx: 5, zh: "Silver 数据湖", en: "Silver Parquet" },
  { idx: 6, zh: "Float16 向量库", en: "SIMD Vectors" },
];

export default function LiveMissionControlPage() {
  const { locale, l } = useWorkbench();
  const [data, setData] = useState<LiveMissionControlResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [pollMode, setPollMode] = useState<PollMode>("fast");
  const [activeTab, setActiveTab] = useState<MonitorTab>("stream");
  const [dispatching, setDispatching] = useState<string | null>(null);
  const [streamFilter, setStreamFilter] = useState<"all" | "harvest" | "ai" | "errors">("all");
  const [sourceFilter, setSourceFilter] = useState<"all" | "fetching" | "cursors" | "errors">("all");
  const [sourceSearch, setSourceSearch] = useState("");

  const fetchSnapshot = useCallback(async () => {
    try {
      const res = await apiFetch<LiveMissionControlResponse>("/api/monitor/live");
      setData(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSnapshot();
  }, [fetchSnapshot]);

  useEffect(() => {
    if (pollMode === "paused") return;
    const ms = pollMode === "fast" ? 1500 : 5000;
    const timer = setInterval(fetchSnapshot, ms);
    return () => clearInterval(timer);
  }, [pollMode, fetchSnapshot]);

  const handleEnqueueJob = async (
    jobType: string,
    payload: Record<string, unknown> = {},
    executeImmediately = false
  ) => {
    setDispatching(jobType);
    try {
      await apiFetch("/api/pipeline/jobs", {
        method: "POST",
        body: JSON.stringify({
          job_type: jobType,
          payload,
          priority: 70,
          execute_immediately: executeImmediately,
        }),
      });
      await fetchSnapshot();
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
    } finally {
      setDispatching(null);
    }
  };

  const handleCancelJob = async (jobId: number) => {
    await apiFetch(`/api/monitor/jobs/${jobId}/cancel`, { method: "POST" });
    await fetchSnapshot();
  };

  const handleClearFinished = async () => {
    await apiFetch("/api/monitor/jobs/clear-finished", { method: "POST" });
    await fetchSnapshot();
  };

  const runningOps = useMemo(
    () => (data?.live.operations || []).filter((o) => o.status === "running"),
    [data?.live.operations]
  );
  const recentOps = useMemo(
    () => (data?.live.operations || []).filter((o) => o.status !== "running").slice(0, 2),
    [data?.live.operations]
  );

  const filteredEvents = useMemo(() => {
    const evts = data?.live.events || [];
    if (streamFilter === "all") return evts;
    if (streamFilter === "errors") {
      return evts.filter((e) => e.level === "error" || e.level === "warn");
    }
    if (streamFilter === "harvest") {
      return evts.filter((e) => e.stage === "harvest" || e.stage === "vector_index");
    }
    return evts.filter((e) =>
      ["enrich", "llm_distill", "deep_read", "graph_evolve"].includes(e.stage)
    );
  }, [data?.live.events, streamFilter]);

  const filteredSources = useMemo(() => {
    const list = data?.sources || [];
    const q = sourceSearch.trim().toLowerCase();
    return list.filter((s) => {
      if (sourceFilter === "fetching" && s.status !== "fetching") return false;
      if (sourceFilter === "errors" && s.status !== "error") return false;
      if (
        sourceFilter === "cursors" &&
        Object.values(s.cursor || {}).every((v) => !v || v <= 1)
      ) {
        return false;
      }
      if (q && !`${s.name} ${s.name_en} ${s.source_id} ${s.kind}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [data?.sources, sourceFilter, sourceSearch]);

  if (loading && !data) {
    return (
      <div className="flex h-screen items-center justify-center text-sm text-[var(--ink-muted)]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--accent-terracotta)]" />
        {l("正在连接实时遥测总线...", "Connecting to Live Telemetry Bus...")}
      </div>
    );
  }

  if (!data) return null;

  const { stages, queue, system } = data;
  const activeTotal = Math.max(1, stages.active_papers);
  const ftsPct = Math.min(100, Math.round((stages.fts5_rows / activeTotal) * 1000) / 10);
  const vecPct = Math.min(100, Math.round((stages.vectors_count / activeTotal) * 1000) / 10);
  const silverPct = Math.min(100, Math.round((stages.silver_rows / activeTotal) * 1000) / 10);
  const enrichPct = Math.min(100, Math.round((stages.enriched_count / activeTotal) * 1000) / 10);
  const cpuUtilPct = Math.min(
    100,
    Math.round(((system.load_avg[0] || 0) / Math.max(1, system.cpu_cores)) * 100)
  );
  const fetchingSourcesCount = data.sources.filter((s) => s.status === "fetching").length;
  const erroredSourcesCount = data.sources.filter((s) => s.status === "error").length;

  return (
    <div className="h-screen overflow-y-auto">
      <div className="mx-auto max-w-[1480px] px-5 py-6 sm:px-8 space-y-5">
        {/* Top Command Header */}
        <header className="flex flex-col gap-4 border-b border-[var(--border-hairline)] pb-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              {data.busy || runningOps.length > 0 ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-terracotta)]/40 bg-[var(--accent-terracotta-soft)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent-terracotta)]">
                  <Radio className="h-3.5 w-3.5 animate-pulse" />
                  {l(
                    `正在执行任务 (${runningOps.length || queue.counts.running || 1})`,
                    `LIVE ACTIVE (${runningOps.length || queue.counts.running || 1})`
                  )}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-sage)]/35 bg-[var(--accent-sage-soft)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent-sage)]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {l("全管线就绪 · 实时监听", "IDLE · WATCHING")}
                </span>
              )}
              <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                {system.node_name} · {system.db_backend} · {fmtClock(data.server_time)}
              </span>
            </div>

            <h1 className="font-serif-editorial text-2xl sm:text-[26px] font-semibold tracking-tight text-[var(--ink-primary)]">
              {l(
                "全局实时运行监控台 (Live Mission Control)",
                "Live Research Engine Mission Control"
              )}
            </h1>
            <p className="text-xs text-[var(--ink-secondary)]">
              {l(
                "跨进程实时追踪万篇级文献采集、四阶实体去重、SQLite WAL 写入、Silver 数据湖、Float16 向量索引与 AI 精读队列状态",
                "Real-time cross-process visibility across 25k+ paper harvesting, 4-stage ER, SQLite WAL, Silver Parquet, Float16 vectors & AI worker queues"
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Polling Cadence Segmented Control */}
            <div className="inline-flex items-center rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-0.5 font-mono text-[11px]">
              {(
                [
                  { id: "fast", zh: "1.5s 实时", en: "1.5s Live" },
                  { id: "relaxed", zh: "5s 巡检", en: "5s Poll" },
                  { id: "paused", zh: "暂停", en: "Paused" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPollMode(m.id)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition-all ${
                    pollMode === m.id
                      ? "bg-[var(--ink-primary)] font-semibold text-[var(--bg-canvas)]"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  {m.id === "paused" ? (
                    <Pause className="h-3 w-3" />
                  ) : (
                    <Play className="h-2.5 w-2.5" />
                  )}
                  <span>{locale === "zh" ? m.zh : m.en}</span>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={fetchSnapshot}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)] hover:border-[var(--ink-primary)] transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{l("刷新", "Refresh")}</span>
            </button>

            <Link
              href="/pipeline"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)] hover:border-[var(--accent-terracotta)] transition-colors"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--accent-terracotta)]" />
              <span>{l("管线配额与信源设置", "Pipeline Config")}</span>
            </Link>
          </div>
        </header>

        {/* HERO: What Is Happening Right Now */}
        <section className="space-y-3">
          {runningOps.length > 0 ? (
            runningOps.map((op: LiveOperationItem) => (
              <div
                key={op.op_id}
                className="rounded-2xl border border-[var(--accent-terracotta)]/45 bg-[var(--bg-elevated)] p-4 sm:p-5 shadow-sm space-y-3.5"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-terracotta-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent-terracotta)] uppercase">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        {op.op_type}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                        PID {op.pid} · {l("已耗时", "Elapsed")} {fmtDuration(op.elapsed_sec)}
                      </span>
                      {op.rate_per_sec > 0 && (
                        <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--ink-primary)]">
                          ⚡ {op.rate_per_sec} {l("项/秒", "items/s")}
                        </span>
                      )}
                      {op.eta_sec !== null && (
                        <span className="rounded-md bg-[var(--accent-amber-soft)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--accent-amber)]">
                          ETA ~{fmtDuration(op.eta_sec)}
                        </span>
                      )}
                    </div>

                    <h2 className="font-serif-editorial text-lg font-semibold text-[var(--ink-primary)]">
                      {locale === "zh" ? op.title_zh : op.title_en}
                    </h2>
                    <div className="text-xs font-medium text-[var(--accent-terracotta)]">
                      {locale === "zh" ? op.phase_zh : op.phase_en}
                    </div>
                  </div>

                  <div className="text-right font-mono shrink-0">
                    <div className="text-2xl font-bold text-[var(--ink-primary)]">
                      {op.percent.toFixed(1)}%
                    </div>
                    {op.total > 0 && (
                      <div className="text-[11px] text-[var(--ink-secondary)]">
                        {fmtNum(op.current)} / {fmtNum(op.total)}
                      </div>
                    )}
                  </div>
                </div>

                {/* 6-Phase Pipeline Stepper for Harvest */}
                {op.op_type === "harvest" && (
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6 pt-0.5">
                    {HARVEST_PHASES.map((ph) => {
                      const done = op.phase_index > ph.idx;
                      const current = op.phase_index === ph.idx;
                      return (
                        <div
                          key={ph.idx}
                          className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-mono transition-colors ${
                            current
                              ? "border-[var(--accent-terracotta)] bg-[var(--accent-terracotta-soft)] font-semibold text-[var(--accent-terracotta)]"
                              : done
                              ? "border-[var(--accent-sage)]/35 bg-[var(--accent-sage-soft)]/60 text-[var(--accent-sage)]"
                              : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--ink-muted)]"
                          }`}
                        >
                          {done ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          ) : current ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                          ) : (
                            <span className="inline-flex h-3.5 w-3.5 items-center justify-center text-[10px]">
                              {ph.idx}
                            </span>
                          )}
                          <span className="truncate">
                            {locale === "zh" ? ph.zh : ph.en}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Progress Bar */}
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent-terracotta)] transition-[width] duration-300"
                    style={{ width: `${Math.max(2, op.percent)}%` }}
                  />
                </div>

                {/* Current Item & Sub-Metrics */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-mono text-[11px] text-[var(--ink-secondary)] truncate max-w-2xl">
                    {op.current_item ? (
                      <>
                        <span className="text-[var(--ink-muted)]">
                          {l("当前处理：", "Current: ")}
                        </span>
                        <span className="text-[var(--ink-primary)] font-medium">
                          {op.current_item}
                        </span>
                      </>
                    ) : (
                      <span>{l("正在执行批处理计算...", "Executing batch compute...")}</span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    {Object.entries(op.metrics || {}).map(([k, v]) => (
                      <span
                        key={k}
                        className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--ink-secondary)]"
                      >
                        {k}: <strong className="text-[var(--ink-primary)]">{typeof v === "number" ? fmtNum(v) : v}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ))
          ) : (
            <div className="card-elevated rounded-2xl p-4 sm:p-5">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-[var(--ink-primary)]">
                      {l("当前无正在阻塞的重计算任务", "No Active Blocking Compute Right Now")}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                      ·{" "}
                      {queue.pipeline_config.auto_sync_enabled
                        ? l(
                            `后台定时巡检已开启 (每 ${queue.pipeline_config.auto_sync_interval_hours}h · ${queue.pipeline_config.scale_profile.toUpperCase()} · ${queue.pipeline_config.concurrency} 线程)`,
                            `Auto-Harvest ON (every ${queue.pipeline_config.auto_sync_interval_hours}h · ${queue.pipeline_config.scale_profile.toUpperCase()} · ${queue.pipeline_config.concurrency}x)`
                          )
                        : l("后台定时巡检未启用", "Scheduled Auto-Harvest OFF")}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--ink-secondary)]">
                    {recentOps[0]
                      ? `${l("最近完成：", "Just finished: ")}${
                          locale === "zh" ? recentOps[0].phase_zh : recentOps[0].phase_en
                        }`
                      : l(
                          "无论是终端 CLI、独立 Worker 进程还是网页端发起的大规模采集/富化/向量构建，一旦启动都会在此处毫秒级实时呈现进度与吞吐率。",
                          "Any harvest, ER deduplication, vector indexing, enrichment, or AI distillation started from CLI, Worker daemon, or Web will surface here automatically in real time."
                        )}
                  </p>
                </div>

                {/* Quick Async Dispatch Bar */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {(
                    [
                      {
                        id: "harvest",
                        zh: "入队全量采集",
                        en: "Queue Harvest",
                        payload: { scale_profile: queue.pipeline_config.scale_profile },
                      },
                      {
                        id: "enrich",
                        zh: "批量引文富化 (150)",
                        en: "Enrich Top 150",
                        payload: { limit: 150 },
                      },
                      {
                        id: "llm_distill",
                        zh: "AI 双语提炼",
                        en: "AI Distill Batch",
                        payload: { limit: 20 },
                      },
                      {
                        id: "graph_evolve",
                        zh: "重归纳演化图谱",
                        en: "Evolve Graphs",
                        payload: { trigger: "monitor_manual" },
                      },
                      {
                        id: "backup",
                        zh: "快照容灾备份",
                        en: "Vault Snapshot",
                        payload: {},
                      },
                    ] as const
                  ).map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      disabled={dispatching !== null}
                      onClick={() => handleEnqueueJob(btn.id, btn.payload, true)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--ink-primary)] hover:border-[var(--accent-terracotta)] hover:text-[var(--accent-terracotta)] disabled:opacity-50 transition-colors"
                    >
                      {dispatching === btn.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Zap className="h-3 w-3 text-[var(--accent-terracotta)]" />
                      )}
                      <span>{locale === "zh" ? btn.zh : btn.en}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* 6-Card 25k+ Corpus & Subsystem Coverage Parity Matrix */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {/* 1. Active OLTP Corpus */}
          <div className="card-elevated rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-mono text-[var(--ink-muted)]">
              <span>{l("有效文献主库", "ACTIVE CORPUS")}</span>
              <Database className="h-3.5 w-3.5 text-[var(--accent-terracotta)]" />
            </div>
            <div className="font-mono text-2xl font-semibold text-[var(--ink-primary)]">
              {fmtNum(stages.active_papers)}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div className="h-full w-full rounded-full bg-[var(--accent-terracotta)]" />
            </div>
            <div className="flex items-center justify-between font-mono text-[10.5px] text-[var(--ink-secondary)]">
              <span>
                {l(`拦截噪声 ${fmtNum(stages.quarantined_papers)}`, `${fmtNum(stages.quarantined_papers)} filtered`)}
              </span>
              <span>{system.db_size_mb} MB</span>
            </div>
          </div>

          {/* 2. FTS5 Full-Text Index */}
          <div className="card-elevated rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-mono text-[var(--ink-muted)]">
              <span>{l("FTS5 全文索引", "FTS5 INDEX")}</span>
              <Layers className="h-3.5 w-3.5 text-[var(--accent-sage)]" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-2xl font-semibold text-[var(--ink-primary)]">
                {fmtNum(stages.fts5_rows)}
              </span>
              <span className="font-mono text-xs font-semibold text-[var(--accent-sage)]">
                {ftsPct}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                className="h-full rounded-full bg-[var(--accent-sage)] transition-[width] duration-300"
                style={{ width: `${ftsPct}%` }}
              />
            </div>
            <div className="font-mono text-[10.5px] text-[var(--ink-secondary)]">
              {stages.fts5_rows === stages.active_papers
                ? l("✓ 与主库 100% 同步对齐", "✓ Exact OLTP parity")
                : l("正在同步倒排触发器...", "Syncing FTS5 triggers...")}
            </div>
          </div>

          {/* 3. Float16 SIMD Vector Store */}
          <div className="card-elevated rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-mono text-[var(--ink-muted)]">
              <span>{l("Float16 向量覆盖", "SIMD VECTORS")}</span>
              <Cpu className="h-3.5 w-3.5 text-[var(--accent-slate)]" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-2xl font-semibold text-[var(--ink-primary)]">
                {fmtNum(stages.vectors_count)}
              </span>
              <span className="font-mono text-xs font-semibold text-[var(--accent-slate)]">
                {vecPct}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                className="h-full rounded-full bg-[var(--accent-slate)] transition-[width] duration-300"
                style={{ width: `${vecPct}%` }}
              />
            </div>
            <div className="font-mono text-[10.5px] text-[var(--ink-secondary)]">
              {stages.vectors_count >= stages.active_papers
                ? l("✓ 全库毫秒级语义检索就绪", "✓ Full SIMD search ready")
                : l(
                    `待构建 ${fmtNum(Math.max(0, stages.active_papers - stages.vectors_count))} 条`,
                    `${fmtNum(Math.max(0, stages.active_papers - stages.vectors_count))} pending`
                  )}
            </div>
          </div>

          {/* 4. DuckDB Silver Parquet Lake */}
          <div className="card-elevated rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-mono text-[var(--ink-muted)]">
              <span>{l("Silver 列式数据湖", "SILVER PARQUET")}</span>
              <HardDrive className="h-3.5 w-3.5 text-[var(--accent-amber)]" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-2xl font-semibold text-[var(--ink-primary)]">
                {fmtNum(stages.silver_rows)}
              </span>
              <span className="font-mono text-xs font-semibold text-[var(--accent-amber)]">
                {silverPct}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                className="h-full rounded-full bg-[var(--accent-amber)] transition-[width] duration-300"
                style={{ width: `${silverPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between font-mono text-[10.5px] text-[var(--ink-secondary)]">
              <span>{(stages.silver_size_kb / 1024).toFixed(2)} MB</span>
              <span>Bronze: {stages.bronze_batches}</span>
            </div>
          </div>

          {/* 5. Scholarly & Code Enrichment */}
          <div className="card-elevated rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-mono text-[var(--ink-muted)]">
              <span>{l("多维引文/代码富化", "ENRICHED")}</span>
              <GitFork className="h-3.5 w-3.5 text-[var(--accent-sage)]" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-2xl font-semibold text-[var(--ink-primary)]">
                {fmtNum(stages.enriched_count)}
              </span>
              <span className="font-mono text-xs font-semibold text-[var(--ink-secondary)]">
                {enrichPct}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                className="h-full rounded-full bg-[var(--accent-sage)] transition-[width] duration-300"
                style={{ width: `${Math.max(2, enrichPct)}%` }}
              />
            </div>
            <div className="flex items-center justify-between font-mono text-[10.5px] text-[var(--ink-secondary)]">
              <span>{l(`开源 ${fmtNum(stages.code_backed_count)}`, `${fmtNum(stages.code_backed_count)} code`)}</span>
              <span>{l(`族谱边 ${fmtNum(stages.lineage_edges_count)}`, `${fmtNum(stages.lineage_edges_count)} edges`)}</span>
            </div>
          </div>

          {/* 6. AI Distillation & Deep-Read Monographs */}
          <div className="card-elevated rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-mono text-[var(--ink-muted)]">
              <span>{l("AI 蒸馏与精读手稿", "AI DISTILLED")}</span>
              <Sparkles className="h-3.5 w-3.5 text-[var(--accent-terracotta)]" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-2xl font-semibold text-[var(--ink-primary)]">
                {fmtNum(stages.llm_distilled_count)}
              </span>
              <span className="font-mono text-xs text-[var(--accent-terracotta)] font-semibold">
                +{fmtNum(stages.deep_reads_count)} {l("手稿", "reads")}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                className="h-full rounded-full bg-[var(--accent-terracotta)] transition-[width] duration-300"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      (queue.daily_llm_budget.used_today /
                        Math.max(1, queue.daily_llm_budget.daily_limit)) *
                        100
                    )
                  )}%`,
                }}
              />
            </div>
            <div className="flex items-center justify-between font-mono text-[10.5px] text-[var(--ink-secondary)]">
              <span>
                {queue.daily_llm_budget.vertex_ready
                  ? l("Gemini 已就绪", "Gemini Ready")
                  : l("离线启发式", "Offline Mode")}
              </span>
              <span>
                {l("今日配额", "Today")} {queue.daily_llm_budget.used_today}/{queue.daily_llm_budget.daily_limit}
              </span>
            </div>
          </div>
        </section>

        {/* Main 3-Column Split Telemetry Workspace */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left 8 Columns: Interactive 4-Tab Live Telemetry Console */}
          <div className="lg:col-span-8 space-y-3">
            {/* Tab Navigation */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    {
                      id: "stream",
                      icon: Terminal,
                      zh: `实时事件流 (${data.live.events.length})`,
                      en: `Live Event Stream (${data.live.events.length})`,
                    },
                    {
                      id: "sources",
                      icon: Globe,
                      zh: `采集信源与历史游标 (${data.sources.length})`,
                      en: `Sources & Cursors (${data.sources.length})`,
                      badge: fetchingSourcesCount > 0 ? `${fetchingSourcesCount} RUN` : erroredSourcesCount > 0 ? `${erroredSourcesCount} ERR` : undefined,
                    },
                    {
                      id: "queue",
                      icon: Layers,
                      zh: `异步任务队列 (${queue.jobs.length})`,
                      en: `Worker Queue (${queue.jobs.length})`,
                      badge: queue.counts.queued + queue.counts.running > 0 ? `${queue.counts.running}R/${queue.counts.queued}Q` : undefined,
                    },
                    {
                      id: "arrivals",
                      icon: Sparkles,
                      zh: "最新入库文献流",
                      en: "Live Arriving Papers",
                    },
                  ] as const
                ).map((t) => {
                  const Icon = t.icon;
                  const active = activeTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setActiveTab(t.id)}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-all ${
                        active
                          ? "bg-[var(--ink-primary)] text-[var(--bg-canvas)] shadow-2xs"
                          : "bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] border border-[var(--border-hairline)]"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{locale === "zh" ? t.zh : t.en}</span>
                      {"badge" in t && t.badge && (
                        <span className="rounded-full bg-[var(--accent-terracotta)] px-1.5 py-0.2 font-mono text-[9.5px] font-bold text-white">
                          {t.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* TAB 1: Live Event Stream */}
            {activeTab === "stream" && (
              <div className="card-elevated rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px]">
                    {(
                      [
                        { id: "all", zh: "全部事件", en: "All Events" },
                        { id: "harvest", zh: "采集与向量", en: "Harvest & Vectors" },
                        { id: "ai", zh: "富化与 AI 精读", en: "Enrich & AI" },
                        { id: "errors", zh: "异常与告警", en: "Warnings & Errors" },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setStreamFilter(f.id)}
                        className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                          streamFilter === f.id
                            ? "bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)] font-semibold"
                            : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                        }`}
                      >
                        {locale === "zh" ? f.zh : f.en}
                      </button>
                    ))}
                  </div>
                  <span className="font-mono text-[10.5px] text-[var(--ink-muted)]">
                    {l("跨 CLI / Worker / API 共享环形日志缓冲", "Shared CLI / Worker / API ring buffer")}
                  </span>
                </div>

                <div className="max-h-[520px] overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] divide-y divide-[var(--border-hairline)] font-mono text-[11.5px]">
                  {filteredEvents.length === 0 ? (
                    <div className="py-12 text-center text-xs text-[var(--ink-muted)]">
                      {l("暂无匹配运行事件，启动任意任务后将实时滚动输出", "No matching events yet — start any job to watch live logs")}
                    </div>
                  ) : (
                    filteredEvents.map((ev) => {
                      const dotColor =
                        ev.level === "error"
                          ? "bg-[#D14343]"
                          : ev.level === "warn"
                          ? "bg-[var(--accent-amber)]"
                          : ev.level === "success"
                          ? "bg-[var(--accent-sage)]"
                          : "bg-[var(--accent-slate)]";
                      return (
                        <div
                          key={ev.id}
                          className="flex items-start gap-2.5 px-3 py-2 hover:bg-[var(--bg-elevated)]/60 transition-colors"
                        >
                          <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dotColor}`} />
                          <span className="shrink-0 text-[10.5px] text-[var(--ink-muted)]">
                            {fmtClock(ev.ts)}
                          </span>
                          <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.2 text-[10px] text-[var(--ink-secondary)] uppercase">
                            {ev.stage}
                          </span>
                          <span className="min-w-0 flex-1 text-[var(--ink-primary)] break-words">
                            {locale === "zh" ? ev.message_zh : ev.message_en}
                          </span>
                          <span className="shrink-0 text-[10px] text-[var(--ink-muted)]">
                            PID:{ev.pid}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: 25+ Harvester Source Matrix & Watermark Cursors */}
            {activeTab === "sources" && (
              <div className="card-elevated rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {(
                      [
                        { id: "all", zh: "全部信源", en: "All Sources" },
                        { id: "fetching", zh: "正在抓取", en: "Currently Fetching" },
                        { id: "cursors", zh: "含深挖游标进度", en: "Active Backfill Cursors" },
                        { id: "errors", zh: "抓取异常", en: "Errors" },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setSourceFilter(f.id)}
                        className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                          sourceFilter === f.id
                            ? "bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)] font-semibold"
                            : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                        }`}
                      >
                        {locale === "zh" ? f.zh : f.en}
                      </button>
                    ))}
                  </div>

                  <input
                    type="text"
                    value={sourceSearch}
                    onChange={(e) => setSourceSearch(e.target.value)}
                    placeholder={l("搜索信源名称或类型...", "Filter sources...")}
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--ink-primary)] outline-none focus:border-[var(--accent-terracotta)]"
                  />
                </div>

                <div className="max-h-[520px] overflow-y-auto divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                  {filteredSources.map((src) => {
                    const cursorEntries = Object.entries(src.cursor || {});
                    return (
                      <div
                        key={src.source_id}
                        className="flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between text-xs hover:bg-[var(--bg-elevated)]/60"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2">
                            {src.status === "fetching" ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-terracotta)] shrink-0" />
                            ) : src.status === "ok" ? (
                              <CheckCircle2 className="h-3.5 w-3.5 text-[var(--accent-sage)] shrink-0" />
                            ) : src.status === "error" ? (
                              <AlertTriangle className="h-3.5 w-3.5 text-[#D14343] shrink-0" />
                            ) : (
                              <Clock className="h-3.5 w-3.5 text-[var(--ink-muted)] shrink-0" />
                            )}
                            <span className="font-medium text-[var(--ink-primary)] truncate">
                              {locale === "zh" ? src.name : src.name_en}
                            </span>
                            <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--ink-muted)]">
                              {src.kind}
                            </span>
                          </div>
                          {src.error_message && (
                            <div className="font-mono text-[10.5px] text-[#D14343] truncate">
                              {src.error_message}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] shrink-0">
                          {cursorEntries.map(([ck, cv]) => (
                            <span
                              key={ck}
                              className="rounded-md border border-[var(--accent-slate)]/30 bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--accent-slate)]"
                              title={l("历史深挖翻页游标", "Stateful Backfill Cursor")}
                            >
                              {ck}={cv}
                            </span>
                          ))}
                          <span className="text-[var(--ink-secondary)]">
                            {l("最近", "Last")}: <strong className="text-[var(--ink-primary)]">+{src.last_fetched}</strong>
                          </span>
                          <span className="text-[var(--ink-muted)]">
                            Σ {fmtNum(src.total_harvested)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 3: Worker Job Queue */}
            {activeTab === "queue" && (
              <div className="card-elevated rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    <span className="rounded-lg bg-[var(--accent-terracotta-soft)] px-2.5 py-1 font-semibold text-[var(--accent-terracotta)]">
                      Running: {queue.counts.running}
                    </span>
                    <span className="rounded-lg bg-[var(--accent-amber-soft)] px-2.5 py-1 font-semibold text-[var(--accent-amber)]">
                      Queued: {queue.counts.queued}
                    </span>
                    <span className="rounded-lg bg-[var(--accent-sage-soft)] px-2.5 py-1 font-semibold text-[var(--accent-sage)]">
                      Completed: {queue.counts.completed}
                    </span>
                    {queue.counts.failed > 0 && (
                      <span className="rounded-lg bg-[#D14343]/15 px-2.5 py-1 font-semibold text-[#D14343]">
                        Failed: {queue.counts.failed}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleClearFinished}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>{l("清理历史已完成记录", "Trim Old History")}</span>
                  </button>
                </div>

                <div className="max-h-[520px] overflow-y-auto divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs">
                  {queue.jobs.length === 0 ? (
                    <div className="py-12 text-center text-[var(--ink-muted)]">
                      {l("队列暂无记录", "Worker queue is empty")}
                    </div>
                  ) : (
                    queue.jobs.map((j) => (
                      <div
                        key={j.id}
                        className="flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                            <span className="font-bold text-[var(--ink-primary)]">#{j.id}</span>
                            <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.2 uppercase font-semibold text-[var(--ink-primary)]">
                              {j.job_type}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.2 text-[10px] font-semibold ${
                                j.status === "running"
                                  ? "bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)]"
                                  : j.status === "queued"
                                  ? "bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]"
                                  : j.status === "completed"
                                  ? "bg-[var(--accent-sage-soft)] text-[var(--accent-sage)]"
                                  : "bg-[#D14343]/15 text-[#D14343]"
                              }`}
                            >
                              {j.status}
                            </span>
                            {j.worker_pid && (
                              <span className="text-[var(--ink-muted)]">PID {j.worker_pid}</span>
                            )}
                            {j.duration_sec !== null && j.duration_sec !== undefined && (
                              <span className="text-[var(--ink-secondary)]">
                                ⏱ {fmtDuration(j.duration_sec)}
                              </span>
                            )}
                          </div>

                          {j.error_message ? (
                            <div className="font-mono text-[11px] text-[#D14343] truncate">
                              {j.error_message}
                            </div>
                          ) : (
                            j.result &&
                            Object.keys(j.result).length > 0 && (
                              <div className="font-mono text-[10.5px] text-[var(--ink-muted)] truncate max-w-xl">
                                {JSON.stringify(j.result).slice(0, 140)}
                              </div>
                            )
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0 font-mono text-[10.5px] text-[var(--ink-muted)]">
                          <span>{fmtClock(j.created_at)}</span>
                          {(j.status === "queued" || j.status === "running") && (
                            <button
                              type="button"
                              onClick={() => handleCancelJob(j.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#D14343]/40 px-2 py-0.5 text-[10.5px] text-[#D14343] hover:bg-[#D14343]/10"
                            >
                              <XCircle className="h-3 w-3" />
                              <span>{l("取消", "Cancel")}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* TAB 4: Live Arriving Papers */}
            {activeTab === "arrivals" && (
              <div className="card-elevated rounded-2xl p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs text-[var(--ink-secondary)]">
                  <span>
                    {l(
                      "按数据库主键倒序实时展示最新入库的 10 篇有效文献",
                      "Latest 10 active papers written to SQLite (live PK tail)"
                    )}
                  </span>
                  <Link
                    href="/papers"
                    className="font-medium text-[var(--accent-terracotta)] hover:underline"
                  >
                    {l(`浏览全部 ${fmtNum(stages.active_papers)} 篇文献 →`, `Browse all ${fmtNum(stages.active_papers)} papers →`)}
                  </Link>
                </div>

                <div className="divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                  {stages.recent_ingested.map((p) => {
                    const pm = getPillarMeta(p.primary_pillar);
                    return (
                      <Link
                        key={p.canonical_key}
                        href={paperHref(p.canonical_key)}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs hover:bg-[var(--bg-elevated)] transition-colors"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span
                              className="h-2 w-2 rounded-full shrink-0"
                              style={{ backgroundColor: pm.hex }}
                            />
                            <span className="font-mono text-[10.5px] text-[var(--ink-muted)] shrink-0">
                              {p.canonical_key}
                            </span>
                            <span className="font-medium text-[var(--ink-primary)] truncate">
                              <InlineMathText
                                text={
                                  locale === "zh" && p.title_zh ? p.title_zh : p.title
                                }
                              />
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                          {p.has_code && (
                            <span className="inline-flex items-center gap-1 rounded bg-[var(--accent-sage-soft)] px-1.5 py-0.5 text-[10px] text-[var(--accent-sage)]">
                              <FileCode2 className="h-3 w-3" />
                              Code
                            </span>
                          )}
                          <span className="font-semibold text-[var(--accent-terracotta)]">
                            {p.total_score.toFixed(1)}
                          </span>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Right 4 Columns: Node & Storage Engine Vitals + 5-Pillar Distribution */}
          <div className="lg:col-span-4 space-y-4">
            {/* Mac mini Host & SQLite WAL Vitals */}
            <section className="card-elevated rounded-2xl p-4 space-y-3.5 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-serif-editorial text-[15px] font-semibold text-[var(--ink-primary)] flex items-center gap-1.5">
                  <Server className="h-4 w-4 text-[var(--accent-slate)]" />
                  <span>{l("节点与存储引擎生命体征", "Node & Storage Engine Vitals")}</span>
                </h3>
                <span className="font-mono text-[10.5px] text-[var(--ink-muted)]">
                  Up {fmtUptime(system.uptime_sec)}
                </span>
              </div>

              {/* CPU Load Bar */}
              <div className="space-y-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
                <div className="flex items-center justify-between font-mono text-[11px]">
                  <span className="text-[var(--ink-secondary)]">
                    CPU Load ({system.cpu_cores} cores)
                  </span>
                  <span className="font-semibold text-[var(--ink-primary)]">
                    {system.load_avg.join(" / ")} ({cpuUtilPct}%)
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent-slate)] transition-[width] duration-300"
                    style={{ width: `${Math.max(4, cpuUtilPct)}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 font-mono">
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5">
                  <div className="text-[10px] text-[var(--ink-muted)]">SQLite DB</div>
                  <div className="mt-0.5 text-sm font-semibold text-[var(--ink-primary)]">
                    {system.db_size_mb} MB
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5">
                  <div className="text-[10px] text-[var(--ink-muted)]">WAL Write Log</div>
                  <div className="mt-0.5 text-sm font-semibold text-[var(--ink-primary)] flex items-center gap-1.5">
                    <span>{system.wal_size_mb} MB</span>
                    {system.wal_active && (
                      <span className="rounded bg-[var(--accent-amber-soft)] px-1 text-[9.5px] text-[var(--accent-amber)]">
                        WAL
                      </span>
                    )}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5">
                  <div className="text-[10px] text-[var(--ink-muted)]">Daemon RSS</div>
                  <div className="mt-0.5 text-sm font-semibold text-[var(--ink-primary)]">
                    {system.rss_mb} MB
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5">
                  <div className="text-[10px] text-[var(--ink-muted)]">OS / Arch</div>
                  <div className="mt-0.5 text-sm font-semibold text-[var(--ink-primary)] truncate">
                    {system.os} · {system.arch}
                  </div>
                </div>
              </div>
            </section>

            {/* 5-Pillar Live Corpus Distribution */}
            <section className="card-elevated rounded-2xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-serif-editorial text-[15px] font-semibold text-[var(--ink-primary)]">
                  {l("五大学术脉络馆藏分布", "5-Pillar Corpus Distribution")}
                </h3>
                <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                  Σ {fmtNum(stages.active_papers)}
                </span>
              </div>

              <div className="space-y-2.5">
                {PILLARS.map((pm) => {
                  const cnt = stages.pillar_breakdown[pm.id] || 0;
                  const pct = Math.round((cnt / activeTotal) * 1000) / 10;
                  return (
                    <div key={pm.id} className="space-y-1">
                      <div className="flex items-center justify-between text-[11.5px]">
                        <span className="flex items-center gap-1.5 font-medium text-[var(--ink-primary)] truncate">
                          <span
                            className="h-2 w-2 rounded-full shrink-0"
                            style={{ backgroundColor: pm.hex }}
                          />
                          <span className="truncate">
                            {locale === "zh" ? pm.nameZh : pm.nameEn}
                          </span>
                        </span>
                        <span className="font-mono text-[11px] text-[var(--ink-secondary)] shrink-0">
                          {fmtNum(cnt)} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                        <div
                          className="h-full rounded-full transition-[width] duration-300"
                          style={{
                            width: `${Math.max(1, pct)}%`,
                            backgroundColor: pm.hex,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Entity Resolution Quick Summary */}
              {stages.entity_resolution && (
                <div className="border-t border-[var(--border-hairline)] pt-3 flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px] text-[var(--ink-secondary)]">
                  <span>
                    {l("双语共振", "EN×ZH")}:{" "}
                    <strong className="text-[var(--ink-primary)]">
                      {fmtNum(stages.bilingual_count)}
                    </strong>
                  </span>
                  <span>
                    {l("方法论本体", "Ontology")}:{" "}
                    <strong className="text-[var(--ink-primary)]">
                      {fmtNum(stages.ontology_nodes_count)}
                    </strong>
                  </span>
                  <span>
                    {l("研究笔记", "Notes")}:{" "}
                    <strong className="text-[var(--ink-primary)]">
                      {fmtNum(stages.notes_count)}
                    </strong>
                  </span>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
