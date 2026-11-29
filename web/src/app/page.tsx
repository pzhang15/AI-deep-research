"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Loader2, Search } from "lucide-react";
import { apiFetch, ArtifactItem, consumeSSE, RadarStats } from "@/lib/api";
import { getPillarMeta, PILLARS } from "@/lib/pillars";

type SnrMode = "high" | "all" | "reviewed" | "bilingual";

export default function SignalTriagePage() {
  const router = useRouter();
  const [stats, setStats] = useState<RadarStats | null>(null);
  const [items, setItems] = useState<ArtifactItem[]>([]);
  const [filteredItems, setFilteredItems] = useState<ArtifactItem[]>([]);
  const [loading, setLoading] = useState(true);

  // First-principles SNR controls: default to High-SNR so noise never crowds breakthroughs
  const [pillar, setPillar] = useState<string>("all");
  const [snrMode, setSnrMode] = useState<SnrMode>("high");
  const [search, setSearch] = useState("");
  const [noiseOpen, setNoiseOpen] = useState(false);

  const [divingKey, setDivingKey] = useState<string | null>(null);
  const [diveStatus, setDiveStatus] = useState<string>("");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ limit: "100" });
      if (pillar !== "all") qs.set("pillar", pillar);
      if (snrMode === "bilingual") qs.set("bilingual_only", "true");
      if (snrMode === "reviewed") qs.set("has_review_only", "true");
      if (search.trim()) qs.set("q", search.trim());

      const [statsRes, listRes, filtRes] = await Promise.all([
        apiFetch<RadarStats>("/api/radar/stats"),
        apiFetch<{ items: ArtifactItem[] }>(`/api/radar?${qs.toString()}`),
        apiFetch<{ items: ArtifactItem[] }>("/api/radar/filtered"),
      ]);
      setStats(statsRes);
      setItems(listRes.items);
      setFilteredItems(filtRes.items);
    } finally {
      setLoading(false);
    }
  }, [pillar, snrMode, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const visibleItems = useMemo(() => {
    if (snrMode === "high") {
      return items.filter((it) => it.total_score >= 70 || it.has_review || it.is_bilingual);
    }
    return items;
  }, [items, snrMode]);

  const handleDeepDive = async (canonicalKey: string) => {
    if (divingKey) return;
    setDivingKey(canonicalKey);
    setDiveStatus("正在拉取 .tex 源码...");
    try {
      await consumeSSE(
        `/api/artifacts/${encodeURIComponent(canonicalKey)}/deep-dive`,
        null,
        (evt) => {
          if (evt.event === "progress") {
            setDiveStatus(`${evt.step}`);
          } else if (evt.event === "complete") {
            router.push(`/artifact/${encodeURIComponent(canonicalKey)}`);
          } else if (evt.event === "error") {
            setDiveStatus(`失败: ${evt.message}`);
          }
        }
      );
      await loadData();
    } finally {
      setDivingKey(null);
    }
  };

  const handleRescue = async (canonicalKey: string) => {
    await apiFetch(`/api/radar/${encodeURIComponent(canonicalKey)}/rescue`, {
      method: "POST",
    });
    await loadData();
  };

  return (
    <div className="space-y-8">
      {/* Calm Editorial Masthead */}
      <header className="space-y-2 border-b border-[#E8E5DC] pb-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-baseline sm:justify-between">
          <h1 className="font-serif-editorial text-2xl sm:text-[28px] font-semibold tracking-tight text-[#141413]">
            ASI 底层研究信号分流
          </h1>
          <div className="text-xs font-mono text-[#8A8880]">
            {stats
              ? `${stats.reviewed_count} 篇源码已拆解 · ${stats.bilingual_resonance_count} 篇中英共振 · 已静默拦截 ${stats.filtered_noise_count} 篇噪音`
              : "正在同步多维信源..."}
          </div>
        </div>
        <p className="max-w-2xl text-[14px] leading-relaxed text-[#575652]">
          按范式突破度、数学与代码严谨度、跨语种社区信号自动降噪。默认仅呈现高信噪比条目。
        </p>
      </header>

      {/* Single Calm Control Strip: SNR Lens + Pillar Tabs + Instant Search */}
      <section className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {/* SNR Lens */}
          <div className="inline-flex items-center rounded-lg bg-[#EFECE4] p-0.5 text-xs">
            {(
              [
                { id: "high", label: "高信噪比 (≥70)" },
                { id: "reviewed", label: "已拆解 .tex" },
                { id: "bilingual", label: "中英共振" },
                { id: "all", label: `全部 (${items.length})` },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setSnrMode(m.id)}
                className={`rounded-md px-3 py-1.5 transition-colors ${
                  snrMode === m.id
                    ? "bg-white font-medium text-[#141413] shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                    : "text-[#6E6C66] hover:text-[#141413]"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Search */}
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A8880]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="筛选标题、机构、概念..."
              className="w-full rounded-lg border border-[#E2DFD5] bg-white py-1.5 pl-8 pr-3 text-xs text-[#141413] placeholder:text-[#9C9A92] focus:border-[#C96442] focus:outline-none"
            />
          </div>
        </div>

        {/* Quiet Typographic Pillar Filter */}
        <div className="flex items-center gap-4 overflow-x-auto whitespace-nowrap border-b border-[#E8E5DC] pb-2.5 text-[13px]">
          <button
            type="button"
            onClick={() => setPillar("all")}
            className={`transition-colors ${
              pillar === "all"
                ? "font-medium text-[#141413] underline decoration-[#C96442] decoration-2 underline-offset-8"
                : "text-[#7A7870] hover:text-[#141413]"
            }`}
          >
            全部方向
          </button>
          {PILLARS.map((p) => {
            const active = pillar === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setPillar(p.id)}
                className={`transition-colors ${
                  active
                    ? "font-medium text-[#141413] underline decoration-[#C96442] decoration-2 underline-offset-8"
                    : "text-[#7A7870] hover:text-[#141413]"
                }`}
              >
                <span className="font-mono text-[11px] mr-1 opacity-70">{p.short}</span>
                {p.nameZh}
              </button>
            );
          })}
        </div>
      </section>

      {/* Editorial Signal List (No boxy SaaS cards, pure typographic hierarchy) */}
      {loading ? (
        <div className="flex items-center gap-2 py-16 text-sm text-[#7A7870]">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在整理信号流...
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="py-16 text-center text-sm text-[#7A7870]">
          当前高信噪比视图下暂无匹配项。可切换至「全部」或调整筛选词。
        </div>
      ) : (
        <section className="divide-y divide-[#E8E5DC]">
          {visibleItems.map((item) => {
            const pm = getPillarMeta(item.primary_pillar);
            const isDiving = divingKey === item.canonical_key;
            const labs = item.enrichment?.scholar?.labs || [];
            const cites = item.enrichment?.scholar?.citation_count || 0;
            const stars = item.enrichment?.repro?.github?.stars || 0;

            return (
              <article
                key={item.canonical_key}
                className="group py-6 first:pt-2 transition-colors"
              >
                <div className="flex items-start gap-4 sm:gap-6">
                  {/* Left: Single Tabular SNR Score */}
                  <div
                    className="w-12 sm:w-14 shrink-0 pt-0.5 text-right"
                    title={`Paradigm ${item.paradigm_score} · Rigor ${item.rigor_score} · Resonance ${item.resonance_score}`}
                  >
                    <div
                      className={`font-mono text-base sm:text-lg font-medium ${
                        item.total_score >= 90 ? "text-[#C96442]" : "text-[#141413]"
                      }`}
                    >
                      {item.total_score.toFixed(1)}
                    </div>
                    <div className="text-[10px] font-mono uppercase tracking-wider text-[#9C9A92]">
                      SNR
                    </div>
                  </div>

                  {/* Center: Pure Editorial Hierarchy */}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    {/* Quiet Metadata Eyebrow */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#6E6C66]">
                      <span className="font-medium text-[#2C2B29]">
                        {pm.short} {pm.nameZh}
                      </span>
                      {labs.length > 0 && (
                        <>
                          <span className="text-[#C8C4B8]">·</span>
                          <span>{labs.slice(0, 2).join(", ")}</span>
                        </>
                      )}
                      {item.is_bilingual && (
                        <>
                          <span className="text-[#C8C4B8]">·</span>
                          <span className="font-medium text-[#C96442]">中英共振</span>
                        </>
                      )}
                      {cites > 0 && (
                        <>
                          <span className="text-[#C8C4B8]">·</span>
                          <span className="font-mono text-[11px]">引用 {cites.toLocaleString()}</span>
                        </>
                      )}
                      {stars > 0 && (
                        <>
                          <span className="text-[#C8C4B8]">·</span>
                          <span className="font-mono text-[11px]">★ {stars.toLocaleString()}</span>
                        </>
                      )}
                    </div>

                    {/* Serif Paper Title */}
                    <h2 className="font-serif-editorial text-[18px] sm:text-[19px] font-medium leading-snug text-[#141413]">
                      <Link
                        href={`/artifact/${encodeURIComponent(item.canonical_key)}`}
                        className="hover:text-[#C96442] transition-colors"
                      >
                        {item.title}
                      </Link>
                    </h2>

                    {/* Core First-Principles Thesis */}
                    <p className="text-[14px] leading-relaxed text-[#4A4945] pt-0.5">
                      {item.tldr_zh || item.summary_text}
                    </p>

                    {/* Subtle Source Trail & Action */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs">
                      <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[#8A8880]">
                        <span>{item.canonical_key}</span>
                        {[...item.zh_mentions, ...item.en_mentions].slice(0, 4).map((m, idx) => (
                          <a
                            key={idx}
                            href={m.url}
                            target="_blank"
                            rel="noreferrer"
                            className="hover:text-[#141413] underline decoration-[#D5D1C6] underline-offset-4 transition-colors"
                          >
                            {m.source}
                          </a>
                        ))}
                      </div>

                      <div className="flex items-center gap-3">
                        {item.has_review ? (
                          <Link
                            href={`/artifact/${encodeURIComponent(item.canonical_key)}`}
                            className="inline-flex items-center gap-1 rounded-md bg-[#141413] px-3 py-1 text-xs font-medium text-[#FAF9F5] hover:bg-[#C96442] transition-colors"
                          >
                            阅读三阶拆解
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </Link>
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(divingKey)}
                            onClick={() => handleDeepDive(item.canonical_key)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-[#D5D1C6] bg-white px-2.5 py-1 text-xs text-[#2C2B29] hover:border-[#141413] disabled:opacity-40 transition-colors"
                          >
                            {isDiving ? (
                              <>
                                <Loader2 className="h-3 w-3 animate-spin" />
                                {diveStatus || "拆解中"}
                              </>
                            ) : (
                              "拆解 .tex 源码"
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* Quiet Footer Noise Audit */}
      <footer className="border-t border-[#E8E5DC] pt-6 text-xs text-[#7A7870]">
        <button
          type="button"
          onClick={() => setNoiseOpen((v) => !v)}
          className="hover:text-[#141413] transition-colors"
        >
          {noiseOpen ? "▾ 收起被拦截条目" : `▸ 已自动静默过滤 ${filteredItems.length} 篇纯推理部署与套壳应用（点击审计）`}
        </button>

        {noiseOpen && (
          <div className="mt-4 divide-y divide-[#E8E5DC] rounded-lg border border-[#E8E5DC] bg-white px-4">
            {filteredItems.length === 0 ? (
              <div className="py-4 text-[#8A8880]">当前周期暂无被过滤噪音。</div>
            ) : (
              filteredItems.map((fi) => (
                <div
                  key={fi.canonical_key}
                  className="flex items-center justify-between gap-4 py-3"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[#2C2B29]">{fi.title}</div>
                    <div className="font-mono text-[11px] text-[#8A8880]">{fi.filter_reason}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRescue(fi.canonical_key)}
                    className="shrink-0 rounded border border-[#D5D1C6] px-2.5 py-1 text-xs text-[#2C2B29] hover:border-[#141413]"
                  >
                    移回信号流
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </footer>
    </div>
  );
}
