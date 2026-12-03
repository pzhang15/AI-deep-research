"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Check,
  Database,
  Globe,
  Layers,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Zap,
} from "lucide-react";
import {
  apiFetch,
  consumeSSE,
  paperHref,
  PipelineConfigData,
  PipelineConsoleResponse,
} from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { AgentEvalPanel } from "@/components/AgentEvalPanel";
import { PipelineLiveNowStrip } from "@/components/LiveNowBanner";

interface LiveRunLog {
  source_id: string;
  source_name: string;
  status: string;
  items_fetched: number;
  elapsed_ms: number;
  error_message?: string | null;
}

export default function PipelineConsolePage() {
  const { locale, l } = useWorkbench();
  const [state, setState] = useState<PipelineConsoleResponse | null>(null);
  const [draftCfg, setDraftCfg] = useState<PipelineConfigData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);

  const [activeTab, setActiveTab] = useState<"sources" | "quotas" | "admission">(
    "sources"
  );

  // Live SSE Pipeline Execution State
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{
    completed: number;
    total: number;
    uniqueSoFar: number;
  }>({ completed: 0, total: 0, uniqueSoFar: 0 });
  const [liveLogs, setLiveLogs] = useState<LiveRunLog[]>([]);
  const [runSummary, setRunSummary] = useState<{
    sources_scanned: number;
    unique_candidates: number;
    new_inserted: number;
    kept: number;
    total_active_corpus: number;
  } | null>(null);

  // Custom Source Form
  const [newName, setNewName] = useState("");
  const [newUrl, setNewUrl] = useState("");
  const [newKind, setNewKind] = useState("rss");
  const [newLang, setNewLang] = useState("en");
  const [newQueries, setNewQueries] = useState("");

  // Entity Resolution Manual Consolidation State
  const [consolidating, setConsolidating] = useState(false);
  const [consolidateSummary, setConsolidateSummary] = useState<{
    merged_duplicates_removed: number;
    links_added: number;
    elapsed_ms: number;
  } | null>(null);

  // Custom Booster / Negative Keyword Inputs
  const [boostInput, setBoostInput] = useState("");
  const [negInput, setNegInput] = useState("");

  const loadConsole = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<PipelineConsoleResponse>("/api/pipeline");
      setState(res);
      setDraftCfg(res.config);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConsole();
  }, [loadConsole]);

  const handleApplyPreset = async (presetId: string) => {
    setSaving(true);
    try {
      const res = await apiFetch<PipelineConsoleResponse>("/api/pipeline/config", {
        method: "PUT",
        body: JSON.stringify({ apply_preset: presetId }),
      });
      setState(res);
      setDraftCfg(res.config);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveConfig = async (overrideCfg?: PipelineConfigData) => {
    const target = overrideCfg || draftCfg;
    if (!target) return;
    setSaving(true);
    try {
      const res = await apiFetch<PipelineConsoleResponse>("/api/pipeline/config", {
        method: "PUT",
        body: JSON.stringify({ config: target }),
      });
      setState(res);
      setDraftCfg(res.config);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const handleConsolidateEntities = async () => {
    if (consolidating || running) return;
    setConsolidating(true);
    try {
      const res = await apiFetch<{
        merged_duplicates_removed: number;
        bilingual: { links_added: number };
        elapsed_ms: number;
      }>("/api/pipeline/consolidate", { method: "POST" });
      setConsolidateSummary({
        merged_duplicates_removed: res.merged_duplicates_removed,
        links_added: res.bilingual?.links_added ?? 0,
        elapsed_ms: res.elapsed_ms,
      });
      await loadConsole();
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
    } finally {
      setConsolidating(false);
    }
  };

  const handleRunPipeline = async (opts?: {
    scale_profile?: string;
    family?: string;
    source_ids?: string[];
  }) => {
    if (running) return;
    setRunning(true);
    setLiveLogs([]);
    setRunSummary(null);
    setProgress({ completed: 0, total: 1, uniqueSoFar: 0 });

    try {
      await consumeSSE("/api/pipeline/run-stream", opts || {}, (evt) => {
        if (evt.event === "start") {
          setProgress({
            completed: 0,
            total: Number(evt.total_sources || 1),
            uniqueSoFar: 0,
          });
        } else if (evt.event === "source_done") {
          setProgress({
            completed: Number(evt.completed || 0),
            total: Number(evt.total_sources || 1),
            uniqueSoFar: Number(evt.unique_so_far || 0),
          });
          setLiveLogs((prev) => [
            {
              source_id: String(evt.source_id || ""),
              source_name: String(evt.source_name || ""),
              status: String(evt.status || "ok"),
              items_fetched: Number(evt.items_fetched || 0),
              elapsed_ms: Number(evt.elapsed_ms || 0),
              error_message: evt.error_message ? String(evt.error_message) : null,
            },
            ...prev,
          ]);
        } else if (evt.event === "complete") {
          setRunSummary({
            sources_scanned: Number(evt.sources_scanned || 0),
            unique_candidates: Number(evt.unique_candidates || 0),
            new_inserted: Number(evt.new_inserted || 0),
            kept: Number(evt.kept || 0),
            total_active_corpus: Number(evt.total_active_corpus || 0),
          });
        }
      });
      await loadConsole();
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
    } finally {
      setRunning(false);
    }
  };

  const handleToggleSource = async (sourceId: string, enabled: boolean) => {
    await apiFetch("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ source_overrides: { [sourceId]: enabled } }),
    });
    await loadConsole();
    window.dispatchEvent(new CustomEvent("observatory:refresh"));
  };

  const handleAddCustomSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newUrl.trim()) return;
    const queryList = newQueries
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    await apiFetch("/api/settings/sources", {
      method: "POST",
      body: JSON.stringify({
        name: newName.trim(),
        url: newUrl.trim(),
        kind: newKind,
        lang: newLang,
        query_terms: queryList,
      }),
    });
    setNewName("");
    setNewUrl("");
    setNewQueries("");
    await loadConsole();
    window.dispatchEvent(new CustomEvent("observatory:refresh"));
  };

  const handleDeleteCustomSource = async (sourceId: string) => {
    await apiFetch(`/api/settings/sources/${encodeURIComponent(sourceId)}`, {
      method: "DELETE",
    });
    await loadConsole();
    window.dispatchEvent(new CustomEvent("observatory:refresh"));
  };

  const handleRescueQuarantine = async (canonicalKey: string) => {
    await apiFetch(
      `/api/pipeline/quarantine/${encodeURIComponent(canonicalKey)}/rescue`,
      { method: "POST" }
    );
    await loadConsole();
    window.dispatchEvent(new CustomEvent("observatory:refresh"));
  };

  if (loading || !state || !draftCfg) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-[var(--ink-secondary)]">
        <Loader2 className="h-4 w-4 animate-spin" />
        {l("正在连接生产级数据管线控制台...", "Loading Production Pipeline Console...")}
      </div>
    );
  }

  const pct =
    progress.total > 0
      ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
      : 0;
  const er = state.entity_resolution || {};

  return (
    <div className="h-full w-full overflow-y-auto">
      <div className="mx-auto max-w-[1380px] px-5 sm:px-7 py-5 space-y-5 animate-workbench-in pb-16">
        {/* Header */}
        <header className="flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-[var(--accent-terracotta)]">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              {l("多源并发学术情报引擎", "Production Multi-Source Harvest Engine")}
            </div>
            <h1 className="mt-0.5 font-serif-editorial text-2xl sm:text-[26px] font-semibold text-[var(--ink-primary)]">
              {l(
                "数据采集与管线配置控制台",
                "Research Pipeline & Configuration Console"
              )}
            </h1>
            <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
              {l(
                "统管 8 大信息源家族（arXiv 多路分页、OpenAlex、DBLP、Semantic Scholar、OpenReview、HF、GitHub、实验室与中文学术源）、O(N) 跨源实体对齐归并及准入策略",
                "Control 8 source families (27 harvesters), O(N) multi-stage entity resolution, concurrency, admission rules, and live streaming ingestion"
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {savedToast && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-sage-soft)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent-sage)]">
                <Check className="h-3.5 w-3.5" />
                {l("配置已保存", "Saved")}
              </span>
            )}

            <button
              type="button"
              disabled={consolidating || running}
              onClick={handleConsolidateEntities}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--ink-primary)] hover:border-[var(--accent-terracotta)] disabled:opacity-50 transition-all"
            >
              {consolidating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-terracotta)]" />
              ) : (
                <Activity className="h-3.5 w-3.5 text-[var(--accent-sage)]" />
              )}
              <span>
                {l("全库实体去重归并", "Consolidate Entities")}
              </span>
            </button>

            <button
              type="button"
              disabled={running}
              onClick={() => handleRunPipeline()}
              className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent-terracotta)] px-4 py-2 text-xs font-semibold text-white dark:text-[#141412] shadow-sm hover:opacity-92 disabled:opacity-60 transition-all"
            >
              {running ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>
                    {l(
                      `并发采集中 (${progress.completed}/${progress.total})...`,
                      `Harvesting (${progress.completed}/${progress.total})...`
                    )}
                  </span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>
                    {l(
                      "立即启动全源并发采集管线",
                      "Run Full Multi-Source Pipeline"
                    )}
                  </span>
                </>
              )}
            </button>
          </div>
        </header>

        {/* Live Active Job & Subsystem Telemetry Strip */}
        <PipelineLiveNowStrip />

        {/* Top Corpus Scale Telemetry Cards */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <div className="card-elevated rounded-xl p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)] font-mono">
              <span>{l("工作台有效文献", "ACTIVE CORPUS")}</span>
              <Database className="h-3.5 w-3.5 text-[var(--accent-terracotta)]" />
            </div>
            <div className="font-mono text-2xl font-semibold text-[var(--ink-primary)]">
              {state.corpus.kept_papers}
            </div>
            <div className="text-[11px] text-[var(--ink-secondary)]">
              {l(
                `奠基 ${state.corpus.seed_papers} + 自动采集 ${state.corpus.harvested_papers}`,
                `${state.corpus.seed_papers} seeds + ${state.corpus.harvested_papers} harvested`
              )}
            </div>
          </div>

          <div className="card-elevated rounded-xl p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)] font-mono">
              <span>{l("启用采集信源", "ACTIVE SOURCES")}</span>
              <Globe className="h-3.5 w-3.5 text-[var(--accent-slate)]" />
            </div>
            <div className="font-mono text-2xl font-semibold text-[var(--ink-primary)]">
              {state.corpus.enabled_sources}{" "}
              <span className="text-sm font-normal text-[var(--ink-muted)]">
                / {state.corpus.total_sources}
              </span>
            </div>
            <div className="text-[11px] text-[var(--ink-secondary)]">
              {l("横跨 8 大全球学术与开源通道", "Across 8 scholarly & code families")}
            </div>
          </div>

          <div className="card-elevated rounded-xl p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)] font-mono">
              <span>{l("演化因果边数", "LINEAGE EDGES")}</span>
              <Layers className="h-3.5 w-3.5 text-[var(--accent-sage)]" />
            </div>
            <div className="font-mono text-2xl font-semibold text-[var(--ink-primary)]">
              {state.corpus.lineage_edges}
            </div>
            <div className="text-[11px] text-[var(--ink-secondary)]">
              {l("含引用雪球自动连线", "Includes citation snowball auto-links")}
            </div>
          </div>

          <div className="card-elevated rounded-xl p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)] font-mono">
              <span>{l("并发度与档位", "CONCURRENCY")}</span>
              <Zap className="h-3.5 w-3.5 text-[var(--accent-amber)]" />
            </div>
            <div className="font-mono text-2xl font-semibold text-[var(--ink-primary)]">
              {state.config.concurrency}x
            </div>
            <div className="text-[11px] text-[var(--ink-secondary)] uppercase font-mono">
              {state.config.scale_profile} · {state.runtime.database_backend}
            </div>
          </div>

          <div className="card-elevated rounded-xl p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)] font-mono">
              <span>{l("噪声隔离拦截", "QUARANTINED")}</span>
              <ShieldAlert className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
            </div>
            <div className="font-mono text-2xl font-semibold text-[var(--ink-primary)]">
              {state.corpus.quarantined_count}
            </div>
            <div className="text-[11px] text-[var(--ink-secondary)]">
              {l("套壳/纯部署噪声可随时审查恢复", "Filtered wrappers; reversible")}
            </div>
          </div>
        </section>

        {/* Entity Resolution & Canonical Deduplication Telemetry Bar */}
        <section className="card-elevated rounded-2xl p-4 sm:p-4.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-serif-editorial text-[15px] font-semibold text-[var(--ink-primary)]">
                {l(
                  "四阶 O(N) 跨源实体对齐引擎 (Multi-Stage Entity Resolution)",
                  "4-Stage O(N) Multi-Source Entity Resolution Engine"
                )}
              </h2>
              <p className="text-[11.5px] text-[var(--ink-secondary)]">
                {l(
                  "自动统一 arXiv 版本号 / DOI / OpenReview 论坛 ID / GitHub 仓库与规范化标题指纹，支持主标识原地升格（url:openreview → arxiv）及双语博客代码挂载",
                  "Unifies arXiv IDs, DOIs, OpenReview IDs, GitHub repos & normalized title fingerprints with in-place canonical promotion and O(1) inverted-index mention linking"
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[var(--ink-muted)]">
              {state.corpus.by_namespace && (
                <span>
                  arxiv:{state.corpus.by_namespace.arxiv || 0} · url:
                  {state.corpus.by_namespace.url || 0} · repo:
                  {state.corpus.by_namespace.repo || 0}
                </span>
              )}
              {er.er_elapsed_ms !== undefined && (
                <span className="rounded-md bg-[var(--accent-sage-soft)] px-2 py-0.5 text-[var(--accent-sage)] font-semibold">
                  ER {er.er_elapsed_ms}ms
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6 text-xs">
            {[
              {
                zh: "ID 精确合一",
                en: "Exact ID Merges",
                val: er.exact_id_merges ?? 0,
              },
              {
                zh: "跨源标题指纹归并",
                en: "Title Fingerprint Merges",
                val: er.title_fingerprint_merges ?? 0,
              },
              {
                zh: "倒排标题+摘要语义归并",
                en: "Fuzzy + Semantic Merges",
                val: (er.fuzzy_title_author_merges ?? 0) + (er.semantic_abstract_merges ?? 0),
              },
              {
                zh: "主标识原地升格",
                en: "Canonical Promotions",
                val: er.db_canonical_promotions ?? 0,
              },
              {
                zh: "历史库分裂合并",
                en: "Retroactive DB Merges",
                val: er.retroactive_db_merges ?? 0,
              },
              {
                zh: "双语/代码交叉挂载",
                en: "Cross-Source Mentions",
                val: er.bilingual_mentions_linked ?? 0,
              },
            ].map((m) => (
              <div
                key={m.en}
                className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2"
              >
                <div className="text-[10.5px] text-[var(--ink-muted)] truncate">
                  {locale === "zh" ? m.zh : m.en}
                </div>
                <div className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
                  {m.val}
                </div>
              </div>
            ))}
          </div>

          {consolidateSummary && (
            <div className="rounded-lg bg-[var(--accent-sage-soft)] px-3 py-2 font-mono text-[11.5px] text-[var(--accent-sage)]">
              {l(
                `✓ 全库实体归并完成：清理合并分裂实体 ${consolidateSummary.merged_duplicates_removed} 组 · 新增双语/代码交叉挂载 +${consolidateSummary.links_added} 处 · 耗时 ${consolidateSummary.elapsed_ms}ms`,
                `✓ Consolidation complete: ${consolidateSummary.merged_duplicates_removed} split entities merged · +${consolidateSummary.links_added} cross-source links · ${consolidateSummary.elapsed_ms}ms`
              )}
            </div>
          )}
        </section>

        {/* Embedded Lakehouse (DuckDB + Zstd Parquet) + Float16 Vector Store + Async Worker Queue */}
        <section className="card-elevated rounded-2xl p-4 sm:p-4.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-serif-editorial text-[15px] font-semibold text-[var(--ink-primary)]">
                {l(
                  "嵌入式数据湖与异步 Worker 计算队列 (SQLite FTS5 + DuckDB/Parquet + Float16 SIMD)",
                  "Embedded Lakehouse & Async Worker Queue (FTS5 + DuckDB/Parquet + Float16 SIMD)"
                )}
              </h2>
              <p className="text-[11.5px] text-[var(--ink-secondary)]">
                {l(
                  "热路径 FTS5 全文下推与 float16 向量索引保障十万篇级毫秒检索；冷数据自动归档为 Zstd Parquet；重任务由独立 Worker 队列异步执行",
                  "Sub-15ms SQLite FTS5 & float16 SIMD search, immutable Zstd Parquet Bronze/Silver lake, and decoupled background worker queue"
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  {
                    job: "enrich",
                    zh: "S2 批量引文富化",
                    en: "Bulk S2 Enrich",
                  },
                  {
                    job: "llm_distill",
                    zh: "异步 AI 蒸馏队列",
                    en: "Run AI Distiller",
                  },
                  {
                    job: "backup",
                    zh: "导出笔记容灾快照",
                    en: "Export Vault Backup",
                  },
                ] as const
              ).map((act) => (
                <button
                  key={act.job}
                  type="button"
                  disabled={running || consolidating}
                  onClick={async () => {
                    setConsolidating(true);
                    try {
                      await apiFetch("/api/pipeline/jobs", {
                        method: "POST",
                        body: JSON.stringify({
                          job_type: act.job,
                          execute_immediately: true,
                        }),
                      });
                      await loadConsole();
                      window.dispatchEvent(new CustomEvent("observatory:refresh"));
                    } finally {
                      setConsolidating(false);
                    }
                  }}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--ink-primary)] hover:border-[var(--accent-terracotta)] disabled:opacity-50"
                >
                  {locale === "zh" ? act.zh : act.en}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 text-xs">
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2">
              <div className="text-[10.5px] text-[var(--ink-muted)]">
                {l("Float16 二进制向量库", "Float16 SIMD Vectors")}
              </div>
              <div className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
                {state.corpus.vectors_f16_count ?? state.corpus.kept_papers}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2">
              <div className="text-[10.5px] text-[var(--ink-muted)]">
                {l("Silver 列式湖 (DuckDB)", "Silver Parquet Lake")}
              </div>
              <div className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
                {state.lakehouse?.silver_rows ?? 0}{" "}
                <span className="text-[11px] font-normal text-[var(--ink-secondary)]">
                  ({state.lakehouse?.silver_size_kb ?? 0} KB)
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2">
              <div className="text-[10.5px] text-[var(--ink-muted)]">
                {l("Bronze 原始归档分片", "Bronze Raw Partitions")}
              </div>
              <div className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
                {state.lakehouse?.bronze_batches ?? 0}{" "}
                <span className="text-[11px] font-normal text-[var(--ink-secondary)]">
                  ({state.lakehouse?.bronze_size_kb ?? 0} KB)
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2">
              <div className="text-[10.5px] text-[var(--ink-muted)]">
                {l("增量水位线 / 队列任务", "Watermarks / Jobs")}
              </div>
              <div className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
                {state.corpus.watermarks_count ?? 0} / {state.worker_jobs?.length ?? 0}
              </div>
            </div>
          </div>
        </section>

        {/* Parallel Agent Surface (MCP + SKILL.md + QA Probe) & 60-Case Multi-Track Eval Suite */}
        <AgentEvalPanel />

        {/* Scale Profile Presets + Live SSE Execution Console */}
        <section className="card-elevated rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="font-serif-editorial text-[16px] font-semibold text-[var(--ink-primary)]">
                {l("采集规模预设档位 (Scale Profiles)", "Harvest Scale Profiles")}
              </h2>
              <p className="text-xs text-[var(--ink-secondary)]">
                {l(
                  "不再受限于单次百余篇上限——可一键切换标准采集或千篇级大规模生产采集，每次增量去重入库",
                  "Break past 150-paper limits: switch between incremental, standard, or deep production sweeps"
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(["light", "standard", "production"] as const).map((pid) => {
                const meta = state.presets[pid];
                const isCur = state.config.scale_profile === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    disabled={saving || running}
                    onClick={() => handleApplyPreset(pid)}
                    className={`rounded-xl border px-3 py-2 text-left text-xs transition-all ${
                      isCur
                        ? "border-[var(--accent-terracotta)] bg-[var(--accent-terracotta-soft)] font-semibold text-[var(--accent-terracotta)]"
                        : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-body)] hover:border-[var(--ink-primary)]"
                    }`}
                  >
                    {locale === "zh" ? meta?.label_zh : meta?.label_en}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live Streaming Progress & Console Output */}
          {(running || liveLogs.length > 0 || runSummary) && (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between font-mono text-[11px]">
                <span className="text-[var(--ink-primary)] font-medium">
                  {running
                    ? l(
                        `正在并行抓取信源 (${progress.completed}/${progress.total}) · 已聚合去重候选 ${progress.uniqueSoFar} 篇`,
                        `Fetching sources (${progress.completed}/${progress.total}) · ${progress.uniqueSoFar} unique candidates`
                      )
                    : runSummary
                    ? l(
                        `采集完成：扫描 ${runSummary.sources_scanned} 信源 · 候选 ${runSummary.unique_candidates} 篇 · 新增入库 +${runSummary.new_inserted} 篇 · 当前总有效库 ${runSummary.total_active_corpus} 篇`,
                        `Sweep complete: ${runSummary.sources_scanned} sources · ${runSummary.unique_candidates} candidates · +${runSummary.new_inserted} new · ${runSummary.total_active_corpus} active papers`
                      )
                    : ""}
                </span>
                <span>{pct}%</span>
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                <div
                  className="h-full bg-[var(--accent-terracotta)] transition-all duration-300"
                  style={{ width: `${running ? Math.max(6, pct) : 100}%` }}
                />
              </div>

              {liveLogs.length > 0 && (
                <div className="max-h-44 overflow-y-auto divide-y divide-[var(--border-hairline)] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1 font-mono text-[11px]">
                  {liveLogs.map((lg, i) => (
                    <div
                      key={`${lg.source_id}-${i}`}
                      className="flex items-center justify-between gap-2 py-1"
                    >
                      <span className="truncate text-[var(--ink-body)]">
                        <span
                          className={`mr-2 inline-block h-1.5 w-1.5 rounded-full ${
                            lg.status === "ok"
                              ? "bg-[var(--accent-sage)]"
                              : "bg-[var(--accent-terracotta)]"
                          }`}
                        />
                        {lg.source_name}
                      </span>
                      <span className="shrink-0 text-[var(--ink-secondary)]">
                        {lg.status === "ok"
                          ? `+${lg.items_fetched} items (${lg.elapsed_ms}ms)`
                          : `ERR: ${lg.error_message?.slice(0, 42) || "timeout"}`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* 3 Control Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-hairline)] pb-2 text-xs">
          {(
            [
              {
                id: "sources",
                zh: `信息源矩阵 (${state.sources.length})`,
                en: `Source Matrix (${state.sources.length})`,
              },
              {
                id: "quotas",
                zh: "分页配额、并发与定时调度",
                en: "Pagination Quotas, Concurrency & Schedule",
              },
              {
                id: "admission",
                zh: `准入策略与噪声隔离区 (${state.corpus.quarantined_count})`,
                en: `Admission Rules & Quarantine (${state.corpus.quarantined_count})`,
              },
            ] as const
          ).map((tb) => (
            <button
              key={tb.id}
              type="button"
              onClick={() => setActiveTab(tb.id)}
              className={`rounded-lg px-3.5 py-2 font-medium transition-colors ${
                activeTab === tb.id
                  ? "bg-[var(--ink-primary)] text-[var(--bg-canvas)]"
                  : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
              }`}
            >
              {locale === "zh" ? tb.zh : tb.en}
            </button>
          ))}
        </div>

        {/* TAB 1: 8-Family Multi-Source Matrix */}
        {activeTab === "sources" && (
          <div className="space-y-5">
            {state.families.map((fam) => {
              const famSources = state.sources.filter((s) => s.family === fam.id);
              if (famSources.length === 0) return null;
              return (
                <div
                  key={fam.id}
                  className="card-elevated rounded-2xl overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-3">
                    <div>
                      <h3 className="font-serif-editorial text-[15px] font-semibold text-[var(--ink-primary)]">
                        {locale === "zh" ? fam.name_zh : fam.name_en}
                      </h3>
                      <p className="font-mono text-[10.5px] text-[var(--ink-muted)]">
                        {famSources.filter((s) => s.enabled).length} /{" "}
                        {famSources.length} enabled
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => handleRunPipeline({ family: fam.id })}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink-primary)] hover:border-[var(--accent-terracotta)] disabled:opacity-50"
                    >
                      <RefreshCw className="h-3 w-3 text-[var(--accent-terracotta)]" />
                      <span>{l("仅同步本家族", "Sync Family")}</span>
                    </button>
                  </div>

                  <div className="divide-y divide-[var(--border-hairline)]">
                    {famSources.map((src) => (
                      <div
                        key={src.source_id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-[var(--ink-primary)]">
                              {locale === "zh" ? src.name : src.name_en}
                            </span>
                            <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--ink-secondary)]">
                              {src.kind}
                            </span>
                            {src.query_count > 0 && (
                              <span className="font-mono text-[10.5px] text-[var(--ink-muted)]">
                                {src.query_count} queries
                              </span>
                            )}
                          </div>
                          <div className="truncate font-mono text-[11px] text-[var(--ink-muted)]">
                            {src.url}
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5">
                          {src.last_run && (
                            <span
                              className={`font-mono text-[10.5px] ${
                                src.last_run.status === "ok"
                                  ? "text-[var(--accent-sage)]"
                                  : "text-[var(--accent-terracotta)]"
                              }`}
                            >
                              {src.last_run.status === "ok"
                                ? `✓ ${src.last_run.items_fetched} fetched`
                                : "⚠ error"}
                            </span>
                          )}

                          <button
                            type="button"
                            disabled={running}
                            onClick={() =>
                              handleRunPipeline({ source_ids: [src.source_id] })
                            }
                            className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--ink-body)] hover:border-[var(--ink-primary)]"
                          >
                            {l("单源拉取", "Test")}
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              handleToggleSource(src.source_id, !src.enabled)
                            }
                            className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                              src.enabled
                                ? "bg-[var(--accent-sage-soft)] text-[var(--accent-sage)]"
                                : "bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
                            }`}
                          >
                            {src.enabled ? l("已启用", "Enabled") : l("已停用", "Disabled")}
                          </button>

                          {src.is_custom && (
                            <button
                              type="button"
                              onClick={() =>
                                handleDeleteCustomSource(src.source_id)
                              }
                              className="rounded p-1 text-[var(--ink-muted)] hover:text-[var(--accent-terracotta)]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}

            {/* Add Custom Harvester Form */}
            <form
              onSubmit={handleAddCustomSource}
              className="card-elevated rounded-2xl p-5 space-y-3 text-xs"
            >
              <div className="font-serif-editorial text-[15px] font-semibold text-[var(--ink-primary)]">
                {l("新增自定义学术采集源 (arXiv / OpenAlex / DBLP / RSS)", "Add Custom Harvester")}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={l("信源名称，如：COLM 专题流", "Source name")}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-[var(--ink-primary)]"
                />
                <input
                  type="text"
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder={l("RSS 地址或 API URL", "RSS or API URL")}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-[var(--ink-primary)]"
                />
                <select
                  value={newKind}
                  onChange={(e) => setNewKind(e.target.value)}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-[var(--ink-primary)]"
                >
                  <option value="rss">RSS / Atom</option>
                  <option value="arxiv">arXiv Paginated Query</option>
                  <option value="openalex">OpenAlex Search</option>
                  <option value="dblp">DBLP Venue Search</option>
                  <option value="s2_search">Semantic Scholar Search</option>
                </select>
                <input
                  type="text"
                  value={newQueries}
                  onChange={(e) => setNewQueries(e.target.value)}
                  placeholder={l("查询词（逗号分隔，RSS 可留空）", "Query terms (comma-separated)")}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-[var(--ink-primary)]"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--ink-primary)] px-4 py-2 font-medium text-[var(--bg-canvas)] hover:opacity-90"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{l("挂载至管线", "Add Source")}</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {/* TAB 2: Quotas, Pagination & Concurrency */}
        {activeTab === "quotas" && (
          <div className="card-elevated rounded-2xl p-5 space-y-5 text-xs">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[
                {
                  key: "arxiv_max_per_source",
                  zh: "单路 arXiv 最大抓取篇数 (支持自动翻页)",
                  en: "arXiv Max Papers per Stream (Paginated)",
                  min: 10,
                  max: 500,
                },
                {
                  key: "arxiv_page_size",
                  zh: "arXiv 单页 API 批大小",
                  en: "arXiv API Page Size",
                  min: 10,
                  max: 100,
                },
                {
                  key: "openalex_per_query",
                  zh: "OpenAlex 每条主题检索上限",
                  en: "OpenAlex Results per Query",
                  min: 5,
                  max: 100,
                },
                {
                  key: "dblp_per_query",
                  zh: "DBLP 顶会每条检索上限",
                  en: "DBLP Results per Query",
                  min: 5,
                  max: 80,
                },
                {
                  key: "openreview_per_query",
                  zh: "OpenReview 每条审稿主题上限",
                  en: "OpenReview Notes per Query",
                  min: 2,
                  max: 50,
                },
                {
                  key: "s2_citations_per_seed",
                  zh: "每篇奠基论文前向引用追踪上限",
                  en: "Forward Citations per Seed Paper",
                  min: 2,
                  max: 40,
                },
                {
                  key: "hf_backfill_weeks",
                  zh: "HuggingFace 历史周度回溯周数",
                  en: "HuggingFace Backfill Weeks",
                  min: 1,
                  max: 36,
                },
                {
                  key: "hf_per_day_limit",
                  zh: "HuggingFace 单期采样上限",
                  en: "HuggingFace Papers per Slice",
                  min: 5,
                  max: 80,
                },
                {
                  key: "max_dynamic_snowball_seeds",
                  zh: "动态高分/精读论文引用滚雪球种子数",
                  en: "Dynamic High-SNR Citation Snowball Seeds",
                  min: 0,
                  max: 40,
                },
                {
                  key: "concurrency",
                  zh: "多信源并行 HTTP 工作线程数",
                  en: "Parallel Harvester Workers",
                  min: 1,
                  max: 12,
                },
              ].map((fld) => {
                const val = Number(
                  draftCfg[fld.key as keyof PipelineConfigData] || 0
                );
                return (
                  <label
                    key={fld.key}
                    className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5 space-y-2 block"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[var(--ink-primary)]">
                        {locale === "zh" ? fld.zh : fld.en}
                      </span>
                      <span className="font-mono text-sm font-semibold text-[var(--accent-terracotta)]">
                        {val}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={fld.min}
                      max={fld.max}
                      value={val}
                      onChange={(e) =>
                        setDraftCfg({
                          ...draftCfg,
                          scale_profile: "custom",
                          [fld.key]: Number(e.target.value),
                        })
                      }
                      className="w-full accent-[#B85A3A] cursor-pointer"
                    />
                  </label>
                );
              })}
            </div>

            {/* Stateful Cursor Backfill & Scheduled Auto-Sync */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border-hairline)] pt-4">
              <div className="flex flex-wrap items-center gap-5">
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    id="cursor-backfill-toggle"
                    checked={draftCfg.enable_cursor_backfill !== false}
                    onChange={(e) =>
                      setDraftCfg({
                        ...draftCfg,
                        enable_cursor_backfill: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-[#B85A3A]"
                  />
                  <label
                    htmlFor="cursor-backfill-toggle"
                    className="font-medium text-[var(--ink-primary)]"
                  >
                    {l(
                      "启用增量游标历史深挖 (每次自动推进翻页游标，避免重复抓第 1 页)",
                      "Enable Stateful Cursor Backfill (advance historical offsets across runs)"
                    )}
                  </label>
                </div>

                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    id="auto-sync-toggle"
                    checked={draftCfg.auto_sync_enabled}
                    onChange={(e) =>
                      setDraftCfg({
                        ...draftCfg,
                        auto_sync_enabled: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-[#B85A3A]"
                  />
                  <label
                    htmlFor="auto-sync-toggle"
                    className="font-medium text-[var(--ink-primary)]"
                  >
                    {l(
                      "启用后台守护线程定时自动采集",
                      "Enable Scheduled Background Auto-Harvest"
                    )}
                  </label>

                  <select
                    value={draftCfg.auto_sync_interval_hours}
                    onChange={(e) =>
                      setDraftCfg({
                        ...draftCfg,
                        auto_sync_interval_hours: Number(e.target.value),
                      })
                    }
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[var(--ink-primary)]"
                  >
                    <option value={4}>{l("每 4 小时", "Every 4 hours")}</option>
                    <option value={8}>{l("每 8 小时", "Every 8 hours")}</option>
                    <option value={12}>{l("每 12 小时", "Every 12 hours")}</option>
                    <option value={24}>{l("每 24 小时", "Every 24 hours")}</option>
                  </select>
                </div>
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveConfig()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--ink-primary)] px-4 py-2 font-semibold text-[var(--bg-canvas)] hover:opacity-90"
              >
                <Activity className="h-3.5 w-3.5" />
                <span>{l("保存配额与并发配置", "Save Quota & Concurrency Config")}</span>
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: Admission Policy, Keyword Boosters & Quarantine */}
        {activeTab === "admission" && (
          <div className="space-y-5 text-xs">
            <div className="card-elevated rounded-2xl p-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <label className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5 space-y-2 block">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[var(--ink-primary)]">
                      {l("最低综合准入分阈值 (0 = 仅按负向规则过滤)", "Minimum Admission Score")}
                    </span>
                    <span className="font-mono font-semibold text-[var(--accent-terracotta)]">
                      {draftCfg.min_admission_score}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={65}
                    value={draftCfg.min_admission_score}
                    onChange={(e) =>
                      setDraftCfg({
                        ...draftCfg,
                        min_admission_score: Number(e.target.value),
                      })
                    }
                    className="w-full accent-[#B85A3A]"
                  />
                </label>

                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5 space-y-2.5">
                  <label className="flex items-center gap-2.5 text-[var(--ink-primary)]">
                    <input
                      type="checkbox"
                      checked={draftCfg.auto_distill_headlines}
                      onChange={(e) =>
                        setDraftCfg({
                          ...draftCfg,
                          auto_distill_headlines: e.target.checked,
                        })
                      }
                      className="accent-[#B85A3A]"
                    />
                    <span>
                      {l(
                        "入库时自动提炼中英双语高信噪比概念标题",
                        "Auto-distill bilingual conceptual headlines on ingest"
                      )}
                    </span>
                  </label>

                  <label className="flex items-center gap-2.5 text-[var(--ink-primary)]">
                    <input
                      type="checkbox"
                      checked={draftCfg.auto_wire_lineage}
                      onChange={(e) =>
                        setDraftCfg({
                          ...draftCfg,
                          auto_wire_lineage: e.target.checked,
                        })
                      }
                      className="accent-[#B85A3A]"
                    />
                    <span>
                      {l(
                        "前向引用命中奠基论文时自动织入演化族谱边",
                        "Auto-wire forward-citation edges into Lineage Graph"
                      )}
                    </span>
                  </label>
                </div>
              </div>

              {/* Custom Boost & Negative Keywords */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5 space-y-2">
                  <div className="font-medium text-[var(--ink-primary)]">
                    {l("优先加权关注词 (Custom Boost Keywords)", "Priority Boost Keywords")}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={boostInput}
                      onChange={(e) => setBoostInput(e.target.value)}
                      placeholder={l("输入主题词如：kanerva memory", "Add boost keyword...")}
                      className="flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--ink-primary)]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const v = boostInput.trim();
                        if (!v) return;
                        const next = {
                          ...draftCfg,
                          custom_boost_keywords: [
                            ...draftCfg.custom_boost_keywords,
                            v,
                          ],
                        };
                        setDraftCfg(next);
                        setBoostInput("");
                        handleSaveConfig(next);
                      }}
                      className="rounded-lg bg-[var(--accent-sage)] px-3 py-1.5 font-medium text-white dark:text-[#141412]"
                    >
                      {l("添加", "Add")}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {draftCfg.custom_boost_keywords.map((kw) => (
                      <span
                        key={kw}
                        className="inline-flex items-center gap-1 rounded bg-[var(--accent-sage-soft)] px-2 py-0.5 text-[11px] text-[var(--accent-sage)]"
                      >
                        +{kw}
                        <button
                          type="button"
                          onClick={() => {
                            const next = {
                              ...draftCfg,
                              custom_boost_keywords:
                                draftCfg.custom_boost_keywords.filter(
                                  (x) => x !== kw
                                ),
                            };
                            setDraftCfg(next);
                            handleSaveConfig(next);
                          }}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5 space-y-2">
                  <div className="font-medium text-[var(--ink-primary)]">
                    {l("自定义噪声拦截词 (Custom Negative Blocklist)", "Negative Noise Blocklist")}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={negInput}
                      onChange={(e) => setNegInput(e.target.value)}
                      placeholder={l("输入排除词如：prompt template", "Add blocklist term...")}
                      className="flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--ink-primary)]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const v = negInput.trim();
                        if (!v) return;
                        const next = {
                          ...draftCfg,
                          custom_negative_keywords: [
                            ...draftCfg.custom_negative_keywords,
                            v,
                          ],
                        };
                        setDraftCfg(next);
                        setNegInput("");
                        handleSaveConfig(next);
                      }}
                      className="rounded-lg bg-[var(--accent-terracotta)] px-3 py-1.5 font-medium text-white dark:text-[#141412]"
                    >
                      {l("拦截", "Block")}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {draftCfg.custom_negative_keywords.map((kw) => (
                      <span
                        key={kw}
                        className="inline-flex items-center gap-1 rounded bg-[var(--accent-terracotta-soft)] px-2 py-0.5 text-[11px] text-[var(--accent-terracotta)]"
                      >
                        −{kw}
                        <button
                          type="button"
                          onClick={() => {
                            const next = {
                              ...draftCfg,
                              custom_negative_keywords:
                                draftCfg.custom_negative_keywords.filter(
                                  (x) => x !== kw
                                ),
                            };
                            setDraftCfg(next);
                            handleSaveConfig(next);
                          }}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSaveConfig()}
                  className="rounded-xl bg-[var(--ink-primary)] px-4 py-2 font-semibold text-[var(--bg-canvas)]"
                >
                  {l("保存准入策略", "Save Admission Policy")}
                </button>
              </div>
            </div>

            {/* Quarantine Table with Rescue Action */}
            <div className="card-elevated rounded-2xl overflow-hidden">
              <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3">
                <h3 className="font-serif-editorial text-[15px] font-semibold text-[var(--ink-primary)]">
                  {l(
                    `噪声隔离审查区 (${state.quarantine_items.length})`,
                    `Noise Quarantine (${state.quarantine_items.length})`
                  )}
                </h3>
              </div>

              {state.quarantine_items.length === 0 ? (
                <div className="p-8 text-center text-[var(--ink-muted)]">
                  {l("当前隔离区为空。", "No quarantined items.")}
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {state.quarantine_items.map((item) => (
                    <div
                      key={item.canonical_key}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
                    >
                      <div className="min-w-0 flex-1">
                        <Link
                          href={paperHref(item.canonical_key)}
                          className="font-medium text-[var(--ink-primary)] hover:underline"
                        >
                          {item.title}
                        </Link>
                        <div className="mt-0.5 font-mono text-[11px] text-[var(--accent-terracotta)]">
                          {item.filter_reason}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleRescueQuarantine(item.canonical_key)
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--ink-primary)] hover:border-[var(--accent-sage)] hover:text-[var(--accent-sage)]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>{l("恢复至工作台", "Rescue")}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
