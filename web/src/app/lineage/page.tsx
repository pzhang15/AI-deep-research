"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Background,
  Controls,
  Edge,
  MarkerType,
  Node,
  Position,
  ReactFlow,
} from "@xyflow/react";
import dagre from "@dagrejs/dagre";
import { ArrowUpRight, Loader2, X } from "lucide-react";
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
  g.setGraph({ rankdir: "LR", nodesep: 38, ranksep: 115 });

  artifacts.forEach((a) => {
    g.setNode(a.canonical_key, { width: 224, height: 74 });
  });

  rawEdges.forEach((e) => {
    if (g.hasNode(e.from_key) && g.hasNode(e.to_key)) {
      g.setEdge(e.from_key, e.to_key);
    }
  });

  dagre.layout(g);

  const nodes: Node[] = artifacts.map((a) => {
    const pos = g.node(a.canonical_key) || { x: 0, y: 0, width: 224, height: 74 };
    const pm = getPillarMeta(a.primary_pillar);
    const shortTitle = a.title.length > 44 ? `${a.title.slice(0, 42)}…` : a.title;

    return {
      id: a.canonical_key,
      position: { x: pos.x - pos.width / 2, y: pos.y - pos.height / 2 },
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: {
        artifact: a,
        label: (
          <div className="text-left">
            <div className="flex items-center justify-between text-[10px] font-mono text-[#7A7870]">
              <span>{pm.short}</span>
              <span className={a.total_score >= 90 ? "text-[#C96442]" : ""}>
                {a.total_score.toFixed(1)}
              </span>
            </div>
            <div className="mt-1 font-serif-editorial text-[12.5px] font-medium leading-snug text-[#141413]">
              {shortTitle}
            </div>
          </div>
        ),
      },
      style: {
        width: pos.width,
        background: "#FFFFFF",
        border: a.is_seed_lineage ? "1.5px solid #141413" : "1px solid #DCD8CC",
        borderRadius: 8,
        padding: "8px 11px",
        boxShadow: "0 1px 2px rgba(20,20,19,0.04)",
        cursor: "pointer",
      },
    };
  });

  const edges: Edge[] = rawEdges.map((e) => {
    const isCross = e.relation_type === "transfers_to";
    const isChallenge = e.relation_type === "challenges";
    const stroke = isCross ? "#C96442" : isChallenge ? "#9E472A" : "#8A8880";
    const strokeDasharray = isCross || isChallenge ? "5 4" : undefined;

    return {
      id: `${e.id}-${e.from_key}-${e.to_key}`,
      source: e.from_key,
      target: e.to_key,
      label: e.relation_type,
      labelStyle: { fontSize: 10, fontFamily: "JetBrains Mono, monospace", fill: "#6E6C66" },
      labelBgStyle: { fill: "#FAF9F5", fillOpacity: 0.92 },
      style: { stroke, strokeWidth: isCross ? 1.8 : 1.3, strokeDasharray },
      markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 14, height: 14 },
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
    <div className="mx-auto max-w-6xl px-6 py-7 space-y-6">
      <header className="space-y-2 border-b border-[#E8E5DC] pb-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
          <h1 className="font-serif-editorial text-2xl sm:text-[28px] font-semibold text-[#141413]">
            技术演进谱系
          </h1>
          <span className="font-mono text-xs text-[#8A8880]">
            深色边框为奠基论文 · 陶土虚线为跨支柱迁移
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => setPillar("all")}
              className={
                pillar === "all"
                  ? "font-medium text-[#141413] underline decoration-[#C96442] decoration-2 underline-offset-8"
                  : "text-[#7A7870] hover:text-[#141413]"
              }
            >
              全部
            </button>
            {PILLARS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPillar(p.id)}
                className={
                  pillar === p.id
                    ? "font-medium text-[#141413] underline decoration-[#C96442] decoration-2 underline-offset-8"
                    : "text-[#7A7870] hover:text-[#141413]"
                }
              >
                {p.short} {p.nameZh}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setCrossOnly((v) => !v)}
            className={`rounded-md border px-2.5 py-1 transition-colors ${
              crossOnly
                ? "border-[#C96442] bg-[#F7ECE7] font-medium text-[#9E472A]"
                : "border-[#DCD8CC] bg-white text-[#575652]"
            }`}
          >
            仅看跨支柱桥接
          </button>
        </div>
      </header>

      <div className="relative h-[66vh] min-h-[500px] overflow-hidden rounded-xl border border-[#E5E2D9] bg-[#F3F1EA]/60">
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-[#7A7870]">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在生成谱系图...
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
            <Background color="#DDD9CE" gap={24} />
            <Controls />
          </ReactFlow>
        )}

        {selected && (
          <aside className="absolute right-3 top-3 bottom-3 z-20 w-80 sm:w-96 overflow-y-auto rounded-xl border border-[#E2DFD5] bg-[#FAF9F5]/96 backdrop-blur-md p-5 shadow-md space-y-4">
            <div className="flex items-start justify-between gap-2">
              <span className="font-mono text-xs text-[#C96442]">
                SNR {selected.total_score.toFixed(1)} · {selected.canonical_key}
              </span>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="text-[#8A8880] hover:text-[#141413]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <h2 className="font-serif-editorial text-base font-semibold leading-snug text-[#141413]">
              {selected.title}
            </h2>

            <p className="text-xs leading-relaxed text-[#4A4945]">
              {selected.tldr_zh || selected.summary_text}
            </p>

            {relatedEdges.length > 0 && (
              <div className="space-y-2 border-t border-[#E8E5DC] pt-3">
                <div className="font-mono text-[10px] uppercase tracking-wider text-[#8A8880]">
                  演化增量 ({relatedEdges.length})
                </div>
                {relatedEdges.map((e) => (
                  <div key={e.id} className="rounded-lg bg-white border border-[#E8E5DC] p-2.5 text-xs space-y-1">
                    <div className="font-mono text-[10px] text-[#7A7870]">
                      {e.from_key} → {e.to_key} ({e.relation_type})
                    </div>
                    <p className="text-[#3D3C38] leading-relaxed">{e.delta_summary}</p>
                  </div>
                ))}
              </div>
            )}

            <Link
              href={`/artifact/${encodeURIComponent(selected.canonical_key)}`}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#141413] px-3 py-2 text-xs font-medium text-[#FAF9F5] hover:bg-[#C96442] transition-colors"
            >
              阅读三阶拆解
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </aside>
        )}
      </div>
    </div>
  );
}
