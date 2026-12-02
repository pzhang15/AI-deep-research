"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  GitCompare,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Scan,
  Search,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { ArtifactItem, EraColumn, LineageEdgeItem, paperHref } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta, pillarColor, PILLARS, RELATION_META } from "@/lib/pillars";

interface MetroLineageCanvasProps {
  eras: EraColumn[];
  nodes: ArtifactItem[];
  edges: LineageEdgeItem[];
  focusKey: string | null;
  compareKey: string | null;
  relevantKeys: Set<string>;
  activeEdgeIds: Set<number>;
  isMaximized: boolean;
  onToggleMaximize: () => void;
  onSelectNode: (canonicalKey: string | null, withShift?: boolean) => void;
  onSetCompare: (canonicalKey: string | null) => void;
}

interface PositionedNode {
  item: ArtifactItem;
  x: number;
  y: number;
  w: number;
  h: number;
}

const LEFT_GUTTER = 176;
const TOP_HEADER = 54;
const COL_WIDTH = 224;
const NODE_W = 172;
const NODE_H = 50;
const ROW_PITCH = 66;
const LANE_PAD_Y = 24;
const COLLAPSED_LANE_H = 36;

export function MetroLineageCanvas({
  eras,
  nodes,
  edges,
  focusKey,
  compareKey,
  relevantKeys,
  activeEdgeIds,
  isMaximized,
  onToggleMaximize,
  onSelectNode,
  onSetCompare,
}: MetroLineageCanvasProps) {
  const {
    locale,
    resolvedTheme,
    l,
    paperTitle,
    paperSecondaryTitle,
    paperSubtopic,
    paperThesis,
    edgeShortDelta,
    edgeFullDelta,
  } = useWorkbench();
  const isDark = resolvedTheme === "dark";

  const viewportRef = useRef<HTMLDivElement>(null);

  // Camera state: pan + zoom
  const [scale, setScale] = useState(0.92);
  const [pan, setPan] = useState({ x: 18, y: 14 });
  const [isPanning, setIsPanning] = useState(false);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
    moved: number;
  } | null>(null);

  // Interactive workbench controls
  const [collapsedLanes, setCollapsedLanes] = useState<Set<string>>(new Set());
  // Dynamically compact & re-render ONLY eras that contain filtered nodes!
  const activeEras = useMemo(() => {
    if (eras.length === 0) return [];
    const present = new Set(nodes.map((n) => n.era_index));
    const filtered = eras.filter((e) => present.has(e.index));
    return filtered.length > 0 ? filtered : eras;
  }, [eras, nodes]);

  const [maxColIdx, setMaxColIdx] = useState<number>(Math.max(0, activeEras.length - 1));
  const [playing, setPlaying] = useState(false);
  const [showMinimap, setShowMinimap] = useState(true);
  const [canvasQuery, setCanvasQuery] = useState("");
  const [hoveredEdge, setHoveredEdge] = useState<LineageEdgeItem | null>(null);
  const [hoveredNode, setHoveredNode] = useState<ArtifactItem | null>(null);

  useEffect(() => {
    setMaxColIdx(Math.max(0, activeEras.length - 1));
  }, [activeEras.length]);

  const eraIndexToCol = useMemo(() => {
    const m = new Map<number, number>();
    activeEras.forEach((e, idx) => m.set(e.index, idx));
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

  const visibleKeySet = useMemo(
    () => new Set(timeFilteredNodes.map((n) => n.canonical_key)),
    [timeFilteredNodes]
  );

  const timeFilteredEdges = useMemo(
    () =>
      edges.filter(
        (e) => visibleKeySet.has(e.from_key) && visibleKeySet.has(e.to_key)
      ),
    [edges, visibleKeySet]
  );

  const layout = useMemo(() => {
    const activePillars = PILLARS.filter((p) =>
      nodes.some((n) => n.primary_pillar === p.id)
    );
    const lanesToRender = activePillars.length > 0 ? activePillars : PILLARS;

    const cellMap = new Map<string, ArtifactItem[]>();
    timeFilteredNodes.forEach((n) => {
      if (collapsedLanes.has(n.primary_pillar)) return;
      const col = eraIndexToCol.get(n.era_index) ?? 0;
      const key = `${n.primary_pillar}::${col}`;
      if (!cellMap.has(key)) cellMap.set(key, []);
      cellMap.get(key)!.push(n);
    });
    cellMap.forEach((list) => {
      list.sort((a, b) =>
        (a.published_at || "").localeCompare(b.published_at || "")
      );
    });

    let cursorY = TOP_HEADER;
    const laneBands: Array<{
      id: string;
      name: string;
      hex: string;
      y: number;
      height: number;
      collapsed: boolean;
      count: number;
    }> = [];
    const posMap = new Map<string, PositionedNode>();

    lanesToRender.forEach((pillar) => {
      const isCollapsed = collapsedLanes.has(pillar.id);
      const laneNodeCount = timeFilteredNodes.filter(
        (n) => n.primary_pillar === pillar.id
      ).length;
      const pHex = pillarColor(pillar, isDark);

      if (isCollapsed) {
        laneBands.push({
          id: pillar.id,
          name: locale === "zh" ? pillar.nameZh : pillar.nameEn,
          hex: pHex,
          y: cursorY,
          height: COLLAPSED_LANE_H,
          collapsed: true,
          count: laneNodeCount,
        });
        cursorY += COLLAPSED_LANE_H;
        return;
      }

      let maxStack = 1;
      activeEras.forEach((_era, colIdx) => {
        const count = cellMap.get(`${pillar.id}::${colIdx}`)?.length || 0;
        if (count > maxStack) maxStack = count;
      });

      const laneHeight = Math.max(106, maxStack * ROW_PITCH + LANE_PAD_Y * 2);
      laneBands.push({
        id: pillar.id,
        name: locale === "zh" ? pillar.nameZh : pillar.nameEn,
        hex: pHex,
        y: cursorY,
        height: laneHeight,
        collapsed: false,
        count: laneNodeCount,
      });

      activeEras.forEach((_era, colIdx) => {
        const list = cellMap.get(`${pillar.id}::${colIdx}`) || [];
        if (list.length === 0) return;
        const totalStackH = (list.length - 1) * ROW_PITCH;
        const startCenterY = cursorY + laneHeight / 2 - totalStackH / 2;
        const baseCenterX = LEFT_GUTTER + colIdx * COL_WIDTH + COL_WIDTH / 2;

        list.forEach((item, idx) => {
          const staggerX =
            list.length > 1 ? (idx - (list.length - 1) / 2) * 14 : 0;
          posMap.set(item.canonical_key, {
            item,
            x: baseCenterX + staggerX,
            y: startCenterY + idx * ROW_PITCH,
            w: NODE_W,
            h: NODE_H,
          });
        });
      });

      cursorY += laneHeight;
    });

    const totalWidth = LEFT_GUTTER + Math.max(1, activeEras.length) * COL_WIDTH + 32;
    const totalHeight = cursorY + 28;
    return { laneBands, posMap, totalWidth, totalHeight };
  }, [activeEras, eraIndexToCol, nodes, timeFilteredNodes, collapsedLanes, locale, isDark]);

  // Fit-to-Viewport calculation
  const fitToViewport = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const vw = el.clientWidth;
    const vh = el.clientHeight;
    if (vw <= 0 || vh <= 0) return;
    const pad = 28;
    const fitS = Math.min(
      (vw - pad * 2) / layout.totalWidth,
      (vh - pad * 2) / layout.totalHeight,
      1.12
    );
    const clampedS = Math.max(0.45, +fitS.toFixed(3));
    const nx = (vw - layout.totalWidth * clampedS) / 2;
    const ny = Math.max(10, (vh - layout.totalHeight * clampedS) / 2);
    setScale(clampedS);
    setPan({ x: nx, y: ny });
  }, [layout.totalWidth, layout.totalHeight]);

  // Fly camera smoothly to a specific node
  const flyToNode = useCallback(
    (canonicalKey: string) => {
      const target = layout.posMap.get(canonicalKey);
      const el = viewportRef.current;
      if (!target || !el) return;
      const targetS = Math.max(scale, 0.96);
      const nx = el.clientWidth / 2 - target.x * targetS;
      const ny = el.clientHeight / 2 - target.y * targetS;
      setScale(targetS);
      setPan({ x: nx, y: ny });
      onSelectNode(canonicalKey, false);
    },
    [layout.posMap, scale, onSelectNode]
  );

  // Auto-fit on mount, Maximize toggle, AND whenever filtered subgraph dimensions change!
  useEffect(() => {
    const id = setTimeout(() => fitToViewport(), 40);
    return () => clearTimeout(id);
  }, [isMaximized, fitToViewport, activeEras.length, nodes.length]);

  // Native non-passive wheel listener for smooth cursor-centered zoom
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      const factor = e.deltaY < 0 ? 1.09 : 0.915;
      setScale((prevScale) => {
        const nextScale = Math.min(2.25, Math.max(0.4, +(prevScale * factor).toFixed(3)));
        setPan((prevPan) => {
          const wx = (mx - prevPan.x) / prevScale;
          const wy = (my - prevPan.y) / prevScale;
          return {
            x: mx - wx * nextScale,
            y: my - wy * nextScale,
          };
        });
        return nextScale;
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Keyboard shortcuts: 0 = Fit, F = Maximize, Esc = Exit Maximize
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "0" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        fitToViewport();
      } else if (e.key.toLowerCase() === "f" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        onToggleMaximize();
      } else if (e.key === "Escape" && isMaximized) {
        e.preventDefault();
        onToggleMaximize();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fitToViewport, onToggleMaximize, isMaximized]);

  // Time scrubber playback loop
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      setMaxColIdx((prev) => {
        if (prev >= activeEras.length - 1) {
          setPlaying(false);
          return Math.max(0, activeEras.length - 1);
        }
        return prev + 1;
      });
    }, 1050);
    return () => clearInterval(timer);
  }, [playing, activeEras.length]);

  const toggleLaneCollapse = (laneId: string) => {
    setCollapsedLanes((prev) => {
      const next = new Set(prev);
      if (next.has(laneId)) next.delete(laneId);
      else next.add(laneId);
      return next;
    });
  };

  const quickSearchMatches = useMemo(() => {
    const q = canvasQuery.trim().toLowerCase();
    if (!q) return [];
    return timeFilteredNodes
      .filter((n) =>
        `${n.short_moniker} ${n.title} ${n.title_zh} ${n.subtopic} ${n.subtopic_en}`
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 6);
  }, [canvasQuery, timeFilteredNodes]);

  const hasSpotlight = Boolean((focusKey || compareKey) && relevantKeys.size > 0);

  const zoomStep = (mult: number) => {
    const el = viewportRef.current;
    const cx = el ? el.clientWidth / 2 : 400;
    const cy = el ? el.clientHeight / 2 : 260;
    setScale((prevS) => {
      const nextS = Math.min(2.25, Math.max(0.4, +(prevS * mult).toFixed(3)));
      setPan((prevP) => ({
        x: cx - ((cx - prevP.x) / prevS) * nextS,
        y: cy - ((cy - prevP.y) / prevS) * nextS,
      }));
      return nextS;
    });
  };

  useEffect(() => {
    if (typeof window !== "undefined" && window.__PRINCIPIA_QA__) {
      window.__PRINCIPIA_QA__.registerGraph({
        graphId: "metro-lineage",
        renderedNodes: nodes.length,
        renderedEdges: edges.length,
        focusId: focusKey,
        extra: { activeEras: activeEras.length, compareKey },
      });
    }
  }, [nodes.length, edges.length, focusKey, activeEras.length, compareKey]);

  return (
    <div
      data-agent-id="metro-lineage-canvas"
      data-rendered-nodes={nodes.length}
      data-rendered-edges={edges.length}
      data-rendered-eras={activeEras.length}
      className="card-elevated rounded-2xl overflow-hidden flex flex-col h-full"
    >
      {/* Top Interactive Canvas Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] px-4 py-2 text-xs">
        {/* Left: In-Canvas Spotlight Search & Legend */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
            <input
              type="text"
              value={canvasQuery}
              onChange={(e) => setCanvasQuery(e.target.value)}
              placeholder={l("定位站点 (如 Titans)...", "Jump to node...")}
              className="w-44 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1 pl-8 pr-2.5 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-terracotta)] focus:outline-none"
            />
            {quickSearchMatches.length > 0 && (
              <div className="absolute left-0 top-full mt-1 z-30 w-64 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1 shadow-xl">
                {quickSearchMatches.map((m) => (
                  <button
                    key={m.canonical_key}
                    type="button"
                    onClick={() => {
                      setCanvasQuery("");
                      flyToNode(m.canonical_key);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-[var(--bg-hover)]"
                  >
                    <span className="font-medium text-[var(--ink-primary)] truncate">
                      {m.short_moniker}
                    </span>
                    <span className="font-mono text-[10px] text-[var(--ink-muted)]">
                      {m.published_ym}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="hidden xl:flex items-center gap-3 text-[11px] text-[var(--ink-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-[2px] w-3.5 bg-[var(--ink-secondary)]" />
              {l("延续/合流", "Extends/Unifies")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-[2px] w-3.5 border-t-2 border-dashed border-[var(--accent-terracotta)]" />
              {l("跨脉嫁接", "Cross-Bridge")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-[2px] w-3.5 border-t-2 border-dotted border-[#D6685E]" />
              {l("范式争鸣", "Challenges")}
            </span>
          </div>
        </div>

        {/* Right: Clear Focus, Zoom, Fit-to-View & Fullscreen Maximize */}
        <div className="flex items-center gap-1">
          {(focusKey || compareKey) && (
            <button
              type="button"
              onClick={() => {
                onSelectNode(null, false);
                onSetCompare(null);
              }}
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
            id="lineage-fit-btn"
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
            id="lineage-maximize-btn"
            onClick={onToggleMaximize}
            title={
              isMaximized
                ? l("退出全屏画布 (F / Esc)", "Exit fullscreen (F / Esc)")
                : l("全屏最大化画布 (F)", "Maximize canvas fullscreen (F)")
            }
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

      {/* Main Interactive Pan/Zoom Stage */}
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
          if (dragRef.current && dragRef.current.moved < 4) {
            // Clicked on background without dragging: keep current or allow explicit clear
          }
          dragRef.current = null;
          setIsPanning(false);
        }}
        onPointerLeave={() => {
          dragRef.current = null;
          setIsPanning(false);
        }}
        className={`relative flex-1 overflow-hidden bg-[var(--bg-elevated)] select-none ${
          isPanning ? "cursor-grabbing" : "cursor-grab"
        }`}
        style={{
          minHeight: isMaximized ? "calc(100vh - 110px)" : "560px",
          height: isMaximized ? "calc(100vh - 110px)" : "calc(100vh - 205px)",
        }}
      >
        <svg
          width={layout.totalWidth}
          height={layout.totalHeight}
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
            transformOrigin: "0 0",
          }}
          className="block overflow-visible"
        >
          <defs>
            <marker
              id="arrow-neutral-v4"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5.5"
              markerHeight="5.5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={isDark ? "#8D897E" : "#6B6961"} />
            </marker>
            <marker
              id="arrow-active-v4"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={isDark ? "#EDEAE2" : "#161614"} />
            </marker>
            <marker
              id="arrow-bridge-v4"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={isDark ? "#DF7D5B" : "#B85A3A"} />
            </marker>
          </defs>

          {/* 1. Swimlane Bands with Interactive Collapse Toggle */}
          {layout.laneBands.map((lane, idx) => (
            <g key={lane.id}>
              <rect
                x={0}
                y={lane.y}
                width={layout.totalWidth}
                height={lane.height}
                fill={
                  isDark
                    ? lane.collapsed
                      ? "#1D1D19"
                      : idx % 2 === 0
                      ? "#151513"
                      : "#191916"
                    : lane.collapsed
                    ? "#EFECE3"
                    : idx % 2 === 0
                    ? "#FCFBF8"
                    : "#F6F3EB"
                }
              />
              <line
                x1={0}
                y1={lane.y}
                x2={layout.totalWidth}
                y2={lane.y}
                stroke={isDark ? "#2A2923" : "#E6E2D6"}
                strokeWidth={1}
              />

              {/* Clickable Swimlane Gutter Header */}
              <g
                className="cursor-pointer"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => toggleLaneCollapse(lane.id)}
              >
                <rect
                  x={8}
                  y={lane.y + (lane.collapsed ? 8 : 16)}
                  width={3}
                  height={Math.max(18, lane.height - (lane.collapsed ? 16 : 32))}
                  rx={1.5}
                  fill={lane.hex}
                />
                <text
                  x={20}
                  y={lane.y + lane.height / 2 + 4}
                  fill={isDark ? "#DDD9CE" : "#2E2D2A"}
                  fontSize="12"
                  fontWeight={600}
                  fontFamily="Source Serif 4, Noto Serif SC, serif"
                >
                  {lane.collapsed ? `▸ ${lane.name} (${lane.count})` : `▾ ${lane.name}`}
                </text>
              </g>
            </g>
          ))}

          {/* 2. Top Chronological Ruler */}
          <rect
            x={0}
            y={0}
            width={layout.totalWidth}
            height={TOP_HEADER}
            fill={isDark ? "#1B1B17" : "#F3EFE6"}
          />
          <line
            x1={0}
            y1={TOP_HEADER}
            x2={layout.totalWidth}
            y2={TOP_HEADER}
            stroke={isDark ? "#33312A" : "#DFDBD0"}
            strokeWidth={1}
          />
          <text
            x={20}
            y={32}
            fill={isDark ? "#949085" : "#7D7A71"}
            fontSize="10.5"
            fontFamily="JetBrains Mono, monospace"
          >
            {l("研究泳道 \\ 发表时期", "Streams \\ Era")}
          </text>

          {activeEras.map((era, colIdx) => {
            const colX = LEFT_GUTTER + colIdx * COL_WIDTH;
            const dimmedEra = colIdx > maxColIdx;
            const subLabel =
              locale === "zh"
                ? era.label.split("·")[1]?.trim() || era.label
                : era.label_en?.split("·")[1]?.trim() || era.short;
            return (
              <g key={era.index} opacity={dimmedEra ? 0.3 : 1}>
                <line
                  x1={colX}
                  y1={0}
                  x2={colX}
                  y2={layout.totalHeight}
                  stroke={isDark ? "#2C2B26" : "#EAE6DC"}
                  strokeWidth={1}
                  strokeDasharray={colIdx === 0 ? undefined : "3 4"}
                />
                <text
                  x={colX + COL_WIDTH / 2}
                  y={23}
                  textAnchor="middle"
                  fill={isDark ? "#F5F3EC" : "#161614"}
                  fontSize="12"
                  fontWeight={600}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {era.short}
                </text>
                <text
                  x={colX + COL_WIDTH / 2}
                  y={39}
                  textAnchor="middle"
                  fill={isDark ? "#B5B1A3" : "#8A877E"}
                  fontSize="10"
                >
                  {subLabel}
                </text>
              </g>
            );
          })}

          {/* 3. Directed Evolution Edges */}
          {timeFilteredEdges.map((edge) => {
            const src = layout.posMap.get(edge.from_key);
            const dst = layout.posMap.get(edge.to_key);
            if (!src || !dst) return null;

            const isEdgeActive = !hasSpotlight || activeEdgeIds.has(edge.id);
            const isHovered = hoveredEdge?.id === edge.id;
            const isBridge =
              edge.is_cross_pillar || edge.relation_type === "transfers_to";
            const isChallenge = edge.relation_type === "challenges";

            const x1 = src.x + src.w / 2;
            const y1 = src.y;
            const x2 = dst.x - dst.w / 2;
            const y2 = dst.y;

            let pathD = "";
            let midX = (x1 + x2) / 2;
            const midY = (y1 + y2) / 2;

            if (dst.x > src.x + 30) {
              const dx = x2 - x1;
              const c1x = x1 + Math.max(44, dx * 0.46);
              const c2x = x2 - Math.max(44, dx * 0.46);
              pathD = `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`;
            } else {
              const arcX = Math.max(src.x, dst.x) + src.w / 2 + 26;
              const sx = src.x + src.w / 2;
              const ex = dst.x + dst.w / 2;
              pathD = `M ${sx} ${y1} C ${arcX} ${y1}, ${arcX} ${y2}, ${ex} ${y2}`;
              midX = arcX;
            }

            const strokeColor = isBridge
              ? isDark
                ? "#F28E6B"
                : "#B85A3A"
              : isChallenge
              ? isDark
                ? "#E87A70"
                : "#9E3B33"
              : hasSpotlight && isEdgeActive
              ? isDark
                ? "#F5F3EC"
                : "#161614"
              : isDark
              ? "#949083"
              : "#7A776E";

            const dash = isBridge ? "6 3.5" : isChallenge ? "3 3" : undefined;
            const opacity = hasSpotlight
              ? isEdgeActive
                ? 0.96
                : 0.12
              : isBridge
              ? 0.82
              : 0.7;

            const shortLbl = edgeShortDelta(edge);

            return (
              <g
                key={edge.id}
                style={{ opacity }}
                className="cursor-pointer transition-opacity duration-200"
                onMouseEnter={() => setHoveredEdge(edge)}
                onMouseLeave={() => setHoveredEdge(null)}
              >
                <path d={pathD} fill="none" stroke="transparent" strokeWidth={14} />
                <path
                  d={pathD}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={
                    isHovered
                      ? 2.7
                      : hasSpotlight && isEdgeActive
                      ? 2.15
                      : edge.relation_type === "unifies"
                      ? 1.9
                      : 1.45
                  }
                  strokeDasharray={dash}
                  markerEnd={
                    isBridge
                      ? "url(#arrow-bridge-v4)"
                      : hasSpotlight && isEdgeActive
                      ? "url(#arrow-active-v4)"
                      : "url(#arrow-neutral-v4)"
                  }
                />

                {((hasSpotlight && isEdgeActive && activeEdgeIds.size <= 10) ||
                  isHovered) && (
                  <g transform={`translate(${midX}, ${midY - 8})`}>
                    <rect
                      x={-76}
                      y={-10}
                      width={152}
                      height={19}
                      rx={5}
                      fill={isDark ? "#24231F" : "#FFFDF9"}
                      stroke={
                        isBridge
                          ? isDark
                            ? "#8E5540"
                            : "#DFC5B9"
                          : isDark
                          ? "#46443C"
                          : "#DCD8CC"
                      }
                      strokeWidth={1}
                    />
                    <text
                      x={0}
                      y={3}
                      textAnchor="middle"
                      fill={isDark ? "#F5F3EC" : "#2E2D2A"}
                      fontSize="9.5"
                    >
                      {shortLbl.length > 18
                        ? `${shortLbl.slice(0, 17)}…`
                        : shortLbl}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* 4. Station Nodes */}
          {Array.from(layout.posMap.values()).map(({ item, x, y, w, h }) => {
            const pm = getPillarMeta(item.primary_pillar);
            const pHex = pillarColor(pm, isDark);
            const isFocus = focusKey === item.canonical_key;
            const isCompare = compareKey === item.canonical_key;
            const isInChain = !hasSpotlight || relevantKeys.has(item.canonical_key);
            const isFoundational = item.lineage_role === "foundational";
            const subLabel = paperSubtopic(item);

            return (
              <g
                key={item.canonical_key}
                transform={`translate(${x - w / 2}, ${y - h / 2})`}
                style={{ opacity: isInChain ? 1 : 0.16 }}
                className="cursor-pointer transition-opacity duration-200"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectNode(item.canonical_key, e.shiftKey);
                }}
                onMouseEnter={() => setHoveredNode(item)}
                onMouseLeave={() => setHoveredNode(null)}
              >
                {(isFocus || isCompare) && (
                  <rect
                    x={-3.5}
                    y={-3.5}
                    width={w + 7}
                    height={h + 7}
                    rx={11.5}
                    fill="none"
                    stroke={
                      isCompare
                        ? isDark
                          ? "#82B6EC"
                          : "#3B5B7E"
                        : isDark
                        ? "#F28E6B"
                        : "#B85A3A"
                    }
                    strokeWidth={1.9}
                  />
                )}
                <rect
                  width={w}
                  height={h}
                  rx={9}
                  fill={
                    isDark
                      ? isFocus
                        ? "#2D211C"
                        : isCompare
                        ? "#1F2833"
                        : "#21201C"
                      : isFocus
                      ? "#FFF9F6"
                      : isCompare
                      ? "#F5F8FC"
                      : "#FFFFFF"
                  }
                  stroke={
                    isFocus
                      ? isDark
                        ? "#F28E6B"
                        : "#B85A3A"
                      : isCompare
                      ? isDark
                        ? "#82B6EC"
                        : "#3B5B7E"
                      : isFoundational
                      ? isDark
                        ? "#B8B4A7"
                        : "#2E2D2A"
                      : isDark
                      ? "#424038"
                      : "#D8D3C6"
                  }
                  strokeWidth={
                    isFocus || isCompare ? 1.75 : isFoundational ? 1.45 : 1.05
                  }
                />

                <circle cx={12} cy={17} r={3.5} fill={pHex} />
                <text
                  x={21}
                  y={20.5}
                  fill={isDark ? "#F5F3EC" : "#161614"}
                  fontSize="12"
                  fontWeight={600}
                >
                  {item.short_moniker.length > 15
                    ? `${item.short_moniker.slice(0, 14)}…`
                    : item.short_moniker}
                </text>
                <text
                  x={w - 9}
                  y={19.5}
                  textAnchor="end"
                  fill={isDark ? "#B5B1A3" : "#8A877E"}
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {item.published_ym.slice(2)}
                </text>

                <text x={12} y={37} fill={isDark ? "#C7C3B6" : "#6B6961"} fontSize="10">
                  {subLabel.length > 16 ? `${subLabel.slice(0, 15)}…` : subLabel}
                </text>
                {item.has_review && (
                  <circle
                    cx={w - 11}
                    cy={35}
                    r={3}
                    fill={isDark ? "#6FD0AE" : "#366857"}
                  />
                )}
              </g>
            );
          })}
        </svg>

        {/* Floating Quick-Peek Card on Node Hover */}
        {hoveredNode && !isPanning && (
          <div className="pointer-events-auto absolute left-4 bottom-4 z-20 max-w-sm rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/96 p-3.5 shadow-lg backdrop-blur-xs space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-secondary)]">
              <span className="font-mono">{hoveredNode.published_ym}</span>
              <span>{paperSubtopic(hoveredNode)}</span>
            </div>
            <div>
              <div className="font-serif-editorial text-[14px] font-semibold leading-snug text-[var(--ink-primary)]">
                {paperTitle(hoveredNode)}
              </div>
              {paperSecondaryTitle(hoveredNode) && (
                <div className="mt-0.5 text-[11px] text-[var(--ink-muted)] line-clamp-1">
                  {paperSecondaryTitle(hoveredNode)}
                </div>
              )}
            </div>
            <p className="text-[11.5px] leading-relaxed text-[var(--ink-body)] line-clamp-2">
              {paperThesis(hoveredNode)}
            </p>
            <div className="flex items-center gap-2 pt-0.5 text-[11px]">
              {focusKey && focusKey !== hoveredNode.canonical_key && (
                <button
                  type="button"
                  onClick={() => onSetCompare(hoveredNode.canonical_key)}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2 py-0.5 font-medium text-[var(--accent-slate)] hover:border-[var(--accent-slate)]"
                >
                  <GitCompare className="h-3 w-3" />
                  <span>{l("与当前焦点对比", "Compare")}</span>
                </button>
              )}
              <Link
                href={paperHref(hoveredNode.canonical_key)}
                className="font-medium text-[var(--accent-terracotta)] hover:underline"
              >
                {l("进入深度精读 →", "Deep Read →")}
              </Link>
            </div>
          </div>
        )}

        {/* Interactive Minimap in Bottom-Right Corner */}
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
            title={l("点击小地图快速跳转视口", "Click minimap to jump viewport")}
            className="absolute right-3.5 bottom-3.5 z-20 w-44 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)]/92 p-1.5 shadow-sm backdrop-blur-xs cursor-crosshair"
          >
            <svg
              viewBox={`0 0 ${layout.totalWidth} ${layout.totalHeight}`}
              className="w-full h-auto block"
            >
              {Array.from(layout.posMap.values()).map(({ item, x, y }) => {
                const pm = getPillarMeta(item.primary_pillar);
                return (
                  <circle
                    key={item.canonical_key}
                    cx={x}
                    cy={y}
                    r={focusKey === item.canonical_key ? 18 : 11}
                    fill={
                      focusKey === item.canonical_key
                        ? isDark
                          ? "#F28E6B"
                          : "#B85A3A"
                        : pillarColor(pm, isDark)
                    }
                    opacity={0.9}
                  />
                );
              })}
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
                  stroke={isDark ? "#F28E6B" : "#B85A3A"}
                  strokeWidth={12}
                />
              )}
            </svg>
          </div>
        )}
      </div>

      {/* Bottom Temporal Horizon Scrubber & Edge Readout Bar */}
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
                <span>{l("暂停回放", "Pause")}</span>
              </>
            ) : (
              <>
                <Play className="h-3 w-3 text-[var(--accent-terracotta)]" />
                <span>{l("演化回放", "Play Timeline")}</span>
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
              {l("至 ", "Up to ")}
              <strong className="text-[var(--ink-primary)]">
                {activeEras[maxColIdx]?.short || "2025+"}
              </strong>
            </span>
          </div>
        </div>

        <div className="truncate text-[11.5px] text-[var(--ink-secondary)]">
          {hoveredEdge ? (
            <span className="text-[var(--ink-primary)]">
              <strong className="text-[var(--accent-terracotta)] mr-1.5">
                [
                {locale === "zh"
                  ? RELATION_META[hoveredEdge.relation_type]?.zh
                  : RELATION_META[hoveredEdge.relation_type]?.en}
                ]
              </strong>
              {edgeFullDelta(hoveredEdge)}
            </span>
          ) : (
            <span>
              {l(
                "左侧筛选栏可按范式/时期/标签重绘整张演化子图 · 点击溯源 · Shift+点击双篇机制对比",
                "Use the left filter panel to prune & re-layout the lineage subgraph · Shift+Click to diff two works"
              )}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
