"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Background,
  Controls,
  Edge,
  MarkerType,
  MiniMap,
  Node,
  Position,
  ReactFlow,
} from "@xyflow/react";
import dagre from "@dagrejs/dagre";
import { ArrowUpRight, GitFork, Loader2, Shuffle, Star, X } from "lucide-react";
import { apiFetch, ArtifactItem, LineageEdgeItem } from "@/lib/api";
import { getPillarMeta, PILLARS } from "@/lib/pillars";

interface LineageResponse {
  nodes: ArtifactItem[];
  edges: LineageEdgeItem[];
}

function layoutGraph(artifacts: ArtifactItem[], rawEdges: LineageEdgeItem[]): {
  nodes: Node[];
  edges: Edge[];
} {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: "LR", nodesep: 42, ranksep: 110 });

  artifacts.forEach((a) => {
    const w = a.is_seed_lineage ? 236 : 210;
    const h = 76;
    g.setNode(a.canonical_key, { width: w, height: h });
  });

  rawEdges.forEach((e) => {
    if (g.hasNode(e.from_key) && g.hasNode(e.to_key)) {
      g.setEdge(e.from_key, e.to_key);
    }
  });

  dagre.layout(g);

  const nodes: Node[] = artifacts.map((a) => {
    const pos = g.node(a.canonical_key) || { x: 0, y: 0, width: 220, height: 76 };
    const pm = getPillarMeta(a.primary_pillar);
    const shortTitle = a.title.length > 46 ? `${a.title.slice(0, 44)}…` : a.title;

    return {
      id: a.canonical_key,
      position: { x: pos.x - pos.width / 2, y: pos.y - pos.height / 2 },
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: {
        artifact: a,
        label: (
          <div className="text-left">
            <div className="flex items-center justify-between gap-1 text-[10px] font-mono">
              <span style={{ color: pm.hex }} className="font-semibold">
                {pm.short}
              </span>
              <span className="text-stone-400">
                {a.is_seed_lineage ? "★ SEED" : `${a.total_score.toFixed(0)}pt`}
              </span>
            </div>
            <div className="mt-1 text-[11.5px] font-semibold leading-snug text-stone-900">
              {shortTitle}
            </div>
          </div>
        ),
      },
      style: {
        width: pos.width,
        background: "#ffffff",
        border: a.is_seed_lineage ? `2px solid ${pm.hex}` : `1px solid #d6d3d1`,
        borderRadius: 10,
        padding: "8px 10px",
        boxShadow: a.is_seed_lineage
          ? "0 2px 8px rgba(0,0,0,0.06)"
          : "0 1px 2px rgba(0,0,0,0.03)",
        cursor: "pointer",
      },
    };
  });

  const edges: Edge[] = rawEdges.map((e) => {
    let stroke = "#57534e";
    let strokeDasharray: string | undefined;
    let strokeWidth = 1.6;

    if (e.relation_type === "unifies") {
      stroke = "#4F46E5";
      strokeWidth = 2.6;
    } else if (e.relation_type === "transfers_to") {
      stroke = "#7C3AED";
      strokeDasharray = "6 4";
      strokeWidth = 1.8;
    } else if (e.relation_type === "challenges") {
      stroke = "#E11D48";
      strokeDasharray = "4 3";
      strokeWidth = 2.0;
    }

    return {
      id: `${e.id}-${e.from_key}-${e.to_key}`,
      source: e.from_key,
      target: e.to_key,
      label: e.relation_type,
      animated: e.relation_type === "transfers_to",
      labelStyle: { fontSize: 10, fontFamily: "JetBrains Mono, monospace", fill: stroke },
      labelBgStyle: { fill: "#fafaf9", fillOpacity: 0.9 },
      style: { stroke, strokeWidth, strokeDasharray },
      markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 16, height: 16 },
    };
  });

  return { nodes, edges };
}

export default function LineagePage() {
  const [pillar, setPillar] = useState("all");
  const [crossOnly, setCrossOnly] = useState(false);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [rawEdges, setRawEdges] = useState<LineageEdgeItem[]>([]);
  const [selected, setSelected] = useState<ArtifactItem | null>(null);
  const [loading, setLoading] = useState(true);

  const loadGraph = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (pillar !== "all") qs.set("pillar", pillar);
      if (crossOnly) qs.set("cross_pillar_only", "true");
      const res = await apiFetch<LineageResponse>(`/api/lineage?${qs.toString()}`);
      const laid = layoutGraph(res.nodes, res.edges);
      setNodes(laid.nodes);
      setEdges(laid.edges);
      setRawEdges(res.edges);
    } finally {
      setLoading(false);
    }
  }, [pillar, crossOnly]);

  useEffect(() => {
    loadGraph();
  }, [loadGraph]);

  const relatedEdges = selected
    ? rawEdges.filter(
        (e) => e.from_key === selected.canonical_key || e.to_key === selected.canonical_key
      )
    : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900 flex items-center gap-2">
            <GitFork className="h-5 w-5 text-indigo-600" />
            交互式 ASI 技术演进谱系图
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            基于 dagre 分层布局展示 24+ 篇奠基基线与每日深潜论文的有向演化关系，点击任意节点滑出第一性原理速览。
          </p>
        </div>

        {/* Edge Legend */}
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-stone-500">
          <span className="inline-flex items-center gap-1">
            <span className="h-0.5 w-4 bg-stone-600 inline-block" /> extends
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-1 w-4 bg-indigo-600 inline-block" /> unifies
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-0.5 w-4 border-t-2 border-dashed border-violet-600 inline-block" />{" "}
            transfers_to
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-0.5 w-4 border-t-2 border-dashed border-rose-600 inline-block" />{" "}
            challenges
          </span>
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPillar("all")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              pillar === "all"
                ? "bg-stone-900 text-white"
                : "bg-stone-100 text-stone-600 hover:bg-stone-200"
            }`}
          >
            All Pillars
          </button>
          {PILLARS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPillar(p.id)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                pillar === p.id
                  ? `${p.badgeBg} ${p.badgeText}`
                  : "border-stone-200 bg-white text-stone-600 hover:bg-stone-50"
              }`}
            >
              <span className={`h-2 w-2 rounded-full ${p.dotBg}`} />
              {p.short} {p.nameZh}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setCrossOnly((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
            crossOnly
              ? "border-violet-300 bg-violet-50 text-violet-800"
              : "border-stone-200 text-stone-600 hover:bg-stone-50"
          }`}
        >
          <Shuffle className="h-3.5 w-3.5" />
          仅看跨支柱桥接边
        </button>
      </div>

      {/* Graph Canvas + Slide-out Inspector */}
      <div className="relative h-[68vh] min-h-[520px] overflow-hidden rounded-xl border border-stone-200 bg-[#fafaf9]">
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-stone-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在计算谱系拓扑布局...
          </div>
        ) : (
          <ReactFlow
            nodes={nodes}
            edges={edges}
            fitView
            onNodeClick={(_evt, node) => {
              const art = (node.data as { artifact?: ArtifactItem })?.artifact;
              if (art) setSelected(art);
            }}
          >
            <Background color="#e7e5e4" gap={20} />
            <Controls />
            <MiniMap
              nodeColor={(n) => {
                const art = (n.data as { artifact?: ArtifactItem })?.artifact;
                return art ? getPillarMeta(art.primary_pillar).hex : "#78716c";
              }}
              maskColor="rgba(250,250,249,0.7)"
            />
          </ReactFlow>
        )}

        {/* Inspector Drawer */}
        {selected && (
          <aside className="absolute right-3 top-3 bottom-3 z-20 w-80 sm:w-96 overflow-y-auto rounded-xl border border-stone-200 bg-white/95 backdrop-blur-md p-5 shadow-lg space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(() => {
                  const pm = getPillarMeta(selected.primary_pillar);
                  return (
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${pm.badgeBg} ${pm.badgeText}`}
                    >
                      {pm.short} · {pm.nameZh}
                    </span>
                  );
                })()}
                {selected.is_seed_lineage && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-mono text-amber-800">
                    <Star className="h-3 w-3 fill-amber-500 text-amber-600" />
                    SEED
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <h2 className="text-sm font-semibold leading-snug text-stone-900">
                {selected.title}
              </h2>
              <p className="mt-1 font-mono text-[11px] text-stone-400">
                {selected.canonical_key} · Score {selected.total_score.toFixed(1)}
              </p>
            </div>

            <p className="text-xs leading-relaxed text-stone-700">
              {selected.tldr_zh || selected.summary_text}
            </p>

            {relatedEdges.length > 0 && (
              <div className="space-y-2 border-t border-stone-100 pt-3">
                <h3 className="text-[11px] font-mono uppercase tracking-wider text-stone-400">
                  演进边明细 ({relatedEdges.length})
                </h3>
                {relatedEdges.map((e) => (
                  <div
                    key={e.id}
                    className="rounded-lg border border-stone-100 bg-stone-50 p-2.5 text-[11.5px] space-y-1"
                  >
                    <div className="font-mono text-[10px] text-indigo-700">
                      {e.from_key} —[{e.relation_type}]→ {e.to_key}
                    </div>
                    <p className="text-stone-600 leading-relaxed">{e.delta_summary}</p>
                  </div>
                ))}
              </div>
            )}

            <Link
              href={`/artifact/${encodeURIComponent(selected.canonical_key)}`}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-stone-900 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-600 transition-colors"
            >
              打开源码级深潜阅读器
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </aside>
        )}
      </div>
    </div>
  );
}
