"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  BarChart3,
  BookOpen,
  GitFork,
  Library,
  Loader2,
  Moon,
  Network,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import { apiFetch, consumeSSE, paperHref, RadarStats } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta } from "@/lib/pillars";
import { CommandPalette } from "./CommandPalette";
import { SidebarLiveActivityPill } from "./LiveNowBanner";
import { SidebarNodeStatusPill } from "./NodeConnectionPanel";
import { isTauriDesktop } from "@/lib/connection";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { locale, setLocale, resolvedTheme, toggleTheme, l } = useWorkbench();
  const [collapsed, setCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [stats, setStats] = useState<RadarStats | null>(null);
  const [tauriShell, setTauriShell] = useState(false);

  const [agentRunning, setAgentRunning] = useState(false);
  const [agentStep, setAgentStep] = useState("");
  const [toastMsg, setToastMsg] = useState<{ text: string; href?: string } | null>(null);

  useEffect(() => {
    setTauriShell(isTauriDesktop());
  }, []);

  const refreshSidebar = useCallback(async () => {
    try {
      const s = await apiFetch<RadarStats>("/api/radar/stats");
      setStats(s);
    } catch {
      // ignore boot errors
    }
  }, []);

  useEffect(() => {
    refreshSidebar();
    const onRefresh = () => refreshSidebar();
    window.addEventListener("observatory:refresh", onRefresh);
    return () => window.removeEventListener("observatory:refresh", onRefresh);
  }, [refreshSidebar]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const dispatchAgentDeepDive = useCallback(
    async (target: string) => {
      if (!target.trim() || agentRunning) return;
      setAgentRunning(true);
      setAgentStep(l(`正在解析 ${target.trim()}...`, `Resolving ${target.trim()}...`));
      try {
        let finishedKey = "";
        let errorMessage = "";
        await consumeSSE("/api/ops/deep-dive", { target: target.trim() }, (evt) => {
          if (evt.event === "progress") {
            setAgentStep(String(evt.step || l("正在研读...", "Analyzing...")));
          } else if (evt.event === "complete") {
            finishedKey = String(evt.canonical_key || "");
            setAgentStep(l("AI 精读已就绪", "AI Deep Read ready"));
          } else if (evt.event === "error") {
            errorMessage = String(evt.message || "");
            setAgentStep(l("需要配置 AI 凭证", "AI Key Required"));
          }
        });
        await refreshSidebar();
        window.dispatchEvent(new CustomEvent("observatory:refresh"));
        if (finishedKey) {
          setToastMsg({
            text: l(
              `《${finishedKey}》AI 精读手稿已生成`,
              `AI Deep Read ready for ${finishedKey}`
            ),
            href: paperHref(finishedKey),
          });
          setTimeout(() => setToastMsg(null), 6000);
          router.push(paperHref(finishedKey));
        } else if (errorMessage) {
          setToastMsg({
            text: errorMessage.includes("AI_CREDENTIALS_REQUIRED")
              ? l("请先在「设置」中填入 Gemini API Key 以启用 AI 精读提炼", "Configure Gemini API Key in Settings to run AI Deep Read")
              : errorMessage.slice(0, 90),
            href: "/settings",
          });
          setTimeout(() => setToastMsg(null), 7000);
        }
      } finally {
        setTimeout(() => {
          setAgentRunning(false);
          setAgentStep("");
        }, 1000);
      }
    },
    [agentRunning, l, refreshSidebar, router]
  );

  const handleSyncFeeds = useCallback(async () => {
    setAgentRunning(true);
    setAgentStep(l("正在并行采集 8 大通道学术情报...", "Running concurrent multi-source harvest..."));
    try {
      const res = await apiFetch<{
        kept: number;
        new_inserted: number;
        sources_scanned: number;
        total_active_corpus: number;
      }>("/api/pipeline/run", {
        method: "POST",
        body: JSON.stringify({}),
      });
      await refreshSidebar();
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
      setToastMsg({
        text: l(
          `扫描 ${res.sources_scanned} 信源 · 新增 +${res.new_inserted} 篇 · 总有效库 ${res.total_active_corpus} 篇`,
          `Scanned ${res.sources_scanned} sources · +${res.new_inserted} new (${res.total_active_corpus} total)`
        ),
        href: "/pipeline",
      });
      setTimeout(() => setToastMsg(null), 5000);
    } finally {
      setAgentRunning(false);
      setAgentStep("");
    }
  }, [l, refreshSidebar]);

  const [liveCounts, setLiveCounts] = useState<{ running: number; queued: number }>({
    running: 0,
    queued: 0,
  });
  const handleLiveChange = useCallback((running: number, queued: number) => {
    setLiveCounts((prev) =>
      prev.running === running && prev.queued === queued ? prev : { running, queued }
    );
  }, []);

  const navItems: Array<{
    href: string;
    label: string;
    icon: typeof BarChart3;
    badge?: number;
    livePulse?: boolean;
  }> = [
    { href: "/", label: l("周度态势", "Weekly Pulse"), icon: BarChart3 },
    { href: "/papers", label: l("文献工作台", "Papers"), icon: Library, badge: stats?.total_kept },
    { href: "/lineage", label: l("演化族谱", "Lineage"), icon: GitFork, badge: stats?.lineage_edge_count },
    { href: "/ontology", label: l("方法论本体", "Ontology"), icon: Network, badge: stats?.ontology_node_count },
    { href: "/reads", label: l("深度精读", "Deep Reads"), icon: BookOpen, badge: stats?.reviewed_count },
    { href: "/notes", label: l("研究笔记", "Notes"), icon: NotebookPen, badge: stats?.note_count },
    {
      href: "/ops",
      label: l("实时监控台", "Live Monitor"),
      icon: Activity,
      badge: liveCounts.running > 0 ? liveCounts.running : liveCounts.queued > 0 ? liveCounts.queued : undefined,
      livePulse: liveCounts.running > 0,
    },
    {
      href: "/pipeline",
      label: l("管线控制台", "Pipeline"),
      icon: SlidersHorizontal,
      badge: stats?.enabled_sources_count ?? 25,
    },
  ];

  const dossiers = stats?.recent_dossiers || [];
  const settingsActive = pathname.startsWith("/settings");

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      {/* Left Workbench Rail (Smooth cubic-bezier width transition) */}
      <aside
        style={{ width: collapsed ? "60px" : "236px" }}
        className="flex h-screen shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-panel)] will-change-[width] transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] overflow-hidden"
      >
        {/* macOS Tauri Overlay Traffic-Lights Drag Safe Region */}
        {tauriShell && (
          <div
            data-tauri-drag-region
            className="h-7 w-full shrink-0 select-none"
          />
        )}

        {/* Masthead */}
        <div
          data-tauri-drag-region
          className="flex h-13 shrink-0 items-center justify-between px-3 border-b border-[var(--border-hairline)]/60"
        >
          <Link
            href="/"
            className={`flex items-center gap-2 overflow-hidden whitespace-nowrap transition-[opacity,max-width] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              collapsed ? "max-w-0 opacity-0 pointer-events-none" : "max-w-[172px] opacity-100"
            }`}
          >
            {/* Modern Principia Orbital-Prism Brand Mark */}
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-[#191816] shadow-xs ring-1 ring-[#E07A56]/35">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none">
                <circle cx="12" cy="12" r="8.5" stroke="#E07A56" strokeWidth="1.4" strokeOpacity="0.9" />
                <ellipse cx="12" cy="12" rx="8.2" ry="3.4" transform="rotate(-32 12 12)" stroke="#F5F1E6" strokeWidth="1.25" strokeOpacity="0.92" />
                <ellipse cx="12" cy="12" rx="8.2" ry="3.4" transform="rotate(32 12 12)" stroke="#E07A56" strokeWidth="1.2" strokeOpacity="0.85" />
                <polygon points="12,8.3 15.2,10.2 15.2,13.8 12,15.7 8.8,13.8 8.8,10.2" fill="#F29B76" fillOpacity="0.9" stroke="#FFF8EC" strokeWidth="0.7" />
              </svg>
            </span>
            <span className="flex items-baseline gap-1.5">
              <span className="font-serif-editorial text-[16.5px] font-semibold tracking-tight text-[var(--ink-primary)]">
                Principia
              </span>
              <span className="text-[10.5px] text-[var(--ink-secondary)]">
                {tauriShell ? "Desktop" : l("研究台", "Studio")}
              </span>
            </span>
          </Link>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="rounded-md p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors shrink-0 mx-auto"
            style={collapsed ? undefined : { marginInline: 0 }}
            title={collapsed ? l("展开导航栏", "Expand sidebar") : l("收起导航栏", "Collapse sidebar")}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        {/* Command Bar Trigger */}
        <div className="px-2.5 pt-3 pb-2 shrink-0">
          {collapsed ? (
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex w-full items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors"
              title={l("全局搜索与指令 (⌘K)", "Search & Commands (⌘K)")}
            >
              <Search className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              id="open-command-palette-btn"
              onClick={() => setPaletteOpen(true)}
              className="flex w-full items-center justify-between rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--ink-secondary)] shadow-2xs hover:border-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors"
            >
              <span className="flex items-center gap-2 truncate">
                <Search className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
                <span className="truncate">
                  {l("检索或派发 arXiv…", "Search or ingest arXiv…")}
                </span>
              </span>
              <kbd className="rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink-muted)]">
                ⌘K
              </kbd>
            </button>
          )}
        </div>

        {/* 5 Primary Workbench Destinations */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden px-2.5 py-1.5 space-y-6">
          <nav className="space-y-0.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isDeepReadDoc =
                pathname.startsWith("/papers/") ||
                pathname.startsWith("/paper") ||
                pathname.startsWith("/artifact/");
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : item.href === "/papers"
                  ? pathname === "/papers"
                  : item.href === "/reads"
                  ? pathname.startsWith("/reads") || isDeepReadDoc
                  : pathname.startsWith(item.href);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={item.label}
                  className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] transition-all duration-200 ${
                    active
                      ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                      : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`h-3.5 w-3.5 shrink-0 transition-colors ${
                        item.livePulse
                          ? "text-[var(--accent-terracotta)] animate-pulse"
                          : active
                          ? "text-[var(--accent-terracotta)]"
                          : "text-[var(--ink-secondary)]"
                      }`}
                    />
                    <span
                      className={`whitespace-nowrap overflow-hidden transition-[opacity,max-width] duration-200 ${
                        collapsed ? "max-w-0 opacity-0" : "max-w-[140px] opacity-100"
                      }`}
                    >
                      {item.label}
                    </span>
                  </span>
                  {!collapsed && item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={
                        item.livePulse
                          ? "rounded-full bg-[var(--accent-terracotta)] px-1.5 py-0.2 font-mono text-[9.5px] font-bold text-white"
                          : "font-mono text-[10.5px] text-[var(--ink-muted)]"
                      }
                    >
                      {item.livePulse ? "LIVE" : item.badge.toLocaleString("en-US")}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          {/* AI-Distilled Reading Desk */}
          <div
            className={`space-y-1 pt-1 transition-opacity duration-200 ${
              collapsed || dossiers.length === 0 ? "opacity-0 pointer-events-none h-0 overflow-hidden" : "opacity-100"
            }`}
          >
            <div className="flex items-center justify-between px-2.5 pb-1">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
                {l("AI 精读案头", "AI Reading Desk")}
              </span>
            </div>

            {dossiers.map((d) => {
              const href = paperHref(d.canonical_key);
              const active = pathname === href;
              const pm = getPillarMeta(d.primary_pillar);
              return (
                <Link
                  key={d.canonical_key}
                  href={href}
                  className={`group flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 transition-colors ${
                    active
                      ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                      : "text-[var(--ink-body)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: pm.hex }}
                    />
                    <span className="truncate text-[12.5px] group-hover:text-[var(--ink-primary)]">
                      {d.short_title}
                    </span>
                  </span>
                </Link>
              );
            })}
          </div>
        </div>

        {/* Bottom-Left Anchored Dock: Live Job Pill + Mac mini Node Pill + Settings + Theme + [中 | EN] */}
        <div className="border-t border-[var(--border-hairline)] p-2.5 space-y-2 shrink-0">
          <SidebarLiveActivityPill collapsed={collapsed} onActiveChange={handleLiveChange} />
          <SidebarNodeStatusPill collapsed={collapsed} />
          {agentRunning && !collapsed && (
            <div className="flex items-center gap-2 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--accent-terracotta)] border border-[var(--border-hairline)]">
              <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
              <span className="truncate">{agentStep}</span>
            </div>
          )}

          {collapsed ? (
            <div className="flex flex-col items-center gap-1.5">
              <button
                type="button"
                onClick={toggleTheme}
                title={resolvedTheme === "dark" ? l("切换浅色模式", "Switch to Light Mode") : l("切换暗色模式", "Switch to Dark Mode")}
                className="flex w-full items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors"
              >
                {resolvedTheme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => setLocale(locale === "zh" ? "en" : "zh")}
                title={l("切换为英文界面", "Switch to Chinese")}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1 font-mono text-[10px] font-semibold text-[var(--ink-body)] hover:border-[var(--ink-primary)]"
              >
                {locale === "zh" ? "中" : "EN"}
              </button>
              <Link
                href="/settings"
                title={l("工作台设置", "Settings")}
                className={`flex w-full items-center justify-center rounded-lg p-1.5 transition-colors ${
                  settingsActive
                    ? "bg-[var(--bg-surface)] text-[var(--accent-terracotta)] shadow-2xs"
                    : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                }`}
              >
                <Settings className="h-4 w-4" />
              </Link>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-1.5">
              {/* Settings Link */}
              <Link
                href="/settings"
                id="sidebar-settings-link"
                className={`flex flex-1 min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-[12.5px] transition-colors ${
                  settingsActive
                    ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                    : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                }`}
              >
                <Settings
                  className={`h-3.5 w-3.5 shrink-0 ${
                    settingsActive ? "text-[var(--accent-terracotta)]" : "text-[var(--ink-secondary)]"
                  }`}
                />
                <span className="truncate">{l("设置", "Settings")}</span>
              </Link>

              {/* Dark / Light Mode Quick Toggle */}
              <button
                type="button"
                id="theme-toggle-btn"
                onClick={toggleTheme}
                title={
                  resolvedTheme === "dark"
                    ? l("切换至纸本浅色模式", "Switch to Warm Paper Light Mode")
                    : l("切换至夜读暗色模式", "Switch to Nocturne Dark Mode")
                }
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)] transition-all active:scale-95"
              >
                {resolvedTheme === "dark" ? (
                  <Sun className="h-3.5 w-3.5 text-[#E5A952]" />
                ) : (
                  <Moon className="h-3.5 w-3.5" />
                )}
              </button>

              {/* Segmented ZH | EN Toggle */}
              <div
                role="group"
                aria-label={l("语言切换", "Language Toggle")}
                className="inline-flex shrink-0 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-0.5 font-mono text-[10.5px]"
              >
                <button
                  type="button"
                  id="lang-toggle-zh"
                  onClick={() => setLocale("zh")}
                  className={`rounded-md px-1.5 py-0.5 transition-all ${
                    locale === "zh"
                      ? "bg-[var(--bg-surface)] font-semibold text-[var(--ink-primary)] shadow-2xs"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  中
                </button>
                <button
                  type="button"
                  id="lang-toggle-en"
                  onClick={() => setLocale("en")}
                  className={`rounded-md px-1.5 py-0.5 transition-all ${
                    locale === "en"
                      ? "bg-[var(--bg-surface)] font-semibold text-[var(--ink-primary)] shadow-2xs"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  EN
                </button>
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Main Full-Height Workbench Stage (Each view controls left scroll + 100vh right sidepanel) */}
      <main className="relative flex-1 min-w-0 h-screen overflow-hidden bg-[var(--bg-canvas)]">
        {children}

        {toastMsg && (
          <div className="fixed bottom-5 right-6 z-50 flex items-center gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-2.5 text-xs text-[var(--ink-primary)] shadow-xl animate-workbench-in">
            <span>{toastMsg.text}</span>
            {toastMsg.href && (
              <Link
                href={toastMsg.href}
                onClick={() => setToastMsg(null)}
                className="font-medium text-[var(--accent-terracotta)] underline underline-offset-4"
              >
                {l("前往查看 →", "Open →")}
              </Link>
            )}
          </div>
        )}
      </main>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onDispatchDeepDive={dispatchAgentDeepDive}
        onSyncFeeds={handleSyncFeeds}
      />
    </div>
  );
}
