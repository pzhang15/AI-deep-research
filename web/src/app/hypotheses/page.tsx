"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, FlaskConical, Loader2, Plus, Save, X } from "lucide-react";
import { apiFetch, HypothesisItem } from "@/lib/api";
import { getPillarMeta, PILLARS } from "@/lib/pillars";

const STATUS_META: Record<
  HypothesisItem["status"],
  { label: string; style: string }
> = {
  proposed: { label: "Proposed 候选", style: "bg-stone-100 text-stone-700 border-stone-200" },
  queued: { label: "Queued 待实验", style: "bg-amber-50 text-amber-800 border-amber-200" },
  validated: { label: "Validated 已验证", style: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  falsified: { label: "Falsified 已证伪", style: "bg-rose-50 text-rose-700 border-rose-200" },
};

export default function HypothesesPage() {
  const [items, setItems] = useState<HypothesisItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [pillarA, setPillarA] = useState("all");
  const [pillarB, setPillarB] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  // Inline note editing
  const [notesDraft, setNotesDraft] = useState<Record<number, string>>({});
  const [savedId, setSavedId] = useState<number | null>(null);

  // Create modal
  const [creating, setCreating] = useState(false);
  const [newForm, setNewForm] = useState({
    title: "",
    source_canonical_key: "manual",
    pillar1: PILLARS[0].id,
    pillar2: PILLARS[3].id,
    core_claim: "",
    toy_experiment_design: "",
    falsification_criterion: "",
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (pillarA !== "all") qs.set("pillar_a", pillarA);
      if (pillarB !== "all") qs.set("pillar_b", pillarB);
      if (statusFilter !== "all") qs.set("status", statusFilter);
      const res = await apiFetch<{ items: HypothesisItem[] }>(`/api/hypotheses?${qs.toString()}`);
      setItems(res.items);
      const drafts: Record<number, string> = {};
      res.items.forEach((h) => {
        drafts[h.id] = h.researcher_notes || "";
      });
      setNotesDraft(drafts);
    } finally {
      setLoading(false);
    }
  }, [pillarA, pillarB, statusFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const updateStatus = async (id: number, status: HypothesisItem["status"]) => {
    await apiFetch(`/api/hypotheses/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
    setItems((prev) => prev.map((h) => (h.id === id ? { ...h, status } : h)));
  };

  const saveNotes = async (id: number) => {
    await apiFetch(`/api/hypotheses/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ researcher_notes: notesDraft[id] || "" }),
    });
    setSavedId(id);
    setTimeout(() => setSavedId(null), 1500);
  };

  const submitNewHypothesis = async (e: React.FormEvent) => {
    e.preventDefault();
    const bridged = Array.from(new Set([newForm.pillar1, newForm.pillar2]));
    await apiFetch("/api/hypotheses", {
      method: "POST",
      body: JSON.stringify({
        source_canonical_key: newForm.source_canonical_key || "manual",
        title: newForm.title,
        bridged_pillars: bridged,
        core_claim: newForm.core_claim,
        toy_experiment_design: newForm.toy_experiment_design,
        falsification_criterion: newForm.falsification_criterion,
      }),
    });
    setCreating(false);
    setNewForm({
      title: "",
      source_canonical_key: "manual",
      pillar1: PILLARS[0].id,
      pillar2: PILLARS[3].id,
      core_claim: "",
      toy_experiment_design: "",
      falsification_criterion: "",
    });
    await loadData();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900 flex items-center gap-2">
            <FlaskConical className="h-5 w-5 text-violet-600" />
            跨支柱假说与 24h Toy 实验看板
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            聚合 Pass 3 范式推演生成及研究者录入的可证伪假说，按跨支柱矩阵筛选并追踪实验验证状态。
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="inline-flex items-center gap-1.5 self-start rounded-lg bg-stone-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-600 transition-colors"
        >
          {creating ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {creating ? "取消录入" : "录入新假说"}
        </button>
      </div>

      {/* Create Form */}
      {creating && (
        <form
          onSubmit={submitNewHypothesis}
          className="rounded-xl border border-indigo-200 bg-white p-5 space-y-3 shadow-xs"
        >
          <h2 className="text-sm font-semibold text-stone-900">新建跨支柱可证伪假说</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <input
              required
              placeholder="假说标题"
              value={newForm.title}
              onChange={(e) => setNewForm({ ...newForm, title: e.target.value })}
              className="sm:col-span-2 rounded-lg border border-stone-200 px-3 py-2 text-xs"
            />
            <input
              placeholder="来源 canonical_key (如 arxiv:2501.00663)"
              value={newForm.source_canonical_key}
              onChange={(e) => setNewForm({ ...newForm, source_canonical_key: e.target.value })}
              className="rounded-lg border border-stone-200 px-3 py-2 text-xs font-mono"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <select
              value={newForm.pillar1}
              onChange={(e) => setNewForm({ ...newForm, pillar1: e.target.value })}
              className="rounded-lg border border-stone-200 px-3 py-2 text-xs"
            >
              {PILLARS.map((p) => (
                <option key={p.id} value={p.id}>
                  支柱 A: {p.short} {p.nameZh}
                </option>
              ))}
            </select>
            <select
              value={newForm.pillar2}
              onChange={(e) => setNewForm({ ...newForm, pillar2: e.target.value })}
              className="rounded-lg border border-stone-200 px-3 py-2 text-xs"
            >
              {PILLARS.map((p) => (
                <option key={p.id} value={p.id}>
                  支柱 B: {p.short} {p.nameZh}
                </option>
              ))}
            </select>
          </div>
          <textarea
            required
            rows={2}
            placeholder="核心可证伪主张 (Core Claim)"
            value={newForm.core_claim}
            onChange={(e) => setNewForm({ ...newForm, core_claim: e.target.value })}
            className="w-full rounded-lg border border-stone-200 px-3 py-2 text-xs"
          />
          <textarea
            required
            rows={2}
            placeholder="24 小时单卡最小实验方案 (Toy Experiment Design)"
            value={newForm.toy_experiment_design}
            onChange={(e) => setNewForm({ ...newForm, toy_experiment_design: e.target.value })}
            className="w-full rounded-lg border border-stone-200 px-3 py-2 text-xs"
          />
          <textarea
            required
            rows={2}
            placeholder="证伪判据 (Falsification Criterion)"
            value={newForm.falsification_criterion}
            onChange={(e) => setNewForm({ ...newForm, falsification_criterion: e.target.value })}
            className="w-full rounded-lg border border-stone-200 px-3 py-2 text-xs"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700"
            >
              保存至假说池
            </button>
          </div>
        </form>
      )}

      {/* Cross-Pillar Matrix & Status Filters */}
      <section className="flex flex-wrap items-center gap-3 rounded-xl border border-stone-200 bg-white p-4 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-medium text-stone-500">跨支柱组合矩阵：</span>
          <select
            value={pillarA}
            onChange={(e) => setPillarA(e.target.value)}
            className="rounded-md border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs"
          >
            <option value="all">任意支柱 A</option>
            {PILLARS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.short} · {p.nameZh}
              </option>
            ))}
          </select>
          <span className="font-mono text-stone-400">×</span>
          <select
            value={pillarB}
            onChange={(e) => setPillarB(e.target.value)}
            className="rounded-md border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs"
          >
            <option value="all">任意支柱 B</option>
            {PILLARS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.short} · {p.nameZh}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
          {(["all", "proposed", "queued", "validated", "falsified"] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                statusFilter === st
                  ? "bg-stone-900 text-white"
                  : "bg-stone-100 text-stone-600 hover:bg-stone-200"
              }`}
            >
              {st === "all" ? "全部状态" : STATUS_META[st].label}
            </button>
          ))}
        </div>
      </section>

      {/* Hypotheses Cards */}
      {loading ? (
        <div className="flex items-center justify-center py-20 gap-2 text-sm text-stone-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在加载假说实验室...
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-300 bg-white py-14 text-center text-sm text-stone-500">
          当前筛选下暂无假说卡片。对任意论文执行 LaTeX 深潜后会自动生成跨支柱假说，或点击右上角手动录入。
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {items.map((h) => (
            <article
              key={h.id}
              className="flex flex-col justify-between rounded-xl border border-stone-200 bg-white p-5 space-y-4"
            >
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {h.bridged_pillars.map((pid) => {
                      const pm = getPillarMeta(pid);
                      return (
                        <span
                          key={pid}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${pm.badgeBg} ${pm.badgeText}`}
                        >
                          {pm.short} · {pm.nameZh}
                        </span>
                      );
                    })}
                  </div>
                  <span
                    className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium ${
                      STATUS_META[h.status]?.style || ""
                    }`}
                  >
                    {STATUS_META[h.status]?.label || h.status}
                  </span>
                </div>

                <div>
                  <h2 className="text-sm font-semibold text-stone-900 leading-snug">{h.title}</h2>
                  {h.source_canonical_key !== "manual" && (
                    <Link
                      href={`/artifact/${encodeURIComponent(h.source_canonical_key)}`}
                      className="mt-0.5 inline-block font-mono text-[11px] text-indigo-700 hover:underline"
                    >
                      来源：{h.source_canonical_key}
                    </Link>
                  )}
                </div>

                <div className="space-y-2 text-xs leading-relaxed">
                  <div className="rounded-lg bg-stone-50 p-3">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-stone-400">
                      Core Claim · 核心可证伪主张
                    </div>
                    <p className="mt-1 text-stone-800">{h.core_claim}</p>
                  </div>
                  <div className="rounded-lg bg-stone-50 p-3">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-stone-400">
                      24h Single-GPU Toy Experiment
                    </div>
                    <p className="mt-1 text-stone-700">{h.toy_experiment_design}</p>
                  </div>
                  <div className="rounded-lg border border-rose-100 bg-rose-50/40 p-3">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-rose-600">
                      Falsification Criterion · 证伪判据
                    </div>
                    <p className="mt-1 text-rose-900">{h.falsification_criterion}</p>
                  </div>
                </div>
              </div>

              {/* Status transitions & researcher notes */}
              <div className="space-y-3 border-t border-stone-100 pt-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(["proposed", "queued", "validated", "falsified"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => updateStatus(h.id, st)}
                      className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                        h.status === st
                          ? "border-stone-900 bg-stone-900 text-white"
                          : "border-stone-200 bg-white text-stone-600 hover:bg-stone-50"
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={notesDraft[h.id] ?? ""}
                    onChange={(e) => setNotesDraft({ ...notesDraft, [h.id]: e.target.value })}
                    placeholder="记录实验日志、wandb 链接或结论备注..."
                    className="flex-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs text-stone-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => saveNotes(h.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                  >
                    {savedId === h.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        已存
                      </>
                    ) : (
                      <>
                        <Save className="h-3.5 w-3.5" />
                        保存笔记
                      </>
                    )}
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
