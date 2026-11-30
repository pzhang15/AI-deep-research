"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronUp, RefreshCw, Sparkles } from "lucide-react";
import { paperHref, ResearchBriefingData } from "@/lib/api";
import { getPillarMeta, PILLARS } from "@/lib/pillars";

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
  const [collapsed, setCollapsed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const scopes = [
    { id: "global", label: "全景综述" },
    ...PILLARS.map((p) => ({ id: p.id, label: p.short })),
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
      {/* Top Editorial Ribbon & Stream Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAE6DC] bg-[#F7F4EC]/75 px-5 sm:px-7 py-3">
        <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
          <span className="mr-2 inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-widest text-[#B85A3A]">
            <Sparkles className="h-3 w-3" />
            AI Synthesis
          </span>
          {scopes.map((sc) => {
            const active = activeScope === sc.id;
            return (
              <button
                key={sc.id}
                type="button"
                onClick={() => onSelectScope(sc.id)}
                className={`rounded-md px-2.5 py-1 text-xs transition-colors ${
                  active
                    ? "bg-white font-medium text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.05)]"
                    : "text-[#6B6961] hover:text-[#161614]"
                }`}
              >
                {sc.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 text-xs text-[#7D7A71]">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            title="根据当前文献库重新合成综述"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-white/80 hover:text-[#161614] transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">更新综述</span>
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-white/80 hover:text-[#161614] transition-colors"
          >
            <span>{collapsed ? "展开综述" : "收起"}</span>
            {collapsed ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Main Synthesis Body */}
      {briefing && (
        <div className="px-5 sm:px-7 py-5 sm:py-6 space-y-5">
          <div className="space-y-2.5">
            <div className="font-mono text-[11px] text-[#8A877E]">
              {briefing.period_label}
            </div>
            <h1 className="font-serif-editorial text-xl sm:text-[23px] font-semibold leading-snug text-[#161614]">
              {briefing.headline}
            </h1>
            {!collapsed && (
              <p className="max-w-4xl text-[14px] leading-[1.8] text-[#3A3935]">
                {briefing.executive_summary}
              </p>
            )}
          </div>

          {!collapsed && briefing.threads.length > 0 && (
            <div className="grid grid-cols-1 gap-4 border-t border-[#EAE6DC] pt-5 md:grid-cols-2">
              {briefing.threads.map((th, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-[#ECE8DE] bg-[#FCFBF8] p-4 space-y-2.5"
                >
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-[11px] text-[#B85A3A]">
                      0{idx + 1}
                    </span>
                    <h2 className="font-serif-editorial text-[15px] font-semibold text-[#161614]">
                      {th.title}
                    </h2>
                  </div>
                  <p className="text-[13px] leading-[1.72] text-[#4E4C47]">
                    {th.synthesis}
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
                            title={`${cite.title}\n点击在下方查看重点速览`}
                            className="group inline-flex items-center gap-1.5 rounded-md border border-[#E5E1D5] bg-white px-2 py-0.5 text-[11.5px] text-[#2E2D2A] hover:border-[#B85A3A] hover:text-[#161614] transition-colors"
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: pm.hex }}
                            />
                            <span className="font-medium">{cite.short_moniker}</span>
                            <span className="font-mono text-[10px] text-[#8A877E]">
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

          {!collapsed && briefing.tensions.length > 0 && (
            <div className="rounded-xl bg-[#F4F0E7]/85 px-4 py-3.5 space-y-2">
              <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#7D7A71]">
                前沿开放争鸣 · Open Tensions
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {briefing.tensions.map((tn, idx) => (
                  <div key={idx} className="text-xs leading-relaxed text-[#43423D]">
                    <span className="font-semibold text-[#161614]">
                      {tn.tension}：
                    </span>
                    <span>{tn.detail}</span>
                    {tn.cited_keys.length > 0 && (
                      <span className="ml-1.5 inline-flex flex-wrap gap-1.5 font-mono text-[10.5px]">
                        {tn.cited_keys.map((ck) => {
                          const cite = briefing.citations[ck];
                          if (!cite) return null;
                          return (
                            <Link
                              key={ck}
                              href={paperHref(ck)}
                              className="text-[#B85A3A] underline decoration-[#DFC5B9] underline-offset-3 hover:decoration-[#B85A3A]"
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
      )}
    </section>
  );
}
