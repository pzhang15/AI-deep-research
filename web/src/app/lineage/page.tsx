"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2, RefreshCw, Search, X } from "lucide-react";
import {
  apiFetch,
  ArtifactItem,
  LineageAtlasResponse,
  LineageEdgeItem,
} from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta, pillarColor, PILLARS } from "@/lib/pillars";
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
  const [evolving, setEvolving] = useState(false);

  // 100vh Left Collapsible Filter Rail / Panel state
  const [filterOpen, setFilterOpen] = useState(true);
  const [keyword, setKeyword] = useState("");
  const [selectedPillars, setSelectedPillars] = useState<string[]>([]);
  const [selectedEras, setSelectedEras] = useState<number[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [selectedRelations, setSelectedRelations] = useState<string[]>([]);
  const [attrLens, setAttrLens] = useState<PaperAttrLens>("all");
  const [subgraphMode, setSubgraphMode] = useState<SubgraphContextMode>("strict");
  const [maxNodes, setMaxNodes] = useState<number>(140);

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
      const qs = new URLSearchParams({ max_nodes: String(maxNodes) });
      if (initialFocus) qs.set("focus_key", initialFocus);
      const res = await apiFetch<LineageAtlasResponse>(`/api/lineage?${qs.toString()}`);
      setAtlas(res);
    } finally {
      setLoading(false);
    }
  }, [maxNodes, initialFocus]);

  useEffect(() => {
    loadAtlas();
    const onRefresh = () => loadAtlas();
    window.addEventListener("observatory:refresh", onRefresh);
    return () => window.removeEventListener("observatory:refresh", onRefresh);
  }, [loadAtlas]);

  const handleEvolveLineage = useCallback(async () => {
    if (evolving) return;
    setEvolving(true);
    try {
      const res = await apiFetch<LineageAtlasResponse>(
        `/api/lineage/evolve?max_nodes=${maxNodes}`,
        { method: "POST" }
      );
      setAtlas(res);
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
    } finally {
      setEvolving(false);
    }
  }, [evolving, maxNodes]);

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

  // Dynamic Facets from full live lineage graph
  const facets = useMemo(() => {
    const pillars: Record<string, number> = {};
    const eras: Record<number, number> = {};
    const relations: Record<string, number> = {};
    const tagMap = new Map<string, { id: string; zh: string; en: string; count: number }>();
    let foundational = 0;
    let deepRead = 0;
    let withCode = 0;
    let bookmarked = 0;

    for (const n of atlas?.nodes || []) {
      pillars[n.primary_pillar] = (pillars[n.primary_pillar] || 0) + 1;
      eras[n.era_index] = (eras[n.era_index] || 0) + 1;
      if (n.lineage_role === "foundational") foundational += 1;
      if (n.has_review) deepRead += 1;
      if (n.github_repo) withCode += 1;
      if (n.is_bookmarked) bookmarked += 1;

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
      const k =
        e.is_cross_pillar || e.relation_type === "transfers_to"
          ? "bridge"
          : e.relation_type;
      relations[k] = (relations[k] || 0) + 1;
    }

    const sortedTags = Array.from(tagMap.values()).sort((a, b) => b.count - a.count);
    return {
      pillars,
      eras,
      relations,
      tags: sortedTags,
      foundational,
      deepRead,
      withCode,
      bookmarked,
    };
  }, [atlas]);

  const toggleItem = <T,>(
    arr: T[],
    val: T,
    setter: React.Dispatch<React.SetStateAction<T[]>>
  ) => {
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

  // Dynamic Dropdown Option Lists
  const spineJumpOptions = useMemo<DynamicFilterOption<string>[]>(() => {
    const spines = atlas?.featured_spines || [];
    return [
      { value: "", label: l("跳转至高中心度演化主线…", "Jump to featured spine…") },
      ...spines.map((sp) => {
        const pm = sp.pillar ? getPillarMeta(sp.pillar) : null;
        return {
          value: sp.key,
          label: locale === "zh" ? sp.zh : sp.en,
          sublabel: sp.chain,
          dotColor: pm ? pillarColor(pm, isDark) : undefined,
        };
      }),
    ];
  }, [atlas?.featured_spines, locale, isDark, l]);

  const subgraphModeOptions = useMemo<DynamicFilterOption<SubgraphContextMode>[]>(
    () => [
      { value: "strict", label: l("严格仅重绘筛选站点", "Strict Filtered Subgraph") },
      { value: "neighbors", label: l("自动保留一跳桥接邻居", "Include 1-Hop Bridges") },
      { value: "causal_cone", label: l("连带完整上下游因果链", "Full Causal Lineage") },
    ],
    [l]
  );

  const pillarOptions = useMemo<DynamicFilterOption<string>[]>(
    () =>
      PILLARS.map((p) => ({
        value: p.id,
        label: locale === "zh" ? p.shortZh : p.shortEn,
        count: facets.pillars[p.id] || 0,
        dotColor: pillarColor(p, isDark),
      })),
    [locale, facets.pillars, isDark]
  );

  const eraOptions = useMemo<DynamicFilterOption<number>[]>(
    () =>
      (atlas?.eras || []).map((er) => ({
        value: er.index,
        label: er.short,
        sublabel: locale === "zh" ? er.label : er.label_en,
        count: facets.eras[er.index] || 0,
      })),
    [atlas?.eras, locale, facets.eras]
  );

  const lensOptions = useMemo<DynamicFilterOption<PaperAttrLens>[]>(
    () => [
      {
        value: "all",
        label: l("全部族谱站点", "All Works"),
        count: atlas?.nodes.length || 0,
      },
      {
        value: "foundational",
        label: l("理论奠基节点", "Foundational Origins"),
        count: facets.foundational,
      },
      {
        value: "deep_read",
        label: l("含 AI 精读手稿", "AI Deep Read Ready"),
        count: facets.deepRead,
      },
      {
        value: "with_code",
        label: l("含开源实现代码", "Open-Source Code"),
        count: facets.withCode,
      },
      {
        value: "bookmarked",
        label: l("已收藏文献", "Bookmarked"),
        count: facets.bookmarked,
      },
    ],
    [atlas?.nodes.length, facets, l]
  );

  const tagOptions = useMemo<DynamicFilterOption<string>[]>(
    () =>
      facets.tags.map((tg) => ({
        value: tg.id,
        label: locale === "zh" ? tg.zh : tg.en,
        count: tg.count,
      })),
    [facets.tags, locale]
  );

  const relationOptions = useMemo<DynamicFilterOption<string>[]>(
    () => [
      {
        value: "extends",
        label: l("直系延续升级", "Extends"),
        count: facets.relations.extends || 0,
      },
      {
        value: "bridge",
        label: l("跨脉机制嫁接", "Cross-Stream Bridge"),
        count: facets.relations.bridge || 0,
        dotColor: isDark ? "#F28E6B" : "#B85A3A",
      },
      {
        value: "unifies",
        label: l("多脉数学合流", "Unifies"),
        count: facets.relations.unifies || 0,
      },
      {
        value: "challenges",
        label: l("范式挑战与争鸣", "Challenges"),
        count: facets.relations.challenges || 0,
      },
    ],
    [facets.relations, isDark, l]
  );

  // Dynamically prune & re-construct the rendered Lineage Subgraph
  const { renderedEras, renderedNodes, renderedEdges } = useMemo(() => {
    if (!atlas) return { renderedEras: [], renderedNodes: [], renderedEdges: [] };
    const q = keyword.trim().toLowerCase();

    const matchedKeys = new Set<string>();
    for (const n of atlas.nodes) {
      if (selectedPillars.length > 0 && !selectedPillars.includes(n.primary_pillar))
        continue;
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
    if (
      subgraphMode !== "strict" &&
      matchedKeys.size > 0 &&
      matchedKeys.size < atlas.nodes.length
    ) {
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
      rEdges = allowedEdges.filter(
        (e) => finalKeys.has(e.from_key) && finalKeys.has(e.to_key)
      );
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
  const pendingChanges = atlas?.evolution?.pending_ai_reviewed_changes || 0;

  const wrapperClass = isMaximized
    ? "fixed inset-0 z-40 flex h-screen w-screen overflow-hidden bg-[var(--bg-canvas)]"
    : "flex h-full w-full overflow-hidden";

  return (
    <div className={wrapperClass}>
      {/* 100vh Left Collapsible Lineage Filter Rail & Dynamic Dropdowns */}
      {!isMaximized && (
        <CollapsibleFilterSidebar
          open={filterOpen}
          onToggle={() => setFilterOpen((v) => !v)}
          onReset={resetFilters}
          activeFilterCount={activeFilterCount}
          title={l("族谱子图筛选", "Lineage Filter")}
          subtitle={l(
            `渲染 ${renderedNodes.length} / 当前图谱 ${atlas?.nodes.length || 0} 篇${
              (atlas?.total_connected_nodes || 0) > (atlas?.nodes.length || 0)
                ? `（全库关联 ${atlas?.total_connected_nodes}）`
                : ""
            }`,
            `Rendering ${renderedNodes.length} / ${atlas?.nodes.length || 0}${
              (atlas?.total_connected_nodes || 0) > (atlas?.nodes.length || 0)
                ? ` (${atlas?.total_connected_nodes} connected)`
                : ""
            }`
          )}
        >
          <FilterSection
            title={l("站点 / 作者检索", "Keyword & Moniker")}
            collapsible={false}
          >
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

          {spineJumpOptions.length > 1 && (
            <FilterSection title={l("典型演化主线定位", "Featured Lineage Spines")}>
              <DynamicSelectDropdown
                value={
                  focusKey && spineJumpOptions.some((o) => o.value === focusKey)
                    ? focusKey
                    : ""
                }
                options={spineJumpOptions}
                accentIcon="sparkles"
                searchable
                onChange={(val) => {
                  if (!val) return;
                  resetFilters();
                  setFocusKey(val);
                  setInspectorOpen(true);
                }}
              />
            </FilterSection>
          )}

          <FilterSection title={l("多维分类筛选", "Categorical Facets")}>
            <div className="space-y-2.5">
              <DynamicSelectDropdown
                label={l("图谱主干密度上限", "Backbone Capacity")}
                value={maxNodes}
                options={[
                  {
                    value: 140,
                    label: l("核心演化主干 (≤140 篇)", "Core Backbone (≤140)"),
                  },
                  {
                    value: 300,
                    label: l("扩展交叉网络 (≤300 篇)", "Extended Network (≤300)"),
                  },
                  {
                    value: 800,
                    label: l("高密全量族谱 (≤800 篇)", "Full Dense Atlas (≤800)"),
                  },
                ]}
                onChange={setMaxNodes}
              />

              <DynamicSelectDropdown
                label={l("子图重绘模式", "Subgraph Re-Layout")}
                value={subgraphMode}
                options={subgraphModeOptions}
                onChange={setSubgraphMode}
              />

              <DynamicMultiSelectDropdown
                label={l("研究范式主脉", "Research Paradigms")}
                selected={selectedPillars}
                options={pillarOptions}
                onToggleValue={(v) => toggleItem(selectedPillars, v, setSelectedPillars)}
                onSetValues={setSelectedPillars}
                placeholder={l("全部研究范式 (5)", "All Paradigms (5)")}
              />

              <DynamicMultiSelectDropdown
                label={l("发表时期列", "Publication Eras")}
                selected={selectedEras}
                options={eraOptions}
                onToggleValue={(v) => toggleItem(selectedEras, v, setSelectedEras)}
                onSetValues={setSelectedEras}
                placeholder={l(
                  `全部时期 (${eraOptions.length})`,
                  `All Eras (${eraOptions.length})`
                )}
              />

              <DynamicSelectDropdown
                label={l("文献切片状态", "Artifact Lens")}
                value={attrLens}
                options={lensOptions}
                onChange={setAttrLens}
              />

              {tagOptions.length > 0 && (
                <DynamicMultiSelectDropdown
                  label={l("机制与研究标签", "Mechanism Tags")}
                  selected={selectedTags}
                  options={tagOptions}
                  onToggleValue={(v) => toggleItem(selectedTags, v, setSelectedTags)}
                  onSetValues={setSelectedTags}
                  searchable
                  placeholder={l(
                    `全部标签 (${tagOptions.length})`,
                    `All Tags (${tagOptions.length})`
                  )}
                />
              )}

              <DynamicMultiSelectDropdown
                label={l("演化关系类型", "Evolutionary Edges")}
                selected={selectedRelations}
                options={relationOptions}
                onToggleValue={(v) =>
                  toggleItem(selectedRelations, v, setSelectedRelations)
                }
                onSetValues={setSelectedRelations}
                placeholder={l("全部关系类型 (4)", "All Edge Types (4)")}
              />
            </div>
          </FilterSection>

          <FilterSection title={l("周度族谱动态归纳", "Weekly Lineage Evolution")}>
            <button
              type="button"
              disabled={evolving}
              onClick={handleEvolveLineage}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--ink-primary)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--bg-canvas)] hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${evolving ? "animate-spin" : ""}`} />
              <span>
                {evolving
                  ? l("正在发现演化边…", "Discovering Edges…")
                  : pendingChanges > 0
                  ? l(`AI 归纳新演化边 (${pendingChanges})`, `AI Evolve (${pendingChanges})`)
                  : l("AI 审阅并归纳新演化边", "Review & Evolve Lineage")}
              </span>
            </button>
          </FilterSection>
        </CollapsibleFilterSidebar>
      )}

      {/* Center Main Canvas Stage */}
      <div className="flex-1 min-w-0 h-full overflow-y-auto flex flex-col px-4 sm:px-5 py-3.5 space-y-2.5 animate-workbench-in">
        {!isMaximized && (
          <header className="flex flex-col gap-2 border-b border-[var(--border-hairline)] pb-2.5 sm:flex-row sm:items-center sm:justify-between shrink-0">
            <div className="min-w-0">
              <h1 className="font-serif-editorial text-xl sm:text-[22px] font-semibold text-[var(--ink-primary)] truncate">
                {l("交互式技术演化族谱", "Interactive Lineage Canvas")}
              </h1>
              <p className="text-[12px] text-[var(--ink-secondary)] truncate">
                {l(
                  "随周度入库与 AI 精读动态扩展时间列与因果边；支持子图重绘、历史回放与双篇机制对比",
                  "Dynamically expands eras and causal edges as weekly harvests & AI monographs evolve"
                )}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <FilterSidebarToggleButton
                mobileOnly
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
              {l("正在动态排布时间—脉络演化画布...", "Rendering dynamic lineage canvas...")}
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

      {/* Full-Height 100vh Collapsible Right Sidepanel */}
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
          featuredSpines={atlas?.featured_spines}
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
