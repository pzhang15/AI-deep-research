"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpLeft,
  BookOpen,
  BookmarkPlus,
  Check,
  Compass,
  Lightbulb,
  Sparkles,
  Wrench,
} from "lucide-react";
import {
  apiFetch,
  OntologyEdge,
  OntologyEra,
  OntologyLane,
  OntologyNode,
  paperHref,
  ResearchNoteItem,
} from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { themeHex } from "@/lib/pillars";
import { DisplayEquationBlock, InlineMathText } from "./MarkdownMath";
import { ONTOLOGY_RELATION_META } from "./OntologyAtlasCanvas";

export interface OntologyNeighborLink {
  edge: OntologyEdge;
  node: OntologyNode;
}

export function OntologyDossierPanel({
  node,
  lane,
  era,
  upstreamLinks,
  downstreamLinks,
  onSelectNode,
}: {
  node: OntologyNode | null;
  lane: OntologyLane | undefined;
  era: OntologyEra | undefined;
  upstreamLinks: OntologyNeighborLink[];
  downstreamLinks: OntologyNeighborLink[];
  onSelectNode: (id: string) => void;
}) {
  const { locale, resolvedTheme, l } = useWorkbench();
  const isDark = resolvedTheme === "dark";
  const [savingNote, setSavingNote] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);

  if (!node) {
    return (
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3 text-xs text-[var(--ink-secondary)]">
        <div className="flex items-center gap-2 text-[var(--ink-primary)] font-medium">
          <Compass className="h-4 w-4 text-[var(--accent-terracotta)]" />
          <span>{l("选择任意 AI 工具原语开启深度拆解", "Select any AI tool primitive to inspect")}</span>
        </div>
        <p className="leading-relaxed">
          {l(
            "点击本体图谱中的任意节点（例如「InfoNCE 对比损失」、「Muon 谱正交化」或「TTT / Titans 在线神经记忆」），即可查看其核心数学更新律、本质去魅、关键特质、上下游思想脉络及工作台代表文献。",
            "Click any concept node in the ontology canvas (e.g. InfoNCE, Muon, or TTT / Titans) to inspect its canonical equation, essence demystification, properties, classical roots, and downstream derivatives."
          )}
        </p>
      </div>
    );
  }

  const name = locale === "zh" ? node.name_zh : node.name_en;
  const subtitle = locale === "zh" ? node.subtitle_zh : node.subtitle_en;
  const demystified = locale === "zh" ? node.demystified_zh : node.demystified_en;
  const role = locale === "zh" ? node.role_zh : node.role_en;
  const properties = locale === "zh" ? node.properties_zh : node.properties_en;
  const whyImportant = locale === "zh" ? node.why_important_zh : node.why_important_en;
  const limitations = locale === "zh" ? node.limitations_zh : node.limitations_en;
  const laneColor = lane ? themeHex(lane.hex, isDark) : "#7CB2EC";

  const handleSaveConceptToNotes = async () => {
    if (savingNote || noteSaved) return;
    setSavingNote(true);
    try {
      const firstPaperKey = node.linked_papers[0]?.canonical_key || null;
      const contentMd = [
        `> **本质去魅**：${demystified}`,
        "",
        "### 核心数学形式",
        `$$${node.formula}$$`,
        "",
        "### 核心作用与特质",
        role,
        "",
        ...properties.map((p) => `- ${p}`),
        "",
        "### 历史支点与局限",
        `- **为什么重要**：${whyImportant}`,
        `- **局限与下游推力**：${limitations}`,
      ].join("\n");

      await apiFetch<ResearchNoteItem>("/api/notes", {
        method: "POST",
        body: JSON.stringify({
          canonical_key: firstPaperKey,
          section_key: "ontology",
          anchor_quote: subtitle,
          title: l(`[本体卡片] ${node.name_zh}`, `[Ontology Card] ${node.name_en}`),
          content_md: contentMd,
          tags: [
            locale === "zh" ? "方法论本体" : "Ontology",
            lane ? (locale === "zh" ? lane.name_zh : lane.name_en) : "AI Tooling",
            node.short_en,
          ],
          is_pinned: false,
        }),
      });
      setNoteSaved(true);
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
      setTimeout(() => setNoteSaved(false), 3000);
    } finally {
      setSavingNote(false);
    }
  };

  return (
    <div className="space-y-4 pb-6">
      {/* 1. Identity Card */}
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="inline-flex items-center gap-1.5">
            {lane && (
              <span
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-medium"
                style={{
                  backgroundColor: `${laneColor}22`,
                  color: laneColor,
                }}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: laneColor }}
                />
                {locale === "zh" ? lane.name_zh : lane.name_en}
              </span>
            )}
            <span className="font-mono text-[var(--ink-secondary)]">
              {node.year_hint}
            </span>
          </div>

          {era && (
            <span className="font-mono text-[10.5px] text-[var(--ink-muted)]">
              {locale === "zh" ? era.short_zh : era.short_en}
            </span>
          )}
        </div>

        <div>
          <h2 className="font-serif-editorial text-lg font-semibold leading-snug text-[var(--ink-primary)]">
            {name}
          </h2>
          <p className="mt-1 text-xs text-[var(--ink-secondary)]">
            <InlineMathText text={subtitle} />
          </p>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          {node.is_modern_synthesis ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-terracotta-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent-terracotta)]">
              <Sparkles className="h-3 w-3" />
              {node.source_mode === "ai_evolved"
                ? l("AI 周度演化新节点", "AI-Evolved Synthesis")
                : l("现代多脉合流概念", "Modern Multi-Root Synthesis")}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-secondary)]">
              <Wrench className="h-3 w-3" />
              {l("基础方法论原语", "Foundational Researcher Primitive")}
            </span>
          )}

          <button
            type="button"
            onClick={handleSaveConceptToNotes}
            disabled={savingNote}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2.5 py-1 text-[11px] font-medium text-[var(--ink-primary)] hover:border-[var(--ink-primary)] transition-colors"
          >
            {noteSaved ? (
              <>
                <Check className="h-3 w-3 text-[#366857]" />
                <span>{l("已存入研究笔记", "Saved to Notes")}</span>
              </>
            ) : (
              <>
                <BookmarkPlus className="h-3 w-3 text-[var(--accent-terracotta)]" />
                <span>{l("存入研究笔记", "Save Concept Card")}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* 2. Essence Demystified Callout ("多数新概念并不新") */}
      <div className="rounded-xl border border-[var(--accent-terracotta)]/35 bg-[var(--accent-terracotta-soft)]/70 p-4 space-y-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-terracotta)]">
          <Lightbulb className="h-3.5 w-3.5" />
          <span>{l("本质去魅 · 经典思想拆解", "Essence Demystified")}</span>
        </div>
        <p className="text-[12.5px] leading-relaxed text-[var(--ink-primary)]">
          <InlineMathText text={demystified} />
        </p>
      </div>

      {/* 3. Canonical Mathematical Form */}
      {node.formula && (
        <div>
          <DisplayEquationBlock
            latex={node.formula}
            label={l("标准数学形式 / 更新算子", "Canonical Equation / Update Operator")}
          />
        </div>
      )}

      {/* 4. Role, Properties, Why Important, Limitations */}
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-4 text-xs">
        <div className="space-y-1.5">
          <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-secondary)]">
            {l("核心作用与机理解释", "Core Role & Mechanism")}
          </h3>
          <p className="text-[12.5px] leading-relaxed text-[var(--ink-body)]">
            <InlineMathText text={role} />
          </p>
        </div>

        <div className="border-t border-[var(--border-hairline)] pt-3 space-y-2">
          <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-secondary)]">
            {l("关键数学与工程特质", "Key Mathematical & Systems Properties")}
          </h3>
          <ul className="space-y-1.5">
            {properties.map((prop, idx) => (
              <li
                key={idx}
                className="flex items-start gap-2 text-[12px] leading-relaxed text-[var(--ink-body)]"
              >
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-terracotta)]" />
                <span>
                  <InlineMathText text={prop} />
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="border-t border-[var(--border-hairline)] pt-3 space-y-1.5">
          <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--accent-sage)]">
            {l("为什么重要 · 历史支点", "Why It Matters · Historical Fulcrum")}
          </h3>
          <p className="text-[12.5px] leading-relaxed text-[var(--ink-body)]">
            <InlineMathText text={whyImportant} />
          </p>
        </div>

        <div className="border-t border-[var(--border-hairline)] pt-3 space-y-1.5">
          <h3 className="inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--accent-amber)]">
            <AlertTriangle className="h-3 w-3" />
            <span>{l("固有边界与下游演进推力", "Bottleneck & Evolutionary Motivation")}</span>
          </h3>
          <p className="text-[12.5px] leading-relaxed text-[var(--ink-body)]">
            <InlineMathText text={limitations} />
          </p>
        </div>
      </div>

      {/* 5. Upstream Classical Roots */}
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--accent-slate)]">
            <ArrowUpLeft className="h-3.5 w-3.5" />
            {l(
              `上游思想源头 (${upstreamLinks.length})`,
              `Upstream Classical Roots (${upstreamLinks.length})`
            )}
          </span>
        </div>

        {upstreamLinks.length === 0 ? (
          <p className="text-xs text-[var(--ink-muted)]">
            {l(
              "这是本谱系中的第一性原理起点（公理/基础损失/基础算子），无更早前置节点。",
              "Foundational first-principles root in this ontology."
            )}
          </p>
        ) : (
          <div className="space-y-2">
            {upstreamLinks.map(({ edge, node: parent }) => {
              const rel = ONTOLOGY_RELATION_META[edge.relation];
              return (
                <button
                  key={edge.id}
                  type="button"
                  onClick={() => onSelectNode(parent.id)}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5 text-left hover:border-[var(--accent-slate)] transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--ink-primary)]">
                      ← {locale === "zh" ? parent.short_zh : parent.short_en}
                    </span>
                    <span className="rounded bg-[var(--accent-slate-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-slate)]">
                      {locale === "zh" ? rel.zh : rel.en}
                    </span>
                  </div>
                  <p className="text-[11.5px] leading-relaxed text-[var(--ink-secondary)]">
                    <InlineMathText
                      text={locale === "zh" ? edge.delta_zh : edge.delta_en}
                    />
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 6. Downstream Modern Derivatives */}
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--accent-sage)]">
            <ArrowDownRight className="h-3.5 w-3.5" />
            {l(
              `下游衍生与现代演化 (${downstreamLinks.length})`,
              `Downstream Derivatives (${downstreamLinks.length})`
            )}
          </span>
        </div>

        {downstreamLinks.length === 0 ? (
          <p className="text-xs text-[var(--ink-muted)]">
            {l(
              "当前处于 2025+ 最前沿合流节点，正在向下一代自演化与在线适应系统延伸。",
              "Currently at the 2025+ active frontier."
            )}
          </p>
        ) : (
          <div className="space-y-2">
            {downstreamLinks.map(({ edge, node: child }) => {
              const rel = ONTOLOGY_RELATION_META[edge.relation];
              return (
                <button
                  key={edge.id}
                  type="button"
                  onClick={() => onSelectNode(child.id)}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5 text-left hover:border-[var(--accent-sage)] transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--ink-primary)]">
                      {locale === "zh" ? child.short_zh : child.short_en} →
                    </span>
                    <span className="rounded bg-[var(--accent-sage-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-sage)]">
                      {locale === "zh" ? rel.zh : rel.en}
                    </span>
                  </div>
                  <p className="text-[11.5px] leading-relaxed text-[var(--ink-secondary)]">
                    <InlineMathText
                      text={locale === "zh" ? edge.delta_zh : edge.delta_en}
                    />
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 7. Linked Workbench Papers */}
      {node.linked_papers.length > 0 && (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-2.5">
          <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-secondary)]">
            <BookOpen className="h-3.5 w-3.5 text-[var(--accent-terracotta)]" />
            {l(
              `关联工作台代表文献 (${node.linked_papers.length})`,
              `Linked Workbench Papers (${node.linked_papers.length})`
            )}
          </span>
          <div className="space-y-2">
            {node.linked_papers.map((p) => (
              <Link
                key={p.canonical_key}
                href={paperHref(p.canonical_key)}
                className="block rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5 hover:border-[var(--accent-terracotta)] transition-colors"
              >
                <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--ink-secondary)]">
                  <span className="font-mono">{p.published_ym}</span>
                  {p.has_review && (
                    <span className="rounded bg-[var(--accent-sage-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-sage)]">
                      {l("含 AI 精读", "AI Deep Read")}
                    </span>
                  )}
                </div>
                <div className="mt-1 text-xs font-semibold text-[var(--ink-primary)] leading-snug">
                  {locale === "zh"
                    ? p.title_zh || p.title
                    : p.headline_en || p.title}
                </div>
                <div className="mt-0.5 text-[10.5px] text-[var(--ink-muted)] line-clamp-1">
                  {p.title}
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
