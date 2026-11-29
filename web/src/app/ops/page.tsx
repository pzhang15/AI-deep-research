"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Loader2 } from "lucide-react";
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

export default function OpsPage() {
  const [target, setTarget] = useState("2501.00663");
  const [diving, setDiving] = useState(false);
  const [logs, setLogs] = useState<Array<{ step: string; message: string }>>([]);
  const [completedKey, setCompletedKey] = useState<string | null>(null);

  const [refreshingRadar, setRefreshingRadar] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [sourcesData, setSourcesData] = useState<SourcesResponse | null>(null);

  const loadOps = useCallback(async () => {
    const srcRes = await apiFetch<SourcesResponse>("/api/ops/sources");
    setSourcesData(srcRes);
  }, []);

  useEffect(() => {
    loadOps();
  }, [loadOps]);

  const handleTriggerDeepDive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target.trim() || diving) return;
    setDiving(true);
    setCompletedKey(null);
    setLogs([{ step: "INIT", message: `准备解析 ${target.trim()}...` }]);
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
            { step: "DONE", message: `已完成 (${evt.extraction_mode} / ${evt.review_mode})` },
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
    setRefreshingRadar(true);
    setNotice(null);
    try {
      const res = await apiFetch<{ unique_candidates: number; kept: number; filtered_out: number }>(
        "/api/ops/radar?max_arxiv=12",
        { method: "POST" }
      );
      setNotice(`双语信源同步完成：更新 ${res.unique_candidates} 条，保留 ${res.kept} 条，过滤 ${res.filtered_out} 条。`);
      await loadOps();
    } finally {
      setRefreshingRadar(false);
    }
  };

  const handleEnrich = async () => {
    setEnriching(true);
    setNotice(null);
    try {
      const res = await apiFetch<{
        papers_enriched: number;
        new_citation_edges: number;
        bilingual: { links_added: number };
      }>("/api/ops/enrich?limit=10", { method: "POST" });
      setNotice(
        `多维增强完成：覆盖 ${res.papers_enriched} 篇论文，新增引用边 +${res.new_citation_edges}，双语对齐 +${res.bilingual.links_added}。`
      );
      await loadOps();
    } finally {
      setEnriching(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-6 py-7 space-y-8">
      <header className="flex flex-col gap-3 border-b border-[#E8E5DC] pb-6 sm:flex-row sm:items-baseline sm:justify-between">
        <div>
          <h1 className="font-serif-editorial text-2xl sm:text-[28px] font-semibold text-[#141413]">
            管线与信源状态
          </h1>
          <p className="mt-1 text-sm text-[#575652]">
            触发单篇 arXiv `.tar.gz` 源码深潜、多维学术信号补全与信源健康巡检。
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            disabled={enriching}
            onClick={handleEnrich}
            className="rounded-md border border-[#D5D1C6] bg-white px-3 py-1.5 text-[#2C2B29] hover:border-[#141413] disabled:opacity-40"
          >
            {enriching ? "增强中..." : "补全多维信号"}
          </button>
          <button
            type="button"
            disabled={refreshingRadar}
            onClick={handleRefreshRadar}
            className="rounded-md bg-[#141413] px-3.5 py-1.5 font-medium text-[#FAF9F5] hover:bg-[#C96442] disabled:opacity-40"
          >
            {refreshingRadar ? "同步中..." : "同步双语信源"}
          </button>
        </div>
      </header>

      {notice && (
        <div className="rounded-lg bg-[#F3F1EA] px-4 py-3 text-xs text-[#2C2B29]">
          {notice}
        </div>
      )}

      {/* Single-Paper Deep-Dive Trigger */}
      <section className="rounded-xl border border-[#E5E2D9] bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-serif-editorial text-lg font-medium text-[#141413]">
            单篇论文源码拆解
          </h2>
          {sourcesData && (
            <span className="font-mono text-[11px] text-[#7A7870]">
              {sourcesData.runtime.vertex_ready
                ? `● ${sourcesData.runtime.vertex_pass1_model}`
                : "○ Structural Mode"}{" "}
              · DB: {sourcesData.runtime.database_backend}
            </span>
          )}
        </div>

        <form onSubmit={handleTriggerDeepDive} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="输入 arXiv ID 或 URL，如 2501.00663"
            className="flex-1 rounded-lg border border-[#DCD8CC] bg-[#FAF9F5] px-3.5 py-2 font-mono text-xs text-[#141413] focus:border-[#C96442] focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={diving}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#C96442] px-4 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
          >
            {diving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            开始拆解
          </button>
        </form>

        {logs.length > 0 && (
          <div className="rounded-lg bg-[#191918] p-4 font-mono text-xs text-[#D8D6CE] space-y-1.5">
            {logs.map((l, idx) => (
              <div key={idx} className="flex gap-3">
                <span className="text-[#C96442] shrink-0">[{l.step}]</span>
                <span>{l.message}</span>
              </div>
            ))}
            {completedKey && (
              <div className="pt-2">
                <Link
                  href={`/artifact/${encodeURIComponent(completedKey)}`}
                  className="inline-flex items-center gap-1 text-[#FAF9F5] underline underline-offset-4"
                >
                  阅读 {completedKey} 拆解报告 <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Clean Source Table */}
      <section className="space-y-3">
        <h2 className="font-serif-editorial text-lg font-medium text-[#141413]">
          上游信源与 MCP 接口
        </h2>
        <div className="overflow-x-auto rounded-xl border border-[#E5E2D9] bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E8E5DC] text-[#8A8880] font-mono text-[11px]">
              <tr>
                <th className="px-5 py-3 font-normal">信源</th>
                <th className="px-4 py-3 font-normal">语种</th>
                <th className="px-4 py-3 font-normal">状态</th>
                <th className="px-4 py-3 font-normal text-right">最近抓取</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFECE4]">
              {(sourcesData?.sources || []).map((s) => (
                <tr key={s.source_id}>
                  <td className="px-5 py-3 text-[#141413] font-medium">{s.name}</td>
                  <td className="px-4 py-3 font-mono uppercase text-[#7A7870]">{s.lang}</td>
                  <td className="px-4 py-3 font-mono text-[#3B6E5C]">
                    {s.last_run?.status || "idle"}
                  </td>
                  <td className="px-4 py-3 font-mono text-right text-[#575652]">
                    {s.last_run ? `${s.last_run.items_fetched} 篇` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs font-mono text-[#8A8880]">
          Agent MCP Endpoint: POST /api/mcp · CLI: uv run research mcp
        </p>
      </section>
    </div>
  );
}
