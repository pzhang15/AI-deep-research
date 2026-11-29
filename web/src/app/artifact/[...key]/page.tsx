"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ExternalLink, Loader2 } from "lucide-react";
import { apiFetch, ArtifactDetailResponse, consumeSSE } from "@/lib/api";
import { getPillarMeta, SHACKLE_LABELS } from "@/lib/pillars";
import { AskTexDrawer } from "@/components/AskTexDrawer";
import { DisplayEquationBlock, MarkdownMath } from "@/components/MarkdownMath";

type TabKey = "pass1" | "pass2" | "pass3";

export default function ArtifactReaderPage() {
  const params = useParams<{ key: string[] }>();
  const rawSegments = Array.isArray(params.key) ? params.key : [params.key || ""];
  const canonicalKey = decodeURIComponent(rawSegments.join("/"));

  const [data, setData] = useState<ArtifactDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>("pass1");
  const [runningDive, setRunningDive] = useState(false);
  const [diveLogs, setDiveLogs] = useState<string[]>([]);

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

  const triggerDeepDive = async () => {
    if (runningDive) return;
    setRunningDive(true);
    setDiveLogs(["正在启动源码级拆解..."]);
    try {
      await consumeSSE(
        `/api/artifacts/${encodeURIComponent(canonicalKey)}/deep-dive`,
        null,
        (evt) => {
          if (evt.event === "progress") {
            setDiveLogs((prev) => [...prev, `${evt.step}: ${evt.message}`]);
          } else if (evt.event === "complete") {
            setDiveLogs((prev) => [...prev, `完成 (${evt.extraction_mode})`]);
          }
        }
      );
      await loadDetail();
    } finally {
      setRunningDive(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-20 text-sm text-[#7A7870]">
        <Loader2 className="h-4 w-4 animate-spin" />
        正在打开技术档案...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-lg border border-[#E5E2D9] bg-white p-6 text-sm text-[#575652]">
        未找到档案 <code>{canonicalKey}</code>：{error}
      </div>
    );
  }

  const { artifact, review, lineage, hypotheses, has_eprint_cache, vertex_ready } = data;
  const pm = getPillarMeta(artifact.primary_pillar);
  const labs = artifact.enrichment?.scholar?.labs || [];
  const cites = artifact.enrichment?.scholar?.citation_count || 0;

  return (
    <div className="mx-auto max-w-6xl px-6 py-7 space-y-6">
      <div className="flex items-center justify-between text-xs text-[#7A7870]">
        <Link href="/" className="inline-flex items-center gap-1.5 hover:text-[#141413]">
          <ArrowLeft className="h-3.5 w-3.5" />
          返回信号流
        </Link>
        <div className="flex items-center gap-4 font-mono">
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
              className="inline-flex items-center gap-1 hover:text-[#141413]"
            >
              {artifact.github_repo} <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Main Editorial Paper Column */}
        <div className="lg:col-span-8 space-y-8">
          <header className="space-y-4 border-b border-[#E8E5DC] pb-6">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#6E6C66]">
              <span className="font-mono font-medium text-[#C96442]">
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
                  <span className="font-mono">引用 {cites.toLocaleString()}</span>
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

            {artifact.authors && (
              <p className="text-xs leading-relaxed text-[#7A7870]">{artifact.authors}</p>
            )}

            {/* Executive First-Principles Takeaway Box */}
            <div className="rounded-lg bg-[#F3F1EA] px-4 py-3.5 text-[14px] leading-relaxed text-[#262624]">
              {artifact.tldr_zh || artifact.summary_text}
            </div>

            {/* Quiet Lineage Trail */}
            {(lineage.predecessors.length > 0 || lineage.successors.length > 0) && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-xs text-[#6E6C66]">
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
              <div className="flex items-center justify-between gap-4 rounded-lg border border-[#E2DFD5] bg-white p-4">
                <span className="text-xs text-[#575652]">
                  尚未下载 `.tar.gz` 提取公式与训练源码。
                </span>
                <button
                  type="button"
                  disabled={runningDive}
                  onClick={triggerDeepDive}
                  className="rounded-md bg-[#141413] px-3.5 py-1.5 text-xs font-medium text-[#FAF9F5] hover:bg-[#C96442] disabled:opacity-50"
                >
                  {runningDive ? "正在拆解..." : "拆解 LaTeX 源码"}
                </button>
              </div>
            )}

            {diveLogs.length > 0 && (
              <div className="rounded-lg bg-[#F3F1EA] p-3 font-mono text-[11px] text-[#575652] space-y-1">
                {diveLogs.map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            )}
          </header>

          {review && (
            <section className="space-y-6">
              <div className="flex gap-6 border-b border-[#E8E5DC] text-[13px]">
                {[
                  { id: "pass1" as const, label: "一 · 第一性原理与方程拆解" },
                  { id: "pass2" as const, label: "二 · 审稿挑刺与消融盲区" },
                  { id: "pass3" as const, label: "三 · 跨支柱范式假说" },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`pb-3 transition-colors ${
                      tab === t.id
                        ? "border-b-2 border-[#C96442] font-medium text-[#141413]"
                        : "text-[#7A7870] hover:text-[#141413]"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div>
                {tab === "pass1" && (
                  <div className="space-y-8">
                    <MarkdownMath content={review.deconstruction_md} />

                    {review.extracted_equations.length > 0 && (
                      <div className="border-t border-[#E8E5DC] pt-6">
                        <h3 className="font-serif-editorial text-base font-semibold text-[#141413] mb-3">
                          原文 `.tex` 核心方程索引 ({review.extracted_equations.length})
                        </h3>
                        {review.extracted_equations.slice(0, 6).map((eq, idx) => (
                          <DisplayEquationBlock
                            key={idx}
                            latex={eq.latex}
                            label={eq.label || `${eq.env} #${idx + 1}`}
                          />
                        ))}
                      </div>
                    )}

                    {review.extracted_code.length > 0 && (
                      <div className="border-t border-[#E8E5DC] pt-6 space-y-3">
                        <h3 className="font-serif-editorial text-base font-semibold text-[#141413]">
                          训练源码对照 ({review.extracted_code.length} 文件)
                        </h3>
                        {review.extracted_code.map((sn, idx) => (
                          <div
                            key={idx}
                            className="overflow-hidden rounded-lg border border-[#E2DFD5] bg-[#191918]"
                          >
                            <div className="flex items-center justify-between border-b border-[#2C2C2A] px-3.5 py-2 text-[11px] font-mono text-[#A8A69E]">
                              <span>
                                {sn.repo}/{sn.path}
                              </span>
                              <a
                                href={sn.url}
                                target="_blank"
                                rel="noreferrer"
                                className="hover:text-white"
                              >
                                GitHub ↗
                              </a>
                            </div>
                            <pre className="max-h-80 overflow-auto p-4 text-xs font-mono text-[#EAE8E1] leading-relaxed">
                              <code>{sn.code}</code>
                            </pre>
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
                      <div className="border-t border-[#E8E5DC] pt-6 space-y-4">
                        <h3 className="font-serif-editorial text-base font-semibold text-[#141413]">
                          可证伪实验卡片
                        </h3>
                        {hypotheses.map((h) => (
                          <div
                            key={h.id}
                            className="rounded-lg border border-[#E5E2D9] bg-white p-5 space-y-2.5 text-[13px] leading-relaxed"
                          >
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="font-serif-editorial text-[15px] font-semibold text-[#141413]">
                                {h.title}
                              </span>
                              <span className="font-mono text-[10px] uppercase text-[#8A8880]">
                                {h.status}
                              </span>
                            </div>
                            <p className="text-[#2F2F2C]">{h.core_claim}</p>
                            <p className="text-xs text-[#6E6C66]">
                              <strong className="text-[#141413]">24h 单卡验证：</strong>
                              {h.toy_experiment_design}
                            </p>
                            <p className="text-xs text-[#9E472A]">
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
          )}
        </div>

        <div className="lg:col-span-4">
          <AskTexDrawer
            canonicalKey={artifact.canonical_key}
            hasEprintCache={has_eprint_cache}
            vertexReady={vertex_ready}
          />
        </div>
      </div>
    </div>
  );
}
