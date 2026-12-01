"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { LayoutGrid, Loader2, Network, Search, Sparkles, X } from "lucide-react";
import {
  apiFetch,
  KnowledgeOntologyResponse,
  OntologyEdge,
  OntologyNode,
} from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { themeHex } from "@/lib/pillars";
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
import {
  ONTOLOGY_RELATION_META,
  OntologyAtlasCanvas,
} from "@/components/OntologyAtlasCanvas";
import {
  OntologyDossierPanel,
  OntologyNeighborLink,
} from "@/components/OntologyDossierPanel";

const BUZZWORD_SPOTLIGHTS = [
  { id: "ttt_titans_memory", zh: "TTT / Titans 在线神经记忆", en: "TTT / Titans Memory" },
  { id: "rlvr_grpo", zh: "GRPO / RLVR 可验证强化", en: "GRPO / RLVR" },
  { id: "spectral_ortho_muon", zh: "Muon 谱正交化", en: "Muon Orthogonal" },
  { id: "continuous_recurrent_thought", zh: "Coconut 连续潜思考", en: "Coconut Latent CoT" },
  { id: "native_sparse_attn", zh: "NSA 原生稀疏注意力", en: "Native Sparse Attn" },
  { id: "evolutionary_code_rsi", zh: "DGM 达尔文哥德尔机", en: "Darwin Gödel Machine" },
];

type SubgraphContextMode = "strict" | "with_roots" | "causal_cone";
type RoleFilter = "all" | "primitives" | "modern_synthesis" | "with_papers";

function OntologyPageInner() {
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

  const [data, setData] = useState<KnowledgeOntologyResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // Full-height Left Filter Sidebar state
  const [filterOpen, setFilterOpen] = useState(true);
  const [keyword, setKeyword] = useState("");
  const [selectedLanes, setSelectedLanes] = useState<string[]>([]);
  const [selectedEras, setSelectedEras] = useState<number[]>([]);
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [selectedRelations, setSelectedRelations] = useState<OntologyEdge["relation"][]>([]);
  const [subgraphMode, setSubgraphMode] = useState<SubgraphContextMode>("strict");

  const [viewMode, setViewMode] = useState<"canvas" | "matrix">("canvas");
  const [demystifyMode, setDemystifyMode] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(
    initialFocus || "ttt_titans_memory"
  );

  useEffect(() => {
    if (initialFocus) setFocusId(initialFocus);
  }, [initialFocus]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch<KnowledgeOntologyResponse>("/api/ontology")
      .then((res) => {
        if (active) setData(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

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
    const m = new Map<string, OntologyNode>();
    (data?.nodes || []).forEach((n) => m.set(n.id, n));
    return m;
  }, [data]);

  const toggleLaneSelect = (laneId: string) => {
    setSelectedLanes((prev) =>
      prev.includes(laneId) ? prev.filter((x) => x !== laneId) : [...prev, laneId]
    );
  };

  const toggleEraSelect = (eraIdx: number) => {
    setSelectedEras((prev) =>
      prev.includes(eraIdx) ? prev.filter((x) => x !== eraIdx) : [...prev, eraIdx]
    );
  };

  const toggleRelationSelect = (rel: OntologyEdge["relation"]) => {
    setSelectedRelations((prev) =>
      prev.includes(rel) ? prev.filter((x) => x !== rel) : [...prev, rel]
    );
  };

  const activeFilterCount =
    (keyword.trim() ? 1 : 0) +
    selectedLanes.length +
    selectedEras.length +
    (roleFilter !== "all" ? 1 : 0) +
    selectedRelations.length;

  const resetAllFilters = () => {
    setKeyword("");
    setSelectedLanes([]);
    setSelectedEras([]);
    setRoleFilter("all");
    setSelectedRelations([]);
    setSubgraphMode("strict");
  };

  // Dynamically prune & re-construct the rendered Ontology Graph!
  const { renderedEras, renderedNodes, renderedEdges } = useMemo(() => {
    if (!data) {
      return { renderedEras: [], renderedNodes: [], renderedEdges: [] };
    }
    const q = keyword.trim().toLowerCase();

    // Step 1: Primary node match
    const matchedIds = new Set<string>();
    for (const n of data.nodes) {
      if (selectedLanes.length > 0 && !selectedLanes.includes(n.lane)) continue;
      if (selectedEras.length > 0 && !selectedEras.includes(n.era_index)) continue;
      if (roleFilter === "primitives" && n.is_modern_synthesis) continue;
      if (roleFilter === "modern_synthesis" && !n.is_modern_synthesis) continue;
      if (roleFilter === "with_papers" && n.linked_papers.length === 0) continue;
      if (q) {
        const hay = `${n.name_zh} ${n.name_en} ${n.short_zh} ${n.short_en} ${n.subtitle_zh} ${n.subtitle_en} ${n.demystified_zh} ${n.demystified_en} ${n.formula}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      matchedIds.add(n.id);
    }

    // Step 2: Optional causal closure expansion (e.g. include upstream classical roots!)
    const allowedEdges = data.edges.filter(
      (e) => selectedRelations.length === 0 || selectedRelations.includes(e.relation)
    );

    const finalIds = new Set<string>(matchedIds);
    if (subgraphMode !== "strict" && matchedIds.size > 0 && matchedIds.size < data.nodes.length) {
      const revAdj = new Map<string, string[]>();
      const fwdAdj = new Map<string, string[]>();
      for (const e of allowedEdges) {
        if (!revAdj.has(e.to_id)) revAdj.set(e.to_id, []);
        revAdj.get(e.to_id)!.push(e.from_id);
        if (!fwdAdj.has(e.from_id)) fwdAdj.set(e.from_id, []);
        fwdAdj.get(e.from_id)!.push(e.to_id);
      }
      const qUp = Array.from(matchedIds);
      while (qUp.length > 0) {
        const cur = qUp.shift()!;
        for (const p of revAdj.get(cur) || []) {
          if (!finalIds.has(p)) {
            finalIds.add(p);
            qUp.push(p);
          }
        }
      }
      if (subgraphMode === "causal_cone") {
        const qDn = Array.from(matchedIds);
        while (qDn.length > 0) {
          const cur = qDn.shift()!;
          for (const c of fwdAdj.get(cur) || []) {
            if (!finalIds.has(c)) {
              finalIds.add(c);
              qDn.push(c);
            }
          }
        }
      }
    }

    // If relation filter is active in strict mode, prune isolated nodes that have zero matching relation edges (unless node filters were also specified)
    let rEdges = allowedEdges.filter(
      (e) => finalIds.has(e.from_id) && finalIds.has(e.to_id)
    );
    if (selectedRelations.length > 0 && selectedLanes.length === 0 && selectedEras.length === 0 && !q && roleFilter === "all") {
      const incident = new Set<string>();
      rEdges.forEach((e) => {
        incident.add(e.from_id);
        incident.add(e.to_id);
      });
      finalIds.clear();
      incident.forEach((id) => finalIds.add(id));
      rEdges = allowedEdges.filter((e) => finalIds.has(e.from_id) && finalIds.has(e.to_id));
    }

    const rNodes = data.nodes.filter((n) => finalIds.has(n.id));
    const presentEras = new Set(rNodes.map((n) => n.era_index));
    const rEras = data.eras.filter((er) => presentEras.has(er.index));

    return { renderedEras: rEras, renderedNodes: rNodes, renderedEdges: rEdges };
  }, [
    data,
    keyword,
    selectedLanes,
    selectedEras,
    roleFilter,
    selectedRelations,
    subgraphMode,
  ]);

  // Facet counts from full ontology dataset
  const facetCounts = useMemo(() => {
    const lanes: Record<string, number> = {};
    const eras: Record<number, number> = {};
    const relations: Record<string, number> = {};
    (data?.nodes || []).forEach((n) => {
      lanes[n.lane] = (lanes[n.lane] || 0) + 1;
      eras[n.era_index] = (eras[n.era_index] || 0) + 1;
    });
    (data?.edges || []).forEach((e) => {
      relations[e.relation] = (relations[e.relation] || 0) + 1;
    });
    return { lanes, eras, relations };
  }, [data]);

  // Compute full transitive classical ancestry & downstream derivatives for focusId
  const genealogy = useMemo(() => {
    const empty = {
      ancestorIds: new Set<string>(),
      descendantIds: new Set<string>(),
      activeEdgeIds: new Set<number>(),
      upstreamLinks: [] as OntologyNeighborLink[],
      downstreamLinks: [] as OntologyNeighborLink[],
    };
    if (!data || !focusId || !nodeMap.has(focusId)) return empty;

    const revAdj = new Map<string, OntologyEdge[]>();
    const fwdAdj = new Map<string, OntologyEdge[]>();
    data.edges.forEach((e) => {
      if (!fwdAdj.has(e.from_id)) fwdAdj.set(e.from_id, []);
      fwdAdj.get(e.from_id)!.push(e);
      if (!revAdj.has(e.to_id)) revAdj.set(e.to_id, []);
      revAdj.get(e.to_id)!.push(e);
    });

    const ancestorIds = new Set<string>();
    const descendantIds = new Set<string>();
    const activeEdgeIds = new Set<number>();

    const qUp = [focusId];
    while (qUp.length > 0) {
      const cur = qUp.shift()!;
      for (const e of revAdj.get(cur) || []) {
        if (!nodeMap.has(e.from_id)) continue;
        activeEdgeIds.add(e.id);
        if (!ancestorIds.has(e.from_id) && e.from_id !== focusId) {
          ancestorIds.add(e.from_id);
          qUp.push(e.from_id);
        }
      }
    }

    const qDn = [focusId];
    while (qDn.length > 0) {
      const cur = qDn.shift()!;
      for (const e of fwdAdj.get(cur) || []) {
        if (!nodeMap.has(e.to_id)) continue;
        activeEdgeIds.add(e.id);
        if (!descendantIds.has(e.to_id) && e.to_id !== focusId) {
          descendantIds.add(e.to_id);
          qDn.push(e.to_id);
        }
      }
    }

    const upstreamLinks: OntologyNeighborLink[] = (revAdj.get(focusId) || [])
      .filter((e) => nodeMap.has(e.from_id))
      .map((e) => ({ edge: e, node: nodeMap.get(e.from_id)! }));

    const downstreamLinks: OntologyNeighborLink[] = (fwdAdj.get(focusId) || [])
      .filter((e) => nodeMap.has(e.to_id))
      .map((e) => ({ edge: e, node: nodeMap.get(e.to_id)! }));

    return {
      ancestorIds,
      descendantIds,
      activeEdgeIds,
      upstreamLinks,
      downstreamLinks,
    };
  }, [data, focusId, nodeMap]);

  const handleSelectNode = useCallback(
    (id: string | null) => {
      setFocusId(id);
      if (id) setInspectorOpen(true);
    },
    [setInspectorOpen]
  );

  const focusNode = focusId ? nodeMap.get(focusId) || null : null;
  const focusLane = data?.lanes.find((ln) => ln.id === focusNode?.lane);
  const focusEra = data?.eras.find((er) => er.index === focusNode?.era_index);

  const wrapperClass = isMaximized
    ? "fixed inset-0 z-40 flex h-screen w-screen overflow-hidden bg-[var(--bg-canvas)]"
    : "flex h-full w-full overflow-hidden";

  return (
    <div className={wrapperClass}>
      {/* 100vh Left Ontology Subgraph Filter Panel */}
      {!isMaximized && (
        <CollapsibleFilterSidebar
          open={filterOpen}
          onToggle={() => setFilterOpen((v) => !v)}
          onReset={resetAllFilters}
          activeFilterCount={activeFilterCount}
          title={l("本体子图筛选", "Ontology Filter")}
          subtitle={l(
            `已重绘 ${renderedNodes.length} / ${data?.nodes.length || 24} 个概念`,
            `Rendering ${renderedNodes.length} / ${data?.nodes.length || 24} nodes`
          )}
        >
          {/* Keyword Filter */}
          <FilterSection title={l("概念 / 符号检索", "Keyword & Formula")}>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder={l("如：快权重、InfoNCE、正交...", "e.g. Fast Weight, Muon...")}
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

          {/* Subgraph Pruning Strategy */}
          <FilterSection title={l("子图重绘模式", "Subgraph Re-Layout Mode")}>
            <div className="grid grid-cols-1 gap-1">
              {(
                [
                  {
                    id: "strict",
                    zh: "严格仅重绘筛选节点",
                    en: "Strict Filtered Subgraph",
                  },
                  {
                    id: "with_roots",
                    zh: "自动连带上游经典源头",
                    en: "Include Classical Roots",
                  },
                  {
                    id: "causal_cone",
                    zh: "连带完整上下游演化锥",
                    en: "Full Causal Cone",
                  },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSubgraphMode(m.id)}
                  className={`rounded-lg px-2.5 py-1.5 text-left text-[11.5px] transition-colors border ${
                    subgraphMode === m.id
                      ? "border-[var(--accent-terracotta)]/50 bg-[var(--accent-terracotta-soft)] font-medium text-[var(--accent-terracotta)]"
                      : "border-transparent text-[var(--ink-body)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {locale === "zh" ? m.zh : m.en}
                </button>
              ))}
            </div>
          </FilterSection>

          {/* 5 Tool Families */}
          <FilterSection title={l("工具家族泳道 (多选)", "Tool Families")}>
            {(data?.lanes || []).map((ln) => (
              <FilterCheckItem
                key={ln.id}
                checked={selectedLanes.includes(ln.id)}
                onToggle={() => toggleLaneSelect(ln.id)}
                label={locale === "zh" ? ln.name_zh : ln.name_en}
                count={facetCounts.lanes[ln.id] || 0}
                dotColor={themeHex(ln.hex, isDark)}
              />
            ))}
          </FilterSection>

          {/* 5 Historical Eras */}
          <FilterSection title={l("演进历史时期 (多选)", "Evolutionary Eras")}>
            {(data?.eras || []).map((er) => (
              <FilterCheckItem
                key={er.index}
                checked={selectedEras.includes(er.index)}
                onToggle={() => toggleEraSelect(er.index)}
                label={locale === "zh" ? er.short_zh : er.short_en}
                count={facetCounts.eras[er.index] || 0}
              />
            ))}
          </FilterSection>

          {/* Concept Role */}
          <FilterSection title={l("概念层级属性", "Concept Layer")}>
            {(
              [
                { id: "all", zh: "全部工具与概念", en: "All Concepts" },
                { id: "primitives", zh: "经典基础原语", en: "Foundational Primitives" },
                { id: "modern_synthesis", zh: "2025+ 多脉合流新概念", en: "2025+ Modern Syntheses" },
                { id: "with_papers", zh: "含工作台代表论文", en: "Linked to Workbench Papers" },
              ] as const
            ).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setRoleFilter(r.id)}
                className={`w-full rounded-lg px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                  roleFilter === r.id
                    ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] border border-[var(--border-strong)]"
                    : "text-[var(--ink-body)] hover:bg-[var(--bg-hover)] border border-transparent"
                }`}
              >
                {locale === "zh" ? r.zh : r.en}
              </button>
            ))}
          </FilterSection>

          {/* Relation Operators */}
          <FilterSection title={l("演化算子过滤", "Relation Operators")}>
            {(
              ["generalizes", "recombines", "fixes_bottleneck", "dual_of"] as const
            ).map((rel) => {
              const meta = ONTOLOGY_RELATION_META[rel];
              return (
                <FilterCheckItem
                  key={rel}
                  checked={selectedRelations.includes(rel)}
                  onToggle={() => toggleRelationSelect(rel)}
                  label={locale === "zh" ? meta.zh : meta.en}
                  count={facetCounts.relations[rel] || 0}
                  dotColor={themeHex(meta.color, isDark)}
                />
              );
            })}
          </FilterSection>
        </CollapsibleFilterSidebar>
      )}

      {/* Center Main Ontology Stage */}
      <div className="flex-1 min-w-0 h-full overflow-y-auto flex flex-col px-4 sm:px-5 py-4 space-y-3 animate-workbench-in">
        {!isMaximized && (
          <header className="space-y-2.5 border-b border-[var(--border-hairline)] pb-3 shrink-0">
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h1 className="font-serif-editorial text-2xl sm:text-[24px] font-semibold text-[var(--ink-primary)]">
                  {l(
                    "AI 方法论与工具知识本体",
                    "AI Researcher Tooling & Concept Ontology"
                  )}
                </h1>
                <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                  {l(
                    "从经典损失函数与传统深度学习原语，到 Transformer 扩展工具与当代前沿概念合流",
                    "From classical loss functions and deep learning primitives to Transformer tools and 2025+ syntheses"
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <FilterSidebarToggleButton
                  open={filterOpen}
                  onToggle={() => setFilterOpen((v) => !v)}
                  activeCount={activeFilterCount}
                />

                <div className="inline-flex rounded-lg bg-[var(--bg-subtle)] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setViewMode("canvas")}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                      viewMode === "canvas"
                        ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                        : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    <Network className="h-3.5 w-3.5" />
                    <span>{l("本体图谱", "Canvas")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("matrix")}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                      viewMode === "matrix"
                        ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                        : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    <span>{l("工具矩阵表", "Matrix")}</span>
                  </button>
                </div>

                <InspectorToggleButton
                  open={inspectorOpen}
                  onToggle={toggleInspector}
                  label={
                    inspectorOpen
                      ? l("收起拆解栏", "Hide Dossier")
                      : l("展开拆解栏", "Show Dossier")
                  }
                />
              </div>
            </div>

            {/* One-Click 2025+ Buzzword Demystifier Strip */}
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-3 py-1.5 text-xs">
              <span className="inline-flex items-center gap-1 font-medium text-[var(--accent-terracotta)] mr-1">
                <Sparkles className="h-3.5 w-3.5" />
                <span>{l("热词溯源：", "Demystify:")}</span>
              </span>
              {BUZZWORD_SPOTLIGHTS.map((item) => {
                const active = focusId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      resetAllFilters();
                      setFocusId(item.id);
                      setInspectorOpen(true);
                    }}
                    className={`rounded-md px-2 py-0.5 text-[11.5px] transition-colors ${
                      active
                        ? "bg-[var(--ink-primary)] font-medium text-[var(--bg-canvas)]"
                        : "bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--ink-body)] hover:border-[var(--accent-terracotta)] hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    {locale === "zh" ? item.zh : item.en}
                  </button>
                );
              })}
            </div>
          </header>
        )}

        {/* Main Ontology Body */}
        {loading || !data ? (
          <div className="flex flex-1 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--ink-secondary)]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            {l("正在构建 AI 方法论本体图谱...", "Assembling AI Knowledge Ontology...")}
          </div>
        ) : renderedNodes.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center text-xs text-[var(--ink-secondary)]">
            <p>{l("当前左侧过滤条件下暂无匹配的方法论节点。", "No ontology nodes match the active filters.")}</p>
            <button
              type="button"
              onClick={resetAllFilters}
              className="rounded-lg bg-[var(--accent-terracotta)] px-3 py-1.5 font-medium text-white dark:text-[#141412]"
            >
              {l("重置筛选并恢复全图", "Reset Filters")}
            </button>
          </div>
        ) : viewMode === "canvas" ? (
          <OntologyAtlasCanvas
            eras={renderedEras}
            lanes={data.lanes}
            nodes={renderedNodes}
            edges={renderedEdges}
            focusId={focusId}
            ancestorIds={genealogy.ancestorIds}
            descendantIds={genealogy.descendantIds}
            activeEdgeIds={genealogy.activeEdgeIds}
            demystifyMode={demystifyMode}
            onToggleDemystify={() => setDemystifyMode((v) => !v)}
            isMaximized={isMaximized}
            onToggleMaximize={() => setIsMaximized((v) => !v)}
            onSelectNode={handleSelectNode}
          />
        ) : (
          <div className="flex-1 overflow-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[11px] font-mono uppercase tracking-wider text-[var(--ink-secondary)]">
                <tr>
                  <th className="py-2.5 pl-4 pr-3">{l("时期", "Era")}</th>
                  <th className="py-2.5 px-3">{l("工具家族", "Family")}</th>
                  <th className="py-2.5 px-3">{l("工具 / 概念名称", "Tool / Concept")}</th>
                  <th className="py-2.5 px-3">{l("本质去魅（经典原语拆解）", "Essence Demystified")}</th>
                  <th className="py-2.5 pl-3 pr-4">{l("为什么重要 · 历史支点", "Why It Matters")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {renderedNodes.map((n) => {
                  const ln = data.lanes.find((x) => x.id === n.lane);
                  const lColor = ln ? themeHex(ln.hex, isDark) : "#7CB2EC";
                  const selected = focusId === n.id;
                  return (
                    <tr
                      key={n.id}
                      onClick={() => handleSelectNode(n.id)}
                      className={`cursor-pointer transition-colors ${
                        selected
                          ? "bg-[var(--accent-terracotta-soft)]"
                          : "hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <td className="py-3 pl-4 pr-3 font-mono text-[11px] text-[var(--ink-secondary)] whitespace-nowrap align-top">
                        {n.year_hint}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap align-top">
                        {ln && (
                          <span
                            className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium"
                            style={{
                              backgroundColor: `${lColor}22`,
                              color: lColor,
                            }}
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: lColor }}
                            />
                            {locale === "zh" ? ln.name_zh : ln.name_en}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 align-top min-w-[210px]">
                        <div className="font-serif-editorial text-[13.5px] font-semibold text-[var(--ink-primary)]">
                          {locale === "zh" ? n.name_zh : n.name_en}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                          {locale === "zh" ? n.subtitle_zh : n.subtitle_en}
                        </div>
                      </td>
                      <td className="py-3 px-3 align-top text-[12px] leading-relaxed text-[var(--ink-body)] max-w-md">
                        {locale === "zh" ? n.demystified_zh : n.demystified_en}
                      </td>
                      <td className="py-3 pl-3 pr-4 align-top text-[12px] leading-relaxed text-[var(--ink-secondary)] max-w-sm">
                        {locale === "zh" ? n.why_important_zh : n.why_important_en}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Full-Height 100vh Collapsible Right Sidepanel: Ontology Tool Dossier */}
      <CollapsibleInspector
        open={inspectorOpen}
        onToggle={toggleInspector}
        widthPx={452}
        title={l("方法论工具拆解与溯源", "Tooling Dossier & Genealogy")}
      >
        <OntologyDossierPanel
          node={focusNode}
          lane={focusLane}
          era={focusEra}
          upstreamLinks={genealogy.upstreamLinks}
          downstreamLinks={genealogy.downstreamLinks}
          onSelectNode={handleSelectNode}
        />
      </CollapsibleInspector>
    </div>
  );
}

export default function OntologyPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center text-sm text-[var(--ink-secondary)]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        </div>
      }
    >
      <OntologyPageInner />
    </Suspense>
  );
}
