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
  ChevronLeft,
  ChevronRight,
  Code2,
  GitFork,
  Loader2,
  NotebookPen,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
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
import { getPillarMeta, pillarColor, PILLARS } from "@/lib/pillars";
import { AIBriefingHero } from "@/components/AIBriefingHero";
import {
  CollapsibleFilterSidebar,
  DynamicFilterOption,
  DynamicMultiSelectDropdown,
  DynamicSelectDropdown,
  FilterSection,
  FilterSidebarToggleButton,
} from "@/components/CollapsibleFilterSidebar";
import {
  CollapsibleInspector,
  InspectorToggleButton,
  SmoothCollapse,
} from "@/components/CollapsibleInspector";
import { InlineMathText } from "@/components/MarkdownMath";
import { PaperHighlightsPanel } from "@/components/PaperHighlightsPanel";

type SortColumn = "date" | "title" | "stream";
type SortDir = "desc" | "asc";
type QuickStatusLens =
  | "all"
  | "deep_read"
  | "with_code"
  | "bookmarked"
  | "with_notes"
  | "bilingual";

export default function PapersWorkbenchPage() {
  const router = useRouter();
  const {
    locale,
    resolvedTheme,
    inspectorOpen,
    setInspectorOpen,
    toggleInspector,
    l,
    paperTitle,
    paperSecondaryTitle,
    paperThesis,
  } = useWorkbench();
  const isDark = resolvedTheme === "dark";

  const [papers, setPapers] = useState<ArtifactItem[]>([]);
  const [totalMatching, setTotalMatching] = useState<number>(0);
  const [totalCorpus, setTotalCorpus] = useState<number>(0);
  const [lensCounts, setLensCounts] = useState<{
    deepRead: number;
    withCode: number;
    bookmarked: number;
    withNotes: number;
    bilingual: number;
  }>({
    deepRead: 0,
    withCode: 0,
    bookmarked: 0,
    withNotes: 0,
    bilingual: 0,
  });
  const [tagFacets, setTagFacets] = useState<PaperTagFacet[]>([]);
  const [sourceFacets, setSourceFacets] = useState<Record<string, number>>({});
  const [streamFacets, setStreamFacets] = useState<Record<string, number>>({});
  const [eraFacets, setEraFacets] = useState<Record<string, number>>({});
  const [eraLabels, setEraLabels] = useState<Record<string, string>>({});
  const [briefing, setBriefing] = useState<ResearchBriefingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchingPage, setFetchingPage] = useState(false);
  const [showBriefingDrawer, setShowBriefingDrawer] = useState(false);

  // Full-height Left Filter Sidebar state
  const [filterOpen, setFilterOpen] = useState(true);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [tagQuery, setTagQuery] = useState("");
  const [selectedStreams, setSelectedStreams] = useState<string[]>([]);
  const [selectedSources, setSelectedSources] = useState<string[]>([]);
  const [selectedEras, setSelectedEras] = useState<number[]>([]);
  const [statusLens, setStatusLens] = useState<QuickStatusLens>("all");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  // Sort & Pagination
  const [sortCol, setSortCol] = useState<SortColumn>("date");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [pageSize, setPageSize] = useState<number>(100);
  const [pageIdx, setPageIdx] = useState<number>(0);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [pinnedPaper, setPinnedPaper] = useState<ArtifactItem | null>(null);
  const [inlineTagKey, setInlineTagKey] = useState<string | null>(null);
  const [inlineTagValue, setInlineTagValue] = useState("");

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 140);
    return () => window.clearTimeout(t);
  }, [search]);

  const briefingScope = selectedStreams.length === 1 ? selectedStreams[0] : "global";

  const serverSortParam = useMemo(() => {
    if (sortCol === "date") return sortDir === "asc" ? "date_asc" : "chronological";
    if (sortCol === "title") return sortDir === "asc" ? "title_asc" : "title_desc";
    return sortDir === "asc" ? "stream_asc" : "stream_desc";
  }, [sortCol, sortDir]);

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

  const applyFacetsFromResponse = useCallback((res: PapersFeedResponse) => {
    const corpusTotal = res.total_corpus ?? res.total;
    setTotalCorpus(corpusTotal);
    setTotalMatching(res.total_matching ?? res.total);
    setTagFacets(res.facets.tags || []);
    setSourceFacets(res.facets.sources || {});
    setStreamFacets(res.facets.streams || {});
    setEraFacets(res.facets.eras || {});
    setEraLabels(res.facets.era_labels || {});
    setLensCounts({
      deepRead: res.facets.deep_read_count || 0,
      withCode: res.facets.with_code_count || 0,
      bookmarked: res.facets.bookmarked_count || 0,
      withNotes: res.facets.with_notes_count || 0,
      bilingual: res.facets.bilingual_count || 0,
    });
  }, []);

  const loadPapers = useCallback(async () => {
    setFetchingPage(true);
    try {
      const qs = new URLSearchParams({
        offset: String(pageIdx * pageSize),
        limit: String(pageSize),
        lens: statusLens,
        sort: serverSortParam,
      });
      if (debouncedSearch) qs.set("q", debouncedSearch);
      if (selectedStreams.length > 0) qs.set("streams", selectedStreams.join(","));
      if (selectedSources.length > 0) qs.set("sources", selectedSources.join(","));
      if (selectedEras.length > 0) qs.set("eras", selectedEras.join(","));
      if (selectedTags.length > 0) qs.set("tags", selectedTags.join(","));

      const res = await apiFetch<PapersFeedResponse>(`/api/papers?${qs.toString()}`);
      setPapers(res.items);
      applyFacetsFromResponse(res);
      setSelectedKey((prev) => {
        if (prev && res.items.some((i) => i.canonical_key === prev)) return prev;
        if (prev && pinnedPaper?.canonical_key === prev) return prev;
        return res.items[0]?.canonical_key || null;
      });
    } finally {
      setLoading(false);
      setFetchingPage(false);
    }
  }, [
    pageIdx,
    pageSize,
    statusLens,
    serverSortParam,
    debouncedSearch,
    selectedStreams,
    selectedSources,
    selectedEras,
    selectedTags,
    applyFacetsFromResponse,
    pinnedPaper?.canonical_key,
  ]);

  useEffect(() => {
    loadPapers();
  }, [loadPapers]);

  useEffect(() => {
    const onRefresh = () => {
      loadPapers();
      loadBriefing(briefingScope);
    };
    window.addEventListener("observatory:refresh", onRefresh);
    return () => window.removeEventListener("observatory:refresh", onRefresh);
  }, [loadPapers, loadBriefing, briefingScope]);

  useEffect(() => {
    loadBriefing(briefingScope);
  }, [briefingScope, loadBriefing]);

  const handleRefreshBriefing = async () => {
    const res = await apiFetch<{ briefing: ResearchBriefingData }>(
      `/api/briefing/refresh?scope=${encodeURIComponent(briefingScope)}&lang=${locale}`,
      { method: "POST" }
    );
    setBriefing(res.briefing);
  };

  const handleToggleBookmark = useCallback(
    async (canonicalKey: string) => {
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
      setPinnedPaper((prev) =>
        prev && prev.canonical_key === canonicalKey
          ? { ...prev, is_bookmarked: res.is_bookmarked }
          : prev
      );
      setLensCounts((prev) => ({
        ...prev,
        bookmarked: Math.max(0, prev.bookmarked + (res.is_bookmarked ? 1 : -1)),
      }));
    },
    []
  );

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
      setPinnedPaper((prev) =>
        prev && prev.canonical_key === canonicalKey
          ? { ...prev, custom_tags: res.custom_tags }
          : prev
      );
      const refreshed = await apiFetch<PapersFeedResponse>("/api/papers?limit=1");
      applyFacetsFromResponse(refreshed);
    },
    [applyFacetsFromResponse]
  );

  const toggleArr = <T,>(
    arr: T[],
    val: T,
    setter: React.Dispatch<React.SetStateAction<T[]>>
  ) => {
    setter(arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val]);
    setPageIdx(0);
  };

  const toggleTagFilter = useCallback((tagId: string) => {
    setSelectedTags((prev) =>
      prev.includes(tagId) ? prev.filter((x) => x !== tagId) : [...prev, tagId]
    );
    setPageIdx(0);
  }, []);

  const activeFilterCount =
    (search.trim() ? 1 : 0) +
    selectedStreams.length +
    selectedSources.length +
    selectedEras.length +
    selectedTags.length +
    (statusLens !== "all" ? 1 : 0);

  const clearAllFilters = () => {
    setSearch("");
    setDebouncedSearch("");
    setTagQuery("");
    setSelectedStreams([]);
    setSelectedSources([]);
    setSelectedEras([]);
    setStatusLens("all");
    setSelectedTags([]);
    setPageIdx(0);
  };

  const totalPages = Math.max(1, Math.ceil(totalMatching / pageSize));
  const safePageIdx = Math.min(pageIdx, totalPages - 1);
  const pagedRows = papers;

  const selectedPaper = useMemo(
    () =>
      papers.find((p) => p.canonical_key === selectedKey) ||
      (pinnedPaper && pinnedPaper.canonical_key === selectedKey
        ? pinnedPaper
        : null) ||
      pagedRows[0] ||
      null,
    [papers, pinnedPaper, pagedRows, selectedKey]
  );

  // Keyboard navigation (`j`/`k`, `Enter`, `b`, `[`, `]`)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (e.key === "]") {
        e.preventDefault();
        toggleInspector();
        return;
      }
      if (e.key === "[") {
        e.preventDefault();
        setFilterOpen((v) => !v);
        return;
      }
      if (pagedRows.length === 0) return;
      const curKey = selectedPaper?.canonical_key || pagedRows[0].canonical_key;
      const idx = pagedRows.findIndex((p) => p.canonical_key === curKey);

      if (e.key === "j") {
        e.preventDefault();
        const next = pagedRows[Math.min(pagedRows.length - 1, idx + 1)];
        if (next) setSelectedKey(next.canonical_key);
      } else if (e.key === "k") {
        e.preventDefault();
        const prev = pagedRows[Math.max(0, idx - 1)];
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
  }, [pagedRows, selectedPaper, router, handleToggleBookmark, toggleInspector]);

  const selectAndScroll = useCallback(
    async (canonicalKey: string) => {
      setSelectedKey(canonicalKey);
      setInspectorOpen(true);
      const inPage = papers.find((p) => p.canonical_key === canonicalKey);
      if (inPage) {
        setTimeout(() => {
          document
            .getElementById(`paper-row-${canonicalKey}`)
            ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, 60);
        return;
      }
      try {
        const det = await apiFetch<{ artifact: ArtifactItem }>(
          `/api/artifacts/${encodeURIComponent(canonicalKey)}/detail`
        );
        if (det?.artifact) setPinnedPaper(det.artifact);
      } catch {}
    },
    [papers, setInspectorOpen]
  );

  const handleSortClick = (col: SortColumn) => {
    setPageIdx(0);
    if (sortCol === col) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortCol(col);
      setSortDir(col === "title" ? "asc" : "desc");
    }
  };

  const visibleSidebarTags = useMemo(() => {
    const q = tagQuery.trim().toLowerCase();
    if (!q) return tagFacets;
    return tagFacets.filter((tf) =>
      `${tf.zh} ${tf.en} ${tf.id}`.toLowerCase().includes(q)
    );
  }, [tagFacets, tagQuery]);

  const sortedSources = useMemo(
    () => Object.entries(sourceFacets).sort((a, b) => b[1] - a[1]),
    [sourceFacets]
  );

  const statusLensOptions = useMemo<DynamicFilterOption<QuickStatusLens>[]>(
    () => [
      { value: "all", label: l("全部入库文献", "All Active Papers"), count: totalCorpus },
      {
        value: "deep_read",
        label: l("AI 已深度精读", "AI Monograph Ready"),
        count: lensCounts.deepRead,
      },
      {
        value: "with_code",
        label: l("附开源训练代码", "Open-Source Code"),
        count: lensCounts.withCode,
      },
      {
        value: "bookmarked",
        label: l("个人星标收藏", "Bookmarked"),
        count: lensCounts.bookmarked,
      },
      {
        value: "with_notes",
        label: l("含个人研究笔记", "With Research Notes"),
        count: lensCounts.withNotes,
      },
      {
        value: "bilingual",
        label: l("中英双语社区共振", "EN × ZH Resonance"),
        count: lensCounts.bilingual,
      },
    ],
    [totalCorpus, lensCounts, l]
  );

  const streamOptions = useMemo<DynamicFilterOption<string>[]>(
    () =>
      PILLARS.map((p) => ({
        value: p.id,
        label: locale === "zh" ? p.shortZh : p.shortEn,
        count: streamFacets[p.id] || 0,
        dotColor: pillarColor(p, isDark),
      })),
    [locale, streamFacets, isDark]
  );

  const tagDropdownOptions = useMemo<DynamicFilterOption<string>[]>(
    () =>
      visibleSidebarTags.map((tf) => ({
        value: tf.id,
        label: `#${locale === "zh" ? tf.zh : tf.en}`,
        count: tf.count,
        dotColor: tf.is_custom ? "var(--accent-terracotta)" : undefined,
      })),
    [visibleSidebarTags, locale]
  );

  const sourceOptions = useMemo<DynamicFilterOption<string>[]>(
    () =>
      sortedSources.map(([ch, cnt]) => ({
        value: ch,
        label: ch,
        count: cnt,
      })),
    [sortedSources]
  );

  const dynamicEraOptions = useMemo<DynamicFilterOption<number>[]>(() => {
    const eraNameMap = new Map<number, string>([
      [0, "≤2022"],
      [1, "2023"],
      [2, "2024 H1"],
      [3, "2024 H2"],
      [4, "2025 Q1"],
      [5, "2025 Q2"],
    ]);
    Object.entries(eraLabels).forEach(([k, lbl]) => {
      const idx = Number(k);
      if (!Number.isNaN(idx) && lbl) eraNameMap.set(idx, lbl);
    });
    papers.forEach((p) => {
      if (p.era_short) eraNameMap.set(p.era_index, p.era_short);
    });
    return Array.from(eraNameMap.entries())
      .sort((a, b) => b[0] - a[0])
      .map(([idx, lbl]) => ({
        value: idx,
        label: lbl,
        count: eraFacets[String(idx)] || 0,
      }));
  }, [papers, eraFacets, eraLabels]);

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* 100vh Left Collapsible Filter Rail & Dynamic Dropdowns */}
      <CollapsibleFilterSidebar
        open={filterOpen}
        onToggle={() => setFilterOpen((v) => !v)}
        onReset={clearAllFilters}
        activeFilterCount={activeFilterCount}
        title={l("文献检索过滤栏", "Paper Facets")}
        subtitle={l(
          `匹配 ${totalMatching.toLocaleString("en-US")} / 总库 ${totalCorpus.toLocaleString("en-US")} 篇`,
          `Matched ${totalMatching.toLocaleString("en-US")} / ${totalCorpus.toLocaleString("en-US")} total`
        )}
      >
        {/* 1. Full-Text Query */}
        <FilterSection
          title={l("全字段关键词检索", "Full-Text Search")}
          collapsible={false}
        >
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPageIdx(0);
              }}
              placeholder={l("标题、作者、机构、摘要...", "Title, authors, abstract...")}
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-7 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-terracotta)] focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setPageIdx(0);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </FilterSection>

        {/* 2. Dynamic Categorical Dropdowns */}
        <FilterSection title={l("多维分类筛选", "Categorical Facets")}>
          <div className="space-y-2.5">
            <DynamicSelectDropdown
              label={l("文献精读与状态切片", "Status & Lenses")}
              value={statusLens}
              options={statusLensOptions}
              onChange={(next) => {
                setStatusLens(next);
                setPageIdx(0);
              }}
            />

            <DynamicMultiSelectDropdown
              label={l("研究范式主脉", "Research Streams")}
              selected={selectedStreams}
              options={streamOptions}
              onToggleValue={(v) => toggleArr(selectedStreams, v, setSelectedStreams)}
              onSetValues={(next) => {
                setSelectedStreams(next);
                setPageIdx(0);
              }}
              placeholder={l("全部研究脉络 (5)", "All Streams (5)")}
            />

            <DynamicMultiSelectDropdown
              label={l("机制标签与自定义标签", "Mechanism & Custom Tags")}
              selected={selectedTags}
              options={tagDropdownOptions}
              onToggleValue={toggleTagFilter}
              onSetValues={(next) => {
                setSelectedTags(next);
                setPageIdx(0);
              }}
              searchable
              placeholder={l(
                `全部标签 (${tagDropdownOptions.length})`,
                `All Tags (${tagDropdownOptions.length})`
              )}
            />

            {sourceOptions.length > 0 && (
              <DynamicMultiSelectDropdown
                label={l("采集来源渠道", "Source Channels")}
                selected={selectedSources}
                options={sourceOptions}
                onToggleValue={(v) => toggleArr(selectedSources, v, setSelectedSources)}
                onSetValues={(next) => {
                  setSelectedSources(next);
                  setPageIdx(0);
                }}
                placeholder={l(
                  `全部渠道 (${sourceOptions.length})`,
                  `All Channels (${sourceOptions.length})`
                )}
              />
            )}

            <DynamicMultiSelectDropdown
              label={l("发表时期", "Publication Period")}
              selected={selectedEras}
              options={dynamicEraOptions}
              onToggleValue={(v) => toggleArr(selectedEras, v, setSelectedEras)}
              onSetValues={(next) => {
                setSelectedEras(next);
                setPageIdx(0);
              }}
              placeholder={l(
                `全部时期 (${dynamicEraOptions.length})`,
                `All Periods (${dynamicEraOptions.length})`
              )}
            />
          </div>
        </FilterSection>
      </CollapsibleFilterSidebar>

      {/* Center High-Density Data Table Stage */}
      <div className="flex-1 min-w-0 h-full overflow-y-auto">
        <div className="mx-auto max-w-[1520px] px-4 sm:px-6 py-4 space-y-3 animate-workbench-in pb-12">
          {/* Top Bar */}
          <header className="flex flex-col gap-2.5 border-b border-[var(--border-hairline)] pb-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h1 className="font-serif-editorial text-2xl sm:text-[24px] font-semibold text-[var(--ink-primary)]">
                {l("文献检索与标签数据台", "Research Papers Filter & Data Table")}
              </h1>
              <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                {l(
                  `当前总库收录 ${totalCorpus.toLocaleString("en-US")} 篇文献 · 支持 SQLite FTS5 全文检索与多维机制标签交叉过滤`,
                  `Tracking ${totalCorpus.toLocaleString("en-US")} works across multi-source channels with FTS5 search and distilled headlines`
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {fetchingPage && !loading && (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-terracotta)]" />
              )}
              <FilterSidebarToggleButton
                mobileOnly
                open={filterOpen}
                onToggle={() => setFilterOpen((v) => !v)}
                activeCount={activeFilterCount}
              />

              <Link
                href="/pipeline"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--ink-body)] hover:border-[var(--accent-terracotta)] hover:text-[var(--ink-primary)] transition-colors"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--accent-terracotta)]" />
                <span>{l("扩容采集管线", "Scale Pipeline")}</span>
              </Link>

              <button
                type="button"
                onClick={() => setShowBriefingDrawer((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 transition-colors ${
                  showBriefingDrawer
                    ? "border-[var(--accent-terracotta)]/40 bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)]"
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
                activeScope={briefingScope}
                onSelectScope={(sc) => {
                  setSelectedStreams(sc === "global" ? [] : [sc]);
                  setPageIdx(0);
                }}
                onSelectCitedPaper={selectAndScroll}
                onRefreshBriefing={handleRefreshBriefing}
              />
            </div>
          </SmoothCollapse>

          {/* Precision Research Data Table */}
          <div className="card-elevated rounded-2xl overflow-hidden">
            {loading ? (
              <div className="px-6 py-20 flex items-center justify-center gap-2 text-xs text-[var(--ink-secondary)]">
                <Loader2 className="h-4 w-4 animate-spin" />
                {l("正在加载文献数据表...", "Loading research table...")}
              </div>
            ) : pagedRows.length === 0 ? (
              <div className="px-6 py-16 text-center space-y-2 text-xs text-[var(--ink-secondary)]">
                <p>
                  {l(
                    "当前组合过滤条件下暂无匹配文献。",
                    "No papers match the active filter combination."
                  )}
                </p>
                {activeFilterCount > 0 && (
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
                          <span>
                            {l(
                              "概括标题与学术原题",
                              "Distilled Headline & Citation"
                            )}
                          </span>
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
                    {pagedRows.map((it) => {
                      const pm = getPillarMeta(it.primary_pillar);
                      const pHex = pillarColor(pm, isDark);
                      const isSelected =
                        selectedPaper?.canonical_key === it.canonical_key;
                      const secondary = paperSecondaryTitle(it);
                      const semTags = it.semantic_tags || [];
                      const visibleSemTags = semTags.slice(0, 4);
                      const hiddenSemCount = Math.max(0, semTags.length - 4);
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
                          onDoubleClick={() =>
                            router.push(paperHref(it.canonical_key))
                          }
                          className={`group cursor-pointer transition-colors align-top ${
                            isSelected
                              ? "bg-[var(--accent-terracotta-soft)]"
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
                            <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--ink-body)]">
                              <span
                                className="h-1.5 w-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: pHex }}
                              />
                              <span>
                                {locale === "zh" ? pm.shortZh : pm.shortEn}
                              </span>
                            </span>
                          </td>

                          {/* Col 4: Semantic & Custom Filter Tags */}
                          <td
                            className="py-3.5 px-3"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex flex-wrap items-center gap-1">
                              {visibleSemTags.map((st) => {
                                const active = selectedTags.includes(st.id);
                                return (
                                  <button
                                    key={st.id}
                                    type="button"
                                    onClick={() => toggleTagFilter(st.id)}
                                    className={`rounded px-1.5 py-0.5 text-[10.5px] transition-colors ${
                                      active
                                        ? "bg-[var(--accent-terracotta)] font-medium text-white dark:text-[#141412]"
                                        : "border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:border-[var(--accent-terracotta)] hover:text-[var(--ink-primary)]"
                                    }`}
                                  >
                                    #{locale === "zh" ? st.zh : st.en}
                                  </button>
                                );
                              })}

                              {hiddenSemCount > 0 && (
                                <span className="rounded bg-[var(--bg-subtle)] px-1 py-0.5 font-mono text-[10px] text-[var(--ink-muted)]">
                                  +{hiddenSemCount}
                                </span>
                              )}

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
                                        ? "bg-[var(--accent-terracotta)] text-white dark:text-[#141412]"
                                        : "bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)]"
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
                                  onChange={(e) =>
                                    setInlineTagValue(e.target.value)
                                  }
                                  onKeyDown={async (e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      const v = inlineTagValue.trim();
                                      if (v && !customTags.includes(v)) {
                                        await handleUpdateCustomTags(
                                          it.canonical_key,
                                          [...customTags, v]
                                        );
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
                              <InlineMathText text={paperThesis(it)} />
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
                                  title={l(
                                    `${it.note_count} 条笔记`,
                                    `${it.note_count} notes`
                                  )}
                                  className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 font-mono text-[10.5px] text-[var(--accent-terracotta)] hover:bg-[var(--bg-subtle)]"
                                >
                                  <NotebookPen className="h-3 w-3" />
                                  <span>{it.note_count}</span>
                                </Link>
                              )}

                              <Link
                                href={`/lineage?focus=${encodeURIComponent(
                                  it.canonical_key
                                )}`}
                                title={l("演化族谱定位", "Locate in Lineage")}
                                className="rounded p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                              >
                                <GitFork className="h-3.5 w-3.5" />
                              </Link>

                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleBookmark(it.canonical_key)
                                }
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
                                    ? "bg-[var(--accent-sage-soft)] text-[var(--accent-sage)] hover:opacity-90"
                                    : "bg-[var(--bg-subtle)] text-[var(--ink-body)] hover:text-[var(--ink-primary)]"
                                }`}
                              >
                                <BookOpen className="h-3 w-3" />
                                <span>
                                  {it.has_review
                                    ? l("精读", "Read")
                                    : l("打开", "Open")}
                                </span>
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

            {/* High-Capacity Table Pagination & Shortcut Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] bg-[var(--bg-panel)] px-4 py-2.5 font-mono text-[11px] text-[var(--ink-secondary)]">
              <div className="flex items-center gap-3">
                <span>
                  {totalMatching === 0
                    ? l("0 篇匹配", "0 matched")
                    : l(
                        `第 ${(safePageIdx * pageSize + 1).toLocaleString("en-US")}–${Math.min(
                          totalMatching,
                          (safePageIdx + 1) * pageSize
                        ).toLocaleString("en-US")} 篇 · 共匹配 ${totalMatching.toLocaleString("en-US")} 篇（总库 ${totalCorpus.toLocaleString("en-US")}）`,
                        `${(safePageIdx * pageSize + 1).toLocaleString("en-US")}–${Math.min(
                          totalMatching,
                          (safePageIdx + 1) * pageSize
                        ).toLocaleString("en-US")} of ${totalMatching.toLocaleString("en-US")} (${totalCorpus.toLocaleString("en-US")} total)`
                      )}
                </span>

                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPageIdx(0);
                  }}
                  className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink-primary)]"
                >
                  <option value={50}>{l("每页 50 篇", "50 / page")}</option>
                  <option value={100}>{l("每页 100 篇", "100 / page")}</option>
                  <option value={250}>{l("每页 250 篇", "250 / page")}</option>
                  <option value={500}>{l("每页 500 篇", "500 / page")}</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                {totalPages > 1 && (
                  <div className="inline-flex items-center gap-1 mr-2">
                    <button
                      type="button"
                      disabled={safePageIdx === 0}
                      onClick={() => setPageIdx((p) => Math.max(0, p - 1))}
                      className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1 disabled:opacity-40 hover:border-[var(--ink-primary)]"
                    >
                      <ChevronLeft className="h-3 w-3" />
                    </button>
                    <span className="px-1.5 text-[var(--ink-primary)]">
                      {safePageIdx + 1} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePageIdx >= totalPages - 1}
                      onClick={() =>
                        setPageIdx((p) => Math.min(totalPages - 1, p + 1))
                      }
                      className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1 disabled:opacity-40 hover:border-[var(--ink-primary)]"
                    >
                      <ChevronRight className="h-3 w-3" />
                    </button>
                  </div>
                )}

                <span className="hidden xl:inline text-[var(--ink-muted)]">
                  {l(
                    "快捷键：[ 左筛选栏 · ] 右速览栏 · j/k 行跳转 · Enter 精读",
                    "[ Filters · ] Inspector · j/k move · Enter open"
                  )}
                </span>
              </div>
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
