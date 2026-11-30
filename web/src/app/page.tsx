"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Bookmark, BookOpen, Code2, Loader2, Search } from "lucide-react";
import {
  apiFetch,
  ArtifactItem,
  paperHref,
  PapersFeedResponse,
  ResearchBriefingData,
} from "@/lib/api";
import { getPillarMeta, ROLE_LABELS, SHACKLE_META } from "@/lib/pillars";
import { AIBriefingHero } from "@/components/AIBriefingHero";
import { PaperHighlightsPanel } from "@/components/PaperHighlightsPanel";

type GroupAxis = "timeline" | "bottleneck" | "subtopic";
type InfoLens = "all" | "deep_read" | "with_code" | "bookmarked";

interface PaperSectionGroup {
  id: string;
  title: string;
  subtitle?: string;
  items: ArtifactItem[];
}

export default function ResearchBriefingWorkspacePage() {
  const router = useRouter();
  const [papers, setPapers] = useState<ArtifactItem[]>([]);
  const [briefing, setBriefing] = useState<ResearchBriefingData | null>(null);
  const [loading, setLoading] = useState(true);

  // Semantic organization & filtering state (zero score thresholds!)
  const [scope, setScope] = useState<string>("global");
  const [groupAxis, setGroupAxis] = useState<GroupAxis>("timeline");
  const [lens, setLens] = useState<InfoLens>("all");
  const [search, setSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);

  const loadBriefing = useCallback(async (targetScope: string) => {
    try {
      const res = await apiFetch<{ briefing: ResearchBriefingData }>(
        `/api/briefing?scope=${encodeURIComponent(targetScope)}`
      );
      setBriefing(res.briefing);
    } catch {
      // ignore transient error
    }
  }, []);

  const loadPapers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<PapersFeedResponse>("/api/papers?limit=160");
      setPapers(res.items);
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
      loadBriefing(scope);
    };
    window.addEventListener("observatory:refresh", onRefresh);
    return () => window.removeEventListener("observatory:refresh", onRefresh);
  }, [loadPapers, loadBriefing, scope]);

  useEffect(() => {
    loadBriefing(scope);
  }, [scope, loadBriefing]);

  const handleRefreshBriefing = async () => {
    const res = await apiFetch<{ briefing: ResearchBriefingData }>(
      `/api/briefing/refresh?scope=${encodeURIComponent(scope)}`,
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
        p.canonical_key === canonicalKey ? { ...p, is_bookmarked: res.is_bookmarked } : p
      )
    );
  }, []);

  // Filter papers purely by research semantics
  const filteredPapers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return papers.filter((p) => {
      if (scope !== "global" && p.primary_pillar !== scope) return false;
      if (lens === "deep_read" && !p.has_review) return false;
      if (lens === "with_code" && !p.github_repo) return false;
      if (lens === "bookmarked" && !p.is_bookmarked) return false;
      if (q) {
        const labs = (p.enrichment?.scholar?.labs || []).join(" ");
        const hay = `${p.short_moniker} ${p.title} ${p.subtopic} ${p.authors} ${labs} ${p.tldr_zh} ${p.highlights.executive_summary} ${p.canonical_key}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [papers, scope, lens, search]);

  // Organize filtered papers into meaningful intellectual sections
  const sections = useMemo<PaperSectionGroup[]>(() => {
    if (groupAxis === "timeline") {
      const byEra = new Map<number, PaperSectionGroup>();
      filteredPapers.forEach((p) => {
        if (!byEra.has(p.era_index)) {
          byEra.set(p.era_index, {
            id: `era-${p.era_index}`,
            title: p.era_label,
            items: [],
          });
        }
        byEra.get(p.era_index)!.items.push(p);
      });
      return Array.from(byEra.entries())
        .sort((a, b) => b[0] - a[0])
        .map(([, grp]) => grp);
    }

    if (groupAxis === "bottleneck") {
      const order = [
        "static_weights",
        "fixed_compute_depth",
        "human_data_wall",
        "plasticity_loss",
      ];
      const groups: PaperSectionGroup[] = [];
      order.forEach((shKey) => {
        const meta = SHACKLE_META[shKey];
        const matched = filteredPapers.filter((p) => p.shackles.includes(shKey));
        if (matched.length > 0) {
          groups.push({
            id: shKey,
            title: meta?.label || shKey,
            subtitle: meta?.subtitle,
            items: matched,
          });
        }
      });
      const uncategorized = filteredPapers.filter((p) => p.shackles.length === 0);
      if (uncategorized.length > 0) {
        groups.push({
          id: "other-bottleneck",
          title: "通用基础研究演进",
          items: uncategorized,
        });
      }
      return groups;
    }

    // groupAxis === "subtopic"
    const bySub = new Map<string, ArtifactItem[]>();
    filteredPapers.forEach((p) => {
      const st = p.subtopic || "前沿基础研究";
      if (!bySub.has(st)) bySub.set(st, []);
      bySub.get(st)!.push(p);
    });
    return Array.from(bySub.entries()).map(([st, list]) => ({
      id: `sub-${st}`,
      title: st,
      items: list,
    }));
  }, [filteredPapers, groupAxis]);

  const flatVisibleKeys = useMemo(() => {
    const seen = new Set<string>();
    const keys: string[] = [];
    sections.forEach((sec) => {
      sec.items.forEach((it) => {
        if (!seen.has(it.canonical_key)) {
          seen.add(it.canonical_key);
          keys.push(it.canonical_key);
        }
      });
    });
    return keys;
  }, [sections]);

  const selectedPaper = useMemo(
    () =>
      papers.find((p) => p.canonical_key === selectedKey) ||
      filteredPapers[0] ||
      null,
    [papers, filteredPapers, selectedKey]
  );

  // Keyboard-first researcher flow: J / K / Enter / L / B
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (flatVisibleKeys.length === 0) return;
      const curKey = selectedPaper?.canonical_key || flatVisibleKeys[0];
      const idx = flatVisibleKeys.indexOf(curKey);

      if (e.key === "j") {
        e.preventDefault();
        const next = flatVisibleKeys[Math.min(flatVisibleKeys.length - 1, idx + 1)];
        if (next) setSelectedKey(next);
      } else if (e.key === "k") {
        e.preventDefault();
        const prev = flatVisibleKeys[Math.max(0, idx - 1)];
        if (prev) setSelectedKey(prev);
      } else if (e.key === "Enter" && selectedPaper) {
        e.preventDefault();
        router.push(paperHref(selectedPaper.canonical_key));
      } else if (e.key.toLowerCase() === "l" && selectedPaper) {
        e.preventDefault();
        router.push(`/lineage?focus=${encodeURIComponent(selectedPaper.canonical_key)}`);
      } else if (e.key.toLowerCase() === "b" && selectedPaper) {
        e.preventDefault();
        handleToggleBookmark(selectedPaper.canonical_key);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flatVisibleKeys, selectedPaper, router, handleToggleBookmark]);

  const selectAndScroll = (canonicalKey: string) => {
    // If scope filter currently hides this cited paper, broaden scope to global
    const target = papers.find((p) => p.canonical_key === canonicalKey);
    if (target && scope !== "global" && target.primary_pillar !== scope) {
      setScope("global");
    }
    if (lens !== "all") {
      setLens("all");
    }
    setSelectedKey(canonicalKey);
    setMobileSheetOpen(true);
    setTimeout(() => {
      const el = document.getElementById(`paper-row-${canonicalKey}`);
      el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 60);
  };

  return (
    <div className="mx-auto max-w-[1320px] px-5 sm:px-8 py-6 sm:py-8 space-y-7">
      {/* Dedicated AI Field Summary Section (宏观领域综述) */}
      <AIBriefingHero
        briefing={briefing}
        activeScope={scope}
        onSelectScope={setScope}
        onSelectCitedPaper={selectAndScroll}
        onRefreshBriefing={handleRefreshBriefing}
      />

      {/* Information-Centric Controls Bar */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-[#E6E2D6] pb-3.5">
          {/* Primary Axis: Organize by Information Structure */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-lg bg-[#EFECE3] p-0.5 text-xs">
              {(
                [
                  { id: "timeline", label: "按时间脉络" },
                  { id: "bottleneck", label: "按核心瓶颈" },
                  { id: "subtopic", label: "按细分课题" },
                ] as const
              ).map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setGroupAxis(g.id)}
                  className={`rounded-md px-3 py-1.5 transition-colors ${
                    groupAxis === g.id
                      ? "bg-white font-medium text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.04)]"
                      : "text-[#6B6961] hover:text-[#161614]"
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>

            <span className="hidden sm:inline text-[#D5D0C3]">|</span>

            {/* Secondary Attribute Filters (Zero Thresholds) */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  { id: "all", label: `全部文献 (${papers.length})` },
                  { id: "deep_read", label: "已有深度精读" },
                  { id: "with_code", label: "附开源代码" },
                  { id: "bookmarked", label: "待读收藏" },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setLens(f.id)}
                  className={`rounded-full px-2.5 py-1 transition-colors ${
                    lens === f.id
                      ? "bg-[#161614] font-medium text-[#FAF8F4]"
                      : "text-[#6B6961] hover:bg-[#EFECE3] hover:text-[#161614]"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Search & Keyboard Hint */}
          <div className="flex items-center gap-3">
            <span className="hidden xl:inline font-mono text-[10.5px] text-[#96938A]">
              J/K 切换 · Enter 细读 · L 族谱
            </span>
            <div className="relative w-full sm:w-60">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A877E]" />
              <input
                id="paper-stream-search"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="筛选标题、概念、机构..."
                className="w-full rounded-lg border border-[#DFDBD0] bg-white py-1.5 pl-8 pr-3 text-xs text-[#161614] placeholder:text-[#9A978E] focus:border-[#B85A3A] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Master-Detail Split: Left Information Stream + Right Dedicated Highlights Panel */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Left Column: Semantic Paper Index */}
          <div className="lg:col-span-7 space-y-6">
            {loading ? (
              <div className="card-elevated rounded-2xl px-6 py-16 flex items-center justify-center gap-2 text-xs text-[#8A877E]">
                <Loader2 className="h-4 w-4 animate-spin" />
                正在加载研究文献...
              </div>
            ) : sections.length === 0 ? (
              <div className="card-elevated rounded-2xl px-6 py-16 text-center text-xs text-[#8A877E]">
                当前筛选条件下暂无匹配文献。
              </div>
            ) : (
              sections.map((sec) => (
                <div key={sec.id} className="space-y-2.5">
                  <div className="px-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="font-serif-editorial text-[15.5px] font-semibold text-[#161614]">
                        {sec.title}
                      </h2>
                      <span className="font-mono text-[11px] text-[#8A877E]">
                        {sec.items.length} 篇
                      </span>
                    </div>
                    {sec.subtitle && (
                      <p className="mt-0.5 text-xs text-[#7D7A71]">
                        {sec.subtitle}
                      </p>
                    )}
                  </div>

                  <div className="card-elevated rounded-2xl divide-y divide-[#EFECE3] overflow-hidden">
                    {sec.items.map((it) => {
                      const pm = getPillarMeta(it.primary_pillar);
                      const isSelected = selectedPaper?.canonical_key === it.canonical_key;
                      const preds = it.lineage_context?.predecessors || [];
                      const lab = it.enrichment?.scholar?.labs?.[0];

                      return (
                        <article
                          id={`paper-row-${it.canonical_key}`}
                          key={`${sec.id}-${it.canonical_key}`}
                          onClick={() => {
                            setSelectedKey(it.canonical_key);
                            setMobileSheetOpen(true);
                          }}
                          onDoubleClick={() => router.push(paperHref(it.canonical_key))}
                          className={`group relative flex items-start gap-4 px-5 py-4 cursor-pointer transition-colors ${
                            isSelected
                              ? "bg-[#F7F3EA]"
                              : "bg-white hover:bg-[#FAF8F4]"
                          }`}
                        >
                          {isSelected && (
                            <span className="absolute left-0 top-3 bottom-3 w-[3px] rounded-r bg-[#B85A3A]" />
                          )}

                          {/* Left Date & Stream Margin (Zero Arbitrary Scores!) */}
                          <div className="w-15 shrink-0 pt-0.5 space-y-1">
                            <div className="font-mono text-xs font-medium text-[#4A4843]">
                              {it.published_ym}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: pm.hex }}
                              />
                              <span className="text-[10.5px] text-[#8A877E] truncate">
                                {ROLE_LABELS[it.lineage_role]?.slice(0, 2) || "演进"}
                              </span>
                            </div>
                          </div>

                          {/* Center Editorial Entry */}
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="text-[11px] font-medium text-[#6B6961]">
                                {it.subtopic}
                              </span>
                              {lab && (
                                <>
                                  <span className="text-[#D5D0C3]">·</span>
                                  <span className="text-[11px] text-[#8A877E]">
                                    {lab}
                                  </span>
                                </>
                              )}
                            </div>

                            <h3 className="font-serif-editorial text-[16px] font-medium leading-snug text-[#161614] group-hover:text-[#B85A3A] transition-colors">
                              {it.title}
                            </h3>

                            <p className="text-[13px] leading-[1.68] text-[#52504A] line-clamp-2">
                              {it.tldr_zh || it.summary_text}
                            </p>

                            {/* Quiet Information Footnote */}
                            <div className="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#8A877E]">
                              {preds.length > 0 && (
                                <span className="truncate max-w-xs">
                                  承接{" "}
                                  <strong className="font-normal text-[#4A4843]">
                                    {preds
                                      .slice(0, 2)
                                      .map((e) => e.node?.short_moniker || e.from_key)
                                      .join("、")}
                                  </strong>
                                </span>
                              )}
                              {it.has_review && (
                                <span className="inline-flex items-center gap-1 text-[#366857] font-medium">
                                  <BookOpen className="h-3 w-3" />
                                  深度精读就绪
                                </span>
                              )}
                              {it.github_repo && (
                                <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-[#6B6961]">
                                  <Code2 className="h-3 w-3" />
                                  开源实现
                                </span>
                              )}
                              {it.is_bookmarked && (
                                <span className="inline-flex items-center gap-1 text-[#B85A3A]">
                                  <Bookmark className="h-3 w-3" fill="currentColor" />
                                  已收藏
                                </span>
                              )}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Right Column: Sticky Dedicated Paper Highlights Panel (重点速览板块) */}
          <div className="hidden lg:block lg:col-span-5 lg:sticky lg:top-6">
            <PaperHighlightsPanel
              paper={selectedPaper}
              onSelectNeighbor={selectAndScroll}
              onToggleBookmark={handleToggleBookmark}
            />
          </div>
        </div>
      </section>

      {/* Mobile / Tablet Slide-Over Highlights Sheet */}
      {mobileSheetOpen && selectedPaper && (
        <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-[#161614]/25 p-3 lg:hidden backdrop-blur-[1px]">
          <div
            className="fixed inset-0"
            onClick={() => setMobileSheetOpen(false)}
          />
          <div className="relative z-10 max-h-[86vh] w-full max-w-xl overflow-y-auto rounded-2xl">
            <PaperHighlightsPanel
              paper={selectedPaper}
              onSelectNeighbor={selectAndScroll}
              onToggleBookmark={handleToggleBookmark}
              onCloseMobile={() => setMobileSheetOpen(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
