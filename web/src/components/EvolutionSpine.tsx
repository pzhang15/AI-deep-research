"use client";

import Link from "next/link";
import { ArrowUpRight, BookOpen, Sparkles, X } from "lucide-react";
import { ArtifactItem, LineageEdgeItem, paperHref } from "@/lib/api";
import { getPillarMeta, RELATION_META } from "@/lib/pillars";

export interface SpineStep {
  role: "ancestor" | "focus" | "descendant";
  node: ArtifactItem;
  incomingDeltas: LineageEdgeItem[];
}

const EXEMPLAR_SPOTLIGHTS = [
  {
    key: "arxiv:2501.00663",
    title: "测试期神经长期记忆主线",
    chain: "Mamba / AlgoDistill → TTT / Gated DeltaNet → Titans",
  },
  {
    key: "arxiv:2502.16982",
    title: "矩阵谱正交优化主线",
    chain: "μP / VeLO → SOAP → Muon",
  },
  {
    key: "arxiv:2503.14476",
    title: "可验证强化学习与抗熵坍缩主线",
    chain: "ARC-AGI → DeepSeek-R1 → DAPO",
  },
  {
    key: "arxiv:2505.22954",
    title: "程序搜索与代码自演化主线",
    chain: "FunSearch → AI Scientist → Darwin Gödel",
  },
];

export function EvolutionSpine({
  focusNode,
  spine,
  nodeMap,
  onSelectFocus,
}: {
  focusNode: ArtifactItem | null;
  spine: SpineStep[];
  nodeMap: Map<string, ArtifactItem>;
  onSelectFocus: (canonicalKey: string | null) => void;
}) {
  if (!focusNode) {
    return (
      <aside className="card-elevated rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-widest text-[#B85A3A]">
            <Sparkles className="h-3 w-3" />
            Evolution Spine
          </div>
          <h2 className="font-serif-editorial text-lg font-semibold text-[#161614]">
            选择任一节点，拉直整条学术演化链
          </h2>
          <p className="text-xs leading-relaxed text-[#6B6961]">
            全局泳道图展示发表时间与跨领域桥梁；点击任意节点后，此处将按时间顺序展开该工作从理论源头到后续衍生的每一步机制跃迁（Δ）。
          </p>
        </div>

        <div className="space-y-2 border-t border-[#EAE6DC] pt-4">
          <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#8A877E]">
            推荐典型主线一键溯源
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
                  {ex.title}
                </div>
                <div className="font-mono text-[10.5px] text-[#7D7A71]">
                  {ex.chain}
                </div>
              </button>
            );
          })}
        </div>
      </aside>
    );
  }

  return (
    <aside className="card-elevated rounded-2xl overflow-hidden flex flex-col max-h-[75vh]">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-[#EAE6DC] bg-[#F7F4EC]/80 px-5 py-3.5">
        <div>
          <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#B85A3A]">
            演化脊柱溯源 · {spine.length} 代节点
          </div>
          <h2 className="mt-0.5 font-serif-editorial text-[16.5px] font-semibold text-[#161614]">
            以《{focusNode.short_moniker}》为中心的因果脉络
          </h2>
        </div>
        <button
          type="button"
          onClick={() => onSelectFocus(null)}
          title="退出单点聚光灯"
          className="rounded-md p-1 text-[#7D7A71] hover:bg-white hover:text-[#161614]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Linear Chronological Evolution Steps */}
      <div className="flex-1 overflow-y-auto p-5 space-y-1">
        {spine.map((step, idx) => {
          const { node, role, incomingDeltas } = step;
          const pm = getPillarMeta(node.primary_pillar);
          const isFocus = role === "focus";

          return (
            <div key={node.canonical_key} className="space-y-1">
              {/* Incoming Mechanism Delta Connector(s) */}
              {idx > 0 && incomingDeltas.length > 0 && (
                <div className="ml-4 border-l-2 border-dashed border-[#D8D3C6] pl-4 py-2 space-y-1.5">
                  {incomingDeltas.map((ed) => {
                    const srcNode = nodeMap.get(ed.from_key);
                    const relMeta = RELATION_META[ed.relation_type] || RELATION_META.extends;
                    return (
                      <div
                        key={ed.id}
                        className="rounded-lg bg-[#F5F1E8] px-3 py-2 text-[11.5px] leading-relaxed text-[#3A3935]"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#7D7A71]">
                          <span>
                            自 {srcNode?.short_moniker || ed.from_key} →
                          </span>
                          <span className="text-[#B85A3A]">{relMeta.badge}</span>
                        </div>
                        <div className="mt-0.5 font-medium text-[#161614]">
                          Δ {ed.mechanism_delta_short}
                        </div>
                        <p className="mt-0.5 text-[11px] text-[#5A5852]">
                          {ed.delta_summary}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}

              {idx > 0 && incomingDeltas.length === 0 && (
                <div className="ml-4 h-3 border-l border-[#E6E2D6]" />
              )}

              {/* Step Paper Card */}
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
                    <span className="text-[#8A877E]">· {pm.short}</span>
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
                    {isFocus ? "当前聚焦" : role === "ancestor" ? "上游前驱" : "下游衍生"}
                  </span>
                </div>

                <h3 className="mt-1.5 font-serif-editorial text-[14.5px] font-semibold leading-snug text-[#161614]">
                  {node.short_moniker}
                  <span className="font-normal text-[#5A5852]">
                    {" "}
                    — {node.title}
                  </span>
                </h3>

                <p className="mt-1 text-xs leading-relaxed text-[#4E4C47]">
                  {isFocus
                    ? node.highlights.mechanism_delta
                    : node.tldr_zh || node.summary_text}
                </p>

                <div className="mt-2.5 flex items-center justify-between pt-1 text-[11px]">
                  <span className="text-[#8A877E]">{node.subtopic}</span>
                  <Link
                    href={paperHref(node.canonical_key)}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-1 font-medium text-[#161614] hover:text-[#B85A3A]"
                  >
                    <BookOpen className="h-3 w-3" />
                    <span>{node.has_review ? "阅读精读" : "进入细读室"}</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
