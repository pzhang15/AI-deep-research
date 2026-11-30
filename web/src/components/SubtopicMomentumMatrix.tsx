"use client";

import { ConvergenceCell, PulseBucket, SubtopicMomentumRow } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta, PILLARS } from "@/lib/pillars";

interface SubtopicMomentumMatrixProps {
  buckets: PulseBucket[];
  subtopics: SubtopicMomentumRow[];
  convergence: ConvergenceCell[];
  selectedSubtopicId: string | null;
  selectedBridge: { a: string; b: string } | null;
  onSelectSubtopic: (subtopicId: string | null, bucketKey?: string | null) => void;
  onSelectBridge: (a: string, b: string) => void;
}

function Sparkline({ counts, hex }: { counts: number[]; hex: string }) {
  const max = Math.max(1, ...counts);
  const w = 52;
  const h = 16;
  const pts = counts
    .map((v, i) => {
      const x = counts.length === 1 ? w / 2 : (i / (counts.length - 1)) * w;
      const y = h - 2 - (v / max) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-13 h-4 shrink-0 overflow-visible">
      <polyline
        fill="none"
        stroke={hex}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
}

export function SubtopicMomentumMatrix({
  buckets,
  subtopics,
  convergence,
  selectedSubtopicId,
  selectedBridge,
  onSelectSubtopic,
  onSelectBridge,
}: SubtopicMomentumMatrixProps) {
  const { locale, l } = useWorkbench();

  const maxCell = Math.max(
    1,
    ...subtopics.flatMap((r) => r.counts)
  );

  const maxOffDiag = Math.max(
    1,
    ...convergence.filter((c) => !c.is_diagonal).map((c) => c.count)
  );

  const trendBadge = (trend: SubtopicMomentumRow["trend"]) => {
    switch (trend) {
      case "surging":
        return {
          text: l("显著升温", "Surging"),
          cls: "bg-[#FBF1EC] text-[#B85A3A] border-[#E6C8BA]",
        };
      case "rising":
        return {
          text: l("稳步上升", "Rising"),
          cls: "bg-[#EDF3F0] text-[#366857] border-[#C9DDD4]",
        };
      case "cooling":
        return {
          text: l("近期回落", "Cooling"),
          cls: "bg-[#F3EFE6] text-[#7D7A71] border-[#E2DDD0]",
        };
      default:
        return {
          text: l("持续活跃", "Steady"),
          cls: "bg-[#F5F3EE] text-[#4A4843] border-[#E5E1D6]",
        };
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
      {/* Left 7 Cols: 12-Subtopic Weekly Velocity Horizon Matrix */}
      <div className="xl:col-span-7 card-elevated rounded-2xl overflow-hidden">
        <div className="border-b border-[#EAE6DC] bg-[#F7F4EC]/75 px-5 py-3">
          <h2 className="font-serif-editorial text-[16px] font-semibold text-[#161614]">
            {l("细分课题升温脉冲矩阵", "Subtopic Velocity Horizon Matrix")}
          </h2>
          <p className="text-[11.5px] text-[#6B6961]">
            {l(
              "按近期活跃斜率排序的 12 个具体子方向，点击任一课题行或周期热力格筛选对应论文",
              "12 granular research subtopics ranked by momentum slope; click any row or cell to filter papers"
            )}
          </p>
        </div>

        <div className="overflow-x-auto p-4">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="text-[10px] font-mono text-[#8A877E]">
                <th className="pb-2 text-left font-normal">
                  {l("细分研究课题", "Subtopic")}
                </th>
                {buckets.map((b) => (
                  <th key={b.key} className="pb-2 px-0.5 text-center font-normal">
                    {b.label}
                  </th>
                ))}
                <th className="pb-2 pl-3 text-right font-normal">
                  {l("趋势", "Trend")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2EFE7]">
              {subtopics.map((row) => {
                const pm = getPillarMeta(row.pillar);
                const badge = trendBadge(row.trend);
                const activeRow = selectedSubtopicId === row.subtopic_id;

                return (
                  <tr
                    key={row.subtopic_id}
                    onClick={() =>
                      onSelectSubtopic(
                        activeRow ? null : row.subtopic_id,
                        null
                      )
                    }
                    className={`cursor-pointer transition-colors ${
                      activeRow ? "bg-[#F7F2E8]" : "hover:bg-[#FAF8F4]"
                    }`}
                  >
                    <td className="py-2 pr-3">
                      <div className="flex items-center gap-2 min-w-[155px]">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: pm.hex }}
                        />
                        <span className="font-medium text-[#161614] truncate">
                          {locale === "zh" ? row.label_zh : row.label_en}
                        </span>
                      </div>
                    </td>

                    {row.counts.map((cnt, cIdx) => {
                      const intensity = cnt > 0 ? 0.18 + (cnt / maxCell) * 0.75 : 0;
                      return (
                        <td
                          key={`${row.subtopic_id}-${cIdx}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectSubtopic(row.subtopic_id, buckets[cIdx]?.key || null);
                          }}
                          title={`${locale === "zh" ? row.label_zh : row.label_en} · ${buckets[cIdx]?.label}: ${cnt}`}
                          className="p-0.5 text-center"
                        >
                          <div
                            className="mx-auto flex h-6 w-6 items-center justify-center rounded-sm font-mono text-[10px] transition-transform hover:scale-110"
                            style={{
                              backgroundColor:
                                cnt > 0 ? pm.hex : "#F5F2EA",
                              opacity: cnt > 0 ? intensity : 0.65,
                              color: intensity > 0.55 ? "#FFFFFF" : "#161614",
                            }}
                          >
                            {cnt > 0 ? cnt : ""}
                          </div>
                        </td>
                      );
                    })}

                    <td className="py-2 pl-3 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <Sparkline counts={row.counts} hex={pm.hex} />
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] whitespace-nowrap ${badge.cls}`}
                        >
                          {badge.text}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Right 5 Cols: 5x5 Cross-Stream Convergence Matrix */}
      <div className="xl:col-span-5 card-elevated rounded-2xl overflow-hidden">
        <div className="border-b border-[#EAE6DC] bg-[#F7F4EC]/75 px-5 py-3">
          <h2 className="font-serif-editorial text-[16px] font-semibold text-[#161614]">
            {l("跨脉络思想合流矩阵", "Cross-Stream Convergence Matrix")}
          </h2>
          <p className="text-[11.5px] text-[#6B6961]">
            {l(
              "非对角线高亮近期同时横跨两条研究脉络的交叉桥接文献数",
              "Off-diagonal cells highlight works bridging two distinct research streams"
            )}
          </p>
        </div>

        <div className="p-5 space-y-4">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr>
                  <th className="p-1.5" />
                  {PILLARS.map((p) => (
                    <th
                      key={p.id}
                      className="p-1.5 text-center font-medium text-[11px] text-[#5A5852]"
                    >
                      {locale === "zh" ? p.shortZh.slice(0, 2) : p.shortEn.slice(0, 4)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {PILLARS.map((rowP) => (
                  <tr key={rowP.id}>
                    <td className="pr-2 py-1 text-[11.5px] font-medium text-[#2E2D2A] whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: rowP.hex }}
                        />
                        {locale === "zh" ? rowP.shortZh : rowP.shortEn}
                      </span>
                    </td>
                    {PILLARS.map((colP) => {
                      const cell = convergence.find(
                        (c) => c.row_pillar === rowP.id && c.col_pillar === colP.id
                      );
                      const count = cell?.count || 0;
                      const isDiag = rowP.id === colP.id;
                      const isSelected =
                        selectedBridge &&
                        ((selectedBridge.a === rowP.id && selectedBridge.b === colP.id) ||
                          (selectedBridge.a === colP.id && selectedBridge.b === rowP.id));

                      const bg = isDiag
                        ? "#EFECE3"
                        : count > 0
                        ? `rgba(184, 90, 58, ${0.14 + (count / maxOffDiag) * 0.68})`
                        : "#FAF8F4";

                      return (
                        <td key={colP.id} className="p-1 text-center">
                          <button
                            type="button"
                            onClick={() => onSelectBridge(rowP.id, colP.id)}
                            className={`flex h-10 w-full items-center justify-center rounded-lg border font-mono text-xs transition-all ${
                              isSelected
                                ? "border-[#161614] ring-1 ring-[#161614]"
                                : "border-[#EAE6DC] hover:border-[#B85A3A]"
                            }`}
                            style={{
                              backgroundColor: bg,
                              color:
                                !isDiag && count / maxOffDiag > 0.55
                                  ? "#FFFFFF"
                                  : "#161614",
                            }}
                          >
                            {count}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-xl bg-[#FAF8F4] border border-[#ECE8DE] px-3.5 py-2.5 text-[11.5px] leading-relaxed text-[#5A5852]">
            {l(
              "提示：对角线数字代表各脉络主文献总数；非对角线陶土色越深，代表两个方向正在发生越频繁的机制嫁接与联合建模。",
              "Diagonal cells show total primary works per stream; warmer off-diagonal cells reveal active cross-pollination between two streams."
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
