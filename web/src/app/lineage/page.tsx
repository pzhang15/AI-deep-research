"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { apiFetch, ArtifactItem, LineageAtlasResponse, LineageEdgeItem } from "@/lib/api";
import { PILLARS } from "@/lib/pillars";
import { MetroLineageCanvas } from "@/components/MetroLineageCanvas";
import { EvolutionSpine, SpineStep } from "@/components/EvolutionSpine";

function LineageAtlasInner() {
  const searchParams = useSearchParams();
  const initialFocus = searchParams.get("focus");

  const [streamFilter, setStreamFilter] = useState<string>("all");
  const [relationLens, setRelationLens] = useState<"all" | "bridges" | "challenges">("all");
  const [atlas, setAtlas] = useState<LineageAtlasResponse | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(initialFocus || "arxiv:2501.00663");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (initialFocus) {
      setFocusKey(initialFocus);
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

  // Client-side instant BFS ancestry & descendant computation for zero-latency node clicking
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

    const qUp = [focusKey];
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

    const qDn = [focusKey];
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

    const relevant = new Set<string>([...ancestors, focusKey, ...descendants]);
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
  }, [atlas, focusKey, nodeMap]);

  const focusNode = focusKey ? nodeMap.get(focusKey) || null : null;

  return (
    <div className="mx-auto max-w-[1440px] px-5 sm:px-8 py-6 sm:py-8 space-y-6">
      {/* Editorial Header & Stream Controls */}
      <header className="space-y-4 border-b border-[#E6E2D6] pb-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
          <div>
            <h1 className="font-serif-editorial text-2xl sm:text-[27px] font-semibold text-[#161614]">
              技术思想演化族谱 · Lineage Atlas
            </h1>
            <p className="mt-1 text-[13.5px] text-[#5A5852]">
              横轴按真实发表时期校准因果流向，纵轴按研究脉络划分平行泳道；点击任一站点拉直其前驱源头与每次机制跃迁（Δ）。
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
          {/* Stream Filter */}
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
              全部脉络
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
                <span>{p.short}</span>
              </button>
            ))}
          </div>

          {/* Edge Semantics Lens */}
          <div className="inline-flex rounded-lg bg-[#EFECE3] p-0.5">
            {(
              [
                { id: "all", label: "完整谱系" },
                { id: "bridges", label: "仅看跨脉嫁接" },
                { id: "challenges", label: "仅看范式争鸣" },
              ] as const
            ).map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => setRelationLens(l.id)}
                className={`rounded-md px-2.5 py-1 transition-colors ${
                  relationLens === l.id
                    ? "bg-white font-medium text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.04)]"
                    : "text-[#6B6961] hover:text-[#161614]"
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Main Split: Chronological Metro Map (Left 8 cols) + Evolution Spine (Right 4 cols) */}
      {loading || !atlas ? (
        <div className="card-elevated rounded-2xl py-24 flex items-center justify-center gap-2 text-sm text-[#7D7A71]">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在铺展时间×泳道演化族谱...
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
          <div className="xl:col-span-8">
            <MetroLineageCanvas
              eras={atlas.eras}
              nodes={atlas.nodes}
              edges={atlas.edges}
              focusKey={focusKey}
              relevantKeys={spotlight.relevantKeys}
              activeEdgeIds={spotlight.activeEdgeIds}
              onSelectNode={setFocusKey}
            />
          </div>

          <div className="xl:col-span-4">
            <EvolutionSpine
              focusNode={focusNode}
              spine={spotlight.spine}
              nodeMap={nodeMap}
              onSelectFocus={setFocusKey}
            />
          </div>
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
          正在载入演化族谱...
        </div>
      }
    >
      <LineageAtlasInner />
    </Suspense>
  );
}
