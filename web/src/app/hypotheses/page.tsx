"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, Loader2, Plus, X } from "lucide-react";
import { apiFetch, HypothesisItem } from "@/lib/api";
import { getPillarMeta, PILLARS } from "@/lib/pillars";

const STATUS_LABELS: Record<HypothesisItem["status"], string> = {
  proposed: "候选 Proposed",
  queued: "待测 Queued",
  validated: "已验证 Validated",
  falsified: "已证伪 Falsified",
};

export default function HypothesesPage() {
  const [items, setItems] = useState<HypothesisItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [pillarA, setPillarA] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [notesDraft, setNotesDraft] = useState<Record<number, string>>({});
  const [savedId, setSavedId] = useState<number | null>(null);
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
  }, [pillarA, statusFilter]);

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

  const submitNew = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch("/api/hypotheses", {
      method: "POST",
      body: JSON.stringify({
        source_canonical_key: newForm.source_canonical_key || "manual",
        title: newForm.title,
        bridged_pillars: Array.from(new Set([newForm.pillar1, newForm.pillar2])),
        core_claim: newForm.core_claim,
        toy_experiment_design: newForm.toy_experiment_design,
        falsification_criterion: newForm.falsification_criterion,
      }),
    });
    setCreating(false);
    await loadData();
  };

  return (
    <div className="mx-auto max-w-5xl px-6 py-7 space-y-8">
      <header className="flex flex-col gap-3 border-b border-[#E8E5DC] pb-6 sm:flex-row sm:items-baseline sm:justify-between">
        <div>
          <h1 className="font-serif-editorial text-2xl sm:text-[28px] font-semibold text-[#141413]">
            跨支柱可证伪假说
          </h1>
          <p className="mt-1 text-sm text-[#575652]">
            每条假说均绑定 24 小时单卡最小验证方案与明确证伪判据。
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="inline-flex items-center gap-1.5 self-start rounded-md bg-[#141413] px-3.5 py-1.5 text-xs font-medium text-[#FAF9F5] hover:bg-[#C96442] transition-colors"
        >
          {creating ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {creating ? "取消" : "新建假说"}
        </button>
      </header>

      {creating && (
        <form
          onSubmit={submitNew}
          className="rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-3 text-xs"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <input
              required
              placeholder="假说标题"
              value={newForm.title}
              onChange={(e) => setNewForm({ ...newForm, title: e.target.value })}
              className="sm:col-span-2 rounded-lg border border-[#DCD8CC] px-3 py-2"
            />
            <input
              placeholder="关联论文 (如 arxiv:2501.00663)"
              value={newForm.source_canonical_key}
              onChange={(e) => setNewForm({ ...newForm, source_canonical_key: e.target.value })}
              className="rounded-lg border border-[#DCD8CC] px-3 py-2 font-mono"
            />
          </div>
          <textarea
            required
            rows={2}
            placeholder="核心可证伪主张"
            value={newForm.core_claim}
            onChange={(e) => setNewForm({ ...newForm, core_claim: e.target.value })}
            className="w-full rounded-lg border border-[#DCD8CC] px-3 py-2"
          />
          <textarea
            required
            rows={2}
            placeholder="24h 单卡验证方案"
            value={newForm.toy_experiment_design}
            onChange={(e) => setNewForm({ ...newForm, toy_experiment_design: e.target.value })}
            className="w-full rounded-lg border border-[#DCD8CC] px-3 py-2"
          />
          <textarea
            required
            rows={2}
            placeholder="证伪判据"
            value={newForm.falsification_criterion}
            onChange={(e) => setNewForm({ ...newForm, falsification_criterion: e.target.value })}
            className="w-full rounded-lg border border-[#DCD8CC] px-3 py-2"
          />
          <div className="flex justify-end">
            <button type="submit" className="rounded-md bg-[#C96442] px-4 py-1.5 font-medium text-white">
              保存假说
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="inline-flex rounded-lg bg-[#EFECE4] p-0.5">
          {(["all", "proposed", "queued", "validated", "falsified"] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-md px-3 py-1.5 transition-colors ${
                statusFilter === st
                  ? "bg-white font-medium text-[#141413]"
                  : "text-[#6E6C66] hover:text-[#141413]"
              }`}
            >
              {st === "all" ? "全部状态" : STATUS_LABELS[st]}
            </button>
          ))}
        </div>

        <select
          value={pillarA}
          onChange={(e) => setPillarA(e.target.value)}
          className="rounded-lg border border-[#E2DFD5] bg-white px-3 py-1.5 text-xs text-[#2C2B29]"
        >
          <option value="all">全部涉及支柱</option>
          {PILLARS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.short} {p.nameZh}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-16 text-sm text-[#7A7870]">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在加载假说...
        </div>
      ) : (
        <div className="divide-y divide-[#E8E5DC]">
          {items.map((h) => (
            <article key={h.id} className="py-6 first:pt-2 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#7A7870]">
                <div className="flex items-center gap-2 font-mono">
                  <span className="text-[#141413] font-medium">
                    {h.bridged_pillars.map((p) => getPillarMeta(p).short).join(" × ")}
                  </span>
                  {h.source_canonical_key !== "manual" && (
                    <>
                      <span>·</span>
                      <Link
                        href={`/artifact/${encodeURIComponent(h.source_canonical_key)}`}
                        className="underline decoration-[#D5D1C6] underline-offset-4 hover:text-[#C96442]"
                      >
                        {h.source_canonical_key}
                      </Link>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  {(["proposed", "queued", "validated", "falsified"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => updateStatus(h.id, st)}
                      className={`rounded px-2 py-0.5 font-mono text-[11px] transition-colors ${
                        h.status === st
                          ? "bg-[#141413] text-[#FAF9F5]"
                          : "text-[#8A8880] hover:text-[#141413]"
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <h2 className="font-serif-editorial text-lg font-medium text-[#141413]">
                {h.title}
              </h2>

              <p className="text-[14px] leading-relaxed text-[#2F2F2C]">{h.core_claim}</p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pt-1 text-xs leading-relaxed">
                <div className="rounded-lg bg-[#F3F1EA] p-3.5 text-[#4A4945]">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#8A8880] mb-1">
                    24h Single-GPU Experiment
                  </div>
                  {h.toy_experiment_design}
                </div>
                <div className="rounded-lg border border-[#EAD8D0] bg-[#FAF3F0] p-3.5 text-[#6E3826]">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#C96442] mb-1">
                    Falsification Criterion
                  </div>
                  {h.falsification_criterion}
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  value={notesDraft[h.id] ?? ""}
                  onChange={(e) => setNotesDraft({ ...notesDraft, [h.id]: e.target.value })}
                  placeholder="实验记录与结论备注..."
                  className="flex-1 rounded-lg border border-[#E2DFD5] bg-white px-3 py-1.5 text-xs text-[#141413] placeholder:text-[#9C9A92] focus:border-[#C96442] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => saveNotes(h.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#D5D1C6] bg-white px-3 py-1.5 text-xs text-[#2C2B29] hover:border-[#141413]"
                >
                  {savedId === h.id ? <Check className="h-3.5 w-3.5 text-[#3B6E5C]" /> : null}
                  {savedId === h.id ? "已保存" : "保存备注"}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
