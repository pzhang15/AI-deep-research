"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  GitFork,
  X,
} from "lucide-react";
import { ArtifactItem, paperHref } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import {
  getPillarMeta,
  RELATION_META,
  ROLE_META,
  SHACKLE_META,
} from "@/lib/pillars";

interface PaperHighlightsPanelProps {
  paper: ArtifactItem | null;
  onSelectNeighbor: (canonicalKey: string) => void;
  onToggleBookmark: (canonicalKey: string) => void;
  onCloseMobile?: () => void;
}

export function PaperHighlightsPanel({
  paper,
  onSelectNeighbor,
  onToggleBookmark,
  onCloseMobile,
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
  const [showRawAbstract, setShowRawAbstract] = useState(false);

  if (!paper) {
    return (
      <div className="card-elevated rounded-2xl p-7 text-center text-xs text-[#8A877E]">
        {l(
          "在左侧文献表中点击任意论文，即可在此速览核心重点与族谱位置。",
          "Select any paper from the list to inspect its structured highlights and lineage context."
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
  const roleLabel =
    locale === "zh"
      ? ROLE_META[paper.lineage_role]?.zh || "核心文献"
      : ROLE_META[paper.lineage_role]?.en || "Research Paper";

  const copyCitation = () => {
    navigator.clipboard.writeText(paper.canonical_key);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="card-elevated rounded-2xl overflow-hidden flex flex-col">
      {/* Top Meta Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-[#EAE6DC] bg-[#F7F4EC]/70 px-5 py-3">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: pm.hex }}
          />
          <span className="truncate text-xs font-medium text-[#2E2D2A]">
            {paperSubtopic(paper)}
          </span>
          <span className="text-[#C7C2B4]">·</span>
          <span className="shrink-0 font-mono text-[11px] text-[#7D7A71]">
            {paper.published_ym}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onToggleBookmark(paper.canonical_key)}
            title={l("加入待读清单 (快捷键 B)", "Bookmark paper (Shortcut B)")}
            className={`rounded-md p-1.5 transition-colors ${
              paper.is_bookmarked
                ? "bg-[#F6EAE3] text-[#B85A3A]"
                : "text-[#8A877E] hover:bg-white hover:text-[#161614]"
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
            className="rounded-md p-1.5 text-[#8A877E] hover:bg-white hover:text-[#161614] transition-colors"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-[#366857]" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </button>

          <a
            href={paper.primary_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[11px] text-[#6B6961] hover:bg-white hover:text-[#161614]"
          >
            {l("原文", "Source")} <ExternalLink className="h-3 w-3" />
          </a>

          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="lg:hidden rounded-md p-1.5 text-[#7D7A71] hover:bg-white hover:text-[#161614]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Main Highlights Body */}
      <div className="p-5 space-y-4">
        {/* Title & Attribution */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="rounded bg-[#F3EFE6] px-2 py-0.5 font-medium text-[#4A4843]">
              {roleLabel}
            </span>
            {paper.shackles.map((sh) => {
              const sm = SHACKLE_META[sh];
              const lbl = sm ? (locale === "zh" ? sm.zh : sm.en) : sh;
              return (
                <span
                  key={sh}
                  className="rounded border border-[#E6E2D6] bg-white px-2 py-0.5 text-[#6B6961]"
                >
                  {lbl}
                </span>
              );
            })}
            {paper.github_repo && (
              <a
                href={`https://github.com/${paper.github_repo}`}
                target="_blank"
                rel="noreferrer"
                className="rounded bg-[#EDF3F0] px-2 py-0.5 font-mono text-[10.5px] text-[#366857] hover:underline"
              >
                {paper.github_repo} ↗
              </a>
            )}
          </div>

          <h2 className="font-serif-editorial text-[18px] font-semibold leading-snug text-[#161614]">
            {paperTitle(paper)}
          </h2>
          {secondaryTitle && (
            <div className="text-xs text-[#6B6961]">{secondaryTitle}</div>
          )}

          {(labs.length > 0 || paper.authors) && (
            <p className="text-xs text-[#7D7A71] line-clamp-2">
              {labs.length > 0 ? `${labs.join(" · ")} — ` : ""}
              {paper.authors}
            </p>
          )}
        </div>

        {/* Dedicated AI Executive Summary */}
        <div className="rounded-xl border border-[#EAE6DC] bg-[#FAF8F4] p-3.5 space-y-1">
          <div className="font-mono text-[10px] uppercase tracking-widest text-[#8A877E]">
            {l("重点导读", "Executive Summary")}
          </div>
          <p className="text-[13px] leading-[1.74] text-[#22211F]">
            {hl.executive_summary}
          </p>
        </div>

        {/* Structured 3-Part Paper Highlights */}
        <div className="space-y-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#161614]">
              <span className="font-mono text-[10.5px] text-[#B85A3A]">01</span>
              <span>{l("针对局限", "Target Bottleneck")}</span>
            </div>
            <p className="pl-5 text-[12.5px] leading-[1.7] text-[#4A4843]">
              {hl.bottleneck}
            </p>
          </div>

          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#161614]">
              <span className="font-mono text-[10.5px] text-[#B85A3A]">02</span>
              <span>{l("核心机制增量 Δ", "Mechanism Delta")}</span>
            </div>
            <p className="pl-5 text-[12.5px] leading-[1.7] text-[#2E2D2A]">
              {hl.mechanism_delta}
            </p>
          </div>

          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#161614]">
              <span className="font-mono text-[10.5px] text-[#B85A3A]">03</span>
              <span>{l("实证结论与边界", "Empirical Verdict & Limits")}</span>
            </div>
            <p className="pl-5 text-[12.5px] leading-[1.7] text-[#4A4843]">
              {hl.empirical_verdict}
            </p>
          </div>
        </div>

        {/* Optional Collapsible Original Abstract (Cleanly Isolated in ZH mode!) */}
        {locale === "zh" && paper.summary_text && (
          <div className="border-t border-[#EFECE3] pt-2.5">
            <button
              type="button"
              onClick={() => setShowRawAbstract((v) => !v)}
              className="flex w-full items-center justify-between text-[11.5px] text-[#7D7A71] hover:text-[#161614]"
            >
              <span>{l("展开原始英文摘要对照", "Original Abstract")}</span>
              {showRawAbstract ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
            {showRawAbstract && (
              <p className="mt-2 rounded-lg bg-[#FAF8F4] p-3 text-xs leading-relaxed text-[#5A5852]">
                {paper.summary_text}
              </p>
            )}
          </div>
        )}

        {/* Lineage Micro-Strip */}
        {(preds.length > 0 || succs.length > 0) && (
          <div className="border-t border-[#EAE6DC] pt-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10.5px] uppercase tracking-wider text-[#8A877E]">
                {l("族谱源流位置", "Lineage Position")}
              </span>
              <Link
                href={`/lineage?focus=${encodeURIComponent(paper.canonical_key)}`}
                className="inline-flex items-center gap-1 text-[11.5px] text-[#B85A3A] hover:underline"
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
                    className="group flex w-full items-start justify-between gap-2 rounded-lg border border-[#ECE8DE] bg-[#FCFBF8] px-3 py-2 text-left hover:border-[#C7C2B4] transition-colors"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="font-mono text-[10px] text-[#8A877E]">
                          {l("← 前驱", "← Prior")}
                        </span>
                        <span className="font-medium text-[#161614] group-hover:text-[#B85A3A] truncate">
                          {edge.node?.short_moniker || edge.from_key}
                        </span>
                        <span className="font-mono text-[10px] text-[#96938A]">
                          {edge.node?.published_ym}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#5A5852] truncate">
                        Δ {edgeShortDelta(edge)}
                      </p>
                    </div>
                    <span className="shrink-0 rounded bg-[#F3EFE6] px-1.5 py-0.5 text-[10px] text-[#6B6961]">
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
                    className="group flex w-full items-start justify-between gap-2 rounded-lg border border-[#ECE8DE] bg-[#FCFBF8] px-3 py-2 text-left hover:border-[#C7C2B4] transition-colors"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="font-mono text-[10px] text-[#8A877E]">
                          {l("衍生 →", "Next →")}
                        </span>
                        <span className="font-medium text-[#161614] group-hover:text-[#B85A3A] truncate">
                          {edge.node?.short_moniker || edge.to_key}
                        </span>
                        <span className="font-mono text-[10px] text-[#96938A]">
                          {edge.node?.published_ym}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#5A5852] truncate">
                        Δ {edgeShortDelta(edge)}
                      </p>
                    </div>
                    <span className="shrink-0 rounded bg-[#F3EFE6] px-1.5 py-0.5 text-[10px] text-[#6B6961]">
                      {locale === "zh" ? rel.badgeZh : rel.badgeEn}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Dedicated Bridge to Deep Reading Studio */}
        <div className="border-t border-[#EAE6DC] pt-3.5">
          <Link
            href={paperHref(paper.canonical_key)}
            className="flex w-full items-center justify-between rounded-xl bg-[#161614] px-4 py-2.5 text-xs font-medium text-[#FAF8F4] hover:bg-[#B85A3A] transition-colors"
          >
            <span className="flex items-center gap-2">
              <BookOpen className="h-3.5 w-3.5" />
              <span>
                {paper.has_review
                  ? l("进入深度精读室 · 阅读公式与源码", "Enter Deep Reading Studio")
                  : l("进入深度精读室 · 生成源码精读手稿", "Compose Deep Reading Monograph")}
              </span>
            </span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </div>
  );
}
