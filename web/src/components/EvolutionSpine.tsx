"use client";

import Link from "next/link";
import { ArrowUpRight, BookOpen, GitCompare, Sparkles, X } from "lucide-react";
import { ArtifactItem, LineageEdgeItem, paperHref } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta, pillarColor, RELATION_META } from "@/lib/pillars";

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
    resolvedTheme,
    l,
    paperTitle,
    paperSubtopic,
    paperThesis,
    paperHighlights,
    edgeShortDelta,
    edgeFullDelta,
  } = useWorkbench();
  const isDark = resolvedTheme === "dark";

  // Pairwise Mechanism Diff Mode (Shift + Click second node)
  if (focusNode && compareNode) {
    const hlA = paperHighlights(focusNode);
    const hlB = paperHighlights(compareNode);

    return (
      <div className="card-elevated rounded-2xl overflow-hidden flex flex-col">
        <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-3.5">
          <div>
            <div className="inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-wider text-[var(--accent-slate)]">
              <GitCompare className="h-3.5 w-3.5" />
              {l("双篇机制并排对照", "Pairwise Mechanism Diff")}
            </div>
            <h2 className="mt-0.5 font-serif-editorial text-[16px] font-semibold text-[var(--ink-primary)]">
              {focusNode.short_moniker}{" "}
              <span className="text-[var(--ink-muted)]">vs.</span>{" "}
              {compareNode.short_moniker}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClearCompare}
            className="rounded-md p-1 text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
            title={l("退出双篇对比", "Exit comparison")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-xs">
          {/* Header Badges */}
          <div className="grid grid-cols-2 gap-3">
            {[focusNode, compareNode].map((item, idx) => (
              <div
                key={item.canonical_key}
                className={`rounded-xl border p-3 space-y-1 ${
                  idx === 0
                    ? "border-[var(--accent-terracotta)]/40 bg-[var(--accent-terracotta-soft)]"
                    : "border-[var(--accent-slate)]/40 bg-[var(--accent-slate-soft)]"
                }`}
              >
                <div className="font-mono text-[10.5px] text-[var(--ink-secondary)]">
                  {item.published_ym} · {paperSubtopic(item)}
                </div>
                <div className="font-serif-editorial text-sm font-semibold text-[var(--ink-primary)]">
                  {item.short_moniker}
                </div>
                <Link
                  href={paperHref(item.canonical_key)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-terracotta)] hover:underline"
                >
                  {l("打开精读", "Deep Read")}
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              </div>
            ))}
          </div>

          {/* Dimension 1: Bottleneck */}
          <div className="space-y-1.5">
            <div className="font-semibold text-[var(--ink-primary)]">
              {l("01 · 针对局限对比", "01 · Target Bottleneck")}
            </div>
            <div className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
              <div>
                <strong className="text-[var(--accent-terracotta)]">
                  {focusNode.short_moniker}：
                </strong>
                <span className="text-[var(--ink-body)] leading-relaxed">
                  {hlA.bottleneck}
                </span>
              </div>
              <div className="border-t border-[var(--border-hairline)] pt-2">
                <strong className="text-[var(--accent-slate)]">
                  {compareNode.short_moniker}：
                </strong>
                <span className="text-[var(--ink-body)] leading-relaxed">
                  {hlB.bottleneck}
                </span>
              </div>
            </div>
          </div>

          {/* Dimension 2: Mechanism Delta */}
          <div className="space-y-1.5">
            <div className="font-semibold text-[var(--ink-primary)]">
              {l("02 · 核心机制差异", "02 · Core Mechanism Delta")}
            </div>
            <div className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
              <div>
                <strong className="text-[var(--accent-terracotta)]">
                  {focusNode.short_moniker}：
                </strong>
                <span className="text-[var(--ink-body)] leading-relaxed">
                  {hlA.mechanism_delta}
                </span>
              </div>
              <div className="border-t border-[var(--border-hairline)] pt-2">
                <strong className="text-[var(--accent-slate)]">
                  {compareNode.short_moniker}：
                </strong>
                <span className="text-[var(--ink-body)] leading-relaxed">
                  {hlB.mechanism_delta}
                </span>
              </div>
            </div>
          </div>

          {/* Dimension 3: Empirical Verdict */}
          <div className="space-y-1.5">
            <div className="font-semibold text-[var(--ink-primary)]">
              {l("03 · 实证表现与边界", "03 · Empirical Verdict & Trade-offs")}
            </div>
            <div className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
              <div>
                <strong className="text-[var(--accent-terracotta)]">
                  {focusNode.short_moniker}：
                </strong>
                <span className="text-[var(--ink-body)] leading-relaxed">
                  {hlA.empirical_verdict}
                </span>
              </div>
              <div className="border-t border-[var(--border-hairline)] pt-2">
                <strong className="text-[var(--accent-slate)]">
                  {compareNode.short_moniker}：
                </strong>
                <span className="text-[var(--ink-body)] leading-relaxed">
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
          <div className="inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-widest text-[var(--accent-terracotta)]">
            <Sparkles className="h-3 w-3" />
            {l("演化脊柱导航", "Evolution Spine")}
          </div>
          <h2 className="font-serif-editorial text-lg font-semibold text-[var(--ink-primary)]">
            {l(
              "点击任一论文站点，拉直整条演化链",
              "Click Any Node to Unroll Its Causal Spine"
            )}
          </h2>
          <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
            {l(
              "点选画布节点后，此处将按时间顺序展示从源头奠基到后续衍生的每一步机制跃迁（Δ）；按住 Shift 点击第二节点可开启双篇机制对比。",
              "Select any station on the canvas to trace every mechanism delta from foundational origins to descendants, or Shift+Click a second node to compare."
            )}
          </p>
        </div>

        <div className="space-y-2 border-t border-[var(--border-hairline)] pt-4">
          <div className="font-mono text-[10.5px] uppercase tracking-wider text-[var(--ink-muted)]">
            {l("典型演化主线一键聚焦", "Featured Lineage Spines")}
          </div>
          {EXEMPLAR_SPOTLIGHTS.map((ex) => {
            if (!nodeMap.has(ex.key)) return null;
            return (
              <button
                key={ex.key}
                type="button"
                onClick={() => onSelectFocus(ex.key)}
                className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-left hover:border-[var(--accent-terracotta)] hover:bg-[var(--bg-hover)] transition-colors space-y-1"
              >
                <div className="text-xs font-semibold text-[var(--ink-primary)]">
                  {locale === "zh" ? ex.zh : ex.en}
                </div>
                <div className="font-mono text-[10.5px] text-[var(--ink-secondary)]">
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
    <div className="card-elevated rounded-2xl overflow-hidden flex flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-3.5">
        <div>
          <div className="font-mono text-[10.5px] uppercase tracking-wider text-[var(--accent-terracotta)]">
            {l(
              `因果演化链 · ${spine.length} 个站点`,
              `Causal Spine · ${spine.length} Nodes`
            )}
          </div>
          <h2 className="mt-0.5 font-serif-editorial text-[16px] font-semibold text-[var(--ink-primary)]">
            {focusNode.short_moniker}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => onSelectFocus(null)}
          title={l("取消节点聚焦", "Clear node spotlight")}
          className="rounded-md p-1 text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="p-4 space-y-1">
        {spine.map((step, idx) => {
          const { node, role, incomingDeltas } = step;
          const pm = getPillarMeta(node.primary_pillar);
          const pColor = pillarColor(pm, isDark);
          const isFocus = role === "focus";

          return (
            <div key={node.canonical_key} className="space-y-1">
              {idx > 0 && incomingDeltas.length > 0 && (
                <div className="ml-4 border-l-2 border-dashed border-[var(--border-strong)] pl-4 py-2 space-y-1.5">
                  {incomingDeltas.map((ed) => {
                    const srcNode = nodeMap.get(ed.from_key);
                    const relMeta =
                      RELATION_META[ed.relation_type] || RELATION_META.extends;
                    return (
                      <div
                        key={ed.id}
                        className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-[11.5px] leading-relaxed"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[var(--ink-secondary)]">
                          <span>
                            {l("自 ", "From ")}
                            {srcNode?.short_moniker || ed.from_key} →
                          </span>
                          <span className="font-semibold text-[var(--accent-terracotta)]">
                            {locale === "zh" ? relMeta.badgeZh : relMeta.badgeEn}
                          </span>
                        </div>
                        <div className="mt-0.5 font-semibold text-[var(--ink-primary)]">
                          Δ {edgeShortDelta(ed)}
                        </div>
                        <p className="mt-0.5 text-[11px] text-[var(--ink-body)]">
                          {edgeFullDelta(ed)}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}

              {idx > 0 && incomingDeltas.length === 0 && (
                <div className="ml-4 h-3 border-l border-[var(--border-hairline)]" />
              )}

              <div
                onClick={() => {
                  if (!isFocus) onSelectFocus(node.canonical_key);
                }}
                className={`rounded-xl border p-3.5 transition-colors ${
                  isFocus
                    ? "border-[var(--accent-terracotta)] bg-[var(--accent-terracotta-soft)] shadow-xs"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] cursor-pointer"
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: pColor }}
                    />
                    <span className="font-mono text-[var(--ink-secondary)]">
                      {node.published_ym}
                    </span>
                    <span className="text-[var(--ink-muted)]">
                      · {locale === "zh" ? pm.shortZh : pm.shortEn}
                    </span>
                  </span>

                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                      isFocus
                        ? "bg-[var(--accent-terracotta)] text-[#161614] dark:text-[#161614]"
                        : role === "ancestor"
                        ? "bg-[var(--bg-subtle)] text-[var(--ink-body)]"
                        : "bg-[var(--accent-slate-soft)] text-[var(--accent-slate)]"
                    }`}
                    style={isFocus ? { color: isDark ? "#141412" : "#FFFFFF" } : undefined}
                  >
                    {isFocus
                      ? l("当前焦点", "Focused")
                      : role === "ancestor"
                      ? l("上游前驱", "Ancestor")
                      : l("下游衍生", "Descendant")}
                  </span>
                </div>

                <h3 className="mt-1.5 font-serif-editorial text-[14px] font-semibold leading-snug text-[var(--ink-primary)]">
                  {node.short_moniker}
                  <span className="font-normal text-[var(--ink-secondary)]">
                    {" "}
                    — {paperTitle(node)}
                  </span>
                </h3>

                <p className="mt-1 text-xs leading-relaxed text-[var(--ink-body)]">
                  {isFocus ? focusHl.mechanism_delta : paperThesis(node)}
                </p>

                <div className="mt-2.5 flex items-center justify-between pt-1 text-[11px]">
                  <span className="text-[var(--ink-muted)]">
                    {paperSubtopic(node)}
                  </span>
                  <Link
                    href={paperHref(node.canonical_key)}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-1 font-medium text-[var(--accent-terracotta)] hover:underline"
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
