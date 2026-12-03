"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, BookOpen, GitFork, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { apiFetch, ArtifactItem, paperHref, PulseDashboardResponse } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta } from "@/lib/pillars";
import {
  CollapsibleInspector,
  InspectorToggleButton,
} from "@/components/CollapsibleInspector";
import { InlineMathText } from "@/components/MarkdownMath";
import { TopicStreamgraph } from "@/components/TopicStreamgraph";
import { SubtopicMomentumMatrix } from "@/components/SubtopicMomentumMatrix";

export default function WeeklyPulseDashboardPage() {
  const {
    locale,
    inspectorOpen,
    setInspectorOpen,
    toggleInspector,
    l,
    paperTitle,
    paperSubtopic,
    paperThesis,
  } = useWorkbench();

  const [granularity, setGranularity] = useState<"weekly" | "era">("weekly");
  const [pulse, setPulse] = useState<PulseDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [evolving, setEvolving] = useState(false);

  const [selectedBucketKey, setSelectedBucketKey] = useState<string | null>(null);
  const [selectedPillar, setSelectedPillar] = useState<string | null>(null);
  const [selectedSubtopicId, setSelectedSubtopicId] = useState<string | null>(null);
  const [selectedBridge, setSelectedBridge] = useState<{ a: string; b: string } | null>(null);
  const [visibleSliceCount, setVisibleSliceCount] = useState<number>(24);

  useEffect(() => {
    setVisibleSliceCount(24);
  }, [selectedBucketKey, selectedPillar, selectedSubtopicId, selectedBridge]);

  const loadPulse = useCallback(async (gran: "weekly" | "era") => {
    setLoading(true);
    try {
      const res = await apiFetch<PulseDashboardResponse>(
        `/api/pulse?granularity=${gran}`
      );
      setPulse(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPulse(granularity);
    const onRefresh = () => loadPulse(granularity);
    window.addEventListener("observatory:refresh", onRefresh);
    return () => window.removeEventListener("observatory:refresh", onRefresh);
  }, [granularity, loadPulse]);

  const handleSyncFeeds = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      await apiFetch("/api/settings/sources/all/sync?max_arxiv=15", {
        method: "POST",
      });
      await loadPulse(granularity);
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
    } finally {
      setSyncing(false);
    }
  };

  const handleEvolveGraphs = async () => {
    if (evolving) return;
    setEvolving(true);
    try {
      await apiFetch("/api/ontology/evolve", { method: "POST" });
      await loadPulse(granularity);
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
    } finally {
      setEvolving(false);
    }
  };

  const inspectorSlice = useMemo(() => {
    if (!pulse) return { label: "", papers: [] as ArtifactItem[] };

    if (selectedBridge) {
      const cell = pulse.convergence_matrix.find(
        (c) =>
          c.row_pillar === selectedBridge.a && c.col_pillar === selectedBridge.b
      );
      const pa = getPillarMeta(selectedBridge.a);
      const pb = getPillarMeta(selectedBridge.b);
      const pNameA = locale === "zh" ? pa.shortZh : pa.shortEn;
      const pNameB = locale === "zh" ? pb.shortZh : pb.shortEn;
      const title =
        selectedBridge.a === selectedBridge.b
          ? l(`${pNameA}主脉络文献`, `${pNameA} Primary Works`)
          : l(`${pNameA} × ${pNameB} 跨脉合流`, `${pNameA} × ${pNameB} Convergence`);
      const items = (cell?.paper_keys || [])
        .map((k) => pulse.papers_map[k])
        .filter(Boolean);
      return { label: title, papers: items };
    }

    if (selectedSubtopicId) {
      const row = pulse.subtopic_momentum.find(
        (s) => s.subtopic_id === selectedSubtopicId
      );
      const subLabel = row
        ? locale === "zh"
          ? row.label_zh
          : row.label_en
        : selectedSubtopicId;

      let keys = row?.paper_keys || [];
      if (selectedBucketKey) {
        const b = pulse.buckets.find((bk) => bk.key === selectedBucketKey);
        const bSet = new Set(b?.paper_keys || []);
        keys = keys.filter((k) => bSet.has(k));
      }
      return {
        label: selectedBucketKey ? `${subLabel} · ${selectedBucketKey}` : subLabel,
        papers: keys.map((k) => pulse.papers_map[k]).filter(Boolean),
      };
    }

    if (selectedBucketKey || selectedPillar) {
      const targetBuckets = selectedBucketKey
        ? pulse.buckets.filter((b) => b.key === selectedBucketKey)
        : pulse.buckets;
      const keys = Array.from(
        new Set(targetBuckets.flatMap((b) => b.paper_keys))
      );
      let items = keys.map((k) => pulse.papers_map[k]).filter(Boolean);
      if (selectedPillar) {
        items = items.filter((it) => it.primary_pillar === selectedPillar);
      }
      items.sort((a, b) =>
        (b.published_at || "").localeCompare(a.published_at || "")
      );
      const pm = selectedPillar ? getPillarMeta(selectedPillar) : null;
      const pLabel = pm ? (locale === "zh" ? pm.shortZh : pm.shortEn) : "";
      const bObj = selectedBucketKey
        ? pulse.buckets.find((b) => b.key === selectedBucketKey)
        : null;
      const bLabel = bObj
        ? locale === "zh"
          ? bObj.label_zh
          : bObj.label_en
        : "";
      return {
        label: [bLabel, pLabel].filter(Boolean).join(" · "),
        papers: items,
      };
    }

    return {
      label: l("近期关键代表文献", "Recent Momentum Drivers"),
      papers: pulse.digest.highlight_keys
        .map((k) => pulse.papers_map[k])
        .filter(Boolean),
    };
  }, [
    pulse,
    selectedBridge,
    selectedSubtopicId,
    selectedBucketKey,
    selectedPillar,
    locale,
    l,
  ]);

  const digestCopy = pulse
    ? locale === "zh"
      ? pulse.digest.zh
      : pulse.digest.en
    : null;

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* Left/Center Main Scrollable Stage */}
      <div className="flex-1 min-w-0 h-full overflow-y-auto">
        <div className="mx-auto max-w-[1360px] px-5 sm:px-8 py-6 space-y-6 animate-workbench-in">
          <header className="flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h1 className="font-serif-editorial text-2xl sm:text-[26px] font-semibold text-[var(--ink-primary)]">
                {l("周度研究方向态势观测台", "Weekly Research Direction Observatory")}
              </h1>
              <p className="mt-0.5 text-[13px] text-[var(--ink-secondary)]">
                {l(
                  "实时追踪每周论文方向份额消长、细分课题升温斜率与跨领域合流信号",
                  "Monitor weekly directional share shifts, subtopic velocity slopes, and cross-stream convergence"
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <div className="inline-flex rounded-lg bg-[var(--bg-subtle)] p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBucketKey(null);
                    setGranularity("weekly");
                  }}
                  className={`rounded-md px-3 py-1.5 transition-all ${
                    granularity === "weekly"
                      ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  {l("周度滚动窗口", "Weekly Rolling")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBucketKey(null);
                    setGranularity("era");
                  }}
                  className={`rounded-md px-3 py-1.5 transition-all ${
                    granularity === "era"
                      ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  {l("跨周期全景", "Full Horizon")}
                </button>
              </div>

              <button
                type="button"
                disabled={evolving}
                onClick={handleEvolveGraphs}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent-terracotta)]/45 bg-[var(--accent-terracotta-soft)] px-3 py-1.5 font-medium text-[var(--accent-terracotta)] hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                <Sparkles className={`h-3.5 w-3.5 ${evolving ? "animate-pulse" : ""}`} />
                <span>
                  {evolving
                    ? l("归纳演化中...", "Evolving...")
                    : l("AI 归纳周度图谱", "AI Evolve Graphs")}
                </span>
              </button>

              <button
                type="button"
                disabled={syncing}
                onClick={handleSyncFeeds}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-[var(--ink-body)] hover:border-[var(--ink-primary)] transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
                <span>{syncing ? l("采集中...", "Syncing...") : l("拉取最新周报信源", "Sync Feeds")}</span>
              </button>

              <InspectorToggleButton
                open={inspectorOpen}
                onToggle={toggleInspector}
              />
            </div>
          </header>

          {loading || !pulse ? (
            <div className="card-elevated rounded-2xl py-24 flex items-center justify-center gap-2 text-sm text-[var(--ink-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              {l("正在计算周度研究方向态势...", "Computing directional velocity...")}
            </div>
          ) : (
            <div className="space-y-6 pb-10">
              {digestCopy && (
                <div className="card-elevated rounded-2xl px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-[var(--bg-elevated)]">
                  <div className="space-y-1">
                    <div className="font-serif-editorial text-[16.5px] font-semibold text-[var(--ink-primary)]">
                      {digestCopy.headline}
                    </div>
                    <p className="text-[13px] leading-relaxed text-[var(--ink-body)]">
                      <InlineMathText text={digestCopy.summary} />
                    </p>
                  </div>
                  <Link
                    href="/papers"
                    className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-[var(--ink-primary)] px-3.5 py-2 text-xs font-medium text-[var(--bg-canvas)] hover:opacity-90 transition-opacity"
                  >
                    <span>{l("进入文献工作台", "Open Papers Workbench")}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              )}

              <TopicStreamgraph
                buckets={pulse.buckets}
                selectedBucketKey={selectedBucketKey}
                selectedPillar={selectedPillar}
                onSelectSlice={(bk, pid) => {
                  setSelectedSubtopicId(null);
                  setSelectedBridge(null);
                  setSelectedBucketKey(bk);
                  setSelectedPillar(pid);
                  if (bk || pid) setInspectorOpen(true);
                }}
              />

              <SubtopicMomentumMatrix
                buckets={pulse.buckets}
                subtopics={pulse.subtopic_momentum}
                convergence={pulse.convergence_matrix}
                selectedSubtopicId={selectedSubtopicId}
                selectedBridge={selectedBridge}
                onSelectSubtopic={(sid, bk) => {
                  setSelectedBridge(null);
                  setSelectedPillar(null);
                  setSelectedSubtopicId(sid);
                  setSelectedBucketKey(bk ?? null);
                  if (sid) setInspectorOpen(true);
                }}
                onSelectBridge={(a, b) => {
                  setSelectedSubtopicId(null);
                  setSelectedBucketKey(null);
                  setSelectedPillar(null);
                  setSelectedBridge((prev) =>
                    prev && prev.a === a && prev.b === b ? null : { a, b }
                  );
                  setInspectorOpen(true);
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Right Full-Height (100vh) Slice Inspector Sidepanel */}
      <CollapsibleInspector
        open={inspectorOpen}
        onToggle={toggleInspector}
        title={l("周度切片检视栏", "Slice Inspector")}
      >
        <div className="card-elevated rounded-2xl overflow-hidden">
          <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 px-4 py-3 flex items-center justify-between gap-2">
            <div className="font-serif-editorial text-[14.5px] font-semibold text-[var(--ink-primary)] truncate">
              {inspectorSlice.label || l("近期代表文献", "Recent Works")}
            </div>
            <span className="shrink-0 font-mono text-[11px] text-[var(--ink-secondary)]">
              {inspectorSlice.papers.length}
            </span>
          </div>

          {inspectorSlice.papers.length === 0 ? (
            <div className="px-5 py-12 text-center text-xs text-[var(--ink-muted)]">
              {l(
                "该时间与方向切片内暂无收录文献，可点击其他热力格或同步信源。",
                "No papers recorded in this exact slice yet."
              )}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {inspectorSlice.papers.slice(0, visibleSliceCount).map((p) => {
                const pm = getPillarMeta(p.primary_pillar);
                return (
                  <div
                    key={p.canonical_key}
                    className="p-4 space-y-2 hover:bg-[var(--bg-hover)] transition-colors"
                  >
                    <div className="flex items-center justify-between text-[11px] text-[var(--ink-secondary)]">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: pm.hex }}
                        />
                        <span>{paperSubtopic(p)}</span>
                      </span>
                      <span className="font-mono">{p.published_ym}</span>
                    </div>

                    <Link
                      href={paperHref(p.canonical_key)}
                      className="block font-serif-editorial text-[14.5px] font-semibold leading-snug text-[var(--ink-primary)] hover:text-[var(--accent-terracotta)] transition-colors"
                    >
                      {paperTitle(p)}
                    </Link>

                    <p className="text-xs leading-relaxed text-[var(--ink-body)] line-clamp-2">
                      <InlineMathText text={paperThesis(p)} />
                    </p>

                    <div className="flex items-center justify-between pt-1 text-[11px]">
                      <Link
                        href={`/lineage?focus=${encodeURIComponent(p.canonical_key)}`}
                        className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                      >
                        <GitFork className="h-3 w-3" />
                        <span>{l("族谱位置", "Lineage")}</span>
                      </Link>
                      <Link
                        href={paperHref(p.canonical_key)}
                        className="inline-flex items-center gap-1 font-medium text-[var(--ink-primary)] hover:text-[var(--accent-terracotta)]"
                      >
                        <BookOpen className="h-3 w-3" />
                        <span>
                          {p.has_review
                            ? l("阅读 AI 精读", "Read AI Monograph")
                            : l("精读与笔记", "Studio & Notes")}
                        </span>
                      </Link>
                    </div>
                  </div>
                );
              })}

              {inspectorSlice.papers.length > visibleSliceCount && (
                <div className="p-3 bg-[var(--bg-panel)] text-center">
                  <button
                    type="button"
                    onClick={() => setVisibleSliceCount((c) => c + 24)}
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1.5 text-xs font-medium text-[var(--ink-body)] hover:border-[var(--accent-terracotta)] hover:text-[var(--ink-primary)] transition-colors"
                  >
                    {l(
                      `展开更多代表文献（剩余 ${
                        inspectorSlice.papers.length - visibleSliceCount
                      } 篇）`,
                      `Show more works (${
                        inspectorSlice.papers.length - visibleSliceCount
                      } remaining)`
                    )}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </CollapsibleInspector>
    </div>
  );
}
