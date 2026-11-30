"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Loader2 } from "lucide-react";
import { apiFetch, ArtifactItem, consumeSSE, paperHref, SourceHealthItem } from "@/lib/api";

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

export default function AmbientSourcesSettingsPage() {
  const [target, setTarget] = useState("2501.00663");
  const [diving, setDiving] = useState(false);
  const [logs, setLogs] = useState<Array<{ step: string; message: string }>>([]);
  const [completedKey, setCompletedKey] = useState<string | null>(null);

  const [refreshingRadar, setRefreshingRadar] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [sourcesData, setSourcesData] = useState<SourcesResponse | null>(null);
  const [filteredNoise, setFilteredNoise] = useState<ArtifactItem[]>([]);

  const loadSettings = useCallback(async () => {
    const [srcRes, noiseRes] = await Promise.all([
      apiFetch<SourcesResponse>("/api/ops/sources"),
      apiFetch<{ items: ArtifactItem[] }>("/api/radar/filtered"),
    ]);
    setSourcesData(srcRes);
    setFilteredNoise(noiseRes.items);
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const handleTriggerDeepDive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target.trim() || diving) return;
    setDiving(true);
    setCompletedKey(null);
    setLogs([{ step: "准备", message: `正在解析 ${target.trim()}...` }]);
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
            { step: "完成", message: "深度精读手稿已写入文献库" },
          ]);
          window.dispatchEvent(new CustomEvent("observatory:refresh"));
        } else if (evt.event === "error") {
          setLogs((prev) => [
            ...prev,
            { step: "异常", message: String(evt.message || "") },
          ]);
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
      const res = await apiFetch<{
        unique_candidates: number;
        kept: number;
        filtered_out: number;
      }>("/api/ops/radar?max_arxiv=12", { method: "POST" });
      setNotice(
        `信源采集完成：扫描 ${res.unique_candidates} 条，收录基础研究 ${res.kept} 篇，静默排除非基础研究噪音 ${res.filtered_out} 条。`
      );
      await loadSettings();
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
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
      }>("/api/ops/enrich?limit=10", { method: "POST" });
      setNotice(
        `学术元数据补全完成：更新 ${res.papers_enriched} 篇文献，新增引用脉络 +${res.new_citation_edges}。`
      );
      await loadSettings();
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
    } finally {
      setEnriching(false);
    }
  };

  const rescueNoise = async (key: string) => {
    await apiFetch(`/api/radar/${encodeURIComponent(key)}/rescue`, {
      method: "POST",
    });
    await loadSettings();
    window.dispatchEvent(new CustomEvent("observatory:refresh"));
  };

  return (
    <div className="mx-auto max-w-4xl px-5 sm:px-8 py-6 sm:py-8 space-y-8">
      <header className="space-y-3 border-b border-[#E6E2D6] pb-5">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs text-[#6B6961] hover:text-[#161614]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          返回研究简报
        </Link>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-baseline sm:justify-between">
          <div>
            <h1 className="font-serif-editorial text-2xl font-semibold text-[#161614]">
              底层信源与自动采集设置
            </h1>
            <p className="mt-1 text-xs text-[#6B6961]">
              幕后自治研究引擎配置（日常使用可直接通过快捷键 ⌘K 搜索或派发文献）。
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              disabled={enriching}
              onClick={handleEnrich}
              className="rounded-lg border border-[#D5D0C3] bg-white px-3 py-1.5 text-[#2E2D2A] hover:border-[#161614] disabled:opacity-40"
            >
              {enriching ? "补全中..." : "补全学术与代码元数据"}
            </button>
            <button
              type="button"
              disabled={refreshingRadar}
              onClick={handleRefreshRadar}
              className="rounded-lg bg-[#161614] px-3.5 py-1.5 font-medium text-[#FAF8F4] hover:bg-[#B85A3A] disabled:opacity-40"
            >
              {refreshingRadar ? "采集中..." : "立即同步多源文献"}
            </button>
          </div>
        </div>
      </header>

      {notice && (
        <div className="rounded-xl border border-[#E6E2D6] bg-[#F5F2EA] px-4 py-3 text-xs text-[#2E2D2A]">
          {notice}
        </div>
      )}

      {/* Manual Deep-Read Dispatch */}
      <section className="card-elevated rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-serif-editorial text-lg font-semibold text-[#161614]">
            指定 arXiv 文献生成深度精读手稿
          </h2>
          {sourcesData && (
            <span className="font-mono text-[11px] text-[#7D7A71]">
              {sourcesData.runtime.vertex_ready
                ? `● Vertex AI (${sourcesData.runtime.vertex_pass1_model})`
                : "○ 本地结构化解析模式"}{" "}
              · {sourcesData.runtime.database_backend}
            </span>
          )}
        </div>

        <form onSubmit={handleTriggerDeepDive} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="输入 arXiv ID 或链接，如 2501.00663"
            className="flex-1 rounded-lg border border-[#DFDBD0] bg-[#FAF8F4] px-3.5 py-2 font-mono text-xs text-[#161614] focus:border-[#B85A3A] focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={diving}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#B85A3A] px-4 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
          >
            {diving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            生成精读手稿
          </button>
        </form>

        {logs.length > 0 && (
          <div className="rounded-xl border border-[#EAE6DC] bg-[#FAF8F4] p-4 font-mono text-xs text-[#3A3935] space-y-1.5">
            {logs.map((l, idx) => (
              <div key={idx} className="flex gap-3">
                <span className="text-[#B85A3A] shrink-0">[{l.step}]</span>
                <span>{l.message}</span>
              </div>
            ))}
            {completedKey && (
              <div className="pt-2">
                <Link
                  href={paperHref(completedKey)}
                  className="inline-flex items-center gap-1 font-medium text-[#161614] underline underline-offset-4"
                >
                  打开《{completedKey}》深度精读室 <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Source Feeds */}
      <section className="space-y-3">
        <h2 className="font-serif-editorial text-lg font-semibold text-[#161614]">
          上游学术信源连接
        </h2>
        <div className="card-elevated overflow-x-auto rounded-2xl">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#EAE6DC] bg-[#F7F4EC]/70 text-[#7D7A71] font-mono text-[11px]">
              <tr>
                <th className="px-5 py-3 font-normal">信源名称</th>
                <th className="px-4 py-3 font-normal">语种</th>
                <th className="px-4 py-3 font-normal">连接状态</th>
                <th className="px-5 py-3 font-normal text-right">最近扫描</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFECE3]">
              {(sourcesData?.sources || []).map((s) => (
                <tr key={s.source_id}>
                  <td className="px-5 py-3 text-[#161614] font-medium">{s.name}</td>
                  <td className="px-4 py-3 font-mono uppercase text-[#7D7A71]">{s.lang}</td>
                  <td className="px-4 py-3 font-mono text-[#366857]">
                    {s.last_run?.status || "ready"}
                  </td>
                  <td className="px-5 py-3 font-mono text-right text-[#5A5852]">
                    {s.last_run ? `${s.last_run.items_fetched} 条` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Quiet Admission Gate Audit (Moved completely off Home Page!) */}
      {filteredNoise.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-serif-editorial text-base font-semibold text-[#5A5852]">
            准入闸门已静默排除的非基础研究条目 ({filteredNoise.length})
          </h2>
          <div className="card-elevated rounded-2xl divide-y divide-[#EFECE3] px-5">
            {filteredNoise.map((n) => (
              <div
                key={n.canonical_key}
                className="flex items-center justify-between gap-4 py-3 text-xs"
              >
                <span className="truncate text-[#4A4843]">{n.title}</span>
                <button
                  type="button"
                  onClick={() => rescueNoise(n.canonical_key)}
                  className="shrink-0 font-mono text-[11px] text-[#B85A3A] hover:underline"
                >
                  移入文献流
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
