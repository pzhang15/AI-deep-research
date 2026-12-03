"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowRight,
  BookOpen,
  GitFork,
  Loader2,
  Network,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { apiFetch, ArtifactItem, paperHref, PapersFeedResponse } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta, pillarColor } from "@/lib/pillars";

const ARXIV_EXTRACT_RE =
  /(?:arxiv\.org\/(?:abs|pdf|e-print|html)\/|arXiv:\s*|^)(\d{2})(\d{2})\.(\d{4,5})(?:v\d+)?$/i;

export function CommandPalette({
  open,
  onClose,
  onDispatchDeepDive,
  onSyncFeeds,
}: {
  open: boolean;
  onClose: () => void;
  onDispatchDeepDive: (arxivTarget: string) => void;
  onSyncFeeds: () => Promise<void>;
}) {
  const router = useRouter();
  const { resolvedTheme, l, paperTitle, paperSubtopic, paperThesis } = useWorkbench();
  const isDark = resolvedTheme === "dark";
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [defaultPapers, setDefaultPapers] = useState<ArtifactItem[]>([]);
  const [remoteMatches, setRemoteMatches] = useState<ArtifactItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setRemoteMatches(null);
    setActiveIndex(0);
    setTimeout(() => inputRef.current?.focus(), 20);
    setLoading(true);
    apiFetch<PapersFeedResponse>("/api/papers?limit=30")
      .then((res) => setDefaultPapers(res.items))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [open]);

  // Server-side SQLite FTS5 search across 3,000–50,000+ papers
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setRemoteMatches(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      apiFetch<PapersFeedResponse>(
        `/api/papers?q=${encodeURIComponent(trimmed)}&limit=16`
      )
        .then((res) => {
          if (!cancelled) setRemoteMatches(res.items);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 130);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const detectedArxiv = useMemo(() => {
    const m = query.trim().match(ARXIV_EXTRACT_RE);
    if (!m) return null;
    const yy = Number(m[1]);
    const mm = Number(m[2]);
    if (mm < 1 || mm > 12 || yy < 7 || yy > 28) return null;
    return `${m[1]}${m[2]}.${m[3]}`;
  }, [query]);

  const matchedPapers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return defaultPapers.slice(0, 8);
    if (remoteMatches !== null) return remoteMatches.slice(0, 12);
    return defaultPapers
      .filter((p) => {
        const hay = `${p.short_moniker} ${p.title} ${p.title_zh} ${p.authors} ${p.canonical_key}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 10);
  }, [defaultPapers, remoteMatches, query]);

  const selectPaper = useCallback(
    (p: ArtifactItem, toLineage = false) => {
      onClose();
      if (toLineage) {
        router.push(`/lineage?focus=${encodeURIComponent(p.canonical_key)}`);
      } else {
        router.push(paperHref(p.canonical_key));
      }
    },
    [onClose, router]
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => Math.min(i + 1, Math.max(0, matchedPapers.length - 1)));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (e.key === "Enter") {
        if (detectedArxiv && matchedPapers.length === 0) {
          e.preventDefault();
          onDispatchDeepDive(detectedArxiv);
          onClose();
        } else if (matchedPapers[activeIndex]) {
          e.preventDefault();
          selectPaper(matchedPapers[activeIndex], e.metaKey || e.ctrlKey);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, matchedPapers, activeIndex, detectedArxiv, onClose, onDispatchDeepDive, selectPaper]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-[11vh] px-4 backdrop-blur-[2px]">
      <div className="fixed inset-0" onClick={onClose} />
      <div
        role="dialog"
        aria-label={l("全局研究指令面板", "Workbench Command Palette")}
        className="relative z-10 w-full max-w-xl overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3.5">
          <Search className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" />
          <input
            ref={inputRef}
            id="command-palette-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={l(
              "检索文献、概念，或粘贴 arXiv 编号生成精读手稿...",
              "Search papers, concepts, or paste an arXiv ID for deep read..."
            )}
            className="flex-1 bg-transparent text-[14px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
          />
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--ink-muted)]" />}
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="max-h-[62vh] overflow-y-auto p-2 space-y-3">
          {detectedArxiv && (
            <div className="px-1 pt-1">
              <button
                type="button"
                onClick={() => {
                  onDispatchDeepDive(detectedArxiv);
                  onClose();
                }}
                className="flex w-full items-center justify-between rounded-lg border border-[var(--accent-terracotta)]/40 bg-[var(--accent-terracotta-soft)] px-3.5 py-2.5 text-left transition-colors hover:opacity-90"
              >
                <div className="flex items-center gap-2.5">
                  <Sparkles className="h-4 w-4 text-[var(--accent-terracotta)]" />
                  <div>
                    <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                      {l(
                        `拉取 arXiv:${detectedArxiv} 源码并生成深度精读手稿`,
                        `Unpack arXiv:${detectedArxiv} source & compose Deep Reading monograph`
                      )}
                    </div>
                    <div className="text-[11.5px] text-[var(--ink-secondary)]">
                      {l(
                        "自动提取数学方程、核验开源训练代码并织入演化族谱",
                        "Extracts LaTeX equations, verifies training code, and links lineage"
                      )}
                    </div>
                  </div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 text-[var(--accent-terracotta)]" />
              </button>
            </div>
          )}

          <div>
            <div className="px-3 py-1 font-mono text-[10.5px] uppercase tracking-wider text-[var(--ink-muted)]">
              {query.trim()
                ? l(`匹配文献 (${matchedPapers.length})`, `Matching Papers (${matchedPapers.length})`)
                : l("核心研究文献", "Core Research Papers")}
            </div>
            {matchedPapers.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-[var(--ink-secondary)]">
                {l(
                  "未找到匹配文献。直接输入如 2501.00663 可从 arXiv 实时采集并生成精读。",
                  "No local matches. Enter an arXiv ID like 2501.00663 to ingest and compose a deep read."
                )}
              </div>
            ) : (
              <div className="space-y-0.5">
                {matchedPapers.map((p, idx) => {
                  const pm = getPillarMeta(p.primary_pillar);
                  const active = idx === activeIndex;
                  return (
                    <div
                      key={p.canonical_key}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => selectPaper(p, false)}
                      className={`group flex items-center justify-between gap-3 rounded-lg px-3 py-2 cursor-pointer transition-colors ${
                        active ? "bg-[var(--bg-surface)] shadow-2xs" : "hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: pillarColor(pm, isDark) }}
                          />
                          <span className="font-mono text-[11px] text-[var(--ink-secondary)]">
                            {p.published_ym}
                          </span>
                          <span className="truncate text-[13.5px] font-medium text-[var(--ink-primary)]">
                            {p.short_moniker}
                          </span>
                          <span className="hidden sm:inline truncate text-xs text-[var(--ink-secondary)]">
                            — {paperTitle(p)}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate pl-3.5 text-[11.5px] text-[var(--ink-muted)]">
                          {paperSubtopic(p)} · {paperThesis(p)}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {p.has_review && (
                          <span className="rounded bg-[var(--accent-sage-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-sage)]">
                            {l("精读", "Read")}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            selectPaper(p, true);
                          }}
                          title={l("在演化族谱中定位", "Locate in Lineage Canvas")}
                          className="rounded p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                        >
                          <GitFork className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="border-t border-[var(--border-hairline)] pt-2">
            <div className="px-3 py-1 font-mono text-[10.5px] uppercase tracking-wider text-[var(--ink-muted)]">
              {l("快捷动作与工作区", "Quick Actions & Views")}
            </div>
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2 px-1">
              <button
                type="button"
                disabled={syncing}
                onClick={async () => {
                  setSyncing(true);
                  try {
                    await onSyncFeeds();
                    onClose();
                  } finally {
                    setSyncing(false);
                  }
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--ink-body)] hover:bg-[var(--bg-surface)] transition-colors"
              >
                <RefreshCw className={`h-3.5 w-3.5 text-[var(--ink-secondary)] ${syncing ? "animate-spin" : ""}`} />
                <span>
                  {syncing
                    ? l("正在同步多源信源...", "Syncing research feeds...")
                    : l("快速同步全部启用信息源", "Sync All Enabled Sources")}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  router.push("/pipeline");
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--ink-body)] hover:bg-[var(--bg-surface)] transition-colors"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--accent-terracotta)]" />
                <span>{l("打开采集管线控制台", "Open Pipeline Control Console")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  router.push("/");
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--ink-body)] hover:bg-[var(--bg-surface)] transition-colors"
              >
                <Activity className="h-3.5 w-3.5 text-[var(--ink-secondary)]" />
                <span>{l("打开周度方向态势看板", "Open Weekly Pulse Dashboard")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  router.push("/lineage");
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--ink-body)] hover:bg-[var(--bg-surface)] transition-colors"
              >
                <GitFork className="h-3.5 w-3.5 text-[var(--ink-secondary)]" />
                <span>{l("打开交互式演化族谱", "Open Interactive Lineage")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  router.push("/ontology");
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--ink-body)] hover:bg-[var(--bg-surface)] transition-colors"
              >
                <Network className="h-3.5 w-3.5 text-[var(--accent-terracotta)]" />
                <span>{l("打开 AI 方法论与工具知识本体", "Open AI Knowledge Ontology")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  router.push("/notes");
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--ink-body)] hover:bg-[var(--bg-surface)] transition-colors"
              >
                <BookOpen className="h-3.5 w-3.5 text-[var(--ink-secondary)]" />
                <span>{l("打开研究笔记总览", "Open Research Notes Overview")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  router.push("/settings");
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--ink-body)] hover:bg-[var(--bg-surface)] transition-colors"
              >
                <Settings className="h-3.5 w-3.5 text-[var(--ink-secondary)]" />
                <span>{l("打开界面与精读设置", "Open Workbench Settings")}</span>
              </button>
            </div>
          </div>
        </div>

        <footer className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2 font-mono text-[10.5px] text-[var(--ink-secondary)]">
          <span>
            {l(
              "↑↓ 选择 · Enter 进入精读 · ⌘Enter 族谱定位",
              "↑↓ Select · Enter Deep Read · ⌘Enter Lineage"
            )}
          </span>
          <span>{l("ESC 关闭", "ESC Close")}</span>
        </footer>
      </div>
    </div>
  );
}
