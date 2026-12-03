"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown, RefreshCw, Sparkles } from "lucide-react";
import { paperHref, ResearchBriefingData } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta, PILLARS } from "@/lib/pillars";
import { SmoothCollapse } from "./CollapsibleInspector";
import { InlineMathText } from "./MarkdownMath";

interface AIBriefingHeroProps {
  briefing: ResearchBriefingData | null;
  activeScope: string;
  onSelectScope: (scope: string) => void;
  onSelectCitedPaper: (canonicalKey: string) => void;
  onRefreshBriefing: () => Promise<void>;
}

export function AIBriefingHero({
  briefing,
  activeScope,
  onSelectScope,
  onSelectCitedPaper,
  onRefreshBriefing,
}: AIBriefingHeroProps) {
  const { locale, l } = useWorkbench();
  const [collapsed, setCollapsed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const scopes = [
    { id: "global", label: l("全景综述", "Overview") },
    ...PILLARS.map((p) => ({
      id: p.id,
      label: locale === "zh" ? p.shortZh : p.shortEn,
    })),
  ];

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefreshBriefing();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <section className="card-elevated rounded-2xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] px-5 sm:px-6 py-2.5">
        <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
          <span className="mr-2 inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-widest text-[var(--accent-terracotta)]">
            <Sparkles className="h-3 w-3" />
            {l("领域研究综述", "AI Synthesis")}
          </span>
          {scopes.map((sc) => {
            const active = activeScope === sc.id;
            return (
              <button
                key={sc.id}
                type="button"
                onClick={() => onSelectScope(sc.id)}
                className={`rounded-md px-2.5 py-1 text-xs transition-all ${
                  active
                    ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                    : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                }`}
              >
                {sc.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 text-xs text-[var(--ink-secondary)]">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">{l("刷新综述", "Refresh")}</span>
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] transition-colors"
          >
            <span>{collapsed ? l("展开详述", "Expand") : l("收起", "Fold")}</span>
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform duration-300 ${
                collapsed ? "" : "rotate-180"
              }`}
            />
          </button>
        </div>
      </div>

      {briefing && (
        <div className="px-5 sm:px-6 py-5 space-y-2">
          <div className="space-y-1.5">
            <div className="font-mono text-[11px] text-[var(--ink-muted)]">
              {briefing.period_label}
            </div>
            <h2 className="font-serif-editorial text-lg sm:text-[21px] font-semibold leading-snug text-[var(--ink-primary)]">
              {briefing.headline}
            </h2>
          </div>

          <SmoothCollapse open={!collapsed}>
            <div className="space-y-5 pt-2">
              <p className="max-w-4xl text-[13.5px] leading-[1.8] text-[var(--ink-body)]">
                <InlineMathText text={briefing.executive_summary} />
              </p>

              {briefing.threads.length > 0 && (
                <div className="grid grid-cols-1 gap-3.5 border-t border-[var(--border-hairline)] pt-4 md:grid-cols-2">
                  {briefing.threads.map((th, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4 space-y-2"
                    >
                      <div className="flex items-baseline gap-2">
                        <span className="font-mono text-[11px] text-[var(--accent-terracotta)]">
                          0{idx + 1}
                        </span>
                        <h3 className="font-serif-editorial text-[14.5px] font-semibold text-[var(--ink-primary)]">
                          {th.title}
                        </h3>
                      </div>
                      <p className="text-[12.5px] leading-[1.7] text-[var(--ink-body)]">
                        <InlineMathText text={th.synthesis} />
                      </p>
                      {th.cited_keys.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {th.cited_keys.map((ck) => {
                            const cite = briefing.citations[ck];
                            if (!cite) return null;
                            const pm = getPillarMeta(cite.primary_pillar);
                            return (
                              <button
                                key={ck}
                                type="button"
                                onClick={() => onSelectCitedPaper(ck)}
                                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--ink-body)] hover:border-[var(--accent-terracotta)] hover:text-[var(--ink-primary)] transition-colors"
                              >
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: pm.hex }}
                                />
                                <span className="font-medium">{cite.short_moniker}</span>
                                <span className="font-mono text-[10px] text-[var(--ink-muted)]">
                                  {cite.published_ym.slice(2)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {briefing.tensions.length > 0 && (
                <div className="rounded-xl bg-[var(--bg-panel)] px-4 py-3 space-y-1.5">
                  <div className="font-mono text-[10.5px] uppercase tracking-wider text-[var(--ink-secondary)]">
                    {l("尚未收敛的学术争鸣", "Open Scientific Tensions")}
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {briefing.tensions.map((tn, idx) => (
                      <div key={idx} className="text-xs leading-relaxed text-[var(--ink-body)]">
                        <span className="font-semibold text-[var(--ink-primary)]">
                          {tn.tension}：
                        </span>
                        <span>
                          <InlineMathText text={tn.detail} />
                        </span>
                        {tn.cited_keys.length > 0 && (
                          <span className="ml-1.5 inline-flex flex-wrap gap-1.5 font-mono text-[10.5px]">
                            {tn.cited_keys.map((ck) => {
                              const cite = briefing.citations[ck];
                              if (!cite) return null;
                              return (
                                <Link
                                  key={ck}
                                  href={paperHref(ck)}
                                  className="text-[var(--accent-terracotta)] underline underline-offset-3"
                                >
                                  [{cite.short_moniker}]
                                </Link>
                              );
                            })}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </SmoothCollapse>
        </div>
      )}
    </section>
  );
}
