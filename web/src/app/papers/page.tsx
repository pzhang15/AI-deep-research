"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  BookOpen,
  ChevronDown,
  Code2,
  Filter,
  GitFork,
  Loader2,
  NotebookPen,
  Plus,
  Search,
  Sparkles,
  Tag,
  X,
} from "lucide-react";
import {
  apiFetch,
  ArtifactItem,
  paperHref,
  PapersFeedResponse,
  PaperTagFacet,
  ResearchBriefingData,
} from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta, PILLARS } from "@/lib/pillars";
import { AIBriefingHero } from "@/components/AIBriefingHero";
import {
  CollapsibleInspector,
  InspectorToggleButton,
  SmoothCollapse,
} from "@/components/CollapsibleInspector";
import { PaperHighlightsPanel } from "@/components/PaperHighlightsPanel";

type SortColumn = "date" | "title" | "stream";
type SortDir = "desc" | "asc";
type QuickStatusLens = "all" | "deep_read" | "with_code" | "bookmarked" | "with_notes";

export default function PapersWorkbenchPage() {
  const router = useRouter();
  const {
    locale,
    inspectorOpen,
    setInspectorOpen,
    toggleInspector,
    l,
    paperTitle,
    paperSecondaryTitle,
    paperThesis,
  } = useWorkbench();

  const [papers, setPapers] = useState<ArtifactItem[]>([]);
  const [tagFacets, setTagFacets] = useState<PaperTagFacet[]>([]);
  const [briefing, setBriefing] = useState<ResearchBriefingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [showBriefingDrawer, setShowBriefingDrawer] = useState(false);
  const [showAllTags, setShowAllTags] = useState(false);

  // Filter + Table state
  const [streamFilter, setStreamFilter] = useState<string>("global");
  const [statusLens, setStatusLens] = useState<QuickStatusLens>("all");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [sortCol, setSortCol] = useState<SortColumn>("date");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [inlineTagKey, setInlineTagKey] = useState<string | null>(null);
  const [inlineTagValue, setInlineTagValue] = useState("");

  const loadBriefing = useCallback(
    async (targetScope: string) => {
      try {
        const res = await apiFetch<{ briefing: ResearchBriefingData }>(
          `/api/briefing?scope=${encodeURIComponent(targetScope)}&lang=${locale}`
        );
        setBriefing(res.briefing);
      } catch {}
    },
    [locale]
  );

  const loadPapers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<PapersFeedResponse>("/api/papers?limit=260");
      setPapers(res.items);
      setTagFacets(res.facets.tags || []);
      setSelectedKey((prev) => {
        if (prev && res.items.some((i) => i.canonical_key === prev)) return prev;
        return res.items[0]?.canonical_key || null;
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPapers();
    const onRefresh = () => {
      loadPapers();
      loadBriefing(streamFilter);
    };
    window.addEventListener("observatory:refresh", onRefresh);
    return () => window.removeEventListener("observatory:refresh", onRefresh);
  }, [loadPapers, loadBriefing, streamFilter]);

  useEffect(() => {
    loadBriefing(streamFilter);
  }, [streamFilter, loadBriefing]);

  const handleRefreshBriefing = async () => {
    const res = await apiFetch<{ briefing: ResearchBriefingData }>(
      `/api/briefing/refresh?scope=${encodeURIComponent(streamFilter)}&lang=${locale}`,
      { method: "POST" }
    );
    setBriefing(res.briefing);
  };

  const handleToggleBookmark = useCallback(async (canonicalKey: string) => {
    const res = await apiFetch<{ canonical_key: string; is_bookmarked: boolean }>(
      `/api/papers/${encodeURIComponent(canonicalKey)}/bookmark`,
      { method: "POST" }
    );
    setPapers((prev) =>
      prev.map((p) =>
        p.canonical_key === canonicalKey
          ? { ...p, is_bookmarked: res.is_bookmarked }
          : p
      )
    );
  }, []);

  const handleUpdateCustomTags = useCallback(
    async (canonicalKey: string, nextTags: string[]) => {
      const res = await apiFetch<{ canonical_key: string; custom_tags: string[] }>(
        `/api/papers/${encodeURIComponent(canonicalKey)}/tags`,
        {
          method: "POST",
          body: JSON.stringify({ custom_tags: nextTags }),
        }
      );
      setPapers((prev) =>
        prev.map((p) =>
          p.canonical_key === canonicalKey
            ? { ...p, custom_tags: res.custom_tags }
            : p
        )
      );
      // Refresh tag facets cleanly
      const refreshed = await apiFetch<PapersFeedResponse>("/api/papers?limit=260");
      setTagFacets(refreshed.facets.tags || []);
    },
    []
  );

  const toggleTagFilter = useCallback((tagId: string) => {
    setSelectedTags((prev) =>
      prev.includes(tagId) ? prev.filter((x) => x !== tagId) : [...prev, tagId]
    );
  }, []);

  const hasActiveFilters =
    streamFilter !== "global" ||
    statusLens !== "all" ||
    selectedTags.length > 0 ||
    search.trim().length > 0;

  const clearAllFilters = () => {
    setStreamFilter("global");
    setStatusLens("all");
    setSelectedTags([]);
    setSearch("");
  };

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = papers.filter((p) => {
      if (streamFilter !== "global" && p.primary_pillar !== streamFilter) return false;
      if (statusLens === "deep_read" && !p.has_review) return false;
      if (statusLens === "with_code" && !p.github_repo) return false;
      if (statusLens === "bookmarked" && !p.is_bookmarked) return false;
      if (statusLens === "with_notes" && !(p.note_count && p.note_count > 0))
        return false;

      if (selectedTags.length > 0) {
        const paperTagSet = new Set<string>([
          ...(p.semantic_tags || []).map((t) => t.id),
          ...(p.custom_tags || []).map((ct) => `custom:${ct}`),
          ...(p.custom_tags || []),
        ]);
        // Match ALL selected tags (faceted AND narrowing)
        if (!selectedTags.every((tg) => paperTagSet.has(tg))) {
          return false;
        }
      }

      if (q) {
        const labs = (p.enrichment?.scholar?.labs || []).join(" ");
        const semStr = (p.semantic_tags || [])
          .map((t) => `${t.zh} ${t.en}`)
          .join(" ");
        const custStr = (p.custom_tags || []).join(" ");
        const hay = `${p.short_moniker} ${p.title} ${p.title_zh} ${p.headline_en || ""} ${p.subtopic} ${p.subtopic_en} ${p.authors} ${labs} ${semStr} ${custStr} ${p.tldr_zh} ${p.tldr_en} ${p.canonical_key}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const mult = sortDir === "asc" ? 1 : -1;
    matched.sort((a, b) => {
      if (sortCol === "date") {
        return mult * (a.published_at || "").localeCompare(b.published_at || "");
      }
      if (sortCol === "title") {
        return mult * paperTitle(a).localeCompare(paperTitle(b));
      }
      return mult * a.primary_pillar.localeCompare(b.primary_pillar);
    });
    return matched;
  }, [
    papers,
    streamFilter,
    statusLens,
    selectedTags,
    search,
    sortCol,
    sortDir,
    paperTitle,
  ]);

  const selectedPaper = useMemo(
    () =>
      papers.find((p) => p.canonical_key === selectedKey) ||
      filteredAndSorted[0] ||
      null,
    [papers, filteredAndSorted, selectedKey]
  );

  // Keyboard navigation (`j`/`k` rows, `Enter` open studio, `b` bookmark)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (filteredAndSorted.length === 0) return;
      const curKey = selectedPaper?.canonical_key || filteredAndSorted[0].canonical_key;
      const idx = filteredAndSorted.findIndex((p) => p.canonical_key === curKey);

      if (e.key === "j") {
        e.preventDefault();
        const next = filteredAndSorted[Math.min(filteredAndSorted.length - 1, idx + 1)];
        if (next) setSelectedKey(next.canonical_key);
      } else if (e.key === "k") {
        e.preventDefault();
        const prev = filteredAndSorted[Math.max(0, idx - 1)];
        if (prev) setSelectedKey(prev.canonical_key);
      } else if (e.key === "Enter" && selectedPaper) {
        e.preventDefault();
        router.push(paperHref(selectedPaper.canonical_key));
      } else if (e.key.toLowerCase() === "b" && selectedPaper) {
        e.preventDefault();
        handleToggleBookmark(selectedPaper.canonical_key);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filteredAndSorted, selectedPaper, router, handleToggleBookmark]);

  const selectAndScroll = (canonicalKey: string) => {
    setSelectedKey(canonicalKey);
    setInspectorOpen(true);
    setTimeout(() => {
      document
        .getElementById(`paper-row-${canonicalKey}`)
        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 60);
  };

  const handleSortClick = (col: SortColumn) => {
    if (sortCol === col) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortCol(col);
      setSortDir(col === "title" ? "asc" : "desc");
    }
  };

  const visibleTagFacets = showAllTags ? tagFacets : tagFacets.slice(0, 11);

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* Left/Center Filter + Table Main Stage */}
      <div className="flex-1 min-w-0 h-full overflow-y-auto">
        <div className="mx-auto max-w-[1440px] px-5 sm:px-7 py-5 space-y-4 animate-workbench-in pb-12">
          {/* Top Bar */}
          <header className="flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-3.5 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h1 className="font-serif-editorial text-2xl sm:text-[25px] font-semibold text-[var(--ink-primary)]">
                {l("文献筛选与检索工作台", "Research Papers Filter & Table")}
              </h1>
              <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                {l(
                  "基于多维机制标签、脉络与状态进行组合过滤；所有长标题均已提炼为核心机制概括，并保留原题对照",
                  "Faceted tag filtering + high-density research table with distilled conceptual headlines and inline custom tagging"
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={l("搜索概括标题、原题、标签、作者…", "Search headlines, tags, authors…")}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-7 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-terracotta)] focus:outline-none"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowBriefingDrawer((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 transition-colors ${
                  showBriefingDrawer
                    ? "border-[var(--accent-terracotta)]/40 bg-[var(--accent-terracotta)]/10 text-[var(--accent-terracotta)]"
                    : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-body)] hover:border-[var(--ink-primary)]"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent-terracotta)]" />
                <span>{l("领域 AI 综述", "Field Synthesis")}</span>
                <ChevronDown
                  className={`h-3 w-3 transition-transform duration-300 ${
                    showBriefingDrawer ? "rotate-180" : ""
                  }`}
                />
              </button>

              <InspectorToggleButton
                open={inspectorOpen}
                onToggle={toggleInspector}
              />
            </div>
          </header>

          {/* Optional Smooth Collapsible AI Field Synthesis Drawer */}
          <SmoothCollapse open={showBriefingDrawer}>
            <div className="pb-1">
              <AIBriefingHero
                briefing={briefing}
                activeScope={streamFilter}
                onSelectScope={setStreamFilter}
                onSelectCitedPaper={selectAndScroll}
                onRefreshBriefing={handleRefreshBriefing}
              />
            </div>
          </SmoothCollapse>

          {/* Multi-Dimensional Filter Panel */}
          <section className="card-elevated rounded-2xl p-4 space-y-3 text-xs">
            {/* Row 1: Stream Filter + Status Lenses */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 font-mono text-[10.5px] uppercase tracking-wider text-[var(--ink-muted)] mr-1">
                  <Filter className="h-3 w-3" />
                  {l("研究脉络", "Stream")}
                </span>
                <button
                  type="button"
                  onClick={() => setStreamFilter("global")}
                  className={`rounded-md px-2.5 py-1 transition-colors ${
                    streamFilter === "global"
                      ? "bg-[var(--ink-primary)] font-medium text-[var(--bg-canvas)]"
                      : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  {l("全部", "All")}
                </button>
                {PILLARS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      setStreamFilter((prev) => (prev === p.id ? "global" : p.id))
                    }
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                      streamFilter === p.id
                        ? "bg-[var(--ink-primary)] font-medium text-[var(--bg-canvas)]"
                        : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: p.hex }}
                    />
                    <span>{locale === "zh" ? p.shortZh : p.shortEn}</span>
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    { id: "all", label: l("全部状态", "All") },
                    { id: "deep_read", label: l("AI 已精读", "AI Distilled") },
                    { id: "with_code", label: l("开源代码", "Code") },
                    { id: "bookmarked", label: l("已收藏", "Saved") },
                    { id: "with_notes", label: l("含笔记", "Noted") },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStatusLens(st.id)}
                    className={`rounded-full px-2.5 py-0.5 text-[11.5px] transition-colors ${
                      statusLens === st.id
                        ? "bg-[var(--bg-subtle)] font-semibold text-[var(--ink-primary)] border border-[var(--border-strong)]"
                        : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Row 2: Faceted Filter Tags Bar (Multi-Select!) */}
            {tagFacets.length > 0 && (
              <div className="border-t border-[var(--border-hairline)] pt-2.5 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 font-mono text-[10.5px] uppercase tracking-wider text-[var(--ink-muted)] mr-1">
                  <Tag className="h-3 w-3" />
                  {l("标签过滤", "Tags")}
                </span>

                {visibleTagFacets.map((tf) => {
                  const active = selectedTags.includes(tf.id);
                  const lbl = locale === "zh" ? tf.zh : tf.en;
                  return (
                    <button
                      key={tf.id}
                      type="button"
                      onClick={() => toggleTagFilter(tf.id)}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] transition-all ${
                        active
                          ? "bg-[var(--accent-terracotta)] font-medium text-white shadow-2xs"
                          : tf.is_custom
                          ? "border border-[var(--accent-terracotta)]/35 bg-[var(--accent-terracotta)]/10 text-[var(--accent-terracotta)] hover:bg-[var(--accent-terracotta)]/18"
                          : "border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-body)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <span>#{lbl}</span>
                      <span
                        className={`font-mono text-[10px] ${
                          active ? "opacity-90" : "text-[var(--ink-muted)]"
                        }`}
                      >
                        {tf.count}
                      </span>
                    </button>
                  );
                })}

                {tagFacets.length > 11 && (
                  <button
                    type="button"
                    onClick={() => setShowAllTags((v) => !v)}
                    className="px-2 py-0.5 text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] underline underline-offset-3"
                  >
                    {showAllTags
                      ? l("收起标签", "Fewer tags")
                      : l(`更多标签 (+${tagFacets.length - 11})`, `More (+${tagFacets.length - 11})`)}
                  </button>
                )}

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-[var(--accent-terracotta)] hover:bg-[var(--accent-terracotta)]/10 transition-colors"
                  >
                    <X className="h-3 w-3" />
                    <span>
                      {l(
                        `清除筛选（当前匹配 ${filteredAndSorted.length}/${papers.length}）`,
                        `Reset (${filteredAndSorted.length}/${papers.length})`
                      )}
                    </span>
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Precision Research Data Table */}
          <div className="card-elevated rounded-2xl overflow-hidden">
            {loading ? (
              <div className="px-6 py-20 flex items-center justify-center gap-2 text-xs text-[var(--ink-secondary)]">
                <Loader2 className="h-4 w-4 animate-spin" />
                {l("正在加载文献数据表...", "Loading research table...")}
              </div>
            ) : filteredAndSorted.length === 0 ? (
              <div className="px-6 py-16 text-center space-y-2 text-xs text-[var(--ink-secondary)]">
                <p>{l("当前组合过滤条件下暂无匹配文献。", "No papers match the active filter combination.")}</p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="font-medium text-[var(--accent-terracotta)] underline"
                  >
                    {l("清除全部筛选条件", "Clear all filters")}
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[11px] font-mono uppercase tracking-wider text-[var(--ink-secondary)]">
                      <th className="py-2.5 pl-4 pr-2 w-24">
                        <button
                          type="button"
                          onClick={() => handleSortClick("date")}
                          className="inline-flex items-center gap-1 hover:text-[var(--ink-primary)]"
                        >
                          <span>{l("发表期", "Date")}</span>
                          {sortCol === "date" ? (
                            sortDir === "desc" ? (
                              <ArrowDown className="h-3 w-3 text-[var(--accent-terracotta)]" />
                            ) : (
                              <ArrowUp className="h-3 w-3 text-[var(--accent-terracotta)]" />
                            )
                          ) : (
                            <ArrowUpDown className="h-3 w-3 opacity-40" />
                          )}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 min-w-[290px]">
                        <button
                          type="button"
                          onClick={() => handleSortClick("title")}
                          className="inline-flex items-center gap-1 hover:text-[var(--ink-primary)]"
                        >
                          <span>{l("概括标题与学术原题", "Distilled Headline & Citation")}</span>
                          {sortCol === "title" ? (
                            sortDir === "desc" ? (
                              <ArrowDown className="h-3 w-3 text-[var(--accent-terracotta)]" />
                            ) : (
                              <ArrowUp className="h-3 w-3 text-[var(--accent-terracotta)]" />
                            )
                          ) : (
                            <ArrowUpDown className="h-3 w-3 opacity-40" />
                          )}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 w-32 hidden xl:table-cell">
                        <button
                          type="button"
                          onClick={() => handleSortClick("stream")}
                          className="inline-flex items-center gap-1 hover:text-[var(--ink-primary)]"
                        >
                          <span>{l("脉络", "Stream")}</span>
                          <ArrowUpDown className="h-3 w-3 opacity-40" />
                        </button>
                      </th>
                      <th className="py-2.5 px-3 w-64">
                        {l("过滤标签 (+自定义)", "Filter Tags (+Custom)")}
                      </th>
                      <th className="py-2.5 px-3 min-w-[240px] hidden md:table-cell">
                        {l("核心论点概括", "Core Thesis")}
                      </th>
                      <th className="py-2.5 pl-2 pr-4 w-28 text-right">
                        {l("精读 / 操作", "Actions")}
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                    {filteredAndSorted.map((it) => {
                      const pm = getPillarMeta(it.primary_pillar);
                      const isSelected = selectedPaper?.canonical_key === it.canonical_key;
                      const secondary = paperSecondaryTitle(it);
                      const semTags = it.semantic_tags || [];
                      const customTags = it.custom_tags || [];
                      const isEditingTag = inlineTagKey === it.canonical_key;

                      return (
                        <tr
                          id={`paper-row-${it.canonical_key}`}
                          key={it.canonical_key}
                          onClick={() => {
                            setSelectedKey(it.canonical_key);
                            if (!inspectorOpen) setInspectorOpen(true);
                          }}
                          onDoubleClick={() => router.push(paperHref(it.canonical_key))}
                          className={`group cursor-pointer transition-colors align-top ${
                            isSelected
                              ? "bg-[var(--bg-subtle)]"
                              : "bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]"
                          }`}
                        >
                          {/* Col 1: Date */}
                          <td className="py-3.5 pl-4 pr-2 whitespace-nowrap font-mono text-[11.5px] text-[var(--ink-secondary)]">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`h-2 w-1 rounded-full transition-opacity ${
                                  isSelected
                                    ? "bg-[var(--accent-terracotta)] opacity-100"
                                    : "opacity-0"
                                }`}
                              />
                              <span>{it.published_ym}</span>
                            </div>
                          </td>

                          {/* Col 2: Distilled Headline + Original Citation Subtitle */}
                          <td className="py-3.5 px-3">
                            <div className="space-y-0.5">
                              <div className="font-serif-editorial text-[15px] font-semibold leading-snug text-[var(--ink-primary)] group-hover:text-[var(--accent-terracotta)] transition-colors">
                                {paperTitle(it)}
                              </div>
                              {secondary && (
                                <div className="text-[11.5px] leading-snug text-[var(--ink-muted)] line-clamp-1">
                                  {secondary}
                                </div>
                              )}
                            </div>
                          </td>

                          {/* Col 3: Research Stream */}
                          <td className="py-3.5 px-3 hidden xl:table-cell whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--bg-subtle)]/75 px-2 py-0.5 text-[11px] text-[var(--ink-body)]">
                              <span
                                className="h-1.5 w-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: pm.hex }}
                              />
                              <span>{locale === "zh" ? pm.shortZh : pm.shortEn}</span>
                            </span>
                          </td>

                          {/* Col 4: Semantic & Custom Filter Tags */}
                          <td
                            className="py-3.5 px-3"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex flex-wrap items-center gap-1">
                              {semTags.map((st) => {
                                const active = selectedTags.includes(st.id);
                                return (
                                  <button
                                    key={st.id}
                                    type="button"
                                    onClick={() => toggleTagFilter(st.id)}
                                    className={`rounded px-1.5 py-0.5 text-[10.5px] transition-colors ${
                                      active
                                        ? "bg-[var(--accent-terracotta)] font-medium text-white"
                                        : "border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:border-[var(--accent-terracotta)] hover:text-[var(--ink-primary)]"
                                    }`}
                                  >
                                    #{locale === "zh" ? st.zh : st.en}
                                  </button>
                                );
                              })}

                              {customTags.map((ct) => {
                                const cid = `custom:${ct}`;
                                const active = selectedTags.includes(cid);
                                return (
                                  <button
                                    key={ct}
                                    type="button"
                                    onClick={() => toggleTagFilter(cid)}
                                    className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium transition-colors ${
                                      active
                                        ? "bg-[var(--accent-terracotta)] text-white"
                                        : "bg-[var(--accent-terracotta)]/14 text-[var(--accent-terracotta)]"
                                    }`}
                                  >
                                    #{ct}
                                  </button>
                                );
                              })}

                              {isEditingTag ? (
                                <input
                                  type="text"
                                  autoFocus
                                  value={inlineTagValue}
                                  onChange={(e) => setInlineTagValue(e.target.value)}
                                  onKeyDown={async (e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      const v = inlineTagValue.trim();
                                      if (v && !customTags.includes(v)) {
                                        await handleUpdateCustomTags(it.canonical_key, [
                                          ...customTags,
                                          v,
                                        ]);
                                      }
                                      setInlineTagValue("");
                                      setInlineTagKey(null);
                                    } else if (e.key === "Escape") {
                                      setInlineTagValue("");
                                      setInlineTagKey(null);
                                    }
                                  }}
                                  onBlur={() => {
                                    setInlineTagValue("");
                                    setInlineTagKey(null);
                                  }}
                                  placeholder={l("输入标签回车", "Tag + Enter")}
                                  className="w-22 rounded border border-[var(--accent-terracotta)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink-primary)] focus:outline-none"
                                />
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setInlineTagKey(it.canonical_key);
                                    setInlineTagValue("");
                                  }}
                                  title={l("给该论文打自定义标签", "Add custom tag")}
                                  className="rounded border border-dashed border-[var(--border-strong)] px-1 py-0.5 text-[10px] text-[var(--ink-muted)] opacity-60 group-hover:opacity-100 hover:border-[var(--accent-terracotta)] hover:text-[var(--accent-terracotta)] transition-all"
                                >
                                  <Plus className="h-2.5 w-2.5" />
                                </button>
                              )}
                            </div>
                          </td>

                          {/* Col 5: Concise Core Thesis */}
                          <td className="py-3.5 px-3 hidden md:table-cell">
                            <p className="text-[12.5px] leading-[1.6] text-[var(--ink-body)] line-clamp-2 max-w-md">
                              {paperThesis(it)}
                            </p>
                          </td>

                          {/* Col 6: Quick Signals & Actions */}
                          <td
                            className="py-3.5 pl-2 pr-4 whitespace-nowrap text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {it.github_repo && (
                                <a
                                  href={`https://github.com/${it.github_repo}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  title={it.github_repo}
                                  className="rounded p-1 text-[var(--accent-sage)] hover:bg-[var(--bg-subtle)]"
                                >
                                  <Code2 className="h-3.5 w-3.5" />
                                </a>
                              )}

                              {(it.note_count || 0) > 0 && (
                                <Link
                                  href={paperHref(it.canonical_key)}
                                  title={l(`${it.note_count} 条笔记`, `${it.note_count} notes`)}
                                  className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 font-mono text-[10.5px] text-[var(--accent-terracotta)] hover:bg-[var(--bg-subtle)]"
                                >
                                  <NotebookPen className="h-3 w-3" />
                                  <span>{it.note_count}</span>
                                </Link>
                              )}

                              <Link
                                href={`/lineage?focus=${encodeURIComponent(it.canonical_key)}`}
                                title={l("演化族谱定位", "Locate in Lineage")}
                                className="rounded p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                              >
                                <GitFork className="h-3.5 w-3.5" />
                              </Link>

                              <button
                                type="button"
                                onClick={() => handleToggleBookmark(it.canonical_key)}
                                title={l("收藏", "Bookmark")}
                                className={`rounded p-1 transition-colors ${
                                  it.is_bookmarked
                                    ? "text-[var(--accent-terracotta)]"
                                    : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                                }`}
                              >
                                <Bookmark
                                  className="h-3.5 w-3.5"
                                  fill={it.is_bookmarked ? "currentColor" : "none"}
                                />
                              </button>

                              <Link
                                href={paperHref(it.canonical_key)}
                                title={
                                  it.has_review
                                    ? l("阅读 AI 深度精读", "Read AI Monograph")
                                    : l("进入精读与笔记室", "Open Studio")
                                }
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                                  it.has_review
                                    ? "bg-[var(--accent-sage)]/15 text-[var(--accent-sage)] hover:bg-[var(--accent-sage)]/25"
                                    : "bg-[var(--bg-subtle)] text-[var(--ink-body)] hover:text-[var(--ink-primary)]"
                                }`}
                              >
                                <BookOpen className="h-3 w-3" />
                                <span>{it.has_review ? l("精读", "Read") : l("打开", "Open")}</span>
                              </Link>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Table Footer Count */}
            <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-panel)] px-4 py-2 font-mono text-[11px] text-[var(--ink-muted)]">
              <span>
                {l(
                  `共展示 ${filteredAndSorted.length} / ${papers.length} 篇研究文献`,
                  `Showing ${filteredAndSorted.length} of ${papers.length} papers`
                )}
              </span>
              <span>
                {l(
                  "快捷键：j/k 上下移动 · Enter 进入精读 · b 收藏 · ] 折叠侧栏",
                  "Shortcuts: j/k navigate · Enter open · b bookmark · ] toggle panel"
                )}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Right Full-Height (100vh) Paper Highlights & Tag Manager Sidepanel */}
      <CollapsibleInspector
        open={inspectorOpen}
        onToggle={toggleInspector}
        title={l("AI 重点速览与标签栏", "Highlights & Tags")}
      >
        <PaperHighlightsPanel
          paper={selectedPaper}
          onSelectNeighbor={selectAndScroll}
          onToggleBookmark={handleToggleBookmark}
          onClickTag={toggleTagFilter}
          onUpdateCustomTags={handleUpdateCustomTags}
        />
      </CollapsibleInspector>
    </div>
  );
}
