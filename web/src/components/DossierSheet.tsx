"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Sparkles,
  X,
} from "lucide-react";
import { apiFetch, ArtifactDetailResponse, consumeSSE } from "@/lib/api";
import { DisplayEquationBlock, MarkdownMath } from "./MarkdownMath";

type SheetTab = "pass1" | "eq_code" | "pass2" | "pass3";

export function DossierSheet({
  canonicalKey,
  onClose,
  onUpdated,
}: {
  canonicalKey: string | null;
  onClose: () => void;
  onUpdated?: () => void;
}) {
  const [detail, setDetail] = useState<ArtifactDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<SheetTab>("pass1");
  const [copied, setCopied] = useState(false);
  const [diving, setDiving] = useState(false);
  const [diveStep, setDiveStep] = useState("");

  const load = useCallback(async (key: string) => {
    setLoading(true);
    try {
      const res = await apiFetch<ArtifactDetailResponse>(
        `/api/artifacts/${encodeURIComponent(key)}/detail`
      );
      setDetail(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (canonicalKey) {
      setTab("pass1");
      load(canonicalKey);
    } else {
      setDetail(null);
    }
  }, [canonicalKey, load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    if (canonicalKey) window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canonicalKey, onClose]);

  if (!canonicalKey) return null;

  const copyRef = () => {
    navigator.clipboard.writeText(canonicalKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const triggerDive = async () => {
    if (diving) return;
    setDiving(true);
    setDiveStep("拉取 .tar.gz 源码...");
    try {
      await consumeSSE(
        `/api/artifacts/${encodeURIComponent(canonicalKey)}/deep-dive`,
        null,
        (evt) => {
          if (evt.event === "progress") {
            setDiveStep(String(evt.step || ""));
          }
        }
      );
      await load(canonicalKey);
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
      onUpdated?.();
    } finally {
      setDiving(false);
      setDiveStep("");
    }
  };

  const art = detail?.artifact;
  const rev = detail?.review;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#141413]/20 backdrop-blur-[1px]">
      <div className="flex-1" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-3xl flex-col border-l border-[#E6E3D8] bg-[#FAF9F5] shadow-2xl">
        {/* Top Sheet Bar */}
        <header className="flex h-13 shrink-0 items-center justify-between border-b border-[#E6E3D8] px-6 bg-white">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyRef}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E0DDD2] bg-[#FAF9F5] px-2.5 py-1 font-mono text-[11px] text-[#3D3C38] hover:border-[#141413] transition-colors"
              title="复制论文标识以便在 Antigravity 中直接提问"
            >
              {copied ? (
                <Check className="h-3 w-3 text-[#3B6E5C]" />
              ) : (
                <Copy className="h-3 w-3 text-[#8A8880]" />
              )}
              <span>{copied ? "已复制 ID" : canonicalKey}</span>
            </button>

            {art?.primary_url && (
              <a
                href={art.primary_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2 py-1 font-mono text-[11px] text-[#7A7870] hover:text-[#141413]"
              >
                arXiv <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Link
              href={`/artifact/${encodeURIComponent(canonicalKey)}`}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs text-[#6E6C66] hover:bg-[#EFECE4] hover:text-[#141413]"
            >
              全屏阅读 <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1 text-[#7A7870] hover:bg-[#EFECE4] hover:text-[#141413]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Sheet Content */}
        <div className="flex-1 overflow-y-auto px-6 sm:px-9 py-7">
          {loading || !art ? (
            <div className="flex items-center gap-2 py-20 text-sm text-[#8A8880]">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在读取论文档案...
            </div>
          ) : (
            <div className="space-y-6">
              <div className="space-y-3">
                <div className="flex items-center gap-2 font-mono text-xs text-[#7A7870]">
                  <span className="font-semibold text-[#C96442]">
                    SNR {art.total_score.toFixed(1)}
                  </span>
                  <span>·</span>
                  <span>
                    P{art.paradigm_score.toFixed(0)} R{art.rigor_score.toFixed(0)}{" "}
                    Res{art.resonance_score.toFixed(0)}
                  </span>
                  {art.github_repo && (
                    <>
                      <span>·</span>
                      <a
                        href={`https://github.com/${art.github_repo}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[#3B6E5C] hover:underline"
                      >
                        {art.github_repo}
                      </a>
                    </>
                  )}
                </div>

                <h1 className="font-serif-editorial text-2xl font-semibold leading-snug text-[#141413]">
                  {art.title}
                </h1>

                <p className="rounded-lg bg-[#F3F1EA] px-4 py-3 text-[13.5px] leading-relaxed text-[#2C2B29]">
                  {art.tldr_zh.replace(/^\[P\d\]\s*/, "") || art.summary_text}
                </p>
              </div>

              {!rev ? (
                <div className="space-y-5">
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-[#E6E3D8] bg-white p-4 text-xs">
                    <span className="text-[#575652]">
                      {diveStep || "尚未拉取 arXiv .tar.gz 解包数学公式与 GitHub 训练代码。"}
                    </span>
                    <button
                      type="button"
                      disabled={diving}
                      onClick={triggerDive}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#141413] px-3.5 py-2 font-medium text-[#FAF9F5] hover:bg-[#C96442] disabled:opacity-40"
                    >
                      {diving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      {diving ? "正在拆解..." : "Agent 拆解 .tex"}
                    </button>
                  </div>
                  <div className="markdown-body rounded-xl border border-[#E6E3D8] bg-white p-6">
                    <h2>Abstract</h2>
                    <p>{art.summary_text}</p>
                  </div>
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="inline-flex rounded-lg bg-[#EFECE4] p-0.5 text-xs">
                    {(
                      [
                        { id: "pass1", label: "Markdown 深潜拆解" },
                        {
                          id: "eq_code",
                          label: `公式 (${rev.extracted_equations.length}) + 代码 (${rev.extracted_code.length})`,
                        },
                        { id: "pass2", label: "审稿与消融表" },
                        { id: "pass3", label: "跨支柱假说" },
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

                  <div className="rounded-xl border border-[#E6E3D8] bg-white p-6 sm:p-7">
                    {tab === "pass1" && <MarkdownMath content={rev.deconstruction_md} />}

                    {tab === "eq_code" && (
                      <div className="space-y-7">
                        <div>
                          <h3 className="font-serif-editorial text-base font-semibold text-[#141413] mb-3">
                            原文 `.tex` 方程 ({rev.extracted_equations.length})
                          </h3>
                          {rev.extracted_equations.map((eq, idx) => (
                            <DisplayEquationBlock
                              key={idx}
                              latex={eq.latex}
                              label={eq.label || `${eq.env} #${idx + 1}`}
                            />
                          ))}
                        </div>

                        {rev.extracted_code.length > 0 && (
                          <div className="border-t border-[#E6E3D8] pt-6 space-y-4">
                            <h3 className="font-serif-editorial text-base font-semibold text-[#141413]">
                              开源训练实现 ({rev.extracted_code.length})
                            </h3>
                            {rev.extracted_code.map((sn, idx) => (
                              <div key={idx} className="space-y-1">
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
                                    GitHub ↗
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

                    {tab === "pass2" && <MarkdownMath content={rev.critique_md} />}

                    {tab === "pass3" && <MarkdownMath content={rev.synthesis_md} />}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
