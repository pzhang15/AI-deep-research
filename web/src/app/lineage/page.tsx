"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { apiFetch, ArtifactItem, LineageAtlasResponse, LineageEdgeItem } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { PILLARS } from "@/lib/pillars";
import {
  CollapsibleInspector,
  InspectorToggleButton,
} from "@/components/CollapsibleInspector";
import { MetroLineageCanvas } from "@/components/MetroLineageCanvas";
import { EvolutionSpine, SpineStep } from "@/components/EvolutionSpine";

function LineageAtlasInner() {
  const searchParams = useSearchParams();
  const initialFocus = searchParams.get("focus");
  const {
    locale,
    inspectorOpen,
    setInspectorOpen,
    toggleInspector,
    l,
  } = useWorkbench();

  const [streamFilter, setStreamFilter] = useState<string>("all");
  const [relationLens, setRelationLens] = useState<"all" | "bridges" | "challenges">("all");
  const [atlas, setAtlas] = useState<LineageAtlasResponse | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(
    initialFocus || "arxiv:2501.00663"
  );
  const [compareKey, setCompareKey] = useState<string | null>(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (initialFocus) {
      setFocusKey(initialFocus);
      setCompareKey(null);
    }
  }, [initialFocus]);

  const loadAtlas = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (streamFilter !== "all") qs.set("pillar", streamFilter);
      if (relationLens === "bridges") qs.set("cross_pillar_only", "true");
      if (relationLens === "challenges") qs.set("relation_filter", "challenges");
      const res = await apiFetch<LineageAtlasResponse>(`/api/lineage?${qs.toString()}`);
      setAtlas(res);
    } finally {
      setLoading(false);
    }
  }, [streamFilter, relationLens]);

  useEffect(() => {
    loadAtlas();
  }, [loadAtlas]);

  const nodeMap = useMemo(() => {
    const m = new Map<string, ArtifactItem>();
    (atlas?.nodes || []).forEach((n) => m.set(n.canonical_key, n));
    return m;
  }, [atlas]);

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

    const traceSeeds = compareKey && nodeMap.has(compareKey)
      ? [focusKey, compareKey]
      : [focusKey];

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

  // Fullscreen Maximized Container vs Standard Workbench Container
  const outerClass = isMaximized
    ? "fixed inset-0 z-40 flex flex-col bg-[#FAF8F4] px-4 py-3 space-y-3 overflow-hidden"
    : "mx-auto max-w-[1560px] px-5 sm:px-8 py-6 space-y-5";

  return (
    <div className={outerClass}>
      {/* Workbench Header & Filters */}
      <header className="flex flex-col gap-3 border-b border-[#E6E2D6] pb-3.5 lg:flex-row lg:items-center lg:justify-between shrink-0">
        {!isMaximized && (
          <div>
            <h1 className="font-serif-editorial text-2xl sm:text-[26px] font-semibold text-[#161614]">
              {l("交互式技术演化族谱", "Interactive Lineage Canvas")}
            </h1>
            <p className="mt-0.5 text-[13px] text-[#5A5852]">
              {l(
                "按真实发表时期与平行研究泳道构建的可操纵族谱画布，支持全屏最大化、时间轴回放与双篇机制对比",
                "Manipulable chronological swimlane graph with fullscreen maximize, timeline playback, and pairwise mechanism diff"
              )}
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs w-full lg:w-auto">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setStreamFilter("all")}
              className={`rounded-md px-2.5 py-1 transition-colors ${
                streamFilter === "all"
                  ? "bg-[#161614] font-medium text-[#FAF8F4]"
                  : "text-[#6B6961] hover:bg-[#EFECE3] hover:text-[#161614]"
              }`}
            >
              {l("全部脉络", "All Streams")}
            </button>
            {PILLARS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setStreamFilter(p.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                  streamFilter === p.id
                    ? "bg-[#161614] font-medium text-[#FAF8F4]"
                    : "text-[#6B6961] hover:bg-[#EFECE3] hover:text-[#161614]"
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

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg bg-[#EFECE3] p-0.5">
              {(
                [
                  { id: "all", label: l("完整谱系", "All Edges") },
                  { id: "bridges", label: l("跨脉嫁接", "Cross-Bridges") },
                  { id: "challenges", label: l("范式争鸣", "Challenges") },
                ] as const
              ).map((lensItem) => (
                <button
                  key={lensItem.id}
                  type="button"
                  onClick={() => setRelationLens(lensItem.id)}
                  className={`rounded-md px-2.5 py-1 transition-colors ${
                    relationLens === lensItem.id
                      ? "bg-white font-medium text-[#161614] shadow-2xs"
                      : "text-[#6B6961] hover:text-[#161614]"
                  }`}
                >
                  {lensItem.label}
                </button>
              ))}
            </div>

            <InspectorToggleButton
              open={inspectorOpen}
              onToggle={toggleInspector}
            />
          </div>
        </div>
      </header>

      {/* Main Split: Elastic Full-Width Lineage Canvas + Collapsible Right Evolution Spine */}
      {loading || !atlas ? (
        <div className="card-elevated rounded-2xl py-24 flex items-center justify-center gap-2 text-sm text-[#7D7A71]">
          <Loader2 className="h-4 w-4 animate-spin" />
          {l("正在铺展演化族谱画布...", "Rendering lineage canvas...")}
        </div>
      ) : (
        <div className="flex flex-1 min-h-0 flex-col lg:flex-row gap-5 items-start">
          <div className="flex-1 min-w-0 w-full">
            <MetroLineageCanvas
              eras={atlas.eras}
              nodes={atlas.nodes}
              edges={atlas.edges}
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
          </div>

          <CollapsibleInspector
            open={inspectorOpen}
            onToggle={toggleInspector}
            title={
              compareNode
                ? l("双篇机制对比", "Pairwise Diff")
                : l("演化脊柱检视栏", "Evolution Spine")
            }
          >
            <EvolutionSpine
              focusNode={focusNode}
              compareNode={compareNode}
              spine={spotlight.spine}
              nodeMap={nodeMap}
              onSelectFocus={(ck) => {
                setCompareKey(null);
                setFocusKey(ck);
              }}
              onClearCompare={() => setCompareKey(null)}
            />
          </CollapsibleInspector>
        </div>
      )}
    </div>
  );
}

export default function LineageAtlasPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-6xl px-6 py-20 flex items-center gap-2 text-sm text-[#7D7A71]">
          <Loader2 className="h-4 w-4 animate-spin" />
        </div>
      }
    >
      <LineageAtlasInner />
    </Suspense>
  );
}
