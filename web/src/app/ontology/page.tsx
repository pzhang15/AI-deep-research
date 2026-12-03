"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  LayoutGrid,
  Loader2,
  Network,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
  apiFetch,
  GraphEvolutionLogItem,
  KnowledgeOntologyResponse,
  OntologyEdge,
  OntologyNode,
} from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { themeHex } from "@/lib/pillars";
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
import { InlineMathText } from "@/components/MarkdownMath";
import {
  ONTOLOGY_RELATION_META,
  OntologyAtlasCanvas,
} from "@/components/OntologyAtlasCanvas";
import {
  OntologyDossierPanel,
  OntologyNeighborLink,
} from "@/components/OntologyDossierPanel";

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
  const [evolving, setEvolving] = useState(false);

  // Full-height Left Filter Rail / Panel state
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

  const loadOntology = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<KnowledgeOntologyResponse>("/api/ontology");
      setData(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOntology();
    const onRefresh = () => loadOntology();
    window.addEventListener("observatory:refresh", onRefresh);
    return () => window.removeEventListener("observatory:refresh", onRefresh);
  }, [loadOntology]);

  const handleEvolveOntology = useCallback(async () => {
    if (evolving) return;
    setEvolving(true);
    try {
      const res = await apiFetch<{
        log: GraphEvolutionLogItem;
        ontology: KnowledgeOntologyResponse;
      }>("/api/ontology/evolve", { method: "POST" });
      setData(res.ontology);
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
    } finally {
      setEvolving(false);
    }
  }, [evolving]);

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
    selectedRelations.length +
    (demystifyMode ? 1 : 0);

  const resetAllFilters = () => {
    setKeyword("");
    setSelectedLanes([]);
    setSelectedEras([]);
    setRoleFilter("all");
    setSelectedRelations([]);
    setSubgraphMode("strict");
    setDemystifyMode(false);
  };

  // Dynamically prune & re-construct the rendered Ontology Graph
  const { renderedEras, renderedNodes, renderedEdges } = useMemo(() => {
    if (!data) {
      return { renderedEras: [], renderedNodes: [], renderedEdges: [] };
    }
    const q = keyword.trim().toLowerCase();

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

    let rEdges = allowedEdges.filter(
      (e) => finalIds.has(e.from_id) && finalIds.has(e.to_id)
    );
    if (
      selectedRelations.length > 0 &&
      selectedLanes.length === 0 &&
      selectedEras.length === 0 &&
      !q &&
      roleFilter === "all"
    ) {
      const incident = new Set<string>();
      rEdges.forEach((e) => {
        incident.add(e.from_id);
        incident.add(e.to_id);
      });
      finalIds.clear();
      incident.forEach((id) => finalIds.add(id));
      rEdges = allowedEdges.filter(
        (e) => finalIds.has(e.from_id) && finalIds.has(e.to_id)
      );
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

  // Dynamic Facet Counts & Dropdown Option Lists built directly from API data
  const facetCounts = useMemo(() => {
    const lanes: Record<string, number> = {};
    const eras: Record<number, number> = {};
    const relations: Record<string, number> = {};
    let primitives = 0;
    let modern = 0;
    let withPapers = 0;

    (data?.nodes || []).forEach((n) => {
      lanes[n.lane] = (lanes[n.lane] || 0) + 1;
      eras[n.era_index] = (eras[n.era_index] || 0) + 1;
      if (n.is_modern_synthesis) modern += 1;
      else primitives += 1;
      if (n.linked_papers.length > 0) withPapers += 1;
    });
    (data?.edges || []).forEach((e) => {
      relations[e.relation] = (relations[e.relation] || 0) + 1;
    });
    return { lanes, eras, relations, primitives, modern, withPapers };
  }, [data]);

  const spotlightOptions = useMemo<DynamicFilterOption<string>[]>(() => {
    const items = data?.spotlights && data.spotlights.length > 0
      ? data.spotlights
      : (data?.nodes || [])
          .filter((n) => n.is_modern_synthesis)
          .map((n) => ({
            id: n.id,
            zh: n.short_zh,
            en: n.short_en,
            lane: n.lane,
            linked_count: n.linked_papers.length,
            source_mode: n.source_mode,
          }));

    return [
      {
        value: "",
        label: l("选择热词直达经典源头…", "Jump to frontier buzzword…"),
      },
      ...items.map((sp) => {
        const ln = data?.lanes.find((x) => x.id === sp.lane);
        return {
          value: sp.id,
          label: locale === "zh" ? sp.zh : sp.en,
          count: sp.linked_count,
          dotColor: ln ? themeHex(ln.hex, isDark) : undefined,
          badge: sp.source_mode === "ai_evolved" ? "AI" : undefined,
        };
      }),
    ];
  }, [data, locale, isDark, l]);

  const laneOptions = useMemo<DynamicFilterOption<string>[]>(
    () =>
      (data?.lanes || []).map((ln) => ({
        value: ln.id,
        label: locale === "zh" ? ln.name_zh : ln.name_en,
        count: facetCounts.lanes[ln.id] || 0,
        dotColor: themeHex(ln.hex, isDark),
      })),
    [data?.lanes, locale, facetCounts.lanes, isDark]
  );

  const eraOptions = useMemo<DynamicFilterOption<number>[]>(
    () =>
      (data?.eras || []).map((er) => ({
        value: er.index,
        label: locale === "zh" ? er.short_zh : er.short_en,
        sublabel: locale === "zh" ? er.subtitle_zh : er.subtitle_en,
        count: facetCounts.eras[er.index] || 0,
      })),
    [data?.eras, locale, facetCounts.eras]
  );

  const roleOptions = useMemo<DynamicFilterOption<RoleFilter>[]>(
    () => [
      {
        value: "all",
        label: l("全部工具与概念", "All Concepts"),
        count: data?.nodes.length || 0,
      },
      {
        value: "primitives",
        label: l("经典基础原语", "Foundational Primitives"),
        count: facetCounts.primitives,
      },
      {
        value: "modern_synthesis",
        label: l("2025+ 多脉合流新概念", "2025+ Modern Syntheses"),
        count: facetCounts.modern,
      },
      {
        value: "with_papers",
        label: l("含工作台代表论文", "Linked to Workbench Papers"),
        count: facetCounts.withPapers,
      },
    ],
    [data?.nodes.length, facetCounts, l]
  );

  const relationOptions = useMemo<DynamicFilterOption<OntologyEdge["relation"]>[]>(
    () =>
      (["generalizes", "recombines", "fixes_bottleneck", "dual_of"] as const).map(
        (rel) => {
          const meta = ONTOLOGY_RELATION_META[rel];
          return {
            value: rel,
            label: locale === "zh" ? meta.zh : meta.en,
            count: facetCounts.relations[rel] || 0,
            dotColor: themeHex(meta.color, isDark),
          };
        }
      ),
    [locale, facetCounts.relations, isDark]
  );

  const subgraphModeOptions = useMemo<DynamicFilterOption<SubgraphContextMode>[]>(
    () => [
      {
        value: "strict",
        label: l("严格仅重绘筛选节点", "Strict Filtered Subgraph"),
      },
      {
        value: "with_roots",
        label: l("自动连带上游经典源头", "Include Classical Roots"),
      },
      {
        value: "causal_cone",
        label: l("连带完整上下游演化锥", "Full Causal Cone"),
      },
    ],
    [l]
  );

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
  const pendingChanges = data?.evolution?.pending_ai_reviewed_changes || 0;
  const latestLog = data?.evolution?.latest_log || null;

  const wrapperClass = isMaximized
    ? "fixed inset-0 z-40 flex h-screen w-screen overflow-hidden bg-[var(--bg-canvas)]"
    : "flex h-full w-full overflow-hidden";

  return (
    <div className={wrapperClass}>
      {/* 100vh Left Collapsible Ontology Filter Rail & Dynamic Dropdowns */}
      {!isMaximized && (
        <CollapsibleFilterSidebar
          open={filterOpen}
          onToggle={() => setFilterOpen((v) => !v)}
          onReset={resetAllFilters}
          activeFilterCount={activeFilterCount}
          title={l("本体子图筛选", "Ontology Filter")}
          subtitle={l(
            `动态渲染 ${renderedNodes.length} / ${data?.nodes.length || 0} 个概念`,
            `Rendering ${renderedNodes.length} / ${data?.nodes.length || 0} nodes`
          )}
        >
          {/* 1. Keyword & Symbol Search */}
          <FilterSection
            title={l("概念 / 公式检索", "Keyword & Formula")}
            collapsible={false}
          >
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

          {/* 2. Merged Buzzword Demystifier & Spotlight Lens (Moved out of Center Canvas!) */}
          <FilterSection title={l("前沿热词溯源与聚光", "Buzzword Demystifier")}>
            <DynamicSelectDropdown
              value={
                focusId && spotlightOptions.some((o) => o.value === focusId)
                  ? focusId
                  : ""
              }
              options={spotlightOptions}
              accentIcon="sparkles"
              searchable
              onChange={(val) => {
                if (!val) return;
                resetAllFilters();
                setFocusId(val);
                setInspectorOpen(true);
              }}
            />

            <button
              type="button"
              onClick={() => setDemystifyMode((v) => !v)}
              className={`mt-1 flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11.5px] transition-colors ${
                demystifyMode
                  ? "border-[var(--accent-terracotta)] bg-[var(--accent-terracotta-soft)] font-medium text-[var(--accent-terracotta)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="h-3 w-3 text-[var(--accent-terracotta)]" />
                <span>{l("聚光 2025+ 多脉合流节点", "Spotlight 2025+ Syntheses")}</span>
              </span>
              <span className="font-mono text-[10px]">{demystifyMode ? "ON" : "OFF"}</span>
            </button>
          </FilterSection>

          {/* 3. Dynamic Categorical Filter Dropdowns */}
          <FilterSection title={l("多维分类筛选", "Categorical Facets")}>
            <div className="space-y-2.5">
              <DynamicSelectDropdown
                label={l("子图重绘模式", "Subgraph Re-Layout")}
                value={subgraphMode}
                options={subgraphModeOptions}
                onChange={setSubgraphMode}
              />

              <DynamicMultiSelectDropdown
                label={l("工具家族泳道", "Tool Families")}
                selected={selectedLanes}
                options={laneOptions}
                onToggleValue={toggleLaneSelect}
                onSetValues={setSelectedLanes}
                placeholder={l(
                  `全部家族 (${laneOptions.length})`,
                  `All Families (${laneOptions.length})`
                )}
              />

              <DynamicMultiSelectDropdown
                label={l("演进历史时期", "Evolutionary Eras")}
                selected={selectedEras}
                options={eraOptions}
                onToggleValue={toggleEraSelect}
                onSetValues={setSelectedEras}
                placeholder={l(
                  `全部时期 (${eraOptions.length})`,
                  `All Eras (${eraOptions.length})`
                )}
              />

              <DynamicSelectDropdown
                label={l("概念层级属性", "Concept Layer")}
                value={roleFilter}
                options={roleOptions}
                onChange={setRoleFilter}
              />

              <DynamicMultiSelectDropdown
                label={l("演化算子关系", "Relation Operators")}
                selected={selectedRelations}
                options={relationOptions}
                onToggleValue={toggleRelationSelect}
                onSetValues={setSelectedRelations}
                placeholder={l("全部演化算子 (4)", "All Operators (4)")}
              />
            </div>
          </FilterSection>

          {/* 4. Weekly AI Graph Evolution & Synthesis Status */}
          <FilterSection
            title={l("周度演化归纳引擎", "Weekly AI Graph Evolution")}
            defaultOpen={true}
          >
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 space-y-2">
              {latestLog ? (
                <p className="text-[11px] leading-relaxed text-[var(--ink-secondary)] line-clamp-3">
                  <strong className="font-mono text-[10px] text-[var(--accent-terracotta)] mr-1">
                    [{latestLog.week_key}]
                  </strong>
                  {locale === "zh" ? latestLog.summary_zh : latestLog.summary_en}
                </p>
              ) : (
                <p className="text-[11px] leading-relaxed text-[var(--ink-muted)]">
                  {l(
                    "根据每周新增文献与 AI 深度精读，动态挂载代表文献并归纳涌现的新工具合流节点。",
                    "Periodically reviews AI monographs and weekly shifts to evolve ontology links and syntheses."
                  )}
                </p>
              )}

              <button
                type="button"
                disabled={evolving}
                onClick={handleEvolveOntology}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--ink-primary)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--bg-canvas)] hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${evolving ? "animate-spin" : ""}`} />
                <span>
                  {evolving
                    ? l("AI 正在审阅归纳…", "Evolving Graph…")
                    : pendingChanges > 0
                    ? l(
                        `AI 审阅归纳 (${pendingChanges} 篇新精读)`,
                        `AI Evolve (${pendingChanges} new)`
                      )
                    : l("AI 审阅周度图谱演化", "Review & Evolve Graph")}
                </span>
              </button>
            </div>
          </FilterSection>
        </CollapsibleFilterSidebar>
      )}

      {/* Center Main Ontology Stage (Clean, Unobstructed Visual Canvas!) */}
      <div className="flex-1 min-w-0 h-full overflow-y-auto flex flex-col px-4 sm:px-5 py-3.5 space-y-2.5 animate-workbench-in">
        {!isMaximized && (
          <header className="flex flex-col gap-2 border-b border-[var(--border-hairline)] pb-2.5 sm:flex-row sm:items-center sm:justify-between shrink-0">
            <div className="min-w-0">
              <h1 className="font-serif-editorial text-xl sm:text-[22px] font-semibold text-[var(--ink-primary)] truncate">
                {l(
                  "AI 方法论与工具知识本体",
                  "AI Researcher Tooling & Concept Ontology"
                )}
              </h1>
              <p className="text-[12px] text-[var(--ink-secondary)] truncate">
                {l(
                  "从经典损失函数与深度学习原语，到 Transformer 扩展工具与周度前沿概念动态合流",
                  "Dynamic knowledge graph evolving from classical losses & primitives to modern syntheses"
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <FilterSidebarToggleButton
                mobileOnly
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
          </header>
        )}

        {/* Main Ontology Body */}
        {loading || !data ? (
          <div className="flex flex-1 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--ink-secondary)]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            {l("正在动态组装 AI 方法论本体图谱...", "Assembling dynamic AI Knowledge Ontology...")}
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
                          <InlineMathText
                            text={locale === "zh" ? n.subtitle_zh : n.subtitle_en}
                          />
                        </div>
                      </td>
                      <td className="py-3 px-3 align-top text-[12px] leading-relaxed text-[var(--ink-body)] max-w-md">
                        <InlineMathText
                          text={locale === "zh" ? n.demystified_zh : n.demystified_en}
                        />
                      </td>
                      <td className="py-3 pl-3 pr-4 align-top text-[12px] leading-relaxed text-[var(--ink-secondary)] max-w-sm">
                        <InlineMathText
                          text={
                            locale === "zh" ? n.why_important_zh : n.why_important_en
                          }
                        />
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
