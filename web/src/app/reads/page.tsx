"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Bookmark, BookOpen, Code2, GitFork, Loader2 } from "lucide-react";
import { apiFetch, ArtifactItem, paperHref, PapersFeedResponse } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta } from "@/lib/pillars";

export default function DeepReadsLibraryPage() {
  const { l, paperTitle, paperSubtopic, paperHighlights } = useWorkbench();
  const [papers, setPapers] = useState<ArtifactItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<PapersFeedResponse>("/api/papers?limit=180");
      setPapers(res.items);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLibrary();
    const onRefresh = () => loadLibrary();
    window.addEventListener("observatory:refresh", onRefresh);
    return () => window.removeEventListener("observatory:refresh", onRefresh);
  }, [loadLibrary]);

  const deepReads = papers.filter((p) => p.has_review);
  const bookmarkedQueue = papers.filter((p) => p.is_bookmarked && !p.has_review);
  const remainingCandidates = papers.filter((p) => !p.has_review && !p.is_bookmarked);

  return (
    <div className="mx-auto max-w-6xl px-5 sm:px-8 py-6 sm:py-8 space-y-9">
      <header className="border-b border-[#E6E2D6] pb-5 space-y-1.5">
        <h1 className="font-serif-editorial text-2xl sm:text-[28px] font-semibold text-[#161614]">
          {l("深度精读文库", "Deep Reading Library")}
        </h1>
        <p className="text-[13.5px] text-[#5A5852]">
          {l(
            "汇总已完成数学推导、训练源码对位与审稿边界批判的精读手稿，与快速筛读的重点卡片分立。",
            "Completed source-level monographs with mathematical derivations, training code grounding, and empirical audits."
          )}
        </p>
      </header>

      {loading ? (
        <div className="flex items-center gap-2 py-20 text-sm text-[#7D7A71]">
          <Loader2 className="h-4 w-4 animate-spin" />
          {l("正在载入精读文库...", "Loading Deep Reading Library...")}
        </div>
      ) : (
        <>
          <section className="space-y-4">
            <div className="flex items-baseline justify-between">
              <h2 className="font-serif-editorial text-lg font-semibold text-[#161614]">
                {l(
                  `已成稿深度精读 (${deepReads.length})`,
                  `Completed Monographs (${deepReads.length})`
                )}
              </h2>
              <span className="font-mono text-xs text-[#8A877E]">
                {l(
                  "含第一性原理 · 方程代码对位 · 消融批判",
                  "First Principles · Math & Code · Empirical Audit"
                )}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {deepReads.map((p) => {
                const pm = getPillarMeta(p.primary_pillar);
                const hl = paperHighlights(p);
                return (
                  <Link
                    key={p.canonical_key}
                    href={paperHref(p.canonical_key)}
                    className="card-elevated group rounded-2xl p-6 flex flex-col justify-between space-y-4 hover:border-[#B85A3A] transition-colors"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between text-xs text-[#6B6961]">
                        <span className="flex items-center gap-1.5">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: pm.hex }}
                          />
                          <span>{paperSubtopic(p)}</span>
                        </span>
                        <span className="font-mono text-[11px] text-[#8A877E]">
                          {p.published_ym}
                        </span>
                      </div>

                      <h3 className="font-serif-editorial text-lg font-semibold leading-snug text-[#161614] group-hover:text-[#B85A3A] transition-colors">
                        {paperTitle(p)}
                      </h3>

                      <p className="text-[13px] leading-[1.7] text-[#4A4843] line-clamp-3">
                        {hl.executive_summary}
                      </p>
                    </div>

                    <div className="flex items-center justify-between border-t border-[#EFECE3] pt-3 text-xs">
                      <div className="flex items-center gap-3 text-[#6B6961]">
                        <span className="inline-flex items-center gap-1 text-[#366857] font-medium">
                          <BookOpen className="h-3.5 w-3.5" />
                          {l("四幕精读手稿", "4-Part Monograph")}
                        </span>
                        {p.github_repo && (
                          <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                            <Code2 className="h-3.5 w-3.5" />
                            {p.github_repo.split("/")[1]}
                          </span>
                        )}
                      </div>
                      <span className="inline-flex items-center gap-1 font-medium text-[#161614] group-hover:text-[#B85A3A]">
                        {l("进入精读", "Read")} <ArrowRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>

          {bookmarkedQueue.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-serif-editorial text-lg font-semibold text-[#161614] flex items-center gap-2">
                <Bookmark className="h-4 w-4 text-[#B85A3A]" fill="currentColor" />
                {l(
                  `个人待精读清单 (${bookmarkedQueue.length})`,
                  `Bookmarked Reading Queue (${bookmarkedQueue.length})`
                )}
              </h2>
              <div className="card-elevated rounded-2xl divide-y divide-[#EFECE3]">
                {bookmarkedQueue.map((p) => (
                  <div
                    key={p.canonical_key}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-[11px] text-[#8A877E]">
                        {p.published_ym} · {paperSubtopic(p)}
                      </div>
                      <div className="font-serif-editorial text-[15.5px] font-medium text-[#161614]">
                        {paperTitle(p)}
                      </div>
                    </div>
                    <Link
                      href={paperHref(p.canonical_key)}
                      className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-[#161614] px-3.5 py-1.5 text-xs font-medium text-[#FAF8F4] hover:bg-[#B85A3A]"
                    >
                      {l("进入并生成精读", "Compose Monograph")}{" "}
                      <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                ))}
              </div>
            </section>
          )}

          {remainingCandidates.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-baseline justify-between">
                <h2 className="font-serif-editorial text-base font-semibold text-[#4A4843]">
                  {l(
                    `可按需生成精读的其他文献 (${remainingCandidates.length})`,
                    `Available for On-Demand Deep Reading (${remainingCandidates.length})`
                  )}
                </h2>
                <span className="text-xs text-[#8A877E]">
                  {l("按 ⌘K 可直接输入任意新 arXiv 编号", "Press ⌘K to ingest any new arXiv ID")}
                </span>
              </div>
              <div className="card-elevated rounded-2xl divide-y divide-[#EFECE3]">
                {remainingCandidates.map((p) => {
                  const pm = getPillarMeta(p.primary_pillar);
                  return (
                    <div
                      key={p.canonical_key}
                      className="flex items-center justify-between gap-4 px-5 py-3 hover:bg-[#FAF8F4] transition-colors"
                    >
                      <div className="min-w-0 flex items-center gap-3">
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: pm.hex }}
                        />
                        <span className="font-mono text-xs text-[#7D7A71] shrink-0">
                          {p.published_ym}
                        </span>
                        <span className="truncate font-serif-editorial text-[14.5px] text-[#161614]">
                          {paperTitle(p)}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-3 text-xs">
                        <Link
                          href={`/lineage?focus=${encodeURIComponent(p.canonical_key)}`}
                          className="text-[#8A877E] hover:text-[#161614]"
                          title={l("族谱定位", "Locate in Lineage")}
                        >
                          <GitFork className="h-3.5 w-3.5" />
                        </Link>
                        <Link
                          href={paperHref(p.canonical_key)}
                          className="font-medium text-[#5A5852] hover:text-[#B85A3A]"
                        >
                          {l("进入精读室 →", "Open Studio →")}
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
