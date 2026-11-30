"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { LayoutGrid, Loader2, Network, Sparkles } from "lucide-react";
import {
  apiFetch,
  KnowledgeOntologyResponse,
  OntologyEdge,
  OntologyNode,
} from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import {
  CollapsibleInspector,
  InspectorToggleButton,
} from "@/components/CollapsibleInspector";
import { OntologyAtlasCanvas } from "@/components/OntologyAtlasCanvas";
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

function OntologyPageInner() {
  const searchParams = useSearchParams();
  const initialFocus = searchParams.get("focus");
  const { locale, inspectorOpen, setInspectorOpen, toggleInspector, l } = useWorkbench();

  const [data, setData] = useState<KnowledgeOntologyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [laneFilter, setLaneFilter] = useState<string>("all");
  const [relationFilter, setRelationFilter] = useState<"all" | "recombines" | "fixes_bottleneck">("all");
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

  const filteredNodes = useMemo(() => {
    if (!data) return [];
    if (laneFilter === "all") return data.nodes;
    // Keep selected lane + direct neighbors of selected lane so cross-lane bridges stay visible
    const inLane = new Set(data.nodes.filter((n) => n.lane === laneFilter).map((n) => n.id));
    const bridged = new Set<string>(inLane);
    data.edges.forEach((e) => {
      if (inLane.has(e.from_id)) bridged.add(e.to_id);
      if (inLane.has(e.to_id)) bridged.add(e.from_id);
    });
    return data.nodes.filter((n) => bridged.has(n.id));
  }, [data, laneFilter]);

  const filteredNodeSet = useMemo(
    () => new Set(filteredNodes.map((n) => n.id)),
    [filteredNodes]
  );

  const filteredEdges = useMemo(() => {
    if (!data) return [];
    return data.edges.filter((e) => {
      if (!filteredNodeSet.has(e.from_id) || !filteredNodeSet.has(e.to_id)) return false;
      if (relationFilter !== "all" && e.relation !== relationFilter) return false;
      return true;
    });
  }, [data, filteredNodeSet, relationFilter]);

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
      setFocusId((prev) => (id === null ? null : prev === id ? id : id));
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
      {/* Left / Center Main Ontology Stage */}
      <div className="flex-1 min-w-0 h-full overflow-y-auto flex flex-col px-4 sm:px-6 py-4 space-y-3.5 animate-workbench-in">
        {!isMaximized && (
          <header className="space-y-3 border-b border-[var(--border-hairline)] pb-3 shrink-0">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <h1 className="font-serif-editorial text-2xl sm:text-[25px] font-semibold text-[var(--ink-primary)]">
                  {l(
                    "AI 方法论与工具知识本体",
                    "AI Researcher Tooling & Concept Ontology"
                  )}
                </h1>
                <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                  {l(
                    "从经典损失函数与深度学习基础原语，到 Transformer 扩展工具与 2025+ 前沿概念合流——为井喷的新术语梳理第一性原理脉络",
                    "From classical loss functions and deep learning primitives to Transformer scaling tools and 2025+ syntheses—demystifying modern buzzwords via first-principles lineage"
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Canvas vs Matrix Switch */}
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
                    <span>{l("演化本体画布", "Ontology Canvas")}</span>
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
                    <span>{l("全景工具表", "Tooling Matrix")}</span>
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
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-3 py-2 text-xs">
              <span className="inline-flex items-center gap-1 font-medium text-[var(--accent-terracotta)] mr-1">
                <Sparkles className="h-3.5 w-3.5" />
                <span>{l("新概念一键去魅溯源：", "Demystify 2025+ Buzzwords:")}</span>
              </span>
              {BUZZWORD_SPOTLIGHTS.map((item) => {
                const active = focusId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setLaneFilter("all");
                      setRelationFilter("all");
                      setFocusId(item.id);
                      setInspectorOpen(true);
                    }}
                    className={`rounded-md px-2.5 py-1 text-[11.5px] transition-colors ${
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

            {/* Tool Family Filter + Relation Lens */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setLaneFilter("all")}
                  className={`rounded-md px-2.5 py-1 transition-colors ${
                    laneFilter === "all"
                      ? "bg-[var(--ink-primary)] font-medium text-[var(--bg-canvas)]"
                      : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  {l(
                    `全部工具家族 (${data?.nodes.length || 24})`,
                    `All Tool Families (${data?.nodes.length || 24})`
                  )}
                </button>
                {(data?.lanes || []).map((ln) => (
                  <button
                    key={ln.id}
                    type="button"
                    onClick={() => setLaneFilter(ln.id)}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                      laneFilter === ln.id
                        ? "bg-[var(--ink-primary)] font-medium text-[var(--bg-canvas)]"
                        : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: ln.hex }}
                    />
                    <span>{locale === "zh" ? ln.name_zh : ln.name_en}</span>
                  </button>
                ))}
              </div>

              <div className="inline-flex rounded-lg bg-[var(--bg-subtle)] p-0.5">
                {(
                  [
                    { id: "all", label: l("全部关系", "All Relations") },
                    { id: "recombines", label: l("跨脉重组", "Recombinations") },
                    { id: "fixes_bottleneck", label: l("突破瓶颈", "Bottleneck Fixes") },
                  ] as const
                ).map((rf) => (
                  <button
                    key={rf.id}
                    type="button"
                    onClick={() => setRelationFilter(rf.id)}
                    className={`rounded-md px-2.5 py-1 transition-colors ${
                      relationFilter === rf.id
                        ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                        : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    {rf.label}
                  </button>
                ))}
              </div>
            </div>
          </header>
        )}

        {/* Main Ontology Body */}
        {loading || !data ? (
          <div className="flex flex-1 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--ink-secondary)]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            {l("正在构建 AI 方法论本体图谱...", "Assembling AI Knowledge Ontology...")}
          </div>
        ) : viewMode === "canvas" ? (
          <OntologyAtlasCanvas
            eras={data.eras}
            lanes={data.lanes}
            nodes={filteredNodes}
            edges={filteredEdges}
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
          /* Structured Reference Matrix View */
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
                {filteredNodes.map((n) => {
                  const ln = data.lanes.find((x) => x.id === n.lane);
                  const selected = focusId === n.id;
                  return (
                    <tr
                      key={n.id}
                      onClick={() => handleSelectNode(n.id)}
                      className={`cursor-pointer transition-colors ${
                        selected
                          ? "bg-[var(--accent-terracotta-soft)]/55"
                          : "hover:bg-[var(--bg-panel)]/70"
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
                              backgroundColor: `${ln.hex}18`,
                              color: ln.hex,
                            }}
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: ln.hex }}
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
        widthPx={456}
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
