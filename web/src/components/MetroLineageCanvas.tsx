"use client";

import { useMemo, useState } from "react";
import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import { ArtifactItem, EraColumn, LineageEdgeItem } from "@/lib/api";
import { getPillarMeta, PILLARS, RELATION_META } from "@/lib/pillars";

interface MetroLineageCanvasProps {
  eras: EraColumn[];
  nodes: ArtifactItem[];
  edges: LineageEdgeItem[];
  focusKey: string | null;
  relevantKeys: Set<string>;
  activeEdgeIds: Set<number>;
  onSelectNode: (canonicalKey: string | null) => void;
}

interface PositionedNode {
  item: ArtifactItem;
  x: number;
  y: number;
  w: number;
  h: number;
}

const LEFT_GUTTER = 158;
const TOP_HEADER = 52;
const COL_WIDTH = 216;
const NODE_W = 166;
const NODE_H = 48;
const ROW_PITCH = 64;
const LANE_PAD_Y = 24;

export function MetroLineageCanvas({
  eras,
  nodes,
  edges,
  focusKey,
  relevantKeys,
  activeEdgeIds,
  onSelectNode,
}: MetroLineageCanvasProps) {
  const [zoom, setZoom] = useState<number>(1);
  const [hoveredEdge, setHoveredEdge] = useState<LineageEdgeItem | null>(null);
  const [hoveredNode, setHoveredNode] = useState<ArtifactItem | null>(null);

  const layout = useMemo(() => {
    const activePillars = PILLARS.filter((p) =>
      nodes.some((n) => n.primary_pillar === p.id)
    );
    const lanesToRender = activePillars.length > 0 ? activePillars : PILLARS;

    // Group nodes by (pillar, era_index)
    const cellMap = new Map<string, ArtifactItem[]>();
    nodes.forEach((n) => {
      const key = `${n.primary_pillar}::${n.era_index}`;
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
      nameZh: string;
      hex: string;
      y: number;
      height: number;
    }> = [];
    const posMap = new Map<string, PositionedNode>();

    lanesToRender.forEach((pillar) => {
      let maxStack = 1;
      eras.forEach((era) => {
        const count = cellMap.get(`${pillar.id}::${era.index}`)?.length || 0;
        if (count > maxStack) maxStack = count;
      });

      const laneHeight = Math.max(104, maxStack * ROW_PITCH + LANE_PAD_Y * 2);
      laneBands.push({
        id: pillar.id,
        nameZh: pillar.nameZh,
        hex: pillar.hex,
        y: cursorY,
        height: laneHeight,
      });

      eras.forEach((era, colIdx) => {
        const list = cellMap.get(`${pillar.id}::${era.index}`) || [];
        if (list.length === 0) return;
        const totalStackH = (list.length - 1) * ROW_PITCH;
        const startCenterY = cursorY + laneHeight / 2 - totalStackH / 2;
        const baseCenterX = LEFT_GUTTER + colIdx * COL_WIDTH + COL_WIDTH / 2;

        list.forEach((item, idx) => {
          // Slight horizontal stagger when multiple papers share the exact same cell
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

    const totalWidth = LEFT_GUTTER + eras.length * COL_WIDTH + 28;
    const totalHeight = cursorY + 24;

    return { laneBands, posMap, totalWidth, totalHeight };
  }, [eras, nodes]);

  const hasSpotlight = Boolean(focusKey && relevantKeys.size > 0);

  return (
    <div className="card-elevated rounded-2xl overflow-hidden flex flex-col">
      {/* Subtle Canvas Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAE6DC] bg-[#F7F4EC]/75 px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#6B6961]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-[2px] w-4 bg-[#4E4D48]" /> 机制演进 / 合流
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-[2px] w-4 border-t-2 border-dashed border-[#B85A3A]" />{" "}
            跨脉络迁移
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-[2px] w-4 border-t-2 border-dotted border-[#9E3B33]" />{" "}
            范式争鸣
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border-[1.5px] border-[#161614] bg-white" />{" "}
            奠基原点
          </span>
        </div>

        <div className="flex items-center gap-1">
          {focusKey && (
            <button
              type="button"
              onClick={() => onSelectNode(null)}
              className="mr-2 rounded-md border border-[#DFC5B9] bg-[#FBF4F0] px-2.5 py-1 text-[11px] font-medium text-[#B85A3A] hover:bg-[#F5E6DE]"
            >
              显示全部支线 ×
            </button>
          )}
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.7, +(z - 0.12).toFixed(2)))}
            title="缩小画布"
            className="rounded p-1 text-[#6B6961] hover:bg-white hover:text-[#161614]"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="w-11 text-center font-mono text-[10.5px] text-[#7D7A71]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.35, +(z + 0.12).toFixed(2)))}
            title="放大画布"
            className="rounded p-1 text-[#6B6961] hover:bg-white hover:text-[#161614]"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            title="重置缩放"
            className="rounded p-1 text-[#6B6961] hover:bg-white hover:text-[#161614]"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Scrollable Chronological Swimlane Viewport */}
      <div
        className="relative overflow-auto bg-[#FCFBF8]"
        style={{ maxHeight: "68vh", minHeight: "480px" }}
      >
        <div
          style={{
            width: `${Math.round(layout.totalWidth * zoom)}px`,
            height: `${Math.round(layout.totalHeight * zoom)}px`,
          }}
        >
          <svg
            viewBox={`0 0 ${layout.totalWidth} ${layout.totalHeight}`}
            width={Math.round(layout.totalWidth * zoom)}
            height={Math.round(layout.totalHeight * zoom)}
            className="select-none block"
            onClick={(e) => {
              if (e.target === e.currentTarget) onSelectNode(null);
            }}
          >
            <defs>
              <marker
                id="arrow-neutral"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#6B6961" />
              </marker>
              <marker
                id="arrow-active"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#161614" />
              </marker>
              <marker
                id="arrow-bridge"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#B85A3A" />
              </marker>
            </defs>

            {/* 1. Horizontal Research Stream Swimlanes */}
            {layout.laneBands.map((lane, idx) => (
              <g key={lane.id}>
                <rect
                  x={0}
                  y={lane.y}
                  width={layout.totalWidth}
                  height={lane.height}
                  fill={idx % 2 === 0 ? "#FCFBF8" : "#F6F3EB"}
                  onClick={() => onSelectNode(null)}
                />
                <line
                  x1={0}
                  y1={lane.y}
                  x2={layout.totalWidth}
                  y2={lane.y}
                  stroke="#E8E4D9"
                  strokeWidth={1}
                />
                {/* Left Stream Accent Strip & Label */}
                <rect
                  x={14}
                  y={lane.y + 18}
                  width={3}
                  height={lane.height - 36}
                  rx={1.5}
                  fill={lane.hex}
                  opacity={0.85}
                />
                <text
                  x={26}
                  y={lane.y + lane.height / 2 + 4}
                  fill="#2E2D2A"
                  fontSize="12.5"
                  fontWeight={600}
                  fontFamily="Source Serif 4, Noto Serif SC, serif"
                >
                  {lane.nameZh}
                </text>
              </g>
            ))}

            {/* 2. Vertical Chronological Era Columns & Top Time Ruler */}
            <rect
              x={0}
              y={0}
              width={layout.totalWidth}
              height={TOP_HEADER}
              fill="#F3EFE6"
            />
            <line
              x1={0}
              y1={TOP_HEADER}
              x2={layout.totalWidth}
              y2={TOP_HEADER}
              stroke="#DFDBD0"
              strokeWidth={1}
            />
            <text
              x={24}
              y={31}
              fill="#7D7A71"
              fontSize="10.5"
              fontFamily="JetBrains Mono, monospace"
            >
              研究脉络 \ 发表时期
            </text>

            {eras.map((era, colIdx) => {
              const colX = LEFT_GUTTER + colIdx * COL_WIDTH;
              return (
                <g key={era.index}>
                  <line
                    x1={colX}
                    y1={0}
                    x2={colX}
                    y2={layout.totalHeight}
                    stroke="#EAE6DC"
                    strokeWidth={1}
                    strokeDasharray={colIdx === 0 ? undefined : "3 4"}
                  />
                  <text
                    x={colX + COL_WIDTH / 2}
                    y={23}
                    textAnchor="middle"
                    fill="#161614"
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
                    fill="#8A877E"
                    fontSize="10"
                  >
                    {era.label.split("·")[1]?.trim() || era.label}
                  </text>
                </g>
              );
            })}

            {/* 3. Directed Metro Evolution Curves */}
            {edges.map((edge) => {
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
              let midY = (y1 + y2) / 2;

              if (dst.x > src.x + 30) {
                const dx = x2 - x1;
                const c1x = x1 + Math.max(42, dx * 0.46);
                const c2x = x2 - Math.max(42, dx * 0.46);
                pathD = `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`;
              } else {
                // Same era column vertical/staggered connection: smooth right-side C-arc
                const arcX = Math.max(src.x, dst.x) + src.w / 2 + 26;
                const sx = src.x + src.w / 2;
                const ex = dst.x + dst.w / 2;
                pathD = `M ${sx} ${y1} C ${arcX} ${y1}, ${arcX} ${y2}, ${ex} ${y2}`;
                midX = arcX;
              }

              const strokeColor = isBridge
                ? "#B85A3A"
                : isChallenge
                ? "#9E3B33"
                : hasSpotlight && isEdgeActive
                ? "#161614"
                : "#7A776E";

              const dash = isBridge
                ? "6 3.5"
                : isChallenge
                ? "3 3"
                : undefined;

              const opacity = hasSpotlight
                ? isEdgeActive
                  ? 0.96
                  : 0.11
                : isBridge
                ? 0.72
                : 0.65;

              const markerEnd = isBridge
                ? "url(#arrow-bridge)"
                : hasSpotlight && isEdgeActive
                ? "url(#arrow-active)"
                : "url(#arrow-neutral)";

              return (
                <g
                  key={edge.id}
                  style={{ opacity }}
                  className="transition-opacity duration-200 cursor-pointer"
                  onMouseEnter={() => setHoveredEdge(edge)}
                  onMouseLeave={() => setHoveredEdge(null)}
                >
                  {/* Invisible wider hit path for effortless hover */}
                  <path
                    d={pathD}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={14}
                  />
                  <path
                    d={pathD}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={
                      isHovered
                        ? 2.6
                        : hasSpotlight && isEdgeActive
                        ? 2.1
                        : edge.relation_type === "unifies"
                        ? 1.9
                        : 1.45
                    }
                    strokeDasharray={dash}
                    markerEnd={markerEnd}
                  />

                  {/* Show crisp Δ pill right on focused or hovered edges */}
                  {((hasSpotlight && isEdgeActive && activeEdgeIds.size <= 10) ||
                    isHovered) && (
                    <g transform={`translate(${midX}, ${midY - 8})`}>
                      <rect
                        x={-72}
                        y={-10}
                        width={144}
                        height={18}
                        rx={5}
                        fill="#FFFDF9"
                        stroke={isBridge ? "#DFC5B9" : "#DCD8CC"}
                        strokeWidth={1}
                      />
                      <text
                        x={0}
                        y={2.5}
                        textAnchor="middle"
                        fill="#2E2D2A"
                        fontSize="9.5"
                      >
                        {edge.mechanism_delta_short.length > 15
                          ? `${edge.mechanism_delta_short.slice(0, 14)}…`
                          : edge.mechanism_delta_short}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* 4. Paper Station Nodes */}
            {Array.from(layout.posMap.values()).map(({ item, x, y, w, h }) => {
              const pm = getPillarMeta(item.primary_pillar);
              const isFocus = focusKey === item.canonical_key;
              const isInChain = !hasSpotlight || relevantKeys.has(item.canonical_key);
              const isFoundational = item.lineage_role === "foundational";

              return (
                <g
                  key={item.canonical_key}
                  transform={`translate(${x - w / 2}, ${y - h / 2})`}
                  style={{ opacity: isInChain ? 1 : 0.16 }}
                  className="cursor-pointer transition-opacity duration-200"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectNode(
                      isFocus ? null : item.canonical_key
                    );
                  }}
                  onMouseEnter={() => setHoveredNode(item)}
                  onMouseLeave={() => setHoveredNode(null)}
                >
                  {isFocus && (
                    <rect
                      x={-3.5}
                      y={-3.5}
                      width={w + 7}
                      height={h + 7}
                      rx={11}
                      fill="none"
                      stroke="#B85A3A"
                      strokeWidth={1.8}
                    />
                  )}
                  <rect
                    width={w}
                    height={h}
                    rx={8.5}
                    fill={isFocus ? "#FFF9F6" : "#FFFFFF"}
                    stroke={
                      isFocus
                        ? "#B85A3A"
                        : isFoundational
                        ? "#2E2D2A"
                        : "#D8D3C6"
                    }
                    strokeWidth={isFocus ? 1.6 : isFoundational ? 1.45 : 1}
                  />

                  {/* Top Row: Stream Dot + Moniker + Date */}
                  <circle cx={12} cy={16} r={3.5} fill={pm.hex} />
                  <text
                    x={21}
                    y={19.5}
                    fill="#161614"
                    fontSize="12"
                    fontWeight={600}
                  >
                    {item.short_moniker.length > 14
                      ? `${item.short_moniker.slice(0, 13)}…`
                      : item.short_moniker}
                  </text>
                  <text
                    x={w - 9}
                    y={18.5}
                    textAnchor="end"
                    fill="#8A877E"
                    fontSize="9.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {item.published_ym.slice(2)}
                  </text>

                  {/* Bottom Row: Subtopic + Deep Read Indicator */}
                  <text x={12} y={36} fill="#6B6961" fontSize="10">
                    {item.subtopic.length > 12
                      ? `${item.subtopic.slice(0, 11)}…`
                      : item.subtopic}
                  </text>
                  {item.has_review && (
                    <circle
                      cx={w - 11}
                      cy={33}
                      r={3}
                      fill="#366857"
                    />
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Bottom Live Readout Strip */}
      <div className="flex min-h-9 items-center justify-between gap-4 border-t border-[#EAE6DC] bg-white px-4 py-2 text-xs">
        {hoveredEdge ? (
          <div className="flex flex-wrap items-center gap-2 text-[#2E2D2A]">
            <span className="rounded bg-[#F3EFE6] px-1.5 py-0.5 font-mono text-[10.5px] text-[#B85A3A]">
              {RELATION_META[hoveredEdge.relation_type]?.label || hoveredEdge.relation_type}
            </span>
            <span className="font-medium">{hoveredEdge.mechanism_delta_short}</span>
            <span className="text-[#6B6961] hidden md:inline">
              — {hoveredEdge.delta_summary}
            </span>
          </div>
        ) : hoveredNode ? (
          <div className="flex items-center justify-between w-full gap-3">
            <span className="truncate font-medium text-[#161614]">
              {hoveredNode.published_ym} · {hoveredNode.title}
            </span>
            <span className="shrink-0 text-[11px] text-[#7D7A71]">
              点击节点聚光溯源上下游主线
            </span>
          </div>
        ) : (
          <span className="text-[11.5px] text-[#7D7A71]">
            点击任意论文站点即可点亮其完整前驱祖先与后续衍生链，并在右侧阅读机制演化增量（Δ）。绿点代表已备深度精读手稿。
          </span>
        )}
      </div>
    </div>
  );
}
