"use client";

import { useMemo, useState } from "react";
import { PulseBucket } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { pillarColor, PILLARS } from "@/lib/pillars";

interface TopicStreamgraphProps {
  buckets: PulseBucket[];
  selectedBucketKey: string | null;
  selectedPillar: string | null;
  onSelectSlice: (bucketKey: string | null, pillarId: string | null) => void;
}

function buildSmoothAreaPath(
  xs: number[],
  yTop: number[],
  yBottom: number[]
): string {
  if (xs.length === 0) return "";
  if (xs.length === 1) {
    return `M ${xs[0]} ${yTop[0]} L ${xs[0]} ${yBottom[0]} Z`;
  }

  let d = `M ${xs[0]} ${yTop[0]}`;
  for (let i = 0; i < xs.length - 1; i++) {
    const cx = (xs[i] + xs[i + 1]) / 2;
    d += ` C ${cx} ${yTop[i]}, ${cx} ${yTop[i + 1]}, ${xs[i + 1]} ${yTop[i + 1]}`;
  }
  d += ` L ${xs[xs.length - 1]} ${yBottom[xs.length - 1]}`;
  for (let i = xs.length - 1; i > 0; i--) {
    const cx = (xs[i] + xs[i - 1]) / 2;
    d += ` C ${cx} ${yBottom[i]}, ${cx} ${yBottom[i - 1]}, ${xs[i - 1]} ${yBottom[i - 1]}`;
  }
  d += " Z";
  return d;
}

export function TopicStreamgraph({
  buckets,
  selectedBucketKey,
  selectedPillar,
  onSelectSlice,
}: TopicStreamgraphProps) {
  const { locale, resolvedTheme, l } = useWorkbench();
  const isDark = resolvedTheme === "dark";
  const [mode, setMode] = useState<"river" | "share">("river");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverPillar, setHoverPillar] = useState<string | null>(null);

  const W = 860;
  const H = 260;
  const PAD = { l: 28, r: 28, t: 22, b: 36 };
  const plotW = W - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;

  const geometry = useMemo(() => {
    const n = buckets.length;
    if (n === 0) return { xs: [], layers: [], maxTotal: 1 };

    const xs = buckets.map((_, i) =>
      n === 1 ? PAD.l + plotW / 2 : PAD.l + (i / (n - 1)) * plotW
    );

    const totals = buckets.map((b) =>
      Math.max(
        0,
        PILLARS.reduce((acc, p) => acc + (b.by_pillar[p.id] || 0), 0)
      )
    );
    const maxTotal = Math.max(1, ...totals);

    const yBottoms: number[][] = PILLARS.map(() => new Array(n).fill(0));
    const yTops: number[][] = PILLARS.map(() => new Array(n).fill(0));

    for (let col = 0; col < n; col++) {
      const colTotal = totals[col];
      if (mode === "river") {
        const totalHeight = (colTotal / maxTotal) * (plotH * 0.86);
        let cursor = PAD.t + plotH / 2 + totalHeight / 2;
        PILLARS.forEach((p, pIdx) => {
          const val = buckets[col].by_pillar[p.id] || 0;
          const h = colTotal > 0 ? (val / colTotal) * totalHeight : 0;
          yBottoms[pIdx][col] = cursor;
          yTops[pIdx][col] = cursor - h;
          cursor -= h;
        });
      } else {
        let cursor = PAD.t + plotH;
        PILLARS.forEach((p, pIdx) => {
          const val = buckets[col].by_pillar[p.id] || 0;
          const ratio = colTotal > 0 ? val / colTotal : 1 / PILLARS.length;
          const h = ratio * plotH;
          yBottoms[pIdx][col] = cursor;
          yTops[pIdx][col] = cursor - h;
          cursor -= h;
        });
      }
    }

    const layers = PILLARS.map((p, pIdx) => ({
      pillar: p,
      path: buildSmoothAreaPath(xs, yTops[pIdx], yBottoms[pIdx]),
      yTop: yTops[pIdx],
      yBottom: yBottoms[pIdx],
    }));

    return { xs, layers, maxTotal };
  }, [buckets, mode, plotH, plotW, PAD.l, PAD.t]);

  const activeBucketIdx = useMemo(() => {
    if (hoverIdx !== null) return hoverIdx;
    if (selectedBucketKey) {
      const found = buckets.findIndex((b) => b.key === selectedBucketKey);
      if (found >= 0) return found;
    }
    return buckets.length > 0 ? buckets.length - 1 : null;
  }, [hoverIdx, selectedBucketKey, buckets]);

  const activeBucket =
    activeBucketIdx !== null ? buckets[activeBucketIdx] : null;

  return (
    <div className="card-elevated rounded-2xl overflow-hidden">
      {/* Header & Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3">
        <div>
          <h2 className="font-serif-editorial text-[16px] font-semibold text-[var(--ink-primary)]">
            {l("研究方向潮汐流图", "Research Stream Momentum River")}
          </h2>
          <p className="text-[11.5px] text-[var(--ink-secondary)]">
            {l(
              "悬停检视各周期方向份额偏移，点击任意波峰或时间切片在右侧展开对应文献",
              "Hover to inspect directional share shifts; click any wave or time slice to inspect its papers"
            )}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {(selectedBucketKey || selectedPillar) && (
            <button
              type="button"
              onClick={() => onSelectSlice(null, null)}
              className="rounded-md border border-[var(--accent-terracotta)]/40 bg-[var(--accent-terracotta-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-terracotta)] hover:opacity-90"
            >
              {l("清除切片筛选 ×", "Clear Filter ×")}
            </button>
          )}

          <div className="inline-flex rounded-lg bg-[var(--bg-subtle)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMode("river")}
              className={`rounded-md px-2.5 py-1 transition-colors ${
                mode === "river"
                  ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                  : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              {l("潮汐体量", "Volume River")}
            </button>
            <button
              type="button"
              onClick={() => setMode("share")}
              className={`rounded-md px-2.5 py-1 transition-colors ${
                mode === "share"
                  ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                  : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              {l("方向占比 %", "Share %")}
            </button>
          </div>
        </div>
      </div>

      {/* Stream Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] px-5 py-2 text-xs">
        {PILLARS.map((p) => {
          const isPinned = selectedPillar === p.id;
          const pColor = pillarColor(p, isDark);
          return (
            <button
              key={p.id}
              type="button"
              onMouseEnter={() => setHoverPillar(p.id)}
              onMouseLeave={() => setHoverPillar(null)}
              onClick={() =>
                onSelectSlice(selectedBucketKey, isPinned ? null : p.id)
              }
              className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 transition-colors ${
                isPinned
                  ? "bg-[var(--bg-subtle)] font-semibold text-[var(--ink-primary)]"
                  : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <span
                className="h-2.5 w-2.5 rounded-xs"
                style={{ backgroundColor: pColor }}
              />
              <span>{locale === "zh" ? p.shortZh : p.shortEn}</span>
            </button>
          );
        })}
      </div>

      {/* SVG Streamgraph */}
      <div className="px-3 sm:px-5 pt-3 pb-1 bg-[var(--bg-surface)]">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto select-none overflow-visible"
          onMouseLeave={() => {
            setHoverIdx(null);
            setHoverPillar(null);
          }}
        >
          {geometry.xs.map((x, idx) => {
            const b = buckets[idx];
            const isSelected = selectedBucketKey === b.key;
            const isHovered = hoverIdx === idx;
            return (
              <g key={b.key}>
                <line
                  x1={x}
                  y1={PAD.t}
                  x2={x}
                  y2={H - PAD.b}
                  stroke={
                    isSelected
                      ? isDark
                        ? "#F28E6B"
                        : "#B85A3A"
                      : isDark
                      ? "#35342E"
                      : "#EAE6DC"
                  }
                  strokeWidth={isSelected ? 1.6 : 1}
                  strokeDasharray={isSelected ? undefined : "2 3"}
                />
                <text
                  x={x}
                  y={H - 12}
                  textAnchor="middle"
                  fill={
                    isSelected || isHovered
                      ? isDark
                        ? "#F5F3EC"
                        : "#161614"
                      : isDark
                      ? "#A6A295"
                      : "#7D7A71"
                  }
                  fontWeight={isSelected || isHovered ? 600 : 400}
                  fontSize="10.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {b.label}
                </text>
              </g>
            );
          })}

          {geometry.layers.map(({ pillar, path }) => {
            const activeP = hoverPillar || selectedPillar;
            const dimmed = activeP !== null && activeP !== pillar.id;
            return (
              <path
                key={pillar.id}
                d={path}
                fill={pillarColor(pillar, isDark)}
                fillOpacity={dimmed ? 0.2 : isDark ? 0.88 : 0.84}
                stroke={isDark ? "#1D1D1A" : "#FFFFFF"}
                strokeWidth={1.1}
                className="cursor-pointer transition-[fill-opacity,d] duration-250"
                onMouseEnter={() => setHoverPillar(pillar.id)}
                onClick={() => {
                  const targetBucket =
                    hoverIdx !== null ? buckets[hoverIdx]?.key || null : selectedBucketKey;
                  onSelectSlice(
                    targetBucket,
                    selectedPillar === pillar.id ? null : pillar.id
                  );
                }}
              />
            );
          })}

          {activeBucketIdx !== null && geometry.xs[activeBucketIdx] !== undefined && (
            <line
              x1={geometry.xs[activeBucketIdx]}
              y1={PAD.t - 4}
              x2={geometry.xs[activeBucketIdx]}
              y2={H - PAD.b + 4}
              stroke={isDark ? "#F5F3EC" : "#161614"}
              strokeWidth={1.3}
              pointerEvents="none"
            />
          )}

          {geometry.xs.map((x, idx) => {
            const sliceW = buckets.length > 1 ? plotW / (buckets.length - 1) : plotW;
            return (
              <rect
                key={`hit-${buckets[idx].key}`}
                x={x - sliceW / 2}
                y={PAD.t}
                width={sliceW}
                height={plotH}
                fill="transparent"
                className="cursor-pointer"
                onMouseEnter={() => setHoverIdx(idx)}
                onClick={() => {
                  const k = buckets[idx].key;
                  onSelectSlice(selectedBucketKey === k ? null : k, selectedPillar);
                }}
              />
            );
          })}
        </svg>
      </div>

      {/* Live Slice Readout Footer */}
      {activeBucket && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-2.5 text-xs">
          <div className="flex items-center gap-2 font-medium text-[var(--ink-primary)]">
            <span className="font-mono text-[var(--accent-terracotta)]">
              {locale === "zh" ? activeBucket.label_zh : activeBucket.label_en}
            </span>
            <span className="text-[var(--ink-muted)]">·</span>
            <span>
              {l(
                `共 ${activeBucket.total} 篇文献`,
                `${activeBucket.total} tracked works`
              )}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[var(--ink-secondary)]">
            {PILLARS.map((p) => {
              const c = activeBucket.by_pillar[p.id] || 0;
              const pct =
                activeBucket.total > 0
                  ? Math.round((c / activeBucket.total) * 100)
                  : 0;
              return (
                <span key={p.id} className="inline-flex items-center gap-1">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: pillarColor(p, isDark) }}
                  />
                  <span>
                    {c} ({pct}%)
                  </span>
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
