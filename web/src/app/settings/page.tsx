"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  KeyRound,
  Loader2,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  Sparkles,
  Sun,
  Trash2,
} from "lucide-react";
import {
  apiFetch,
  consumeSSE,
  paperHref,
  WorkbenchSettingsResponse,
  WorkbenchSourceItem,
} from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { SOURCE_FAMILY_META } from "@/lib/pillars";
import { SmoothCollapse } from "@/components/CollapsibleInspector";
import { NodeConnectionPanel } from "@/components/NodeConnectionPanel";

export default function WorkbenchSettingsPage() {
  const {
    locale,
    setLocale,
    theme,
    setTheme,
    titleDisplay,
    setTitleDisplay,
    inspectorOpen,
    setInspectorOpen,
    l,
  } = useWorkbench();

  const [data, setData] = useState<WorkbenchSettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // AI Deep-Read Engine & Skill Protocol state
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [skillPrompt, setSkillPrompt] = useState("");
  const [showSkillEditor, setShowSkillEditor] = useState(false);
  const [savingAiConfig, setSavingAiConfig] = useState(false);

  // Custom feed form
  const [addingSource, setAddingSource] = useState(false);
  const [customForm, setCustomForm] = useState({
    name: "",
    url: "",
    lang: "en",
  });

  // Manual single-paper deep-read trigger
  const [arxivTarget, setArxivTarget] = useState("2501.00663");
  const [diving, setDiving] = useState(false);
  const [diveLogs, setDiveLogs] = useState<string[]>([]);
  const [completedKey, setCompletedKey] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<WorkbenchSettingsResponse>("/api/settings");
      setData(res);
      setSkillPrompt(res.deep_read_skill?.instructions_md || "");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const handleSaveAiConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAiConfig(true);
    setNotice(null);
    try {
      const payload: Record<string, unknown> = {
        deep_read_skill_md: skillPrompt,
      };
      if (apiKeyInput.trim()) {
        payload.gemini_api_key = apiKeyInput.trim();
      }
      const res = await apiFetch<WorkbenchSettingsResponse>("/api/settings", {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      setData(res);
      setApiKeyInput("");
      setNotice(
        l(
          "已保存 AI 深度精读引擎与 Skill 协议配置。",
          "Saved AI Deep-Read Engine credentials and Skill protocol."
        )
      );
    } finally {
      setSavingAiConfig(false);
    }
  };

  const toggleSourceEnabled = async (src: WorkbenchSourceItem) => {
    const nextEnabled = !src.enabled;
    const res = await apiFetch<WorkbenchSettingsResponse>("/api/settings", {
      method: "PUT",
      body: JSON.stringify({
        source_overrides: { [src.source_id]: nextEnabled },
      }),
    });
    setData(res);
  };

  const triggerSync = async (sourceId: string) => {
    setSyncingId(sourceId);
    setNotice(null);
    try {
      const res = await apiFetch<{
        sources_scanned: number;
        unique_candidates: number;
        kept: number;
        filtered_out: number;
        auto_lineage_edges: number;
      }>(`/api/settings/sources/${encodeURIComponent(sourceId)}/sync?max_arxiv=16`, {
        method: "POST",
      });
      setNotice(
        l(
          `同步完成：扫描 ${res.sources_scanned} 个信源（候选 ${res.unique_candidates} 条），收录有效文献 ${res.kept} 篇，新增引用演化边 +${res.auto_lineage_edges}，过滤噪音 ${res.filtered_out} 条。`,
          `Sync complete: scanned ${res.sources_scanned} source(s) (${res.unique_candidates} candidates), kept ${res.kept} works, linked +${res.auto_lineage_edges} citation edges, filtered ${res.filtered_out} noise items.`
        )
      );
      await loadSettings();
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
    } finally {
      setSyncingId(null);
    }
  };

  const submitCustomSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customForm.name.trim() || !customForm.url.trim()) return;
    const res = await apiFetch<WorkbenchSettingsResponse>("/api/settings/sources", {
      method: "POST",
      body: JSON.stringify({
        name: customForm.name.trim(),
        url: customForm.url.trim(),
        lang: customForm.lang,
        kind: "rss",
        family: "custom",
      }),
    });
    setData(res);
    setCustomForm({ name: "", url: "", lang: "en" });
    setAddingSource(false);
  };

  const removeCustomSource = async (sourceId: string) => {
    const res = await apiFetch<WorkbenchSettingsResponse>(
      `/api/settings/sources/${encodeURIComponent(sourceId)}`,
      { method: "DELETE" }
    );
    setData(res);
  };

  const rescueNoiseItem = async (canonicalKey: string) => {
    await apiFetch(`/api/radar/${encodeURIComponent(canonicalKey)}/rescue`, {
      method: "POST",
    });
    await loadSettings();
    window.dispatchEvent(new CustomEvent("observatory:refresh"));
  };

  const handleManualDeepDive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!arxivTarget.trim() || diving) return;
    setDiving(true);
    setCompletedKey(null);
    setDiveLogs([l(`准备解析 ${arxivTarget.trim()}...`, `Resolving ${arxivTarget.trim()}...`)]);
    try {
      await consumeSSE("/api/ops/deep-dive", { target: arxivTarget.trim() }, (evt) => {
        if (evt.event === "progress") {
          setDiveLogs((prev) => [...prev, `[${evt.step}] ${evt.message}`]);
        } else if (evt.event === "complete") {
          setCompletedKey(String(evt.canonical_key || ""));
          setDiveLogs((prev) => [
            ...prev,
            l("AI 精读手稿已生成并入库。", "AI-Distilled Deep Read saved."),
          ]);
          window.dispatchEvent(new CustomEvent("observatory:refresh"));
        } else if (evt.event === "error") {
          setDiveLogs((prev) => [...prev, `${l("提示", "Notice")}: ${evt.message}`]);
        }
      });
    } finally {
      setDiving(false);
    }
  };

  const groupedSources = useMemo(() => {
    const order = [
      "preprints",
      "conferences",
      "citations",
      "lab_blogs",
      "community_code",
      "zh_research",
      "custom",
    ];
    const map = new Map<string, WorkbenchSourceItem[]>();
    (data?.sources || []).forEach((s) => {
      const fam = s.family || "custom";
      if (!map.has(fam)) map.set(fam, []);
      map.get(fam)!.push(s);
    });
    return order
      .filter((fam) => (map.get(fam)?.length || 0) > 0)
      .map((fam) => ({
        family: fam,
        title:
          locale === "zh"
            ? SOURCE_FAMILY_META[fam]?.zh || fam
            : SOURCE_FAMILY_META[fam]?.en || fam,
        items: map.get(fam)!,
      }));
  }, [data, locale]);

  return (
    <div className="h-full w-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-5 sm:px-8 py-6 sm:py-8 space-y-8 animate-workbench-in pb-16">
        <header className="flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-5 sm:flex-row sm:items-baseline sm:justify-between">
          <div>
            <h1 className="font-serif-editorial text-2xl sm:text-[28px] font-semibold text-[var(--ink-primary)]">
              {l("工作台设置与精读引擎", "Workbench Settings & AI Engine")}
            </h1>
            <p className="mt-1 text-[13.5px] text-[var(--ink-secondary)]">
              {l(
                "统一配置外观暗色模式、语言模式、可插拔 AI 论文精读 Skill 协议与六大类学术采集信源。",
                "Configure Dark Mode, pure language mode, pluggable AI Deep-Read Skill protocol, and 6-family research feeds."
              )}
            </p>
          </div>

          <button
            type="button"
            disabled={syncingId !== null}
            onClick={() => triggerSync("all")}
            className="inline-flex items-center gap-2 self-start rounded-xl bg-[var(--ink-primary)] px-4 py-2 text-xs font-medium text-[var(--bg-canvas)] hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingId === "all" ? "animate-spin" : ""}`} />
            <span>
              {syncingId === "all"
                ? l("正在同步全部信源...", "Syncing all feeds...")
                : l("同步全部启用信源", "Sync All Enabled Feeds")}
            </span>
          </button>
        </header>

        {notice && (
          <div className="rounded-xl border border-[var(--accent-terracotta)]/40 bg-[var(--accent-terracotta)]/10 px-4 py-3 text-xs text-[var(--ink-primary)]">
            {notice}
          </div>
        )}

        {/* Section 0: Mac mini Tailscale Node Pairing & Dual Over-The-Air Update Hub */}
        <NodeConnectionPanel />

        {/* Section 1: Appearance (Dark Mode), Language & Layout */}
        <section className="card-elevated rounded-2xl p-6 space-y-5">
          <h2 className="font-serif-editorial text-lg font-semibold text-[var(--ink-primary)]">
            {l("视觉主题、语言与工作台布局", "Appearance, Language & Layout")}
          </h2>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4 text-xs">
            {/* Theme Selector (Light / Dark / System) */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4 space-y-2.5">
              <div className="font-semibold text-[var(--ink-primary)]">
                {l("工作台外观主题", "Appearance Theme")}
              </div>
              <p className="text-[var(--ink-secondary)] leading-relaxed">
                {l(
                  "支持温暖纸本浅色与护眼夜读暗色主题，亦可随时点击左下角太阳/月亮图标秒切。",
                  "Warm archival parchment light mode or Nocturne obsidian dark mode."
                )}
              </p>
              <div className="inline-flex flex-wrap rounded-lg bg-[var(--bg-subtle)] p-0.5 gap-0.5">
                {(
                  [
                    { id: "light", label: l("浅色", "Light"), icon: Sun },
                    { id: "dark", label: l("暗色", "Dark"), icon: Moon },
                    { id: "system", label: l("系统", "Auto"), icon: Monitor },
                  ] as const
                ).map((opt) => {
                  const Icon = opt.icon;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTheme(opt.id)}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 transition-all ${
                        theme === opt.id
                          ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                          : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                      }`}
                    >
                      <Icon className="h-3 w-3" />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* UI Language */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4 space-y-2.5">
              <div className="font-semibold text-[var(--ink-primary)]">
                {l("全局界面与导读语言", "Interface & Summary Language")}
              </div>
              <p className="text-[var(--ink-secondary)] leading-relaxed">
                {l(
                  "切换后导航、图表、重点速览与精读手稿严格保持单一语言。",
                  "Switches navigation, charts, highlights, and deep reads strictly into one language."
                )}
              </p>
              <div className="inline-flex rounded-lg bg-[var(--bg-subtle)] p-0.5">
                <button
                  type="button"
                  onClick={() => setLocale("zh")}
                  className={`rounded-md px-3 py-1.5 transition-all ${
                    locale === "zh"
                      ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                      : "text-[var(--ink-secondary)]"
                  }`}
                >
                  简体中文
                </button>
                <button
                  type="button"
                  onClick={() => setLocale("en")}
                  className={`rounded-md px-3 py-1.5 transition-all ${
                    locale === "en"
                      ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                      : "text-[var(--ink-secondary)]"
                  }`}
                >
                  English
                </button>
              </div>
            </div>

            {/* Paper Title Display Mode */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4 space-y-2.5">
              <div className="font-semibold text-[var(--ink-primary)]">
                {l("中文模式下论文标题", "Paper Title Style (ZH)")}
              </div>
              <p className="text-[var(--ink-secondary)] leading-relaxed">
                {l(
                  "保留英文原题，或展示中文译题并附英文原题副标。",
                  "Keep original English academic titles or display translated titles."
                )}
              </p>
              <div className="inline-flex rounded-lg bg-[var(--bg-subtle)] p-0.5">
                <button
                  type="button"
                  onClick={() => setTitleDisplay("original")}
                  className={`rounded-md px-2.5 py-1.5 transition-all ${
                    titleDisplay === "original"
                      ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                      : "text-[var(--ink-secondary)]"
                  }`}
                >
                  {l("英文原题", "Original")}
                </button>
                <button
                  type="button"
                  onClick={() => setTitleDisplay("bilingual")}
                  className={`rounded-md px-2.5 py-1.5 transition-all ${
                    titleDisplay === "bilingual"
                      ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                      : "text-[var(--ink-secondary)]"
                  }`}
                >
                  {l("中英对照", "Translated")}
                </button>
              </div>
            </div>

            {/* Right Full-Height Sidepanel Default */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4 space-y-2.5">
              <div className="font-semibold text-[var(--ink-primary)]">
                {l("右侧全高侧栏状态", "Full-Height Right Panel")}
              </div>
              <p className="text-[var(--ink-secondary)] leading-relaxed">
                {l(
                  "任意页面按 ] 键即可平滑收起或展开右侧全高边栏。",
                  "Press ] anywhere to smoothly slide the full-height right sidepanel."
                )}
              </p>
              <div className="inline-flex rounded-lg bg-[var(--bg-subtle)] p-0.5">
                <button
                  type="button"
                  onClick={() => setInspectorOpen(true)}
                  className={`rounded-md px-3 py-1.5 transition-all ${
                    inspectorOpen
                      ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                      : "text-[var(--ink-secondary)]"
                  }`}
                >
                  {l("展开", "Open")}
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorOpen(false)}
                  className={`rounded-md px-3 py-1.5 transition-all ${
                    !inspectorOpen
                      ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                      : "text-[var(--ink-secondary)]"
                  }`}
                >
                  {l("收起", "Closed")}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: AI Deep-Read Engine & Pluggable Skill Protocol */}
        <section className="card-elevated rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-widest text-[var(--accent-terracotta)]">
                <Sparkles className="h-3 w-3" />
                {l("AI 精读提炼核心", "AI Distillation Core")}
              </div>
              <h2 className="font-serif-editorial text-lg font-semibold text-[var(--ink-primary)]">
                {l(
                  "AI 深度精读引擎与可插拔 Skill 协议",
                  "AI Deep-Read Engine & Pluggable Skill Protocol"
                )}
              </h2>
              <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
                {l(
                  "精读室严格只呈现 AI 研读提炼后的内容（绝不展示未加工原文）。你可在此配置模型 API Key，并随时定制或替换精读论文的专属 Skill 提示词协议。",
                  "Deep Reading Studio strictly serves AI-distilled insights only. Configure your Gemini API key and customize the paper deep-reading Skill protocol here."
                )}
              </p>
            </div>

            {data && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
                  data.runtime.vertex_ready
                    ? "bg-[var(--accent-sage)]/15 text-[var(--accent-sage)]"
                    : "bg-[var(--accent-terracotta)]/15 text-[var(--accent-terracotta)]"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    data.runtime.vertex_ready
                      ? "bg-[var(--accent-sage)]"
                      : "bg-[var(--accent-terracotta)]"
                  }`}
                />
                {data.runtime.vertex_ready
                  ? l("AI 精读引擎已就绪", "AI Engine Ready")
                  : l("待填入 API Key（当前可读内置精读）", "API Key Needed for New Papers")}
              </span>
            )}
          </div>

          <form onSubmit={handleSaveAiConfig} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3 items-end">
              <div className="md:col-span-2 space-y-1.5">
                <label className="flex items-center gap-1.5 font-medium text-[var(--ink-primary)]">
                  <KeyRound className="h-3.5 w-3.5 text-[var(--accent-terracotta)]" />
                  <span>
                    {l("Gemini API Key（本地加密持久化）", "Gemini API Key (Saved Locally)")}
                  </span>
                  {data?.deep_read_skill?.masked_api_key && (
                    <span className="font-mono text-[11px] text-[var(--accent-sage)]">
                      ({l("已存", "Saved")}: {data.deep_read_skill.masked_api_key})
                    </span>
                  )}
                </label>
                <input
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder={l(
                    "粘贴 AIza... 密钥即可一键激活任意新论文的全文 AI 精读提炼",
                    "Paste AIza... key to activate on-demand AI paper distillation"
                  )}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-terracotta)] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowSkillEditor((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-[var(--ink-body)] hover:border-[var(--ink-primary)] transition-colors"
                >
                  <span>{l("编辑精读 Skill 协议", "Edit Skill Protocol")}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-300 ${
                      showSkillEditor ? "rotate-180" : ""
                    }`}
                  />
                </button>

                <button
                  type="submit"
                  disabled={savingAiConfig}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--ink-primary)] px-4 py-2 font-medium text-[var(--bg-canvas)] hover:opacity-90 transition-opacity disabled:opacity-50"
                >
                  {savingAiConfig && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{l("保存配置", "Save")}</span>
                </button>
              </div>
            </div>

            <SmoothCollapse open={showSkillEditor}>
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between text-[11px] text-[var(--ink-secondary)]">
                  <span>
                    {l(
                      "对应后端文件 config/deep_read_skill.md（后续接入专属精读论文 Skill 时可直接粘贴或覆盖此协议）：",
                      "Backed by config/deep_read_skill.md — paste or customize your paper deep-reading Skill instructions:"
                    )}
                  </span>
                </div>
                <textarea
                  rows={10}
                  value={skillPrompt}
                  onChange={(e) => setSkillPrompt(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3.5 font-mono text-xs leading-relaxed text-[var(--ink-body)] focus:border-[var(--accent-terracotta)] focus:outline-none"
                />
              </div>
            </SmoothCollapse>
          </form>
        </section>

        {/* Section 3: 6-Family Information Sources Matrix */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-serif-editorial text-lg font-semibold text-[var(--ink-primary)]">
                {l("六维学术信息源矩阵", "Multi-Channel Research Intelligence Matrix")}
              </h2>
              <p className="text-xs text-[var(--ink-secondary)]">
                {l(
                  "覆盖 arXiv、OpenReview 顶会审稿、奠基文献前向引用雷达、前沿实验室官方博客与新兴训练代码库。",
                  "Covers arXiv, OpenReview venues, Semantic Scholar seed forward-citations, frontier lab blogs, and research codebases."
                )}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setAddingSource((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)] hover:border-[var(--ink-primary)]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{l("添加自定义 RSS 信源", "Add Custom RSS Feed")}</span>
            </button>
          </div>

          <SmoothCollapse open={addingSource}>
            <form
              onSubmit={submitCustomSource}
              className="card-elevated rounded-2xl p-5 grid grid-cols-1 gap-3 sm:grid-cols-12 items-end text-xs mb-2"
            >
              <div className="sm:col-span-4 space-y-1">
                <label className="font-medium text-[var(--ink-body)]">
                  {l("信源名称", "Feed Name")}
                </label>
                <input
                  type="text"
                  required
                  value={customForm.name}
                  onChange={(e) => setCustomForm({ ...customForm, name: e.target.value })}
                  placeholder={l("例如：Anthropic 研究博客", "e.g., Anthropic Research RSS")}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-[var(--ink-primary)] focus:border-[var(--accent-terracotta)] focus:outline-none"
                />
              </div>
              <div className="sm:col-span-5 space-y-1">
                <label className="font-medium text-[var(--ink-body)]">
                  {l("RSS / Atom 订阅地址", "RSS / Atom Feed URL")}
                </label>
                <input
                  type="url"
                  required
                  value={customForm.url}
                  onChange={(e) => setCustomForm({ ...customForm, url: e.target.value })}
                  placeholder="https://example.com/feed.xml"
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-[var(--ink-primary)] focus:border-[var(--accent-terracotta)] focus:outline-none"
                />
              </div>
              <div className="sm:col-span-1 space-y-1">
                <label className="font-medium text-[var(--ink-body)]">
                  {l("语言", "Lang")}
                </label>
                <select
                  value={customForm.lang}
                  onChange={(e) => setCustomForm({ ...customForm, lang: e.target.value })}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 text-[var(--ink-primary)]"
                >
                  <option value="en">EN</option>
                  <option value="zh">ZH</option>
                </select>
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2">
                <button
                  type="submit"
                  className="w-full rounded-lg bg-[var(--ink-primary)] px-3 py-1.5 font-medium text-[var(--bg-canvas)] hover:opacity-90"
                >
                  {l("保存信源", "Save Feed")}
                </button>
              </div>
            </form>
          </SmoothCollapse>

          {loading || !data ? (
            <div className="card-elevated rounded-2xl py-16 flex items-center justify-center gap-2 text-xs text-[var(--ink-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              {l("正在载入信息源矩阵...", "Loading intelligence sources...")}
            </div>
          ) : (
            <div className="space-y-4">
              {groupedSources.map((grp) => (
                <div key={grp.family} className="card-elevated rounded-2xl overflow-hidden">
                  <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] px-5 py-2.5 font-mono text-[11px] font-medium uppercase tracking-wider text-[var(--ink-secondary)]">
                    {grp.title}
                  </div>
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {grp.items.map((src) => {
                      const displayName = locale === "zh" ? src.name : src.name_en;
                      const syncingThis = syncingId === src.source_id;
                      return (
                        <div
                          key={src.source_id}
                          className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="text-[13.5px] font-medium text-[var(--ink-primary)]">
                                {displayName}
                              </span>
                              <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--ink-secondary)]">
                                {src.kind}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[var(--ink-muted)]">
                              <span className="truncate max-w-md">{src.url}</span>
                              {src.last_run && (
                                <span
                                  className={
                                    src.last_run.status === "ok"
                                      ? "text-[var(--accent-sage)]"
                                      : "text-[var(--accent-terracotta)]"
                                  }
                                >
                                  {src.last_run.status === "ok"
                                    ? l(
                                        `最近拉取 ${src.last_run.items_fetched} 条`,
                                        `Last fetched ${src.last_run.items_fetched}`
                                      )
                                    : l("最近拉取异常", "Last sync warning")}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2.5 text-xs">
                            <button
                              type="button"
                              disabled={syncingId !== null}
                              onClick={() => triggerSync(src.source_id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--ink-body)] hover:border-[var(--ink-primary)] disabled:opacity-40"
                            >
                              <RefreshCw
                                className={`h-3 w-3 ${syncingThis ? "animate-spin" : ""}`}
                              />
                              <span>{l("立即同步", "Sync")}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => toggleSourceEnabled(src)}
                              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                src.enabled
                                  ? "bg-[var(--accent-sage)]/15 text-[var(--accent-sage)]"
                                  : "bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
                              }`}
                            >
                              {src.enabled && <Check className="h-3 w-3" />}
                              <span>{src.enabled ? l("已启用", "Enabled") : l("已停用", "Paused")}</span>
                            </button>

                            {src.is_custom && (
                              <button
                                type="button"
                                onClick={() => removeCustomSource(src.source_id)}
                                className="rounded p-1 text-[var(--ink-muted)] hover:text-red-500"
                                title={l("移除自定义信源", "Remove custom source")}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Section 4: Direct Deep-Read Dispatch & Runtime Status */}
        <section className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="card-elevated rounded-2xl p-6 space-y-4">
            <h2 className="font-serif-editorial text-base font-semibold text-[var(--ink-primary)]">
              {l("手动指定 arXiv 触发 AI 深度精读", "Manual arXiv AI Deep-Read Trigger")}
            </h2>
            <form onSubmit={handleManualDeepDive} className="flex gap-2">
              <input
                type="text"
                value={arxivTarget}
                onChange={(e) => setArxivTarget(e.target.value)}
                placeholder="2501.00663"
                className="flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--ink-primary)] focus:border-[var(--accent-terracotta)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={diving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--ink-primary)] px-3.5 py-1.5 text-xs font-medium text-[var(--bg-canvas)] hover:opacity-90 disabled:opacity-40"
              >
                {diving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{l("AI 精读", "Distill")}</span>
              </button>
            </form>

            {diveLogs.length > 0 && (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 font-mono text-[11px] text-[var(--ink-body)] space-y-1">
                {diveLogs.map((ln, idx) => (
                  <div key={idx}>{ln}</div>
                ))}
                {completedKey && (
                  <Link
                    href={paperHref(completedKey)}
                    className="inline-flex items-center gap-1 pt-1 font-sans font-medium text-[var(--accent-terracotta)] underline"
                  >
                    {l("打开生成的 AI 精读手稿", "Open AI-Distilled Monograph")}
                    <ArrowUpRight className="h-3 w-3" />
                  </Link>
                )}
              </div>
            )}
          </div>

          <div className="card-elevated rounded-2xl p-6 space-y-3 text-xs">
            <h2 className="font-serif-editorial text-base font-semibold text-[var(--ink-primary)]">
              {l("推理引擎与本地归档状态", "Model Runtime & Archive Status")}
            </h2>
            {data && (
              <dl className="space-y-2 text-[var(--ink-body)]">
                <div className="flex justify-between border-b border-[var(--border-hairline)] pb-1.5">
                  <dt className="text-[var(--ink-secondary)]">{l("AI 精读引擎状态", "AI Distillation Engine")}</dt>
                  <dd className="font-mono">
                    {data.runtime.vertex_ready
                      ? l(`已就绪 (${data.runtime.deep_read_model})`, `Ready (${data.runtime.deep_read_model})`)
                      : l("仅内置精读（待配 API Key）", "Built-in Monographs (Key Pending)")}
                  </dd>
                </div>
                <div className="flex justify-between border-b border-[var(--border-hairline)] pb-1.5">
                  <dt className="text-[var(--ink-secondary)]">{l("数据库引擎", "Database")}</dt>
                  <dd className="font-mono">{data.runtime.database_backend}</dd>
                </div>
                <div className="flex justify-between border-b border-[var(--border-hairline)] pb-1.5">
                  <dt className="text-[var(--ink-secondary)]">{l("本地笔记归档目录", "Markdown Vault")}</dt>
                  <dd className="font-mono truncate max-w-[220px]">{data.runtime.vault_dir}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[var(--ink-secondary)]">{l("智能体协议端点", "Agent MCP Endpoint")}</dt>
                  <dd className="font-mono">POST /api/mcp</dd>
                </div>
              </dl>
            )}
          </div>
        </section>

        {/* Section 5: Filtered Noise Audit */}
        {data && data.filtered_items.length > 0 && (
          <section className="space-y-3">
            <h2 className="font-serif-editorial text-base font-semibold text-[var(--ink-secondary)]">
              {l(
                `被准入闸门静默排除的边缘条目 (${data.filtered_items.length})`,
                `Items Filtered by Admission Gate (${data.filtered_items.length})`
              )}
            </h2>
            <div className="card-elevated rounded-2xl divide-y divide-[var(--border-hairline)] px-5">
              {data.filtered_items.map((item) => (
                <div
                  key={item.canonical_key}
                  className="flex items-center justify-between gap-4 py-3 text-xs"
                >
                  <span className="truncate text-[var(--ink-body)]">{item.title}</span>
                  <button
                    type="button"
                    onClick={() => rescueNoiseItem(item.canonical_key)}
                    className="shrink-0 font-medium text-[var(--accent-terracotta)] hover:underline"
                  >
                    {l("恢复至文献库", "Restore to Library")}
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
