"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Bookmark,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  GitFork,
  NotebookPen,
  Plus,
  Sparkles,
  Tag,
} from "lucide-react";
import { ArtifactItem, paperHref } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import {
  getPillarMeta,
  RELATION_META,
  ROLE_META,
} from "@/lib/pillars";
import { InlineMathText } from "./MarkdownMath";

interface PaperHighlightsPanelProps {
  paper: ArtifactItem | null;
  onSelectNeighbor: (canonicalKey: string) => void;
  onToggleBookmark: (canonicalKey: string) => void;
  onClickTag?: (tagId: string) => void;
  onUpdateCustomTags?: (canonicalKey: string, nextTags: string[]) => Promise<void>;
}

export function PaperHighlightsPanel({
  paper,
  onSelectNeighbor,
  onToggleBookmark,
  onClickTag,
  onUpdateCustomTags,
}: PaperHighlightsPanelProps) {
  const {
    locale,
    l,
    paperTitle,
    paperSecondaryTitle,
    paperSubtopic,
    paperHighlights,
    edgeShortDelta,
  } = useWorkbench();
  const [copied, setCopied] = useState(false);
  const [newTagInput, setNewTagInput] = useState("");

  if (!paper) {
    return (
      <div className="card-elevated rounded-2xl p-7 text-center text-xs text-[var(--ink-secondary)]">
        {l(
          "在左侧文献表格中点击任意一行，即可在此检视 AI 提炼重点、管理自定义标签与查看族谱位置。",
          "Select any row in the papers table to inspect AI-distilled highlights, manage filter tags, and trace lineage."
        )}
      </div>
    );
  }

  const pm = getPillarMeta(paper.primary_pillar);
  const hl = paperHighlights(paper);
  const secondaryTitle = paperSecondaryTitle(paper);
  const preds = paper.lineage_context?.predecessors || [];
  const succs = paper.lineage_context?.successors || [];
  const labs = paper.enrichment?.scholar?.labs || [];
  const semTags = paper.semantic_tags || [];
  const customTags = paper.custom_tags || [];
  const roleLabel =
    locale === "zh"
      ? ROLE_META[paper.lineage_role]?.zh || "核心文献"
      : ROLE_META[paper.lineage_role]?.en || "Research Paper";

  const copyCitation = () => {
    navigator.clipboard.writeText(paper.canonical_key);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const handleAddCustomTag = async () => {
    const val = newTagInput.trim();
    if (!val || !onUpdateCustomTags) {
      setNewTagInput("");
      return;
    }
    if (!customTags.includes(val)) {
      await onUpdateCustomTags(paper.canonical_key, [...customTags, val]);
    }
    setNewTagInput("");
  };

  const handleRemoveCustomTag = async (tg: string) => {
    if (!onUpdateCustomTags) return;
    await onUpdateCustomTags(
      paper.canonical_key,
      customTags.filter((x) => x !== tg)
    );
  };

  return (
    <div className="card-elevated rounded-2xl overflow-hidden flex flex-col animate-workbench-in">
      {/* Top Meta Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55 px-4 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: pm.hex }}
          />
          <span className="truncate text-xs font-medium text-[var(--ink-body)]">
            {paperSubtopic(paper)}
          </span>
          <span className="text-[var(--border-strong)]">·</span>
          <span className="shrink-0 font-mono text-[11px] text-[var(--ink-secondary)]">
            {paper.published_ym}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onToggleBookmark(paper.canonical_key)}
            title={l("收藏文献 (快捷键 B)", "Bookmark paper (Shortcut B)")}
            className={`rounded-md p-1.5 transition-colors ${
              paper.is_bookmarked
                ? "bg-[var(--accent-terracotta)]/15 text-[var(--accent-terracotta)]"
                : "text-[var(--ink-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
            }`}
          >
            <Bookmark
              className="h-3.5 w-3.5"
              fill={paper.is_bookmarked ? "currentColor" : "none"}
            />
          </button>

          <button
            type="button"
            onClick={copyCitation}
            title={l("复制文献标识", "Copy citation ID")}
            className="rounded-md p-1.5 text-[var(--ink-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] transition-colors"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-[var(--accent-sage)]" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </button>

          <a
            href={paper.primary_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[11px] text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
          >
            {l("源链接", "Source")} <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* Main Highlights Body */}
      <div className="p-4 sm:p-5 space-y-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 font-medium text-[var(--ink-body)]">
              {roleLabel}
            </span>
            {paper.github_repo && (
              <a
                href={`https://github.com/${paper.github_repo}`}
                target="_blank"
                rel="noreferrer"
                className="rounded bg-[var(--accent-sage)]/12 px-2 py-0.5 font-mono text-[10.5px] text-[var(--accent-sage)] hover:underline"
              >
                {paper.github_repo} ↗
              </a>
            )}
          </div>

          {/* Distilled Conceptual Headline + Original Citation Subtitle */}
          <h2 className="font-serif-editorial text-[17.5px] font-semibold leading-snug text-[var(--ink-primary)]">
            {paperTitle(paper)}
          </h2>
          {secondaryTitle && (
            <div className="text-xs leading-snug text-[var(--ink-muted)]">
              {secondaryTitle}
            </div>
          )}

          {(labs.length > 0 || paper.authors) && (
            <p className="text-xs text-[var(--ink-secondary)] line-clamp-2">
              {labs.length > 0 ? `${labs.join(" · ")} — ` : ""}
              {paper.authors}
            </p>
          )}
        </div>

        {/* Filter Tags & Custom Tag Editor */}
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 p-3 space-y-2">
          <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
            <Tag className="h-3 w-3" />
            <span>{l("特征标签与自定义分类", "Filter & Custom Tags")}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {semTags.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => onClickTag?.(st.id)}
                className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--ink-body)] hover:border-[var(--accent-terracotta)] hover:text-[var(--accent-terracotta)] transition-colors"
              >
                #{locale === "zh" ? st.zh : st.en}
              </button>
            ))}
            {customTags.map((ct) => (
              <span
                key={ct}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--accent-terracotta)]/35 bg-[var(--accent-terracotta)]/12 px-2 py-0.5 text-[var(--accent-terracotta)] font-medium"
              >
                <button
                  type="button"
                  onClick={() => onClickTag?.(`custom:${ct}`)}
                  className="hover:underline"
                >
                  #{ct}
                </button>
                {onUpdateCustomTags && (
                  <button
                    type="button"
                    onClick={() => handleRemoveCustomTag(ct)}
                    className="opacity-75 hover:opacity-100"
                    title={l("移除标签", "Remove tag")}
                  >
                    ×
                  </button>
                )}
              </span>
            ))}

            {onUpdateCustomTags && (
              <div className="inline-flex items-center gap-1 rounded-md border border-dashed border-[var(--border-strong)] px-2 py-0.5">
                <Plus className="h-2.5 w-2.5 text-[var(--ink-muted)]" />
                <input
                  type="text"
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault();
                      handleAddCustomTag();
                    }
                  }}
                  onBlur={handleAddCustomTag}
                  placeholder={l("添加标签…", "Add tag…")}
                  className="w-18 bg-transparent text-[11px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
                />
              </div>
            )}
          </div>
        </div>

        {/* Dedicated AI Executive Summary */}
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5 space-y-1">
          <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--ink-muted)]">
            {l("AI 重点导读", "AI Executive Summary")}
          </div>
          <p className="text-[13px] leading-[1.74] text-[var(--ink-primary)]">
            <InlineMathText text={hl.executive_summary} />
          </p>
        </div>

        {/* Structured 3-Part Paper Highlights */}
        <div className="space-y-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink-primary)]">
              <span className="font-mono text-[10.5px] text-[var(--accent-terracotta)]">01</span>
              <span>{l("针对局限", "Target Bottleneck")}</span>
            </div>
            <p className="pl-5 text-[12.5px] leading-[1.7] text-[var(--ink-body)]">
              <InlineMathText text={hl.bottleneck} />
            </p>
          </div>

          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink-primary)]">
              <span className="font-mono text-[10.5px] text-[var(--accent-terracotta)]">02</span>
              <span>{l("核心机制增量 Δ", "Mechanism Delta")}</span>
            </div>
            <p className="pl-5 text-[12.5px] leading-[1.7] text-[var(--ink-primary)]">
              <InlineMathText text={hl.mechanism_delta} />
            </p>
          </div>

          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink-primary)]">
              <span className="font-mono text-[10.5px] text-[var(--accent-terracotta)]">03</span>
              <span>{l("实证结论与边界", "Empirical Verdict & Limits")}</span>
            </div>
            <p className="pl-5 text-[12.5px] leading-[1.7] text-[var(--ink-body)]">
              <InlineMathText text={hl.empirical_verdict} />
            </p>
          </div>
        </div>

        {/* Lineage Micro-Strip */}
        {(preds.length > 0 || succs.length > 0) && (
          <div className="border-t border-[var(--border-hairline)] pt-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10.5px] uppercase tracking-wider text-[var(--ink-muted)]">
                {l("族谱源流位置", "Lineage Position")}
              </span>
              <Link
                href={`/lineage?focus=${encodeURIComponent(paper.canonical_key)}`}
                className="inline-flex items-center gap-1 text-[11.5px] text-[var(--accent-terracotta)] hover:underline"
              >
                <GitFork className="h-3 w-3" />
                {l("进入族谱画布", "Open in Lineage")}
              </Link>
            </div>

            <div className="space-y-1.5">
              {preds.map((edge) => {
                const rel = RELATION_META[edge.relation_type] || RELATION_META.extends;
                return (
                  <button
                    key={`p-${edge.id}`}
                    type="button"
                    onClick={() => onSelectNeighbor(edge.from_key)}
                    className="group flex w-full items-start justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-left hover:border-[var(--border-strong)] transition-colors"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="font-mono text-[10px] text-[var(--ink-muted)]">
                          {l("← 前驱", "← Prior")}
                        </span>
                        <span className="font-medium text-[var(--ink-primary)] group-hover:text-[var(--accent-terracotta)] truncate">
                          {edge.node?.short_moniker || edge.from_key}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--ink-secondary)] truncate">
                        Δ <InlineMathText text={edgeShortDelta(edge)} />
                      </p>
                    </div>
                    <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--ink-secondary)]">
                      {locale === "zh" ? rel.badgeZh : rel.badgeEn}
                    </span>
                  </button>
                );
              })}

              {succs.map((edge) => {
                const rel = RELATION_META[edge.relation_type] || RELATION_META.extends;
                return (
                  <button
                    key={`s-${edge.id}`}
                    type="button"
                    onClick={() => onSelectNeighbor(edge.to_key)}
                    className="group flex w-full items-start justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-left hover:border-[var(--border-strong)] transition-colors"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="font-mono text-[10px] text-[var(--ink-muted)]">
                          {l("衍生 →", "Next →")}
                        </span>
                        <span className="font-medium text-[var(--ink-primary)] group-hover:text-[var(--accent-terracotta)] truncate">
                          {edge.node?.short_moniker || edge.to_key}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--ink-secondary)] truncate">
                        Δ <InlineMathText text={edgeShortDelta(edge)} />
                      </p>
                    </div>
                    <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--ink-secondary)]">
                      {locale === "zh" ? rel.badgeZh : rel.badgeEn}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Dedicated Bridge to AI Deep Reading & Notes Studio */}
        <div className="border-t border-[var(--border-hairline)] pt-3.5 space-y-2">
          <Link
            href={paperHref(paper.canonical_key)}
            className="flex w-full items-center justify-between rounded-xl bg-[var(--ink-primary)] px-4 py-2.5 text-xs font-medium text-[var(--bg-canvas)] hover:opacity-90 transition-opacity"
          >
            <span className="flex items-center gap-2">
              {paper.has_review ? (
                <BookOpen className="h-3.5 w-3.5" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent-terracotta)]" />
              )}
              <span>
                {paper.has_review
                  ? l("进入 AI 深度精读与笔记室", "Read AI Monograph & Notes")
                  : l("打开精读与笔记室（可启动 AI 提炼）", "Open Studio & Distill with AI")}
              </span>
            </span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>

          {(paper.note_count || 0) > 0 && (
            <div className="flex items-center justify-center gap-1.5 text-[11px] text-[var(--ink-secondary)]">
              <NotebookPen className="h-3 w-3 text-[var(--accent-terracotta)]" />
              <span>
                {l(
                  `已记录 ${paper.note_count} 条关联研究笔记`,
                  `${paper.note_count} research note(s) linked`
                )}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
