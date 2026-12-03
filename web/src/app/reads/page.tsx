"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Bookmark,
  ChevronDown,
  Code2,
  GitFork,
  Loader2,
  NotebookPen,
  Settings,
  Sparkles,
} from "lucide-react";
import { apiFetch, ArtifactItem, paperHref, PapersFeedResponse } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta } from "@/lib/pillars";
import { SmoothCollapse } from "@/components/CollapsibleInspector";
import { InlineMathText } from "@/components/MarkdownMath";

export default function DeepReadsLibraryPage() {
  const { l, paperTitle, paperSubtopic, paperHighlights } = useWorkbench();
  const [deepReads, setDeepReads] = useState<ArtifactItem[]>([]);
  const [bookmarkedQueue, setBookmarkedQueue] = useState<ArtifactItem[]>([]);
  const [remainingCandidates, setRemainingCandidates] = useState<ArtifactItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showQueueDrawer, setShowQueueDrawer] = useState(false);

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    try {
      const [deepRes, bookRes, candRes] = await Promise.all([
        apiFetch<PapersFeedResponse>("/api/papers?lens=deep_read&limit=400"),
        apiFetch<PapersFeedResponse>("/api/papers?lens=bookmarked&limit=300"),
        apiFetch<PapersFeedResponse>("/api/papers?limit=80"),
      ]);
      const deepKeys = new Set(deepRes.items.map((p) => p.canonical_key));
      const bookFiltered = bookRes.items.filter(
        (p) => !p.has_review && !deepKeys.has(p.canonical_key)
      );
      const bookKeys = new Set(bookFiltered.map((p) => p.canonical_key));
      const cands = candRes.items.filter(
        (p) =>
          !p.has_review &&
          !p.is_bookmarked &&
          !deepKeys.has(p.canonical_key) &&
          !bookKeys.has(p.canonical_key)
      );
      setDeepReads(deepRes.items);
      setBookmarkedQueue(bookFiltered);
      setRemainingCandidates(cands);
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

  return (
    <div className="h-full w-full overflow-y-auto">
      <div className="mx-auto max-w-6xl px-5 sm:px-8 py-6 sm:py-8 space-y-8 animate-workbench-in pb-16">
        <header className="flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1.5">
            <h1 className="font-serif-editorial text-2xl sm:text-[28px] font-semibold text-[var(--ink-primary)]">
              {l("AI 深度精读文库", "AI-Distilled Deep Reading Library")}
            </h1>
            <p className="text-[13.5px] text-[var(--ink-secondary)]">
              {l(
                "仅陈列已经过 AI 深度研读提炼的三幕式精读手稿（第一性原理 · 实证边界 · 谱系启示），绝不混入未加工原文。",
                "Exclusively presents AI-distilled 3-act monographs—zero raw unprocessed abstracts or regex dumps."
              )}
            </p>
          </div>

          <Link
            href="/settings"
            className="inline-flex items-center gap-1.5 self-start rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-body)] hover:border-[var(--ink-primary)] transition-colors"
          >
            <Settings className="h-3.5 w-3.5 text-[var(--accent-terracotta)]" />
            <span>{l("配置精读模型与 Skill 协议", "Configure AI Model & Skill")}</span>
          </Link>
        </header>

        {loading ? (
          <div className="flex items-center gap-2 py-20 text-sm text-[var(--ink-secondary)]">
            <Loader2 className="h-4 w-4 animate-spin" />
            {l("正在载入 AI 精读文库...", "Loading AI-Distilled Monographs...")}
          </div>
        ) : (
          <>
            <section className="space-y-4">
              <div className="flex items-baseline justify-between">
                <h2 className="font-serif-editorial text-lg font-semibold text-[var(--ink-primary)]">
                  {l(
                    `已精读提炼手稿 (${deepReads.length})`,
                    `AI-Distilled Monographs (${deepReads.length})`
                  )}
                </h2>
                <span className="font-mono text-xs text-[var(--ink-muted)]">
                  {l(
                    "支持划选句子一键摘录至研究笔记",
                    "Highlight any passage inside to capture notes"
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
                      className="card-elevated group rounded-2xl p-6 flex flex-col justify-between space-y-4 hover:border-[var(--accent-terracotta)]"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between text-xs text-[var(--ink-secondary)]">
                          <span className="flex items-center gap-1.5">
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: pm.hex }}
                            />
                            <span>{paperSubtopic(p)}</span>
                          </span>
                          <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                            {p.published_ym}
                          </span>
                        </div>

                        <h3 className="font-serif-editorial text-lg font-semibold leading-snug text-[var(--ink-primary)] group-hover:text-[var(--accent-terracotta)] transition-colors">
                          {paperTitle(p)}
                        </h3>

                        <p className="text-[13px] leading-[1.7] text-[var(--ink-body)] line-clamp-3">
                          <InlineMathText text={hl.executive_summary} />
                        </p>
                      </div>

                      <div className="flex items-center justify-between border-t border-[var(--border-hairline)] pt-3 text-xs">
                        <div className="flex items-center gap-3 text-[var(--ink-secondary)]">
                          <span className="inline-flex items-center gap-1 text-[var(--accent-sage)] font-medium">
                            <Sparkles className="h-3.5 w-3.5" />
                            {l("AI 三幕精读", "AI Distilled")}
                          </span>
                          {(p.note_count || 0) > 0 && (
                            <span className="inline-flex items-center gap-1 text-[var(--accent-terracotta)]">
                              <NotebookPen className="h-3.5 w-3.5" />
                              {p.note_count}
                            </span>
                          )}
                          {p.github_repo && (
                            <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                              <Code2 className="h-3.5 w-3.5" />
                              {p.github_repo.split("/")[1]}
                            </span>
                          )}
                        </div>
                        <span className="inline-flex items-center gap-1 font-medium text-[var(--ink-primary)] group-hover:text-[var(--accent-terracotta)]">
                          {l("阅读并做笔记", "Read & Note")} <ArrowRight className="h-3.5 w-3.5" />
                        </span>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>

            {bookmarkedQueue.length > 0 && (
              <section className="space-y-3">
                <h2 className="font-serif-editorial text-lg font-semibold text-[var(--ink-primary)] flex items-center gap-2">
                  <Bookmark className="h-4 w-4 text-[var(--accent-terracotta)]" fill="currentColor" />
                  {l(
                    `待派发 AI 精读的收藏文献 (${bookmarkedQueue.length})`,
                    `Bookmarked Queue Pending AI Deep Read (${bookmarkedQueue.length})`
                  )}
                </h2>
                <div className="card-elevated rounded-2xl divide-y divide-[var(--border-hairline)]">
                  {bookmarkedQueue.map((p) => (
                    <div
                      key={p.canonical_key}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] text-[var(--ink-muted)]">
                          {p.published_ym} · {paperSubtopic(p)}
                        </div>
                        <div className="font-serif-editorial text-[15.5px] font-medium text-[var(--ink-primary)]">
                          {paperTitle(p)}
                        </div>
                      </div>
                      <Link
                        href={paperHref(p.canonical_key)}
                        className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-[var(--ink-primary)] px-3.5 py-1.5 text-xs font-medium text-[var(--bg-canvas)] hover:opacity-90"
                      >
                        <Sparkles className="h-3 w-3 text-[var(--accent-terracotta)]" />
                        <span>{l("启动 AI 精读", "Distill with AI")}</span>
                      </Link>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Collapsed-by-default Secondary Drawer for Unread Candidates */}
            {remainingCandidates.length > 0 && (
              <section className="card-elevated rounded-2xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowQueueDrawer((v) => !v)}
                  className="flex w-full items-center justify-between px-5 py-3.5 text-left text-xs text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] transition-colors"
                >
                  <span>
                    {l(
                      `按需从文献库挑选其他论文交由 AI 精读 (${remainingCandidates.length} 篇候选)`,
                      `Dispatch another tracked paper for on-demand AI Deep Reading (${remainingCandidates.length} candidates)`
                    )}
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 transition-transform duration-300 ${
                      showQueueDrawer ? "rotate-180" : ""
                    }`}
                  />
                </button>

                <SmoothCollapse open={showQueueDrawer}>
                  <div className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)] max-h-[420px] overflow-y-auto">
                    {remainingCandidates.map((p) => {
                      const pm = getPillarMeta(p.primary_pillar);
                      return (
                        <div
                          key={p.canonical_key}
                          className="flex items-center justify-between gap-4 px-5 py-3 hover:bg-[var(--bg-hover)] transition-colors"
                        >
                          <div className="min-w-0 flex items-center gap-3">
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: pm.hex }}
                            />
                            <span className="font-mono text-xs text-[var(--ink-muted)] shrink-0">
                              {p.published_ym}
                            </span>
                            <span className="truncate font-serif-editorial text-[14.5px] text-[var(--ink-primary)]">
                              {paperTitle(p)}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-3 text-xs">
                            <Link
                              href={`/lineage?focus=${encodeURIComponent(p.canonical_key)}`}
                              className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                              title={l("族谱定位", "Locate in Lineage")}
                            >
                              <GitFork className="h-3.5 w-3.5" />
                            </Link>
                            <Link
                              href={paperHref(p.canonical_key)}
                              className="font-medium text-[var(--ink-secondary)] hover:text-[var(--accent-terracotta)]"
                            >
                              {l("去派发 AI 精读 →", "Distill →")}
                            </Link>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </SmoothCollapse>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
