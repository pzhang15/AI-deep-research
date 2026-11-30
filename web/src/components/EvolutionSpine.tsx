"use client";

import Link from "next/link";
import { ArrowUpRight, BookOpen, GitCompare, Sparkles, X } from "lucide-react";
import { ArtifactItem, LineageEdgeItem, paperHref } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta, RELATION_META } from "@/lib/pillars";

export interface SpineStep {
  role: "ancestor" | "focus" | "descendant";
  node: ArtifactItem;
  incomingDeltas: LineageEdgeItem[];
}

const EXEMPLAR_SPOTLIGHTS = [
  {
    key: "arxiv:2501.00663",
    zh: "测试期神经长期记忆主线",
    en: "Test-Time Neural Long-Term Memory",
    chain: "Mamba / AlgoDistill → TTT / Gated DeltaNet → Titans",
  },
  {
    key: "arxiv:2502.16982",
    zh: "矩阵谱正交优化主线",
    en: "Matrix Spectral Orthogonal Optimization",
    chain: "μP / VeLO → SOAP → Muon",
  },
  {
    key: "arxiv:2503.14476",
    zh: "可验证强化学习与抗熵坍缩主线",
    en: "Verifiable RL & Entropy Control",
    chain: "ARC-AGI → DeepSeek-R1 → DAPO",
  },
  {
    key: "arxiv:2505.22954",
    zh: "程序搜索与代码自演化主线",
    en: "Program Search & Self-Modifying Agents",
    chain: "FunSearch → AI Scientist → Darwin Gödel",
  },
];

export function EvolutionSpine({
  focusNode,
  compareNode,
  spine,
  nodeMap,
  onSelectFocus,
  onClearCompare,
}: {
  focusNode: ArtifactItem | null;
  compareNode: ArtifactItem | null;
  spine: SpineStep[];
  nodeMap: Map<string, ArtifactItem>;
  onSelectFocus: (canonicalKey: string | null) => void;
  onClearCompare: () => void;
}) {
  const {
    locale,
    l,
    paperTitle,
    paperSubtopic,
    paperThesis,
    paperHighlights,
    edgeShortDelta,
    edgeFullDelta,
  } = useWorkbench();

  // Pairwise Mechanism Diff Mode (Shift + Click second node)
  if (focusNode && compareNode) {
    const hlA = paperHighlights(focusNode);
    const hlB = paperHighlights(compareNode);

    return (
      <div className="card-elevated rounded-2xl overflow-hidden flex flex-col max-h-[78vh]">
        <div className="flex items-start justify-between gap-2 border-b border-[#EAE6DC] bg-[#F5F7FA] px-5 py-3.5">
          <div>
            <div className="inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-wider text-[#3B5B7E]">
              <GitCompare className="h-3.5 w-3.5" />
              {l("双篇机制并排对照", "Pairwise Mechanism Diff")}
            </div>
            <h2 className="mt-0.5 font-serif-editorial text-[16px] font-semibold text-[#161614]">
              {focusNode.short_moniker} <span className="text-[#8A877E]">vs.</span>{" "}
              {compareNode.short_moniker}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClearCompare}
            className="rounded-md p-1 text-[#7D7A71] hover:bg-white hover:text-[#161614]"
            title={l("退出双篇对比", "Exit comparison")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Header Badges */}
          <div className="grid grid-cols-2 gap-3">
            {[focusNode, compareNode].map((item, idx) => (
              <div
                key={item.canonical_key}
                className={`rounded-xl border p-3 space-y-1 ${
                  idx === 0
                    ? "border-[#E3C8BC] bg-[#FFFDFB]"
                    : "border-[#C8D4E3] bg-[#F9FBFE]"
                }`}
              >
                <div className="font-mono text-[10.5px] text-[#7D7A71]">
                  {item.published_ym} · {paperSubtopic(item)}
                </div>
                <div className="font-serif-editorial text-sm font-semibold text-[#161614]">
                  {item.short_moniker}
                </div>
                <Link
                  href={paperHref(item.canonical_key)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#B85A3A] hover:underline"
                >
                  {l("打开精读", "Deep Read")}
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              </div>
            ))}
          </div>

          {/* Dimension 1: Bottleneck */}
          <div className="space-y-1.5">
            <div className="font-semibold text-[#161614]">
              {l("01 · 针对局限对比", "01 · Target Bottleneck")}
            </div>
            <div className="grid grid-cols-1 gap-2 rounded-xl bg-[#FAF8F4] p-3">
              <div>
                <strong className="text-[#B85A3A]">{focusNode.short_moniker}：</strong>
                <span className="text-[#4A4843] leading-relaxed">{hlA.bottleneck}</span>
              </div>
              <div className="border-t border-[#EAE6DC] pt-2">
                <strong className="text-[#3B5B7E]">{compareNode.short_moniker}：</strong>
                <span className="text-[#4A4843] leading-relaxed">{hlB.bottleneck}</span>
              </div>
            </div>
          </div>

          {/* Dimension 2: Mechanism Delta */}
          <div className="space-y-1.5">
            <div className="font-semibold text-[#161614]">
              {l("02 · 核心机制差异", "02 · Core Mechanism Delta")}
            </div>
            <div className="grid grid-cols-1 gap-2 rounded-xl bg-[#FAF8F4] p-3">
              <div>
                <strong className="text-[#B85A3A]">{focusNode.short_moniker}：</strong>
                <span className="text-[#2E2D2A] leading-relaxed">
                  {hlA.mechanism_delta}
                </span>
              </div>
              <div className="border-t border-[#EAE6DC] pt-2">
                <strong className="text-[#3B5B7E]">{compareNode.short_moniker}：</strong>
                <span className="text-[#2E2D2A] leading-relaxed">
                  {hlB.mechanism_delta}
                </span>
              </div>
            </div>
          </div>

          {/* Dimension 3: Empirical Verdict */}
          <div className="space-y-1.5">
            <div className="font-semibold text-[#161614]">
              {l("03 · 实证表现与边界", "03 · Empirical Verdict & Trade-offs")}
            </div>
            <div className="grid grid-cols-1 gap-2 rounded-xl bg-[#FAF8F4] p-3">
              <div>
                <strong className="text-[#B85A3A]">{focusNode.short_moniker}：</strong>
                <span className="text-[#4A4843] leading-relaxed">
                  {hlA.empirical_verdict}
                </span>
              </div>
              <div className="border-t border-[#EAE6DC] pt-2">
                <strong className="text-[#3B5B7E]">{compareNode.short_moniker}：</strong>
                <span className="text-[#4A4843] leading-relaxed">
                  {hlB.empirical_verdict}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!focusNode) {
    return (
      <div className="card-elevated rounded-2xl p-5 space-y-5">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-widest text-[#B85A3A]">
            <Sparkles className="h-3 w-3" />
            {l("演化脊柱导航", "Evolution Spine")}
          </div>
          <h2 className="font-serif-editorial text-lg font-semibold text-[#161614]">
            {l("点击任一论文站点，拉直整条演化链", "Click Any Node to Unroll Its Causal Spine")}
          </h2>
          <p className="text-xs leading-relaxed text-[#6B6961]">
            {l(
              "点选画布节点后，此处将按时间顺序展示从源头奠基到后续衍生的每一步机制跃迁（Δ）；按住 Shift 点击第二节点可开启双篇机制对比。",
              "Select any station on the canvas to trace every mechanism delta from foundational origins to descendants, or Shift+Click a second node to compare."
            )}
          </p>
        </div>

        <div className="space-y-2 border-t border-[#EAE6DC] pt-4">
          <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#8A877E]">
            {l("典型演化主线一键聚焦", "Featured Lineage Spines")}
          </div>
          {EXEMPLAR_SPOTLIGHTS.map((ex) => {
            if (!nodeMap.has(ex.key)) return null;
            return (
              <button
                key={ex.key}
                type="button"
                onClick={() => onSelectFocus(ex.key)}
                className="w-full rounded-xl border border-[#ECE8DE] bg-[#FCFBF8] p-3 text-left hover:border-[#B85A3A] hover:bg-white transition-colors space-y-1"
              >
                <div className="text-xs font-semibold text-[#161614]">
                  {locale === "zh" ? ex.zh : ex.en}
                </div>
                <div className="font-mono text-[10.5px] text-[#7D7A71]">
                  {ex.chain}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const focusHl = paperHighlights(focusNode);

  return (
    <div className="card-elevated rounded-2xl overflow-hidden flex flex-col max-h-[76vh]">
      <div className="flex items-start justify-between gap-2 border-b border-[#EAE6DC] bg-[#F7F4EC]/80 px-5 py-3.5">
        <div>
          <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#B85A3A]">
            {l(`因果演化链 · ${spine.length} 个站点`, `Causal Spine · ${spine.length} Nodes`)}
          </div>
          <h2 className="mt-0.5 font-serif-editorial text-[16px] font-semibold text-[#161614]">
            {focusNode.short_moniker}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => onSelectFocus(null)}
          title={l("取消节点聚焦", "Clear node spotlight")}
          className="rounded-md p-1 text-[#7D7A71] hover:bg-white hover:text-[#161614]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-1">
        {spine.map((step, idx) => {
          const { node, role, incomingDeltas } = step;
          const pm = getPillarMeta(node.primary_pillar);
          const isFocus = role === "focus";

          return (
            <div key={node.canonical_key} className="space-y-1">
              {idx > 0 && incomingDeltas.length > 0 && (
                <div className="ml-4 border-l-2 border-dashed border-[#D8D3C6] pl-4 py-2 space-y-1.5">
                  {incomingDeltas.map((ed) => {
                    const srcNode = nodeMap.get(ed.from_key);
                    const relMeta =
                      RELATION_META[ed.relation_type] || RELATION_META.extends;
                    return (
                      <div
                        key={ed.id}
                        className="rounded-lg bg-[#F5F1E8] px-3 py-2 text-[11.5px] leading-relaxed text-[#3A3935]"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#7D7A71]">
                          <span>
                            {l("自 ", "From ")}
                            {srcNode?.short_moniker || ed.from_key} →
                          </span>
                          <span className="text-[#B85A3A]">
                            {locale === "zh" ? relMeta.badgeZh : relMeta.badgeEn}
                          </span>
                        </div>
                        <div className="mt-0.5 font-medium text-[#161614]">
                          Δ {edgeShortDelta(ed)}
                        </div>
                        <p className="mt-0.5 text-[11px] text-[#5A5852]">
                          {edgeFullDelta(ed)}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}

              {idx > 0 && incomingDeltas.length === 0 && (
                <div className="ml-4 h-3 border-l border-[#E6E2D6]" />
              )}

              <div
                onClick={() => {
                  if (!isFocus) onSelectFocus(node.canonical_key);
                }}
                className={`rounded-xl border p-3.5 transition-colors ${
                  isFocus
                    ? "border-[#B85A3A] bg-[#FFFDFB] shadow-[0_2px_10px_rgba(184,90,58,0.08)]"
                    : "border-[#E8E4D9] bg-white hover:border-[#C7C2B4] cursor-pointer"
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: pm.hex }}
                    />
                    <span className="font-mono text-[#6B6961]">
                      {node.published_ym}
                    </span>
                    <span className="text-[#8A877E]">
                      · {locale === "zh" ? pm.shortZh : pm.shortEn}
                    </span>
                  </span>

                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                      isFocus
                        ? "bg-[#B85A3A] text-white"
                        : role === "ancestor"
                        ? "bg-[#F3EFE6] text-[#5A5852]"
                        : "bg-[#EEF2F6] text-[#3B5B7E]"
                    }`}
                  >
                    {isFocus
                      ? l("当前焦点", "Focused")
                      : role === "ancestor"
                      ? l("上游前驱", "Ancestor")
                      : l("下游衍生", "Descendant")}
                  </span>
                </div>

                <h3 className="mt-1.5 font-serif-editorial text-[14px] font-semibold leading-snug text-[#161614]">
                  {node.short_moniker}
                  <span className="font-normal text-[#5A5852]">
                    {" "}
                    — {paperTitle(node)}
                  </span>
                </h3>

                <p className="mt-1 text-xs leading-relaxed text-[#4E4C47]">
                  {isFocus ? focusHl.mechanism_delta : paperThesis(node)}
                </p>

                <div className="mt-2.5 flex items-center justify-between pt-1 text-[11px]">
                  <span className="text-[#8A877E]">{paperSubtopic(node)}</span>
                  <Link
                    href={paperHref(node.canonical_key)}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-1 font-medium text-[#161614] hover:text-[#B85A3A]"
                  >
                    <BookOpen className="h-3 w-3" />
                    <span>
                      {node.has_review
                        ? l("阅读精读", "Read Monograph")
                        : l("进入精读室", "Deep Read")}
                    </span>
                    <ArrowUpRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
