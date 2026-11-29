"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Code2,
  ExternalLink,
  FlaskConical,
  GitBranch,
  Loader2,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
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
    setDiveLogs(["启动 4 步 LaTeX + GitHub 代码深潜引擎..."]);
    try {
      await consumeSSE(
        `/api/artifacts/${encodeURIComponent(canonicalKey)}/deep-dive`,
        null,
        (evt) => {
          if (evt.event === "progress") {
            setDiveLogs((prev) => [...prev, `[${evt.step}] ${evt.message}`]);
          } else if (evt.event === "complete") {
            setDiveLogs((prev) => [...prev, `完成 (${evt.extraction_mode} / ${evt.review_mode})`]);
          } else if (evt.event === "error") {
            setDiveLogs((prev) => [...prev, `错误: ${evt.message}`]);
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
      <div className="flex items-center justify-center py-24 gap-2 text-sm text-stone-500">
        <Loader2 className="h-4 w-4 animate-spin" />
        正在加载源码级深潜档案...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
        无法加载档案 <code>{canonicalKey}</code>：{error}
      </div>
    );
  }

  const { artifact, review, lineage, hypotheses, has_eprint_cache, vertex_ready } = data;
  const pm = getPillarMeta(artifact.primary_pillar);

  return (
    <div className="space-y-5">
      {/* Top breadcrumb */}
      <div className="flex items-center justify-between text-xs text-stone-500">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 hover:text-stone-900 transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          返回 ASI 雷达流
        </Link>
        <div className="flex items-center gap-3 font-mono">
          <span>{artifact.canonical_key}</span>
          <a
            href={artifact.primary_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-indigo-700 hover:underline"
          >
            arXiv 原文 <ExternalLink className="h-3 w-3" />
          </a>
          {artifact.github_repo && (
            <a
              href={`https://github.com/${artifact.github_repo}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-emerald-700 hover:underline"
            >
              <GitBranch className="h-3 w-3" /> {artifact.github_repo}
            </a>
          )}
        </div>
      </div>

      {/* Main 2-column layout: 3-Pass Reader + Sticky Ask-the-.tex Drawer */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8 space-y-5">
          {/* Paper Header & Lineage Breadcrumb */}
          <section className="rounded-xl border border-stone-200 bg-white p-6 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-xs font-medium ${pm.badgeBg} ${pm.badgeText}`}
              >
                <span className={`h-2 w-2 rounded-full ${pm.dotBg}`} />
                {pm.short} · {pm.nameZh}
              </span>
              {artifact.shackles.map((sh) => (
                <span
                  key={sh}
                  className="inline-flex items-center rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] text-stone-600"
                >
                  冲击：{SHACKLE_LABELS[sh] || sh}
                </span>
              ))}
              {review && (
                <span className="ml-auto font-mono text-[11px] text-stone-400">
                  {review.extraction_mode} · {review.review_mode}
                </span>
              )}
            </div>

            <h1 className="text-2xl font-semibold leading-tight tracking-tight text-stone-950">
              {artifact.title}
            </h1>
            {artifact.authors && <p className="text-xs text-stone-500">{artifact.authors}</p>}

            {/* Predecessor / Successor Lineage Chips */}
            {(lineage.predecessors.length > 0 || lineage.successors.length > 0) && (
              <div className="rounded-lg border border-stone-100 bg-stone-50/70 p-3 space-y-2">
                {lineage.predecessors.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-mono text-[11px] text-stone-400">前置基线:</span>
                    {lineage.predecessors.map((edge) => (
                      <Link
                        key={edge.id}
                        href={`/artifact/${encodeURIComponent(edge.from_key)}`}
                        className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-white px-2 py-0.5 text-xs text-stone-700 hover:border-indigo-300 hover:text-indigo-700 transition-colors"
                      >
                        <span className="font-mono text-[10px] text-stone-400">
                          {edge.relation_type}
                        </span>
                        <span>{edge.node?.title?.split(":")[0] || edge.from_key}</span>
                      </Link>
                    ))}
                  </div>
                )}
                {lineage.successors.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-mono text-[11px] text-stone-400">后续演化:</span>
                    {lineage.successors.map((edge) => (
                      <Link
                        key={edge.id}
                        href={`/artifact/${encodeURIComponent(edge.to_key)}`}
                        className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-white px-2 py-0.5 text-xs text-stone-700 hover:border-indigo-300 hover:text-indigo-700 transition-colors"
                      >
                        <ArrowRight className="h-3 w-3 text-stone-400" />
                        <span>{edge.node?.title?.split(":")[0] || edge.to_key}</span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}

            {!review && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50/60 p-4">
                <div className="text-xs text-indigo-900">
                  尚未对该论文运行源码级 LaTeX 深潜。点击右侧按钮立刻下载 `.tar.gz` 解析公式、消融表并生成 3-Pass 审阅报告。
                </div>
                <button
                  type="button"
                  disabled={runningDive}
                  onClick={triggerDeepDive}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                >
                  {runningDive ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  立即拉取 LaTeX 源码深潜
                </button>
              </div>
            )}

            {diveLogs.length > 0 && (
              <div className="rounded-lg bg-stone-950 p-3 font-mono text-[11px] text-emerald-400 space-y-1">
                {diveLogs.map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            )}
          </section>

          {/* 3-Pass Structured Reader */}
          {review && (
            <section className="rounded-xl border border-stone-200 bg-white overflow-hidden">
              <div className="flex border-b border-stone-200 bg-stone-50/70">
                {[
                  { id: "pass1" as const, label: "Pass 1 · 数学与源码拆解", icon: BookOpen },
                  { id: "pass2" as const, label: "Pass 2 · 毒舌审稿与消融盲区", icon: ShieldAlert },
                  { id: "pass3" as const, label: "Pass 3 · ASI 跨支柱推演", icon: FlaskConical },
                ].map((t) => {
                  const Icon = t.icon;
                  const active = tab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTab(t.id)}
                      className={`flex flex-1 items-center justify-center gap-1.5 border-b-2 px-4 py-3 text-xs font-medium transition-colors ${
                        active
                          ? "border-stone-900 bg-white text-stone-950"
                          : "border-transparent text-stone-500 hover:text-stone-800"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="p-6">
                {tab === "pass1" && (
                  <div className="space-y-6">
                    <MarkdownMath content={review.deconstruction_md} />

                    {review.extracted_equations.length > 0 && (
                      <div className="pt-4 border-t border-stone-200">
                        <h3 className="text-sm font-semibold text-stone-900 mb-3">
                          已提取的原始 `.tex` 核心方程索引 ({review.extracted_equations.length})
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
                      <div className="pt-4 border-t border-stone-200 space-y-3">
                        <h3 className="text-sm font-semibold text-stone-900 flex items-center gap-1.5">
                          <Code2 className="h-4 w-4 text-emerald-600" />
                          GitHub 训练源码核验 ({review.extracted_code.length} 文件)
                        </h3>
                        {review.extracted_code.map((sn, idx) => (
                          <div
                            key={idx}
                            className="overflow-hidden rounded-lg border border-stone-200 bg-stone-950"
                          >
                            <div className="flex items-center justify-between border-b border-stone-800 px-3 py-1.5 text-[11px] font-mono text-stone-300">
                              <span>
                                {sn.repo}/{sn.path}
                              </span>
                              <a
                                href={sn.url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-indigo-400 hover:underline"
                              >
                                GitHub ↗
                              </a>
                            </div>
                            <pre className="max-h-80 overflow-auto p-4 text-xs font-mono text-stone-100 leading-relaxed">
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
                  <div className="space-y-6">
                    <MarkdownMath content={review.synthesis_md} />

                    {hypotheses.length > 0 && (
                      <div className="pt-4 border-t border-stone-200 space-y-3">
                        <div className="flex items-center justify-between">
                          <h3 className="text-sm font-semibold text-stone-900">
                            关联跨支柱假说卡片 ({hypotheses.length})
                          </h3>
                          <Link
                            href="/hypotheses"
                            className="text-xs font-medium text-indigo-700 hover:underline"
                          >
                            前往假说实验看板 →
                          </Link>
                        </div>
                        <div className="grid gap-3">
                          {hypotheses.map((h) => (
                            <div
                              key={h.id}
                              className="rounded-lg border border-stone-200 bg-stone-50/70 p-4 space-y-2 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-stone-900">{h.title}</span>
                                <span className="rounded bg-white border border-stone-200 px-2 py-0.5 font-mono text-[10px] uppercase text-stone-600">
                                  {h.status}
                                </span>
                              </div>
                              <p className="text-stone-700">
                                <strong>主张：</strong>
                                {h.core_claim}
                              </p>
                              <p className="text-stone-600">
                                <strong>24h Toy 实验：</strong>
                                {h.toy_experiment_design}
                              </p>
                              <p className="text-rose-800">
                                <strong>证伪判据：</strong>
                                {h.falsification_criterion}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}
        </div>

        {/* Right sticky .tex interactive QA drawer */}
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
