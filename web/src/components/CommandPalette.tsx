"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  Compass,
  GitFork,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { apiFetch, ArtifactItem, paperHref, PapersFeedResponse } from "@/lib/api";
import { getPillarMeta } from "@/lib/pillars";

const ARXIV_EXTRACT_RE = /(?:arxiv\.org\/(?:abs|pdf|e-print)\/|arXiv:)?(\d{4}\.\d{4,5})/i;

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
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [papers, setPapers] = useState<ArtifactItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    setTimeout(() => inputRef.current?.focus(), 20);
    setLoading(true);
    apiFetch<PapersFeedResponse>("/api/papers?limit=150")
      .then((res) => setPapers(res.items))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [open]);

  const detectedArxiv = useMemo(() => {
    const m = query.trim().match(ARXIV_EXTRACT_RE);
    return m ? m[1] : null;
  }, [query]);

  const matchedPapers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return papers.slice(0, 8);
    return papers
      .filter((p) => {
        const hay = `${p.short_moniker} ${p.title} ${p.subtopic} ${p.authors} ${p.canonical_key} ${p.tldr_zh}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 9);
  }, [papers, query]);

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
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-[#161614]/25 pt-[11vh] px-4 backdrop-blur-[2px]">
      <div className="fixed inset-0" onClick={onClose} />
      <div
        role="dialog"
        aria-label="全局研究指令面板"
        className="relative z-10 w-full max-w-xl overflow-hidden rounded-xl border border-[#DFDBD0] bg-[#FAF8F4] shadow-[0_24px_60px_-15px_rgba(22,22,20,0.22)]"
      >
        {/* Search & Dispatch Input */}
        <div className="flex items-center gap-3 border-b border-[#E6E2D6] bg-white px-4 py-3.5">
          <Search className="h-4 w-4 shrink-0 text-[#8A877E]" />
          <input
            ref={inputRef}
            id="command-palette-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="检索论文、技术概念，或粘贴 arXiv 编号派发源码精读..."
            className="flex-1 bg-transparent text-[14px] text-[#161614] placeholder:text-[#9A978E] focus:outline-none"
          />
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#8A877E]" />}
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[#8A877E] hover:bg-[#F3EFE6] hover:text-[#161614]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="max-h-[62vh] overflow-y-auto p-2 space-y-3">
          {/* Direct arXiv Deep-Read Dispatch Callout */}
          {detectedArxiv && (
            <div className="px-1 pt-1">
              <button
                type="button"
                onClick={() => {
                  onDispatchDeepDive(detectedArxiv);
                  onClose();
                }}
                className="flex w-full items-center justify-between rounded-lg border border-[#DEC9BE] bg-[#FBF4F0] px-3.5 py-2.5 text-left transition-colors hover:bg-[#F6EAE3]"
              >
                <div className="flex items-center gap-2.5">
                  <Sparkles className="h-4 w-4 text-[#B85A3A]" />
                  <div>
                    <div className="text-[13px] font-medium text-[#161614]">
                      拉取 arXiv:{detectedArxiv} 源码并生成深度精读手稿
                    </div>
                    <div className="text-[11.5px] text-[#6B6961]">
                      自动解包 .tex 数学公式、关联训练仓库并织入演化族谱
                    </div>
                  </div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 text-[#B85A3A]" />
              </button>
            </div>
          )}

          {/* Paper Results */}
          <div>
            <div className="px-3 py-1 font-mono text-[10.5px] uppercase tracking-wider text-[#8A877E]">
              {query.trim() ? `匹配文献 (${matchedPapers.length})` : "近期与经典核心文献"}
            </div>
            {matchedPapers.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-[#8A877E]">
                未找到匹配文献。直接输入如 <code>2501.00663</code> 可从 arXiv 实时采集并精读。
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
                        active ? "bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]" : "hover:bg-white/70"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: pm.hex }}
                          />
                          <span className="font-mono text-[11px] text-[#7D7A71]">
                            {p.published_ym}
                          </span>
                          <span className="truncate text-[13.5px] font-medium text-[#161614]">
                            {p.short_moniker}
                          </span>
                          <span className="hidden sm:inline truncate text-xs text-[#7D7A71]">
                            — {p.title}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate pl-3.5 text-[11.5px] text-[#6B6961]">
                          {p.subtopic} · {p.tldr_zh}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {p.has_review && (
                          <span className="rounded bg-[#EEF2EE] px-1.5 py-0.5 text-[10px] text-[#366857]">
                            精读
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            selectPaper(p, true);
                          }}
                          title="在演化族谱中定位"
                          className="rounded p-1 text-[#8A877E] hover:bg-[#F3EFE6] hover:text-[#161614]"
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

          {/* Ambient Research Navigation & Background Sync */}
          <div className="border-t border-[#E6E2D6] pt-2">
            <div className="px-3 py-1 font-mono text-[10.5px] uppercase tracking-wider text-[#8A877E]">
              研究动作与视图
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
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[#3A3935] hover:bg-white transition-colors"
              >
                <RefreshCw className={`h-3.5 w-3.5 text-[#7D7A71] ${syncing ? "animate-spin" : ""}`} />
                <span>{syncing ? "正在采集最新文献..." : "静默同步多源学术文献"}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  router.push("/lineage");
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[#3A3935] hover:bg-white transition-colors"
              >
                <GitFork className="h-3.5 w-3.5 text-[#7D7A71]" />
                <span>打开时间×泳道演化族谱</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  router.push("/reads");
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[#3A3935] hover:bg-white transition-colors"
              >
                <BookOpen className="h-3.5 w-3.5 text-[#7D7A71]" />
                <span>浏览深度精读手稿文库</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  router.push("/ops");
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[#6B6961] hover:bg-white transition-colors"
              >
                <Compass className="h-3.5 w-3.5 text-[#8A877E]" />
                <span>查看底层信源连接状态</span>
              </button>
            </div>
          </div>
        </div>

        <footer className="flex items-center justify-between border-t border-[#E6E2D6] bg-[#F3EFE6]/70 px-4 py-2 font-mono text-[10.5px] text-[#7D7A71]">
          <span>↑↓ 选择 · Enter 进入精读 · ⌘Enter 族谱溯源</span>
          <span>ESC 关闭</span>
        </footer>
      </div>
    </div>
  );
}
