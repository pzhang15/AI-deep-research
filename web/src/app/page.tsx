"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { apiFetch, ArtifactItem, RadarStats } from "@/lib/api";
import { getPillarMeta } from "@/lib/pillars";
import { SignalLandscape } from "@/components/SignalLandscape";
import { DossierSheet } from "@/components/DossierSheet";

type Lens = "frontier" | "tex" | "bilingual" | "code" | "all";

function cleanThesis(tldr: string, summary: string): string {
  const raw = (tldr || summary || "").replace(/^\[P\d\]\s*/, "").trim();
  return raw;
}

export default function MinimalistDashboardPage() {
  const [items, setItems] = useState<ArtifactItem[]>([]);
  const [stats, setStats] = useState<RadarStats | null>(null);
  const [filteredNoise, setFilteredNoise] = useState<ArtifactItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [pillar, setPillar] = useState<string>("all");
  const [lens, setLens] = useState<Lens>("frontier");
  const [search, setSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [showNoise, setShowNoise] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const [radarRes, statsRes, noiseRes] = await Promise.all([
        apiFetch<{ items: ArtifactItem[] }>("/api/radar?limit=120"),
        apiFetch<RadarStats>("/api/radar/stats"),
        apiFetch<{ items: ArtifactItem[] }>("/api/radar/filtered"),
      ]);
      setItems(radarRes.items);
      setStats(statsRes);
      setFilteredNoise(noiseRes.items);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
    const onRefresh = () => loadDashboard();
    window.addEventListener("observatory:refresh", onRefresh);
    return () => window.removeEventListener("observatory:refresh", onRefresh);
  }, [loadDashboard]);

  const tableItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (pillar !== "all" && it.primary_pillar !== pillar) return false;
      if (lens === "frontier" && it.total_score < 85 && !it.has_review && !it.is_bilingual) {
        return false;
      }
      if (lens === "tex" && !it.has_review) return false;
      if (lens === "bilingual" && !it.is_bilingual) return false;
      if (lens === "code" && !it.github_repo) return false;
      if (q) {
        const lab = (it.enrichment?.scholar?.labs || []).join(" ");
        const hay = `${it.title} ${it.tldr_zh} ${lab} ${it.canonical_key}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, pillar, lens, search]);

  const rescueNoise = async (key: string) => {
    await apiFetch(`/api/radar/${encodeURIComponent(key)}/rescue`, {
      method: "POST",
    });
    await loadDashboard();
  };

  return (
    <div className="mx-auto max-w-6xl px-6 sm:px-9 py-7 space-y-7">
      {/* Minimalist Single-Line Header */}
      <header className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
        <div>
          <h1 className="font-serif-editorial text-2xl font-semibold tracking-tight text-[#141413]">
            Signal Overview
          </h1>
        </div>
        {stats && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-[#7A7870]">
            <span>
              <strong className="font-medium text-[#141413]">{stats.reviewed_count}</strong> .tex 已拆解
            </span>
            <span>·</span>
            <span>
              <strong className="font-medium text-[#C96442]">
                {stats.bilingual_resonance_count}
              </strong>{" "}
              中英共振
            </span>
            <span>·</span>
            <span>
              <strong className="font-medium text-[#141413]">
                {stats.code_backed_count ?? 0}
              </strong>{" "}
              附开源代码
            </span>
          </div>
        )}
      </header>

      {/* Bespoke DataViz Section: 2D Frontier Scatter + 5-Pillar 1D Rug */}
      <SignalLandscape
        items={items}
        activePillar={pillar}
        onSelectPillar={setPillar}
        onSelectArtifact={(it) => setSelectedKey(it.canonical_key)}
      />

      {/* Minimalist Zero-Redundancy Signal Table */}
      <section className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex flex-wrap rounded-lg bg-[#EFECE4] p-0.5 text-xs">
            {(
              [
                { id: "frontier", label: "前沿突破 (≥85)" },
                { id: "tex", label: ".tex 已拆解" },
                { id: "bilingual", label: "中英共振" },
                { id: "code", label: "附训练代码" },
                { id: "all", label: `全部 (${items.length})` },
              ] as const
            ).map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => setLens(l.id)}
                className={`rounded-md px-3 py-1.5 transition-colors ${
                  lens === l.id
                    ? "bg-white font-medium text-[#141413] shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                    : "text-[#6E6C66] hover:text-[#141413]"
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-60">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A8880]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="筛选标题、实验室、概念..."
              className="w-full rounded-lg border border-[#E0DDD2] bg-white py-1.5 pl-8 pr-3 text-xs text-[#141413] placeholder:text-[#9C9A92] focus:border-[#C96442] focus:outline-none"
            />
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-[#E6E3D8] bg-white">
          {loading ? (
            <div className="flex items-center gap-2 px-6 py-14 text-xs text-[#8A8880]">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在同步研究信号...
            </div>
          ) : tableItems.length === 0 ? (
            <div className="px-6 py-14 text-center text-xs text-[#8A8880]">
              当前过滤条件下无匹配条目。
            </div>
          ) : (
            <div className="divide-y divide-[#F0EDE4]">
              {tableItems.map((it) => {
                const pm = getPillarMeta(it.primary_pillar);
                const lab = it.enrichment?.scholar?.labs?.[0];
                const cites = it.enrichment?.scholar?.citation_count || 0;
                const stars = it.enrichment?.repro?.github?.stars || 0;

                return (
                  <div
                    key={it.canonical_key}
                    onClick={() => setSelectedKey(it.canonical_key)}
                    className="group flex items-start gap-4 px-5 py-3.5 hover:bg-[#FAF9F5] cursor-pointer transition-colors"
                  >
                    {/* 1. Compact SNR + Micro Spark-Bars */}
                    <div
                      className="w-12 shrink-0 pt-0.5"
                      title={`Paradigm ${it.paradigm_score} · Rigor ${it.rigor_score} · Resonance ${it.resonance_score}`}
                    >
                      <div
                        className={`font-mono text-sm font-semibold ${
                          it.total_score >= 92 ? "text-[#C96442]" : "text-[#141413]"
                        }`}
                      >
                        {it.total_score.toFixed(1)}
                      </div>
                      {/* 3-pixel micro breakdown bar */}
                      <div className="mt-1 flex gap-0.5">
                        <span
                          className="h-1 rounded-xs bg-[#141413]/70"
                          style={{ width: `${Math.round(it.paradigm_score * 0.14)}px` }}
                        />
                        <span
                          className="h-1 rounded-xs bg-[#3B6E5C]/80"
                          style={{ width: `${Math.round(it.rigor_score * 0.14)}px` }}
                        />
                        <span
                          className="h-1 rounded-xs bg-[#C96442]/80"
                          style={{ width: `${Math.round(it.resonance_score * 0.12)}px` }}
                        />
                      </div>
                    </div>

                    {/* 2. Zero-Redundancy Title & One-Line Core Thesis */}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <h3 className="font-serif-editorial text-[15.5px] font-medium text-[#141413] group-hover:text-[#C96442] transition-colors">
                          {it.title}
                        </h3>
                        {lab && (
                          <span className="text-xs text-[#7A7870]">{lab}</span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-[#575652] line-clamp-1">
                        {cleanThesis(it.tldr_zh, it.summary_text)}
                      </p>
                    </div>

                    {/* 3. Right Compact Telemetry Column */}
                    <div className="hidden sm:flex shrink-0 items-center gap-3 pt-0.5 font-mono text-[11px] text-[#8A8880]">
                      {it.has_review && (
                        <span className="rounded bg-[#EFF5F2] px-1.5 py-0.5 text-[10px] font-medium text-[#3B6E5C]">
                          .tex
                        </span>
                      )}
                      {it.is_bilingual && (
                        <span className="rounded bg-[#FAF2EE] px-1.5 py-0.5 text-[10px] font-medium text-[#C96442]">
                          EN×ZH
                        </span>
                      )}
                      {cites > 0 && (
                        <span>
                          {cites >= 1000
                            ? `${(cites / 1000).toFixed(1)}k`
                            : cites}{" "}
                          cites
                        </span>
                      )}
                      {stars > 0 && (
                        <span>
                          ★{" "}
                          {stars >= 1000
                            ? `${(stars / 1000).toFixed(1)}k`
                            : stars}
                        </span>
                      )}
                      <span className="w-6 text-right text-[#6E6C66]">
                        {pm.short}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Subtle Single-Line Noise Gate Footer */}
      {filteredNoise.length > 0 && (
        <footer className="pt-2 text-xs text-[#8A8880]">
          <button
            type="button"
            onClick={() => setShowNoise((v) => !v)}
            className="hover:text-[#141413]"
          >
            {showNoise
              ? "▾ 收起拦截记录"
              : `▸ 已静默拦截 ${filteredNoise.length} 条纯推理工程/套壳噪音`}
          </button>
          {showNoise && (
            <div className="mt-3 divide-y divide-[#EFECE4] rounded-xl border border-[#E6E3D8] bg-white px-4">
              {filteredNoise.map((n) => (
                <div
                  key={n.canonical_key}
                  className="flex items-center justify-between gap-4 py-2.5"
                >
                  <span className="truncate text-[#3D3C38]">{n.title}</span>
                  <button
                    type="button"
                    onClick={() => rescueNoise(n.canonical_key)}
                    className="shrink-0 font-mono text-[11px] text-[#C96442] hover:underline"
                  >
                    恢复
                  </button>
                </div>
              ))}
            </div>
          )}
        </footer>
      )}

      {/* Slide-Over Markdown / Formula / Code Dossier Sheet */}
      <DossierSheet
        canonicalKey={selectedKey}
        onClose={() => setSelectedKey(null)}
        onUpdated={loadDashboard}
      />
    </div>
  );
}
