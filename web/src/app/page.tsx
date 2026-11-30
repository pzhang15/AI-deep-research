"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, BookOpen, GitFork, Loader2, RefreshCw } from "lucide-react";
import { apiFetch, ArtifactItem, paperHref, PulseDashboardResponse } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta } from "@/lib/pillars";
import {
  CollapsibleInspector,
  InspectorToggleButton,
} from "@/components/CollapsibleInspector";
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

  // Interactive drill-down selection state
  const [selectedBucketKey, setSelectedBucketKey] = useState<string | null>(null);
  const [selectedPillar, setSelectedPillar] = useState<string | null>(null);
  const [selectedSubtopicId, setSelectedSubtopicId] = useState<string | null>(null);
  const [selectedBridge, setSelectedBridge] = useState<{ a: string; b: string } | null>(null);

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

  // Resolve active drill-down paper list for the Collapsible Right Inspector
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

    // Default: Latest arrivals & momentum drivers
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
    <div className="mx-auto max-w-[1520px] px-5 sm:px-8 py-6 space-y-6">
      {/* Top Workbench Toolbar */}
      <header className="flex flex-col gap-3 border-b border-[#E6E2D6] pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="font-serif-editorial text-2xl sm:text-[26px] font-semibold text-[#161614]">
            {l("周度研究方向态势观测台", "Weekly Research Direction Observatory")}
          </h1>
          <p className="mt-0.5 text-[13px] text-[#5A5852]">
            {l(
              "实时追踪每周论文方向份额消长、细分课题升温斜率与跨领域合流信号",
              "Monitor weekly directional share shifts, subtopic velocity slopes, and cross-stream convergence"
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          {/* Time Granularity Switcher */}
          <div className="inline-flex rounded-lg bg-[#EFECE3] p-0.5">
            <button
              type="button"
              onClick={() => {
                setSelectedBucketKey(null);
                setGranularity("weekly");
              }}
              className={`rounded-md px-3 py-1.5 transition-colors ${
                granularity === "weekly"
                  ? "bg-white font-medium text-[#161614] shadow-xs"
                  : "text-[#6B6961] hover:text-[#161614]"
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
              className={`rounded-md px-3 py-1.5 transition-colors ${
                granularity === "era"
                  ? "bg-white font-medium text-[#161614] shadow-xs"
                  : "text-[#6B6961] hover:text-[#161614]"
              }`}
            >
              {l("跨周期全景", "Full Horizon")}
            </button>
          </div>

          <button
            type="button"
            disabled={syncing}
            onClick={handleSyncFeeds}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFDBD0] bg-white px-3 py-1.5 text-[#2E2D2A] hover:border-[#161614] transition-colors disabled:opacity-50"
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
        <div className="card-elevated rounded-2xl py-24 flex items-center justify-center gap-2 text-sm text-[#7D7A71]">
          <Loader2 className="h-4 w-4 animate-spin" />
          {l("正在计算周度研究方向态势...", "Computing directional velocity...")}
        </div>
      ) : (
        <div className="flex flex-col lg:flex-row gap-6 items-start">
          {/* Center Elastic Stage (100% Full Width When Right Panel Is Collapsed!) */}
          <div className="flex-1 min-w-0 w-full space-y-6">
            {/* Compact Direction Shift Digest Strip */}
            {digestCopy && (
              <div className="card-elevated rounded-2xl px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-[#FCFBF8]">
                <div className="space-y-1">
                  <div className="font-serif-editorial text-[16.5px] font-semibold text-[#161614]">
                    {digestCopy.headline}
                  </div>
                  <p className="text-[13px] leading-relaxed text-[#4E4C47]">
                    {digestCopy.summary}
                  </p>
                </div>
                <Link
                  href="/papers"
                  className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-[#161614] px-3.5 py-2 text-xs font-medium text-[#FAF8F4] hover:bg-[#B85A3A] transition-colors"
                >
                  <span>{l("进入文献工作台", "Open Papers Workbench")}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            )}

            {/* Viz 1: Organic Research Tide Streamgraph */}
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

            {/* Viz 2 & 3: 12-Subtopic Momentum Matrix + 5x5 Cross-Stream Convergence */}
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

          {/* Right Collapsible Slice Inspector */}
          <CollapsibleInspector
            open={inspectorOpen}
            onToggle={toggleInspector}
            title={l("周度切片检视栏", "Slice Inspector")}
          >
            <div className="card-elevated rounded-2xl overflow-hidden">
              <div className="border-b border-[#EAE6DC] bg-[#F7F4EC]/75 px-4 py-3 flex items-center justify-between gap-2">
                <div className="font-serif-editorial text-[14.5px] font-semibold text-[#161614] truncate">
                  {inspectorSlice.label}
                </div>
                <span className="shrink-0 font-mono text-[11px] text-[#7D7A71]">
                  {inspectorSlice.papers.length}
                </span>
              </div>

              {inspectorSlice.papers.length === 0 ? (
                <div className="px-5 py-12 text-center text-xs text-[#8A877E]">
                  {l(
                    "该时间与方向切片内暂无收录文献，可点击其他热力格或同步信源。",
                    "No papers recorded in this exact slice yet."
                  )}
                </div>
              ) : (
                <div className="max-h-[70vh] overflow-y-auto divide-y divide-[#EFECE3]">
                  {inspectorSlice.papers.map((p) => {
                    const pm = getPillarMeta(p.primary_pillar);
                    return (
                      <div
                        key={p.canonical_key}
                        className="p-4 space-y-2 hover:bg-[#FAF8F4] transition-colors"
                      >
                        <div className="flex items-center justify-between text-[11px] text-[#7D7A71]">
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
                          className="block font-serif-editorial text-[14.5px] font-semibold leading-snug text-[#161614] hover:text-[#B85A3A]"
                        >
                          {paperTitle(p)}
                        </Link>

                        <p className="text-xs leading-relaxed text-[#52504A] line-clamp-2">
                          {paperThesis(p)}
                        </p>

                        <div className="flex items-center justify-between pt-1 text-[11px]">
                          <Link
                            href={`/lineage?focus=${encodeURIComponent(p.canonical_key)}`}
                            className="inline-flex items-center gap-1 text-[#7D7A71] hover:text-[#161614]"
                          >
                            <GitFork className="h-3 w-3" />
                            <span>{l("族谱位置", "Lineage")}</span>
                          </Link>
                          <Link
                            href={paperHref(p.canonical_key)}
                            className="inline-flex items-center gap-1 font-medium text-[#161614] hover:text-[#B85A3A]"
                          >
                            <BookOpen className="h-3 w-3" />
                            <span>
                              {p.has_review
                                ? l("阅读精读", "Read Monograph")
                                : l("进入精读室", "Deep Read")}
                            </span>
                          </Link>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </CollapsibleInspector>
        </div>
      )}
    </div>
  );
}
