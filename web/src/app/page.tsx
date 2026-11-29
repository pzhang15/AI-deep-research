"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Code2,
  ExternalLink,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Sparkles,
} from "lucide-react";
import {
  apiFetch,
  ArtifactDetailResponse,
  ArtifactItem,
  consumeSSE,
} from "@/lib/api";
import { getPillarMeta, PILLARS } from "@/lib/pillars";
import { AskTexDrawer } from "@/components/AskTexDrawer";
import { DisplayEquationBlock, MarkdownMath } from "@/components/MarkdownMath";

type SnrMode = "high" | "reviewed" | "bilingual" | "all";
type WorkspaceTab = "pass1" | "code_eq" | "pass2" | "pass3";

export default function EnterpriseSignalWorkspace() {
  const [items, setItems] = useState<ArtifactItem[]>([]);
  const [loadingList, setLoadingList] = useState(true);

  // Triage filters
  const [snrMode, setSnrMode] = useState<SnrMode>("high");
  const [pillar, setPillar] = useState<string>("all");
  const [search, setSearch] = useState("");

  // Selected Workspace Document
  const [selectedKey, setSelectedKey] = useState<string>("arxiv:2502.16982");
  const [detail, setDetail] = useState<ArtifactDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [wsTab, setWsTab] = useState<WorkspaceTab>("pass1");
  const [copilotOpen, setCopilotOpen] = useState(true);

  // Live deep-dive state
  const [diving, setDiving] = useState(false);
  const [diveMsg, setDiveMsg] = useState("");

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const qs = new URLSearchParams({ limit: "100" });
      if (pillar !== "all") qs.set("pillar", pillar);
      if (snrMode === "bilingual") qs.set("bilingual_only", "true");
      if (snrMode === "reviewed") qs.set("has_review_only", "true");
      if (search.trim()) qs.set("q", search.trim());

      const res = await apiFetch<{ items: ArtifactItem[] }>(`/api/radar?${qs.toString()}`);
      setItems(res.items);
    } finally {
      setLoadingList(false);
    }
  }, [pillar, snrMode, search]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const visibleItems = useMemo(() => {
    if (snrMode === "high") {
      return items.filter((it) => it.total_score >= 70 || it.has_review || it.is_bilingual);
    }
    return items;
  }, [items, snrMode]);

  const loadSelectedDetail = useCallback(async (key: string) => {
    if (!key) return;
    setLoadingDetail(true);
    try {
      const res = await apiFetch<ArtifactDetailResponse>(
        `/api/artifacts/${encodeURIComponent(key)}/detail`
      );
      setDetail(res);
    } catch {
      setDetail(null);
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    if (selectedKey) {
      loadSelectedDetail(selectedKey);
    }
  }, [selectedKey, loadSelectedDetail]);

  const runDeepDiveOnSelected = async () => {
    if (!selectedKey || diving) return;
    setDiving(true);
    setDiveMsg("正在拉取 arXiv .tar.gz 源码...");
    try {
      await consumeSSE(
        `/api/artifacts/${encodeURIComponent(selectedKey)}/deep-dive`,
        null,
        (evt) => {
          if (evt.event === "progress") {
            setDiveMsg(`${evt.step}: ${evt.message}`);
          } else if (evt.event === "complete") {
            setDiveMsg("");
          }
        }
      );
      await Promise.all([loadList(), loadSelectedDetail(selectedKey)]);
    } finally {
      setDiving(false);
    }
  };

  const art = detail?.artifact;
  const rev = detail?.review;

  return (
    <div className="flex h-screen w-full overflow-hidden">
      {/* ==================== PANE 1: COMPACT TRIAGE FEED ==================== */}
      <section className="flex w-full md:w-[360px] lg:w-[390px] shrink-0 flex-col border-r border-[#E6E3D8] bg-[#FAF9F5]">
        {/* Triage Toolbar */}
        <div className="border-b border-[#E6E3D8] p-3 space-y-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A8880]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="快速筛选论文、机构、概念..."
              className="w-full rounded-md border border-[#E0DDD2] bg-white py-1.5 pl-8 pr-3 text-xs text-[#141413] placeholder:text-[#9C9A92] focus:border-[#C96442] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-md bg-[#EFECE4] p-0.5 text-[11px]">
              {(
                [
                  { id: "high", label: "高信噪" },
                  { id: "reviewed", label: ".tex 已拆" },
                  { id: "bilingual", label: "中英共振" },
                  { id: "all", label: "全部" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSnrMode(m.id)}
                  className={`rounded px-2 py-1 transition-colors ${
                    snrMode === m.id
                      ? "bg-white font-medium text-[#141413] shadow-[0_1px_1px_rgba(0,0,0,0.04)]"
                      : "text-[#6E6C66] hover:text-[#141413]"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <select
              value={pillar}
              onChange={(e) => setPillar(e.target.value)}
              className="rounded-md border border-[#E0DDD2] bg-white px-2 py-1 text-[11px] text-[#3D3C38] focus:outline-none"
            >
              <option value="all">全部支柱</option>
              {PILLARS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.short} {p.nameZh}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Scrollable High-SNR Signal List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[#ECE9DF]">
          {loadingList ? (
            <div className="flex items-center gap-2 p-6 text-xs text-[#8A8880]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              正在加载信号列表...
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="p-6 text-xs text-[#8A8880]">无匹配条目。</div>
          ) : (
            visibleItems.map((it) => {
              const active = it.canonical_key === selectedKey;
              const pm = getPillarMeta(it.primary_pillar);
              const lab = it.enrichment?.scholar?.labs?.[0];
              return (
                <button
                  key={it.canonical_key}
                  type="button"
                  onClick={() => setSelectedKey(it.canonical_key)}
                  className={`w-full px-3.5 py-3 text-left transition-colors ${
                    active ? "bg-white" : "hover:bg-[#F4F2EB]"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="w-9 shrink-0 pt-0.5 text-right font-mono">
                      <div
                        className={`text-xs font-semibold ${
                          it.total_score >= 92 ? "text-[#C96442]" : "text-[#141413]"
                        }`}
                      >
                        {it.total_score.toFixed(1)}
                      </div>
                      {it.has_review && (
                        <div className="mt-0.5 text-[9px] text-[#3B6E5C]">.tex</div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] text-[#7A7870] truncate">
                        <span className="font-mono font-medium text-[#3D3C38]">{pm.short}</span>
                        {lab && (
                          <>
                            <span>·</span>
                            <span className="truncate">{lab}</span>
                          </>
                        )}
                        {it.is_bilingual && (
                          <>
                            <span>·</span>
                            <span className="text-[#C96442] font-medium">中英共振</span>
                          </>
                        )}
                      </div>
                      <div
                        className={`font-serif-editorial text-[14px] leading-snug line-clamp-2 ${
                          active ? "font-semibold text-[#141413]" : "text-[#222220]"
                        }`}
                      >
                        {it.title}
                      </div>
                      <p className="text-[11.5px] leading-relaxed text-[#6E6C66] line-clamp-2">
                        {it.tldr_zh || it.summary_text}
                      </p>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* ==================== PANE 2: MARKDOWN + FORMULA + CODE WORKSPACE ==================== */}
      <section className="hidden md:flex flex-1 min-w-0 flex-col bg-white">
        {/* Sticky Document Workspace Header */}
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-[#E6E3D8] bg-[#FAF9F5] px-5">
          <div className="flex items-center gap-1">
            {(
              [
                { id: "pass1", label: "Pass 1 · 原理与Markdown预览" },
                { id: "code_eq", label: "公式 + 训练源码核验" },
                { id: "pass2", label: "Pass 2 · 审稿与消融表" },
                { id: "pass3", label: "Pass 3 · 跨支柱假说" },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setWsTab(t.id)}
                className={`rounded-md px-2.5 py-1 text-xs transition-colors ${
                  wsTab === t.id
                    ? "bg-white font-medium text-[#141413] shadow-[0_1px_2px_rgba(0,0,0,0.05)]"
                    : "text-[#6E6C66] hover:text-[#141413]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs">
            {art && (
              <Link
                href={`/artifact/${encodeURIComponent(art.canonical_key)}`}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-[#6E6C66] hover:bg-[#EFECE4] hover:text-[#141413]"
                title="独立阅读页"
              >
                独立页 <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            )}
            <button
              type="button"
              onClick={() => setCopilotOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded border border-[#DCD8CC] bg-white px-2.5 py-1 text-xs text-[#2C2B29] hover:border-[#141413]"
            >
              {copilotOpen ? (
                <PanelRightClose className="h-3.5 w-3.5" />
              ) : (
                <PanelRightOpen className="h-3.5 w-3.5" />
              )}
              <span>.tex 追问栏</span>
            </button>
          </div>
        </header>

        {/* Workspace Body + Optional Right Copilot Panel */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto px-8 py-7">
            {loadingDetail || !art ? (
              <div className="flex items-center gap-2 py-20 text-sm text-[#8A8880]">
                <Loader2 className="h-4 w-4 animate-spin" />
                正在加载论文工作区...
              </div>
            ) : (
              <div className="mx-auto max-w-3xl space-y-6">
                {/* Document Metadata Banner */}
                <div className="space-y-3 border-b border-[#E6E3D8] pb-5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#6E6C66]">
                    <span className="font-mono font-semibold text-[#C96442]">
                      SNR {art.total_score.toFixed(1)}
                    </span>
                    <span>·</span>
                    <span className="font-mono">{art.canonical_key}</span>
                    {(art.enrichment?.scholar?.citation_count || 0) > 0 && (
                      <>
                        <span>·</span>
                        <span className="font-mono">
                          引用 {art.enrichment?.scholar?.citation_count?.toLocaleString()}
                        </span>
                      </>
                    )}
                    {art.primary_url && (
                      <a
                        href={art.primary_url}
                        target="_blank"
                        rel="noreferrer"
                        className="ml-auto inline-flex items-center gap-1 font-mono text-[#575652] hover:text-[#141413]"
                      >
                        arXiv <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {art.github_repo && (
                      <a
                        href={`https://github.com/${art.github_repo}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[#3B6E5C] hover:underline"
                      >
                        {art.github_repo} <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>

                  <h1 className="font-serif-editorial text-2xl font-semibold leading-tight text-[#141413]">
                    {art.title}
                  </h1>

                  <div className="rounded-lg bg-[#FAF9F5] border border-[#E6E3D8] px-4 py-3 text-[13.5px] leading-relaxed text-[#2C2B29]">
                    {art.tldr_zh || art.summary_text}
                  </div>

                  {!rev && (
                    <div className="flex items-center justify-between gap-4 rounded-lg bg-[#F3F1EA] px-4 py-3 text-xs">
                      <span className="text-[#575652]">
                        {diveMsg || "该条目尚未解包 .tar.gz 提取原始 LaTeX 方程与 GitHub 训练代码。"}
                      </span>
                      <button
                        type="button"
                        disabled={diving}
                        onClick={runDeepDiveOnSelected}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[#141413] px-3 py-1.5 font-medium text-[#FAF9F5] hover:bg-[#C96442] disabled:opacity-40"
                      >
                        {diving ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        {diving ? "正在解析..." : "拉取 .tex 源码拆解"}
                      </button>
                    </div>
                  )}
                </div>

                {/* Tab Views rendered via Mature GFM + KaTeX + Highlight.js */}
                {rev ? (
                  <>
                    {wsTab === "pass1" && <MarkdownMath content={rev.deconstruction_md} />}

                    {wsTab === "code_eq" && (
                      <div className="space-y-8">
                        <section className="space-y-3">
                          <h2 className="font-serif-editorial text-lg font-semibold text-[#141413]">
                            原文 `.tex` 数学公式拆解 ({rev.extracted_equations.length})
                          </h2>
                          {rev.extracted_equations.length === 0 ? (
                            <p className="text-xs text-[#8A8880]">未检测到独立 equation/align 环境。</p>
                          ) : (
                            rev.extracted_equations.map((eq, idx) => (
                              <DisplayEquationBlock
                                key={idx}
                                latex={eq.latex}
                                label={eq.label || `${eq.env} #${idx + 1}`}
                              />
                            ))
                          )}
                        </section>

                        <section className="space-y-3 border-t border-[#E6E3D8] pt-6">
                          <h2 className="font-serif-editorial text-lg font-semibold text-[#141413] flex items-center gap-2">
                            <Code2 className="h-4 w-4 text-[#3B6E5C]" />
                            开源训练代码实现对照 ({rev.extracted_code.length})
                          </h2>
                          {rev.extracted_code.length === 0 ? (
                            <p className="text-xs text-[#8A8880]">未关联开源训练脚本。</p>
                          ) : (
                            rev.extracted_code.map((sn, idx) => (
                              <div key={idx} className="space-y-1.5">
                                <div className="flex items-center justify-between font-mono text-xs text-[#6E6C66]">
                                  <span>
                                    {sn.repo}/{sn.path}
                                  </span>
                                  <a
                                    href={sn.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="hover:text-[#141413] underline"
                                  >
                                    查看完整源码 ↗
                                  </a>
                                </div>
                                <MarkdownMath
                                  content={`\`\`\`${sn.language || "python"}\n${sn.code}\n\`\`\``}
                                />
                              </div>
                            ))
                          )}
                        </section>
                      </div>
                    )}

                    {wsTab === "pass2" && <MarkdownMath content={rev.critique_md} />}

                    {wsTab === "pass3" && <MarkdownMath content={rev.synthesis_md} />}
                  </>
                ) : (
                  <div className="markdown-body">
                    <h2>Abstract</h2>
                    <p>{art.summary_text}</p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ==================== PANE 3: COLLAPSIBLE .TEX COPILOT ==================== */}
          {copilotOpen && art && (
            <div className="w-[330px] lg:w-[360px] shrink-0 border-l border-[#E6E3D8] bg-[#F3F1EA]/60 p-3 overflow-y-auto">
              <AskTexDrawer
                canonicalKey={art.canonical_key}
                hasEprintCache={Boolean(detail?.has_eprint_cache)}
                vertexReady={Boolean(detail?.vertex_ready)}
              />
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
