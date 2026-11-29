"use client";

import { useMemo, useState } from "react";
import { ArtifactItem } from "@/lib/api";
import { getPillarMeta, PILLARS } from "@/lib/pillars";

interface SignalLandscapeProps {
  items: ArtifactItem[];
  activePillar: string;
  onSelectPillar: (pillar: string) => void;
  onSelectArtifact: (item: ArtifactItem) => void;
}

export function SignalLandscape({
  items,
  activePillar,
  onSelectPillar,
  onSelectArtifact,
}: SignalLandscapeProps) {
  const [hovered, setHovered] = useState<ArtifactItem | null>(null);

  // Coordinate mapping for 2D Paradigm x Rigor Scatter Matrix
  const W = 520;
  const H = 228;
  const PAD = { l: 36, r: 18, t: 16, b: 28 };
  const plotW = W - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;

  const xScale = (rigor: number) => {
    const clamped = Math.max(35, Math.min(100, rigor));
    return PAD.l + ((clamped - 35) / 65) * plotW;
  };
  const yScale = (paradigm: number) => {
    const clamped = Math.max(35, Math.min(100, paradigm));
    return PAD.t + plotH - ((clamped - 35) / 65) * plotH;
  };

  // Group items by pillar for the 1D Rug/Quantile Strip chart
  const byPillar = useMemo(() => {
    const map: Record<string, ArtifactItem[]> = {};
    PILLARS.forEach((p) => {
      map[p.id] = [];
    });
    items.forEach((it) => {
      if (!map[it.primary_pillar]) map[it.primary_pillar] = [];
      map[it.primary_pillar].push(it);
    });
    return map;
  }, [items]);

  const frontierX = xScale(80);
  const frontierY = yScale(80);

  return (
    <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* VIZ 1: 2D Paradigm x Rigor Frontier Scatter Matrix */}
      <div className="lg:col-span-7 rounded-xl border border-[#E6E3D8] bg-white p-4 sm:p-5 flex flex-col justify-between relative">
        <div className="flex items-baseline justify-between gap-2 mb-2">
          <div>
            <h2 className="text-xs font-medium uppercase tracking-wider text-[#7A7870] font-mono">
              Frontier Matrix · 范式突破 × 数学代码严谨度
            </h2>
          </div>
          <div className="flex items-center gap-3 font-mono text-[10.5px] text-[#8A8880]">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#C96442]" /> .tex / 共振
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#141413]" /> 高信噪
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#CFCBC0]" /> 候选
            </span>
          </div>
        </div>

        <div className="relative w-full">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-auto overflow-visible select-none"
          >
            {/* Shaded High-SNR Frontier Quadrant (Rigor >= 80, Paradigm >= 80) */}
            <rect
              x={frontierX}
              y={PAD.t}
              width={W - PAD.r - frontierX}
              height={frontierY - PAD.t}
              fill="#FAF5F2"
              rx={4}
            />
            <text
              x={W - PAD.r - 6}
              y={PAD.t + 12}
              textAnchor="end"
              fill="#C96442"
              fontSize="9.5"
              fontFamily="JetBrains Mono, monospace"
              opacity={0.85}
            >
              FRONTIER ZONE
            </text>

            {/* Subtle Grid Hairlines */}
            {[50, 70, 85, 100].map((v) => (
              <g key={`gy-${v}`}>
                <line
                  x1={PAD.l}
                  y1={yScale(v)}
                  x2={W - PAD.r}
                  y2={yScale(v)}
                  stroke="#EFECE4"
                  strokeWidth={1}
                />
                <text
                  x={PAD.l - 6}
                  y={yScale(v) + 3}
                  textAnchor="end"
                  fill="#9C9A92"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {v}
                </text>
              </g>
            ))}

            {[40, 60, 80, 100].map((v) => (
              <g key={`gx-${v}`}>
                <line
                  x1={xScale(v)}
                  y1={PAD.t}
                  x2={xScale(v)}
                  y2={H - PAD.b}
                  stroke="#EFECE4"
                  strokeWidth={1}
                  strokeDasharray={v === 80 ? "3 3" : undefined}
                />
                <text
                  x={xScale(v)}
                  y={H - 10}
                  textAnchor="middle"
                  fill="#9C9A92"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {v}
                </text>
              </g>
            ))}

            {/* Axis Labels */}
            <text
              x={PAD.l + plotW / 2}
              y={H}
              textAnchor="middle"
              fill="#7A7870"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              Rigor (Math &amp; Training Code) →
            </text>

            {/* Data Points */}
            {items.map((it) => {
              const dimmed =
                activePillar !== "all" && it.primary_pillar !== activePillar;
              const cx = xScale(it.rigor_score);
              const cy = yScale(it.paradigm_score);
              const r = 3.2 + (Math.max(30, it.resonance_score) - 30) / 22;
              const isHighlight = it.has_review || it.is_bilingual;
              const isHigh = it.total_score >= 85;
              const isHovered = hovered?.canonical_key === it.canonical_key;

              const fill = isHighlight
                ? "#C96442"
                : isHigh
                ? "#141413"
                : "#C5C1B6";

              return (
                <g
                  key={it.canonical_key}
                  className="cursor-pointer transition-opacity"
                  style={{ opacity: dimmed ? 0.16 : 1 }}
                  onMouseEnter={() => setHovered(it)}
                  onMouseLeave={() => setHovered(null)}
                  onClick={() => onSelectArtifact(it)}
                >
                  {isHovered && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={r + 4.5}
                      fill="none"
                      stroke="#C96442"
                      strokeWidth={1.4}
                    />
                  )}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={r}
                    fill={fill}
                    fillOpacity={isHighlight || isHigh ? 0.9 : 0.65}
                    stroke="#FFFFFF"
                    strokeWidth={1}
                  />
                </g>
              );
            })}
          </svg>

          {/* Crisp Hover Readout Bar */}
          <div className="mt-1 flex h-6 items-center justify-between border-t border-[#F2EFE8] pt-2 text-xs">
            {hovered ? (
              <>
                <span className="truncate font-medium text-[#141413]">
                  {hovered.title}
                </span>
                <span className="shrink-0 font-mono text-[11px] text-[#C96442] ml-3">
                  SNR {hovered.total_score.toFixed(1)} (P{hovered.paradigm_score.toFixed(0)} · R
                  {hovered.rigor_score.toFixed(0)})
                </span>
              </>
            ) : (
              <span className="text-[11.5px] text-[#8A8880]">
                悬停检视坐标点，点击任意圆点直接打开技术拆解抽屉
              </span>
            )}
          </div>
        </div>
      </div>

      {/* VIZ 2: 5-Pillar 1D Rug & Density Distribution (Interactive Filter) */}
      <div className="lg:col-span-5 rounded-xl border border-[#E6E3D8] bg-white p-4 sm:p-5 flex flex-col justify-between">
        <div className="flex items-baseline justify-between mb-2">
          <h2 className="font-mono text-xs font-medium uppercase tracking-wider text-[#7A7870]">
            Pillar Density · 支柱分布与筛选
          </h2>
          {activePillar !== "all" && (
            <button
              type="button"
              onClick={() => onSelectPillar("all")}
              className="font-mono text-[10.5px] text-[#C96442] hover:underline"
            >
              重置筛选 ×
            </button>
          )}
        </div>

        <div className="space-y-1.5 my-auto">
          {PILLARS.map((p) => {
            const group = byPillar[p.id] || [];
            const selected = activePillar === p.id;
            const dimmed = activePillar !== "all" && !selected;
            const maxSc = group.length
              ? Math.max(...group.map((g) => g.total_score))
              : 0;

            return (
              <button
                key={p.id}
                type="button"
                onClick={() =>
                  onSelectPillar(selected ? "all" : p.id)
                }
                className={`w-full rounded-lg px-2.5 py-2 text-left transition-all ${
                  selected
                    ? "bg-[#F3F1EA] ring-1 ring-[#DCD8CC]"
                    : "hover:bg-[#FAF9F5]"
                } ${dimmed ? "opacity-45" : "opacity-100"}`}
              >
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="flex items-center gap-1.5 font-medium text-[#141413]">
                    <span className="font-mono text-[10.5px] text-[#8A8880]">
                      {p.short}
                    </span>
                    <span>{p.nameZh}</span>
                  </span>
                  <span className="font-mono text-[10.5px] text-[#7A7870]">
                    {group.length} 篇{" "}
                    {maxSc > 0 ? `· max ${maxSc.toFixed(0)}` : ""}
                  </span>
                </div>

                {/* Tufte 1D Dot-Rug Strip (SNR 40 -> 100) */}
                <svg viewBox="0 0 260 14" className="w-full h-3.5 overflow-visible">
                  <line
                    x1={0}
                    y1={7}
                    x2={260}
                    y2={7}
                    stroke="#ECE9DF"
                    strokeWidth={1.5}
                    strokeLinecap="round"
                  />
                  {/* Threshold tick at SNR 85 */}
                  <line
                    x1={((85 - 40) / 60) * 260}
                    y1={2}
                    x2={((85 - 40) / 60) * 260}
                    y2={12}
                    stroke="#DFDBD0"
                    strokeWidth={1}
                  />
                  {group.map((g) => {
                    const gx =
                      ((Math.max(40, Math.min(100, g.total_score)) - 40) / 60) *
                      260;
                    const hi = g.has_review || g.is_bilingual;
                    return (
                      <circle
                        key={g.canonical_key}
                        cx={gx}
                        cy={7}
                        r={hi ? 3.3 : 2.5}
                        fill={
                          hi
                            ? "#C96442"
                            : g.total_score >= 85
                            ? "#141413"
                            : "#BDB9AE"
                        }
                      />
                    );
                  })}
                </svg>
              </button>
            );
          })}
        </div>

        <div className="mt-2 flex justify-between border-t border-[#F2EFE8] pt-2 font-mono text-[10px] text-[#9C9A92]">
          <span>SNR 40</span>
          <span>Threshold 85</span>
          <span>100</span>
        </div>
      </div>
    </section>
  );
}
