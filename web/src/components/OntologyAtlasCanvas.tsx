"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Scan,
  Search,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { OntologyEdge, OntologyEra, OntologyLane, OntologyNode } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { themeHex } from "@/lib/pillars";

export const ONTOLOGY_RELATION_META: Record<
  OntologyEdge["relation"],
  { zh: string; en: string; color: string; dash?: string }
> = {
  generalizes: {
    zh: "广义化升级",
    en: "Generalizes",
    color: "#3B5B7E",
  },
  recombines: {
    zh: "跨脉重组",
    en: "Recombines",
    color: "#6B5284",
    dash: "6 4",
  },
  fixes_bottleneck: {
    zh: "突破瓶颈",
    en: "Fixes Bottleneck",
    color: "#B85A3A",
  },
  dual_of: {
    zh: "数学对偶",
    en: "Mathematical Dual",
    color: "#366857",
    dash: "3 3",
  },
};

export interface OntologyAtlasCanvasProps {
  eras: OntologyEra[];
  lanes: OntologyLane[];
  nodes: OntologyNode[];
  edges: OntologyEdge[];
  focusId: string | null;
  ancestorIds: Set<string>;
  descendantIds: Set<string>;
  activeEdgeIds: Set<number>;
  demystifyMode: boolean;
  onToggleDemystify: () => void;
  isMaximized: boolean;
  onToggleMaximize: () => void;
  onSelectNode: (id: string | null) => void;
}

export function OntologyAtlasCanvas({
  eras,
  lanes,
  nodes,
  edges,
  focusId,
  ancestorIds,
  descendantIds,
  activeEdgeIds,
  demystifyMode,
  onToggleDemystify,
  isMaximized,
  onToggleMaximize,
  onSelectNode,
}: OntologyAtlasCanvasProps) {
  const { locale, resolvedTheme, l } = useWorkbench();
  const isDark = resolvedTheme === "dark";
  const viewportRef = useRef<HTMLDivElement>(null);

  const [scale, setScale] = useState(0.9);
  const [pan, setPan] = useState({ x: 18, y: 14 });
  const [isPanning, setIsPanning] = useState(false);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
    moved: number;
  } | null>(null);

  const [collapsedLanes, setCollapsedLanes] = useState<Set<string>>(new Set());
  const [maxColIdx, setMaxColIdx] = useState<number>(Math.max(0, eras.length - 1));
  const [playing, setPlaying] = useState(false);
  const [showMinimap, setShowMinimap] = useState(true);
  const [canvasQuery, setCanvasQuery] = useState("");
  const [hoveredEdge, setHoveredEdge] = useState<OntologyEdge | null>(null);
  const [hoveredNode, setHoveredNode] = useState<OntologyNode | null>(null);

  // Dynamically compact & re-render ONLY eras and lanes that survive filtering!
  const activeEras = useMemo(() => {
    if (eras.length === 0) return [];
    const presentEraIndices = new Set(nodes.map((n) => n.era_index));
    const nonEmpty = eras.filter((e) => presentEraIndices.has(e.index));
    return nonEmpty.length > 0 ? nonEmpty : eras;
  }, [eras, nodes]);

  const activeLanes = useMemo(() => {
    const presentLanes = new Set(nodes.map((n) => n.lane));
    const nonEmpty = lanes.filter((ln) => presentLanes.has(ln.id));
    return nonEmpty.length > 0 ? nonEmpty : lanes;
  }, [lanes, nodes]);

  useEffect(() => {
    setMaxColIdx(Math.max(0, activeEras.length - 1));
  }, [activeEras.length]);

  const eraIndexToCol = useMemo(() => {
    const m = new Map<number, number>();
    activeEras.forEach((era, idx) => m.set(era.index, idx));
    return m;
  }, [activeEras]);

  const timeFilteredNodes = useMemo(
    () =>
      nodes.filter((n) => {
        const col = eraIndexToCol.get(n.era_index);
        return col !== undefined && col <= maxColIdx;
      }),
    [nodes, eraIndexToCol, maxColIdx]
  );

  const visibleIdSet = useMemo(
    () => new Set(timeFilteredNodes.map((n) => n.id)),
    [timeFilteredNodes]
  );

  const timeFilteredEdges = useMemo(
    () => edges.filter((e) => visibleIdSet.has(e.from_id) && visibleIdSet.has(e.to_id)),
    [edges, visibleIdSet]
  );

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setMaxColIdx((prev) => {
        if (prev >= activeEras.length - 1) {
          setPlaying(false);
          return Math.max(0, activeEras.length - 1);
        }
        return prev + 1;
      });
    }, 1050);
    return () => window.clearInterval(id);
  }, [playing, activeEras.length]);

  const layout = useMemo(() => {
    const leftRailW = 200;
    const colW = 248;
    const headerH = 74;
    const totalWidth = leftRailW + Math.max(1, activeEras.length) * colW + 44;

    const laneMeta = activeLanes.map((lane) => {
      const collapsed = collapsedLanes.has(lane.id);
      const laneNodes = timeFilteredNodes.filter((n) => n.lane === lane.id);
      const cellCounts = new Map<number, number>();
      laneNodes.forEach((n) => {
        const col = eraIndexToCol.get(n.era_index) ?? 0;
        cellCounts.set(col, (cellCounts.get(col) || 0) + 1);
      });
      const maxStack = Math.max(1, ...Array.from(cellCounts.values()));
      const height = collapsed ? 46 : Math.max(116, 30 + maxStack * 76);
      return { lane, collapsed, laneNodes, height };
    });

    let cursorY = headerH;
    const laneBands = laneMeta.map((lm) => {
      const top = cursorY;
      cursorY += lm.height;
      return { ...lm, top, bottom: cursorY };
    });

    const totalHeight = cursorY + 34;

    const posMap = new Map<
      string,
      { node: OntologyNode; laneColor: string; x: number; y: number; collapsed: boolean }
    >();

    for (const band of laneBands) {
      const byCol = new Map<number, OntologyNode[]>();
      for (const n of band.laneNodes) {
        const col = eraIndexToCol.get(n.era_index) ?? 0;
        if (!byCol.has(col)) byCol.set(col, []);
        byCol.get(col)!.push(n);
      }

      const lColor = themeHex(band.lane.hex, isDark);
      for (const [colIdx, cellNodes] of byCol.entries()) {
        const cx = leftRailW + colIdx * colW + colW * 0.5;
        cellNodes.forEach((node, stackIdx) => {
          const cy = band.collapsed
            ? band.top + band.height * 0.5
            : band.top + 48 + stackIdx * 74;
          posMap.set(node.id, {
            node,
            laneColor: lColor,
            x: cx,
            y: cy,
            collapsed: band.collapsed,
          });
        });
      }
    }

    return { leftRailW, colW, headerH, totalWidth, totalHeight, laneBands, posMap };
  }, [activeEras, activeLanes, timeFilteredNodes, collapsedLanes, eraIndexToCol, isDark]);

  const fitToViewport = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const fitScale = Math.min(
      (rect.width - 28) / layout.totalWidth,
      (rect.height - 28) / layout.totalHeight,
      1.12
    );
    const clamped = Math.max(0.45, Math.min(1.5, fitScale));
    const nx = (rect.width - layout.totalWidth * clamped) * 0.5;
    const ny = Math.max(8, (rect.height - layout.totalHeight * clamped) * 0.5);
    setScale(clamped);
    setPan({ x: nx, y: ny });
  }, [layout.totalWidth, layout.totalHeight]);

  // Re-fit smoothly whenever filtered subgraph dimensions or fullscreen state changes!
  useEffect(() => {
    const t = window.setTimeout(fitToViewport, 45);
    return () => window.clearTimeout(t);
  }, [isMaximized, fitToViewport, activeEras.length, activeLanes.length, nodes.length]);

  const handleWheel = useCallback((e: WheelEvent) => {
    e.preventDefault();
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.09 : 0.91;
    setScale((prevScale) => {
      const nextScale = Math.max(0.42, Math.min(2.2, prevScale * factor));
      setPan((prevPan) => ({
        x: mx - ((mx - prevPan.x) / prevScale) * nextScale,
        y: my - ((my - prevPan.y) / prevScale) * nextScale,
      }));
      return nextScale;
    });
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, [handleWheel]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        onToggleMaximize();
      } else if (e.key === "0") {
        e.preventDefault();
        fitToViewport();
      } else if (e.key === "Escape" && isMaximized) {
        e.preventDefault();
        onToggleMaximize();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fitToViewport, isMaximized, onToggleMaximize]);

  const matchedSearchIds = useMemo(() => {
    const q = canvasQuery.trim().toLowerCase();
    if (!q) return new Set<string>();
    return new Set(
      nodes
        .filter((n) =>
          `${n.name_zh} ${n.name_en} ${n.short_zh} ${n.short_en} ${n.subtitle_zh} ${n.subtitle_en} ${n.demystified_zh} ${n.demystified_en}`
            .toLowerCase()
            .includes(q)
        )
        .map((n) => n.id)
    );
  }, [nodes, canvasQuery]);

  const flyToNode = useCallback(
    (id: string) => {
      const pos = layout.posMap.get(id);
      const el = viewportRef.current;
      if (!pos || !el) return;
      const rect = el.getBoundingClientRect();
      const targetScale = Math.max(scale, 0.98);
      setScale(targetScale);
      setPan({
        x: rect.width * 0.5 - pos.x * targetScale,
        y: rect.height * 0.5 - pos.y * targetScale,
      });
      onSelectNode(id);
    },
    [layout.posMap, onSelectNode, scale]
  );

  const toggleLane = (laneId: string) => {
    setCollapsedLanes((prev) => {
      const next = new Set(prev);
      if (next.has(laneId)) next.delete(laneId);
      else next.add(laneId);
      return next;
    });
  };

  const zoomStep = (factor: number) => {
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.width * 0.5;
    const cy = rect.height * 0.5;
    setScale((prev) => {
      const next = Math.max(0.42, Math.min(2.2, prev * factor));
      setPan((p) => ({
        x: cx - ((cx - p.x) / prev) * next,
        y: cy - ((cy - p.y) / prev) * next,
      }));
      return next;
    });
  };

  const relevantSet = useMemo(() => {
    if (!focusId || !visibleIdSet.has(focusId)) return new Set<string>();
    return new Set<string>([focusId, ...ancestorIds, ...descendantIds]);
  }, [focusId, visibleIdSet, ancestorIds, descendantIds]);

  const hasSpotlight = Boolean(focusId && relevantSet.size > 0);

  useEffect(() => {
    if (typeof window !== "undefined" && window.__PRINCIPIA_QA__) {
      window.__PRINCIPIA_QA__.registerGraph({
        graphId: "ontology-atlas",
        renderedNodes: nodes.length,
        renderedEdges: edges.length,
        focusId,
        extra: { demystifyMode, erasCount: eras.length, lanesCount: lanes.length },
      });
    }
  }, [nodes.length, edges.length, focusId, demystifyMode, eras.length, lanes.length]);

  return (
    <div
      data-agent-id="ontology-atlas-canvas"
      data-rendered-nodes={nodes.length}
      data-rendered-edges={edges.length}
      data-demystify-mode={String(demystifyMode)}
      className={`relative flex flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] transition-shadow ${
        isMaximized ? "h-full flex-1 shadow-2xl" : "flex-1 min-h-[540px]"
      }`}
    >
      {/* Top Interactive Ontology Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] px-3.5 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--ink-muted)]" />
            <input
              type="text"
              value={canvasQuery}
              onChange={(e) => setCanvasQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matchedSearchIds.size > 0) {
                  flyToNode(Array.from(matchedSearchIds)[0]);
                }
              }}
              placeholder={l("画布内定位节点（回车跳转）...", "Fly to node (Enter)...")}
              className="w-48 sm:w-56 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1 pl-8 pr-2.5 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--ink-primary)] focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={onToggleDemystify}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              demystifyMode
                ? "border-[var(--accent-terracotta)] bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)]"
                : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            }`}
          >
            <Sparkles className="h-3 w-3" />
            <span>{l("聚光 2025+ 合流概念", "Spotlight 2025+")}</span>
          </button>

          <span className="hidden xl:inline font-mono text-[11px] text-[var(--ink-muted)]">
            {l(
              `当前渲染：${nodes.length} 个节点 · ${edges.length} 条演化边 · ${activeLanes.length} 泳道`,
              `Rendered: ${nodes.length} nodes · ${edges.length} edges · ${activeLanes.length} lanes`
            )}
          </span>
        </div>

        {/* Camera & Fullscreen Controls */}
        <div className="flex items-center gap-1">
          {focusId && (
            <button
              type="button"
              onClick={() => onSelectNode(null)}
              className="mr-1.5 rounded-md border border-[var(--accent-terracotta)]/40 bg-[var(--accent-terracotta-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-terracotta)] hover:opacity-90"
            >
              {l("取消聚焦 ×", "Clear Focus ×")}
            </button>
          )}

          <button
            type="button"
            onClick={() => zoomStep(0.86)}
            title={l("缩小", "Zoom out")}
            className="rounded-md p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="w-11 text-center font-mono text-[10.5px] text-[var(--ink-secondary)]">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => zoomStep(1.16)}
            title={l("放大", "Zoom in")}
            className="rounded-md p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={fitToViewport}
            title={l("适配画布视口 (0)", "Fit to viewport (0)")}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
          >
            <Scan className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{l("适配", "Fit")}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowMinimap((v) => !v)}
            title={l("开关导航小地图", "Toggle minimap")}
            className={`rounded-md p-1.5 transition-colors ${
              showMinimap
                ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-2xs"
                : "text-[var(--ink-muted)] hover:bg-[var(--bg-surface)]"
            }`}
          >
            <MapIcon className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleMaximize}
            className={`ml-1 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              isMaximized
                ? "border-[var(--ink-primary)] bg-[var(--ink-primary)] text-[var(--bg-canvas)]"
                : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:border-[var(--ink-primary)]"
            }`}
          >
            {isMaximized ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                <span>{l("退出全屏", "Restore")}</span>
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5" />
                <span>{l("全屏", "Maximize")}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Main Interactive Pan/Zoom SVG Stage */}
      <div
        ref={viewportRef}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          dragRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            origPanX: pan.x,
            origPanY: pan.y,
            moved: 0,
          };
          setIsPanning(true);
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          const dx = e.clientX - dragRef.current.startX;
          const dy = e.clientY - dragRef.current.startY;
          dragRef.current.moved = Math.hypot(dx, dy);
          setPan({
            x: dragRef.current.origPanX + dx,
            y: dragRef.current.origPanY + dy,
          });
        }}
        onPointerUp={() => {
          dragRef.current = null;
          setIsPanning(false);
        }}
        onPointerLeave={() => {
          dragRef.current = null;
          setIsPanning(false);
        }}
        onClick={(e) => {
          if (e.target === viewportRef.current) onSelectNode(null);
        }}
        className={`relative flex-1 overflow-hidden select-none bg-[var(--bg-canvas)] ${
          isPanning ? "cursor-grabbing" : "cursor-grab"
        }`}
      >
        <svg
          width="100%"
          height="100%"
          onClick={(e) => {
            if (e.target === e.currentTarget) onSelectNode(null);
          }}
          className="block h-full w-full"
        >
          <defs>
            <marker
              id="ont-arrow-default"
              markerWidth="6"
              markerHeight="6"
              refX="5"
              refY="3"
              orient="auto"
            >
              <path d="M0,0.6 L5.5,3 L0,5.4 z" fill={isDark ? "#9E9A8D" : "#8A867A"} />
            </marker>
            <marker
              id="ont-arrow-active"
              markerWidth="7"
              markerHeight="7"
              refX="5.5"
              refY="3.5"
              orient="auto"
            >
              <path d="M0,0.5 L6.2,3.5 L0,6.5 z" fill={isDark ? "#F28E6B" : "#B85A3A"} />
            </marker>
            <marker
              id="ont-arrow-recombine"
              markerWidth="7"
              markerHeight="7"
              refX="5.5"
              refY="3.5"
              orient="auto"
            >
              <path d="M0,0.5 L6.2,3.5 L0,6.5 z" fill={isDark ? "#C2A1F0" : "#6B5284"} />
            </marker>
          </defs>

          <g transform={`translate(${pan.x}, ${pan.y}) scale(${scale})`}>
            {/* Compact Filtered Era Column Guides & Headers */}
            {activeEras.map((era, colIdx) => {
              const x0 = layout.leftRailW + colIdx * layout.colW;
              const futureDim = colIdx > maxColIdx;
              return (
                <g key={era.index} opacity={futureDim ? 0.28 : 1}>
                  <rect
                    x={x0}
                    y={0}
                    width={layout.colW}
                    height={layout.totalHeight}
                    fill={
                      colIdx % 2 === 1
                        ? isDark
                          ? "#171715"
                          : "#F5F2EA"
                        : isDark
                        ? "#121210"
                        : "#FAF8F4"
                    }
                  />
                  <line
                    x1={x0}
                    y1={0}
                    x2={x0}
                    y2={layout.totalHeight}
                    stroke={isDark ? "#2C2B26" : "#E6E2D6"}
                    strokeWidth={1}
                  />
                  <text
                    x={x0 + layout.colW * 0.5}
                    y={30}
                    textAnchor="middle"
                    fill={isDark ? "#F5F3EC" : "#161614"}
                    fontSize="12"
                    fontWeight="600"
                  >
                    {locale === "zh" ? era.short_zh : era.short_en}
                  </text>
                  <text
                    x={x0 + layout.colW * 0.5}
                    y={50}
                    textAnchor="middle"
                    fill={isDark ? "#B5B1A3" : "#6B6961"}
                    fontSize="10.2"
                  >
                    {locale === "zh" ? era.subtitle_zh : era.subtitle_en}
                  </text>
                </g>
              );
            })}

            {/* Active Swimlane Rows */}
            {layout.laneBands.map((band) => {
              const midY = band.top + band.height * 0.5;
              const laneLabel = locale === "zh" ? band.lane.name_zh : band.lane.name_en;
              const laneDesc = locale === "zh" ? band.lane.desc_zh : band.lane.desc_en;
              const lColor = themeHex(band.lane.hex, isDark);
              return (
                <g key={band.lane.id}>
                  <line
                    x1={0}
                    y1={band.top}
                    x2={layout.totalWidth}
                    y2={band.top}
                    stroke={isDark ? "#302F2A" : "#E4E0D4"}
                    strokeWidth={1}
                  />
                  <line
                    x1={layout.leftRailW}
                    y1={midY}
                    x2={layout.totalWidth - 20}
                    y2={midY}
                    stroke={lColor}
                    strokeOpacity={band.collapsed ? 0.45 : 0.2}
                    strokeWidth={band.collapsed ? 2.2 : 1.2}
                    strokeDasharray="3 5"
                  />

                  <g
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleLane(band.lane.id);
                    }}
                    className="cursor-pointer"
                  >
                    <rect
                      x={10}
                      y={band.top + 8}
                      width={layout.leftRailW - 20}
                      height={band.height - 16}
                      rx={8}
                      fill={isDark ? "#1F1E1B" : "#FFFFFF"}
                      stroke={isDark ? "#3B3932" : "#E6E2D6"}
                      strokeWidth={1}
                    />
                    <circle
                      cx={24}
                      cy={band.collapsed ? midY : band.top + 28}
                      r={4.5}
                      fill={lColor}
                    />
                    <text
                      x={35}
                      y={band.collapsed ? midY + 4 : band.top + 32}
                      fill={isDark ? "#F5F3EC" : "#161614"}
                      fontSize="11.5"
                      fontWeight="600"
                    >
                      {laneLabel}
                    </text>
                    {!band.collapsed && (
                      <text
                        x={24}
                        y={band.top + 52}
                        fill={isDark ? "#B5B1A3" : "#7D7A71"}
                        fontSize="9.8"
                      >
                        {laneDesc.length > 18 ? `${laneDesc.slice(0, 17)}…` : laneDesc}
                      </text>
                    )}
                    <text
                      x={layout.leftRailW - 22}
                      y={band.collapsed ? midY + 4 : band.top + 32}
                      textAnchor="end"
                      fill={isDark ? "#A4A093" : "#8A877E"}
                      fontSize="10"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {band.collapsed ? `+${band.laneNodes.length}` : "−"}
                    </text>
                  </g>
                </g>
              );
            })}

            {/* Directed Ontology Dependency & Recombination Curves */}
            {timeFilteredEdges.map((edge) => {
              const src = layout.posMap.get(edge.from_id);
              const dst = layout.posMap.get(edge.to_id);
              if (!src || !dst) return null;

              const x1 = src.x + (src.collapsed ? 8 : 88);
              const y1 = src.y;
              const x2 = dst.x - (dst.collapsed ? 8 : 88);
              const y2 = dst.y;
              const dx = Math.max(54, Math.abs(x2 - x1) * 0.45);
              const dPath =
                x2 >= x1 - 12
                  ? `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
                  : `M ${src.x} ${src.y + 24} C ${src.x + 42} ${src.y + 72}, ${dst.x - 42} ${dst.y - 72}, ${dst.x} ${dst.y - 24}`;

              const isSpotlightEdge = hasSpotlight && activeEdgeIds.has(edge.id);
              const isHovered = hoveredEdge?.id === edge.id;
              const relMeta = ONTOLOGY_RELATION_META[edge.relation];
              const baseRelColor = themeHex(relMeta.color, isDark);

              let opacity = isDark ? 0.58 : 0.48;
              if (hasSpotlight) {
                opacity = isSpotlightEdge ? 0.96 : 0.1;
              } else if (demystifyMode) {
                opacity = dst.node.is_modern_synthesis ? 0.88 : 0.24;
              }
              if (isHovered) opacity = 1;

              const strokeColor =
                isSpotlightEdge || isHovered
                  ? edge.relation === "recombines"
                    ? themeHex("#6B5284", isDark)
                    : themeHex("#B85A3A", isDark)
                  : baseRelColor;

              const markerEnd =
                isSpotlightEdge || isHovered
                  ? edge.relation === "recombines"
                    ? "url(#ont-arrow-recombine)"
                    : "url(#ont-arrow-active)"
                  : "url(#ont-arrow-default)";

              const midX = (x1 + x2) * 0.5;
              const midY = (y1 + y2) * 0.5 - 8;
              const deltaShort = locale === "zh" ? relMeta.zh : relMeta.en;

              return (
                <g
                  key={edge.id}
                  onMouseEnter={() => setHoveredEdge(edge)}
                  onMouseLeave={() => setHoveredEdge(null)}
                  className="cursor-pointer"
                >
                  <path d={dPath} fill="none" stroke="transparent" strokeWidth={13} />
                  <path
                    d={dPath}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={isSpotlightEdge || isHovered ? 2.5 : 1.5}
                    strokeDasharray={relMeta.dash}
                    opacity={opacity}
                    markerEnd={markerEnd}
                  />
                  {(isSpotlightEdge || isHovered) && !src.collapsed && !dst.collapsed && (
                    <g transform={`translate(${midX}, ${midY})`}>
                      <rect
                        x={-38}
                        y={-10}
                        width={76}
                        height={19}
                        rx={4}
                        fill={isDark ? "#24231F" : "#FAF8F4"}
                        stroke={strokeColor}
                        strokeOpacity={0.75}
                        strokeWidth={1}
                      />
                      <text
                        x={0}
                        y={3}
                        textAnchor="middle"
                        fill={isDark ? "#F5F3EC" : "#161614"}
                        fontSize="9.4"
                        fontWeight="600"
                      >
                        {deltaShort}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Tool / Concept Nodes */}
            {Array.from(layout.posMap.values()).map(({ node, laneColor, x, y, collapsed }) => {
              const isFocus = focusId === node.id;
              const isAncestor = ancestorIds.has(node.id);
              const isDescendant = descendantIds.has(node.id);
              const isRelevant = !hasSpotlight || relevantSet.has(node.id);
              const isSearchHit = matchedSearchIds.has(node.id);
              const dimForDemystify =
                !hasSpotlight && demystifyMode && !node.is_modern_synthesis;

              if (collapsed) {
                return (
                  <g
                    key={node.id}
                    transform={`translate(${x}, ${y})`}
                    opacity={isRelevant ? 1 : 0.2}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectNode(node.id);
                    }}
                    className="cursor-pointer"
                  >
                    <circle
                      r={isFocus ? 7.5 : 5.5}
                      fill={isFocus ? themeHex("#B85A3A", isDark) : laneColor}
                      stroke={isDark ? "#1D1D1A" : "#FFFFFF"}
                      strokeWidth={1.5}
                    />
                  </g>
                );
              }

              const w = 176;
              const h = 54;
              const shortTitle = locale === "zh" ? node.short_zh : node.short_en;
              const subText = locale === "zh" ? node.subtitle_zh : node.subtitle_en;

              return (
                <g
                  key={node.id}
                  transform={`translate(${x - w / 2}, ${y - h / 2})`}
                  opacity={!isRelevant ? 0.16 : dimForDemystify ? 0.42 : 1}
                  onMouseEnter={() => setHoveredNode(node)}
                  onMouseLeave={() =>
                    setHoveredNode((prev) => (prev?.id === node.id ? null : prev))
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    if (dragRef.current && dragRef.current.moved > 5) return;
                    onSelectNode(node.id);
                  }}
                  className="cursor-pointer"
                >
                  {(isFocus || isSearchHit || (demystifyMode && node.is_modern_synthesis)) && (
                    <rect
                      x={-3.5}
                      y={-3.5}
                      width={w + 7}
                      height={h + 7}
                      rx={12}
                      fill="none"
                      stroke={isSearchHit ? themeHex("#9A6B2F", isDark) : themeHex("#B85A3A", isDark)}
                      strokeOpacity={isFocus ? 0.65 : 0.45}
                      strokeWidth={1.9}
                    />
                  )}

                  <rect
                    width={w}
                    height={h}
                    rx={9}
                    fill={
                      isFocus
                        ? isDark
                          ? "#2C201B"
                          : "#FFFDF9"
                        : isDark
                        ? "#201F1C"
                        : "#FFFFFF"
                    }
                    stroke={
                      isFocus
                        ? themeHex("#B85A3A", isDark)
                        : isAncestor
                        ? themeHex("#3B5B7E", isDark)
                        : isDescendant
                        ? themeHex("#366857", isDark)
                        : isDark
                        ? "#424038"
                        : "#DDD8CC"
                    }
                    strokeWidth={isFocus ? 2.1 : isAncestor || isDescendant ? 1.6 : 1.1}
                  />

                  <rect x={0} y={8} width={3.8} height={h - 16} rx={1.9} fill={laneColor} />

                  {node.is_modern_synthesis && (
                    <circle
                      cx={w - 11}
                      cy={40}
                      r={3.5}
                      fill={themeHex("#B85A3A", isDark)}
                    />
                  )}

                  <text
                    x={11}
                    y={20}
                    fill={isDark ? "#F5F3EC" : "#161614"}
                    fontSize="11.5"
                    fontWeight="600"
                  >
                    {shortTitle.length > 15 ? `${shortTitle.slice(0, 14)}…` : shortTitle}
                  </text>

                  <text
                    x={w - 9}
                    y={19.5}
                    textAnchor="end"
                    fill={isDark ? "#B5B1A3" : "#8A877E"}
                    fontSize="9.2"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {node.year_hint}
                  </text>

                  <text
                    x={11}
                    y={39}
                    fill={isDark ? "#C7C3B6" : "#6B6961"}
                    fontSize="9.8"
                  >
                    {subText.length > 17 ? `${subText.slice(0, 16)}…` : subText}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>

        {/* Floating Quick-Peek Card on Node Hover */}
        {hoveredNode && !isPanning && (
          <div className="pointer-events-none absolute left-4 bottom-4 z-20 max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/96 p-3.5 shadow-lg backdrop-blur-xs space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--ink-secondary)]">
              <span className="font-mono">{hoveredNode.year_hint}</span>
              {hoveredNode.is_modern_synthesis && (
                <span className="rounded bg-[var(--accent-terracotta-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-terracotta)]">
                  {l("现代概念合流 · 点击拆解经典源头", "Modern Synthesis · Click to trace roots")}
                </span>
              )}
            </div>
            <div className="font-serif-editorial text-[14.5px] font-semibold text-[var(--ink-primary)]">
              {locale === "zh" ? hoveredNode.name_zh : hoveredNode.name_en}
            </div>
            <p className="text-[11.5px] leading-relaxed text-[var(--ink-body)] line-clamp-3">
              <strong className="text-[var(--accent-terracotta)] mr-1">
                {l("去魅：", "Essence:")}
              </strong>
              {locale === "zh" ? hoveredNode.demystified_zh : hoveredNode.demystified_en}
            </p>
          </div>
        )}

        {/* Interactive Minimap */}
        {showMinimap && (
          <div
            onPointerDown={(e) => {
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              const rx = (e.clientX - rect.left) / rect.width;
              const ry = (e.clientY - rect.top) / rect.height;
              const el = viewportRef.current;
              if (!el) return;
              setPan({
                x: el.clientWidth / 2 - rx * layout.totalWidth * scale,
                y: el.clientHeight / 2 - ry * layout.totalHeight * scale,
              });
            }}
            title={l("点击小地图跳转视口", "Click minimap to jump viewport")}
            className="absolute right-3.5 bottom-3.5 z-20 w-44 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)]/92 p-1.5 shadow-sm backdrop-blur-xs cursor-crosshair"
          >
            <svg
              viewBox={`0 0 ${layout.totalWidth} ${layout.totalHeight}`}
              className="w-full h-auto block"
            >
              {Array.from(layout.posMap.values()).map(({ node, laneColor, x, y }) => (
                <circle
                  key={node.id}
                  cx={x}
                  cy={y}
                  r={focusId === node.id ? 18 : 11}
                  fill={focusId === node.id ? themeHex("#B85A3A", isDark) : laneColor}
                  opacity={0.9}
                />
              ))}
              {viewportRef.current && (
                <rect
                  x={Math.max(0, -pan.x / scale)}
                  y={Math.max(0, -pan.y / scale)}
                  width={Math.min(
                    layout.totalWidth,
                    viewportRef.current.clientWidth / scale
                  )}
                  height={Math.min(
                    layout.totalHeight,
                    viewportRef.current.clientHeight / scale
                  )}
                  fill="rgba(242, 142, 107, 0.12)"
                  stroke={themeHex("#B85A3A", isDark)}
                  strokeWidth={12}
                />
              )}
            </svg>
          </div>
        )}
      </div>

      {/* Bottom Temporal Scrubber & Edge Delta Readout */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              if (!playing && maxColIdx >= activeEras.length - 1) {
                setMaxColIdx(0);
              }
              setPlaying((v) => !v);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2.5 py-1 text-[11px] font-medium text-[var(--ink-primary)] hover:border-[var(--ink-primary)]"
          >
            {playing ? (
              <>
                <Pause className="h-3 w-3 text-[var(--accent-terracotta)]" />
                <span>{l("暂停演进", "Pause")}</span>
              </>
            ) : (
              <>
                <Play className="h-3 w-3 text-[var(--accent-terracotta)]" />
                <span>{l("历史回放", "Play History")}</span>
              </>
            )}
          </button>

          <div className="flex items-center gap-2">
            <input
              type="range"
              min={0}
              max={Math.max(0, activeEras.length - 1)}
              value={Math.min(maxColIdx, Math.max(0, activeEras.length - 1))}
              onChange={(e) => {
                setPlaying(false);
                setMaxColIdx(Number(e.target.value));
              }}
              className="w-28 sm:w-36 accent-[#B85A3A] cursor-pointer"
            />
            <span className="font-mono text-[11px] text-[var(--ink-secondary)]">
              {locale === "zh"
                ? activeEras[maxColIdx]?.short_zh
                : activeEras[maxColIdx]?.short_en}
            </span>
          </div>
        </div>

        <div className="truncate text-[11.5px] text-[var(--ink-secondary)]">
          {hoveredEdge ? (
            <span className="text-[var(--ink-primary)]">
              <strong className="text-[var(--accent-terracotta)] mr-1.5">
                [
                {locale === "zh"
                  ? ONTOLOGY_RELATION_META[hoveredEdge.relation].zh
                  : ONTOLOGY_RELATION_META[hoveredEdge.relation].en}
                ]
              </strong>
              {locale === "zh" ? hoveredEdge.delta_zh : hoveredEdge.delta_en}
            </span>
          ) : (
            <span>
              {l(
                "左侧筛选栏可按家族/时期/关系裁剪并重排整张本体图 · 点击节点展开数学与去魅拆解",
                "Use the left filter panel to prune & re-layout the ontology subgraph · Click any node for dossier"
              )}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
