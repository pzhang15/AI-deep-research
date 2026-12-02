"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Bot, Check, Copy, Loader2, Play, ShieldCheck } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";

interface QAAuditResponse {
  overall_status: "PASS" | "FAIL";
  passed_count: number;
  total_invariants: number;
  failed_invariant_ids: string[];
}

interface EvalReportResponse {
  dataset_id: string;
  total_cases: number;
  composite_score: number;
  duration_ms: number;
  tracks: {
    er_matching?: { f1: number; precision: number; recall: number; hard_negative_rejection_rate: number };
    hybrid_retrieval?: { mrr_at_5: number; recall_at_5: number; p95_latency_ms: number };
    ontology_lineage?: { pass_rate: number; ancestor_recall: number };
    research_qa?: { citation_evidence_recall: number; avg_context_tokens: number };
    qa_fault_detection?: { fault_detection_recall: number; false_positive_rate: number };
  };
}

interface ClientConfigsResponse {
  antigravity_stdio_mcp_config: Record<string, unknown>;
  antigravity_remote_http_mcp_config: Record<string, unknown>;
  gemini_cli_settings_json: Record<string, unknown>;
}

export function AgentEvalPanel() {
  const { l } = useWorkbench();
  const [qaAudit, setQaAudit] = useState<QAAuditResponse | null>(null);
  const [evalReport, setEvalReport] = useState<EvalReportResponse | null>(null);
  const [clientCfg, setClientCfg] = useState<ClientConfigsResponse | null>(null);
  const [runningEval, setRunningEval] = useState(false);
  const [runningQa, setRunningQa] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadAgentTelemetry = useCallback(async () => {
    try {
      const [qa, ev, cfg] = await Promise.all([
        apiFetch<QAAuditResponse>("/api/agent/qa-audit"),
        apiFetch<EvalReportResponse>("/api/agent/eval/latest"),
        apiFetch<ClientConfigsResponse>("/api/agent/client-configs"),
      ]);
      setQaAudit(qa);
      setEvalReport(ev);
      setClientCfg(cfg);
    } catch {
      // Non-blocking telemetry load
    }
  }, []);

  useEffect(() => {
    loadAgentTelemetry();
  }, [loadAgentTelemetry]);

  const handleRunEval = async () => {
    setRunningEval(true);
    try {
      const res = await apiFetch<EvalReportResponse>("/api/agent/eval/run", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setEvalReport(res);
    } finally {
      setRunningEval(false);
    }
  };

  const handleRunQA = async () => {
    setRunningQa(true);
    try {
      const res = await apiFetch<QAAuditResponse>("/api/agent/qa-audit");
      setQaAudit(res);
    } finally {
      setRunningQa(false);
    }
  };

  const copyJson = async (key: string, obj: unknown) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(obj, null, 2));
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const tr = evalReport?.tracks || {};

  return (
    <section
      data-agent-id="agent-surface-eval-panel"
      className="card-elevated rounded-2xl p-4 sm:p-4.5 space-y-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <div className="inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-wider text-[var(--accent-sage)]">
            <Bot className="h-3.5 w-3.5" />
            {l(
              "Parallel Agent Surface (MCP + SKILL.md + QA Probe) & Golden Eval",
              "Parallel Agent Surface (MCP + SKILL.md + QA Probe) & Golden Eval"
            )}
          </div>
          <h2 className="mt-0.5 font-serif-editorial text-[15px] font-semibold text-[var(--ink-primary)]">
            {l(
              "Antigravity (agy) / Gemini 专属接入面与 60 例多轨评测基准",
              "Antigravity (agy) / Gemini Agent Surface & 60-Case Multi-Track Eval Suite"
            )}
          </h2>
          <p className="text-[11.5px] text-[var(--ink-secondary)]">
            {l(
              "平行暴露 10 个高密度 MCP 复合工具、/llms.txt 纯净 Markdown 镜像与前端 window.__PRINCIPIA_QA__ 探针，支持一键运行自动化质检与黄金数据集回归",
              "Exposes 10 compound MCP tools, /llms.txt Markdown mirrors, and window.__PRINCIPIA_QA__ DOM probes for deterministic QA and grounded Research Q&A"
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            disabled={runningQa}
            onClick={handleRunQA}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-medium text-[var(--ink-primary)] hover:border-[var(--accent-sage)] disabled:opacity-50 transition-colors"
          >
            {runningQa ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-sage)]" />
            )}
            <span>
              {qaAudit
                ? l(
                    `QA 不变式 ${qaAudit.passed_count}/${qaAudit.total_invariants} ${qaAudit.overall_status}`,
                    `QA ${qaAudit.passed_count}/${qaAudit.total_invariants} ${qaAudit.overall_status}`
                  )
                : l("运行 QA 巡检", "Run QA Audit")}
            </span>
          </button>

          <button
            type="button"
            disabled={runningEval}
            onClick={handleRunEval}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-sage)] px-3 py-1.5 font-semibold text-white dark:text-[#111110] hover:opacity-92 disabled:opacity-50 transition-all"
          >
            {runningEval ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5 fill-current" />
            )}
            <span>{l("运行 60 例黄金评测集", "Run 60-Case Eval")}</span>
          </button>
        </div>
      </div>

      {/* 5-Track Benchmark Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2">
          <div className="text-[10.5px] text-[var(--ink-muted)]">
            {l("综合黄金基准得分", "Composite Eval Score")}
          </div>
          <div className="mt-0.5 font-mono text-base font-semibold text-[var(--accent-sage)]">
            {evalReport ? `${(evalReport.composite_score * 100).toFixed(1)}%` : "—"}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2">
          <div className="text-[10.5px] text-[var(--ink-muted)]">
            {l("实体对齐 F1 (含 OOD)", "ER Matching F1")}
          </div>
          <div className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
            {tr.er_matching ? `${(tr.er_matching.f1 * 100).toFixed(1)}%` : "—"}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2">
          <div className="text-[10.5px] text-[var(--ink-muted)]">
            {l("中英混合检索 MRR@5", "Hybrid Search MRR@5")}
          </div>
          <div className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
            {tr.hybrid_retrieval ? tr.hybrid_retrieval.mrr_at_5.toFixed(3) : "—"}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2">
          <div className="text-[10.5px] text-[var(--ink-muted)]">
            {l("演化族谱多跳召回", "Ontology Ancestor Recall")}
          </div>
          <div className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
            {tr.ontology_lineage ? `${(tr.ontology_lineage.ancestor_recall * 100).toFixed(0)}%` : "—"}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2">
          <div className="text-[10.5px] text-[var(--ink-muted)]">
            {l("科研问答引文锚定率", "Q&A Citation Grounding")}
          </div>
          <div className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
            {tr.research_qa ? `${(tr.research_qa.citation_evidence_recall * 100).toFixed(0)}%` : "—"}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2">
          <div className="text-[10.5px] text-[var(--ink-muted)]">
            {l("故障注入拦截召回", "QA Fault Recall")}
          </div>
          <div className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
            {tr.qa_fault_detection
              ? `${(tr.qa_fault_detection.fault_detection_recall * 100).toFixed(0)}%`
              : "—"}
          </div>
        </div>
      </div>

      {/* Quick Client Copy Strip */}
      {clientCfg && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-3 py-2 text-[11.5px]">
          <span className="font-mono text-[var(--ink-secondary)]">
            MCP HTTP: <code>/api/mcp</code> · Markdown Index: <code>/llms.txt</code> · DOM Probe: <code>window.__PRINCIPIA_QA__</code>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                {
                  key: "agy-remote",
                  label: l("复制 agy 远程 MCP 配置", "Copy agy Remote MCP"),
                  payload: clientCfg.antigravity_remote_http_mcp_config,
                },
                {
                  key: "agy-stdio",
                  label: l("复制 agy 本地 stdio 配置", "Copy agy Local stdio"),
                  payload: clientCfg.antigravity_stdio_mcp_config,
                },
                {
                  key: "gemini-cli",
                  label: l("复制 Gemini CLI 配置", "Copy Gemini CLI Config"),
                  payload: clientCfg.gemini_cli_settings_json,
                },
              ] as const
            ).map((btn) => (
              <button
                key={btn.key}
                type="button"
                onClick={() => copyJson(btn.key, btn.payload)}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--ink-primary)] hover:border-[var(--accent-terracotta)] transition-colors"
              >
                {copiedKey === btn.key ? (
                  <Check className="h-3 w-3 text-[var(--accent-sage)]" />
                ) : (
                  <Copy className="h-3 w-3 text-[var(--ink-muted)]" />
                )}
                <span>{btn.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
