"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Check, Copy, ExternalLink, Loader2, Sparkles } from "lucide-react";
import { apiFetch, ArtifactDetailResponse, consumeSSE } from "@/lib/api";
import { getPillarMeta, SHACKLE_LABELS } from "@/lib/pillars";
import { DisplayEquationBlock, MarkdownMath } from "@/components/MarkdownMath";

type TabKey = "pass1" | "eq_code" | "pass2" | "pass3";

export default function ArtifactReaderPage() {
  const params = useParams<{ key: string[] }>();
  const rawSegments = Array.isArray(params.key) ? params.key : [params.key || ""];
  const canonicalKey = decodeURIComponent(rawSegments.join("/"));

  const [data, setData] = useState<ArtifactDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>("pass1");
  const [copied, setCopied] = useState(false);
  const [runningDive, setRunningDive] = useState(false);
  const [diveStep, setDiveStep] = useState("");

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
  }, [loadDetail]);

  const copyId = () => {
    navigator.clipboard.writeText(canonicalKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const triggerDeepDive = async () => {
    if (runningDive) return;
    setRunningDive(true);
    setDiveStep("正在启动 .tar.gz 拆解...");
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

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-20 flex items-center gap-2 text-sm text-[#8A8880]">
        <Loader2 className="h-4 w-4 animate-spin" />
        正在加载论文档案...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-16 text-sm text-[#575652]">
        未找到档案 <code>{canonicalKey}</code>：{error}
      </div>
    );
  }

  const { artifact, review, lineage, hypotheses } = data;
  const pm = getPillarMeta(artifact.primary_pillar);
  const labs = artifact.enrichment?.scholar?.labs || [];
  const cites = artifact.enrichment?.scholar?.citation_count || 0;

  return (
    <div className="mx-auto max-w-3xl px-6 sm:px-8 py-8 space-y-7">
      {/* Top Action Bar (Zero right chatbox — clean Copy ID for Antigravity) */}
      <div className="flex items-center justify-between text-xs text-[#7A7870]">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 hover:text-[#141413] transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          返回总览看板
        </Link>

        <div className="flex items-center gap-3 font-mono">
          <button
            type="button"
            onClick={copyId}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E0DDD2] bg-white px-2.5 py-1 text-[11px] text-[#2C2B29] hover:border-[#141413]"
            title="复制标识在 Antigravity 中直接提问"
          >
            {copied ? (
              <Check className="h-3 w-3 text-[#3B6E5C]" />
            ) : (
              <Copy className="h-3 w-3 text-[#8A8880]" />
            )}
            <span>{copied ? "已复制" : artifact.canonical_key}</span>
          </button>

          <a
            href={artifact.primary_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 hover:text-[#141413]"
          >
            arXiv <ExternalLink className="h-3 w-3" />
          </a>
          {artifact.github_repo && (
            <a
              href={`https://github.com/${artifact.github_repo}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[#3B6E5C] hover:underline"
            >
              {artifact.github_repo} <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      </div>

      {/* Focused Single-Column Editorial Header */}
      <header className="space-y-4 border-b border-[#E6E3D8] pb-6">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#6E6C66]">
          <span className="font-mono font-semibold text-[#C96442]">
            SNR {artifact.total_score.toFixed(1)}
          </span>
          <span>·</span>
          <span className="font-medium text-[#141413]">
            {pm.short} {pm.nameZh}
          </span>
          {labs.length > 0 && (
            <>
              <span>·</span>
              <span>{labs.join(", ")}</span>
            </>
          )}
          {cites > 0 && (
            <>
              <span>·</span>
              <span className="font-mono">{cites.toLocaleString()} cites</span>
            </>
          )}
          {artifact.shackles.map((sh) => (
            <span key={sh} className="text-[#8A8880]">
              · {SHACKLE_LABELS[sh] || sh}
            </span>
          ))}
        </div>

        <h1 className="font-serif-editorial text-2xl sm:text-[30px] font-semibold leading-tight text-[#141413]">
          {artifact.title}
        </h1>

        <div className="rounded-xl bg-[#F3F1EA] px-4 py-3.5 text-[14px] leading-relaxed text-[#262624]">
          {artifact.tldr_zh.replace(/^\[P\d\]\s*/, "") || artifact.summary_text}
        </div>

        {(lineage.predecessors.length > 0 || lineage.successors.length > 0) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#6E6C66]">
            {lineage.predecessors.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[#9C9A92]">前置脉络:</span>
                {lineage.predecessors.map((edge) => (
                  <Link
                    key={edge.id}
                    href={`/artifact/${encodeURIComponent(edge.from_key)}`}
                    className="underline decoration-[#D5D1C6] underline-offset-4 hover:text-[#C96442]"
                  >
                    {edge.node?.title?.split(":")[0] || edge.from_key}
                  </Link>
                ))}
              </div>
            )}
            {lineage.successors.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[#9C9A92]">后续演化:</span>
                {lineage.successors.map((edge) => (
                  <Link
                    key={edge.id}
                    href={`/artifact/${encodeURIComponent(edge.to_key)}`}
                    className="underline decoration-[#D5D1C6] underline-offset-4 hover:text-[#C96442]"
                  >
                    {edge.node?.title?.split(":")[0] || edge.to_key}
                  </Link>
                ))}
              </div>
            )}
          </div>
        )}

        {!review && (
          <div className="flex items-center justify-between gap-4 rounded-xl border border-[#E6E3D8] bg-white p-4 text-xs">
            <span className="text-[#575652]">
              {diveStep || "尚未解包 arXiv .tar.gz 提取数学公式与训练源码。"}
            </span>
            <button
              type="button"
              disabled={runningDive}
              onClick={triggerDeepDive}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] px-3.5 py-2 font-medium text-[#FAF9F5] hover:bg-[#C96442] disabled:opacity-40"
            >
              {runningDive ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {runningDive ? "正在拆解..." : "Agent 拆解 .tex"}
            </button>
          </div>
        )}
      </header>

      {/* Mature Markdown + Formula + Code Tabs */}
      {review ? (
        <section className="space-y-6">
          <div className="inline-flex flex-wrap rounded-lg bg-[#EFECE4] p-0.5 text-xs">
            {(
              [
                { id: "pass1", label: "一 · 原理与Markdown报告" },
                {
                  id: "eq_code",
                  label: `公式 (${review.extracted_equations.length}) + 源码 (${review.extracted_code.length})`,
                },
                { id: "pass2", label: "二 · 审稿与消融表" },
                { id: "pass3", label: "三 · 跨支柱假说" },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`rounded-md px-3 py-1.5 transition-colors ${
                  tab === t.id
                    ? "bg-white font-medium text-[#141413] shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                    : "text-[#6E6C66] hover:text-[#141413]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-[#E6E3D8] bg-white p-6 sm:p-8">
            {tab === "pass1" && <MarkdownMath content={review.deconstruction_md} />}

            {tab === "eq_code" && (
              <div className="space-y-8">
                <div>
                  <h2 className="font-serif-editorial text-lg font-semibold text-[#141413] mb-3">
                    原文 `.tex` 方程 ({review.extracted_equations.length})
                  </h2>
                  {review.extracted_equations.map((eq, idx) => (
                    <DisplayEquationBlock
                      key={idx}
                      latex={eq.latex}
                      label={eq.label || `${eq.env} #${idx + 1}`}
                    />
                  ))}
                </div>

                {review.extracted_code.length > 0 && (
                  <div className="border-t border-[#E6E3D8] pt-6 space-y-4">
                    <h2 className="font-serif-editorial text-lg font-semibold text-[#141413]">
                      GitHub 训练源码核验 ({review.extracted_code.length})
                    </h2>
                    {review.extracted_code.map((sn, idx) => (
                      <div key={idx} className="space-y-1.5">
                        <div className="flex justify-between font-mono text-xs text-[#7A7870]">
                          <span>
                            {sn.repo}/{sn.path}
                          </span>
                          <a
                            href={sn.url}
                            target="_blank"
                            rel="noreferrer"
                            className="underline hover:text-[#141413]"
                          >
                            查看源文件 ↗
                          </a>
                        </div>
                        <MarkdownMath
                          content={`\`\`\`${sn.language || "python"}\n${sn.code}\n\`\`\``}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === "pass2" && <MarkdownMath content={review.critique_md} />}

            {tab === "pass3" && (
              <div className="space-y-8">
                <MarkdownMath content={review.synthesis_md} />
                {hypotheses.length > 0 && (
                  <div className="border-t border-[#E6E3D8] pt-6 space-y-3">
                    <h3 className="font-serif-editorial text-base font-semibold text-[#141413]">
                      已入库假说卡片 ({hypotheses.length})
                    </h3>
                    {hypotheses.map((h) => (
                      <div
                        key={h.id}
                        className="rounded-lg border border-[#E6E3D8] bg-[#FAF9F5] p-4 space-y-2 text-xs leading-relaxed"
                      >
                        <div className="flex justify-between font-medium text-[#141413]">
                          <span>{h.title}</span>
                          <span className="font-mono text-[10px] uppercase text-[#8A8880]">
                            {h.status}
                          </span>
                        </div>
                        <p className="text-[#3D3C38]">{h.core_claim}</p>
                        <p className="text-[#9E472A]">
                          <strong>证伪判据：</strong>
                          {h.falsification_criterion}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      ) : (
        <div className="markdown-body rounded-xl border border-[#E6E3D8] bg-white p-6 sm:p-8">
          <h2>Abstract</h2>
          <p>{artifact.summary_text}</p>
        </div>
      )}
    </div>
  );
}
