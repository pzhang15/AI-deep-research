"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Code2,
  ExternalLink,
  Filter,
  GitBranch,
  Languages,
  Loader2,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Star,
} from "lucide-react";
import { apiFetch, ArtifactItem, consumeSSE, RadarStats } from "@/lib/api";
import { getPillarMeta, PILLARS } from "@/lib/pillars";

export default function RadarHomePage() {
  const router = useRouter();
  const [stats, setStats] = useState<RadarStats | null>(null);
  const [items, setItems] = useState<ArtifactItem[]>([]);
  const [filteredItems, setFilteredItems] = useState<ArtifactItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [pillar, setPillar] = useState<string>("all");
  const [bilingualOnly, setBilingualOnly] = useState(false);
  const [hasRepoOnly, setHasRepoOnly] = useState(false);
  const [hasReviewOnly, setHasReviewOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [noiseOpen, setNoiseOpen] = useState(false);

  // Per-card live deep-dive progress
  const [divingKey, setDivingKey] = useState<string | null>(null);
  const [diveStatus, setDiveStatus] = useState<string>("");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (pillar !== "all") qs.set("pillar", pillar);
      if (bilingualOnly) qs.set("bilingual_only", "true");
      if (hasRepoOnly) qs.set("has_repo_only", "true");
      if (hasReviewOnly) qs.set("has_review_only", "true");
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
  }, [pillar, bilingualOnly, hasRepoOnly, hasReviewOnly, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleDeepDive = async (canonicalKey: string) => {
    if (divingKey) return;
    setDivingKey(canonicalKey);
    setDiveStatus("初始化 4 步 LaTeX 深潜流水线...");
    try {
      await consumeSSE(
        `/api/artifacts/${encodeURIComponent(canonicalKey)}/deep-dive`,
        null,
        (evt) => {
          if (evt.event === "progress") {
            setDiveStatus(`[${evt.step}] ${evt.message}`);
          } else if (evt.event === "complete") {
            setDiveStatus("深潜完成，正在跳转阅读器...");
            router.push(`/artifact/${encodeURIComponent(canonicalKey)}`);
          } else if (evt.event === "error") {
            setDiveStatus(`失败: ${evt.message}`);
          }
        }
      );
      await loadData();
    } catch (err) {
      setDiveStatus(`错误: ${err instanceof Error ? err.message : String(err)}`);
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
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
            每日中英双语 ASI 底层技术雷达
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            自动屏蔽纯推理部署工程与表层套壳，聚焦架构拓展、训练动力学、Agent 世界模型、持续可塑性与 RSI 五大支柱。
          </p>
        </div>
        <Link
          href="/ops"
          className="inline-flex items-center gap-1.5 self-start rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:border-stone-300 hover:bg-stone-50 transition-colors"
        >
          <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
          手动触发 arXiv 深潜 / 刷新雷达
        </Link>
      </div>

      {/* Top Metrics Bar */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          { label: "扫描信源数", value: stats?.sources_scanned ?? "—", sub: "EN × ZH 实时监控" },
          { label: "Tier S/A 深潜队列", value: stats?.deep_dive_count ?? "—", sub: "含 24 篇奠基基线" },
          { label: "Tier B 雷达追踪", value: stats?.radar_count ?? "—", sub: "五大支柱候选池" },
          { label: "已生成深潜报告", value: stats?.reviewed_count ?? "—", sub: "LaTeX 公式 + 源码" },
          {
            label: "已拦截噪音",
            value: stats?.filtered_noise_count ?? "—",
            sub: `双语共振 ${stats?.bilingual_resonance_count ?? 0}`,
          },
        ].map((m) => (
          <div
            key={m.label}
            className="rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.02)]"
          >
            <div className="text-[11px] font-medium text-stone-500">{m.label}</div>
            <div className="mt-1 font-mono text-2xl font-semibold tracking-tight text-stone-900">
              {m.value}
            </div>
            <div className="mt-0.5 text-[11px] text-stone-400">{m.sub}</div>
          </div>
        ))}
      </section>

      {/* Multi-dimensional Filter Bar */}
      <section className="rounded-xl border border-stone-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPillar("all")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              pillar === "all"
                ? "bg-stone-900 text-white"
                : "bg-stone-100 text-stone-600 hover:bg-stone-200"
            }`}
          >
            All Pillars
          </button>
          {PILLARS.map((p) => {
            const active = pillar === p.id;
            const count = stats?.pillar_counts?.[p.id] ?? 0;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setPillar(p.id)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? `${p.badgeBg} ${p.badgeText} ring-1 ring-inset ring-current/25`
                    : "border-stone-200 bg-white text-stone-600 hover:bg-stone-50"
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${p.dotBg}`} />
                <span>
                  {p.short} {p.nameZh}
                </span>
                <span className="font-mono text-[10px] opacity-70">{count}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-stone-100">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-400">
              <Filter className="h-3 w-3" /> 信号筛选
            </span>
            <button
              type="button"
              onClick={() => setBilingualOnly((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition-colors ${
                bilingualOnly
                  ? "border-indigo-300 bg-indigo-50 text-indigo-700 font-medium"
                  : "border-stone-200 text-stone-600 hover:bg-stone-50"
              }`}
            >
              <Languages className="h-3.5 w-3.5" />
              仅看中英共振 (EN×ZH)
            </button>
            <button
              type="button"
              onClick={() => setHasRepoOnly((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition-colors ${
                hasRepoOnly
                  ? "border-emerald-300 bg-emerald-50 text-emerald-700 font-medium"
                  : "border-stone-200 text-stone-600 hover:bg-stone-50"
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              附带训练源码 (GitHub)
            </button>
            <button
              type="button"
              onClick={() => setHasReviewOnly((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition-colors ${
                hasReviewOnly
                  ? "border-amber-300 bg-amber-50 text-amber-800 font-medium"
                  : "border-stone-200 text-stone-600 hover:bg-stone-50"
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              已生成 LaTeX 深潜报告
            </button>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索论文标题、学者、arXiv ID..."
              className="w-full rounded-lg border border-stone-200 bg-stone-50 py-1.5 pl-8 pr-3 text-xs text-stone-900 placeholder:text-stone-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* Radar Feed */}
      {loading ? (
        <div className="flex items-center justify-center py-20 text-sm text-stone-500 gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在加载 ASI 技术雷达...
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-300 bg-white py-14 text-center text-sm text-stone-500">
          当前筛选条件下暂无条目，请放宽过滤条件或前往「流水线控制台」刷新雷达。
        </div>
      ) : (
        <section className="space-y-3">
          {items.map((item) => {
            const pm = getPillarMeta(item.primary_pillar);
            const isDiving = divingKey === item.canonical_key;
            return (
              <article
                key={item.canonical_key}
                className="rounded-xl border border-stone-200 bg-white p-5 transition-all hover:border-stone-300 hover:shadow-xs"
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="flex-1 min-w-0 space-y-2.5">
                    {/* Badges row */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${pm.badgeBg} ${pm.badgeText}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${pm.dotBg}`} />
                        {pm.short} · {pm.nameZh}
                      </span>
                      {item.secondary_pillars.map((sp) => {
                        const spm = getPillarMeta(sp);
                        return (
                          <span
                            key={sp}
                            className="inline-flex items-center rounded-md border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-[10px] font-mono text-stone-600"
                          >
                            +{spm.short}
                          </span>
                        );
                      })}
                      {item.is_seed_lineage && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-mono font-medium text-amber-800">
                          <Star className="h-3 w-3 fill-amber-500 text-amber-600" />
                          SEED BASELINE
                        </span>
                      )}
                      {item.is_bilingual && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-mono font-medium text-indigo-700">
                          EN × ZH 共振
                        </span>
                      )}
                      <span className="font-mono text-[11px] text-stone-400">
                        {item.canonical_key}
                      </span>
                    </div>

                    {/* Title */}
                    <h2 className="text-base font-semibold leading-snug text-stone-900">
                      <Link
                        href={`/artifact/${encodeURIComponent(item.canonical_key)}`}
                        className="hover:text-indigo-700 transition-colors"
                      >
                        {item.title}
                      </Link>
                    </h2>

                    {/* Authors */}
                    {item.authors && (
                      <p className="truncate text-xs text-stone-500">{item.authors}</p>
                    )}

                    {/* First-principles Chinese TLDR */}
                    <p className="text-[13.5px] leading-relaxed text-stone-700">
                      {item.tldr_zh || item.summary_text}
                    </p>

                    {/* Bilingual source & multi-dimensional signal badges */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {(item.enrichment?.scholar?.labs || []).slice(0, 2).map((lab) => (
                        <span
                          key={lab}
                          className="inline-flex items-center rounded-md border border-stone-300 bg-stone-100 px-2 py-0.5 text-[10.5px] font-medium text-stone-800"
                        >
                          {lab}
                        </span>
                      ))}
                      {(item.enrichment?.scholar?.citation_count || 0) > 0 && (
                        <span className="inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50/70 px-2 py-0.5 text-[10.5px] font-mono text-indigo-800">
                          Cites {item.enrichment?.scholar?.citation_count}
                        </span>
                      )}
                      {(item.enrichment?.repro?.github?.stars || 0) > 0 && (
                        <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50/70 px-2 py-0.5 text-[10.5px] font-mono text-emerald-800">
                          ★ {item.enrichment?.repro?.github?.stars?.toLocaleString()}
                        </span>
                      )}
                      {[...item.en_mentions, ...item.zh_mentions].slice(0, 5).map((m, idx) => (
                        <a
                          key={idx}
                          href={m.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] font-mono text-stone-600 hover:border-stone-300 hover:bg-stone-100 hover:text-stone-900 transition-colors"
                        >
                          <span>{m.label || m.source}</span>
                          <ExternalLink className="h-2.5 w-2.5 opacity-60" />
                        </a>
                      ))}
                      {item.github_repo && (
                        <a
                          href={`https://github.com/${item.github_repo}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50/70 px-2 py-0.5 text-[11px] font-mono text-emerald-800 hover:bg-emerald-100 transition-colors"
                        >
                          <GitBranch className="h-3 w-3" />
                          {item.github_repo}
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Right column: 3D Score Breakdown & Action */}
                  <div className="flex shrink-0 flex-col justify-between gap-3 lg:w-56 lg:border-l lg:border-stone-100 lg:pl-4">
                    <div>
                      <div className="flex items-baseline justify-between">
                        <span className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
                          ASI Score
                        </span>
                        <span className="font-mono text-xl font-bold text-stone-900">
                          {item.total_score.toFixed(1)}
                        </span>
                      </div>
                      <div className="mt-2 space-y-1.5 text-[11px] font-mono">
                        {[
                          { k: "Paradigm", v: item.paradigm_score, bar: "bg-indigo-500" },
                          { k: "Rigor", v: item.rigor_score, bar: "bg-emerald-500" },
                          { k: "Resonance", v: item.resonance_score, bar: "bg-amber-500" },
                        ].map((s) => (
                          <div key={s.k} className="space-y-0.5">
                            <div className="flex justify-between text-stone-500">
                              <span>{s.k}</span>
                              <span className="text-stone-800">{s.v.toFixed(0)}</span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-100">
                              <div
                                className={`h-full rounded-full ${s.bar}`}
                                style={{ width: `${Math.min(100, s.v)}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="pt-1">
                      {item.has_review ? (
                        <Link
                          href={`/artifact/${encodeURIComponent(item.canonical_key)}`}
                          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-stone-900 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-600 transition-colors"
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                          进入 LaTeX 深潜报告
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </Link>
                      ) : (
                        <button
                          type="button"
                          disabled={Boolean(divingKey)}
                          onClick={() => handleDeepDive(item.canonical_key)}
                          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-800 hover:border-indigo-500 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50 transition-colors"
                        >
                          {isDiving ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              深潜解析中...
                            </>
                          ) : (
                            <>
                              <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                              一键拉取 LaTeX 源码深潜
                            </>
                          )}
                        </button>
                      )}
                      {isDiving && diveStatus && (
                        <p className="mt-1.5 text-[11px] font-mono text-indigo-700 leading-snug">
                          {diveStatus}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* Collapsible Filtered Noise Audit Drawer */}
      <section className="rounded-xl border border-stone-200 bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => setNoiseOpen((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-stone-50 transition-colors"
        >
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-rose-600" />
            <span className="text-xs font-semibold text-stone-800">
              Filtered Noise Audit · 反推理部署 / 反套壳拦截审计抽屉
            </span>
            <span className="rounded-full bg-stone-100 px-2 py-0.5 font-mono text-[11px] text-stone-600">
              {filteredItems.length}
            </span>
          </div>
          {noiseOpen ? (
            <ChevronUp className="h-4 w-4 text-stone-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-stone-400" />
          )}
        </button>

        {noiseOpen && (
          <div className="border-t border-stone-200 divide-y divide-stone-100">
            {filteredItems.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-stone-400">
                当前暂无被反噪音网关拦截的条目。
              </div>
            ) : (
              filteredItems.map((fi) => (
                <div
                  key={fi.canonical_key}
                  className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-stone-800 truncate">{fi.title}</div>
                    <div className="mt-0.5 text-[11px] font-mono text-rose-700">
                      {fi.filter_reason || "Matched anti-noise rule"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRescue(fi.canonical_key)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs font-medium text-stone-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 transition-colors"
                  >
                    <RotateCcw className="h-3 w-3" />
                    误杀捞回
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </section>
    </div>
  );
}
