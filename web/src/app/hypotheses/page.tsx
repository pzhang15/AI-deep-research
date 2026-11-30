"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BookOpen, Check, GitFork, Loader2, Plus, X } from "lucide-react";
import { apiFetch, HypothesisItem, paperHref } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta, PILLARS } from "@/lib/pillars";

const STATUS_META: Record<
  HypothesisItem["status"],
  { zh: string; en: string }
> = {
  proposed: { zh: "候选", en: "Proposed" },
  queued: { zh: "待验证", en: "Queued" },
  validated: { zh: "已证实", en: "Validated" },
  falsified: { zh: "已证伪", en: "Falsified" },
};

export default function HypothesesNotebookPage() {
  const { locale, l, hypText } = useWorkbench();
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
      const res = await apiFetch<{ items: HypothesisItem[] }>(
        `/api/hypotheses?${qs.toString()}`
      );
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
        title_en: newForm.title,
        bridged_pillars: Array.from(new Set([newForm.pillar1, newForm.pillar2])),
        core_claim: newForm.core_claim,
        core_claim_en: newForm.core_claim,
        toy_experiment_design: newForm.toy_experiment_design,
        toy_experiment_design_en: newForm.toy_experiment_design,
        falsification_criterion: newForm.falsification_criterion,
        falsification_criterion_en: newForm.falsification_criterion,
      }),
    });
    setCreating(false);
    await loadData();
  };

  return (
    <div className="mx-auto max-w-5xl px-5 sm:px-8 py-6 sm:py-8 space-y-8">
      <header className="flex flex-col gap-3 border-b border-[#E6E2D6] pb-5 sm:flex-row sm:items-baseline sm:justify-between">
        <div>
          <h1 className="font-serif-editorial text-2xl sm:text-[28px] font-semibold text-[#161614]">
            {l("研究假说与实验笔记本", "Falsifiable Hypotheses & Lab Notebook")}
          </h1>
          <p className="mt-1 text-[13.5px] text-[#5A5852]">
            {l(
              "从深度精读推演沉淀的可证伪跨脉络研究问题，每条均绑定最小单卡对照设计与明确证伪判据。",
              "Cross-stream hypotheses distilled from deep reading, each paired with a 24h single-GPU control experiment and falsification criterion."
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="inline-flex items-center gap-1.5 self-start rounded-xl bg-[#161614] px-3.5 py-2 text-xs font-medium text-[#FAF8F4] hover:bg-[#B85A3A] transition-colors"
        >
          {creating ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {creating ? l("取消", "Cancel") : l("新建研究假说", "New Hypothesis")}
        </button>
      </header>

      {creating && (
        <form
          onSubmit={submitNew}
          className="card-elevated rounded-2xl p-6 space-y-3.5 text-xs"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <input
              required
              placeholder={l("假说命题标题", "Hypothesis title")}
              value={newForm.title}
              onChange={(e) => setNewForm({ ...newForm, title: e.target.value })}
              className="sm:col-span-2 rounded-lg border border-[#DFDBD0] bg-[#FAF8F4] px-3 py-2 focus:border-[#B85A3A] focus:bg-white focus:outline-none"
            />
            <input
              placeholder={l("关联文献 (如 arxiv:2501.00663)", "Source key (e.g., arxiv:2501.00663)")}
              value={newForm.source_canonical_key}
              onChange={(e) =>
                setNewForm({ ...newForm, source_canonical_key: e.target.value })
              }
              className="rounded-lg border border-[#DFDBD0] bg-[#FAF8F4] px-3 py-2 font-mono focus:border-[#B85A3A] focus:bg-white focus:outline-none"
            />
          </div>
          <textarea
            required
            rows={2}
            placeholder={l("核心可证伪主张", "Core falsifiable claim")}
            value={newForm.core_claim}
            onChange={(e) => setNewForm({ ...newForm, core_claim: e.target.value })}
            className="w-full rounded-lg border border-[#DFDBD0] bg-[#FAF8F4] px-3 py-2 focus:border-[#B85A3A] focus:bg-white focus:outline-none"
          />
          <textarea
            required
            rows={2}
            placeholder={l("最小单卡对照实验设计", "24h single-GPU control experiment")}
            value={newForm.toy_experiment_design}
            onChange={(e) =>
              setNewForm({ ...newForm, toy_experiment_design: e.target.value })
            }
            className="w-full rounded-lg border border-[#DFDBD0] bg-[#FAF8F4] px-3 py-2 focus:border-[#B85A3A] focus:bg-white focus:outline-none"
          />
          <textarea
            required
            rows={2}
            placeholder={l("明确证伪判据", "Explicit falsification criterion")}
            value={newForm.falsification_criterion}
            onChange={(e) =>
              setNewForm({ ...newForm, falsification_criterion: e.target.value })
            }
            className="w-full rounded-lg border border-[#DFDBD0] bg-[#FAF8F4] px-3 py-2 focus:border-[#B85A3A] focus:bg-white focus:outline-none"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              className="rounded-lg bg-[#B85A3A] px-4 py-2 font-medium text-white hover:opacity-90"
            >
              {l("保存假说", "Save Hypothesis")}
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="inline-flex rounded-lg bg-[#EFECE3] p-0.5">
          {(["all", "proposed", "queued", "validated", "falsified"] as const).map(
            (st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-md px-3 py-1.5 transition-colors ${
                  statusFilter === st
                    ? "bg-white font-medium text-[#161614] shadow-2xs"
                    : "text-[#6B6961] hover:text-[#161614]"
                }`}
              >
                {st === "all"
                  ? l("全部状态", "All Statuses")
                  : locale === "zh"
                  ? STATUS_META[st].zh
                  : STATUS_META[st].en}
              </button>
            )
          )}
        </div>

        <select
          value={pillarA}
          onChange={(e) => setPillarA(e.target.value)}
          className="rounded-lg border border-[#DFDBD0] bg-white px-3 py-1.5 text-xs text-[#2E2D2A]"
        >
          <option value="all">{l("全部研究脉络", "All Research Streams")}</option>
          {PILLARS.map((p) => (
            <option key={p.id} value={p.id}>
              {locale === "zh" ? p.nameZh : p.nameEn}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-16 text-sm text-[#7D7A71]">
          <Loader2 className="h-4 w-4 animate-spin" />
          {l("正在读取假说记录...", "Loading hypotheses...")}
        </div>
      ) : items.length === 0 ? (
        <div className="card-elevated rounded-2xl p-14 text-center text-xs text-[#8A877E]">
          {l("当前筛选条件下暂无研究假说。", "No hypotheses match the current filter.")}
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((h) => {
            const ht = hypText(h);
            return (
              <article
                key={h.id}
                className="card-elevated rounded-2xl p-6 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6B6961]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-[#F3EFE6] px-2 py-0.5 font-medium text-[#2E2D2A]">
                      {h.bridged_pillars
                        .map((p) => {
                          const pm = getPillarMeta(p);
                          return locale === "zh" ? pm.shortZh : pm.shortEn;
                        })
                        .join(" × ")}
                    </span>
                    {h.source_canonical_key !== "manual" && (
                      <span className="flex items-center gap-2 font-mono text-[11px]">
                        <Link
                          href={paperHref(h.source_canonical_key)}
                          className="inline-flex items-center gap-1 text-[#4A4843] hover:text-[#B85A3A]"
                        >
                          <BookOpen className="h-3 w-3" />
                          {h.source_canonical_key}
                        </Link>
                        <Link
                          href={`/lineage?focus=${encodeURIComponent(h.source_canonical_key)}`}
                          className="inline-flex items-center gap-1 text-[#8A877E] hover:text-[#161614]"
                        >
                          <GitFork className="h-3 w-3" />
                          {l("族谱", "Lineage")}
                        </Link>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    {(
                      ["proposed", "queued", "validated", "falsified"] as const
                    ).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => updateStatus(h.id, st)}
                        className={`rounded px-2 py-0.5 text-[11px] transition-colors ${
                          h.status === st
                            ? "bg-[#161614] text-[#FAF8F4] font-medium"
                            : "text-[#8A877E] hover:text-[#161614]"
                        }`}
                      >
                        {locale === "zh" ? STATUS_META[st].zh : STATUS_META[st].en}
                      </button>
                    ))}
                  </div>
                </div>

                <h2 className="font-serif-editorial text-lg font-semibold text-[#161614]">
                  {ht.title}
                </h2>

                <p className="text-[14px] leading-[1.75] text-[#2E2D2A]">
                  {ht.claim}
                </p>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 text-xs leading-relaxed">
                  <div className="rounded-xl bg-[#F5F2EA] p-4 text-[#43423D]">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#7D7A71] mb-1">
                      {l("最小单卡对照设计", "24h Single-GPU Control Design")}
                    </div>
                    {ht.experiment}
                  </div>
                  <div className="rounded-xl border border-[#E8D5CB] bg-[#FBF4F0] p-4 text-[#6E3826]">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#B85A3A] mb-1">
                      {l("明确证伪判据", "Falsification Criterion")}
                    </div>
                    {ht.falsification}
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={notesDraft[h.id] ?? ""}
                    onChange={(e) =>
                      setNotesDraft({ ...notesDraft, [h.id]: e.target.value })
                    }
                    placeholder={l(
                      "实验观测手记或文献对照批注...",
                      "Experimental observations or notes..."
                    )}
                    className="flex-1 rounded-lg border border-[#DFDBD0] bg-[#FAF8F4] px-3 py-1.5 text-xs text-[#161614] placeholder:text-[#9A978E] focus:border-[#B85A3A] focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => saveNotes(h.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#D5D0C3] bg-white px-3 py-1.5 text-xs text-[#2E2D2A] hover:border-[#161614]"
                  >
                    {savedId === h.id ? (
                      <Check className="h-3.5 w-3.5 text-[#366857]" />
                    ) : null}
                    {savedId === h.id ? l("已保存", "Saved") : l("保存手记", "Save Note")}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
