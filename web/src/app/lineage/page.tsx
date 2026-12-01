"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2, Search, X } from "lucide-react";
import {
  apiFetch,
  ArtifactItem,
  LineageAtlasResponse,
  LineageEdgeItem,
} from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { pillarColor, PILLARS } from "@/lib/pillars";
import {
  CollapsibleFilterSidebar,
  FilterCheckItem,
  FilterSection,
  FilterSidebarToggleButton,
} from "@/components/CollapsibleFilterSidebar";
import {
  CollapsibleInspector,
  InspectorToggleButton,
} from "@/components/CollapsibleInspector";
import { MetroLineageCanvas } from "@/components/MetroLineageCanvas";
import { EvolutionSpine, SpineStep } from "@/components/EvolutionSpine";

type SubgraphContextMode = "strict" | "neighbors" | "causal_cone";
type PaperAttrLens = "all" | "foundational" | "deep_read" | "with_code" | "bookmarked";

function LineageAtlasInner() {
  const searchParams = useSearchParams();
  const initialFocus = searchParams.get("focus");
  const {
    locale,
    resolvedTheme,
    inspectorOpen,
    setInspectorOpen,
    toggleInspector,
    l,
  } = useWorkbench();
  const isDark = resolvedTheme === "dark";

  const [atlas, setAtlas] = useState<LineageAtlasResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // 100vh Left Filter Sidebar state
  const [filterOpen, setFilterOpen] = useState(true);
  const [keyword, setKeyword] = useState("");
  const [selectedPillars, setSelectedPillars] = useState<string[]>([]);
  const [selectedEras, setSelectedEras] = useState<number[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [selectedRelations, setSelectedRelations] = useState<string[]>([]);
  const [attrLens, setAttrLens] = useState<PaperAttrLens>("all");
  const [subgraphMode, setSubgraphMode] = useState<SubgraphContextMode>("strict");

  const [focusKey, setFocusKey] = useState<string | null>(
    initialFocus || "arxiv:2501.00663"
  );
  const [compareKey, setCompareKey] = useState<string | null>(null);
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (initialFocus) {
      setFocusKey(initialFocus);
      setCompareKey(null);
    }
  }, [initialFocus]);

  const loadAtlas = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<LineageAtlasResponse>("/api/lineage");
      setAtlas(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAtlas();
  }, [loadAtlas]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "]") {
        e.preventDefault();
        toggleInspector();
      } else if (e.key === "[") {
        e.preventDefault();
        setFilterOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleInspector]);

  const nodeMap = useMemo(() => {
    const m = new Map<string, ArtifactItem>();
    (atlas?.nodes || []).forEach((n) => m.set(n.canonical_key, n));
    return m;
  }, [atlas]);

  // Facet aggregations from full lineage graph
  const facets = useMemo(() => {
    const pillars: Record<string, number> = {};
    const eras: Record<number, number> = {};
    const relations: Record<string, number> = {};
    const tagMap = new Map<string, { id: string; zh: string; en: string; count: number }>();

    for (const n of atlas?.nodes || []) {
      pillars[n.primary_pillar] = (pillars[n.primary_pillar] || 0) + 1;
      eras[n.era_index] = (eras[n.era_index] || 0) + 1;
      for (const st of n.semantic_tags || []) {
        const cur = tagMap.get(st.id) || { id: st.id, zh: st.zh, en: st.en, count: 0 };
        cur.count += 1;
        tagMap.set(st.id, cur);
      }
      for (const ct of n.custom_tags || []) {
        const cid = `custom:${ct}`;
        const cur = tagMap.get(cid) || { id: cid, zh: ct, en: ct, count: 0 };
        cur.count += 1;
        tagMap.set(cid, cur);
      }
    }
    for (const e of atlas?.edges || []) {
      const k = e.is_cross_pillar || e.relation_type === "transfers_to" ? "bridge" : e.relation_type;
      relations[k] = (relations[k] || 0) + 1;
    }

    const sortedTags = Array.from(tagMap.values()).sort((a, b) => b.count - a.count);
    return { pillars, eras, relations, tags: sortedTags };
  }, [atlas]);

  const toggleItem = <T,>(arr: T[], val: T, setter: React.Dispatch<React.SetStateAction<T[]>>) => {
    setter(arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val]);
  };

  const activeFilterCount =
    (keyword.trim() ? 1 : 0) +
    selectedPillars.length +
    selectedEras.length +
    selectedTags.length +
    selectedRelations.length +
    (attrLens !== "all" ? 1 : 0);

  const resetFilters = () => {
    setKeyword("");
    setSelectedPillars([]);
    setSelectedEras([]);
    setSelectedTags([]);
    setSelectedRelations([]);
    setAttrLens("all");
    setSubgraphMode("strict");
  };

  // Dynamically prune & re-construct the rendered Lineage Subgraph!
  const { renderedEras, renderedNodes, renderedEdges } = useMemo(() => {
    if (!atlas) return { renderedEras: [], renderedNodes: [], renderedEdges: [] };
    const q = keyword.trim().toLowerCase();

    const matchedKeys = new Set<string>();
    for (const n of atlas.nodes) {
      if (selectedPillars.length > 0 && !selectedPillars.includes(n.primary_pillar)) continue;
      if (selectedEras.length > 0 && !selectedEras.includes(n.era_index)) continue;
      if (attrLens === "foundational" && n.lineage_role !== "foundational") continue;
      if (attrLens === "deep_read" && !n.has_review) continue;
      if (attrLens === "with_code" && !n.github_repo) continue;
      if (attrLens === "bookmarked" && !n.is_bookmarked) continue;
      if (selectedTags.length > 0) {
        const nodeTagIds = new Set<string>([
          ...(n.semantic_tags || []).map((t) => t.id),
          ...(n.custom_tags || []).map((ct) => `custom:${ct}`),
        ]);
        if (!selectedTags.some((tg) => nodeTagIds.has(tg))) continue;
      }
      if (q) {
        const hay = `${n.short_moniker} ${n.title} ${n.title_zh} ${n.headline_en || ""} ${n.authors} ${n.subtopic} ${n.subtopic_en}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      matchedKeys.add(n.canonical_key);
    }

    const allowedEdges = atlas.edges.filter((e) => {
      if (selectedRelations.length === 0) return true;
      const isBridge = e.is_cross_pillar || e.relation_type === "transfers_to";
      if (selectedRelations.includes("bridge") && isBridge) return true;
      return selectedRelations.includes(e.relation_type);
    });

    const finalKeys = new Set<string>(matchedKeys);
    if (subgraphMode !== "strict" && matchedKeys.size > 0 && matchedKeys.size < atlas.nodes.length) {
      if (subgraphMode === "neighbors") {
        for (const e of allowedEdges) {
          if (matchedKeys.has(e.from_key)) finalKeys.add(e.to_key);
          if (matchedKeys.has(e.to_key)) finalKeys.add(e.from_key);
        }
      } else {
        const rev = new Map<string, string[]>();
        const fwd = new Map<string, string[]>();
        for (const e of allowedEdges) {
          if (!rev.has(e.to_key)) rev.set(e.to_key, []);
          rev.get(e.to_key)!.push(e.from_key);
          if (!fwd.has(e.from_key)) fwd.set(e.from_key, []);
          fwd.get(e.from_key)!.push(e.to_key);
        }
        const qUp = Array.from(matchedKeys);
        while (qUp.length > 0) {
          const cur = qUp.shift()!;
          for (const p of rev.get(cur) || []) {
            if (!finalKeys.has(p)) {
              finalKeys.add(p);
              qUp.push(p);
            }
          }
        }
        const qDn = Array.from(matchedKeys);
        while (qDn.length > 0) {
          const cur = qDn.shift()!;
          for (const c of fwd.get(cur) || []) {
            if (!finalKeys.has(c)) {
              finalKeys.add(c);
              qDn.push(c);
            }
          }
        }
      }
    }

    let rEdges = allowedEdges.filter(
      (e) => finalKeys.has(e.from_key) && finalKeys.has(e.to_key)
    );
    if (
      selectedRelations.length > 0 &&
      selectedPillars.length === 0 &&
      selectedEras.length === 0 &&
      selectedTags.length === 0 &&
      attrLens === "all" &&
      !q
    ) {
      const inc = new Set<string>();
      rEdges.forEach((e) => {
        inc.add(e.from_key);
        inc.add(e.to_key);
      });
      finalKeys.clear();
      inc.forEach((k) => finalKeys.add(k));
      rEdges = allowedEdges.filter((e) => finalKeys.has(e.from_key) && finalKeys.has(e.to_key));
    }

    const rNodes = atlas.nodes.filter((n) => finalKeys.has(n.canonical_key));
    const presentEras = new Set(rNodes.map((n) => n.era_index));
    const rEras = atlas.eras.filter((e) => presentEras.has(e.index));

    return { renderedEras: rEras, renderedNodes: rNodes, renderedEdges: rEdges };
  }, [
    atlas,
    keyword,
    selectedPillars,
    selectedEras,
    selectedTags,
    selectedRelations,
    attrLens,
    subgraphMode,
  ]);

  const spotlight = useMemo(() => {
    const empty = {
      relevantKeys: new Set<string>(),
      activeEdgeIds: new Set<number>(),
      spine: [] as SpineStep[],
    };
    if (!atlas || !focusKey || !nodeMap.has(focusKey)) return empty;

    const revAdj = new Map<string, LineageEdgeItem[]>();
    const fwdAdj = new Map<string, LineageEdgeItem[]>();
    atlas.edges.forEach((e) => {
      if (!fwdAdj.has(e.from_key)) fwdAdj.set(e.from_key, []);
      fwdAdj.get(e.from_key)!.push(e);
      if (!revAdj.has(e.to_key)) revAdj.set(e.to_key, []);
      revAdj.get(e.to_key)!.push(e);
    });

    const ancestors = new Set<string>();
    const descendants = new Set<string>();
    const activeEdges = new Set<number>();

    const traceSeeds =
      compareKey && nodeMap.has(compareKey) ? [focusKey, compareKey] : [focusKey];

    const qUp = [...traceSeeds];
    while (qUp.length > 0) {
      const cur = qUp.shift()!;
      for (const e of revAdj.get(cur) || []) {
        if (!nodeMap.has(e.from_key)) continue;
        activeEdges.add(e.id);
        if (!ancestors.has(e.from_key) && e.from_key !== focusKey) {
          ancestors.add(e.from_key);
          qUp.push(e.from_key);
        }
      }
    }

    const qDn = [...traceSeeds];
    while (qDn.length > 0) {
      const cur = qDn.shift()!;
      for (const e of fwdAdj.get(cur) || []) {
        if (!nodeMap.has(e.to_key)) continue;
        activeEdges.add(e.id);
        if (!descendants.has(e.to_key) && e.to_key !== focusKey) {
          descendants.add(e.to_key);
          qDn.push(e.to_key);
        }
      }
    }

    const relevant = new Set<string>([
      ...ancestors,
      focusKey,
      ...(compareKey && nodeMap.has(compareKey) ? [compareKey] : []),
      ...descendants,
    ]);
    const ordered = Array.from(relevant)
      .map((k) => nodeMap.get(k)!)
      .sort((a, b) =>
        (a.published_at || "").localeCompare(b.published_at || "")
      );

    const spine: SpineStep[] = ordered.map((n) => {
      const k = n.canonical_key;
      const role =
        k === focusKey
          ? "focus"
          : ancestors.has(k)
          ? "ancestor"
          : "descendant";
      const incoming = (revAdj.get(k) || []).filter(
        (e) => activeEdges.has(e.id) && relevant.has(e.from_key)
      );
      return { role, node: n, incomingDeltas: incoming };
    });

    return { relevantKeys: relevant, activeEdgeIds: activeEdges, spine };
  }, [atlas, focusKey, compareKey, nodeMap]);

  const handleSelectNode = useCallback(
    (key: string | null, withShift = false) => {
      if (key === null) {
        setFocusKey(null);
        setCompareKey(null);
        return;
      }
      if (withShift && focusKey && focusKey !== key) {
        setCompareKey(key);
        setInspectorOpen(true);
        return;
      }
      setCompareKey(null);
      setFocusKey((prev) => (prev === key ? null : key));
      if (key) setInspectorOpen(true);
    },
    [focusKey, setInspectorOpen]
  );

  const focusNode = focusKey ? nodeMap.get(focusKey) || null : null;
  const compareNode = compareKey ? nodeMap.get(compareKey) || null : null;

  const wrapperClass = isMaximized
    ? "fixed inset-0 z-40 flex h-screen w-screen overflow-hidden bg-[var(--bg-canvas)]"
    : "flex h-full w-full overflow-hidden";

  return (
    <div className={wrapperClass}>
      {/* 100vh Left Lineage Subgraph Filter Panel */}
      {!isMaximized && (
        <CollapsibleFilterSidebar
          open={filterOpen}
          onToggle={() => setFilterOpen((v) => !v)}
          onReset={resetFilters}
          activeFilterCount={activeFilterCount}
          title={l("族谱子图筛选", "Lineage Filter")}
          subtitle={l(
            `已重绘 ${renderedNodes.length} / ${atlas?.nodes.length || 0} 篇站点`,
            `Rendering ${renderedNodes.length} / ${atlas?.nodes.length || 0} works`
          )}
        >
          <FilterSection title={l("站点 / 作者检索", "Keyword & Moniker")}>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder={l("如：Titans、Muon、Mamba...", "e.g. Titans, Muon...")}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-7 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-terracotta)] focus:outline-none"
              />
              {keyword && (
                <button
                  type="button"
                  onClick={() => setKeyword("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </FilterSection>

          <FilterSection title={l("子图重绘模式", "Subgraph Re-Layout Mode")}>
            {(
              [
                { id: "strict", zh: "严格仅重绘筛选站点", en: "Strict Filtered Subgraph" },
                { id: "neighbors", zh: "自动保留一跳桥接邻居", en: "Include 1-Hop Bridges" },
                { id: "causal_cone", zh: "连带完整上下游因果链", en: "Full Causal Lineage" },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setSubgraphMode(m.id)}
                className={`w-full rounded-lg px-2.5 py-1.5 text-left text-[11.5px] transition-colors border ${
                  subgraphMode === m.id
                    ? "border-[var(--accent-terracotta)]/50 bg-[var(--accent-terracotta-soft)] font-medium text-[var(--accent-terracotta)]"
                    : "border-transparent text-[var(--ink-body)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                {locale === "zh" ? m.zh : m.en}
              </button>
            ))}
          </FilterSection>

          <FilterSection title={l("研究范式主脉 (多选)", "Research Paradigms")}>
            {PILLARS.map((p) => (
              <FilterCheckItem
                key={p.id}
                checked={selectedPillars.includes(p.id)}
                onToggle={() => toggleItem(selectedPillars, p.id, setSelectedPillars)}
                label={locale === "zh" ? p.shortZh : p.shortEn}
                count={facets.pillars[p.id] || 0}
                dotColor={pillarColor(p, isDark)}
              />
            ))}
          </FilterSection>

          <FilterSection title={l("发表时期列 (多选)", "Publication Eras")}>
            {(atlas?.eras || []).map((er) => (
              <FilterCheckItem
                key={er.index}
                checked={selectedEras.includes(er.index)}
                onToggle={() => toggleItem(selectedEras, er.index, setSelectedEras)}
                label={er.short}
                count={facets.eras[er.index] || 0}
              />
            ))}
          </FilterSection>

          <FilterSection title={l("文献切片状态", "Artifact Lens")}>
            {(
              [
                { id: "all", zh: "全部族谱站点", en: "All Works" },
                { id: "foundational", zh: "理论奠基节点", en: "Foundational Origins" },
                { id: "deep_read", zh: "含 AI 精读手稿", en: "AI Deep Read Ready" },
                { id: "with_code", zh: "含开源实现代码", en: "Open-Source Code" },
                { id: "bookmarked", zh: "已收藏文献", en: "Bookmarked" },
              ] as const
            ).map((al) => (
              <button
                key={al.id}
                type="button"
                onClick={() => setAttrLens(al.id)}
                className={`w-full rounded-lg px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                  attrLens === al.id
                    ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] border border-[var(--border-strong)]"
                    : "text-[var(--ink-body)] hover:bg-[var(--bg-hover)] border border-transparent"
                }`}
              >
                {locale === "zh" ? al.zh : al.en}
              </button>
            ))}
          </FilterSection>

          <FilterSection title={l("机制与研究标签", "Mechanism Tags")}>
            <div className="max-h-48 overflow-y-auto space-y-1 pr-0.5">
              {facets.tags.map((tg) => (
                <FilterCheckItem
                  key={tg.id}
                  checked={selectedTags.includes(tg.id)}
                  onToggle={() => toggleItem(selectedTags, tg.id, setSelectedTags)}
                  label={locale === "zh" ? tg.zh : tg.en}
                  count={tg.count}
                />
              ))}
            </div>
          </FilterSection>

          <FilterSection title={l("演化关系类型", "Evolutionary Edges")}>
            {[
              { id: "extends", zh: "直系延续升级", en: "Extends" },
              { id: "bridge", zh: "跨脉机制嫁接", en: "Cross-Stream Bridge" },
              { id: "unifies", zh: "多脉数学合流", en: "Unifies" },
              { id: "challenges", zh: "范式挑战与争鸣", en: "Challenges" },
            ].map((rel) => (
              <FilterCheckItem
                key={rel.id}
                checked={selectedRelations.includes(rel.id)}
                onToggle={() => toggleItem(selectedRelations, rel.id, setSelectedRelations)}
                label={locale === "zh" ? rel.zh : rel.en}
                count={facets.relations[rel.id] || 0}
              />
            ))}
          </FilterSection>
        </CollapsibleFilterSidebar>
      )}

      {/* Center Main Canvas Stage */}
      <div className="flex-1 min-w-0 h-full overflow-y-auto flex flex-col px-4 sm:px-5 py-4 space-y-3 animate-workbench-in">
        {!isMaximized && (
          <header className="flex flex-col gap-2.5 border-b border-[var(--border-hairline)] pb-3 sm:flex-row sm:items-center sm:justify-between shrink-0">
            <div>
              <h1 className="font-serif-editorial text-2xl sm:text-[24px] font-semibold text-[var(--ink-primary)]">
                {l("交互式技术演化族谱", "Interactive Lineage Canvas")}
              </h1>
              <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                {l(
                  "左侧过滤面板可动态裁剪并重绘任意范式/时期/标签子图；支持全屏最大化、时间轴回放与双篇机制对比",
                  "Prune and re-render focused subgraphs via the left filter panel; supports fullscreen, playback, and pairwise diff"
                )}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <FilterSidebarToggleButton
                open={filterOpen}
                onToggle={() => setFilterOpen((v) => !v)}
                activeCount={activeFilterCount}
              />
              <InspectorToggleButton
                open={inspectorOpen}
                onToggle={toggleInspector}
                label={
                  inspectorOpen
                    ? l("收起演化链", "Hide Spine")
                    : l("展开演化链", "Show Spine")
                }
              />
            </div>
          </header>
        )}

        <div className="flex-1 min-w-0 min-h-0">
          {loading || !atlas ? (
            <div className="card-elevated rounded-2xl h-[560px] flex items-center justify-center gap-2 text-xs text-[var(--ink-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              {l("正在排布时间—脉络演化画布...", "Rendering interactive lineage canvas...")}
            </div>
          ) : renderedNodes.length === 0 ? (
            <div className="card-elevated rounded-2xl h-[520px] flex flex-col items-center justify-center gap-3 text-center text-xs text-[var(--ink-secondary)] p-6">
              <p>{l("当前过滤条件下无匹配的演化站点。", "No lineage works match the active filters.")}</p>
              <button
                type="button"
                onClick={resetFilters}
                className="rounded-lg bg-[var(--accent-terracotta)] px-3 py-1.5 font-medium text-white dark:text-[#141412]"
              >
                {l("重置筛选并恢复完整族谱", "Reset Filters")}
              </button>
            </div>
          ) : (
            <MetroLineageCanvas
              eras={renderedEras}
              nodes={renderedNodes}
              edges={renderedEdges}
              focusKey={focusKey}
              compareKey={compareKey}
              relevantKeys={spotlight.relevantKeys}
              activeEdgeIds={spotlight.activeEdgeIds}
              isMaximized={isMaximized}
              onToggleMaximize={() => setIsMaximized((v) => !v)}
              onSelectNode={handleSelectNode}
              onSetCompare={(ck) => {
                setCompareKey(ck);
                if (ck) setInspectorOpen(true);
              }}
            />
          )}
        </div>
      </div>

      {/* Full-Height 100vh Collapsible Right Sidepanel (Evolution Spine & Pairwise Diff) */}
      <CollapsibleInspector
        open={inspectorOpen}
        onToggle={toggleInspector}
        widthPx={428}
        title={
          compareNode
            ? l("双篇机制对照", "Pairwise Mechanism Diff")
            : l("演化脊柱检视栏", "Evolution Spine")
        }
      >
        <EvolutionSpine
          focusNode={focusNode}
          compareNode={compareNode}
          spine={spotlight.spine}
          nodeMap={nodeMap}
          onSelectFocus={(ck) => handleSelectNode(ck, false)}
          onClearCompare={() => setCompareKey(null)}
        />
      </CollapsibleInspector>
    </div>
  );
}

export default function LineagePage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-xs text-[var(--ink-secondary)]">
          Loading interactive lineage...
        </div>
      }
    >
      <LineageAtlasInner />
    </Suspense>
  );
}
