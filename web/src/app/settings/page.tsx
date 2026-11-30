"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Check,
  Loader2,
  Plus,
  RefreshCw,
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

export default function WorkbenchSettingsPage() {
  const {
    locale,
    setLocale,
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
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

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
            l("精读手稿已生成并入库。", "Deep Reading monograph saved."),
          ]);
          window.dispatchEvent(new CustomEvent("observatory:refresh"));
        } else if (evt.event === "error") {
          setDiveLogs((prev) => [...prev, `${l("异常", "Error")}: ${evt.message}`]);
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
    <div className="mx-auto max-w-5xl px-5 sm:px-8 py-6 sm:py-8 space-y-8">
      <header className="flex flex-col gap-3 border-b border-[#E6E2D6] pb-5 sm:flex-row sm:items-baseline sm:justify-between">
        <div>
          <h1 className="font-serif-editorial text-2xl sm:text-[28px] font-semibold text-[#161614]">
            {l("工作台设置与信息源管理", "Workbench Settings & Intelligence Sources")}
          </h1>
          <p className="mt-1 text-[13.5px] text-[#5A5852]">
            {l(
              "统一配置全站语言纯净模式、右侧面板交互行为、六大类学术采集信源与推理引擎状态。",
              "Configure pure language mode, collapsible inspector behavior, 6-family research feeds, and model runtime."
            )}
          </p>
        </div>

        <button
          type="button"
          disabled={syncingId !== null}
          onClick={() => triggerSync("all")}
          className="inline-flex items-center gap-2 self-start rounded-xl bg-[#161614] px-4 py-2 text-xs font-medium text-[#FAF8F4] hover:bg-[#B85A3A] transition-colors disabled:opacity-50"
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
        <div className="rounded-xl border border-[#DEC9BE] bg-[#FBF4F0] px-4 py-3 text-xs text-[#2E2D2A]">
          {notice}
        </div>
      )}

      {/* Section 1: Language & Workbench Preferences */}
      <section className="card-elevated rounded-2xl p-6 space-y-5">
        <h2 className="font-serif-editorial text-lg font-semibold text-[#161614]">
          {l("界面语言与工作台布局", "Language & Workbench Layout")}
        </h2>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3 text-xs">
          {/* UI Language */}
          <div className="rounded-xl border border-[#ECE8DE] bg-[#FCFBF8] p-4 space-y-2.5">
            <div className="font-semibold text-[#161614]">
              {l("工作台全局语言", "Interface & Summary Language")}
            </div>
            <p className="text-[#6B6961] leading-relaxed">
              {l(
                "切换后导航、图表、重点速览、演化增量与精读手稿严格保持单一语言，绝不中英混杂。",
                "Switches navigation, charts, highlights, lineage deltas, and deep reads strictly into one language."
              )}
            </p>
            <div className="inline-flex rounded-lg bg-[#EFECE3] p-0.5 pt-0.5">
              <button
                type="button"
                onClick={() => setLocale("zh")}
                className={`rounded-md px-3 py-1.5 transition-colors ${
                  locale === "zh"
                    ? "bg-white font-medium text-[#161614] shadow-xs"
                    : "text-[#6B6961]"
                }`}
              >
                简体中文
              </button>
              <button
                type="button"
                onClick={() => setLocale("en")}
                className={`rounded-md px-3 py-1.5 transition-colors ${
                  locale === "en"
                    ? "bg-white font-medium text-[#161614] shadow-xs"
                    : "text-[#6B6961]"
                }`}
              >
                English
              </button>
            </div>
          </div>

          {/* Paper Title Display Mode */}
          <div className="rounded-xl border border-[#ECE8DE] bg-[#FCFBF8] p-4 space-y-2.5">
            <div className="font-semibold text-[#161614]">
              {l("中文模式下论文标题展示", "Paper Title Style in Chinese Mode")}
            </div>
            <p className="text-[#6B6961] leading-relaxed">
              {l(
                "可选择保留英文学术原题，或以中文译题为主标题并附英文原题对照。",
                "Keep original English academic titles or display translated Chinese titles with original subtitles."
              )}
            </p>
            <div className="inline-flex rounded-lg bg-[#EFECE3] p-0.5">
              <button
                type="button"
                onClick={() => setTitleDisplay("original")}
                className={`rounded-md px-3 py-1.5 transition-colors ${
                  titleDisplay === "original"
                    ? "bg-white font-medium text-[#161614] shadow-xs"
                    : "text-[#6B6961]"
                }`}
              >
                {l("保留英文原题", "Original Title")}
              </button>
              <button
                type="button"
                onClick={() => setTitleDisplay("bilingual")}
                className={`rounded-md px-3 py-1.5 transition-colors ${
                  titleDisplay === "bilingual"
                    ? "bg-white font-medium text-[#161614] shadow-xs"
                    : "text-[#6B6961]"
                }`}
              >
                {l("中文译题对照", "Translated Title")}
              </button>
            </div>
          </div>

          {/* Right Collapsible Panel Default */}
          <div className="rounded-xl border border-[#ECE8DE] bg-[#FCFBF8] p-4 space-y-2.5">
            <div className="font-semibold text-[#161614]">
              {l("右侧检视栏当前状态", "Right Collapsible Inspector")}
            </div>
            <p className="text-[#6B6961] leading-relaxed">
              {l(
                "在任意视图中均可随时按键盘 ] 键或右上角按钮折叠右侧栏，让主画布铺满全屏。",
                "Press ] anywhere in the workbench to collapse the right inspector and expand the main canvas."
              )}
            </p>
            <div className="inline-flex rounded-lg bg-[#EFECE3] p-0.5">
              <button
                type="button"
                onClick={() => setInspectorOpen(true)}
                className={`rounded-md px-3 py-1.5 transition-colors ${
                  inspectorOpen
                    ? "bg-white font-medium text-[#161614] shadow-xs"
                    : "text-[#6B6961]"
                }`}
              >
                {l("默认展开", "Expanded")}
              </button>
              <button
                type="button"
                onClick={() => setInspectorOpen(false)}
                className={`rounded-md px-3 py-1.5 transition-colors ${
                  !inspectorOpen
                    ? "bg-white font-medium text-[#161614] shadow-xs"
                    : "text-[#6B6961]"
                }`}
              >
                {l("默认收起", "Collapsed")}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: 6-Family Information Sources Matrix */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-serif-editorial text-lg font-semibold text-[#161614]">
              {l("六维学术信息源矩阵", "Multi-Channel Research Intelligence Matrix")}
            </h2>
            <p className="text-xs text-[#6B6961]">
              {l(
                "除 arXiv 预印本外，同时覆盖 OpenReview 顶会盲审、奠基文献前向引用雷达、前沿实验室官方博客与新兴训练代码库。",
                "Beyond arXiv: covers OpenReview venues, Semantic Scholar seed forward-citations, frontier lab blogs, and research codebases."
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setAddingSource((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D5D0C3] bg-white px-3 py-1.5 text-xs text-[#161614] hover:border-[#161614]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{l("添加自定义 RSS 信源", "Add Custom RSS Feed")}</span>
          </button>
        </div>

        {addingSource && (
          <form
            onSubmit={submitCustomSource}
            className="card-elevated rounded-2xl p-5 grid grid-cols-1 gap-3 sm:grid-cols-12 text-xs"
          >
            <input
              required
              placeholder={l("信源名称（如 Sakana AI Blog）", "Feed name (e.g., Sakana AI Blog)")}
              value={customForm.name}
              onChange={(e) => setCustomForm({ ...customForm, name: e.target.value })}
              className="sm:col-span-4 rounded-lg border border-[#DFDBD0] bg-[#FAF8F4] px-3 py-2 focus:border-[#B85A3A] focus:bg-white focus:outline-none"
            />
            <input
              required
              type="url"
              placeholder="https://example.com/feed.xml"
              value={customForm.url}
              onChange={(e) => setCustomForm({ ...customForm, url: e.target.value })}
              className="sm:col-span-5 rounded-lg border border-[#DFDBD0] bg-[#FAF8F4] px-3 py-2 font-mono focus:border-[#B85A3A] focus:bg-white focus:outline-none"
            />
            <select
              value={customForm.lang}
              onChange={(e) => setCustomForm({ ...customForm, lang: e.target.value })}
              className="sm:col-span-1 rounded-lg border border-[#DFDBD0] bg-white px-2 py-2"
            >
              <option value="en">EN</option>
              <option value="zh">ZH</option>
            </select>
            <button
              type="submit"
              className="sm:col-span-2 rounded-lg bg-[#B85A3A] px-3 py-2 font-medium text-white hover:opacity-90"
            >
              {l("保存信源", "Add Feed")}
            </button>
          </form>
        )}

        {loading ? (
          <div className="card-elevated rounded-2xl p-12 flex items-center justify-center gap-2 text-xs text-[#7D7A71]">
            <Loader2 className="h-4 w-4 animate-spin" />
            {l("正在读取信源配置...", "Loading source configuration...")}
          </div>
        ) : (
          <div className="space-y-4">
            {groupedSources.map((grp) => (
              <div key={grp.family} className="card-elevated rounded-2xl overflow-hidden">
                <div className="border-b border-[#EAE6DC] bg-[#F7F4EC]/75 px-5 py-2.5 text-xs font-semibold text-[#2E2D2A]">
                  {grp.title}
                </div>
                <div className="divide-y divide-[#EFECE3]">
                  {grp.items.map((src) => {
                    const isSyncing = syncingId === src.source_id;
                    return (
                      <div
                        key={src.source_id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-3.5 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-[#161614]">
                              {locale === "zh" ? src.name : src.name_en}
                            </span>
                            <span className="rounded bg-[#F3EFE6] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#6B6961]">
                              {src.kind}
                            </span>
                            {src.last_run && (
                              <span
                                className={`font-mono text-[10.5px] ${
                                  src.last_run.status === "ok"
                                    ? "text-[#366857]"
                                    : "text-[#B85A3A]"
                                }`}
                              >
                                ·{" "}
                                {src.last_run.status === "ok"
                                  ? l(
                                      `最近抓取 ${src.last_run.items_fetched} 条`,
                                      `Last fetched ${src.last_run.items_fetched}`
                                    )
                                  : l("连接受限", "Fetch warning")}
                              </span>
                            )}
                          </div>
                          <div className="truncate font-mono text-[11px] text-[#8A877E]">
                            {src.url}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2.5">
                          <button
                            type="button"
                            disabled={syncingId !== null}
                            onClick={() => triggerSync(src.source_id)}
                            className="inline-flex items-center gap-1 rounded-md border border-[#DFDBD0] bg-white px-2.5 py-1 text-[11px] text-[#4A4843] hover:border-[#161614] disabled:opacity-40"
                          >
                            <RefreshCw
                              className={`h-3 w-3 ${isSyncing ? "animate-spin" : ""}`}
                            />
                            <span>{l("单源同步", "Sync")}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => toggleSourceEnabled(src)}
                            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                              src.enabled
                                ? "bg-[#EDF3F0] text-[#366857]"
                                : "bg-[#EFECE3] text-[#8A877E]"
                            }`}
                          >
                            {src.enabled && <Check className="h-3 w-3" />}
                            <span>
                              {src.enabled ? l("已启用", "Enabled") : l("已停用", "Paused")}
                            </span>
                          </button>

                          {src.is_custom && (
                            <button
                              type="button"
                              onClick={() => removeCustomSource(src.source_id)}
                              className="rounded p-1 text-[#8A877E] hover:text-[#9E3B33]"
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

      {/* Section 3: Direct Deep-Read Dispatch & Runtime Status */}
      <section className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <div className="card-elevated rounded-2xl p-6 space-y-4">
          <h2 className="font-serif-editorial text-base font-semibold text-[#161614]">
            {l("手动指定 arXiv 生成深度精读", "Manual arXiv Deep-Read Composer")}
          </h2>
          <form onSubmit={handleManualDeepDive} className="flex gap-2">
            <input
              type="text"
              value={arxivTarget}
              onChange={(e) => setArxivTarget(e.target.value)}
              placeholder="2501.00663"
              className="flex-1 rounded-lg border border-[#DFDBD0] bg-[#FAF8F4] px-3 py-1.5 font-mono text-xs focus:border-[#B85A3A] focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={diving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#161614] px-3.5 py-1.5 text-xs font-medium text-[#FAF8F4] hover:bg-[#B85A3A] disabled:opacity-40"
            >
              {diving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{l("开始拆解", "Compose")}</span>
            </button>
          </form>

          {diveLogs.length > 0 && (
            <div className="rounded-xl border border-[#EAE6DC] bg-[#FAF8F4] p-3 font-mono text-[11px] text-[#4A4843] space-y-1">
              {diveLogs.map((ln, idx) => (
                <div key={idx}>{ln}</div>
              ))}
              {completedKey && (
                <Link
                  href={paperHref(completedKey)}
                  className="inline-flex items-center gap-1 pt-1 font-sans font-medium text-[#B85A3A] underline"
                >
                  {l("打开生成的精读手稿", "Open Deep Reading Monograph")}
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              )}
            </div>
          )}
        </div>

        <div className="card-elevated rounded-2xl p-6 space-y-3 text-xs">
          <h2 className="font-serif-editorial text-base font-semibold text-[#161614]">
            {l("推理引擎与本地归档状态", "Model Runtime & Archive Status")}
          </h2>
          {data && (
            <dl className="space-y-2 text-[#4A4843]">
              <div className="flex justify-between border-b border-[#EFECE3] pb-1.5">
                <dt className="text-[#7D7A71]">{l("大模型凭证状态", "LLM Runtime")}</dt>
                <dd className="font-mono">
                  {data.runtime.vertex_ready
                    ? l(`已连接 (${data.runtime.deep_read_model})`, `Connected (${data.runtime.deep_read_model})`)
                    : l("本地确定性结构化模式", "Local Deterministic Mode")}
                </dd>
              </div>
              <div className="flex justify-between border-b border-[#EFECE3] pb-1.5">
                <dt className="text-[#7D7A71]">{l("数据库引擎", "Database")}</dt>
                <dd className="font-mono">{data.runtime.database_backend}</dd>
              </div>
              <div className="flex justify-between border-b border-[#EFECE3] pb-1.5">
                <dt className="text-[#7D7A71]">{l("本地笔记归档目录", "Markdown Vault")}</dt>
                <dd className="font-mono truncate max-w-[220px]">{data.runtime.vault_dir}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#7D7A71]">{l("智能体协议端点", "Agent MCP Endpoint")}</dt>
                <dd className="font-mono">POST /api/mcp</dd>
              </div>
            </dl>
          )}
        </div>
      </section>

      {/* Section 4: Filtered Noise Audit */}
      {data && data.filtered_items.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-serif-editorial text-base font-semibold text-[#4A4843]">
            {l(
              `被准入闸门静默排除的边缘条目 (${data.filtered_items.length})`,
              `Items Filtered by Admission Gate (${data.filtered_items.length})`
            )}
          </h2>
          <div className="card-elevated rounded-2xl divide-y divide-[#EFECE3] px-5">
            {data.filtered_items.map((item) => (
              <div
                key={item.canonical_key}
                className="flex items-center justify-between gap-4 py-3 text-xs"
              >
                <span className="truncate text-[#4A4843]">{item.title}</span>
                <button
                  type="button"
                  onClick={() => rescueNoiseItem(item.canonical_key)}
                  className="shrink-0 font-medium text-[#B85A3A] hover:underline"
                >
                  {l("恢复至文献库", "Restore to Library")}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
