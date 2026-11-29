"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  CheckCircle2,
  Cloud,
  Database,
  Loader2,
  Play,
  RefreshCw,
  Shield,
  Terminal,
  XCircle,
} from "lucide-react";
import { apiFetch, consumeSSE, SourceHealthItem } from "@/lib/api";

interface SourcesResponse {
  sources: SourceHealthItem[];
  runtime: {
    database_backend: string;
    gcs_bucket: string | null;
    vertex_ready: boolean;
    vertex_pass1_model: string;
    vertex_pass2_model: string;
  };
}

interface TaxonomyConfig {
  scoring_weights: Record<string, number>;
  pillars: Record<
    string,
    { short_code: string; name_zh: string; name_en: string; keywords: { strong: string[] } }
  >;
  negative_filters: {
    inference_serving: { reason: string; patterns: string[] };
    shallow_wrapper: { reason: string; patterns: string[] };
  };
}

export default function OpsPage() {
  const [target, setTarget] = useState("2501.00663");
  const [diving, setDiving] = useState(false);
  const [logs, setLogs] = useState<Array<{ step: string; message: string }>>([]);
  const [completedKey, setCompletedKey] = useState<string | null>(null);

  const [refreshingRadar, setRefreshingRadar] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [radarResult, setRadarResult] = useState<string | null>(null);

  const [sourcesData, setSourcesData] = useState<SourcesResponse | null>(null);
  const [taxonomy, setTaxonomy] = useState<TaxonomyConfig | null>(null);

  const loadOps = useCallback(async () => {
    const [srcRes, taxRes] = await Promise.all([
      apiFetch<SourcesResponse>("/api/ops/sources"),
      apiFetch<TaxonomyConfig>("/api/ops/taxonomy"),
    ]);
    setSourcesData(srcRes);
    setTaxonomy(taxRes);
  }, []);

  useEffect(() => {
    loadOps();
  }, [loadOps]);

  const handleTriggerDeepDive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target.trim() || diving) return;
    setDiving(true);
    setCompletedKey(null);
    setLogs([{ step: "INIT", message: `Queueing source-level deep-dive for ${target.trim()}...` }]);
    try {
      await consumeSSE("/api/ops/deep-dive", { target: target.trim() }, (evt) => {
        if (evt.event === "progress") {
          setLogs((prev) => [
            ...prev,
            { step: String(evt.step || ""), message: String(evt.message || "") },
          ]);
        } else if (evt.event === "complete") {
          setCompletedKey(String(evt.canonical_key || ""));
          setLogs((prev) => [
            ...prev,
            {
              step: "DONE",
              message: `Completed ${evt.canonical_key} (${evt.extraction_mode} / ${evt.review_mode})`,
            },
          ]);
        } else if (evt.event === "error") {
          setLogs((prev) => [...prev, { step: "ERROR", message: String(evt.message || "") }]);
        }
      });
    } finally {
      setDiving(false);
    }
  };

  const handleRefreshRadar = async () => {
    if (refreshingRadar) return;
    setRefreshingRadar(true);
    setRadarResult(null);
    try {
      const res = await apiFetch<{ unique_candidates: number; kept: number; filtered_out: number }>(
        "/api/ops/radar?max_arxiv=12",
        { method: "POST" }
      );
      setRadarResult(
        `扫描完成：新增/更新 ${res.unique_candidates} 篇候选，保留 ${res.kept} 篇，拦截噪音 ${res.filtered_out} 篇。`
      );
      await loadOps();
    } finally {
      setRefreshingRadar(false);
    }
  };

  const handleRunEnrich = async () => {
    if (enriching) return;
    setEnriching(true);
    setRadarResult(null);
    try {
      const res = await apiFetch<{
        papers_enriched: number;
        new_citation_edges: number;
        bilingual: { links_added: number; papers_resonated: number };
      }>("/api/ops/enrich?limit=10", { method: "POST" });
      setRadarResult(
        `多维信号增强完成：增强 ${res.papers_enriched} 篇论文（Semantic Scholar / OpenAlex / OpenReview / GitHub-HF），新增引用谱系边 +${res.new_citation_edges}，中英双语对齐 +${res.bilingual.links_added}。`
      );
      await loadOps();
    } finally {
      setEnriching(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900 flex items-center gap-2">
            <Terminal className="h-5 w-5 text-stone-800" />
            流水线控制台与采集源健康监控
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            手动触发任意 arXiv 论文 4 步源码级深潜、刷新双语雷达、执行多维学术/复现信号增强，并检视 MCP Agent 消费接口。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          <button
            type="button"
            disabled={enriching}
            onClick={handleRunEnrich}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3.5 py-2 text-xs font-medium text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${enriching ? "animate-spin" : ""}`} />
            {enriching ? "多维增强中..." : "执行多维信号增强"}
          </button>
          <button
            type="button"
            disabled={refreshingRadar}
            onClick={handleRefreshRadar}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-xs font-medium text-stone-800 hover:bg-stone-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshingRadar ? "animate-spin" : ""}`} />
            {refreshingRadar ? "正在抓取中英信源..." : "立即刷新双语雷达"}
          </button>
        </div>
      </div>

      {radarResult && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          {radarResult}
        </div>
      )}

      {/* Runtime Environment Summary */}
      {sourcesData && (
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-stone-200 bg-white p-4 flex items-center gap-3">
            <Database className="h-5 w-5 text-indigo-600 shrink-0" />
            <div>
              <div className="text-[11px] text-stone-500">Database Backend</div>
              <div className="font-mono text-xs font-semibold text-stone-900 uppercase">
                {sourcesData.runtime.database_backend}
              </div>
            </div>
          </div>
          <div className="rounded-xl border border-stone-200 bg-white p-4 flex items-center gap-3">
            <Cloud className="h-5 w-5 text-emerald-600 shrink-0" />
            <div>
              <div className="text-[11px] text-stone-500">Vertex AI Multi-Model Router (ADC)</div>
              <div className="font-mono text-xs font-semibold text-stone-900">
                {sourcesData.runtime.vertex_ready
                  ? `${sourcesData.runtime.vertex_pass1_model} / ${sourcesData.runtime.vertex_pass2_model}`
                  : "Local structural_dossier fallback"}
              </div>
            </div>
          </div>
          <div className="rounded-xl border border-stone-200 bg-white p-4 flex items-center gap-3">
            <Shield className="h-5 w-5 text-amber-600 shrink-0" />
            <div>
              <div className="text-[11px] text-stone-500">GCS Archive Bucket</div>
              <div className="font-mono text-xs font-semibold text-stone-900">
                {sourcesData.runtime.gcs_bucket || "Local cache/ & vault/"}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Ad-hoc Deep Dive Trigger */}
      <section className="rounded-xl border border-stone-200 bg-white p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-stone-900">单点 arXiv 论文源码级深潜队列</h2>
          <p className="mt-0.5 text-xs text-stone-500">
            输入任意 arXiv ID 或 URL（例如 <code>2501.00663</code>、<code>2502.16982</code>），实时追踪 4 步流水线日志。
          </p>
        </div>

        <form onSubmit={handleTriggerDeepDive} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="例如：2501.00663 或 https://arxiv.org/abs/2502.16982"
            className="flex-1 rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 font-mono text-xs text-stone-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={diving}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-stone-900 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-600 disabled:opacity-50"
          >
            {diving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            启动 4 步深潜
          </button>
        </form>

        {logs.length > 0 && (
          <div className="rounded-lg bg-stone-950 p-4 font-mono text-xs space-y-1.5">
            {logs.map((l, idx) => (
              <div key={idx} className="flex gap-2">
                <span className="text-indigo-400 shrink-0">[{l.step}]</span>
                <span className="text-stone-200">{l.message}</span>
              </div>
            ))}
            {completedKey && (
              <div className="pt-2">
                <Link
                  href={`/artifact/${encodeURIComponent(completedKey)}`}
                  className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-xs font-sans font-medium text-white hover:bg-emerald-500"
                >
                  打开 {completedKey} 深潜阅读器
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Sources Health Table */}
      <section className="rounded-xl border border-stone-200 bg-white overflow-hidden">
        <div className="border-b border-stone-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-stone-900">
            中英双语信源健康状态 (`config/sources.yaml`)
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-stone-50 text-stone-500 font-mono text-[11px]">
              <tr>
                <th className="px-5 py-2.5">Source</th>
                <th className="px-4 py-2.5">Lang</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Last Fetched</th>
                <th className="px-4 py-2.5">Last Run (UTC)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {(sourcesData?.sources || []).map((s) => (
                <tr key={s.source_id} className="hover:bg-stone-50/70">
                  <td className="px-5 py-3 font-medium text-stone-900">{s.name}</td>
                  <td className="px-4 py-3 font-mono uppercase text-stone-500">{s.lang}</td>
                  <td className="px-4 py-3">
                    {s.last_run?.status === "ok" ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-mono">
                        <CheckCircle2 className="h-3.5 w-3.5" /> ok
                      </span>
                    ) : s.last_run?.status === "error" ? (
                      <span className="inline-flex items-center gap-1 text-rose-700 font-mono">
                        <XCircle className="h-3.5 w-3.5" /> error
                      </span>
                    ) : (
                      <span className="font-mono text-stone-400">idle</span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-stone-700">
                    {s.last_run ? s.last_run.items_fetched : "—"}
                  </td>
                  <td className="px-4 py-3 font-mono text-stone-500">
                    {s.last_run?.ran_at ? s.last_run.ran_at.slice(0, 19).replace("T", " ") : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Taxonomy & Anti-Noise Preview */}
      {taxonomy && (
        <section className="rounded-xl border border-stone-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-stone-900">
              ASI 五大支柱权重与负向过滤词表 (`config/asi_taxonomy.yaml`)
            </h2>
            <div className="font-mono text-[11px] text-stone-500">
              Paradigm {taxonomy.scoring_weights.paradigm * 100}% · Rigor{" "}
              {taxonomy.scoring_weights.rigor * 100}% · Resonance{" "}
              {taxonomy.scoring_weights.resonance * 100}%
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-rose-100 bg-rose-50/40 p-3.5 space-y-2">
              <div className="text-xs font-semibold text-rose-900">
                拦截规则 1：纯推理部署 / 量化工程
              </div>
              <div className="flex flex-wrap gap-1.5">
                {taxonomy.negative_filters.inference_serving.patterns.map((pat) => (
                  <span
                    key={pat}
                    className="rounded bg-white border border-rose-200 px-1.5 py-0.5 font-mono text-[10.5px] text-rose-800"
                  >
                    {pat}
                  </span>
                ))}
              </div>
            </div>
            <div className="rounded-lg border border-amber-100 bg-amber-50/40 p-3.5 space-y-2">
              <div className="text-xs font-semibold text-amber-900">
                拦截规则 2：表层套壳 / Prompt Wrapper
              </div>
              <div className="flex flex-wrap gap-1.5">
                {taxonomy.negative_filters.shallow_wrapper.patterns.map((pat) => (
                  <span
                    key={pat}
                    className="rounded bg-white border border-amber-200 px-1.5 py-0.5 font-mono text-[10.5px] text-amber-900"
                  >
                    {pat}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
