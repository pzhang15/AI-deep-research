"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  GitFork,
  Loader2,
  MessageSquare,
  Send,
  Sparkles,
} from "lucide-react";
import {
  apiFetch,
  ArtifactDetailResponse,
  consumeSSE,
  HypothesisItem,
  paperHref,
} from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta, RELATION_META, SHACKLE_META } from "@/lib/pillars";
import {
  CollapsibleInspector,
  InspectorToggleButton,
} from "./CollapsibleInspector";
import { DisplayEquationBlock, MarkdownMath } from "./MarkdownMath";

const STATUS_DISPLAY: Record<
  HypothesisItem["status"],
  { zh: string; en: string }
> = {
  proposed: { zh: "候选", en: "Proposed" },
  queued: { zh: "待验证", en: "Queued" },
  validated: { zh: "已证实", en: "Validated" },
  falsified: { zh: "已证伪", en: "Falsified" },
};

export function DeepReadingStudio({ canonicalKey }: { canonicalKey: string }) {
  const {
    locale,
    inspectorOpen,
    setInspectorOpen,
    toggleInspector,
    l,
    paperTitle,
    paperSecondaryTitle,
    paperSubtopic,
    paperThesis,
    paperHighlights,
    edgeShortDelta,
    hypText,
  } = useWorkbench();

  const [data, setData] = useState<ArtifactDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showHighlightsRecap, setShowHighlightsRecap] = useState(false);

  const [runningDive, setRunningDive] = useState(false);
  const [diveStep, setDiveStep] = useState("");

  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [answerMd, setAnswerMd] = useState("");
  const [askedPrompt, setAskedPrompt] = useState("");

  const quickPrompts =
    locale === "zh"
      ? [
          "核心数学更新律相比前作最本质的改动是什么？",
          "在超长上下文或分布式训练下有哪些显存与通信瓶颈？",
          "哪一组消融实验最有说服力，还有什么未测盲区？",
        ]
      : [
          "What is the exact mathematical delta over prior work?",
          "What are the HBM bandwidth and distributed parallelism bottlenecks?",
          "Which ablation table is most decisive, and what remains untested?",
        ];

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<ArtifactDetailResponse>(
        `/api/artifacts/${encodeURIComponent(canonicalKey)}/detail`
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [canonicalKey]);

  useEffect(() => {
    loadDetail();
    setAnswerMd("");
    setAskedPrompt("");
  }, [loadDetail]);

  const copyId = () => {
    navigator.clipboard.writeText(canonicalKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const toggleBookmark = async () => {
    if (!data) return;
    const res = await apiFetch<{ canonical_key: string; is_bookmarked: boolean }>(
      `/api/papers/${encodeURIComponent(canonicalKey)}/bookmark`,
      { method: "POST" }
    );
    setData({
      ...data,
      artifact: { ...data.artifact, is_bookmarked: res.is_bookmarked },
    });
  };

  const triggerDeepDive = async () => {
    if (runningDive) return;
    setRunningDive(true);
    setDiveStep(l("正在连接 arXiv 源码归档...", "Connecting to arXiv e-print archive..."));
    try {
      await consumeSSE(
        `/api/artifacts/${encodeURIComponent(canonicalKey)}/deep-dive`,
        null,
        (evt) => {
          if (evt.event === "progress") {
            setDiveStep(`${evt.step}: ${evt.message}`);
          }
        }
      );
      await loadDetail();
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
    } finally {
      setRunningDive(false);
      setDiveStep("");
    }
  };

  const updateHypothesisStatus = async (
    id: number,
    status: HypothesisItem["status"]
  ) => {
    await apiFetch(`/api/hypotheses/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
    if (!data) return;
    setData({
      ...data,
      hypotheses: data.hypotheses.map((h) =>
        h.id === id ? { ...h, status } : h
      ),
    });
  };

  const submitQuestion = async (qText: string) => {
    const trimmed = qText.trim();
    if (!trimmed || asking) return;
    setAsking(true);
    setAskedPrompt(trimmed);
    setAnswerMd("");
    setQuestion("");
    setInspectorOpen(true);

    try {
      const res = await fetch(
        `/api/artifacts/${encodeURIComponent(canonicalKey)}/ask`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: trimmed, lang: locale }),
        }
      );
      if (!res.ok || !res.body) {
        setAnswerMd(
          l("_暂时无法连接源码问答服务。_", "_Unable to reach source Q&A service._")
        );
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() || "";
        for (const chunk of parts) {
          const line = chunk.split("\n").find((ln) => ln.startsWith("data: "));
          if (!line) continue;
          try {
            const parsed = JSON.parse(line.slice(6));
            if (parsed.delta) {
              setAnswerMd((prev) => prev + String(parsed.delta));
            }
          } catch {}
        }
      }
    } finally {
      setAsking(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-6 py-24 flex items-center justify-center gap-2 text-sm text-[#7D7A71]">
        <Loader2 className="h-4 w-4 animate-spin" />
        {l("正在铺展深度精读手稿...", "Loading Deep Reading monograph...")}
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-20 text-sm text-[#5A5852]">
        {l("未找到文献", "Paper not found")} <code>{canonicalKey}</code>：{error}
      </div>
    );
  }

  const { artifact, review, lineage, hypotheses } = data;
  const pm = getPillarMeta(artifact.primary_pillar);
  const hl = paperHighlights(artifact);
  const secondaryTitle = paperSecondaryTitle(artifact);
  const labs = artifact.enrichment?.scholar?.labs || [];
  const cites = artifact.enrichment?.scholar?.citation_count || 0;

  const deconMd =
    locale === "zh"
      ? review?.deconstruction_md || ""
      : review?.deconstruction_en_md || review?.deconstruction_md || "";
  const critMd =
    locale === "zh"
      ? review?.critique_md || ""
      : review?.critique_en_md || review?.critique_md || "";
  const synthMd =
    locale === "zh"
      ? review?.synthesis_md || ""
      : review?.synthesis_en_md || review?.synthesis_md || "";

  return (
    <div className="mx-auto max-w-[1480px] px-5 sm:px-8 py-6 space-y-7">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6E2D6] pb-4 text-xs text-[#6B6961]">
        <div className="flex items-center gap-4">
          <Link
            href="/papers"
            className="inline-flex items-center gap-1.5 hover:text-[#161614] transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {l("返回文献工作台", "Back to Papers")}
          </Link>
          <span className="text-[#D5D0C3]">·</span>
          <Link
            href={`/lineage?focus=${encodeURIComponent(artifact.canonical_key)}`}
            className="inline-flex items-center gap-1.5 hover:text-[#B85A3A] transition-colors"
          >
            <GitFork className="h-3.5 w-3.5" />
            {l("在演化族谱中定位", "Locate in Lineage")}
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleBookmark}
            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] transition-colors ${
              artifact.is_bookmarked
                ? "border-[#DFC5B9] bg-[#FBF4F0] text-[#B85A3A]"
                : "border-[#DFDBD0] bg-white text-[#4A4843] hover:border-[#161614]"
            }`}
          >
            <Bookmark
              className="h-3 w-3"
              fill={artifact.is_bookmarked ? "currentColor" : "none"}
            />
            <span>{artifact.is_bookmarked ? l("已收藏", "Saved") : l("收藏", "Save")}</span>
          </button>

          <button
            type="button"
            onClick={copyId}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#DFDBD0] bg-white px-2.5 py-1 font-mono text-[11px] text-[#4A4843] hover:border-[#161614]"
          >
            {copied ? (
              <Check className="h-3 w-3 text-[#366857]" />
            ) : (
              <Copy className="h-3 w-3 text-[#8A877E]" />
            )}
            <span>{copied ? l("已复制", "Copied") : artifact.canonical_key}</span>
          </button>

          <a
            href={artifact.primary_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-[#DFDBD0] bg-white px-2.5 py-1 font-mono text-[11px] text-[#4A4843] hover:border-[#161614]"
          >
            arXiv <ExternalLink className="h-3 w-3" />
          </a>

          {artifact.github_repo && (
            <a
              href={`https://github.com/${artifact.github_repo}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-[#CDE0D8] bg-[#EDF3F0] px-2.5 py-1 font-mono text-[11px] text-[#366857] hover:underline"
            >
              {artifact.github_repo} <ExternalLink className="h-3 w-3" />
            </a>
          )}

          <InspectorToggleButton
            open={inspectorOpen}
            onToggle={toggleInspector}
            label={inspectorOpen ? l("收起问答栏", "Hide Q&A") : l("展开问答栏", "Ask Paper")}
          />
        </div>
      </div>

      {/* Monograph Masthead */}
      <header className="mx-auto max-w-4xl space-y-4">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#6B6961]">
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: pm.hex }}
          />
          <span className="font-medium text-[#161614]">
            {locale === "zh" ? pm.nameZh : pm.nameEn}
          </span>
          <span>·</span>
          <span>{paperSubtopic(artifact)}</span>
          <span>·</span>
          <span className="font-mono">{artifact.published_ym}</span>
          {cites > 0 && (
            <>
              <span>·</span>
              <span className="font-mono">
                {cites.toLocaleString()} {l("次引用", "citations")}
              </span>
            </>
          )}
          {artifact.shackles.map((sh) => {
            const sm = SHACKLE_META[sh];
            return (
              <span
                key={sh}
                className="rounded bg-[#F3EFE6] px-2 py-0.5 text-[11px] text-[#5A5852]"
              >
                {sm ? (locale === "zh" ? sm.zh : sm.en) : sh}
              </span>
            );
          })}
        </div>

        <h1 className="font-serif-editorial text-2xl sm:text-[32px] font-semibold leading-[1.24] text-[#161614]">
          {paperTitle(artifact)}
        </h1>
        {secondaryTitle && (
          <div className="text-sm text-[#6B6961]">{secondaryTitle}</div>
        )}

        {(labs.length > 0 || artifact.authors) && (
          <p className="text-[13.5px] leading-relaxed text-[#6B6961]">
            {labs.length > 0 && (
              <strong className="font-medium text-[#2E2D2A]">
                {labs.join(" · ")} —{" "}
              </strong>
            )}
            {artifact.authors}
          </p>
        )}

        {/* Collapsible Highlights Recap */}
        <div className="rounded-xl border border-[#E6E2D6] bg-[#F5F2EA]/80 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowHighlightsRecap((v) => !v)}
            className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs text-[#4A4843] hover:text-[#161614]"
          >
            <span className="min-w-0 pr-3">
              <strong className="font-mono text-[10.5px] uppercase tracking-wider text-[#8A877E] mr-2">
                {l("重点速览回顾", "Takeaways Recap")}
              </strong>
              <span className="text-[#2E2D2A]">{paperThesis(artifact)}</span>
            </span>
            {showHighlightsRecap ? (
              <ChevronUp className="h-4 w-4 shrink-0 text-[#7D7A71]" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0 text-[#7D7A71]" />
            )}
          </button>

          {showHighlightsRecap && (
            <div className="grid grid-cols-1 gap-4 border-t border-[#E6E2D6] bg-white px-5 py-4 text-xs leading-relaxed md:grid-cols-3">
              <div>
                <div className="font-semibold text-[#161614] mb-1">
                  {l("01 · 针对局限", "01 · Bottleneck")}
                </div>
                <p className="text-[#5A5852]">{hl.bottleneck}</p>
              </div>
              <div>
                <div className="font-semibold text-[#161614] mb-1">
                  {l("02 · 机制增量 Δ", "02 · Mechanism Delta")}
                </div>
                <p className="text-[#2E2D2A]">{hl.mechanism_delta}</p>
              </div>
              <div>
                <div className="font-semibold text-[#161614] mb-1">
                  {l("03 · 实证结论与边界", "03 · Verdict & Limits")}
                </div>
                <p className="text-[#5A5852]">{hl.empirical_verdict}</p>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Elastic Three-Zone Sanctuary: Left Sticky Outline + Center Essay + Collapsible Right Q&A */}
      <div className="flex flex-col lg:flex-row gap-8 items-start pt-1">
        {/* Left Sticky Outline & Lineage Context */}
        <aside className="hidden xl:block w-52 shrink-0 xl:sticky xl:top-6 space-y-6 text-xs">
          {review && (
            <div className="space-y-2">
              <div className="font-mono text-[10px] uppercase tracking-widest text-[#8A877E]">
                {l("精读目录", "Reading Outline")}
              </div>
              <nav className="space-y-1.5 border-l border-[#E6E2D6] pl-3 text-[#5A5852]">
                <a
                  href="#sec-first-principles"
                  className="block hover:text-[#161614] transition-colors"
                >
                  {l("§ 01 · 第一性原理与机制", "§ 01 · First Principles")}
                </a>
                {(review.extracted_equations.length > 0 ||
                  review.extracted_code.length > 0) && (
                  <a
                    href="#sec-math-code"
                    className="block hover:text-[#161614] transition-colors"
                  >
                    {l("§ 02 · 方程与源码对位", "§ 02 · Math & Code")}
                  </a>
                )}
                <a
                  href="#sec-critique"
                  className="block hover:text-[#161614] transition-colors"
                >
                  {l("§ 03 · 实验审计与边界", "§ 03 · Empirical Audit")}
                </a>
                <a
                  href="#sec-synthesis"
                  className="block hover:text-[#161614] transition-colors"
                >
                  {l("§ 04 · 跨脉推演与假说", "§ 04 · Synthesis & Hypotheses")}
                </a>
              </nav>
            </div>
          )}

          {(lineage.predecessors.length > 0 || lineage.successors.length > 0) && (
            <div className="space-y-3 border-t border-[#E6E2D6] pt-4">
              <div className="font-mono text-[10px] uppercase tracking-widest text-[#8A877E]">
                {l("上下游文献对照", "Lineage Context")}
              </div>

              {lineage.predecessors.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-[#8A877E]">
                    {l("← 前驱文献", "← Predecessors")}
                  </div>
                  {lineage.predecessors.map((edge) => (
                    <Link
                      key={edge.id}
                      href={paperHref(edge.from_key)}
                      className="block rounded-lg border border-[#ECE8DE] bg-white p-2 hover:border-[#B85A3A] transition-colors"
                    >
                      <div className="font-medium text-[#161614]">
                        {edge.node?.short_moniker || edge.from_key}
                      </div>
                      <div className="mt-0.5 text-[10.5px] text-[#6B6961] line-clamp-2">
                        Δ {edgeShortDelta(edge)}
                      </div>
                    </Link>
                  ))}
                </div>
              )}

              {lineage.successors.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-[#8A877E]">
                    {l("后续衍生 →", "Successors →")}
                  </div>
                  {lineage.successors.map((edge) => {
                    const rel =
                      RELATION_META[edge.relation_type] || RELATION_META.extends;
                    return (
                      <Link
                        key={edge.id}
                        href={paperHref(edge.to_key)}
                        className="block rounded-lg border border-[#ECE8DE] bg-white p-2 hover:border-[#B85A3A] transition-colors"
                      >
                        <div className="font-medium text-[#161614]">
                          {edge.node?.short_moniker || edge.to_key}
                        </div>
                        <div className="mt-0.5 text-[10.5px] text-[#6B6961] line-clamp-2">
                          {locale === "zh" ? rel.badgeZh : rel.badgeEn} ·{" "}
                          {edgeShortDelta(edge)}
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </aside>

        {/* Center Reading Column */}
        <div className="flex-1 min-w-0 w-full max-w-3xl mx-auto space-y-8">
          {!review ? (
            <div className="space-y-6">
              <div className="card-elevated rounded-2xl p-6 sm:p-8 space-y-4">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <div className="font-mono text-[10.5px] uppercase tracking-widest text-[#B85A3A]">
                      {l("深度精读室", "Deep Reading Studio")}
                    </div>
                    <h2 className="font-serif-editorial text-lg font-semibold text-[#161614]">
                      {l(
                        "该文献尚未生成源码级深度精读手稿",
                        "Source-Level Deep Reading Monograph Not Yet Generated"
                      )}
                    </h2>
                    <p className="text-xs leading-relaxed text-[#6B6961]">
                      {diveStep ||
                        l(
                          "点击右侧按钮自动拉取 arXiv 源码包提取原始数学公式、关联训练仓库并撰写完整四幕式精读手稿。",
                          "Click to unpack the arXiv e-print tarball, extract core LaTeX equations, verify training code, and compose a 4-part monograph."
                        )}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={runningDive}
                    onClick={triggerDeepDive}
                    className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-[#161614] px-4 py-2.5 text-xs font-medium text-[#FAF8F4] hover:bg-[#B85A3A] transition-colors disabled:opacity-50"
                  >
                    {runningDive ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {runningDive
                        ? l("正在精读拆解...", "Composing...")
                        : l("生成深度精读手稿", "Compose Monograph")}
                    </span>
                  </button>
                </div>
              </div>

              <article className="card-elevated rounded-2xl p-6 sm:p-8 markdown-body">
                <h2>{l("原文摘要", "Abstract")}</h2>
                <p>{artifact.summary_text}</p>
              </article>
            </div>
          ) : (
            <div className="space-y-8">
              <section
                id="sec-first-principles"
                className="card-elevated rounded-2xl p-6 sm:p-9 space-y-4 scroll-mt-6"
              >
                <div className="font-mono text-[10.5px] uppercase tracking-widest text-[#B85A3A]">
                  {l("§ 01 · 第一性原理与核心机制", "§ 01 · First Principles & Mechanism")}
                </div>
                <MarkdownMath content={deconMd} />
              </section>

              {(review.extracted_equations.length > 0 ||
                review.extracted_code.length > 0) && (
                <section
                  id="sec-math-code"
                  className="card-elevated rounded-2xl p-6 sm:p-9 space-y-6 scroll-mt-6"
                >
                  <div className="space-y-1 border-b border-[#EAE6DC] pb-4">
                    <div className="font-mono text-[10.5px] uppercase tracking-widest text-[#B85A3A]">
                      {l("§ 02 · 方程与代码对位核验", "§ 02 · Equations & Code Grounding")}
                    </div>
                    <h2 className="font-serif-editorial text-xl font-semibold text-[#161614]">
                      {l("核心数学方程与开源训练实现对照", "Extracted Equations & Training Implementation")}
                    </h2>
                  </div>

                  {review.extracted_equations.length > 0 && (
                    <div className="space-y-3">
                      <div className="text-xs font-medium text-[#5A5852]">
                        {l(
                          `原文关键方程摘录 (${review.extracted_equations.length})`,
                          `Extracted LaTeX Equations (${review.extracted_equations.length})`
                        )}
                      </div>
                      {review.extracted_equations.map((eq, idx) => (
                        <DisplayEquationBlock
                          key={idx}
                          latex={eq.latex}
                          label={eq.label || `${eq.env} #${idx + 1}`}
                        />
                      ))}
                    </div>
                  )}

                  {review.extracted_code.length > 0 && (
                    <div className="space-y-4 pt-2">
                      <div className="text-xs font-medium text-[#5A5852]">
                        {l(
                          `训练与模块实现片段 (${review.extracted_code.length})`,
                          `Verified Implementation Snippets (${review.extracted_code.length})`
                        )}
                      </div>
                      {review.extracted_code.map((sn, idx) => (
                        <div key={idx} className="space-y-1.5">
                          <div className="flex items-center justify-between font-mono text-[11px] text-[#6B6961]">
                            <span>
                              {sn.repo}/{sn.path}
                            </span>
                            <a
                              href={sn.url}
                              target="_blank"
                              rel="noreferrer"
                              className="underline hover:text-[#161614]"
                            >
                              {l("查看源文件 ↗", "View Source ↗")}
                            </a>
                          </div>
                          <MarkdownMath
                            content={`\`\`\`${sn.language || "python"}\n${sn.code}\n\`\`\``}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              <section
                id="sec-critique"
                className="card-elevated rounded-2xl p-6 sm:p-9 space-y-4 scroll-mt-6"
              >
                <div className="font-mono text-[10.5px] uppercase tracking-widest text-[#B85A3A]">
                  {l("§ 03 · 实验审计与边界批判", "§ 03 · Empirical Audit & Boundaries")}
                </div>
                <MarkdownMath content={critMd} />
              </section>

              <section
                id="sec-synthesis"
                className="card-elevated rounded-2xl p-6 sm:p-9 space-y-6 scroll-mt-6"
              >
                <div className="font-mono text-[10.5px] uppercase tracking-widest text-[#B85A3A]">
                  {l("§ 04 · 跨脉推演与可证伪假说", "§ 04 · Synthesis & Falsifiable Hypotheses")}
                </div>
                <MarkdownMath content={synthMd} />

                {hypotheses.length > 0 && (
                  <div className="border-t border-[#EAE6DC] pt-6 space-y-3.5">
                    <div className="flex items-center justify-between">
                      <h3 className="font-serif-editorial text-base font-semibold text-[#161614]">
                        {l(
                          `关联研究假说 (${hypotheses.length})`,
                          `Linked Research Hypotheses (${hypotheses.length})`
                        )}
                      </h3>
                      <Link
                        href="/hypotheses"
                        className="text-xs text-[#B85A3A] hover:underline"
                      >
                        {l("打开研究假说库 →", "Open Hypotheses →")}
                      </Link>
                    </div>

                    {hypotheses.map((h) => {
                      const ht = hypText(h);
                      return (
                        <div
                          key={h.id}
                          className="rounded-xl border border-[#E8E4D9] bg-[#FAF8F4] p-4 space-y-2.5 text-xs leading-relaxed"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-serif-editorial text-[14.5px] font-semibold text-[#161614]">
                              {ht.title}
                            </span>
                            <div className="flex items-center gap-1">
                              {(
                                ["proposed", "queued", "validated", "falsified"] as const
                              ).map((st) => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() => updateHypothesisStatus(h.id, st)}
                                  className={`rounded px-2 py-0.5 text-[10.5px] transition-colors ${
                                    h.status === st
                                      ? "bg-[#161614] text-[#FAF8F4] font-medium"
                                      : "text-[#8A877E] hover:text-[#161614]"
                                  }`}
                                >
                                  {locale === "zh"
                                    ? STATUS_DISPLAY[st].zh
                                    : STATUS_DISPLAY[st].en}
                                </button>
                              ))}
                            </div>
                          </div>

                          <p className="text-[#2E2D2A]">{ht.claim}</p>
                          <div className="rounded-lg border border-[#E8D5CB] bg-[#FBF4F0] px-3 py-2 text-[#6E3826]">
                            <strong>{l("证伪判据：", "Falsification: ")}</strong>
                            {ht.falsification}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>

        {/* Right Collapsible Q&A Panel */}
        <CollapsibleInspector
          open={inspectorOpen}
          onToggle={toggleInspector}
          title={l("原文与代码问答", "Source Q&A")}
          widthClass="lg:w-[320px] xl:w-[340px]"
        >
          <div className="card-elevated rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-[#B85A3A]" />
              <h2 className="font-serif-editorial text-[15.5px] font-semibold text-[#161614]">
                {l("向论文源码追问", "Ask Source & Code")}
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-[#6B6961]">
              {l(
                "基于该文献摘要、提取公式与代码上下文进行定向核验。",
                "Grounded technical Q&A over this paper's equations, text, and extracted code."
              )}
            </p>

            <div className="space-y-1.5">
              {quickPrompts.map((qp, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={asking}
                  onClick={() => submitQuestion(qp)}
                  className="w-full rounded-lg border border-[#ECE8DE] bg-[#FAF8F4] px-3 py-2 text-left text-[11.5px] text-[#3A3935] hover:border-[#B85A3A] hover:bg-white transition-colors disabled:opacity-50"
                >
                  {qp}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitQuestion(question);
              }}
              className="relative"
            >
              <input
                type="text"
                value={question}
                disabled={asking}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={l(
                  "输入具体数学或实现细节问题...",
                  "Ask about an equation or detail..."
                )}
                className="w-full rounded-lg border border-[#DFDBD0] bg-white py-2 pl-3 pr-9 text-xs text-[#161614] placeholder:text-[#9A978E] focus:border-[#B85A3A] focus:outline-none"
              />
              <button
                type="submit"
                disabled={asking || !question.trim()}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md bg-[#161614] p-1.5 text-[#FAF8F4] hover:bg-[#B85A3A] disabled:opacity-35"
              >
                {asking ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Send className="h-3 w-3" />
                )}
              </button>
            </form>

            {(askedPrompt || answerMd) && (
              <div className="max-h-96 overflow-y-auto rounded-xl border border-[#EAE6DC] bg-[#FAF8F4] p-3.5 space-y-2 text-xs">
                <div className="font-medium text-[#161614]">
                  {l("问题：", "Q: ")}
                  {askedPrompt}
                </div>
                {answerMd ? (
                  <MarkdownMath content={answerMd} />
                ) : (
                  <div className="flex items-center gap-1.5 text-[#8A877E]">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    {l("正在推演回答...", "Synthesizing answer...")}
                  </div>
                )}
              </div>
            )}
          </div>
        </CollapsibleInspector>
      </div>
    </div>
  );
}
